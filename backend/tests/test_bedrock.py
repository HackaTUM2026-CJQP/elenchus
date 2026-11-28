"""BedrockAIProvider against a stubbed bedrock-runtime client (botocore
Stubber validates our converse payloads and its responses against the real
API model) and a scripted fake client for multi-call flows: text and image
blocks, no temperature for Claude Haiku 5.5, schemas from the Pydantic
output models (native structured output for Claude, a forced tool call for
Nova), text-block joining, the repair retry, dropping invalid items, model
fallback and throttling backoff."""

import json
import threading
from collections.abc import Callable
from typing import Any
from uuid import uuid4

import boto3
import pytest
from botocore.exceptions import ClientError, ReadTimeoutError
from botocore.stub import Stubber

from app.services.ai import bedrock
from app.services.ai.base import (
    AIProviderError,
    ChatMessage,
    ChunkContext,
    ChunkPlan,
    FrameImage,
    FrameNotes,
    LectureContext,
    LectureInfo,
    QuestionList,
    QuestionToRephrase,
    RephrasedQuestion,
    SlideNote,
)
from app.services.ai.bedrock import (
    BedrockAIProvider,
    accepts_temperature,
    build_conversation,
    join_text_blocks,
    supports_native_output,
)
from app.services.ai.output_schema import output_schema
from app.services.media_base import Keyframe
from app.services.timeline import Silence
from app.services.transcription.base import TranscriptSegment

HAIKU = "eu.anthropic.claude-haiku-5-5"
NOVA = "eu.amazon.nova-pro-v1:0"
LECTURE = LectureInfo(
    55140, "W10U05 Regular expressions", "Introduction to Programming", "en"
)
SEGMENTS = [
    TranscriptSegment(1550.0, 1556.0, "Welcome back."),
    TranscriptSegment(1600.0, 1610.0, "The star repeats the previous token."),
    TranscriptSegment(1700.0, 1712.0, "The plus needs at least one match."),
]


def _question(**overrides: Any) -> dict[str, Any]:
    question = {
        "question_text": "Why does a* match the empty string but a+ not?",
        "options": [
            "It allows zero repetitions",
            "It escapes the letter",
            "It anchors the match",
            "It matches any character",
        ],
        "correct_option_index": 0,
        "explanation": "The star allows zero repetitions, the plus at least one.",
        "covered_start_sec": 1600.0,
        "covered_end_sec": 1712.0,
        "answer_timestamp_sec": 1600.0,
        "topic_tag": "star vs plus",
        "importance_score": 8,
    }
    question.update(overrides)
    return question


def _chunk(**overrides: Any) -> ChunkContext:
    values: dict[str, Any] = {
        "lecture": LECTURE,
        "chunk_start_sec": 1535.0,
        "chunk_end_sec": 1835.0,
        "is_first_chunk": True,
        "is_last_chunk": False,
        "segments": SEGMENTS,
        "slides": [SlideNote(1612.0, "### Quantifiers\n- *, +")],
        "silences": [Silence(1535.0, 1549.0)],
        "uploaded_slides_text": None,
        "min_questions": 2,
        "max_questions": 3,
    }
    values.update(overrides)
    return ChunkContext(**values)


def _lecture_context(**overrides: Any) -> LectureContext:
    values: dict[str, Any] = {
        "lecture": LECTURE,
        "window_start_sec": 1535.0,
        "window_end_sec": 1835.0,
        "segments": SEGMENTS,
        "slides": [],
        "uploaded_slides_text": None,
    }
    values.update(overrides)
    return LectureContext(**values)


REASONING = {
    "reasoningContent": {"reasoningText": {"text": "Let me think {", "signature": "x"}}
}


def _converse_response(content: list[dict[str, Any]], stop: str) -> dict:
    return {
        "output": {"message": {"role": "assistant", "content": content}},
        "stopReason": stop,
        "usage": {"inputTokens": 10, "outputTokens": 20, "totalTokens": 30},
        "metrics": {"latencyMs": 100},
    }


def _response(text: str) -> dict:
    """A converse response with a text answer."""
    return _converse_response([{"text": text}], "end_turn")


