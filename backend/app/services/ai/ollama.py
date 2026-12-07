"""Local AI provider on Ollama (`AI_PROVIDER=ollama`): slide notes, break
slots and questions, rephrasing, weak-spot practice and explanations, all
from one model that runs on this machine (`settings.ollama_model`).

- `/api/chat` through the `ollama` client at `settings.ollama_host`, each
  request bounded by `settings.ai_timeout_sec`.
- Structured answers (everything but explanations) pass the JSON schema of
  the task's output model as `format`: Ollama constrains decoding to it, so
  the answer is JSON text. A schema can't say everything (distinct answers,
  times inside the chunk, no repeated questions), so the answer is validated
  like every provider's (`structured.py`): invalid items are dropped, and
  when too few valid ones remain, one repair retry feeds the problems back
  and the better of both answers wins.
- Thinking is off for models that have it: these tasks don't need it, and on
  a laptop it multiplies the time to an answer.
- Every request uses the same context window (`settings.ollama_num_ctx`):
  Ollama reloads a model whenever the window changes, and its default (a few
  thousand tokens on a laptop) would silently cut a chunk's transcript.
- Images (slide frames, the frame a student sends) only go to a model with
  the `vision` capability (`/api/show`). Without it, slide notes are skipped
  and explanations go without the frame. Frames are shrunk to at most
  1280 px wide first: vision models spend tokens, and so time, per pixel.
- Requests are not serialized here: Ollama queues what it can't run in
  parallel. Slide batches go one after another for the same reason.
"""

import json
import logging
import threading
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

import httpx
from ollama import Client, Image, ResponseError

from app.config import settings
from app.models import Language
from app.services.ai import prompts
from app.services.ai.base import (
    AIProvider,
    AIProviderError,
    ChatMessage,
    ChunkContext,
    ChunkPlan,
    FrameImage,
    LectureContext,
    QuestionDraft,
    QuestionToRephrase,
    RephrasedQuestion,
    SlideNote,
)
from app.services.ai.output_schema import output_schema
from app.services.ai.structured import (
    CHUNK_PLAN,
    PRACTICE_QUESTIONS,
    REPHRASED_QUESTION,
    SLIDE_NOTES,
    Parsed,
    StructuredOutput,
    UnusableAnswer,
    build_conversation,
    parse_chunk_plan,
    parse_rephrased,
    parse_slide_notes,
    parse_weak_spot_questions,
    with_language,
)
from app.services.media import MAX_FRAME_WIDTH, shrink_image
from app.services.media_base import Keyframe, MediaError

logger = logging.getLogger(__name__)

# Slide frames per request.
SLIDE_BATCH_SIZE = 5

# Output budgets per task, in tokens.
MAX_TOKENS_SLIDES = 3_000
MAX_TOKENS_PLAN = 8_000
MAX_TOKENS_REPHRASE = 1_500
MAX_TOKENS_WEAK_SPOTS = 5_000
MAX_TOKENS_EXPLAIN = 1_200

TEMPERATURE_SLIDES = 0.1
TEMPERATURE_PLAN = 0.4
TEMPERATURE_REPHRASE = 0.7
TEMPERATURE_WEAK_SPOTS = 0.5
TEMPERATURE_EXPLAIN = 0.3

# Attempts per request when Ollama fails on its side (5xx, dropped
# connection), e.g. while it swaps models.
MAX_ATTEMPTS = 2
RETRY_DELAY_SEC = 2.0
# Frames up to this size are sent as they are (when not too wide either).
MAX_IMAGE_BYTES = 1_500_000


@dataclass(frozen=True, slots=True)
class Reply:
    text: str
    truncated: bool
    """The answer hit the token budget (`done_reason` "length")."""


