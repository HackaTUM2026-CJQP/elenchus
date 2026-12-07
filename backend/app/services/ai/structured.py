"""What every model-backed provider shares: the structured answer formats,
the chat conversation for explanations, and the validation of answers.

Providers ask for a task's answer as JSON following the schema of its
Pydantic output model (`output_schema.py`), then pass the decoded object to
the task's `parse_*` function here. A schema can't say everything (distinct
answers, times inside the chunk, no repeated questions), so every item is
validated with the Pydantic output models plus bounds checks: invalid items
are dropped and listed as problems, which the provider can feed back to the
model in one repair retry. `Parsed.acceptable` says whether an answer needs
that retry; `score` picks the better of two answers.
"""

import re
from collections.abc import Sequence
from dataclasses import dataclass, field, replace
from typing import Any

from pydantic import BaseModel, ValidationError

from app.models import Language
from app.services.ai import prompts
from app.services.ai.base import (
    BreakSlotDraft,
    ChatMessage,
    ChunkContext,
    ChunkPlan,
    FrameNoteDraft,
    FrameNotes,
    LectureContext,
    QuestionDraft,
    QuestionList,
    QuestionToRephrase,
    RephrasedQuestion,
    SlideNote,
)
from app.services.media_base import Keyframe

MAX_SLIDE_NOTE_CHARS = 2_000
# Model times may be off by a little at the edges of a window.
TIME_TOLERANCE_SEC = 5.0
# Chat history sent along with a follow-up question.
MAX_CHAT_MESSAGES = 12
MAX_CHAT_MESSAGE_CHARS = 4_000

_OPTION_LABEL_RE = re.compile(r"^\(?[A-Da-d][).:]\s+")
_WHITESPACE_RE = re.compile(r"\s+")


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


@dataclass(slots=True)
class Parsed[T]:
    """A validated answer: the usable value, what was dropped and why, and
    whether it is complete enough to accept without a repair retry."""

    value: T
    problems: list[str] = field(default_factory=list)
    acceptable: bool = True
    usable: bool = True
    score: int = 0


class UnusableAnswer(ValueError):
    """The answer has the wrong shape altogether."""


# Conversations


def build_conversation(
    context_blocks: list[dict[str, Any]], messages: Sequence[ChatMessage]
) -> list[dict[str, Any]]:
    """A valid chat conversation of text and image blocks (`{"text": ...}`,
    `{"image": ...}`, Bedrock's converse shape, which other providers
    translate): the context (and the initial request) first, then the chat
    history, alternating roles and ending with the student's message."""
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


def with_language(context: LectureContext, language: Language) -> LectureContext:
    return replace(context, lecture=replace(context.lecture, language=language))


# Parsing and validating answers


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
        return model.model_validate(_clean_labels(item)), None
    except ValidationError as error:
        return None, f"{label}: {_short_validation(error)}"


def _clean_labels(item: dict[str, Any]) -> dict[str, Any]:
    """Remove "A) " style labels the model put in front of every answer."""
    correct, distractors = item.get("correct_answer"), item.get("distractors")
    if not isinstance(distractors, list) or not all(
        isinstance(answer, str) and _OPTION_LABEL_RE.match(answer)
        for answer in [correct, *distractors]
    ):
        return item
    return {
        **item,
        "correct_answer": _OPTION_LABEL_RE.sub("", str(correct)),
        "distractors": [_OPTION_LABEL_RE.sub("", str(d)) for d in distractors],
    }


def _normalized(text: str) -> str:
    return _WHITESPACE_RE.sub(" ", text).strip().casefold()


def _list_field(data: dict[str, Any], key: str, *, required: bool) -> list[Any]:
    value = data.get(key)
    if value is None and not required:
        return []
    if not isinstance(value, list):
        raise UnusableAnswer(f'"{key}" must be a list')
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
        value=ChunkPlan(break_slots=slots, questions=questions),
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
        value=questions[:count],
        problems=problems,
        acceptable=len(questions) >= count,
        usable=bool(questions),
        score=min(len(questions), count),
    )


def parse_rephrased(
    data: dict[str, Any], original: QuestionToRephrase
) -> Parsed[RephrasedQuestion]:
    draft, problem = _validate(RephrasedQuestion, data, "answer")
    if draft is None:
        raise UnusableAnswer(problem or "invalid answer")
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
    reused = [d for d in draft.distractors if _normalized(d) in old_distractors]
    if len(reused) > 1:
        problems.append(
            "most distractors are reused from the original; write fresh ones"
        )
    return Parsed(
        value=draft,
        problems=problems,
        acceptable=not problems,
        usable=True,
        score=2 - len(problems),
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


def _clamp(value: float, low: float, high: float) -> float:
    return round(min(max(value, low), high), 2)
