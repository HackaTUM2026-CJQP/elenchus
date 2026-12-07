"""Chunked ingestion (mission 3.4): from a TUM Live recording to break slots
and questions, chunk 1 first.

`ingest` resolves the recording on TUM Live and creates the lecture
(`pending`); a worker of a small `ThreadPoolExecutor` then processes one
chunk per task and re-queues the lecture for the next chunk, so the first
chunk of a newly requested lecture waits for at most the chunks already
running, never for whole other lectures.

Per chunk: fresh TUM Live metadata (signed playlist URLs expire) -> audio ->
transcript (stored right away) -> slide keyframes -> slide notes (stored) ->
break slots and questions, stored together with the new
`processed_until_sec` in one transaction. A retry or a restart resumes at
`processed_until_sec` and reuses a stored transcript, so a lecture is never
transcribed twice. Status: pending -> processing_first_chunk ->
first_chunk_ready -> completed, or failed with `error_message`.

Dead air: TUM Live reports silences, and the long ones at the start and end
would be skipped (`trim_dead_air`). Its detection misses quiet lecturers, so
before the first chunk the media source's speech detector checks that dead air
in 5-minute pieces (forwards from the recording's start, backwards from its
end), and processing starts and ends at the outermost lecture speech found.
The result is kept in memory per lecture, so a restart checks again (the start
only while no chunk is processed: a processed lecture keeps its stored start).

Playlists: a student's extension sends the signed `playlistUrl` of each view
from its own watch response (needed for courses that require a login). They
are held in memory for the lecture's running job only, refreshed by later
ingest calls (TUM Live's tokens expire after 7 hours) and dropped when the job
ends; per view they take precedence over the playlists of the backend's own
anonymous watch request, which are used alone when no client sent any. Neither
is ever stored or logged unredacted: every logged or stored error goes through
`app.services.redaction.redact`.

Duplicate jobs are prevented in two places: per-stream locks and a registry of
active jobs in this process, and a transaction-scoped Postgres advisory lock
around the decision to (re)start a lecture, which also covers several
processes. Workers only ever use short-lived pool connections, never while
waiting on media, transcription or AI calls.

Approval: only lectures of courses with `allowed_for_processing` are
processed. `ingest` refuses every other course (`CourseNotEnabledError`)
after recording just the course itself, so its lecturer finds it in the
dashboard, and a job checks the flag before each chunk, before calling the AI
and in every transaction that stores results, so turning a course off stops
its running jobs (they end `failed` and resume when imported again).
"""

import logging
import math
import threading
import time
import traceback
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

import psycopg
from psycopg.types.json import Jsonb

from app.config import settings
from app.db import pool
from app.models import Language, LectureStatus
from app.services import providers, tum_live
from app.services.ai.base import (
    AIProviderError,
    ChunkContext,
    ChunkPlan,
    LectureInfo,
    QuestionDraft,
    SlideNote,
    arrange_options,
)
from app.services.context import MAX_UPLOADED_TEXT_CHARS, truncate
from app.services.errors import (
    BadRequestError,
    CourseNotEnabledError,
    NotFoundError,
    UpstreamError,
    course_not_enabled,
)
from app.services.locks import KeyedLocks
from app.services.media_base import MediaError, SpeechSpan
from app.services.redaction import redact
from app.services.timeline import (
    BreakSlot,
    Chunk,
    Section,
    Silence,
    SpeechBounds,
    clip_silences,
    fallback_break_slots,
    finalize_break_slots,
    format_timestamp,
    has_lecture_speech,
    pause_boundaries,
    plan_chunks,
    question_budget,
    split_range,
    trim_dead_air,
    without_speech,
)
from app.services.transcription.base import TranscriptionError, TranscriptSegment
from app.services.tum_live import (
    LectureRef,
    TumLiveAccessDeniedError,
    TumLiveError,
    TumLiveNotFoundError,
    TumLiveUnavailableError,
    ViewPlaylists,
    WatchMetadata,
)

logger = logging.getLogger(__name__)

UNFINISHED_STATUSES: tuple[LectureStatus, ...] = (
    "pending",
    "processing_first_chunk",
    "first_chunk_ready",
)

_executor: ThreadPoolExecutor | None = None
_executor_lock = threading.Lock()
_stopping = threading.Event()
_registry_lock = threading.Lock()
_active: set[int] = set()  # stream IDs with a queued or running job
_rerun: set[int] = set()  # stream IDs to start again once their job ends
_ingest_locks = KeyedLocks[int]()
# Playlists a client sent, per stream ID with a queued or running job (guarded
# by _registry_lock). TUM Live signs them for 7 hours; older ones are ignored.
PLAYLIST_URL_TTL_SEC = 7 * 3600.0


@dataclass(frozen=True, slots=True)
class _HeldPlaylists:
    playlists: ViewPlaylists
    received_at: float  # time.monotonic()


_held_playlists: dict[int, _HeldPlaylists] = {}
# Speech bounds after checking TUM Live's dead air for speech, per lecture and
# the bounds TUM Live's data gave (guarded by _registry_lock).
_checked_bounds: dict[tuple[UUID, SpeechBounds], SpeechBounds] = {}


@dataclass(frozen=True, slots=True)
class IngestHints:
    """Optional, non-identifying metadata from the client. Only used where
    TUM Live's own answer lacks it."""

    title: str | None = None
    duration_sec: float | None = None
    silences: tuple[Silence, ...] = ()


@dataclass(frozen=True, slots=True)
class IngestOutcome:
    lecture_id: UUID
    tum_stream_id: int
    status: LectureStatus
    processed_until_sec: int
    already_known: bool
    started: bool
    """Whether this call (re)started processing (HTTP 202)."""


