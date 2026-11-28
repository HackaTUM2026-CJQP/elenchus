"""Amazon Bedrock AI provider (mission 3.4.4-3.4.5): slide notes, break slots
and questions, rephrasing, weak-spot practice and explanations.

- One `bedrock-runtime` client in `settings.aws_region` (eu-central-1)
  with connect/read timeouts, using the unified `converse` API for every
  model (text and image blocks are the same for Claude and Nova).
- Throttling and transient service errors are retried with exponential
  backoff and jitter. Access, availability and capability errors (no access
  to the model, unknown profile, images not supported, ...) and exhausted
  retries switch to `settings.bedrock_fallback_model_id`. A model that
  denied access is skipped for a while, so every call doesn't pay for a
  failing request first.
- Claude models get no `temperature` (deprecated for Claude Haiku 5.5;
  their defaults suit these tasks); Nova gets a task-specific one.
- Structured answers (everything but explanations) follow a JSON schema
  built from the task's Pydantic output model (`output_schema.py`). Claude
  gets it as native structured output (`outputConfig`): the schema is
  enforced while decoding and the answer is a JSON text. Nova Pro has no
  structured output, so it gets the schema as a tool's `inputSchema` and
  `toolChoice` forcing the call; the answer is the tool input. Neither
  schema can say everything (four distinct options, times inside the chunk,
  no repeated questions), so every item is still validated with the Pydantic
  output models plus bounds checks. Invalid items are dropped; when too few
  valid ones remain, one repair retry feeds the problems back to the model,
  and the better of both answers wins.
- Explanations are free text: only `text` content blocks are joined into the
  answer; `reasoningContent` and other blocks are ignored.
"""

import json
import logging
import random
import re
import threading
import time
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field, replace
from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from pydantic import BaseModel, ValidationError

from app.config import settings
from app.models import OPTION_COUNT, Language
from app.services.ai import prompts
from app.services.ai.base import (
    AIProvider,
    AIProviderError,
    BreakSlotDraft,
    ChatMessage,
    ChunkContext,
    ChunkPlan,
    FrameImage,
    FrameNoteDraft,
    FrameNotes,
    LectureContext,
    QuestionDraft,
    QuestionList,
    QuestionToRephrase,
    RephrasedQuestion,
    SlideNote,
)
from app.services.ai.output_schema import output_schema
from app.services.media import shrink_image
from app.services.media_base import Keyframe, MediaError
from app.services.redaction import redact

logger = logging.getLogger(__name__)

# Slide notes: frames per converse call and calls in parallel.
SLIDE_BATCH_SIZE = 5
SLIDE_PARALLEL_CALLS = 3
MAX_SLIDE_NOTE_CHARS = 2_000

# Output budgets per task (always explicit: an unset maxTokens reserves the
# model's maximum against the quota).
MAX_TOKENS_SLIDES = 3_000
MAX_TOKENS_PLAN = 8_000
MAX_TOKENS_REPHRASE = 1_500
MAX_TOKENS_WEAK_SPOTS = 5_000
MAX_TOKENS_EXPLAIN = 1_200

# Sampling temperature for models that accept one (not Claude).
TEMPERATURE_SLIDES = 0.1
TEMPERATURE_PLAN = 0.4
TEMPERATURE_REPHRASE = 0.7
TEMPERATURE_WEAK_SPOTS = 0.5
TEMPERATURE_EXPLAIN = 0.3

# Retries of one model on throttling and transient errors.
MAX_ATTEMPTS_PER_MODEL = 4
BACKOFF_BASE_SEC = 1.5
BACKOFF_MAX_SEC = 20.0
# A model that denied access or doesn't exist is skipped for this long.
UNAVAILABLE_MODEL_TTL_SEC = 600.0
# Model times may be off by a little at the edges of a window.
TIME_TOLERANCE_SEC = 5.0
# Converse accepts images up to 3.75 MB; larger frames are shrunk first.
MAX_IMAGE_BYTES = 3_750_000
# Chat history sent along with a follow-up question.
MAX_CHAT_MESSAGES = 12
MAX_CHAT_MESSAGE_CHARS = 4_000

