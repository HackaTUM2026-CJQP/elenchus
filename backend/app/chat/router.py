"""The "Explain what just happened" chat: the AI's account of the last
minutes before the student paused, with follow-up questions.

The endpoint calls the AI, so it takes no request-scoped `DbConn`: it
holds a pool connection only while it loads the lecture context.
"""

import base64
import binascii

from fastapi import APIRouter, status

from app.chat.schemas import ExplainOut, ExplainRequest
from app.db import pool
from app.dependencies import StreamId, error_responses
from app.models import Language
from app.services import providers
from app.services.ai.base import AIProviderError, ChatMessage, FrameImage
from app.services.context import build_context, load_lecture, processed_end
from app.services.errors import (
    BadRequestError,
    ConflictError,
    PayloadTooLargeError,
    UpstreamError,
)
from app.services.text_analysis import detect_language

router = APIRouter(prefix="/api", tags=["chat"])

EXPLAIN_WINDOW_SEC = 180.0
MAX_FRAME_BYTES = 4 * 1024 * 1024


@router.post(
    "/lectures/{tum_stream_id}/explain",
    responses=error_responses(
        status.HTTP_400_BAD_REQUEST,
        status.HTTP_403_FORBIDDEN,
        status.HTTP_404_NOT_FOUND,
        status.HTTP_409_CONFLICT,
        status.HTTP_413_CONTENT_TOO_LARGE,
        status.HTTP_502_BAD_GATEWAY,
    ),
)
def explain_lecture(tum_stream_id: StreamId, body: ExplainRequest) -> ExplainOut:
    """Explain the last ~3 minutes before `current_time_sec`, or answer a
    follow-up question about them."""
    # The first explanation is in the lecture's language, follow-ups in the
    # language of the student's last message.
    frame = decode_frame(body.frame_image_base64) if body.frame_image_base64 else None
    window = (
        max(0.0, body.current_time_sec - EXPLAIN_WINDOW_SEC),
        body.current_time_sec,
    )
    with pool.connection() as conn:
        lecture = load_lecture(conn, tum_stream_id)
        context = build_context(conn, lecture, [window])
    if not context.segments and body.current_time_sec > processed_end(lecture):
        raise ConflictError(
            "This part of the lecture hasn't been processed yet. Try again in a few "
            "minutes."
        )

    lecture_language: Language = lecture["detected_language"]
    language = (
        detect_language(body.messages[-1].content, default=lecture_language)
        if body.messages
        else lecture_language
    )
    messages = [ChatMessage(role=m.role, content=m.content) for m in body.messages]
    try:
        reply = providers.get_ai_provider().explain(context, messages, frame, language)
    except AIProviderError as error:
        raise UpstreamError(
            f"Could not explain this part of the lecture: {error}"
        ) from error
    if not reply.strip():
        raise UpstreamError("The AI returned an empty explanation. Please try again.")
    return ExplainOut(
        reply=reply.strip(),
        window_start_sec=window[0],
        window_end_sec=window[1],
        language=language,
    )


def decode_frame(value: str) -> FrameImage:
    """A JPEG or PNG from base64, with or without a `data:` prefix."""
    text = value.strip()
    if text.startswith("data:"):
        header, _, text = text.partition(",")
        if ";base64" not in header:
            raise BadRequestError("frame_image_base64 must be base64-encoded.")
    try:
        data = base64.b64decode("".join(text.split()), validate=True)
    except (binascii.Error, ValueError) as error:
        raise BadRequestError("frame_image_base64 is not valid base64.") from error
    if len(data) > MAX_FRAME_BYTES:
        raise PayloadTooLargeError("The frame image is larger than 4 MB.")
    if data.startswith(b"\xff\xd8\xff"):
        return FrameImage(data=data, format="jpeg")
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return FrameImage(data=data, format="png")
    raise BadRequestError("The frame image must be a JPEG or PNG.")