@dataclass(frozen=True, slots=True)
class _Timeline:
    duration_sec: float
    silences: tuple[Silence, ...]
    bounds: SpeechBounds


@dataclass(slots=True)
class _ChunkResult:
    language: Language
    segments: list[TranscriptSegment]
    slides: list[SlideNote]
    break_slots: list[BreakSlot] = field(default_factory=list)
    questions: list[QuestionDraft] = field(default_factory=list)


class _PipelineError(Exception):
    """A processing failure with a user-facing message."""


class _Stopped(Exception):
    """The application is shutting down; the lecture resumes on next start."""


COURSE_DISABLED_MESSAGE = (
    "Quizzes were turned off for this course, so processing stopped. "
    "Turn them on in the dashboard and import the lecture again to resume."
)


# Ingest requests


def ingest(
    ref: LectureRef,
    hints: IngestHints | None = None,
    playlists: ViewPlaylists | None = None,
) -> IngestOutcome:
    """Register a lecture and start processing it, idempotently.

    Only lectures of approved courses (`allowed_for_processing`) are
    accepted: for any other course just the course is recorded and
    `CourseNotEnabledError` raised. A known lecture is returned as it is
    (never processed twice); a failed one is retried from where it stopped.
    Unknown lectures are looked up on TUM Live first: a missing stream raises
    `NotFoundError`, an unreachable TUM Live `UpstreamError`, and a recording
    that can't be played is stored as `failed` with the reason. A course slug
    other than the stored one is checked with TUM Live, which rejects a slug
    of another course.

    `playlists` are the signed playlist URLs a student's extension sent:
    they make recordings that need a login processable, are kept in memory for
    the lecture's job only, and replace the URLs a running job holds.
    """
    hints = hints or IngestHints()
    viewer = playlists or None
    with _ingest_locks.hold(ref.tum_stream_id):
        known = _find_lecture(ref.tum_stream_id)
        if known is not None and not known["allowed_for_processing"]:
            raise course_not_enabled(known["course_name"])
        if known is not None and viewer is not None:
            _check_viewer_playlists(viewer, known["course_slug"], ref.tum_stream_id)
        if known is not None and known["status"] != "failed":
            if known["course_slug"].casefold() != ref.course_slug.casefold():
                try:
                    _resolve(ref, has_viewer_playlists=viewer is not None)
                except UpstreamError:
                    pass  # can't verify right now; the stream ID is what counts
            if viewer is not None:
                _refresh_playlists(ref.tum_stream_id, viewer)
            return _outcome(known, already_known=True, started=False)
        metadata, failure = _resolve(ref, has_viewer_playlists=viewer is not None)
        if viewer is not None:
            # Without metadata (a login-only recording), TUM Live has still
            # confirmed the slug: it answers 400 for another course's slug
            # before it checks who may watch.
            slug = metadata.course_slug if metadata else ref.course_slug
            _check_viewer_playlists(viewer, slug, ref.tum_stream_id)
        outcome = _store_and_claim(ref, metadata, failure, hints)
    if isinstance(outcome, CourseNotEnabledError):
        raise outcome
    if outcome.started:
        _submit(outcome.tum_stream_id, outcome.lecture_id, viewer)
    return outcome


def _check_viewer_playlists(
    playlists: ViewPlaylists, course_slug: str, tum_stream_id: int
) -> None:
    """Refuse playlists a client sent for another recording: the approval is
    per course, so a lecture of an approved course must not bring in the
    audio or slides of another one."""
    if not playlists.belong_to(course_slug, tum_stream_id):
        raise BadRequestError(
            "The playlist links don't belong to this recording. Reload the "
            "TUM Live page and try again."
        )


def _find_lecture(tum_stream_id: int) -> dict[str, Any] | None:
    with pool.connection() as conn:
        return conn.execute(
            "SELECT l.id, l.tum_stream_id, l.status, l.processed_until_sec, "
            "c.slug AS course_slug, c.name AS course_name, "
            "c.allowed_for_processing "
            "FROM lectures l JOIN courses c ON c.id = l.course_id "
            "WHERE l.tum_stream_id = %s",
            (tum_stream_id,),
        ).fetchone()


def _resolve(
    ref: LectureRef, *, has_viewer_playlists: bool
) -> tuple[WatchMetadata | None, str | None]:
    """TUM Live's (anonymous) metadata and, if the recording can't be
    processed, why. With a student's playlists, a recording TUM Live doesn't
    show anonymously can still be processed."""
    try:
        metadata = tum_live.fetch_watch_metadata(ref)
    except TumLiveNotFoundError as error:
        raise NotFoundError(str(error)) from error
    except TumLiveAccessDeniedError as error:
        return None, None if has_viewer_playlists else str(error)
    except TumLiveUnavailableError as error:
        raise UpstreamError(str(error)) from error
    return metadata, metadata.unplayable_reason(
        has_viewer_playlists=has_viewer_playlists
    )


