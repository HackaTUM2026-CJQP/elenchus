"""Models of the ``questions`` endpoints."""

from datetime import datetime
from typing import Annotated, Self
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints, model_validator

from app.models import OPTION_COUNT
from app.schemas.common import GeneratedQuestion, OptionIndex, Options, Seconds

QuestionText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)
]
TopicTag = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)
]
Explanation = Annotated[str, StringConstraints(strip_whitespace=True, max_length=3000)]
Importance = Annotated[float, Field(ge=1, le=10, allow_inf_nan=False)]


def _check_options(options: list[str] | None) -> None:
    if options is not None and len({option.casefold() for option in options}) != len(
        options
    ):
        raise ValueError("the four options must be distinct")


def _check_window(start: float | None, end: float | None) -> None:
    if start is not None and end is not None and end < start:
        raise ValueError("covered_end_sec must not be before covered_start_sec")


class QuestionCreate(BaseModel):
    """A lecturer's own question; stored as ``source="lecturer"`` and verified.
    The covered window defaults to the 5 minutes before the answer."""

    question_text: QuestionText
    options: Options
    correct_option_index: OptionIndex
    explanation: Explanation
    answer_timestamp_sec: Seconds
    covered_start_sec: Seconds | None = None
    covered_end_sec: Seconds | None = None
    topic_tag: TopicTag
    importance_score: Importance = 5.0
    is_pinned_mandatory: bool = False

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        _check_options(self.options)
        _check_window(self.covered_start_sec, self.covered_end_sec)
        return self


class QuestionUpdate(BaseModel):
    """Only the fields sent are changed; none of them may be null."""

    question_text: QuestionText | None = None
    options: Options | None = None
    correct_option_index: OptionIndex | None = None
    explanation: Explanation | None = None
    answer_timestamp_sec: Seconds | None = None
    covered_start_sec: Seconds | None = None
    covered_end_sec: Seconds | None = None
    topic_tag: TopicTag | None = None
    importance_score: Importance | None = None
    is_pinned_mandatory: bool | None = None
    is_active: bool | None = None
    is_verified_by_lecturer: bool | None = None

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        nulls = sorted(
            name for name in self.model_fields_set if getattr(self, name) is None
        )
        if nulls:
            raise ValueError(f"these fields must not be null: {', '.join(nulls)}")
        _check_options(self.options)
        _check_window(self.covered_start_sec, self.covered_end_sec)
        return self


class RephraseRequest(BaseModel):
    force_new: bool = Field(
        default=False, description="Generate a new rephrasing even if one is cached."
    )


class RephraseOut(BaseModel):
    id: UUID
    question_id: UUID
    question_text: str
    options: list[str] = Field(min_length=OPTION_COUNT, max_length=OPTION_COUNT)
    correct_option_index: OptionIndex
    explanation: str
    created_at: datetime


class TimeWindow(BaseModel):
    start_sec: Seconds
    end_sec: Seconds

    @model_validator(mode="after")
    def _ordered(self) -> Self:
        if self.end_sec <= self.start_sec:
            raise ValueError("end_sec must be after start_sec")
        return self


class WeakSpotRequest(BaseModel):
    """What to practice: questions, time windows and/or topics. Without any
    selector, the whole processed part of the lecture is used."""

    question_ids: list[UUID] | None = Field(default=None, max_length=100)
    time_windows: list[TimeWindow] | None = Field(default=None, max_length=20)
    topic_tags: list[TopicTag] | None = Field(default=None, max_length=20)
    count: int = Field(default=3, ge=1, le=5)


class WeakSpotQuestionsOut(BaseModel):
    questions: list[GeneratedQuestion]