def _tool_response(
    answer: dict[str, Any],
    *,
    name: str,
    stop: str = "tool_use",
    extra: list[dict[str, Any]] | None = None,
) -> dict:
    """A converse response that calls tool `name` with `answer`, after the
    `extra` blocks."""
    use = {"toolUse": {"toolUseId": "tooluse_1", "name": name, "input": answer}}
    return _converse_response([*(extra or []), use], stop)


def _answer(
    answer: dict[str, Any],
    *,
    stop: str | None = None,
    extra: list[dict[str, Any]] | None = None,
) -> Callable[[dict], dict]:
    """A FakeClient entry answering in the format the request asks for: JSON
    text for native structured output (Claude), a call of the forced tool
    (Nova)."""

    def respond(request: dict[str, Any]) -> dict:
        if "outputConfig" in request:
            text = {"text": json.dumps(answer)}
            return _converse_response([*(extra or []), text], stop or "end_turn")
        name = request["toolConfig"]["toolChoice"]["tool"]["name"]
        return _tool_response(answer, name=name, stop=stop or "tool_use", extra=extra)

    return respond


def _feedback(request: dict[str, Any]) -> str:
    """The repair feedback: the request's last (user) message."""
    return request["messages"][-1]["content"][0]["text"]


def _client_error(code: str, message: str = "error") -> ClientError:
    return ClientError({"Error": {"Code": code, "Message": message}}, "Converse")


class FakeClient:
    """Scripted `converse`: each entry is a response dict, an exception, or
    a function of the request returning one of those."""

    def __init__(self, *script: Any) -> None:
        self.script = list(script)
        self.calls: list[dict[str, Any]] = []
        self._lock = threading.Lock()

    def converse(self, **request: Any) -> dict[str, Any]:
        with self._lock:
            self.calls.append(request)
            entry = self.script.pop(0)
        if callable(entry) and not isinstance(entry, BaseException):
            entry = entry(request)
        if isinstance(entry, BaseException):
            raise entry
        return entry


def _provider(
    client: Any, sleeps: list[float] | None = None, models: tuple[str, ...] = ()
) -> BedrockAIProvider:
    return BedrockAIProvider(
        client=client,
        model_ids=models or (HAIKU, NOVA),
        sleep=(sleeps if sleeps is not None else []).append,
    )


def _stubbed() -> tuple[Any, Stubber]:
    client = boto3.client(
        "bedrock-runtime",
        region_name="eu-central-1",
        aws_access_key_id="testing",
        aws_secret_access_key="testing",
    )
    return client, Stubber(client)


# Payload shape (validated by botocore against the Bedrock API model)


def test_slide_batch_payload_has_text_and_image_blocks_and_no_temperature():
    client, stubber = _stubbed()
    frames = [Keyframe(1537.0, b"\xff\xd8jpeg-1"), Keyframe(1570.0, b"\xff\xd8jpeg-2")]
    answer = {
        "frames": [
            {"frame": 1, "is_slide": True, "markdown": "### Regular Expressions"},
            {"frame": 2, "is_slide": False, "markdown": ""},
        ]
    }
    expected = {
        "modelId": HAIKU,
        "system": [{"text": bedrock.prompts.slides_system("en")}],
        "messages": [
            {
                "role": "user",
                "content": [
                    {"text": "Frame 1 (at 1537.0 s):"},
                    {
                        "image": {
                            "format": "jpeg",
                            "source": {"bytes": b"\xff\xd8jpeg-1"},
                        }
                    },
                    {"text": "Frame 2 (at 1570.0 s):"},
                    {
                        "image": {
                            "format": "jpeg",
                            "source": {"bytes": b"\xff\xd8jpeg-2"},
                        }
                    },
                    {"text": bedrock.prompts.slides_instructions(2)},
                ],
            }
        ],
        "inferenceConfig": {"maxTokens": bedrock.MAX_TOKENS_SLIDES},
        "outputConfig": {
            "textFormat": {
                "type": "json_schema",
                "structure": {
                    "jsonSchema": {
                        "schema": json.dumps(output_schema(FrameNotes, strict=True)),
                        "name": "slide_notes",
                        "description": bedrock.SLIDE_NOTES.description,
                    }
                },
            }
        },
    }
    stubber.add_response(
        "converse",
        _converse_response([REASONING, {"text": json.dumps(answer)}], "end_turn"),
        expected,
    )
    with stubber:
        notes = _provider(client).describe_slides(frames, "en")
    stubber.assert_no_pending_responses()
    assert notes == [SlideNote(1537.0, "### Regular Expressions")]
    assert client.meta.region_name == "eu-central-1"