def _store_and_claim(
    ref: LectureRef,
    metadata: WatchMetadata | None,
    failure: str | None,
    hints: IngestHints,
) -> IngestOutcome | CourseNotEnabledError:
    """Store the lecture and claim it for processing, or, for a course that
    isn't approved, store only the course and return the error to raise (the
    course row is committed either way)."""
    slug = metadata.course_slug if metadata else ref.course_slug
    title = (metadata.title if metadata else None) or hints.title
    duration = (metadata.duration_sec if metadata else None) or hints.duration_sec
    silences = (metadata.silences if metadata else ()) or hints.silences
    bounds = (
        trim_dead_air(
            duration,
            silences,
            start_offset_sec=metadata.start_offset_sec if metadata else None,
            end_offset_sec=metadata.end_offset_sec if metadata else None,
        )
        if duration
        else None
    )
    values = {
        "title": title or f"Lecture {ref.tum_stream_id}",
        "lecture_url": LectureRef(slug, ref.tum_stream_id).lecture_url,
        "duration_sec": round(duration) if duration else None,
        "silences": Jsonb([{"start": s.start, "end": s.end} for s in silences]),
        "speech_start_sec": bounds.start_sec if bounds else None,
        "speech_end_sec": bounds.end_sec if bounds else None,
        "status": "failed" if failure else "pending",
        "error_message": failure,
    }

    with pool.connection() as conn, conn.transaction():
        # Serializes concurrent ingest calls for this stream, across processes.
        conn.execute(
            "SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))",
            (f"tumlive-ingest:{ref.tum_stream_id}",),
        )
        row = conn.execute(
            "SELECT id, tum_stream_id, status, processed_until_sec FROM lectures "
            "WHERE tum_stream_id = %s FOR UPDATE",
            (ref.tum_stream_id,),
        ).fetchone()
        if row is not None and row["status"] != "failed":
            return _outcome(row, already_known=True, started=False)
        course = _upsert_course(conn, ref, metadata)
        if not course["allowed_for_processing"]:
            return course_not_enabled(course["name"])
        values["course_id"] = course["id"]
        if row is None:
            stored = conn.execute(
                """
                INSERT INTO lectures (
                    tum_stream_id, course_id, title, lecture_url, duration_sec,
                    silences_json, speech_start_sec, speech_end_sec, status,
                    error_message)
                VALUES (%(tum_stream_id)s, %(course_id)s, %(title)s, %(lecture_url)s,
                        %(duration_sec)s, %(silences)s,
                        coalesce(%(speech_start_sec)s, 0), %(speech_end_sec)s,
                        %(status)s, %(error_message)s)
                RETURNING id, tum_stream_id, status, processed_until_sec
                """,
                {**values, "tum_stream_id": ref.tum_stream_id},
            ).fetchone()
        else:
            stored = conn.execute(
                """
                UPDATE lectures SET
                    course_id = %(course_id)s, title = %(title)s,
                    lecture_url = %(lecture_url)s,
                    duration_sec = coalesce(%(duration_sec)s, duration_sec),
                    silences_json = %(silences)s,
                    -- Once a chunk is processed, its start stays: it may be
                    -- earlier than TUM Live's (speech found in dead air).
                    speech_start_sec = CASE WHEN processed_until_sec > 0
                        THEN speech_start_sec
                        ELSE coalesce(%(speech_start_sec)s, speech_start_sec) END,
                    speech_end_sec = coalesce(%(speech_end_sec)s, speech_end_sec),
                    status = %(status)s, error_message = %(error_message)s
                WHERE id = %(id)s
                RETURNING id, tum_stream_id, status, processed_until_sec
                """,
                {**values, "id": row["id"]},
            ).fetchone()
    assert stored is not None
    return _outcome(stored, already_known=row is not None, started=failure is None)


def _upsert_course(
    conn: psycopg.Connection[Any], ref: LectureRef, metadata: WatchMetadata | None
) -> dict[str, Any]:
    """The course (`id`, `name`, `allowed_for_processing`), created or
    refreshed. Safe under concurrent imports of several lectures of one
    course. A new course starts disabled."""
    slug = metadata.course_slug if metadata else ref.course_slug
    name = (metadata.course_name if metadata else None) or slug
    tum_course_id = metadata.tum_course_id if metadata else None
    year = metadata.course_year if metadata else None
    term = metadata.course_term if metadata else None
    if tum_course_id is None:  # TUM Live told us nothing (private recording)
        known = conn.execute(
            "SELECT id, name, allowed_for_processing FROM courses WHERE slug = %s "
            "ORDER BY tum_course_id IS NULL, id LIMIT 1",
            (slug,),
        ).fetchone()
        if known is not None:
            return known
        created = conn.execute(
            "INSERT INTO courses (slug, name) VALUES (%s, %s) "
            "RETURNING id, name, allowed_for_processing",
            (slug, name),
        ).fetchone()
        assert created is not None
        return created

    # Adopt a course created earlier without TUM Live's ID (same slug).
    conn.execute(
        """
        UPDATE courses SET tum_course_id = %(tum_course_id)s
        WHERE id = (
            SELECT id FROM courses
            WHERE slug = %(slug)s AND tum_course_id IS NULL
              AND NOT EXISTS (
                  SELECT 1 FROM courses WHERE tum_course_id = %(tum_course_id)s)
            ORDER BY id LIMIT 1 FOR UPDATE)
        """,
        {"slug": slug, "tum_course_id": tum_course_id},
    )
    row = conn.execute(
        """
        INSERT INTO courses (tum_course_id, slug, name, year, term)
        VALUES (%s, %s, %s, %s, %s)
        ON CONFLICT (tum_course_id) DO UPDATE SET
            slug = EXCLUDED.slug, name = EXCLUDED.name,
            year = coalesce(EXCLUDED.year, courses.year),
            term = coalesce(EXCLUDED.term, courses.term)
        RETURNING id, name, allowed_for_processing
        """,
        (tum_course_id, slug, name, year, term),
    ).fetchone()
    assert row is not None
    return row


def _outcome(
    row: dict[str, Any], *, already_known: bool, started: bool
) -> IngestOutcome:
    return IngestOutcome(
        lecture_id=row["id"],
        tum_stream_id=row["tum_stream_id"],
        status=row["status"],
        processed_until_sec=row["processed_until_sec"],
        already_known=already_known,
        started=started,
    )


# Background jobs


def start() -> None:
    """Start accepting jobs and resume lectures a previous run left unfinished
    (called from the app's lifespan)."""
    _stopping.clear()
    logger.info("Ingestion providers: %s", providers.describe_providers())
    resumed = resume_unfinished_lectures()
    if resumed:
        logger.info("Resuming %d unfinished lecture(s)", resumed)


