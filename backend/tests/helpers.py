"""Test doubles and data builders shared by the test modules."""

import hashlib
import re
import threading
import time
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit
from uuid import UUID

import httpx
from psycopg import Connection, sql
from psycopg.rows import DictRow
from psycopg.types.json import Jsonb

from app.config import settings
from app.db import pool
from app.models import Language
from app.services import ingestion
from app.services.ai.base import (
    AIProviderError,
    ChatMessage,
    ChunkContext,
    ChunkPlan,
    FrameImage,
    LectureContext,
    QuestionDraft,
    QuestionToRephrase,
    RephrasedQuestion,
)
from app.services.ai.mock import MockAIProvider
from app.services.media_base import MediaError
from app.services.media_mock import MockMediaSource
from app.services.transcription.base import TranscriptResult
from app.services.transcription.mock import MockTranscriber

# TUM Live

TUM_LIVE_HOST = urlsplit(settings.tum_live_base_url).hostname

# The only course whose lecturer agreed that we process its recordings:
# Introduction to Programming (CIT5230000), WS 2024/25. The migrations approve
# it; the `db` fixture restores that row after emptying the tables. All test
# recordings belong to it unless a test is about a course that isn't approved.
ITP_SLUG = "WiSe24ItP"
ITP_COURSE_ID = 1483
ITP_COURSE_NAME = "Introduction to Programming (CIT5230000)"

# Synthetic timeline (with ITP_REGEX): 25 min of dead air before the lecture,
# two pauses and 33 min after it, so trimming and three chunks are covered.
# Made up: the course's pre-recorded units have no dead air.
SYNTHETIC_SILENCES = [
    {"start": 0, "end": 1535},
    {"start": 2207, "end": 2244},
    {"start": 4839, "end": 4869},
    {"start": 5787, "end": 7800},
]
# The real silences of ITP_ERRORS ("W06U04 Error handling").
SILENCES_54307 = [
    {"start": 230, "end": 263},
    {"start": 723, "end": 765},
]
ITP_REGEX = 55140  # "W10U05 Regular expressions", with SYNTHETIC_SILENCES
ITP_ERRORS = 54307  # "W06U04 Error handling", real metadata; the demo lecture
ITP_ERRORS_HLS_SEC = 2628.2  # its length per HLS playlist (TUM Live omits it)


def approve_itp_course(conn: Connection[DictRow]) -> None:
    """The approved course's row, as the migration creates it."""
    conn.execute(
        """
        INSERT INTO courses
            (tum_course_id, slug, name, year, term, allowed_for_processing)
        VALUES (%s, %s, %s, 2024, 'W', true)
        ON CONFLICT (tum_course_id) DO UPDATE SET allowed_for_processing = true
        """,
        (ITP_COURSE_ID, ITP_SLUG, ITP_COURSE_NAME),
    )


def playlist_url(slug: str, stream_id: int, kind: str) -> str:
    """A playlist URL shaped like TUM Live's (`/vod/<stream ID>/...`), signed
    with a fake token. `slug` names the course, which this shape leaves out."""
    del slug
    return (
        f"https://edge.live.rbg.tum.de/vod/{stream_id}/STREAM_VERSION_{kind}/"
        "playlist.m3u8?jwt=signed-test-token"
    )


def watch_payload(
    slug: str,
    stream_id: int,
    *,
    title: str = "Lecture",
    duration: float | None = 3600,
    silences: Sequence[dict[str, float]] = (),
    course_id: int = 1000,
    course_name: str = "Test Course",
    course_year: int = 2026,
    views: Sequence[str] = ("COMBINED", "PRESENTATION", "CAMERA"),
    is_private: bool = False,
    live_now: bool = False,
) -> dict[str, Any]:
    """A `/watch` response as TUM Live sends it (fields we don't use included)."""
    stream: dict[str, Any] = {
        "id": stream_id,
        "name": "",
        "displayName": title,
        "start": "2026-11-24T13:00:00Z",
        "end": "2026-11-24T15:00:00Z",
        "liveNow": live_now,
        "recording": True,
        "ended": not live_now,
        "isPrivate": is_private,
        "lectureHallName": "FMI_HS1",
    }
    if duration is not None:
        stream["duration"] = duration
    return {
        "stream": stream,
        "course": {
            "id": course_id,
            "name": course_name,
            "slug": slug,
            "year": course_year,
            "term": "W",
        },
        "views": [
            {
                "kind": f"WATCH_VIEW_KIND_{kind}",
                "playlistUrl": playlist_url(slug, stream_id, kind),
            }
            for kind in views
        ],
        "defaultLayout": "WATCH_LAYOUT_COMBINED",
        "splitAvailable": True,
        "silences": list(silences),
        "attachments": [],
        "downloads": [],
        "chat": {},
        "viewer": {"signedIn": False},
        "viewers": 0,
        "subtitleLanguages": [],
    }