def test_nova_fallback_payload_gets_a_temperature():
    client, stubber = _stubbed()
    stubber.add_client_error(
        "converse",
        service_error_code="AccessDeniedException",
        service_message="You don't have access to the model with the specified model ID.",
        http_status_code=403,
    )
    answer = {
        "break_slots": [],
        "questions": [
            _question(),
            _question(
                question_text="What does the plus quantifier require?",
                answer_timestamp_sec=1700.0,
                correct_option_index=1,
                options=[
                    "Squared differences",
                    "Absolute differences",
                    "Labels",
                    "Weights",
                ],
            ),
        ],
    }

    stubber.add_response(
        "converse", _tool_response(answer, name=bedrock.CHUNK_PLAN.name)
    )
    calls: list[dict[str, Any]] = []
    client.meta.events.register(
        "provide-client-params.bedrock-runtime.Converse",
        lambda params, **kwargs: calls.append(params),
    )
    with stubber:
        plan = _provider(client).plan_chunk(_chunk())
    stubber.assert_no_pending_responses()
    assert [call["modelId"] for call in calls] == [HAIKU, NOVA]
    assert "temperature" not in calls[0]["inferenceConfig"]
    assert calls[1]["inferenceConfig"]["temperature"] == bedrock.TEMPERATURE_PLAN
    # Claude gets native structured output, Nova a tool it must call.
    haiku_format = calls[0]["outputConfig"]["textFormat"]["structure"]["jsonSchema"]
    assert json.loads(haiku_format["schema"]) == output_schema(ChunkPlan, strict=True)
    assert "toolConfig" not in calls[0]
    assert "outputConfig" not in calls[1]
    assert calls[1]["toolConfig"]["toolChoice"] == {"tool": {"name": "chunk_plan"}}
    nova_spec = calls[1]["toolConfig"]["tools"][0]["toolSpec"]
    assert nova_spec["inputSchema"]["json"] == output_schema(ChunkPlan, strict=False)
    assert len(plan.questions) == 2


def test_default_client_is_bedrock_runtime_in_eu_central_1():
    provider = BedrockAIProvider()
    assert provider._client.meta.service_model.service_name == "bedrock-runtime"
    assert provider._client.meta.region_name == "eu-central-1"


# Tool schemas and text blocks


def _schema_nodes(node: Any) -> list[dict[str, Any]]:
    if isinstance(node, list):
        return [found for child in node for found in _schema_nodes(child)]
    if not isinstance(node, dict):
        return []
    children = [*node.get("properties", {}).values(), node.get("items")]
    return [node, *_schema_nodes([c for c in children if c is not None])]


@pytest.mark.parametrize(
    "model", [ChunkPlan, QuestionList, RephrasedQuestion, FrameNotes]
)
def test_schemas_fit_claude_structured_output_and_nova_tools(model: Any):
    strict = output_schema(model, strict=True)
    loose = output_schema(model, strict=False)
    # Nova allows only these keys at the top level.
    assert set(loose) == {"type", "properties", "required"}
    assert set(strict) == {"type", "properties", "required", "additionalProperties"}
    unsupported = {"$ref", "$defs", "title", "default", "anyOf", "minimum"}
    unsupported |= {"maximum", "minLength", "maxLength", "minItems", "maxItems"}
    for schema, is_strict in ((strict, True), (loose, False)):
        for node in _schema_nodes(schema):
            assert not unsupported & set(node), node
            if node.get("type") == "object":
                assert node["required"] == list(node["properties"])
                assert ("additionalProperties" in node) is is_strict
                if is_strict:
                    assert node["additionalProperties"] is False


