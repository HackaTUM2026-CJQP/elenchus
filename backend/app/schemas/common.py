"""Models shared by several endpoints (see `.overnight/api-contract.md`)."""

from datetime import datetime
from typing import Annotated, Self
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints, model_validator

from app.models import OPTION_COUNT, FeedbackReason, QuestionSource

# Stream IDs are bigint in Postgres; clients (JavaScript) need exact integers.
MAX_STREAM_ID = 2**53 - 1
# The longest recording we accept (24 h); bounds every position in a recording.
MAX_RECORDING_SEC = 86_400

OptionText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)
]
Options = Annotated[
    list[OptionText],
    Field(
        min_length=OPTION_COUNT,
        max_length=OPTION_COUNT,
        description="Exactly four answer options, in display order.",
    ),
]
OptionIndex = Annotated[int, Field(ge=0, le=OPTION_COUNT - 1)]
# JSON bodies may carry Infinity/NaN (Python's json accepts them); reject both,
# since they serialize as null and Postgres rejects them inside JSON.
Seconds = Annotated[
    float,
    Field(
        ge=0,
        le=MAX_RECORDING_SEC,
        allow_inf_nan=False,
        description="Seconds into the recording.",
    ),
]


class ErrorOut(BaseModel):
    detail: str


class Silence(BaseModel):
    """A stretch without speech, in seconds into the recording."""

    start: Seconds
    end: Seconds

    @model_validator(mode="after")
    def _ordered(self) -> Self:
        if self.end < self.start:
            raise ValueError("end must not be before start")
        return self


class CourseOut(BaseModel):
    id: int
    tum_course_id: int | None
    slug: str
    name: str
    year: int | None
    term: str | None
    allowed_for_processing: bool = Field(
        description="Whether the lecturer enabled quizzes for this course: only "
        "then are its recordings processed and shown to students."
    )


class BreakSlotOut(BaseModel):
    id: int
    timestamp_sec: float
    quality_score: float
    reason: str | None


class QuestionOut(BaseModel):
    id: UUID
    lecture_id: UUID
    tum_stream_id: int
    covered_start_sec: float
    covered_end_sec: float
    answer_timestamp_sec: float
    topic_tag: str
    question_text: str
    options: list[str] = Field(min_length=OPTION_COUNT, max_length=OPTION_COUNT)
    correct_option_index: OptionIndex
    explanation: str
    importance_score: float = Field(ge=1, le=10)
    source: QuestionSource
    is_verified_by_lecturer: bool
    is_pinned_mandatory: bool
    is_active: bool
    created_at: datetime
    updated_at: datetime


class FeedbackReasonCount(BaseModel):
    reason: FeedbackReason
    count: int


class FeedbackCommentOut(BaseModel):
    reason: FeedbackReason | None = None
    comment: str
    updated_at: datetime


class QuestionStats(BaseModel):
    attempts: int
    correct: int
    accuracy: float | None = Field(
        ge=0, le=1, description="correct / answered attempts; skips don't count."
    )
    skipped: int
    rewatched_before_answer: int
    choice_counts: list[int] = Field(min_length=OPTION_COUNT, max_length=OPTION_COUNT)
    thumbs_up: int
    thumbs_down: int
    downvote_reasons: list[FeedbackReasonCount]
    downvote_comments: list[FeedbackCommentOut]


class QuestionWithStats(QuestionOut):
    stats: QuestionStats


class GeneratedQuestion(BaseModel):
    """A practice question generated on demand; not stored with the lecture."""

    id: UUID
    question_text: str
    options: list[str] = Field(min_length=OPTION_COUNT, max_length=OPTION_COUNT)
    correct_option_index: OptionIndex
    explanation: str
    answer_timestamp_sec: float
    covered_start_sec: float
    covered_end_sec: float
    topic_tag: str
