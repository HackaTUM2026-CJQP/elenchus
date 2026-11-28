"""Models of the ``chat`` endpoint."""

from typing import Annotated, Literal, Self

from pydantic import BaseModel, Field, StringConstraints, model_validator

from app.models import Language
from app.schemas.common import MAX_RECORDING_SEC


class ChatMessageIn(BaseModel):
    role: Literal["user", "assistant"]
    content: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)
    ]


class ExplainRequest(BaseModel):
    current_time_sec: float = Field(
        ge=0,
        le=MAX_RECORDING_SEC,
        allow_inf_nan=False,
        description="Where the student paused, in recording seconds.",
    )
    messages: list[ChatMessageIn] = Field(
        default_factory=list,
        max_length=40,
        description="The conversation so far; empty asks for the initial explanation.",
    )
    frame_image_base64: str | None = Field(
        default=None,
        max_length=6_000_000,
        description="The current video frame, JPEG or PNG (<= 4 MB), with or "
        "without a data: prefix.",
    )

    @model_validator(mode="after")
    def _ends_with_user(self) -> Self:
        if self.messages and self.messages[-1].role != "user":
            raise ValueError("the last message must be the user's")
        return self


class ExplainOut(BaseModel):
    reply: str
    window_start_sec: float
    window_end_sec: float
    language: Language