def _itp(**options: Any) -> dict[str, Any]:
    return {
        "course_id": ITP_COURSE_ID,
        "course_name": ITP_COURSE_NAME,
        "course_year": 2024,
    } | options


def watch_55140(**overrides: Any) -> dict[str, Any]:
    """An approved recording whose TUM Live answer reports a duration: the real
    course and title of "W10U05 Regular expressions" with a synthetic timeline
    (`SYNTHETIC_SILENCES`, 7799 s) and all three views (the course really
    has only the combined one)."""
    options = _itp(
        title="W10U05 Regular expressions",
        duration=7799,
        silences=SYNTHETIC_SILENCES,
    )
    return watch_payload(ITP_SLUG, ITP_REGEX, **(options | overrides))


def watch_54307(**overrides: Any) -> dict[str, Any]:
    """The real metadata of "W06U04 Error handling" (TUM Live reports no
    duration; its HLS playlist is `ITP_ERRORS_HLS_SEC` long)."""
    options = _itp(
        title="W06U04 Error handling",
        duration=None,
        silences=SILENCES_54307,
        views=("COMBINED",),
    )
    return watch_payload(ITP_SLUG, ITP_ERRORS, **(options | overrides))


def hls_playlists(base_url: str, total_sec: float) -> dict[str, str]:
    """A master playlist at `base_url` and its media playlist summing to
    `total_sec` (keyed by URL without query)."""
    root = base_url.split("?", 1)[0]
    variant = root.rsplit("/", 1)[0] + "/chunklist_720p.m3u8"
    lines = ["#EXTM3U", "#EXT-X-VERSION:3", "#EXT-X-TARGETDURATION:10"]
    remaining = total_sec
    index = 0
    while remaining > 1e-9:
        length = min(10.0, remaining)
        lines += [f"#EXTINF:{length:.6f},", f"media_{index}.ts"]
        remaining -= length
        index += 1
    lines.append("#EXT-X-ENDLIST")
    master = (
        "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720\n"
        "chunklist_720p.m3u8\n"
    )
    return {root: master, variant: "\n".join(lines) + "\n"}


@dataclass
class _Answer:
    status: int = 200
    json: Any = None
    content: bytes | None = None
    error: Exception | None = None


@dataclass
class FakeTumLive:
    """Answers the watch endpoint and HLS playlists like TUM Live; every other
    request fails as if the network were down. Thread-safe (background
    ingestion calls it too)."""

    requests: list[httpx.Request] = field(default_factory=list)
    _watch: dict[tuple[str, int], _Answer] = field(default_factory=dict)
    _slugs: dict[int, str] = field(default_factory=dict)
    _playlists: dict[str, str] = field(default_factory=dict)
    _lock: threading.Lock = field(default_factory=threading.Lock)

    def add_watch(
        self,
        slug: str,
        stream_id: int,
        payload: dict[str, Any] | None = None,
        *,
        status: int = 200,
        content: bytes | None = None,
        error: Exception | None = None,
    ) -> None:
        with self._lock:
            self._watch[(slug, stream_id)] = _Answer(status, payload, content, error)
            self._slugs[stream_id] = slug

    def add_playlists(self, playlists: dict[str, str]) -> None:
        with self._lock:
            self._playlists.update(playlists)

    def watch_requests(self) -> list[httpx.Request]:
        with self._lock:
            return [r for r in self.requests if r.url.path.endswith("/watch")]

    def handle(self, request: httpx.Request) -> httpx.Response:
        with self._lock:
            self.requests.append(request)
            match = re.fullmatch(
                r"/api/v2/streams/([^/]+)/([0-9]+)/watch", request.url.path
            )
            if request.url.host == TUM_LIVE_HOST and match:
                slug, stream_id = unquote(match[1]), int(match[2])
                answer = self._watch.get((slug, stream_id))
                if answer is None:
                    # TUM Live answers 400 for a known stream under another slug.
                    status = 400 if stream_id in self._slugs else 404
                    return httpx.Response(status, json={"error": "not found"})
            else:
                answer = None
                playlist = self._playlists.get(str(request.url.copy_with(query=None)))
                if playlist is not None:
                    return httpx.Response(200, text=playlist)
        if answer is None:
            raise httpx.ConnectError(
                "network access is disabled in tests", request=request
            )
        if answer.error is not None:
            raise answer.error
        if answer.content is not None:
            return httpx.Response(answer.status, content=answer.content)
        return httpx.Response(answer.status, json=answer.json)