def stop() -> None:
    """Stop accepting jobs. Queued chunks are dropped and running ones stop at
    their next step; both resume on the next start (playlist URLs that clients
    sent are forgotten)."""
    global _executor
    _stopping.set()
    with _executor_lock:
        executor, _executor = _executor, None
    if executor is not None:
        executor.shutdown(wait=False, cancel_futures=True)
    with _registry_lock:
        _active.clear()
        _rerun.clear()
        _held_playlists.clear()
        _checked_bounds.clear()


def resume_unfinished_lectures(course_id: int | None = None) -> int:
    """Queue every lecture of an approved course (or only of `course_id`)
    stuck in a processing state; returns how many. Runs at startup and when a
    lecturer turns a course's quizzes back on."""
    try:
        with pool.connection() as conn:
            rows = conn.execute(
                "SELECT l.id, l.tum_stream_id FROM lectures l "
                "JOIN courses c ON c.id = l.course_id "
                "WHERE l.status = ANY(%s) AND c.allowed_for_processing "
                "AND (%s::bigint IS NULL OR c.id = %s::bigint) "
                "ORDER BY l.status = 'first_chunk_ready', l.created_at",
                (list(UNFINISHED_STATUSES), course_id, course_id),
            ).fetchall()
    except psycopg.Error as error:
        logger.error("Could not look for unfinished lectures: %s", error)
        return 0
    for row in rows:
        _submit(row["tum_stream_id"], row["id"])
    return len(rows)


def is_active(tum_stream_id: int) -> bool:
    with _registry_lock:
        return tum_stream_id in _active


def holds_viewer_playlists(tum_stream_id: int) -> bool:
    """Whether playlist URLs a client sent are held for this stream."""
    with _registry_lock:
        return tum_stream_id in _held_playlists


def wait_until_idle(timeout_sec: float) -> bool:
    """Wait until no job is queued or running (tests, scripts)."""
    deadline = time.monotonic() + timeout_sec
    while time.monotonic() < deadline:
        with _registry_lock:
            if not _active:
                return True
        time.sleep(0.05)
    return False


def process_lecture(lecture_id: UUID) -> None:
    """Process every remaining chunk in the calling thread (tests, scripts)."""
    while process_next_chunk(lecture_id):
        pass


def _submit(
    tum_stream_id: int, lecture_id: UUID, playlists: ViewPlaylists | None = None
) -> bool:
    if _stopping.is_set():
        return False
    with _registry_lock:
        if playlists:
            _held_playlists[tum_stream_id] = _HeldPlaylists(playlists, time.monotonic())
        if tum_stream_id in _active:
            _rerun.add(tum_stream_id)  # its job may be finishing: run again after
            return False
        _active.add(tum_stream_id)
    if _enqueue(tum_stream_id, lecture_id):
        return True
    with _registry_lock:
        _active.discard(tum_stream_id)
        _rerun.discard(tum_stream_id)
        _held_playlists.pop(tum_stream_id, None)
    return False


def _refresh_playlists(tum_stream_id: int, playlists: ViewPlaylists) -> bool:
    """Give a queued or running job fresh playlist URLs; its next chunk uses
    them. Without a job nothing needs them, so they are not kept."""
    with _registry_lock:
        if tum_stream_id not in _active:
            return False
        _held_playlists[tum_stream_id] = _HeldPlaylists(playlists, time.monotonic())
    return True


def _viewer_playlists(tum_stream_id: int) -> ViewPlaylists | None:
    """The playlist URLs a client sent for this stream, unless expired."""
    with _registry_lock:
        held = _held_playlists.get(tum_stream_id)
        if held is None:
            return None
        if time.monotonic() - held.received_at >= PLAYLIST_URL_TTL_SEC:
            del _held_playlists[tum_stream_id]
            return None
        return held.playlists


def _enqueue(tum_stream_id: int, lecture_id: UUID) -> bool:
    global _executor
    with _executor_lock:
        if _stopping.is_set():
            return False
        if _executor is None:
            _executor = ThreadPoolExecutor(
                max_workers=settings.ingestion_worker_count(),
                thread_name_prefix="ingest",
            )
        try:
            _executor.submit(_run_step, tum_stream_id, lecture_id)
        except RuntimeError:  # shut down meanwhile
            return False
    return True


def _run_step(tum_stream_id: int, lecture_id: UUID) -> None:
    more = False
    try:
        more = process_next_chunk(lecture_id)
    except _Stopped:
        logger.info("Stream %s: paused for shutdown, resumes on restart", tum_stream_id)
    except Exception:  # noqa: BLE001 - last resort: a worker thread must not die silently
        logger.error(
            "Stream %s: ingestion step crashed\n%s",
            tum_stream_id,
            redact(traceback.format_exc()),
        )
    if more and _enqueue(tum_stream_id, lecture_id):
        return
    with _registry_lock:
        _active.discard(tum_stream_id)
        rerun = tum_stream_id in _rerun
        _rerun.discard(tum_stream_id)
        if not rerun:
            _held_playlists.pop(tum_stream_id, None)  # only the job needed them
    if rerun:
        _submit(tum_stream_id, lecture_id)


# One chunk


def process_next_chunk(lecture_id: UUID) -> bool:
    """Process the lecture's next chunk; returns whether chunks remain.

    Failures are recorded on the lecture (`failed` + `error_message`);
    only a shutdown (`_Stopped`) propagates.
    """
    lecture = _load_lecture(lecture_id)
    if lecture is None or lecture["status"] in ("completed", "failed"):
        return False
    try:
        return _process_next_chunk(lecture)
    except _Stopped:
        raise
    except Exception as error:  # noqa: BLE001 - any failure must end up on the lecture
        message = _failure_message(error, lecture)
        logger.warning(
            "Stream %s failed: %s\n%s",
            lecture["tum_stream_id"],
            message,
            redact(traceback.format_exc()),
        )
        _mark_failed(lecture_id, message)
        return False


