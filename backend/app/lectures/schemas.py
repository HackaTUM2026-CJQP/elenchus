"""Models of the ``lectures`` endpoints."""

from datetime import datetime
from typing import Annotated, Any, Self
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator

from app.models import Language, LectureStatus
from app.schemas.common import (
    MAX_RECORDING_SEC,
    MAX_STREAM_ID,
    BreakSlotOut,
    CourseOut,
    QuestionOut,
    Silence,
)
from app.services.tum_live import (
    CAMERA,
    COMBINED,
    MAX_PLAYLIST_URL_LENGTH,
    PRESENTATION,
    SLUG_PATTERN,
    ViewPlaylists,
    check_playlist_url,
)

PlaylistUrl = Annotated[
    str,
    Field(min_length=1, max_length=MAX_PLAYLIST_URL_LENGTH),
    AfterValidator(check_playlist_url),
]


def _playlist_field(view: str) -> Any:
    return Field(
        default=None,
        repr=False,
        description=f"The {view} view's signed playlistUrl: https on "
        "live.rbg.tum.de, tum.live or a subdomain of either.",
    )


class PlaylistUrls(BaseModel):
    """The signed ``playlistUrl`` of each view from the student's own TUM Live
    ``/watch`` response. The backend reads the recording's audio and slides
    with them, keeps them in memory for this lecture's processing only and
    never stores, logs or returns them."""

    model_config = ConfigDict(extra="forbid")

    combined: PlaylistUrl | None = _playlist_field("combined")
    presentation: PlaylistUrl | None = _playlist_field("presentation")
    camera: PlaylistUrl | None = _playlist_field("camera")

    def view_playlists(self) -> ViewPlaylists:
        return ViewPlaylists.of(
            {
                COMBINED: self.combined,
                PRESENTATION: self.presentation,
                CAMERA: self.camera,
            }
        )


class IngestRequest(BaseModel):
    """Either ``lecture_url`` (dashboard) or ``course_slug`` + ``tum_stream_id``
    (extension), plus optional hints and the extension's signed playlist URLs
    (needed for recordings that require a login). Cookies, sessions and any
    other field are rejected; without playlist URLs the backend asks TUM Live
    itself, without a session (public recordings only)."""

    model_config = ConfigDict(extra="forbid")

    lecture_url: str | None = Field(
        default=None,
        max_length=2048,
        description="https://live.rbg.tum.de/w/<slug>/<streamId> or https://tum.live/w/...",
    )
    course_slug: str | None = Field(
        default=None, pattern=f"^{SLUG_PATTERN}$", max_length=128
    )
    tum_stream_id: int | None = Field(default=None, gt=0, le=MAX_STREAM_ID)
    title: str | None = Field(default=None, max_length=300)
    duration_sec: float | None = Field(
        default=None, gt=0, le=MAX_RECORDING_SEC, allow_inf_nan=False
    )
    silences: list[Silence] | None = Field(default=None, max_length=1_000)
    playlist_urls: PlaylistUrls | None = None

    @model_validator(mode="after")
    def _one_address(self) -> Self:
        by_id = self.course_slug is not None or self.tum_stream_id is not None
        if (self.lecture_url is not None) == by_id:
            raise ValueError("send either lecture_url or course_slug and tum_stream_id")
        if by_id and (self.course_slug is None or self.tum_stream_id is None):
            raise ValueError("course_slug and tum_stream_id are both required")
        return self


class IngestResponse(BaseModel):
    lecture_id: UUID
    tum_stream_id: int
    status: LectureStatus
    processed_until_sec: int
    already_known: bool


class LectureSummary(BaseModel):
    lecture_id: UUID
    tum_stream_id: int
    title: str
    lecture_url: str
    course: CourseOut
    status: LectureStatus
    error_message: str | None
    processed_until_sec: int
    duration_sec: int | None
    speech_start_sec: int
    speech_end_sec: int | None
    detected_language: Language
    question_count: int
    active_question_count: int
    total_attempts: int
    avg_accuracy: float | None = Field(ge=0, le=1)
    created_at: datetime
    updated_at: datetime


class QuizDataOut(BaseModel):
    lecture_id: UUID
    tum_stream_id: int
    title: str
    status: LectureStatus
    error_message: str | None
    processed_until_sec: int
    speech_start_sec: int
    speech_end_sec: int | None
    duration_sec: int | None
    detected_language: Language
    break_slots: list[BreakSlotOut]
    questions: list[QuestionOut]


class SlidesPdfOut(BaseModel):
    tum_stream_id: int
    pages: int
    characters: int