def test_schema_states_limits_in_words():
    plan = output_schema(ChunkPlan, strict=True)
    question = plan["properties"]["questions"]["items"]
    fields = question["properties"]
    assert fields["options"] == {
        "items": {"type": "string"},
        "type": "array",
        "description": "exactly 4 items",
    }
    assert fields["correct_option_index"]["description"] == "0 to 3"
    assert fields["topic_tag"]["description"] == "1 to 120 characters"
    slot = output_schema(ChunkPlan, strict=False)["properties"]["break_slots"]["items"]
    # `str | None` becomes a plain string.
    assert slot["properties"]["reason"] == {
        "type": "string",
        "description": "at most 300 characters",
    }


def test_native_structured_output_is_only_for_claude():
    assert supports_native_output(HAIKU)
    assert not supports_native_output(NOVA)


def test_only_text_blocks_are_joined():
    content = [
        {"reasoningContent": {"reasoningText": {"text": "{not json}"}}},
        {"text": '{"a": '},
        {"text": "1}"},
        {"image": {"format": "png"}},
    ]
    assert join_text_blocks(content) == '{"a": \n1}'
    assert join_text_blocks(None) == ""


def test_accepts_temperature():
    assert not accepts_temperature(HAIKU)
    assert accepts_temperature(NOVA)


# plan_chunk


def test_plan_drops_invalid_items_when_enough_valid_ones_remain():
    answer = {
        "break_slots": [
            {"timestamp_sec": 1712.0, "quality_score": 9, "reason": "topic done"},
            {"timestamp_sec": 99999.0},
        ],
        "questions": [
            _question(),
            _question(question_text="Three options?", options=["a", "b", "c"]),
            _question(question_text="Duplicate options?", options=["a", "a", "b", "c"]),
            _question(question_text="Index out of range?", correct_option_index=4),
            _question(question_text="Outside the chunk?", answer_timestamp_sec=5000.0),
            _question(
                question_text="What does the plus quantifier mean?",
                options=[
                    "A) Absolute error",
                    "B) Squared error",
                    "C) Cosine",
                    "D) Rank",
                ],
                answer_timestamp_sec=1836.0,  # within tolerance: clamped to the end
                importance_score=42,
            ),
        ],
    }
    client = FakeClient(_answer(answer))

    plan = _provider(client).plan_chunk(_chunk())

    assert len(client.calls) == 1  # no repair needed
    assert [slot.timestamp_sec for slot in plan.break_slots] == [1712.0]
    assert plan.break_slots[0].quality_score == 0.9
    assert [q.question_text for q in plan.questions] == [
        "Why does a* match the empty string but a+ not?",
        "What does the plus quantifier mean?",
    ]
    second = plan.questions[1]
    assert second.options[second.correct_option_index] == "Absolute error"
    assert sorted(second.options) == [
        "Absolute error",
        "Cosine",
        "Rank",
        "Squared error",
    ]
    assert second.answer_timestamp_sec == 1835.0
    assert second.importance_score == 10


def test_nova_repair_sends_the_failed_tool_call_back_as_text():
    valid = {
        "questions": [
            _question(),
            _question(question_text="Second?", answer_timestamp_sec=1700.0),
        ]
    }
    client = FakeClient(
        _answer({"questions": "none"}, extra=[{"text": "Here you go."}]),
        _answer(valid),
    )

    plan = _provider(client, models=(NOVA,)).plan_chunk(_chunk())

    assert len(plan.questions) == 2
    repair = client.calls[1]
    assert repair["toolConfig"] == client.calls[0]["toolConfig"]
    messages = repair["messages"]
    assert [m["role"] for m in messages] == ["user", "assistant", "user"]
    # Plain text, so the repair can fall back to Claude (no tool config).
    assert messages[1]["content"] == [{"text": '{"questions": "none"}'}]
    feedback = _feedback(repair)
    assert '"questions" must be a list' in feedback
    assert "Answer again with the complete, corrected result." in feedback