def _process_next_chunk(lecture: dict[str, Any]) -> bool:
    if not lecture["allowed_for_processing"]:
        raise _PipelineError(COURSE_DISABLED_MESSAGE)
    ref = LectureRef(lecture["course_slug"], lecture["tum_stream_id"])
    metadata, playlists = _media_sources(ref, _viewer_playlists(ref.tum_stream_id))
    timeline = _resolve_timeline(lecture, metadata, playlists)
    # TUM Live shows a login-only course's sections only to signed-in students.
    sections = tum_live.fetch_sections(ref) if metadata is not None else ()
    chunks = plan_chunks(
        timeline.bounds,
        processed_until_sec=lecture["processed_until_sec"],
        first_chunk_sec=settings.first_chunk_sec,
        chunk_sec=settings.chunk_sec,
        max_chunk_sec=settings.max_chunk_sec,
    )
    if not chunks:
        _mark_completed(lecture["id"], timeline.bounds.end_sec)
        return False
    chunk = chunks[0]
    _set_status(
        lecture["id"],
        "processing_first_chunk" if chunk.is_first else "first_chunk_ready",
    )
    logger.info(
        "Stream %s: processing %s-%s",
        lecture["tum_stream_id"],
        format_timestamp(chunk.start_sec),
        format_timestamp(chunk.end_sec),
    )
    result = _build_chunk(lecture, playlists, timeline, chunk, sections)
    _store_plan(lecture["id"], chunk, result)
    logger.info(
        "Stream %s: stored %d questions and %d break slots up to %s",
        lecture["tum_stream_id"],
        len(result.questions),
        len(result.break_slots),
        format_timestamp(chunk.end_sec),
    )
    return not chunk.is_last


def _media_sources(
    ref: LectureRef, viewer: ViewPlaylists | None
) -> tuple[WatchMetadata | None, ViewPlaylists]:
    """Fresh anonymous metadata (None when TUM Live shows the recording only
    to signed-in students) and the playlists to read this chunk from: the
    client's, completed by the anonymous ones. Raises `_PipelineError` when
    nothing is playable."""
    try:
        metadata = tum_live.fetch_watch_metadata(ref)
    except TumLiveNotFoundError as error:
        raise _PipelineError(str(error)) from error
    except TumLiveError as error:
        if viewer is None:
            raise _PipelineError(str(error)) from error
        metadata = None  # a login-only course: the student's playlists suffice
    if metadata is not None:
        reason = metadata.unplayable_reason(has_viewer_playlists=viewer is not None)
        if reason is not None:
            raise _PipelineError(reason)
    anonymous = metadata.playlists if metadata is not None else None
    playlists = viewer.over(anonymous) if viewer is not None else anonymous
    if playlists is None or playlists.audio_url() is None:
        raise _PipelineError(
            "TUM Live offers no playable audio for this recording. "
            + tum_live.VIEWER_ACCESS_HINT
        )
    return metadata, playlists


def _resolve_timeline(
    lecture: dict[str, Any], metadata: WatchMetadata | None, playlists: ViewPlaylists
) -> _Timeline:
    """Recording length, silences and speech bounds; stores them when changed.
    Without TUM Live's metadata, the client's hints stored at import fill in."""
    silences = (metadata.silences if metadata else ()) or tuple(
        Silence(float(item["start"]), float(item["end"]))
        for item in lecture["silences_json"] or []
        if isinstance(item, dict) and "start" in item and "end" in item
    )
    duration = metadata.duration_sec if metadata else None
    if duration is None:
        playlist = playlists.audio_url()
        duration = tum_live.probe_playlist_duration(playlist) if playlist else None
    if duration is None and lecture["duration_sec"]:
        duration = float(lecture["duration_sec"])  # the client's hint
    if duration is None and silences:
        duration = max(silence.end for silence in silences)
    if duration is None:
        raise _PipelineError(
            "TUM Live doesn't report this recording's length yet. Try again once "
            "the recording has been processed."
        )
    offsets = {
        "start_offset_sec": metadata.start_offset_sec if metadata else None,
        "end_offset_sec": metadata.end_offset_sec if metadata else None,
    }
    bounds = _check_dead_air(
        lecture,
        playlists,
        reported=trim_dead_air(duration, silences, **offsets),
        cut=trim_dead_air(duration, (), **offsets),
    )
    stored = {
        "duration_sec": round(duration),
        "silences_json": [{"start": s.start, "end": s.end} for s in silences],
        "speech_start_sec": bounds.start_sec,
        "speech_end_sec": bounds.end_sec,
    }
    if any(lecture[key] != value for key, value in stored.items()):
        with pool.connection() as conn:
            conn.execute(
                "UPDATE lectures SET duration_sec = %s, silences_json = %s, "
                "speech_start_sec = %s, speech_end_sec = %s WHERE id = %s",
                (
                    stored["duration_sec"],
                    Jsonb(stored["silences_json"]),
                    bounds.start_sec,
                    bounds.end_sec,
                    lecture["id"],
                ),
            )
    return _Timeline(duration, silences, bounds)