RETRYABLE_CODES = frozenset(
    {
        "ThrottlingException",
        "TooManyRequestsException",
        "ServiceUnavailableException",
        "ServiceUnavailable",
        "InternalServerException",
        "ModelNotReadyException",
        "ModelTimeoutException",
    }
)
# The same credentials fail for every model: switching won't help.
CREDENTIAL_CODES = frozenset(
    {
        "UnrecognizedClientException",
        "InvalidSignatureException",
        "ExpiredTokenException",
        "IncompleteSignature",
        "MissingAuthenticationTokenException",
    }
)
UNAVAILABLE_CODES = frozenset({"AccessDeniedException", "ResourceNotFoundException"})

_OPTION_LABEL_RE = re.compile(r"^\(?[A-Da-d][).:]\s+")
_WHITESPACE_RE = re.compile(r"\s+")
_ARN_RE = re.compile(r"arn:aws[\w-]*:[^\s\"',]*")
_ACCOUNT_RE = re.compile(r"\b\d{12}\b")


def _is_claude(model_id: str) -> bool:
    return "anthropic." in model_id.lower()


def accepts_temperature(model_id: str) -> bool:
    """Claude models (Haiku 5.5 deprecates it) get no temperature."""
    return not _is_claude(model_id)


def supports_native_output(model_id: str) -> bool:
    """Claude on Bedrock supports native structured output (`outputConfig`);
    Nova v1 doesn't and is forced to call a tool with the schema instead.
    (Claude's strict tool use was tried too: Haiku 5.5 then sometimes filled
    the plan with a placeholder and no questions.)"""
    return _is_claude(model_id)


def join_text_blocks(content: Any) -> str:
    """The answer's text: only `text` blocks, ignoring `reasoningContent`
    and anything else."""
    if not isinstance(content, list):
        return ""
    texts = [
        block["text"]
        for block in content
        if isinstance(block, dict) and isinstance(block.get("text"), str)
    ]
    return "\n".join(text for text in texts if text.strip()).strip()


@dataclass(frozen=True, slots=True)
class StructuredOutput:
    """A structured task's answer format: the schema's (or tool's) name and
    description, and the Pydantic model the schema is built from."""

    name: str
    description: str
    model: type[BaseModel]


SLIDE_NOTES = StructuredOutput("slide_notes", "Notes for every frame.", FrameNotes)
CHUNK_PLAN = StructuredOutput(
    "chunk_plan",
    "Break slots and quiz questions for this part of the lecture.",
    ChunkPlan,
)
REPHRASED_QUESTION = StructuredOutput(
    "rephrased_question", "The rephrased question.", RephrasedQuestion
)
PRACTICE_QUESTIONS = StructuredOutput(
    "practice_questions", "The practice questions.", QuestionList
)


@dataclass(frozen=True, slots=True)
class Reply:
    text: str
    model_id: str
    stop_reason: str | None
    content: tuple[dict[str, Any], ...] = ()
    """The answer's content blocks, as returned."""

    @property
    def truncated(self) -> bool:
        return self.stop_reason == "max_tokens"

    def tool_call(self, name: str) -> dict[str, Any] | None:
        """The first call of tool `name` (its `toolUse` block), if any."""
        for block in self.content:
            use = block.get("toolUse")
            if isinstance(use, dict) and use.get("name") == name:
                return use
        return None


@dataclass(slots=True)
class Parsed[T]:
    """A validated answer: the usable value, what was dropped and why, and
    whether it is complete enough to accept without a repair retry."""

    value: T
    problems: list[str] = field(default_factory=list)
    acceptable: bool = True
    usable: bool = True
    score: int = 0


class _Unusable(ValueError):
    """The answer has the wrong shape altogether."""