def test_nova_repair_echoes_a_tool_input_that_is_not_an_object():
    valid = {"questions": [_question(), _question(question_text="Second?")]}
    stringified = _tool_response('{"questions": []}', name="chunk_plan")  # type: ignore[arg-type]
    client = FakeClient(stringified, _answer(valid))

    _provider(client, models=(NOVA,)).plan_chunk(_chunk())

    repair = client.calls[1]
    assert repair["messages"][1]["content"] == [{"text": '"{\\"questions\\": []}"'}]
    assert "chunk_plan tool input is not an object" in _feedback(repair)


def test_slide_frame_numbers_reject_booleans():
    frames = [Keyframe(10.0, b"\xff\xd8a"), Keyframe(20.0, b"\xff\xd8b")]
    answer = {
        "frames": [
            {"frame": True, "is_slide": True, "markdown": "### Bool"},
            {"frame": 2, "is_slide": True, "markdown": "### Two"},
        ]
    }
    notes = _provider(FakeClient(_answer(answer))).describe_slides(frames, "en")
    assert notes == [SlideNote(20.0, "### Two")]


def test_nova_repair_after_a_text_answer_instead_of_a_tool_call():
    valid = {"questions": [_question(), _question(question_text="Second?")]}
    client = FakeClient(_response("Here are the questions: ..."), _answer(valid))

    plan = _provider(client, models=(NOVA,)).plan_chunk(_chunk())

    assert len(plan.questions) == 2
    messages = client.calls[1]["messages"]
    assert messages[1]["content"] == [{"text": "Here are the questions: ..."}]
    assert "did not call the chunk_plan tool" in _feedback(client.calls[1])


def test_plan_repair_feeds_back_validation_problems_and_keeps_best_answer():
    first = {"questions": [_question(), _question(question_text="Bad", options=["x"])]}
    second = {
        "questions": [_question(question_text="Only bad", correct_option_index=9)]
    }
    client = FakeClient(_answer(first), _answer(second))

    plan = _provider(client).plan_chunk(_chunk(min_questions=2))

    feedback = _feedback(client.calls[1])
    assert "questions[1]: options" in feedback
    assert "only 1 valid question(s)" in feedback
    # Neither answer reached the minimum; the first had one usable question.
    assert [q.question_text for q in plan.questions] == [_question()["question_text"]]


def test_plan_fails_when_no_answer_is_usable():
    client = FakeClient(_response("Sorry, I can't."), _response("Still no JSON."))
    with pytest.raises(AIProviderError, match="no usable break slots and questions"):
        _provider(client).plan_chunk(_chunk())


def test_truncated_answer_asks_for_shorter_fields():
    valid = {
        "questions": [
            _question(),
            _question(question_text="B?", answer_timestamp_sec=1700.0),
        ]
    }
    cut = _converse_response([{"text": '{"questions": [{"question_t'}], "max_tokens")
    client = FakeClient(cut, _answer(valid))

    plan = _provider(client).plan_chunk(_chunk())

    assert len(plan.questions) == 2
    repair = client.calls[1]
    assert repair["outputConfig"] == client.calls[0]["outputConfig"]
    assert repair["messages"][1]["content"][0]["text"].startswith('{"questions"')
    feedback = _feedback(repair)
    assert "not valid JSON" in feedback
    assert "cut off" in feedback


def test_plan_prompt_contains_transcript_slides_silences_and_language():
    client = FakeClient(
        _answer({"questions": [_question(), _question(question_text="B?")]})
    )
    _provider(client).plan_chunk(
        _chunk(
            lecture=LectureInfo(1, "Gradienten", "Analysis", "de"),
            existing_questions=["Old?"],
        )
    )
    prompt = client.calls[0]["messages"][0]["content"][0]["text"]
    assert "[1600.0-1610.0] The star repeats the previous token." in prompt
    assert "### Quantifiers" in prompt
    assert "1535.0-1549.0" in prompt
    assert "in German" in prompt
    assert "- Old?" in prompt
    assert "German" in client.calls[0]["system"][0]["text"]


# Model fallback and retries


