"""Ollama AI provider: the chat requests (schema as `format`, thinking off,
one context window), the repair retry, images only for vision models, the
explanation conversation and the user-facing errors. A scripted client
stands in for Ollama, so no model runs."""

import json
import threading
from typing import Any
from uuid import uuid4

import httpx
import pytest
from ollama import ChatResponse, Message, ResponseError, ShowResponse

from app.config import settings
from app.services.ai import ollama as ollama_module
from app.services.ai.base import (
    AIProviderError,
    ChatMessage,
    ChunkContext,
    FrameImage,
    LectureContext,
    LectureInfo,
    QuestionToRephrase,
    SlideNote,
)
from app.services.ai.ollama import OllamaAIProvider, prepare_image
from app.services.media_base import Keyframe, MediaError
from app.services.timeline import Silence
from app.services.transcription.base import TranscriptSegment

MODEL = "qwen3.5:9b"
LECTURE = LectureInfo(
    55140, "W10U05 Regular expressions", "Introduction to Programming", "en"
)
SEGMENTS = [
    TranscriptSegment(1550.0, 1556.0, "Welcome back."),
    TranscriptSegment(1600.0, 1610.0, "The star repeats the previous token."),
    TranscriptSegment(1700.0, 1712.0, "The plus needs at least one match."),
]
# The start of a JPEG whose frame header says 1920 x 1080.
WIDE_JPEG = b"\xff\xd8\xff\xc0\x00\x11\x08\x04\x38\x07\x80" + b"\x00" * 64
SMALL_JPEG = b"\xff\xd8\xff\xc0\x00\x11\x08\x00\x18\x00\x20" + b"\x00" * 64


def _question(**overrides: Any) -> dict[str, Any]:
    question = {
        "question_text": "Why does a* match the empty string but a+ not?",
        "correct_answer": "It allows zero repetitions",
        "distractors": [
            "It escapes the letter",
            "It anchors the match",
            "It matches any character",
        ],
        "explanation": "The star allows zero repetitions, the plus at least one.",
        "covered_start_sec": 1600.0,
        "covered_end_sec": 1712.0,
        "answer_timestamp_sec": 1600.0,
        "topic_tag": "star vs plus",
        "importance_score": 8,
    }
    question.update(overrides)
    return question


def _second_question() -> dict[str, Any]:
    return _question(
        question_text="What does the plus require?",
        correct_answer="At least one match",
        answer_timestamp_sec=1700.0,
    )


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


def _lecture_context() -> LectureContext:
    return LectureContext(
        lecture=LECTURE,
        window_start_sec=1535.0,
        window_end_sec=1835.0,
        segments=SEGMENTS,
        slides=[],
        uploaded_slides_text=None,
    )


def _reply(content: Any, done_reason: str = "stop") -> ChatResponse:
    text = content if isinstance(content, str) else json.dumps(content)
    return ChatResponse(
        model=MODEL,
        message=Message(role="assistant", content=text),
        done=True,
        done_reason=done_reason,
        prompt_eval_count=100,
        eval_count=50,
    )


class FakeOllama:
    """Scripted `chat`: each entry is a ChatResponse or an exception to
    raise. `show` reports `capabilities`, or raises `show_error`."""

    def __init__(
        self,
        *script: Any,
        capabilities: tuple[str, ...] = ("completion", "vision", "thinking"),
        show_error: BaseException | None = None,
    ) -> None:
        self.script = list(script)
        self.capabilities = capabilities
        self.show_error = show_error
        self.calls: list[dict[str, Any]] = []
        self.shows = 0
        self._lock = threading.Lock()

    def chat(self, **request: Any) -> ChatResponse:
        with self._lock:
            self.calls.append(request)
            entry = self.script.pop(0)
        if isinstance(entry, BaseException):
            raise entry
        return entry

    def show(self, model: str) -> ShowResponse:
        self.shows += 1
        if self.show_error is not None:
            raise self.show_error
        return ShowResponse(capabilities=list(self.capabilities), model_info={})


def _provider(client: FakeOllama, sleeps: list[float] | None = None):
    return OllamaAIProvider(
        client=client,
        model=MODEL,
        sleep=(sleeps if sleeps is not None else []).append,
    )


def _images(message: dict[str, Any]) -> list[bytes]:
    return [image.value for image in message.get("images", [])]