def _check_dead_air(
    lecture: dict[str, Any],
    playlists: ViewPlaylists,
    *,
    reported: SpeechBounds,
    cut: SpeechBounds,
) -> SpeechBounds:
    """`reported` (the recording without TUM Live's dead air), widened to the
    lecture speech that the audio of that dead air has. `cut` is the range
    TUM Live's cut leaves, which bounds the search.

    Leading dead air is searched from the cut's start forwards, piece by
    piece, and processing starts at the first speech of the first piece with
    lecture speech (`has_lecture_speech`); trailing dead air likewise from
    the cut's end backwards. Leading dead air is only checked while no chunk
    is processed yet; afterwards the stored start stays, the one chunk 1
    started at (a processed chunk is never processed again)."""
    key = (lecture["id"], reported)
    with _registry_lock:
        known = _checked_bounds.get(key)
    if known is not None:
        return known
    playlist = playlists.audio_url()
    if playlist is None:
        return reported
    start, end = reported.start_sec, reported.end_sec
    if (lecture["processed_until_sec"] or 0) > 0:
        stored = lecture["speech_start_sec"]
        start = min(start, stored) if stored is not None else start
    else:
        pieces = split_range(cut.start_sec, reported.start_sec)
        found = _lecture_speech(playlist, pieces)
        if found:
            start = max(cut.start_sec, math.floor(found[0].start_sec))
    pieces = split_range(reported.end_sec, cut.end_sec)[::-1]
    found = _lecture_speech(playlist, pieces)
    if found:
        end = min(cut.end_sec, math.ceil(found[-1].end_sec))
    checked = SpeechBounds(start_sec=start, end_sec=max(start, end))
    if checked != reported:
        logger.info(
            "Stream %s: TUM Live reports dead air with speech in it; processing "
            "%s-%s instead of %s-%s",
            lecture["tum_stream_id"],
            format_timestamp(checked.start_sec),
            format_timestamp(checked.end_sec),
            format_timestamp(reported.start_sec),
            format_timestamp(reported.end_sec),
        )
    with _registry_lock:
        _checked_bounds[key] = checked
    return checked


def _lecture_speech(
    playlist: str, pieces: Sequence[tuple[int, int]]
) -> list[SpeechSpan]:
    """The speech in the first of `pieces` that has lecture speech, or `[]`
    when none has. A piece that can't be read raises `MediaError`, which
    fails the lecture like any chunk's audio would: taking TUM Live's word
    instead could finish a lecture without its speech for good."""
    media = providers.get_media_source()
    for start_sec, end_sec in pieces:
        _checkpoint()
        spans = media.find_speech(playlist, start_sec, end_sec)
        if has_lecture_speech(spans):
            return spans
    return []


def _build_chunk(
    lecture: dict[str, Any],
    playlists: ViewPlaylists,
    timeline: _Timeline,
    chunk: Chunk,
    sections: Sequence[Section] = (),
) -> _ChunkResult:
    language, segments = _chunk_transcript(lecture, playlists, chunk)
    _checkpoint()
    slides = _chunk_slides(lecture, playlists, chunk, language)
    _checkpoint()

    fresh = _load_lecture(lecture["id"]) or lecture  # PDF text may have arrived
    if not fresh["allowed_for_processing"]:
        raise _PipelineError(COURSE_DISABLED_MESSAGE)
    existing_questions = _question_texts(lecture["id"])
    low, high = question_budget(chunk.duration_sec)
    # TUM Live's silences, without the parts the transcript shows spoken.
    silences = without_speech(
        clip_silences(timeline.silences, chunk.start_sec, chunk.end_sec), segments
    )
    chunk_sections = [
        section
        for section in sections
        if chunk.start_sec < section.start_sec <= chunk.end_sec
    ]
    plan = ChunkPlan()
    if segments:
        plan = providers.get_ai_provider().plan_chunk(
            ChunkContext(
                lecture=LectureInfo(
                    tum_stream_id=lecture["tum_stream_id"],
                    title=lecture["title"],
                    course_name=lecture["course_name"],
                    language=language,
                ),
                chunk_start_sec=chunk.start_sec,
                chunk_end_sec=chunk.end_sec,
                is_first_chunk=chunk.is_first,
                is_last_chunk=chunk.is_last,
                segments=segments,
                slides=slides,
                silences=silences,
                uploaded_slides_text=truncate(
                    fresh.get("uploaded_slides_text"), MAX_UPLOADED_TEXT_CHARS
                ),
                min_questions=low,
                max_questions=high,
                existing_questions=existing_questions,
                sections=chunk_sections,
            )
        )
    _checkpoint()

    boundaries = pause_boundaries(
        segments,
        silences,
        chunk.start_sec,
        chunk.end_sec,
        sections=chunk_sections,
        continues_after_end=not chunk.is_last,
    )
    speech_start = timeline.bounds.start_sec
    slots = finalize_break_slots(
        plan.break_slots, boundaries, chunk=chunk, speech_start_sec=speech_start
    )
    if not slots:
        slots = finalize_break_slots(
            fallback_break_slots(
                boundaries, chunk=chunk, speech_start_sec=speech_start
            ),
            boundaries,
            chunk=chunk,
            speech_start_sec=speech_start,
        )
    questions = _clean_questions(plan.questions, chunk, existing_questions, high)
    return _ChunkResult(language, segments, slides, slots, questions)