# Database rows


def insert_lecture(
    conn: Connection[DictRow],
    tum_stream_id: int = 12345,
    *,
    slug: str = "testcourse",
    course_name: str = "Test Course",
    allowed: bool = True,
    title: str = "Test lecture",
    status: str = "completed",
    duration_sec: int | None = 3600,
    speech: tuple[int, int | None] = (0, 3600),
    processed_until_sec: int | None = None,
    language: Language = "en",
    silences: Sequence[dict[str, float]] = (),
) -> UUID:
    course = conn.execute(
        "INSERT INTO courses (slug, name, allowed_for_processing) "
        "VALUES (%s, %s, %s) RETURNING id",
        (slug, course_name, allowed),
    ).fetchone()
    assert course is not None
    if processed_until_sec is None:
        processed_until_sec = (speech[1] or 0) if status == "completed" else 0
    row = conn.execute(
        """
        INSERT INTO lectures (
            tum_stream_id, course_id, title, lecture_url, duration_sec,
            detected_language, speech_start_sec, speech_end_sec, silences_json,
            status, processed_until_sec)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        RETURNING id
        """,
        (
            tum_stream_id,
            course["id"],
            title,
            f"https://live.rbg.tum.de/w/{slug}/{tum_stream_id}",
            duration_sec,
            language,
            speech[0],
            speech[1],
            Jsonb(list(silences)),
            status,
            processed_until_sec,
        ),
    ).fetchone()
    assert row is not None
    return row["id"]


def insert_segments(
    conn: Connection[DictRow],
    lecture_id: UUID,
    segments: Iterable[tuple[float, float, str]],
) -> None:
    with conn.cursor() as cursor:
        cursor.executemany(
            "INSERT INTO transcript_segments (lecture_id, start_sec, end_sec, text) "
            "VALUES (%s, %s, %s, %s)",
            [(lecture_id, *segment) for segment in segments],
        )


def insert_question(
    conn: Connection[DictRow],
    lecture_id: UUID,
    *,
    answer: float = 600.0,
    covered: tuple[float, float] | None = None,
    topic: str = "Topic",
    text: str | None = None,
    options: Sequence[str] = ("Alpha", "Beta", "Gamma", "Delta"),
    correct: int = 0,
    source: str = "ai",
    active: bool = True,
    verified: bool = False,
    pinned: bool = False,
    importance: float = 5.0,
) -> UUID:
    start, end = covered or (max(0.0, answer - 300), answer + 30)
    row = conn.execute(
        """
        INSERT INTO questions (
            lecture_id, covered_start_sec, covered_end_sec, answer_timestamp_sec,
            topic_tag, question_text, options_json, correct_option_index,
            explanation, importance_score, source, is_verified_by_lecturer,
            is_pinned_mandatory, is_active)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        RETURNING id
        """,
        (
            lecture_id,
            start,
            end,
            answer,
            topic,
            text or f"What happens at {answer:.0f} s?",
            Jsonb(list(options)),
            correct,
            "Because the lecture says so.",
            importance,
            source,
            verified,
            pinned,
            active,
        ),
    ).fetchone()
    assert row is not None
    return row["id"]


def insert_break_slot(
    conn: Connection[DictRow],
    lecture_id: UUID,
    timestamp_sec: float,
    quality: float = 0.8,
    reason: str | None = None,
) -> int:
    row = conn.execute(
        "INSERT INTO break_slots (lecture_id, timestamp_sec, quality_score, reason) "
        "VALUES (%s, %s, %s, %s) RETURNING id",
        (lecture_id, timestamp_sec, quality, reason),
    ).fetchone()
    assert row is not None
    return row["id"]


def dedup_key(install: str, question_id: UUID | str) -> str:
    """The extension's key: hex(SHA-256(<install id> + ":" + question_id))."""
    return hashlib.sha256(f"{install}:{question_id}".encode()).hexdigest()


def lecture_row(tum_stream_id: int) -> dict[str, Any] | None:
    with pool.connection() as conn:
        return conn.execute(
            "SELECT * FROM lectures WHERE tum_stream_id = %s", (tum_stream_id,)
        ).fetchone()


TABLES = (
    "question_feedback",
    "anonymous_attempts",
    "question_rephrases",
    "questions",
    "break_slots",
    "slide_contexts",
    "transcript_segments",
    "lectures",
    "courses",
)