class TestStructuredTasks:
    def test_plan_request_and_answer(self):
        client = FakeOllama(
            _reply(
                {
                    "break_slots": [
                        {"timestamp_sec": 1712.0, "quality_score": 0.9, "reason": "x"}
                    ],
                    "questions": [_question(), _second_question()],
                }
            )
        )
        plan = _provider(client).plan_chunk(_chunk())

        assert [q.question_text for q in plan.questions] == [
            _question()["question_text"],
            "What does the plus require?",
        ]
        assert [slot.timestamp_sec for slot in plan.break_slots] == [1712.0]
        (request,) = client.calls
        assert request["model"] == MODEL
        assert request["think"] is False
        assert request["keep_alive"] == settings.ollama_keep_alive
        assert request["options"] == {
            "num_ctx": settings.ollama_num_ctx,
            "num_predict": ollama_module.MAX_TOKENS_PLAN,
            "temperature": ollama_module.TEMPERATURE_PLAN,
        }
        assert set(request["format"]["properties"]) == {"break_slots", "questions"}
        system, user = request["messages"]
        assert system["role"] == "system"
        assert user["role"] == "user"
        assert "The star repeats the previous token." in user["content"]
        assert "images" not in user

    def test_models_without_thinking_get_no_think_flag(self):
        client = FakeOllama(
            _reply({"break_slots": [], "questions": [_question(), _second_question()]}),
            capabilities=("completion",),
        )
        _provider(client).plan_chunk(_chunk())
        assert "think" not in client.calls[0]

    def test_capabilities_are_asked_once(self):
        answer = {"break_slots": [], "questions": [_question(), _second_question()]}
        client = FakeOllama(_reply(answer), _reply(answer))
        provider = _provider(client)
        provider.plan_chunk(_chunk())
        provider.plan_chunk(_chunk())
        assert client.shows == 1

    def test_too_few_questions_get_one_repair(self):
        client = FakeOllama(
            _reply({"break_slots": [], "questions": [_question()]}),
            _reply({"break_slots": [], "questions": [_question(), _second_question()]}),
        )
        plan = _provider(client).plan_chunk(_chunk())

        assert len(plan.questions) == 2
        repair = client.calls[1]["messages"]
        assert repair[-2]["role"] == "assistant"
        assert json.loads(repair[-2]["content"])["questions"] == [_question()]
        assert repair[-1]["role"] == "user"
        assert "only 1 valid question(s)" in repair[-1]["content"]
        assert client.calls[1]["format"] == client.calls[0]["format"]

    def test_a_cut_off_answer_is_reported_as_such(self):
        client = FakeOllama(
            _reply('{"break_slots": [], "questions": [{"question', "length"),
            _reply({"break_slots": [], "questions": [_question(), _second_question()]}),
        )
        _provider(client).plan_chunk(_chunk())
        feedback = client.calls[1]["messages"][-1]["content"]
        assert "not valid JSON" in feedback
        assert "cut off" in feedback

    def test_the_better_answer_wins_when_the_repair_fails_too(self):
        client = FakeOllama(
            _reply({"break_slots": [], "questions": [_question()]}),
            _reply("not json"),
        )
        plan = _provider(client).plan_chunk(_chunk())
        assert [q.question_text for q in plan.questions] == [
            _question()["question_text"]
        ]

    def test_no_usable_answer_raises(self):
        client = FakeOllama(_reply("not json"), _reply("[]"))
        with pytest.raises(AIProviderError, match="no usable break slots"):
            _provider(client).plan_chunk(_chunk())

    def test_rephrase(self):
        client = FakeOllama(
            _reply(
                {
                    "question_text": "Which quantifier accepts zero occurrences?",
                    "correct_answer": "The star",
                    "distractors": ["The plus", "The dot", "The caret"],
                    "explanation": "Only the star allows zero repetitions.",
                }
            )
        )
        rephrased = _provider(client).rephrase_question(
            QuestionToRephrase(
                question_id=uuid4(),
                question_text=_question()["question_text"],
                options=["It allows zero repetitions", "a", "b", "c"],
                correct_option_index=0,
                explanation="",
                topic_tag="star vs plus",
                answer_timestamp_sec=1600.0,
            ),
            _lecture_context(),
            "de",
        )
        assert rephrased.correct_answer == "The star"
        request = client.calls[0]
        assert "German" in request["messages"][0]["content"]
        assert set(request["format"]["properties"]) >= {
            "question_text",
            "correct_answer",
            "distractors",
        }