def _chunk_transcript(
    lecture: dict[str, Any], playlists: ViewPlaylists, chunk: Chunk
) -> tuple[Language, list[TranscriptSegment]]:
    """The chunk's transcript: reused when an earlier attempt stored it,
    otherwise extracted, transcribed and stored right away."""
    stored = _stored_segments(lecture["id"], chunk)
    if stored:
        return lecture["detected_language"], stored

    playlist = playlists.audio_url()
    if playlist is None:
        raise _PipelineError("TUM Live offers no playable audio for this recording.")
    _checkpoint()
    audio_path = providers.get_media_source().extract_audio(
        playlist, chunk.start_sec, chunk.end_sec
    )
    try:
        _checkpoint()
        result = providers.get_transcriber().transcribe(
            audio_path,
            chunk_start_sec=chunk.start_sec,
            language=None if chunk.is_first else lecture["detected_language"],
            tum_stream_id=lecture["tum_stream_id"],
        )
    finally:
        audio_path.unlink(missing_ok=True)
    language: Language = (
        result.language if chunk.is_first else lecture["detected_language"]
    )
    segments = _clean_segments(result.segments, chunk)

    with pool.connection() as conn, conn.transaction():
        _ensure_allowed(conn, lecture["id"])
        conn.execute(
            "DELETE FROM transcript_segments WHERE lecture_id = %s "
            "AND start_sec >= %s AND start_sec < %s",
            (lecture["id"], chunk.start_sec, chunk.end_sec),
        )
        with conn.cursor() as cursor:
            cursor.executemany(
                "INSERT INTO transcript_segments (lecture_id, start_sec, end_sec, text) "
                "VALUES (%s, %s, %s, %s)",
                [(lecture["id"], s.start_sec, s.end_sec, s.text) for s in segments],
            )
        if chunk.is_first:
            conn.execute(
                "UPDATE lectures SET detected_language = %s WHERE id = %s",
                (language, lecture["id"]),
            )
    return language, segments


def _chunk_slides(
    lecture: dict[str, Any], playlists: ViewPlaylists, chunk: Chunk, language: Language
) -> list[SlideNote]:
    """The chunk's slide notes. Slides only enrich the questions, so a failure
    here is logged and the chunk goes on without them."""
    stored = _stored_slides(lecture["id"], chunk)
    if stored:
        return stored
    playlist = playlists.slides_url()
    if playlist is None:
        return []
    try:
        frames = providers.get_media_source().extract_keyframes(
            playlist, chunk.start_sec, chunk.end_sec
        )
        _checkpoint()
        notes = (
            providers.get_ai_provider().describe_slides(frames, language)
            if frames
            else []
        )
    except (MediaError, AIProviderError) as error:
        logger.warning(
            "Stream %s: continuing without slides for %s-%s: %s",
            lecture["tum_stream_id"],
            format_timestamp(chunk.start_sec),
            format_timestamp(chunk.end_sec),
            redact(str(error)),
        )
        return []
    slides = sorted(
        (
            SlideNote(
                min(max(note.timestamp_sec, chunk.start_sec), chunk.end_sec),
                note.markdown.strip(),
            )
            for note in notes
            if note.markdown.strip()
        ),
        key=lambda note: note.timestamp_sec,
    )
    with pool.connection() as conn, conn.transaction():
        _ensure_allowed(conn, lecture["id"])
        conn.execute(
            "DELETE FROM slide_contexts WHERE lecture_id = %s "
            "AND timestamp_sec >= %s AND timestamp_sec <= %s",
            (lecture["id"], chunk.start_sec, chunk.end_sec),
        )
        with conn.cursor() as cursor:
            cursor.executemany(
                "INSERT INTO slide_contexts (lecture_id, timestamp_sec, extracted_markdown) "
                "VALUES (%s, %s, %s)",
                [(lecture["id"], s.timestamp_sec, s.markdown) for s in slides],
            )
    return slides


def _store_plan(lecture_id: UUID, chunk: Chunk, result: _ChunkResult) -> None:
    """Break slots, questions and progress of one chunk, all or nothing."""
    with pool.connection() as conn, conn.transaction():
        row = conn.execute(
            "SELECT processed_until_sec FROM lectures WHERE id = %s FOR UPDATE",
            (lecture_id,),
        ).fetchone()
        if row is None:
            raise _PipelineError(
                "The lecture was deleted while it was being processed."
            )
        if row["processed_until_sec"] >= chunk.end_sec:
            return  # stored by a concurrent run already
        _ensure_allowed(conn, lecture_id)
        with conn.cursor() as cursor:
            cursor.executemany(
                "INSERT INTO break_slots (lecture_id, timestamp_sec, quality_score, reason) "
                "VALUES (%s, %s, %s, %s)",
                [
                    (lecture_id, slot.timestamp_sec, slot.quality_score, slot.reason)
                    for slot in result.break_slots
                ],
            )
            arranged = arrange_options(result.questions)
            cursor.executemany(
                """
                INSERT INTO questions (
                    lecture_id, covered_start_sec, covered_end_sec,
                    answer_timestamp_sec, topic_tag, question_text, options_json,
                    correct_option_index, explanation, importance_score, source)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'ai')
                """,
                [
                    (
                        lecture_id,
                        question.covered_start_sec,
                        question.covered_end_sec,
                        question.answer_timestamp_sec,
                        question.topic_tag,
                        question.question_text,
                        Jsonb(options),
                        correct_option_index,
                        question.explanation,
                        question.importance_score,
                    )
                    for question, (options, correct_option_index) in zip(
                        result.questions, arranged, strict=True
                    )
                ],
            )
        conn.execute(
            "UPDATE lectures SET processed_until_sec = %s, status = %s, "
            "error_message = NULL WHERE id = %s",
            (
                chunk.end_sec,
                "completed" if chunk.is_last else "first_chunk_ready",
                lecture_id,
            ),
        )


# Cleaning provider output


def _clean_segments(
    segments: Sequence[TranscriptSegment], chunk: Chunk
) -> list[TranscriptSegment]:
    cleaned = []
    for segment in segments:
        text = " ".join(segment.text.split())
        start = max(float(segment.start_sec), chunk.start_sec)
        end = min(float(segment.end_sec), chunk.end_sec)
        if text and start < chunk.end_sec and end >= start:
            cleaned.append(TranscriptSegment(round(start, 2), round(end, 2), text))
    return sorted(cleaned, key=lambda segment: (segment.start_sec, segment.end_sec))