class BedrockAIProvider(AIProvider):
    """Thread-safe: the boto3 client is, and the only shared state (models
    to skip) is guarded by a lock."""

    def __init__(
        self,
        *,
        client: Any | None = None,
        model_ids: Sequence[str] | None = None,
        sleep: Callable[[float], None] = time.sleep,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._client = client or boto3.client(
            "bedrock-runtime",
            **settings.aws_client_kwargs(),
            config=Config(
                connect_timeout=10,
                read_timeout=settings.ai_timeout_sec,
                # Connection errors once more here; throttling is retried
                # below with model fallback.
                retries={"mode": "standard", "total_max_attempts": 2},
                max_pool_connections=16,
            ),
        )
        configured = model_ids or (
            settings.bedrock_model_id,
            settings.bedrock_fallback_model_id,
        )
        self._models = tuple(dict.fromkeys(m.strip() for m in configured if m.strip()))
        if not self._models:
            raise AIProviderError("No Bedrock model is configured.")
        self._sleep = sleep
        self._clock = clock
        self._unavailable_until: dict[str, float] = {}
        self._lock = threading.Lock()

    # AIProvider

    def describe_slides(
        self, frames: Sequence[Keyframe], language: Language
    ) -> list[SlideNote]:
        ordered = sorted(frames, key=lambda frame: frame.timestamp_sec)
        batches = [
            ordered[index : index + SLIDE_BATCH_SIZE]
            for index in range(0, len(ordered), SLIDE_BATCH_SIZE)
        ]
        if not batches:
            return []
        with ThreadPoolExecutor(
            max_workers=min(SLIDE_PARALLEL_CALLS, len(batches)),
            thread_name_prefix="bedrock-slides",
        ) as executor:
            futures = [
                executor.submit(self._describe_batch, batch, language)
                for batch in batches
            ]
            notes: list[SlideNote] = []
            errors: list[AIProviderError] = []
            for future in futures:
                try:
                    notes.extend(future.result())
                except AIProviderError as error:
                    errors.append(error)
        if errors and len(errors) == len(batches):
            raise errors[0]
        for error in errors:
            logger.warning("Skipped a batch of slide frames: %s", error)
        return sorted(notes, key=lambda note: note.timestamp_sec)

    def plan_chunk(self, context: ChunkContext) -> ChunkPlan:
        return self._ask_structured(
            task="break slots and questions",
            system=prompts.plan_system(context.language),
            content=[{"text": prompts.plan_prompt(context)}],
            output=CHUNK_PLAN,
            parse=lambda data: parse_chunk_plan(data, context),
            max_tokens=MAX_TOKENS_PLAN,
            temperature=TEMPERATURE_PLAN,
        )

    def rephrase_question(
        self, question: QuestionToRephrase, context: LectureContext, language: Language
    ) -> RephrasedQuestion:
        original_index = question.correct_option_index
        target = random.SystemRandom().choice(
            [index for index in range(OPTION_COUNT) if index != original_index]
        )
        lecture = context.lecture
        if lecture.language != language:
            context = _with_language(context, language)
        return self._ask_structured(
            task="rephrased question",
            system=prompts.rephrase_system(language),
            content=[{"text": prompts.rephrase_prompt(question, context, target)}],
            output=REPHRASED_QUESTION,
            parse=lambda data: parse_rephrased(data, question, target),
            max_tokens=MAX_TOKENS_REPHRASE,
            temperature=TEMPERATURE_REPHRASE,
        )

    def weak_spot_questions(
        self, context: LectureContext, count: int, language: Language
    ) -> list[QuestionDraft]:
        if context.lecture.language != language:
            context = _with_language(context, language)
        count = max(1, count)
        return self._ask_structured(
            task="practice questions",
            system=prompts.weak_spot_system(language),
            content=[{"text": prompts.weak_spot_prompt(context, count)}],
            output=PRACTICE_QUESTIONS,
            parse=lambda data: parse_weak_spot_questions(data, context, count),
            max_tokens=MAX_TOKENS_WEAK_SPOTS,
            temperature=TEMPERATURE_WEAK_SPOTS,
        )

    def explain(
        self,
        context: LectureContext,
        messages: Sequence[ChatMessage],
        frame: FrameImage | None,
        language: Language,
    ) -> str:
        image = image_block(frame) if frame is not None else None
        first: list[dict[str, Any]] = [
            {"text": prompts.explain_context(context, image is not None)}
        ]
        if image is not None:
            first.append(image)
        conversation = build_conversation(first, messages)
        for _attempt in range(2):
            reply = self._converse(
                task="explanation",
                system=prompts.explain_system(language),
                messages=conversation,
                max_tokens=MAX_TOKENS_EXPLAIN,
                temperature=TEMPERATURE_EXPLAIN,
            )
            if reply.text:
                return reply.text
            logger.warning("Bedrock returned an empty explanation; asking again")
        raise AIProviderError("The AI model returned an empty explanation.")

    # Slides

    def _describe_batch(
        self, batch: Sequence[Keyframe], language: Language
    ) -> list[SlideNote]:
        content: list[dict[str, Any]] = []
        for number, frame in enumerate(batch, start=1):
            content.append(
                {"text": prompts.slides_frame_label(number, frame.timestamp_sec)}
            )
            content.append(
                {"image": {"format": "jpeg", "source": {"bytes": frame.jpeg}}}
            )
        content.append({"text": prompts.slides_instructions(len(batch))})
        return self._ask_structured(
            task="slide notes",
            system=prompts.slides_system(language),
            content=content,
            output=SLIDE_NOTES,
            parse=lambda data: parse_slide_notes(data, batch),
            max_tokens=MAX_TOKENS_SLIDES,
            temperature=TEMPERATURE_SLIDES,
        )

    # Structured tasks with one repair retry

    def _ask_structured[T](
        self,
        *,
        task: str,
        system: str,
        content: list[dict[str, Any]],
        output: StructuredOutput,
        parse: Callable[[dict[str, Any]], Parsed[T]],
        max_tokens: int,
        temperature: float,
    ) -> T:
        messages: list[dict[str, Any]] = [{"role": "user", "content": content}]
        reply = self._converse(
            task=task,
            system=system,
            messages=messages,
            max_tokens=max_tokens,
            temperature=temperature,
            output=output,
        )
        first, problems = _evaluate(reply, output, parse)
        if first is not None and first.acceptable:
            if first.problems:
                logger.info("Bedrock %s: dropped %s", task, "; ".join(first.problems))
            return first.value

        logger.warning(
            "Bedrock %s from %s needs a repair: %s",
            task,
            reply.model_id,
            "; ".join(problems)[:500],
        )
        repair = [
            *messages,
            *repair_turns(
                reply, output, prompts.repair_prompt(problems, reply.truncated)
            ),
        ]
        try:
            retry = self._converse(
                task=f"{task} (repair)",
                system=system,
                messages=repair,
                max_tokens=max_tokens,
                temperature=temperature,
                output=output,
                prefer=reply.model_id,
            )
        except AIProviderError:
            if first is not None and first.usable:
                return first.value
            raise
        second, second_problems = _evaluate(retry, output, parse)
        if second is not None and second.acceptable:
            return second.value
        candidates = [p for p in (first, second) if p is not None and p.usable]
        if candidates:
            best = max(candidates, key=lambda parsed: parsed.score)
            logger.warning(
                "Bedrock %s still incomplete after the repair; using the best "
                "answer (%s)",
                task,
                "; ".join(best.problems)[:500],
            )
            return best.value
        raise AIProviderError(
            f"The AI model returned no usable {task} "
            f"({'; '.join(second_problems or problems)[:200]})."
        )

    # converse with retries and model fallback

    def _converse(
        self,
        *,
        task: str,
        system: str,
        messages: list[dict[str, Any]],
        max_tokens: int,
        temperature: float | None,
        output: StructuredOutput | None = None,
        prefer: str | None = None,
    ) -> Reply:
        models = self._model_order(prefer)
        last_error: Exception | None = None
        for position, model_id in enumerate(models):
            request = build_request(
                model_id, system, messages, max_tokens, temperature, output
            )
            try:
                return self._converse_one(model_id, task, request)
            except ClientError as error:
                last_error = error
                code = _error_code(error)
                if code in UNAVAILABLE_CODES:
                    self._mark_unavailable(model_id)
                if code in CREDENTIAL_CODES:
                    break
            except BotoCoreError as error:  # timeouts, connection errors
                last_error = error
            if position + 1 < len(models):
                logger.warning(
                    "Bedrock %s with %s failed (%s); falling back to %s",
                    task,
                    model_id,
                    _describe_error(last_error),
                    models[position + 1],
                )
        raise AIProviderError(
            f"Amazon Bedrock could not generate the {task}: "
            f"{_describe_error(last_error)}."
        )

    def _converse_one(self, model_id: str, task: str, request: dict[str, Any]) -> Reply:
        attempt = 1
        while True:
            started = self._clock()
            try:
                response = self._client.converse(**request)
                break
            except ClientError as error:
                code = _error_code(error)
                if code not in RETRYABLE_CODES or attempt >= MAX_ATTEMPTS_PER_MODEL:
                    raise
                delay = min(BACKOFF_MAX_SEC, BACKOFF_BASE_SEC * 2 ** (attempt - 1))
                delay *= random.uniform(0.75, 1.25)
                logger.info(
                    "Bedrock %s: %s from %s, retrying in %.1f s",
                    task,
                    code,
                    model_id,
                    delay,
                )
                self._sleep(delay)
                attempt += 1
        output = response.get("output", {})
        message = output.get("message", {}) if isinstance(output, dict) else {}
        content = message.get("content")
        blocks = (
            [b for b in content if isinstance(b, dict)]
            if isinstance(content, list)
            else []
        )
        reply = Reply(
            text=join_text_blocks(blocks),
            model_id=model_id,
            stop_reason=response.get("stopReason"),
            content=tuple(blocks),
        )
        usage = response.get("usage", {})
        logger.info(
            "Bedrock %s: %s answered in %.1f s (%s in / %s out tokens, stop %s)",
            task,
            model_id,
            self._clock() - started,
            usage.get("inputTokens", "?"),
            usage.get("outputTokens", "?"),
            reply.stop_reason,
        )
        return reply

    def _model_order(self, prefer: str | None) -> list[str]:
        now = self._clock()
        with self._lock:
            available = [
                model
                for model in self._models
                if self._unavailable_until.get(model, 0.0) <= now
            ]
        ordered = available or list(self._models)
        if prefer in ordered:
            ordered = [prefer, *(model for model in ordered if model != prefer)]
        return ordered

    def _mark_unavailable(self, model_id: str) -> None:
        with self._lock:
            self._unavailable_until[model_id] = (
                self._clock() + UNAVAILABLE_MODEL_TTL_SEC
            )


# Requests and conversations


def image_block(frame: FrameImage) -> dict[str, Any] | None:
    """A converse image block for the frame, shrunk to a JPEG when it exceeds
    the models' per-image limit; None (explain without it) if that fails."""
    data, image_format = frame.data, frame.format
    if len(data) > MAX_IMAGE_BYTES:
        try:
            data, image_format = shrink_image(data), "jpeg"
        except MediaError as error:
            logger.warning("Explaining without the %d-byte frame: %s", len(data), error)
            return None
    return {"image": {"format": image_format, "source": {"bytes": data}}}


def build_request(
    model_id: str,
    system: str,
    messages: list[dict[str, Any]],
    max_tokens: int,
    temperature: float | None,
    output: StructuredOutput | None = None,
) -> dict[str, Any]:
    """The `converse` keyword arguments."""
    inference: dict[str, Any] = {"maxTokens": max_tokens}
    if temperature is not None and accepts_temperature(model_id):
        inference["temperature"] = temperature
    request: dict[str, Any] = {
        "modelId": model_id,
        "system": [{"text": system}],
        "messages": messages,
        "inferenceConfig": inference,
    }
    if output is not None and supports_native_output(model_id):
        request["outputConfig"] = native_output_config(output)
    elif output is not None:
        request["toolConfig"] = tool_config(output)
    return request


def native_output_config(output: StructuredOutput) -> dict[str, Any]:
    """Native structured output: the answer is JSON text matching the schema."""
    return {
        "textFormat": {
            "type": "json_schema",
            "structure": {
                "jsonSchema": {
                    "schema": json.dumps(output_schema(output.model, strict=True)),
                    "name": output.name,
                    "description": output.description,
                }
            },
        }
    }


def tool_config(output: StructuredOutput) -> dict[str, Any]:
    """For models without structured output: one tool with the schema as its
    input, and `toolChoice` forcing the model to call it."""
    spec = {
        "name": output.name,
        "description": output.description,
        "inputSchema": {"json": output_schema(output.model, strict=False)},
    }
    return {
        "tools": [{"toolSpec": spec}],
        "toolChoice": {"tool": {"name": output.name}},
    }


def structured_answer(reply: Reply, output: StructuredOutput) -> dict[str, Any]:
    """The answer object: the JSON text of native structured output, or the
    input of the forced tool call."""
    if not supports_native_output(reply.model_id):
        call = reply.tool_call(output.name)
        if call is None:
            raise _Unusable(f"the answer did not call the {output.name} tool")
        if not isinstance(call.get("input"), dict):
            raise _Unusable(f"the {output.name} tool input is not an object")
        return call["input"]
    try:
        answer = json.loads(reply.text)
    except json.JSONDecodeError as error:
        # Only a cut-off or refused answer: the schema is enforced otherwise.
        raise _Unusable(
            f"the answer is not valid JSON ({error.msg} at character {error.pos})"
        ) from None
    if not isinstance(answer, dict):
        raise _Unusable("the answer is not a JSON object")
    return answer


def repair_turns(
    reply: Reply, output: StructuredOutput, feedback: str
) -> list[dict[str, Any]]:
    """The failed answer and the feedback on it, as plain text turns, so the
    repair can go to either model (a tool call in the history would need a
    tool config, which the request for native output doesn't have)."""
    call = reply.tool_call(output.name)
    text = (
        json.dumps(call.get("input"), ensure_ascii=False)
        if call is not None
        else reply.text
    )
    return [
        {"role": "assistant", "content": [{"text": text or "(empty answer)"}]},
        {"role": "user", "content": [{"text": feedback}]},
    ]


def build_conversation(
    context_blocks: list[dict[str, Any]], messages: Sequence[ChatMessage]
) -> list[dict[str, Any]]:
    """A valid converse conversation: the context (and the initial request)
    first, then the chat history, alternating roles and ending with the
    student's message."""
    history = [
        ChatMessage(m.role, m.content.strip()[:MAX_CHAT_MESSAGE_CHARS])
        for m in messages
        if m.content.strip()
    ][-MAX_CHAT_MESSAGES:]
    turns: list[tuple[str, list[dict[str, Any]]]] = []
    if history and history[0].role == "user":
        # The student's first message is the request itself.
        turns.append(("user", [*context_blocks, {"text": history[0].content}]))
        history = history[1:]
    else:
        request = prompts.explain_initial_request()
        turns.append(("user", [*context_blocks, {"text": request}]))
    for message in history:
        if turns[-1][0] == message.role:
            turns[-1][1].append({"text": message.content})
        else:
            turns.append((message.role, [{"text": message.content}]))
    if turns[-1][0] != "user":
        turns.append(("user", [{"text": "Please go on."}]))
    return [{"role": role, "content": content} for role, content in turns]


def _with_language(context: LectureContext, language: Language) -> LectureContext:
    return replace(context, lecture=replace(context.lecture, language=language))


# Parsing and validating answers


def _evaluate[T](
    reply: Reply,
    output: StructuredOutput,
    parse: Callable[[dict[str, Any]], Parsed[T]],
) -> tuple[Parsed[T] | None, list[str]]:
    """The parsed answer (or None) and the problems to report back."""
    try:
        parsed = parse(structured_answer(reply, output))
    except _Unusable as error:
        problem = str(error)
        if reply.truncated:
            problem += " (the answer was cut off at the token limit)"
        return None, [problem]
    return parsed, parsed.problems


def _short_validation(error: ValidationError) -> str:
    parts = []
    for detail in error.errors()[:4]:
        location = ".".join(str(part) for part in detail.get("loc", ())) or "value"
        parts.append(f"{location}: {detail.get('msg', 'invalid')}")
    return "; ".join(parts)


def _validate[M: BaseModel](
    model: type[M], item: Any, label: str
) -> tuple[M | None, str | None]:
    if not isinstance(item, dict):
        return None, f"{label}: expected an object"
    try:
        return model.model_validate(_clean_options(item)), None
    except ValidationError as error:
        return None, f"{label}: {_short_validation(error)}"


def _clean_options(item: dict[str, Any]) -> dict[str, Any]:
    """Remove "A) " style labels the model put in front of every option."""
    options = item.get("options")
    if (
        isinstance(options, list)
        and options
        and all(
            isinstance(option, str) and _OPTION_LABEL_RE.match(option)
            for option in options
        )
    ):
        return {
            **item,
            "options": [_OPTION_LABEL_RE.sub("", option) for option in options],
        }
    return item


def _normalized(text: str) -> str:
    return _WHITESPACE_RE.sub(" ", text).strip().casefold()


def _list_field(data: dict[str, Any], key: str, *, required: bool) -> list[Any]:
    value = data.get(key)
    if value is None and not required:
        return []
    if not isinstance(value, list):
        raise _Unusable(f'"{key}" must be a list')
    return value


def _validate_questions(
    items: Sequence[Any],
    *,
    start_sec: float,
    end_sec: float,
    known: Sequence[str],
) -> tuple[list[QuestionDraft], list[str]]:
    """Valid questions with times inside `[start_sec, end_sec]` (clamped
    within a small tolerance), without repeats; plus what was dropped."""
    seen = {_normalized(text) for text in known}
    kept: list[QuestionDraft] = []
    problems: list[str] = []
    for index, item in enumerate(items):
        label = f"questions[{index}]"
        draft, problem = _validate(QuestionDraft, item, label)
        if draft is None:
            problems.append(problem or label)
            continue
        low, high = start_sec - TIME_TOLERANCE_SEC, end_sec + TIME_TOLERANCE_SEC
        if not low <= draft.answer_timestamp_sec <= high:
            problems.append(
                f"{label}: answer_timestamp_sec {draft.answer_timestamp_sec:.1f} is "
                f"outside {start_sec:.1f}-{end_sec:.1f}"
            )
            continue
        if draft.covered_end_sec < low or draft.covered_start_sec > high:
            problems.append(
                f"{label}: the covered window "
                f"{draft.covered_start_sec:.1f}-{draft.covered_end_sec:.1f} is outside "
                f"{start_sec:.1f}-{end_sec:.1f}"
            )
            continue
        key = _normalized(draft.question_text)
        if key in seen:
            problems.append(f"{label}: repeats an existing question")
            continue
        seen.add(key)
        kept.append(
            draft.model_copy(
                update={
                    "answer_timestamp_sec": _clamp(
                        draft.answer_timestamp_sec, start_sec, end_sec
                    ),
                    "covered_start_sec": _clamp(
                        draft.covered_start_sec, start_sec, end_sec
                    ),
                    "covered_end_sec": _clamp(
                        draft.covered_end_sec, start_sec, end_sec
                    ),
                }
            )
        )
    return kept, problems


def parse_chunk_plan(data: dict[str, Any], context: ChunkContext) -> Parsed[ChunkPlan]:
    start, end = context.chunk_start_sec, context.chunk_end_sec
    problems: list[str] = []
    slots: list[BreakSlotDraft] = []
    for index, item in enumerate(_list_field(data, "break_slots", required=False)):
        slot, problem = _validate(BreakSlotDraft, item, f"break_slots[{index}]")
        if slot is None:
            problems.append(problem or f"break_slots[{index}]")
        elif (
            not start - TIME_TOLERANCE_SEC
            <= slot.timestamp_sec
            <= end + TIME_TOLERANCE_SEC
        ):
            problems.append(
                f"break_slots[{index}]: timestamp_sec {slot.timestamp_sec:.1f} is "
                f"outside {start:.1f}-{end:.1f}"
            )
        else:
            slots.append(slot)
    questions, question_problems = _validate_questions(
        _list_field(data, "questions", required=True),
        start_sec=start,
        end_sec=end,
        known=context.existing_questions,
    )
    problems += question_problems
    if len(questions) < context.min_questions:
        problems.append(
            f"only {len(questions)} valid question(s); {context.min_questions}-"
            f"{context.max_questions} are needed"
        )
    return Parsed(
        value=ChunkPlan(
            break_slots=slots, questions=balance_answer_positions(questions)
        ),
        problems=problems,
        acceptable=len(questions) >= context.min_questions,
        usable=bool(questions),
        score=len(questions),
    )


def parse_weak_spot_questions(
    data: dict[str, Any], context: LectureContext, count: int
) -> Parsed[list[QuestionDraft]]:
    questions, problems = _validate_questions(
        _list_field(data, "questions", required=True),
        start_sec=context.window_start_sec,
        end_sec=context.window_end_sec,
        known=context.avoid_questions,
    )
    if len(questions) < count:
        problems.append(f"only {len(questions)} valid question(s); {count} are needed")
    return Parsed(
        value=balance_answer_positions(questions[:count]),
        problems=problems,
        acceptable=len(questions) >= count,
        usable=bool(questions),
        score=min(len(questions), count),
    )


def balance_answer_positions[Q: QuestionDraft](
    questions: Sequence[Q], rng: random.Random | None = None
) -> list[Q]:
    """Shuffle each question's options so the correct answers spread evenly
    over A-D: models tend to put most of them first, which students learn to
    exploit. Distractors are shuffled too."""
    rng = rng or random.SystemRandom()
    targets: list[int] = []
    while len(targets) < len(questions):
        block = list(range(OPTION_COUNT))
        rng.shuffle(block)
        targets += block
    balanced = []
    for question, target in zip(questions, targets, strict=False):
        correct = question.options[question.correct_option_index]
        options = [
            option
            for index, option in enumerate(question.options)
            if index != question.correct_option_index
        ]
        rng.shuffle(options)
        options.insert(target, correct)
        balanced.append(
            question.model_copy(
                update={"options": options, "correct_option_index": target}
            )
        )
    return balanced


def parse_rephrased(
    data: dict[str, Any], original: QuestionToRephrase, target_index: int
) -> Parsed[RephrasedQuestion]:
    draft, problem = _validate(RephrasedQuestion, data, "answer")
    if draft is None:
        raise _Unusable(problem or "invalid answer")
    problems = []
    known = {_normalized(original.question_text)}
    known |= {_normalized(text) for text in original.previous_rephrasings}
    if _normalized(draft.question_text) in known:
        problems.append("question_text repeats the original or an earlier rephrasing")
    old_distractors = {
        _normalized(option)
        for index, option in enumerate(original.options)
        if index != original.correct_option_index
    }
    reused = [
        option
        for index, option in enumerate(draft.options)
        if index != draft.correct_option_index
        and _normalized(option) in old_distractors
    ]
    if len(reused) > 1:
        problems.append(
            "most distractors are reused from the original; write fresh ones"
        )
    draft = _move_correct_option(draft, target_index)
    return Parsed(
        value=draft,
        problems=problems,
        acceptable=not problems,
        usable=True,
        score=2 - len(problems),
    )


def _move_correct_option(question: RephrasedQuestion, target: int) -> RephrasedQuestion:
    """Put the correct option at `target` (swapping), so the answer's
    position always differs from the original question's."""
    current = question.correct_option_index
    if current == target:
        return question
    options = list(question.options)
    options[current], options[target] = options[target], options[current]
    return question.model_copy(
        update={"options": options, "correct_option_index": target}
    )


def parse_slide_notes(
    data: dict[str, Any], batch: Sequence[Keyframe]
) -> Parsed[list[SlideNote]]:
    notes: dict[int, SlideNote] = {}
    problems = []
    for position, item in enumerate(_list_field(data, "frames", required=True)):
        label = f"frames[{position}]"
        draft, problem = _validate(FrameNoteDraft, item, label)
        if draft is None:
            problems.append(problem or label)
            continue
        if draft.frame > len(batch):
            problems.append(f"{label}: frame must be 1..{len(batch)}")
            continue
        if not draft.is_slide or not draft.markdown:
            continue
        notes.setdefault(
            draft.frame,
            SlideNote(
                timestamp_sec=batch[draft.frame - 1].timestamp_sec,
                markdown=draft.markdown[:MAX_SLIDE_NOTE_CHARS],
            ),
        )
    return Parsed(
        value=[notes[number] for number in sorted(notes)],
        problems=problems,
        acceptable=True,
        usable=True,
        score=len(notes),
    )


# Errors


def _error_code(error: ClientError) -> str:
    return str(error.response.get("Error", {}).get("Code", ""))


def _describe_error(error: Exception | None) -> str:
    if isinstance(error, ClientError):
        code = _error_code(error)
        if code in UNAVAILABLE_CODES:
            return f"{code} (no access to the model)"
        if code in RETRYABLE_CODES:
            return f"{code} (still failing after retries)"
        message = _redact(str(error.response.get("Error", {}).get("Message", "")))
        return f"{code}: {message[:160]}" if message else code or "unknown error"
    if isinstance(error, BotoCoreError):
        return type(error).__name__
    return "no model answered"


def _redact(text: str) -> str:
    """No ARNs, account IDs or tokens in user-facing messages."""
    return redact(_ACCOUNT_RE.sub("<account>", _ARN_RE.sub("<arn>", text)))


def _clamp(value: float, low: float, high: float) -> float:
    return round(min(max(value, low), high), 2)
