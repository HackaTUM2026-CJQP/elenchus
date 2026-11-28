"""Models of the ``analytics`` endpoints. Attempts are anonymous: a per-install,
per-question hash is the only key, so they can't be linked across questions."""

from typing import Annotated, Self
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

from app.models import OPTION_COUNT, FeedbackReason, FeedbackVote
from app.schemas.common import FeedbackCommentOut, FeedbackReasonCount, OptionIndex

DedupKey = Annotated[
    str,
    Field(
        min_length=16,
        max_length=64,
        pattern=r"^[A-Za-z0-9_-]+$",
        description='hex(SHA-256(<random install id> + ":" + question_id))',
    ),
]


class AttemptCreate(BaseModel):
    dedup_key: DedupKey
    selected_option_index: OptionIndex | None = Field(
        default=None,
        description="Index into the question's stored options; null when skipped.",
    )
    is_correct: bool
    rewatched_before_answer: bool = False
    skipped: bool = False

    @model_validator(mode="after")
    def _answer_or_skip(self) -> Self:
        if not self.skipped and self.selected_option_index is None:
            raise ValueError("selected_option_index is required unless skipped")
        return self


class AttemptRecorded(BaseModel):
    recorded: bool = Field(description="False when this install already answered.")


class FeedbackCreate(BaseModel):
    dedup_key: DedupKey
    vote: FeedbackVote
    reason: FeedbackReason | None = None
    comment: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def _normalize_downvote_details(self) -> Self:
        if self.vote != "down":
            self.reason = None
            self.comment = None
            return self
        if self.comment is not None:
            stripped = self.comment.strip()
            self.comment = stripped or None
        return self


class FeedbackCounts(BaseModel):
    question_id: UUID
    thumbs_up: int
    thumbs_down: int


class FeedbackRecorded(FeedbackCounts):
    vote: FeedbackVote


class NeedsAttentionItem(BaseModel):
    question_id: UUID
    topic_tag: str
    question_text: str
    answer_timestamp_sec: float
    accuracy: float = Field(ge=0, le=1)
    attempts: int


class QuestionAnalytics(BaseModel):
    question_id: UUID
    question_text: str
    topic_tag: str
    answer_timestamp_sec: float
    is_active: bool
    attempts: int
    correct: int
    accuracy: float | None = Field(ge=0, le=1)
    skipped: int
    rewatched_before_answer: int
    choice_counts: list[int] = Field(min_length=OPTION_COUNT, max_length=OPTION_COUNT)
    choice_distribution: list[float] = Field(
        min_length=OPTION_COUNT,
        max_length=OPTION_COUNT,
        description="Share of answered attempts per option (0 without answers).",
    )
    thumbs_up: int
    thumbs_down: int
    downvote_reasons: list[FeedbackReasonCount]
    downvote_comments: list[FeedbackCommentOut]


class AnalyticsOut(BaseModel):
    tum_stream_id: int
    total_attempts: int
    answered_attempts: int
    overall_accuracy: float | None = Field(ge=0, le=1)
    rewatch_before_answer_rate: float | None = Field(ge=0, le=1)
    skip_rate: float | None = Field(ge=0, le=1)
    needs_attention: list[NeedsAttentionItem]
    questions: list[QuestionAnalytics]