def _clean_questions(
    drafts: Sequence[QuestionDraft],
    chunk: Chunk,
    existing_questions: Sequence[str],
    limit: int,
) -> list[QuestionDraft]:
    """Keep each question's times inside the chunk, drop repeats and keep the
    `limit` most important ones, in playback order."""
    seen = {text.casefold() for text in existing_questions}
    kept: list[QuestionDraft] = []
    for draft in drafts:
        key = draft.question_text.casefold()
        if key in seen:
            continue
        seen.add(key)
        answer = _clamp(draft.answer_timestamp_sec, chunk.start_sec, chunk.end_sec)
        start = _clamp(draft.covered_start_sec, chunk.start_sec, chunk.end_sec)
        end = _clamp(draft.covered_end_sec, start, chunk.end_sec)
        if end - start < 1:
            start = max(chunk.start_sec, answer - 300)
            end = max(min(chunk.end_sec, answer + 30), start + 1)
        kept.append(
            draft.model_copy(
                update={
                    "answer_timestamp_sec": round(answer, 2),
                    "covered_start_sec": round(start, 2),
                    "covered_end_sec": round(end, 2),
                }
            )
        )
    kept.sort(key=lambda draft: -draft.importance_score)
    return sorted(kept[:limit], key=lambda draft: draft.answer_timestamp_sec)


def _clamp(value: float, low: float, high: float) -> float:
    return min(max(value, low), high)


# Database helpers


def _load_lecture(lecture_id: UUID) -> dict[str, Any] | None:
    with pool.connection() as conn:
        return conn.execute(
            """
            SELECT l.id, l.tum_stream_id, l.title, l.status, l.processed_until_sec,
                   l.detected_language, l.duration_sec, l.silences_json,
                   l.speech_start_sec, l.speech_end_sec, l.uploaded_slides_text,
                   c.slug AS course_slug, c.name AS course_name,
                   c.allowed_for_processing
            FROM lectures l JOIN courses c ON c.id = l.course_id
            WHERE l.id = %s
            """,
            (lecture_id,),
        ).fetchone()


def _ensure_allowed(conn: psycopg.Connection[Any], lecture_id: UUID) -> None:
    """Inside a transaction that stores results: stop unless the course is
    still approved. The share lock makes turning the course off wait for
    this transaction, so nothing is stored after it."""
    row = conn.execute(
        "SELECT c.allowed_for_processing FROM lectures l "
        "JOIN courses c ON c.id = l.course_id WHERE l.id = %s FOR SHARE OF c",
        (lecture_id,),
    ).fetchone()
    if row is None or not row["allowed_for_processing"]:
        raise _PipelineError(COURSE_DISABLED_MESSAGE)


def _stored_segments(lecture_id: UUID, chunk: Chunk) -> list[TranscriptSegment]:
    with pool.connection() as conn:
        rows = conn.execute(
            "SELECT start_sec, end_sec, text FROM transcript_segments "
            "WHERE lecture_id = %s AND start_sec >= %s AND start_sec < %s "
            "ORDER BY start_sec",
            (lecture_id, chunk.start_sec, chunk.end_sec),
        ).fetchall()
    return [TranscriptSegment(r["start_sec"], r["end_sec"], r["text"]) for r in rows]


def _stored_slides(lecture_id: UUID, chunk: Chunk) -> list[SlideNote]:
    with pool.connection() as conn:
        rows = conn.execute(
            "SELECT timestamp_sec, extracted_markdown FROM slide_contexts "
            "WHERE lecture_id = %s AND timestamp_sec >= %s AND timestamp_sec <= %s "
            "ORDER BY timestamp_sec",
            (lecture_id, chunk.start_sec, chunk.end_sec),
        ).fetchall()
    return [SlideNote(r["timestamp_sec"], r["extracted_markdown"]) for r in rows]


def _question_texts(lecture_id: UUID) -> list[str]:
    with pool.connection() as conn:
        rows = conn.execute(
            "SELECT question_text FROM questions WHERE lecture_id = %s", (lecture_id,)
        ).fetchall()
    return [row["question_text"] for row in rows]


def _set_status(lecture_id: UUID, status: LectureStatus) -> None:
    with pool.connection() as conn:
        conn.execute(
            "UPDATE lectures SET status = %s, error_message = NULL WHERE id = %s",
            (status, lecture_id),
        )


def _mark_completed(lecture_id: UUID, speech_end_sec: int) -> None:
    with pool.connection() as conn:
        conn.execute(
            "UPDATE lectures SET status = 'completed', error_message = NULL, "
            "processed_until_sec = greatest(processed_until_sec, %s) WHERE id = %s",
            (speech_end_sec, lecture_id),
        )


def _mark_failed(lecture_id: UUID, message: str) -> None:
    try:
        with pool.connection() as conn:
            conn.execute(
                "UPDATE lectures SET status = 'failed', error_message = %s WHERE id = %s",
                (message, lecture_id),
            )
    except psycopg.Error as error:
        logger.error("Could not mark lecture %s as failed: %s", lecture_id, error)


def _failure_message(error: Exception, lecture: dict[str, Any]) -> str:
    if isinstance(
        error,
        _PipelineError
        | MediaError
        | TranscriptionError
        | AIProviderError
        | TumLiveError,
    ):
        message = str(error).strip() or type(error).__name__
    elif isinstance(error, psycopg.Error):
        message = "A database error interrupted the processing."
    else:
        message = f"Processing failed unexpectedly ({type(error).__name__})."
    message = redact(message)[:800]
    processed = lecture.get("processed_until_sec") or 0
    if processed > (lecture.get("speech_start_sec") or 0):
        message += (
            f" Processed up to {format_timestamp(processed)}; importing the lecture "
            "again resumes from there."
        )
    return message


def _checkpoint() -> None:
    if _stopping.is_set():
        raise _Stopped