def test_throttling_is_retried_with_backoff_on_the_same_model():
    valid = {"questions": [_question(), _question(question_text="B?")]}
    client = FakeClient(
        _client_error("ThrottlingException"),
        _client_error("ThrottlingException"),
        _answer(valid),
    )
    sleeps: list[float] = []
    _provider(client, sleeps).plan_chunk(_chunk())
    assert [call["modelId"] for call in client.calls] == [HAIKU, HAIKU, HAIKU]
    assert len(sleeps) == 2
    assert 1.1 <= sleeps[0] <= 1.9 and 2.2 <= sleeps[1] <= 3.8


def test_exhausted_throttling_falls_back_to_the_second_model():
    valid = {"questions": [_question(), _question(question_text="B?")]}
    client = FakeClient(
        *[_client_error("ThrottlingException")] * bedrock.MAX_ATTEMPTS_PER_MODEL,
        _answer(valid),
    )
    _provider(client).plan_chunk(_chunk())
    assert [call["modelId"] for call in client.calls][-1] == NOVA


def test_image_support_error_falls_back_and_access_denied_is_remembered():
    frames = [Keyframe(10.0, b"\xff\xd8a")]
    answer = _answer({"frames": [{"frame": 1, "is_slide": True, "markdown": "### A"}]})
    client = FakeClient(
        _client_error("ValidationException", "This model doesn't support image input."),
        answer,
    )
    provider = _provider(client)
    assert provider.describe_slides(frames, "en") == [SlideNote(10.0, "### A")]
    assert [call["modelId"] for call in client.calls] == [HAIKU, NOVA]

    # A model without access is skipped on the next calls.
    denied = FakeClient(_client_error("AccessDeniedException"), answer, answer)
    provider = _provider(denied)
    provider.describe_slides(frames, "en")
    provider.describe_slides(frames, "en")
    assert [call["modelId"] for call in denied.calls] == [HAIKU, NOVA, NOVA]


def test_timeouts_fall_back_and_credential_errors_do_not():
    timeout = ReadTimeoutError(endpoint_url="https://bedrock-runtime.eu-central-1")
    client = FakeClient(timeout, _answer({"frames": []}))
    _provider(client).describe_slides([Keyframe(1.0, b"\xff\xd8")], "en")
    assert [call["modelId"] for call in client.calls] == [HAIKU, NOVA]

    expired = FakeClient(_client_error("ExpiredTokenException"))
    with pytest.raises(AIProviderError, match="ExpiredTokenException"):
        _provider(expired).describe_slides([Keyframe(1.0, b"\xff\xd8")], "en")
    assert len(expired.calls) == 1


def test_errors_never_leak_arns_or_account_ids():
    message = (
        "User: arn:aws:iam::405780148883:user/team01.user1 is not authorized; "
        "account 405780148883"
    )
    client = FakeClient(
        _client_error("ValidationException", message),
        _client_error("ValidationException", message),
    )
    with pytest.raises(AIProviderError) as caught:
        _provider(client).explain(_lecture_context(), [], None, "en")
    assert "405780148883" not in str(caught.value)
    assert "arn:aws" not in str(caught.value)


# describe_slides batching


def test_slides_are_sent_in_batches_of_five_with_their_timestamps():
    frames = [Keyframe(100.0 + 30 * index, b"\xff\xd8%d" % index) for index in range(7)]

    def answer(request: dict[str, Any]) -> dict[str, Any]:
        images = [b for b in request["messages"][0]["content"] if "image" in b]
        labels = [b["text"] for b in request["messages"][0]["content"] if "text" in b]
        assert labels[0].startswith("Frame 1 (at ")
        items = [
            {"frame": number, "is_slide": True, "markdown": f"### {labels[number - 1]}"}
            for number in range(1, len(images) + 1)
        ]
        return _answer({"frames": items})(request)

    client = FakeClient(answer, answer)
    notes = _provider(client).describe_slides(frames, "de")

    assert sorted(
        len([b for b in c["messages"][0]["content"] if "image" in b])
        for c in client.calls
    ) == [2, 5]
    assert [note.timestamp_sec for note in notes] == [
        frame.timestamp_sec for frame in frames
    ]
    assert notes[5].markdown == "### Frame 1 (at 250.0 s):"


