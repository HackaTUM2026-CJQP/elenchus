"""Importing lectures, listing them, quiz data and slide PDFs.

Ingestion itself (TUM Live, media, transcription, AI) is the background
pipeline in `app.services.ingestion`; this router registers lectures with it
and reads what it stored.
"""

import io
import logging
import re
from typing import Annotated, Any

from fastapi import APIRouter, File, Response, UploadFile, status
from pypdf import PdfReader

from app.db import DbConn, pool
from app.dependencies import (
    StreamId,
    ensure_course_enabled,
    error_responses,
    unknown_lecture,
)
from app.lectures.schemas import (
    IngestRequest,
    IngestResponse,
    LectureSummary,
    QuizDataOut,
    SlidesPdfOut,
)
from app.questions.router import question_out, question_query
from app.schemas.common import BreakSlotOut, CourseOut
from app.services import ingestion, tum_live
from app.services.errors import BadRequestError, PayloadTooLargeError
from app.services.timeline import Silence

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["lectures"])

MAX_PDF_BYTES = 25 * 1024 * 1024
MAX_PDF_PAGES = 2_000
MAX_SLIDES_TEXT_CHARS = 2_000_000

_LIST_SQL = """
SELECT l.id AS lecture_id, l.tum_stream_id, l.title, l.lecture_url, l.status,
       l.error_message, l.processed_until_sec, l.duration_sec, l.speech_start_sec,
       l.speech_end_sec, l.detected_language, l.created_at, l.updated_at,
       c.id AS course_id, c.tum_course_id, c.slug AS course_slug,
       c.name AS course_name, c.year AS course_year, c.term AS course_term,
       c.allowed_for_processing,
       q.question_count, q.active_question_count,
       a.total_attempts, a.answered_attempts, a.correct_attempts
FROM lectures l
JOIN courses c ON c.id = l.course_id
CROSS JOIN LATERAL (
    SELECT count(*) AS question_count,
           count(*) FILTER (WHERE is_active) AS active_question_count
    FROM questions WHERE lecture_id = l.id
) q
CROSS JOIN LATERAL (
    SELECT count(*) AS total_attempts,
           count(*) FILTER (WHERE NOT at.skipped) AS answered_attempts,
           count(*) FILTER (
               WHERE NOT at.skipped
                 AND at.selected_option_index = qq.correct_option_index
           ) AS correct_attempts
    FROM anonymous_attempts at
    JOIN questions qq ON qq.id = at.question_id
    WHERE qq.lecture_id = l.id
) a
ORDER BY l.created_at DESC, l.tum_stream_id DESC
"""


@router.post(
    "/lectures/ingest",
    responses={
        202: {"model": IngestResponse, "description": "Processing started"},
        **error_responses(
            status.HTTP_400_BAD_REQUEST,
            status.HTTP_403_FORBIDDEN,
            status.HTTP_404_NOT_FOUND,
            status.HTTP_502_BAD_GATEWAY,
        ),
    },
)
def ingest_lecture(body: IngestRequest, response: Response) -> IngestResponse:
    """Import a TUM Live recording (idempotent). Answers 202 when processing
    starts (chunk 1 first) and 200 with the current state otherwise; 403 when
    the course's lecturer hasn't enabled quizzes (nothing is processed)."""
    if body.lecture_url is not None:
        try:
            ref = tum_live.parse_lecture_url(body.lecture_url)
        except tum_live.LectureUrlError as error:
            raise BadRequestError(str(error)) from error
    else:
        assert body.course_slug is not None and body.tum_stream_id is not None
        ref = tum_live.LectureRef(body.course_slug, body.tum_stream_id)
    hints = ingestion.IngestHints(
        title=body.title,
        duration_sec=body.duration_sec,
        silences=tuple(Silence(s.start, s.end) for s in body.silences or ()),
    )
    playlists = (
        body.playlist_urls.view_playlists() if body.playlist_urls is not None else None
    )
    outcome = ingestion.ingest(ref, hints, playlists)
    if outcome.started:
        response.status_code = status.HTTP_202_ACCEPTED
    return IngestResponse(
        lecture_id=outcome.lecture_id,
        tum_stream_id=outcome.tum_stream_id,
        status=outcome.status,
        processed_until_sec=outcome.processed_until_sec,
        already_known=outcome.already_known,
    )


@router.get("/lectures")
def list_lectures(db: DbConn) -> list[LectureSummary]:
    """All imported lectures, newest first, with question and attempt counts."""
    return [_summary(row) for row in db.execute(_LIST_SQL).fetchall()]


