"""AI provider interface: slide notes, break slots and questions, rephrasing,
weak-spot practice and explanations.

Inputs are plain frozen dataclasses. Outputs are Pydantic models: their JSON
schema is the shape a provider asks the model for (structured output), and
they validate the answer (`ChunkPlan.model_validate(data)`): they strip
whitespace, clamp scores into range, swap reversed time windows, ignore
unknown keys and reject what can't be repaired (not three distractors, an
answer repeated). All times are seconds into the recording.

A question names its correct answer and its distractors; it has no option
order. `arrange_options` decides where the correct answer goes when a
question is stored or returned, so no provider can mark the wrong option as
correct (a model writing an index used to point it at a distractor now and
then).
"""

import random
from abc import ABC, abstractmethod
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any, Literal, NamedTuple, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models import OPTION_COUNT, Language
from app.services.media_base import Keyframe
from app.services.timeline import Section, Silence
from app.services.transcription.base import TranscriptSegment


class AIProviderError(RuntimeError):
    """The model call failed or returned nothing usable, even after a retry.
    The message reaches users (`error_message`, HTTP 502 details), so it
    must be user-facing and free of secrets."""


# Inputs


@dataclass(frozen=True, slots=True)
class SlideNote:
    """What a slide shows, as concise markdown (title, bullets, formulas,
    diagram descriptions), and when it appears."""

    timestamp_sec: float
    markdown: str


@dataclass(frozen=True, slots=True)
class FrameImage:
    """A video frame sent by the extension with an explain request."""

    data: bytes = field(repr=False)
    format: Literal["jpeg", "png"]


@dataclass(frozen=True, slots=True)
class ChatMessage:
    role: Literal["user", "assistant"]
    content: str


@dataclass(frozen=True, slots=True)
class LectureInfo:
    tum_stream_id: int
    title: str
    course_name: str
    language: Language
    """The lecture's spoken language."""


@dataclass(frozen=True, slots=True)
class ChunkContext:
    """Everything known about one chunk when planning its quiz content."""

    lecture: LectureInfo
    chunk_start_sec: float
    chunk_end_sec: float
    is_first_chunk: bool
    is_last_chunk: bool
    segments: Sequence[TranscriptSegment]
    slides: Sequence[SlideNote]
    silences: Sequence[Silence]
    """TUM Live's silences inside the chunk, clipped to its bounds."""
    uploaded_slides_text: str | None
    """Text of the lecturer's slide PDF, if one was uploaded (may be long)."""
    min_questions: int
    max_questions: int
    existing_questions: Sequence[str] = ()
    """Question texts the lecture already has; don't ask the same again."""
    sections: Sequence[Section] = ()
    """Sections (chapters) the lecturer set on TUM Live that start inside the
    chunk: the preferred pause points."""

    @property
    def language(self) -> Language:
        return self.lecture.language


@dataclass(frozen=True, slots=True)
class LectureContext:
    """Transcript and slides of one or more time windows of a lecture, for
    rephrasing, weak-spot practice and explanations."""

    lecture: LectureInfo
    window_start_sec: float
    window_end_sec: float
    segments: Sequence[TranscriptSegment]
    slides: Sequence[SlideNote]
    uploaded_slides_text: str | None
    focus_topics: Sequence[str] = ()
    """Topic tags the student struggled with (weak-spot practice)."""
    avoid_questions: Sequence[str] = ()
    """Question texts the student has already seen; generate different ones."""


@dataclass(frozen=True, slots=True)
class QuestionToRephrase:
    question_id: UUID
    question_text: str
    options: Sequence[str]
    correct_option_index: int
    explanation: str
    topic_tag: str
    answer_timestamp_sec: float
    previous_rephrasings: Sequence[str] = ()
    """Question texts of earlier rephrasings; a new one must differ from them."""


# Outputs


class _Draft(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="ignore")