class TestImages:
    def _frames(self, count: int) -> list[Keyframe]:
        return [
            Keyframe(
                timestamp_sec=1600.0 + 30 * index, jpeg=SMALL_JPEG + bytes([index])
            )
            for index in range(count)
        ]

    def test_slides_go_in_batches_with_the_images_in_order(self):
        frames = self._frames(6)
        client = FakeOllama(
            _reply(
                {
                    "frames": [
                        {"frame": 1, "is_slide": True, "markdown": "### A"},
                        {"frame": 2, "is_slide": False, "markdown": ""},
                        {"frame": 5, "is_slide": True, "markdown": "### E"},
                    ]
                }
            ),
            _reply({"frames": [{"frame": 1, "is_slide": True, "markdown": "### F"}]}),
        )
        notes = _provider(client).describe_slides(list(reversed(frames)), "en")

        assert [(n.timestamp_sec, n.markdown) for n in notes] == [
            (1600.0, "### A"),
            (1720.0, "### E"),
            (1750.0, "### F"),
        ]
        first = client.calls[0]["messages"][1]
        assert _images(first) == [frame.jpeg for frame in frames[:5]]
        assert "Frame 1 (at 1600.0 s):" in first["content"]
        assert "Frame 5 (at 1720.0 s):" in first["content"]
        assert _images(client.calls[1]["messages"][1]) == [frames[5].jpeg]

    def test_a_model_without_vision_skips_the_slides(self):
        client = FakeOllama(capabilities=("completion",))
        assert _provider(client).describe_slides(self._frames(3), "en") == []
        assert client.calls == []

    def test_one_failed_batch_is_skipped(self):
        client = FakeOllama(
            ResponseError("bad request", 400),
            _reply({"frames": [{"frame": 1, "is_slide": True, "markdown": "### F"}]}),
        )
        notes = _provider(client).describe_slides(self._frames(6), "en")
        assert [note.markdown for note in notes] == ["### F"]

    def test_large_images_are_shrunk(self, monkeypatch: pytest.MonkeyPatch):
        shrunk: list[bytes] = []

        def shrink(data: bytes) -> bytes:
            shrunk.append(data)
            return b"\xff\xd8small"

        monkeypatch.setattr(ollama_module, "shrink_image", shrink)
        assert prepare_image(SMALL_JPEG) == SMALL_JPEG
        assert prepare_image(WIDE_JPEG) == b"\xff\xd8small"
        big = SMALL_JPEG + b"\x00" * ollama_module.MAX_IMAGE_BYTES
        assert prepare_image(big) == b"\xff\xd8small"
        assert shrunk == [WIDE_JPEG, big]

        def fail(data: bytes) -> bytes:
            raise MediaError("The image could not be resized.")

        monkeypatch.setattr(ollama_module, "shrink_image", fail)
        assert prepare_image(WIDE_JPEG) is None

    def test_png_width(self):
        png = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\x0dIHDR" + (640).to_bytes(4, "big")
        assert ollama_module._width(png + b"\x00" * 8) == 640


class TestExplain:
    def test_first_explanation_with_the_frame(self):
        client = FakeOllama(_reply("The star allows zero repetitions."))
        frame = FrameImage(data=SMALL_JPEG, format="jpeg")
        answer = _provider(client).explain(_lecture_context(), [], frame, "en")

        assert answer == "The star allows zero repetitions."
        request = client.calls[0]
        assert "format" not in request
        system, user = request["messages"]
        assert system["role"] == "system"
        assert _images(user) == [SMALL_JPEG]
        assert "Explain what just happened" in user["content"]

    def test_follow_up_keeps_the_conversation(self):
        client = FakeOllama(_reply("Because the plus needs one match."))
        history = [
            ChatMessage("assistant", "The star allows zero repetitions."),
            ChatMessage("user", "And the plus?"),
        ]
        _provider(client).explain(_lecture_context(), history, None, "en")
        roles = [message["role"] for message in client.calls[0]["messages"]]
        assert roles == ["system", "user", "assistant", "user"]
        assert client.calls[0]["messages"][-1]["content"] == "And the plus?"

    def test_a_model_without_vision_explains_without_the_frame(self):
        client = FakeOllama(_reply("Explained."), capabilities=("completion",))
        frame = FrameImage(data=SMALL_JPEG, format="jpeg")
        _provider(client).explain(_lecture_context(), [], frame, "en")
        assert "images" not in client.calls[0]["messages"][1]

    def test_two_empty_answers_raise(self):
        client = FakeOllama(_reply(""), _reply("  "))
        with pytest.raises(AIProviderError, match="empty explanation"):
            _provider(client).explain(_lecture_context(), [], None, "en")


class TestErrors:
    def test_a_missing_model_says_how_to_install_it(self):
        client = FakeOllama(show_error=ResponseError(f"model '{MODEL}' not found", 404))
        with pytest.raises(AIProviderError, match=r"ollama pull qwen3\.5:9b"):
            _provider(client).explain(_lecture_context(), [], None, "en")

    def test_ollama_not_running(self):
        client = FakeOllama(show_error=ConnectionError("Failed to connect"))
        with pytest.raises(AIProviderError, match="not reachable"):
            _provider(client).plan_chunk(_chunk())

    def test_a_server_error_is_retried_once(self):
        sleeps: list[float] = []
        client = FakeOllama(
            ResponseError("llama runner process has terminated", 500),
            _reply("Explained."),
        )
        answer = _provider(client, sleeps).explain(_lecture_context(), [], None, "en")
        assert answer == "Explained."
        assert sleeps == [ollama_module.RETRY_DELAY_SEC]

    def test_a_second_server_error_fails(self):
        client = FakeOllama(
            ResponseError("out of memory", 500), ResponseError("out of memory", 500)
        )
        with pytest.raises(AIProviderError, match="out of memory"):
            _provider(client).explain(_lecture_context(), [], None, "en")

    def test_a_timeout_fails_at_once(self):
        client = FakeOllama(httpx.ReadTimeout("timed out"))
        with pytest.raises(AIProviderError, match="took longer than"):
            _provider(client).explain(_lecture_context(), [], None, "en")
        assert len(client.calls) == 1