def test_one_failed_slide_batch_is_skipped():
    frames = [Keyframe(float(index * 30), b"\xff\xd8") for index in range(6)]

    def answer(request: dict[str, Any]) -> Any:
        images = [b for b in request["messages"][0]["content"] if "image" in b]
        if len(images) == 1:
            return _client_error("ValidationException", "bad image")
        items = [{"frame": n, "markdown": "### S"} for n in range(1, 6)]
        return _answer({"frames": items})(request)

    notes = _provider(FakeClient(answer, answer, answer)).describe_slides(frames, "en")
    assert len(notes) == 5


# rephrase, weak spots, explain


def test_rephrase_moves_the_correct_answer_away_from_its_old_position():
    original = QuestionToRephrase(
        question_id=uuid4(),
        question_text="Why does a* match an empty string?",
        options=[
            "Squares errors",
            "Absolute errors",
            "Ignores errors",
            "Counts errors",
        ],
        correct_option_index=0,
        explanation="Squares.",
        topic_tag="star quantifier",
        answer_timestamp_sec=1600.0,
    )
    answer = {
        "question_text": "Which quantifier also matches zero repetitions?",
        "options": ["The star", "The plus", "The dot", "The caret"],
        "correct_option_index": 0,  # the model ignored the requested position
        "explanation": "Only the star allows zero repetitions.",
    }
    client = FakeClient(_answer(answer))

    rephrased = _provider(client).rephrase_question(original, _lecture_context(), "en")

    assert rephrased.correct_option_index != original.correct_option_index
    assert rephrased.options[rephrased.correct_option_index] == "The star"
    assert sorted(rephrased.options) == sorted(answer["options"])
    prompt = client.calls[0]["messages"][0]["content"][0]["text"]
    assert "Why does a* match an empty string?" in prompt
    assert "Correct: A) Squares errors" in prompt


def test_rephrase_repeating_the_original_triggers_a_repair():
    original = QuestionToRephrase(
        question_id=uuid4(),
        question_text="What is the plus?",
        options=["Abs", "Square", "Cube", "Log"],
        correct_option_index=1,
        explanation="",
        topic_tag="plus quantifier",
        answer_timestamp_sec=1700.0,
        previous_rephrasings=("Which quantifier needs one match?",),
    )
    same = {
        "question_text": "What is the plus?",
        "options": ["a", "b", "c", "d"],
        "correct_option_index": 0,
    }
    fresh = {
        "question_text": "Which pattern matches one or more a?",
        "options": ["a+", "a*", "a?", "[^a]"],
        "correct_option_index": 0,
        "explanation": "The plus needs at least one a.",
    }
    client = FakeClient(_answer(same), _answer(fresh))
    rephrased = _provider(client).rephrase_question(original, _lecture_context(), "en")
    assert rephrased.question_text == fresh["question_text"]
    assert "repeats the original" in _feedback(client.calls[1])


def test_weak_spot_questions_respect_count_window_and_seen_questions():
    answer = {
        "questions": [
            _question(),
            _question(question_text="Seen before?"),
            _question(question_text="Outside?", answer_timestamp_sec=10.0),
            _question(question_text="Third valid?", answer_timestamp_sec=1700.0),
            _question(question_text="Fourth valid?", answer_timestamp_sec=1710.0),
        ]
    }
    client = FakeClient(_answer(answer))
    context = _lecture_context(
        focus_topics=("star vs plus",), avoid_questions=("Seen before?",)
    )

    drafts = _provider(client).weak_spot_questions(context, 3, "en")

    assert [d.question_text for d in drafts] == [
        _question()["question_text"],
        "Third valid?",
        "Fourth valid?",
    ]
    prompt = client.calls[0]["messages"][0]["content"][0]["text"]
    assert "The student struggled with: star vs plus." in prompt
    assert "- Seen before?" in prompt