@router.get(
    "/lectures/{tum_stream_id}/quiz-data",
    responses=error_responses(status.HTTP_403_FORBIDDEN, status.HTTP_404_NOT_FOUND),
)
def get_quiz_data(tum_stream_id: StreamId, db: DbConn) -> QuizDataOut:
    """Processing state, break slots and active questions for the extension
    (403 when the course's quizzes are turned off)."""
    lecture = db.execute(
        """
        SELECT l.id, l.tum_stream_id, l.title, l.status, l.error_message,
               l.processed_until_sec, l.speech_start_sec, l.speech_end_sec,
               l.duration_sec, l.detected_language, c.name AS course_name,
               c.allowed_for_processing
        FROM lectures l JOIN courses c ON c.id = l.course_id
        WHERE l.tum_stream_id = %s
        """,
        (tum_stream_id,),
    ).fetchone()
    if lecture is None:
        raise unknown_lecture(tum_stream_id)
    ensure_course_enabled(lecture)
    slots = db.execute(
        "SELECT id, timestamp_sec, quality_score, reason FROM break_slots "
        "WHERE lecture_id = %s ORDER BY timestamp_sec, id",
        (lecture["id"],),
    ).fetchall()
    questions = db.execute(
        question_query(
            "WHERE q.lecture_id = %s AND q.is_active "
            "ORDER BY q.answer_timestamp_sec, q.created_at"
        ),
        (lecture["id"],),
    ).fetchall()
    return QuizDataOut(
        lecture_id=lecture["id"],
        tum_stream_id=lecture["tum_stream_id"],
        title=lecture["title"],
        status=lecture["status"],
        error_message=lecture["error_message"],
        processed_until_sec=lecture["processed_until_sec"],
        speech_start_sec=lecture["speech_start_sec"],
        speech_end_sec=lecture["speech_end_sec"],
        duration_sec=lecture["duration_sec"],
        detected_language=lecture["detected_language"],
        break_slots=[BreakSlotOut(**slot) for slot in slots],
        questions=[question_out(row) for row in questions],
    )


@router.post(
    "/lectures/{tum_stream_id}/slides-pdf",
    responses=error_responses(
        status.HTTP_400_BAD_REQUEST,
        status.HTTP_403_FORBIDDEN,
        status.HTTP_404_NOT_FOUND,
        status.HTTP_413_CONTENT_TOO_LARGE,
    ),
)
def upload_slides_pdf(
    tum_stream_id: StreamId,
    file: Annotated[
        UploadFile, File(description="The lecture's slides as PDF (<= 25 MB)")
    ],
) -> SlidesPdfOut:
    """Store the PDF's text as extra slide context for this lecture."""
    # Used for later chunks, rephrasing, weak-spot practice and explanations.
    # Reading the PDF takes a while, so the pool connection is held only around
    # the SQL.
    data = file.file.read(MAX_PDF_BYTES + 1)
    if len(data) > MAX_PDF_BYTES:
        raise PayloadTooLargeError("The PDF is larger than 25 MB.")
    with pool.connection() as conn:
        known = conn.execute(
            "SELECT c.name AS course_name, c.allowed_for_processing "
            "FROM lectures l JOIN courses c ON c.id = l.course_id "
            "WHERE l.tum_stream_id = %s",
            (tum_stream_id,),
        ).fetchone()
    if known is None:
        raise unknown_lecture(tum_stream_id)
    ensure_course_enabled(known)  # the text would go to the AI

    pages, text = extract_pdf_text(data)
    if not text:
        raise BadRequestError(
            "The PDF contains no extractable text (it may consist of scanned images)."
        )
    with pool.connection() as conn:
        updated = conn.execute(
            "UPDATE lectures SET uploaded_slides_text = %s WHERE tum_stream_id = %s "
            "RETURNING id",
            (text, tum_stream_id),
        ).fetchone()
    if updated is None:
        raise unknown_lecture(tum_stream_id)
    return SlidesPdfOut(tum_stream_id=tum_stream_id, pages=pages, characters=len(text))


def extract_pdf_text(data: bytes) -> tuple[int, str]:
    """(page count, text with a `## Slide <n>` heading per page)."""
    if b"%PDF-" not in data[:1024]:
        raise BadRequestError("The file is not a PDF.")
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted and not reader.decrypt(""):
            raise BadRequestError("The PDF is password-protected.")
        page_count = len(reader.pages)
        if page_count > MAX_PDF_PAGES:
            raise BadRequestError(f"The PDF has more than {MAX_PDF_PAGES} pages.")
        parts: list[str] = []
        total = 0
        for number, page in enumerate(reader.pages, start=1):
            text = _normalize(page.extract_text() or "")
            if not text:
                continue
            part = f"## Slide {number}\n{text}"
            parts.append(part)
            total += len(part)
            if total > MAX_SLIDES_TEXT_CHARS:
                break
    except BadRequestError:
        raise
    except Exception as error:  # pypdf raises many types on malformed input
        logger.info("Unreadable PDF upload: %s", type(error).__name__)
        raise BadRequestError("The PDF could not be read.") from error
    return page_count, "\n\n".join(parts)[:MAX_SLIDES_TEXT_CHARS]


def _summary(row: dict[str, Any]) -> LectureSummary:
    answered = row["answered_attempts"]
    return LectureSummary(
        lecture_id=row["lecture_id"],
        tum_stream_id=row["tum_stream_id"],
        title=row["title"],
        lecture_url=row["lecture_url"],
        course=CourseOut(
            id=row["course_id"],
            tum_course_id=row["tum_course_id"],
            slug=row["course_slug"],
            name=row["course_name"],
            year=row["course_year"],
            term=row["course_term"],
            allowed_for_processing=row["allowed_for_processing"],
        ),
        status=row["status"],
        error_message=row["error_message"],
        processed_until_sec=row["processed_until_sec"],
        duration_sec=row["duration_sec"],
        speech_start_sec=row["speech_start_sec"],
        speech_end_sec=row["speech_end_sec"],
        detected_language=row["detected_language"],
        question_count=row["question_count"],
        active_question_count=row["active_question_count"],
        total_attempts=row["total_attempts"],
        avg_accuracy=round(row["correct_attempts"] / answered, 4) if answered else None,
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _normalize(text: str) -> str:
    lines = [" ".join(line.split()) for line in text.replace("\x00", "").splitlines()]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()