def stored_text(conn: Connection[DictRow]) -> str:
    """Every stored row of every table as JSON text, to search for data that
    must never be persisted (signed playlist URLs, tokens)."""
    parts = []
    for table in TABLES:
        rows = conn.execute(
            sql.SQL("SELECT row_to_json(t)::text AS row FROM {} t").format(
                sql.Identifier(table)
            )
        ).fetchall()
        parts.extend(row["row"] for row in rows)
    return "\n".join(parts)


def count(conn: Connection[DictRow], query: str, *params: Any) -> int:
    row = conn.execute(query, params).fetchone()  # type: ignore[call-overload]
    assert row is not None
    return next(iter(row.values()))


def wait_until_idle(timeout_sec: float = 60) -> None:
    assert ingestion.wait_until_idle(timeout_sec), "ingestion did not finish in time"


# Providers that record their calls


@dataclass(frozen=True, slots=True)
class TranscribeCall:
    chunk_start_sec: float
    language: Language | None
    status: str
    processed_until_sec: int
    detected_language: str
    questions_before: int
    """Questions of the lecture already stored when the chunk started."""


class RecordingTranscriber(MockTranscriber):
    """The mock transcriber, recording each call with the lecture's state."""

    def __init__(self, delay_sec: float = 0.0) -> None:
        self.delay_sec = delay_sec
        self.calls: list[TranscribeCall] = []
        self._lock = threading.Lock()

    def transcribe(
        self,
        audio_path: Path,
        *,
        chunk_start_sec: float,
        language: Language | None,
        tum_stream_id: int,
    ) -> TranscriptResult:
        with pool.connection() as conn:
            state = conn.execute(
                "SELECT l.status, l.processed_until_sec, l.detected_language, "
                "(SELECT count(*) FROM questions q WHERE q.lecture_id = l.id) AS n "
                "FROM lectures l WHERE l.tum_stream_id = %s",
                (tum_stream_id,),
            ).fetchone()
        assert state is not None
        with self._lock:
            self.calls.append(
                TranscribeCall(
                    chunk_start_sec,
                    language,
                    state["status"],
                    state["processed_until_sec"],
                    state["detected_language"],
                    state["n"],
                )
            )
        if self.delay_sec:
            time.sleep(self.delay_sec)
        return super().transcribe(
            audio_path,
            chunk_start_sec=chunk_start_sec,
            language=language,
            tum_stream_id=tum_stream_id,
        )

    @property
    def chunk_starts(self) -> list[float]:
        with self._lock:
            return sorted(call.chunk_start_sec for call in self.calls)


class FailingMediaSource(MockMediaSource):
    def extract_audio(
        self, playlist_url: str, start_sec: float, end_sec: float
    ) -> Path:
        raise MediaError("ffmpeg could not read the recording (test).")


class SpyAI(MockAIProvider):
    """The mock AI provider, recording its inputs; can be told to fail."""

    def __init__(self) -> None:
        self.plan_contexts: list[ChunkContext] = []
        self.rephrase_calls: list[tuple[QuestionToRephrase, LectureContext]] = []
        self.weak_spot_calls: list[tuple[LectureContext, int, Language]] = []
        self.explain_calls: list[
            tuple[LectureContext, list[ChatMessage], FrameImage | None, Language]
        ] = []
        self.fail_plan_at_sec: float | None = None
        self.fail = False

    def _maybe_fail(self) -> None:
        if self.fail:
            raise AIProviderError("Bedrock is unavailable right now (test).")

    def plan_chunk(self, context: ChunkContext) -> ChunkPlan:
        self.plan_contexts.append(context)
        if self.fail_plan_at_sec == context.chunk_start_sec:
            raise AIProviderError("Bedrock is unavailable right now (test).")
        return super().plan_chunk(context)

    def rephrase_question(
        self, question: QuestionToRephrase, context: LectureContext, language: Language
    ) -> RephrasedQuestion:
        self.rephrase_calls.append((question, context))
        self._maybe_fail()
        return super().rephrase_question(question, context, language)

    def weak_spot_questions(
        self, context: LectureContext, count: int, language: Language
    ) -> list[QuestionDraft]:
        self.weak_spot_calls.append((context, count, language))
        self._maybe_fail()
        return super().weak_spot_questions(context, count, language)

    def explain(
        self,
        context: LectureContext,
        messages: Sequence[ChatMessage],
        frame: FrameImage | None,
        language: Language,
    ) -> str:
        self.explain_calls.append((context, list(messages), frame, language))
        self._maybe_fail()
        return super().explain(context, messages, frame, language)