class BreakSlotDraft(_Draft):
    """A proposed pause point. The service snaps it to the best nearby pause
    boundary (section start, sentence end, silence as a fallback), so it never
    interrupts a sentence."""

    timestamp_sec: float = Field(ge=0)
    quality_score: float = Field(default=0.7, ge=0, le=1)
    """0..1; a 1..10 score is scaled down."""
    reason: str | None = Field(default=None, max_length=300)

    @field_validator("quality_score", mode="before")
    @classmethod
    def _normalize_quality(cls, value: Any) -> Any:
        if isinstance(value, int | float) and not isinstance(value, bool):
            number = float(value) / 10 if 1 < value <= 10 else float(value)
            return min(1.0, max(0.0, number))
        return value

    @field_validator("reason", mode="before")
    @classmethod
    def _shorten_reason(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip()[:300] or None
        return value


class _QuestionFields(_Draft):
    question_text: str = Field(min_length=1, max_length=2000)
    correct_answer: str = Field(min_length=1, max_length=500)
    distractors: list[str] = Field(
        min_length=OPTION_COUNT - 1, max_length=OPTION_COUNT - 1
    )
    """Three plausible wrong answers, distinct from each other and from the
    correct answer."""
    explanation: str = Field(default="", max_length=3000)
    """One or two sentences on why the correct answer is right."""

    @field_validator("distractors")
    @classmethod
    def _distractor_lengths(cls, distractors: list[str]) -> list[str]:
        cleaned = [distractor.strip() for distractor in distractors]
        if any(not distractor or len(distractor) > 500 for distractor in cleaned):
            raise ValueError("every distractor needs 1 to 500 characters")
        return cleaned

    @model_validator(mode="after")
    def _distinct_answers(self) -> Self:
        if len({answer.casefold() for answer in self.answers}) != OPTION_COUNT:
            raise ValueError("the correct answer and the distractors must differ")
        return self

    @property
    def answers(self) -> list[str]:
        """The correct answer first, then the distractors."""
        return [self.correct_answer, *self.distractors]


class RephrasedQuestion(_QuestionFields):
    """The same concept as the original question with fresh wording and fresh
    distractors, so it can't be answered from memory of the option layout."""


class QuestionDraft(_QuestionFields):
    """A generated multiple-choice question about part of the lecture."""

    covered_start_sec: float = Field(ge=0)
    covered_end_sec: float = Field(ge=0)
    """The part of the lecture the question is about."""
    answer_timestamp_sec: float = Field(ge=0)
    """Where the lecture explains the answer ("Rewatch this part" jumps here)."""
    topic_tag: str = Field(min_length=1, max_length=120)
    importance_score: float = Field(default=5.0, ge=1, le=10)
    """1..10, clamped."""

    @field_validator(
        "covered_start_sec", "covered_end_sec", "answer_timestamp_sec", mode="before"
    )
    @classmethod
    def _not_negative(cls, value: Any) -> Any:
        if isinstance(value, int | float) and not isinstance(value, bool):
            return max(0.0, float(value))
        return value

    @field_validator("importance_score", mode="before")
    @classmethod
    def _clamp_importance(cls, value: Any) -> Any:
        if isinstance(value, int | float) and not isinstance(value, bool):
            return min(10.0, max(1.0, float(value)))
        return value

    @field_validator("topic_tag", mode="before")
    @classmethod
    def _shorten_topic(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip()[:120]
        return value

    @model_validator(mode="after")
    def _ordered_window(self) -> Self:
        if self.covered_start_sec > self.covered_end_sec:
            self.covered_start_sec, self.covered_end_sec = (
                self.covered_end_sec,
                self.covered_start_sec,
            )
        return self


class ChunkPlan(_Draft):
    break_slots: list[BreakSlotDraft] = Field(default_factory=list)
    questions: list[QuestionDraft] = Field(default_factory=list)


class QuestionList(_Draft):
    """Weak-spot practice questions."""

    questions: list[QuestionDraft] = Field(default_factory=list)


class ArrangedOptions(NamedTuple):
    options: list[str]
    correct_option_index: int


def arrange_options(
    questions: Sequence[QuestionDraft | RephrasedQuestion],
    *,
    avoid_index: int | None = None,
    rng: random.Random | None = None,
) -> list[ArrangedOptions]:
    """Each question's four options and where its correct answer is. Across
    the batch the correct answers spread evenly over A-D (models favour one
    position, which students learn to exploit), and never land on
    `avoid_index` (a rephrasing moves the answer away from the original's
    position). The distractors come in random order."""
    rng = rng or random.SystemRandom()
    allowed = [index for index in range(OPTION_COUNT) if index != avoid_index]
    positions: list[int] = []
    while len(positions) < len(questions):
        positions += rng.sample(allowed, len(allowed))
    arranged = []
    for question, position in zip(questions, positions, strict=False):
        options = rng.sample(question.distractors, len(question.distractors))
        options.insert(position, question.correct_answer)
        arranged.append(ArrangedOptions(options, position))
    return arranged


class FrameNoteDraft(_Draft):
    """What one frame of a batch shows."""

    frame: int = Field(ge=1)
    """The frame's 1-based number in the batch."""
    is_slide: bool = True
    """False for the lecturer, the room, a blank screen or an empty desktop."""
    markdown: str = ""

    @field_validator("frame", mode="before")
    @classmethod
    def _not_a_bool(cls, value: Any) -> Any:
        if isinstance(value, bool):
            # Pydantic turns only ValueError into a validation error.
            raise ValueError("frame must be a frame number")  # noqa: TRY004
        return value


class FrameNotes(_Draft):
    """Notes for a batch of frames, one entry per frame."""

    frames: list[FrameNoteDraft] = Field(default_factory=list)


class AIProvider(ABC):
    """Generates the quiz content. Implementations must be thread-safe and
    should retry a malformed answer once before raising `AIProviderError`.
    Generated text (questions, explanations, slide notes) is in the
    `language` asked for; UI labels are not the provider's concern."""

    @abstractmethod
    def describe_slides(
        self, frames: Sequence[Keyframe], language: Language
    ) -> list[SlideNote]:
        """One concise markdown note per frame that shows a slide (titles,
        bullets, equations, diagrams), keeping each frame's `timestamp_sec`.
        Frames without a slide (a camera shot, a blank screen) may be left out.
        Send several frames per model call."""

    @abstractmethod
    def plan_chunk(self, context: ChunkContext) -> ChunkPlan:
        """Break slots and questions for one chunk.

        - `break_slots`: roughly every 4-7 minutes, where a sentence and its
          explanation have just finished (prefer silences and sentence ends),
          inside `[chunk_start_sec, chunk_end_sec]`.
        - `questions`: between `min_questions` and `max_questions`
          conceptual multiple-choice questions in `context.language` about
          this chunk (transcript plus slides), spread over the chunk, each
          with `covered_*` and `answer_timestamp_sec` inside the chunk, a
          short `topic_tag` and an `importance_score`; none repeating
          `existing_questions`.
        """

    @abstractmethod
    def rephrase_question(
        self, question: QuestionToRephrase, context: LectureContext, language: Language
    ) -> RephrasedQuestion:
        """Test exactly the same concept with fresh wording and fresh
        distractors (the correct answer may be reworded too) in `language`,
        differing from `question.previous_rephrasings`."""

    @abstractmethod
    def weak_spot_questions(
        self, context: LectureContext, count: int, language: Language
    ) -> list[QuestionDraft]:
        """`count` new questions on the context's windows, focusing on
        `focus_topics` and different from `avoid_questions`."""

    @abstractmethod
    def explain(
        self,
        context: LectureContext,
        messages: Sequence[ChatMessage],
        frame: FrameImage | None,
        language: Language,
    ) -> str:
        """Explain what happened in the context window (usually the last
        3 minutes before the student paused), using the frame when given.
        Empty `messages` ask for the initial explanation; otherwise answer
        the last (user) message with the conversation as history. Answer in
        `language` and keep it short (a few sentences or bullets)."""