class OllamaAIProvider(AIProvider):
    """Thread-safe: the `ollama` client is (one `httpx.Client`), and the
    only shared state, the model's capabilities, is guarded by a lock."""

    def __init__(
        self,
        *,
        client: Any | None = None,
        model: str | None = None,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._client = client or Client(
            host=settings.ollama_host,
            timeout=httpx.Timeout(settings.ai_timeout_sec, connect=10.0),
        )
        self._model = (model or settings.ollama_model).strip()
        if not self._model:
            raise AIProviderError("No local AI model is configured.")
        self._sleep = sleep
        self._capabilities: frozenset[str] | None = None
        self._lock = threading.Lock()

    @property
    def model(self) -> str:
        return self._model

    # AIProvider

    def describe_slides(
        self, frames: Sequence[Keyframe], language: Language
    ) -> list[SlideNote]:
        ordered = sorted(frames, key=lambda frame: frame.timestamp_sec)
        if not ordered:
            return []
        if not self._sees_images():
            logger.info("%s has no vision; skipping slide notes", self._model)
            return []
        notes: list[SlideNote] = []
        errors: list[AIProviderError] = []
        batches = [
            ordered[index : index + SLIDE_BATCH_SIZE]
            for index in range(0, len(ordered), SLIDE_BATCH_SIZE)
        ]
        for batch in batches:
            try:
                notes.extend(self._describe_batch(batch, language))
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
            user=_user(prompts.plan_prompt(context)),
            output=CHUNK_PLAN,
            parse=lambda data: parse_chunk_plan(data, context),
            max_tokens=MAX_TOKENS_PLAN,
            temperature=TEMPERATURE_PLAN,
        )

    def rephrase_question(
        self, question: QuestionToRephrase, context: LectureContext, language: Language
    ) -> RephrasedQuestion:
        if context.lecture.language != language:
            context = with_language(context, language)
        return self._ask_structured(
            task="rephrased question",
            system=prompts.rephrase_system(language),
            user=_user(prompts.rephrase_prompt(question, context)),
            output=REPHRASED_QUESTION,
            parse=lambda data: parse_rephrased(data, question),
            max_tokens=MAX_TOKENS_REPHRASE,
            temperature=TEMPERATURE_REPHRASE,
        )

    def weak_spot_questions(
        self, context: LectureContext, count: int, language: Language
    ) -> list[QuestionDraft]:
        if context.lecture.language != language:
            context = with_language(context, language)
        count = max(1, count)
        return self._ask_structured(
            task="practice questions",
            system=prompts.weak_spot_system(language),
            user=_user(prompts.weak_spot_prompt(context, count)),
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
        image = (
            prepare_image(frame.data)
            if frame is not None and self._sees_images()
            else None
        )
        blocks: list[dict[str, Any]] = [
            {"text": prompts.explain_context(context, image is not None)}
        ]
        if image is not None:
            blocks.append({"image": image})
        conversation = [
            {"role": "system", "content": prompts.explain_system(language)},
            *(to_ollama_message(turn) for turn in build_conversation(blocks, messages)),
        ]
        for _attempt in range(2):
            reply = self._chat(
                task="explanation",
                messages=conversation,
                max_tokens=MAX_TOKENS_EXPLAIN,
                temperature=TEMPERATURE_EXPLAIN,
            )
            if reply.text:
                return reply.text
            logger.warning(
                "%s returned an empty explanation; asking again", self._model
            )
        raise AIProviderError("The AI model returned an empty explanation.")

    # Slides

    def _describe_batch(
        self, batch: Sequence[Keyframe], language: Language
    ) -> list[SlideNote]:
        # Ollama puts a message's images in order before its text, so the
        # labels say which image is which frame.
        labels = "\n".join(
            prompts.slides_frame_label(number, frame.timestamp_sec)
            for number, frame in enumerate(batch, start=1)
        )
        text = (
            f"The {len(batch)} images are these frames, in this order:\n{labels}\n\n"
            f"{prompts.slides_instructions(len(batch))}"
        )
        images = [prepare_image(frame.jpeg) for frame in batch]
        return self._ask_structured(
            task="slide notes",
            system=prompts.slides_system(language),
            user=_user(text, [image for image in images if image is not None]),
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
        user: dict[str, Any],
        output: StructuredOutput,
        parse: Callable[[dict[str, Any]], Parsed[T]],
        max_tokens: int,
        temperature: float,
    ) -> T:
        messages = [{"role": "system", "content": system}, user]
        schema = output_schema(output.model, strict=True)
        reply = self._chat(
            task=task,
            messages=messages,
            max_tokens=max_tokens,
            temperature=temperature,
            schema=schema,
        )
        first, problems = _evaluate(reply, parse)
        if first is not None and first.acceptable:
            if first.problems:
                logger.info("Ollama %s: dropped %s", task, "; ".join(first.problems))
            return first.value

        logger.warning(
            "Ollama %s from %s needs a repair: %s",
            task,
            self._model,
            "; ".join(problems)[:500],
        )
        repair = [
            *messages,
            {"role": "assistant", "content": reply.text or "(empty answer)"},
            {
                "role": "user",
                "content": prompts.repair_prompt(problems, reply.truncated),
            },
        ]
        try:
            retry = self._chat(
                task=f"{task} (repair)",
                messages=repair,
                max_tokens=max_tokens,
                temperature=temperature,
                schema=schema,
            )
        except AIProviderError:
            if first is not None and first.usable:
                return first.value
            raise
        second, second_problems = _evaluate(retry, parse)
        if second is not None and second.acceptable:
            return second.value
        candidates = [p for p in (first, second) if p is not None and p.usable]
        if candidates:
            best = max(candidates, key=lambda parsed: parsed.score)
            logger.warning(
                "Ollama %s still incomplete after the repair; using the best "
                "answer (%s)",
                task,
                "; ".join(best.problems)[:500],
            )
            return best.value
        raise AIProviderError(
            f"The AI model returned no usable {task} "
            f"({'; '.join(second_problems or problems)[:200]})."
        )

    # Requests

    def _chat(
        self,
        *,
        task: str,
        messages: list[dict[str, Any]],
        max_tokens: int,
        temperature: float,
        schema: dict[str, Any] | None = None,
    ) -> Reply:
        request: dict[str, Any] = {
            "model": self._model,
            "messages": messages,
            "options": {
                "num_ctx": settings.ollama_num_ctx,
                "num_predict": max_tokens,
                "temperature": temperature,
            },
            "keep_alive": settings.ollama_keep_alive,
        }
        if schema is not None:
            request["format"] = schema
        if "thinking" in self._get_capabilities():
            request["think"] = False
        attempt = 1
        while True:
            started = time.monotonic()
            try:
                response = self._client.chat(**request)
                break
            except ResponseError as error:
                if error.status_code == 404:
                    raise AIProviderError(_not_installed(self._model)) from error
                if error.status_code < 500 or attempt >= MAX_ATTEMPTS:
                    raise AIProviderError(
                        f"The local AI model could not generate the {task} "
                        f"({str(error.error)[:160]})."
                    ) from error
                last: Exception = error
            except httpx.TimeoutException as error:
                raise AIProviderError(
                    f"The local AI model took longer than "
                    f"{settings.ai_timeout_sec:.0f} s for the {task}."
                ) from error
            except (ConnectionError, httpx.TransportError) as error:
                if attempt >= MAX_ATTEMPTS:
                    raise AIProviderError(_unreachable()) from error
                last = error
            logger.info(
                "Ollama %s: %s, retrying in %.0f s", task, last, RETRY_DELAY_SEC
            )
            self._sleep(RETRY_DELAY_SEC)
            attempt += 1
        message = getattr(response, "message", None)
        text = (getattr(message, "content", None) or "").strip()
        reply = Reply(text=text, truncated=response.done_reason == "length")
        logger.info(
            "Ollama %s: %s answered in %.1f s (%s in / %s out tokens, %s)",
            task,
            self._model,
            time.monotonic() - started,
            response.prompt_eval_count,
            response.eval_count,
            response.done_reason,
        )
        return reply

    def _sees_images(self) -> bool:
        return "vision" in self._get_capabilities()

    def _get_capabilities(self) -> frozenset[str]:
        """What the model can do (`completion`, `vision`, `thinking`, ...),
        asked once. A failed lookup counts as text only, without caching."""
        with self._lock:
            if self._capabilities is not None:
                return self._capabilities
        try:
            shown = self._client.show(self._model)
        except ResponseError as error:
            if error.status_code == 404:
                raise AIProviderError(_not_installed(self._model)) from error
            logger.warning("Ollama could not describe %s: %s", self._model, error)
            return frozenset()
        except (ConnectionError, httpx.TransportError) as error:
            raise AIProviderError(_unreachable()) from error
        capabilities = frozenset(getattr(shown, "capabilities", None) or ())
        logger.info("Ollama model %s: %s", self._model, ", ".join(sorted(capabilities)))
        with self._lock:
            self._capabilities = capabilities
        return capabilities


# Messages and images


def _user(text: str, images: Sequence[bytes] = ()) -> dict[str, Any]:
    message: dict[str, Any] = {"role": "user", "content": text}
    if images:
        message["images"] = [Image(value=image) for image in images]
    return message


def to_ollama_message(turn: Mapping[str, Any]) -> dict[str, Any]:
    """A conversation turn of text and image blocks (`build_conversation`)
    as an Ollama message: the texts joined, the images attached."""
    texts = [block["text"] for block in turn["content"] if "text" in block]
    images = [block["image"] for block in turn["content"] if "image" in block]
    message: dict[str, Any] = {"role": turn["role"], "content": "\n\n".join(texts)}
    if images:
        message["images"] = [Image(value=image) for image in images]
    return message


def prepare_image(data: bytes) -> bytes | None:
    """The image as sent to the model: shrunk to a JPEG at most 1280 px wide
    when it is larger than that; None (go without it) if that fails."""
    if len(data) <= MAX_IMAGE_BYTES and _width(data) <= MAX_FRAME_WIDTH:
        return data
    try:
        return shrink_image(data)
    except MediaError as error:
        logger.warning("Going without a %d-byte image: %s", len(data), error)
        return None


def _width(data: bytes) -> int:
    """The pixel width of a PNG or JPEG, or a large number when unknown."""
    if data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) >= 24:
        return int.from_bytes(data[16:20], "big")
    if data[:2] == b"\xff\xd8":
        index = 2
        while index + 9 < len(data):
            if data[index] != 0xFF:
                break
            marker = data[index + 1]
            length = int.from_bytes(data[index + 2 : index + 4], "big")
            if marker in (0xC0, 0xC1, 0xC2):  # start of frame: height, width
                return int.from_bytes(data[index + 7 : index + 9], "big")
            index += 2 + length
    return 1 << 30


# Answers and errors


def _evaluate[T](
    reply: Reply, parse: Callable[[dict[str, Any]], Parsed[T]]
) -> tuple[Parsed[T] | None, list[str]]:
    """The parsed answer (or None) and the problems to report back."""
    try:
        parsed = parse(_json_object(reply))
    except UnusableAnswer as error:
        problem = str(error)
        if reply.truncated:
            problem += " (the answer was cut off at the token limit)"
        return None, [problem]
    return parsed, parsed.problems


def _json_object(reply: Reply) -> dict[str, Any]:
    try:
        answer = json.loads(reply.text)
    except json.JSONDecodeError as error:
        # Only a cut-off answer: the schema is enforced otherwise.
        raise UnusableAnswer(
            f"the answer is not valid JSON ({error.msg} at character {error.pos})"
        ) from None
    if not isinstance(answer, dict):
        raise UnusableAnswer("the answer is not a JSON object")
    return answer


def _not_installed(model: str) -> str:
    return (
        f"The local AI model {model!r} is not installed. "
        f"Run `ollama pull {model}` on the server."
    )


def _unreachable() -> str:
    return "The local AI model server (Ollama) is not reachable. Is it running?"