def test_explain_sends_context_frame_and_history_in_the_users_language():
    client = FakeClient(_response("Der Stern wiederholt das vorige Zeichen."))
    frame = FrameImage(data=b"\x89PNG\r\n\x1a\nfake", format="png")
    history = [
        ChatMessage("assistant", "The lecturer compared star and plus."),
        ChatMessage("user", "Warum quadriert man?"),
    ]

    reply = _provider(client).explain(_lecture_context(), history, frame, "de")

    assert reply == "Der Stern wiederholt das vorige Zeichen."
    request = client.calls[0]
    assert "German" in request["system"][0]["text"]
    assert "temperature" not in request["inferenceConfig"]
    messages = request["messages"]
    assert [m["role"] for m in messages] == ["user", "assistant", "user"]
    first = messages[0]["content"]
    assert "[1600.0-1610.0] The star repeats the previous token." in first[0]["text"]
    assert first[1] == {"image": {"format": "png", "source": {"bytes": frame.data}}}
    assert first[2]["text"] == bedrock.prompts.explain_initial_request()
    assert messages[2]["content"] == [{"text": "Warum quadriert man?"}]


def test_explain_retries_an_empty_answer_once():
    client = FakeClient(_response(" "), _response("Now an answer."))
    assert (
        _provider(client).explain(_lecture_context(), [], None, "en")
        == "Now an answer."
    )
    with pytest.raises(AIProviderError, match="empty explanation"):
        _provider(FakeClient(_response(""), _response(""))).explain(
            _lecture_context(), [], None, "en"
        )


def test_build_conversation_alternates_roles_and_ends_with_the_user():
    context: list[dict[str, Any]] = [{"text": "CONTEXT"}]
    conversation = build_conversation(
        context,
        [
            ChatMessage("user", "First question"),
            ChatMessage("user", "  "),
            ChatMessage("assistant", "Answer"),
            ChatMessage("assistant", "More"),
        ],
    )
    assert [m["role"] for m in conversation] == ["user", "assistant", "user"]
    assert conversation[0]["content"] == [
        {"text": "CONTEXT"},
        {"text": "First question"},
    ]
    assert conversation[1]["content"] == [{"text": "Answer"}, {"text": "More"}]
    assert conversation[2]["content"] == [{"text": "Please go on."}]


def test_provider_is_safe_to_share_between_threads():
    valid = {"questions": [_question(), _question(question_text="B?")]}
    client = FakeClient(*[_answer(valid)] * 8)
    provider = _provider(client)
    results: list[int] = []
    threads = [
        threading.Thread(
            target=lambda: results.append(len(provider.plan_chunk(_chunk()).questions))
        )
        for _ in range(8)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert results == [2] * 8


def test_oversized_frames_are_shrunk_or_left_out(monkeypatch: pytest.MonkeyPatch):
    big = FrameImage(data=b"\x89PNG\r\n\x1a\n" + b"\x00" * 4_000_000, format="png")
    monkeypatch.setattr(bedrock, "shrink_image", lambda data: b"\xff\xd8small")
    assert bedrock.image_block(big) == {
        "image": {"format": "jpeg", "source": {"bytes": b"\xff\xd8small"}}
    }

    def fail(data: bytes) -> bytes:
        raise bedrock.MediaError("The image could not be resized.")

    monkeypatch.setattr(bedrock, "shrink_image", fail)
    client = FakeClient(_response("Explained without the frame."))
    reply = _provider(client).explain(_lecture_context(), [], big, "en")
    assert reply == "Explained without the frame."
    first = client.calls[0]["messages"][0]["content"]
    assert not any("image" in block for block in first)


def test_correct_answers_are_spread_over_all_positions():
    # Models tend to put every correct answer first.
    answer = {
        "questions": [
            _question(
                question_text=f"Question {index}?", answer_timestamp_sec=1600.0 + index
            )
            for index in range(8)
        ]
    }
    plan = _provider(FakeClient(_answer(answer))).plan_chunk(
        _chunk(min_questions=6, max_questions=8)
    )
    positions = [q.correct_option_index for q in plan.questions]
    assert sorted(positions) == [0, 0, 1, 1, 2, 2, 3, 3]
    for question in plan.questions:
        assert (
            question.options[question.correct_option_index]
            == "It allows zero repetitions"
        )
        assert sorted(question.options) == sorted(_question()["options"])
