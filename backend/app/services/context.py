"""Loading lecture context (transcript, slide notes, PDF text) from Postgres
for the AI provider. Callers pass a short-lived connection and release it
before calling the AI."""

from collections.abc import Iterable, Sequence
from typing import TypedDict, cast
from uuid import UUID

from psycopg import Connection
from psycopg.rows import DictRow

from app.dependencies import unknown_lecture
from app.models import Language
from app.services.ai.base import LectureContext, LectureInfo, SlideNote
from app.services.errors import course_not_enabled
from app.services.transcription.base import TranscriptSegment

# Upper bounds that keep prompts reasonably small.
MAX_UPLOADED_TEXT_CHARS = 12_000
MAX_SEGMENTS = 1_500
MAX_SLIDES = 60

Window = tuple[float, float]


class LectureRow(TypedDict):
    """A lecture with its course, as `load_lecture` reads it."""

    id: UUID
    tum_stream_id: int
    title: str
    lecture_url: str
    status: str
    error_message: str | None
    processed_until_sec: int
    duration_sec: int | None
    speech_start_sec: int
    speech_end_sec: int | None
    detected_language: Language
    uploaded_slides_text: str | None
    course_name: str
    course_slug: str
    allowed_for_processing: bool


def load_lecture(conn: Connection[DictRow], tum_stream_id: int) -> LectureRow:
    """The lecture with its course name: `NotFoundError` if it's unknown,
    `CourseNotEnabledError` if its course isn't approved."""
    row = conn.execute(
        """
        SELECT l.id, l.tum_stream_id, l.title, l.lecture_url, l.status,
               l.error_message, l.processed_until_sec, l.duration_sec,
               l.speech_start_sec, l.speech_end_sec, l.detected_language,
               l.uploaded_slides_text, c.name AS course_name, c.slug AS course_slug,
               c.allowed_for_processing
        FROM lectures l JOIN courses c ON c.id = l.course_id
        WHERE l.tum_stream_id = %s
        """,
        (tum_stream_id,),
    ).fetchone()
    if row is None:
        raise unknown_lecture(tum_stream_id)
    if not row["allowed_for_processing"]:
        raise course_not_enabled(row["course_name"])
    return cast(LectureRow, row)


def lecture_info(lecture: LectureRow) -> LectureInfo:
    return LectureInfo(
        tum_stream_id=lecture["tum_stream_id"],
        title=lecture["title"],
        course_name=lecture["course_name"],
        language=lecture["detected_language"],
    )


def merge_windows(windows: Iterable[Window]) -> list[Window]:
    """Sorted, non-overlapping windows (touching or overlapping ones merge)."""
    merged: list[Window] = []
    for start, end in sorted((min(a, b), max(a, b)) for a, b in windows):
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged


def load_segments(
    conn: Connection[DictRow], lecture_id: UUID, windows: Sequence[Window]
) -> list[TranscriptSegment]:
    """Transcript segments overlapping any of `windows` (merged, see
    `merge_windows`), in order."""
    segments: dict[int, TranscriptSegment] = {}
    for start, end in windows:
        rows = conn.execute(
            """
            SELECT id, start_sec, end_sec, text FROM transcript_segments
            WHERE lecture_id = %s AND end_sec > %s AND start_sec < %s
            ORDER BY start_sec
            LIMIT %s
            """,
            (lecture_id, start, end, MAX_SEGMENTS),
        ).fetchall()
        for row in rows:
            segments[row["id"]] = TranscriptSegment(
                row["start_sec"], row["end_sec"], row["text"]
            )
    ordered = sorted(segments.values(), key=lambda segment: segment.start_sec)
    return ordered[:MAX_SEGMENTS]


def load_slides(
    conn: Connection[DictRow], lecture_id: UUID, windows: Sequence[Window]
) -> list[SlideNote]:
    """Slide notes shown during `windows` (merged, see `merge_windows`): those
    captured inside each window plus the one already on screen when it starts."""
    slides: dict[int, SlideNote] = {}
    for start, end in windows:
        rows = conn.execute(
            """
            (SELECT id, timestamp_sec, extracted_markdown FROM slide_contexts
             WHERE lecture_id = %(lecture)s AND timestamp_sec < %(start)s
             ORDER BY timestamp_sec DESC LIMIT 1)
            UNION ALL
            (SELECT id, timestamp_sec, extracted_markdown FROM slide_contexts
             WHERE lecture_id = %(lecture)s
               AND timestamp_sec >= %(start)s AND timestamp_sec <= %(end)s
             ORDER BY timestamp_sec LIMIT %(limit)s)
            """,
            {"lecture": lecture_id, "start": start, "end": end, "limit": MAX_SLIDES},
        ).fetchall()
        for row in rows:
            slides[row["id"]] = SlideNote(
                row["timestamp_sec"], row["extracted_markdown"]
            )
    ordered = sorted(slides.values(), key=lambda slide: slide.timestamp_sec)
    return ordered[:MAX_SLIDES]


def uploaded_text(lecture: LectureRow) -> str | None:
    return truncate(lecture["uploaded_slides_text"], MAX_UPLOADED_TEXT_CHARS)


def truncate(text: str | None, limit: int) -> str | None:
    if not text:
        return None
    text = text.strip()
    if len(text) <= limit:
        return text
    cut = text[:limit]
    return cut[: cut.rfind("\n")] if "\n" in cut[limit // 2 :] else cut


def build_context(
    conn: Connection[DictRow],
    lecture: LectureRow,
    windows: Sequence[Window],
    *,
    focus_topics: Sequence[str] = (),
    avoid_questions: Sequence[str] = (),
) -> LectureContext:
    merged = merge_windows(windows)
    return LectureContext(
        lecture=lecture_info(lecture),
        window_start_sec=merged[0][0] if merged else 0.0,
        window_end_sec=merged[-1][1] if merged else 0.0,
        segments=load_segments(conn, lecture["id"], merged),
        slides=load_slides(conn, lecture["id"], merged),
        uploaded_slides_text=uploaded_text(lecture),
        focus_topics=tuple(focus_topics),
        avoid_questions=tuple(avoid_questions),
    )


def processed_end(lecture: LectureRow) -> float:
    """End of the part of the lecture with transcript and questions: all of
    it once completed, else the progress so far (recording seconds)."""
    if lecture["status"] == "completed" and lecture["speech_end_sec"] is not None:
        return float(max(lecture["speech_end_sec"], lecture["processed_until_sec"]))
    return float(lecture["processed_until_sec"])
