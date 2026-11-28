"""Seed the demo lectures: `uv run python -m scripts.seed_demo`.

DEMO DATA. Each `*.json` file in `scripts/demo_data/` describes one TUM
Live lecture with everything the pipeline would store for it: course and
lecture metadata, transcript segments, slide notes, break slots, questions
with cached rephrasings, and anonymous attempts. Course and recording
metadata (title, duration, silences) are TUM Live's real values in every
shipped file. The only shipped file, `lecture_54307.json` ("W06U04 Error
handling" of Introduction to Programming, WS 2024/25, the one course whose
lecturer approved processing), is real pipeline output (faster-whisper
transcript, Bedrock slide notes, break slots, questions and a rephrasing)
with invented attempts, lecturer flags and one lecturer-written question. A
file says so in its `notice` and `origin` fields.

The loader is generic: any file in this format is seeded, so a lecture's file
can be replaced with real pipeline output (`python -m scripts.export_demo`
writes one from the database).

Behavior:

- Idempotent and stable: lecture, question and rephrasing IDs are UUIDv5s of
  the stream ID and the question's `key`, attempts are keyed by a
  deterministic `dedup_key`, rows are upserted (`ON CONFLICT`) and child
  rows are only rewritten when they differ, so a second run changes nothing.
- Reset: a seeded lecture ends up exactly as its file describes it; lecturer
  edits, extra questions and attempts on demo questions are undone.
- Safe: a lecture imported through the pipeline (its ID isn't the demo ID) is
  left alone unless `--force` is given, which replaces it.
- Approved courses only: seeding never enables a course. A lecture whose
  course isn't `allowed_for_processing` (the migrations approve
  Introduction to Programming, WS 2024/25) stops the run with an error.
- One transaction, no network access, well under 2 seconds.

Usage (from `backend/`)::

    uv run python -m scripts.seed_demo                # every demo lecture
    uv run python -m scripts.seed_demo --only 54307   # selected streams
    uv run python -m scripts.seed_demo --force        # also replace live imports
    uv run python -m scripts.seed_demo --remove --only 54307   # delete demo rows

File format (keys not listed here are rejected)::

    {
      "demo": true,
      "origin": "authored" | "pipeline",
      "notice": "what is real and what is demo content",
      "imported_at": "2026-11-24T16:30:00Z",     # created_at of the rows
      "course": {"tum_course_id", "slug", "name", "year", "term"},
      "lecture": {"tum_stream_id", "title", "duration_sec", "detected_language",
                  "silences": [{"start", "end"}], "speech_start_sec",
                  "speech_end_sec", "status", "processed_until_sec",
                  "error_message", "uploaded_slides_text"},
      "transcript_segments": [{"start_sec", "end_sec", "text"}],
      "slide_contexts": [{"timestamp_sec", "markdown"}],
      "break_slots": [{"timestamp_sec", "quality_score", "reason"}],
      "questions": [{"key", "topic_tag", "question_text", "options" (4),
                     "correct_option_index", "explanation", "covered_start_sec",
                     "covered_end_sec", "answer_timestamp_sec",
                     "importance_score", "source", "is_verified_by_lecturer",
                     "is_pinned_mandatory", "is_active",
                     "rephrases": [{"question_text", "options",
                                    "correct_option_index", "explanation"}],
                     "attempts": [{"choice": 0..3 | null, "skipped",
                                   "rewatched"}]}]
    }

All times are seconds into the recording, like everywhere in the backend.
"""

import argparse
import hashlib
import json
import os
import sys
import time
import uuid
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Annotated, Any, Literal, LiteralString, Self

import psycopg
from psycopg import sql
from psycopg.rows import DictRow, dict_row
from psycopg.types.json import Jsonb
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationError,
    model_validator,
)

from app.models import OPTION_COUNT, Language, LectureStatus, QuestionSource

DATA_DIR = Path(__file__).resolve().parent / "demo_data"
DEFAULT_TUM_LIVE_BASE_URL = "https://live.rbg.tum.de"

# Fixed namespace for the demo data's UUIDv5s; changing it changes every ID.
DEMO_NAMESPACE = uuid.UUID("5f0c8a52-3d6e-4b1f-9a57-2c9d0e7b4a61")
MAX_STREAM_ID = 2**53 - 1
_ADVISORY_LOCK_KEY = "tumlive-seed-demo"


class DemoDataError(ValueError):
    """A demo data file is missing, unreadable or invalid."""


class SeedError(RuntimeError):
    """The database can't be seeded (for example, it has no schema yet)."""


# File format

Seconds = Annotated[float, Field(ge=0)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
OptionIndex = Annotated[int, Field(ge=0, le=OPTION_COUNT - 1)]
Options = Annotated[
    list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]],
    Field(min_length=OPTION_COUNT, max_length=OPTION_COUNT),
]


def _distinct(options: Sequence[str]) -> None:
    if len({option.casefold() for option in options}) != len(options):
        raise ValueError("the four options must be distinct")


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class DemoCourse(_Model):
    tum_course_id: int | None = None
    slug: str = Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$")
    name: Text
    year: int | None = None
    term: str | None = Field(default=None, max_length=16)


class DemoSilence(_Model):
    start: Seconds
    end: Seconds

    @model_validator(mode="after")
    def _ordered(self) -> Self:
        if self.end < self.start:
            raise ValueError("a silence must not end before it starts")
        return self


class DemoLecture(_Model):
    tum_stream_id: int = Field(gt=0, le=MAX_STREAM_ID)
    title: Text
    duration_sec: int | None = Field(default=None, gt=0)
    detected_language: Language = "en"
    silences: list[DemoSilence] = Field(default_factory=list)
    speech_start_sec: int = Field(default=0, ge=0)
    speech_end_sec: int | None = Field(default=None, ge=0)
    status: LectureStatus = "completed"
    processed_until_sec: int = Field(default=0, ge=0)
    error_message: str | None = None
    uploaded_slides_text: str | None = None


class DemoSegment(_Model):
    start_sec: Seconds
    end_sec: Seconds
    text: Text

    @model_validator(mode="after")
    def _ordered(self) -> Self:
        if self.end_sec < self.start_sec:
            raise ValueError("a segment must not end before it starts")
        return self


class DemoSlide(_Model):
    timestamp_sec: Seconds
    markdown: Text


class DemoBreakSlot(_Model):
    timestamp_sec: Seconds
    quality_score: float = Field(ge=0, le=1)
    reason: str | None = None


class DemoRephrase(_Model):
    question_text: Text
    options: Options
    correct_option_index: OptionIndex
    explanation: str = ""

    @model_validator(mode="after")
    def _check(self) -> Self:
        _distinct(self.options)
        return self


class DemoAttempt(_Model):
    """One install's first attempt: the chosen option, or a skip."""

    choice: OptionIndex | None = None
    skipped: bool = False
    rewatched: bool = False
    """Whether the student used "Rewatch this part" before answering."""

    @model_validator(mode="after")
    def _answer_or_skip(self) -> Self:
        if (self.choice is None) != self.skipped:
            raise ValueError("an attempt has either a choice or skipped: true")
        return self


class DemoQuestion(_Model):
    key: str = Field(pattern=r"^[a-z0-9][a-z0-9-]{0,79}$")
    """Stable within the lecture: the question's ID is derived from it."""
    topic_tag: Text
    question_text: Text
    options: Options
    correct_option_index: OptionIndex
    explanation: str = ""
    covered_start_sec: Seconds
    covered_end_sec: Seconds
    answer_timestamp_sec: Seconds
    importance_score: float = Field(default=5.0, ge=1, le=10)
    source: QuestionSource = "ai"
    is_verified_by_lecturer: bool = False
    is_pinned_mandatory: bool = False
    is_active: bool = True
    rephrases: list[DemoRephrase] = Field(default_factory=list)
    attempts: list[DemoAttempt] = Field(default_factory=list)

    @model_validator(mode="after")
    def _check(self) -> Self:
        _distinct(self.options)
        if self.covered_end_sec < self.covered_start_sec:
            raise ValueError("covered_end_sec must not be before covered_start_sec")
        return self


class DemoLectureFile(_Model):
    demo: Literal[True] = True
    origin: Literal["authored", "pipeline"] = "authored"
    notice: Text
    imported_at: datetime
    course: DemoCourse
    lecture: DemoLecture
    transcript_segments: list[DemoSegment] = Field(default_factory=list)
    slide_contexts: list[DemoSlide] = Field(default_factory=list)
    break_slots: list[DemoBreakSlot] = Field(default_factory=list)
    questions: list[DemoQuestion] = Field(default_factory=list)

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        if self.imported_at.tzinfo is None:
            raise ValueError("imported_at needs a time zone, for example ...Z")
        keys = [question.key for question in self.questions]
        duplicates = sorted(key for key, count in Counter(keys).items() if count > 1)
        if duplicates:
            raise ValueError(f"duplicate question keys: {', '.join(duplicates)}")
        duration = self.lecture.duration_sec
        if duration is not None:
            times = [
                *(s.end_sec for s in self.transcript_segments),
                *(s.timestamp_sec for s in self.slide_contexts),
                *(s.timestamp_sec for s in self.break_slots),
                *(q.covered_end_sec for q in self.questions),
                *(q.answer_timestamp_sec for q in self.questions),
            ]
            if any(value > duration + 1 for value in times):
                raise ValueError("a time lies beyond the lecture's duration_sec")
        return self


# Stable identifiers


def demo_lecture_id(tum_stream_id: int) -> uuid.UUID:
    return uuid.uuid5(DEMO_NAMESPACE, f"lecture:{tum_stream_id}")


def demo_question_id(tum_stream_id: int, key: str) -> uuid.UUID:
    return uuid.uuid5(DEMO_NAMESPACE, f"question:{tum_stream_id}:{key}")


def demo_rephrase_id(tum_stream_id: int, key: str, index: int) -> uuid.UUID:
    return uuid.uuid5(DEMO_NAMESPACE, f"rephrase:{tum_stream_id}:{key}:{index}")


def demo_dedup_key(question_id: uuid.UUID, index: int) -> str:
    """Like the extension's `hex(SHA-256(<install id> + ":" + question_id))`
    for a made-up install number."""
    return hashlib.sha256(
        f"demo-install-{index:04d}:{question_id}".encode()
    ).hexdigest()


# Loading


def load_demo_files(
    data_dir: Path = DATA_DIR, only: Iterable[int] | None = None
) -> list[DemoLectureFile]:
    """Every demo lecture in `data_dir` (sorted by file name), optionally
    only the given stream IDs. Raises `DemoDataError`."""
    paths = sorted(data_dir.glob("*.json"))
    if not paths:
        raise DemoDataError(f"No demo data files (*.json) in {data_dir}.")
    lectures: dict[int, DemoLectureFile] = {}
    for path in paths:
        try:
            demo = DemoLectureFile.model_validate_json(path.read_bytes())
        except OSError as error:
            raise DemoDataError(
                f"{path.name}: cannot read the file ({error})"
            ) from error
        except ValidationError as error:
            raise DemoDataError(f"{path.name}: invalid demo data\n{error}") from error
        stream = demo.lecture.tum_stream_id
        if stream in lectures:
            raise DemoDataError(f"{path.name}: stream {stream} is described twice.")
        lectures[stream] = demo
    if only is None:
        return list(lectures.values())
    wanted = list(dict.fromkeys(only))
    unknown = [stream for stream in wanted if stream not in lectures]
    if unknown:
        raise DemoDataError(
            f"No demo data for stream(s) {', '.join(map(str, unknown))} "
            f"(available: {', '.join(map(str, sorted(lectures)))})."
        )
    return [lectures[stream] for stream in wanted]


# Seeding


@dataclass(frozen=True, slots=True)
class SeedResult:
    tum_stream_id: int
    lecture_id: uuid.UUID | None
    seeded: bool
    message: str


def seed(
    conn: psycopg.Connection[Any],
    lectures: Sequence[DemoLectureFile],
    *,
    force: bool = False,
    tum_live_base_url: str = DEFAULT_TUM_LIVE_BASE_URL,
) -> list[SeedResult]:
    """Seed `lectures` in one transaction (all or nothing).

    Raises `SeedError` when the schema is missing or a lecture's course is
    not approved (`courses.allowed_for_processing`).
    """
    base_url = tum_live_base_url.rstrip("/")
    with conn.transaction(), conn.cursor(row_factory=dict_row) as cur:
        missing = cur.execute(
            "SELECT to_regclass('anonymous_attempts') IS NULL AS missing"
        ).fetchone()
        if missing is None or missing["missing"]:
            raise SeedError(
                "The database has no schema yet. Run `uv run alembic upgrade head` "
                "first."
            )
        # Serializes concurrent seed runs.
        cur.execute(
            "SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))",
            (_ADVISORY_LOCK_KEY,),
        )
        return [
            _seed_lecture(cur, demo, force=force, base_url=base_url)
            for demo in lectures
        ]


def remove(
    conn: psycopg.Connection[Any], lectures: Sequence[DemoLectureFile]
) -> list[SeedResult]:
    """Delete the seeded rows of `lectures` (with everything that belongs to
    them), for example before importing the same recording live. Lectures
    imported through the pipeline are left alone."""
    results = []
    with conn.transaction(), conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))",
            (_ADVISORY_LOCK_KEY,),
        )
        for demo in lectures:
            stream = demo.lecture.tum_stream_id
            lecture_id = demo_lecture_id(stream)
            deleted = cur.execute(
                "DELETE FROM lectures WHERE id = %s RETURNING id", (lecture_id,)
            ).fetchone()
            message = (
                f"Removed demo lecture {stream}."
                if deleted is not None
                else f"Demo lecture {stream} is not in the database; nothing removed."
            )
            results.append(
                SeedResult(stream, lecture_id, seeded=False, message=message)
            )
    return results


def _seed_lecture(
    cur: psycopg.Cursor[DictRow],
    demo: DemoLectureFile,
    *,
    force: bool,
    base_url: str,
) -> SeedResult:
    lecture = demo.lecture
    stream = lecture.tum_stream_id
    lecture_id = demo_lecture_id(stream)
    existing = cur.execute(
        "SELECT id FROM lectures WHERE tum_stream_id = %s FOR UPDATE", (stream,)
    ).fetchone()
    if existing is not None and existing["id"] != lecture_id:
        if not force:
            return SeedResult(
                stream,
                existing["id"],
                seeded=False,
                message=(
                    f"Skipped lecture {stream}: it was imported through the pipeline. "
                    "Run with --force to replace it with the demo data."
                ),
            )
        cur.execute("DELETE FROM lectures WHERE id = %s", (existing["id"],))

    course_id = _upsert_course(cur, demo.course)
    approved = cur.execute(
        "SELECT allowed_for_processing FROM courses WHERE id = %s", (course_id,)
    ).fetchone()
    if approved is None or not approved["allowed_for_processing"]:
        raise SeedError(
            f"Course {demo.course.name} is not approved for processing, so its "
            f"demo lecture {stream} can't be seeded. Only courses whose lecturer "
            "agreed may be seeded; enable it in the dashboard first."
        )
    _upsert_lecture(cur, demo, lecture_id, course_id, base_url)
    _sync_children(
        cur,
        "transcript_segments",
        ("start_sec", "end_sec", "text"),
        lecture_id,
        [(s.start_sec, s.end_sec, s.text) for s in demo.transcript_segments],
    )
    _sync_children(
        cur,
        "slide_contexts",
        ("timestamp_sec", "extracted_markdown"),
        lecture_id,
        [(s.timestamp_sec, s.markdown) for s in demo.slide_contexts],
    )
    _sync_children(
        cur,
        "break_slots",
        ("timestamp_sec", "quality_score", "reason"),
        lecture_id,
        [(s.timestamp_sec, s.quality_score, s.reason) for s in demo.break_slots],
    )
    rephrases, attempts = _sync_questions(cur, demo, lecture_id)
    return SeedResult(
        stream,
        lecture_id,
        seeded=True,
        message=(
            f"Seeded demo lecture {stream} ({demo.course.name}: {lecture.title}): "
            f"{len(demo.transcript_segments)} transcript segments, "
            f"{len(demo.slide_contexts)} slide notes, {len(demo.break_slots)} break "
            f"slots, {len(demo.questions)} questions, {rephrases} rephrasings, "
            f"{attempts} attempts."
        ),
    )


def _upsert_course(cur: psycopg.Cursor[DictRow], course: DemoCourse) -> int:
    """The course's ID, created or refreshed like the ingestion does it."""
    if course.tum_course_id is None:
        known = cur.execute(
            "SELECT id FROM courses WHERE slug = %s "
            "ORDER BY tum_course_id IS NULL, id LIMIT 1",
            (course.slug,),
        ).fetchone()
        if known is not None:
            cur.execute(
                "UPDATE courses SET name = %s, year = %s, term = %s WHERE id = %s",
                (course.name, course.year, course.term, known["id"]),
            )
            return known["id"]
        created = cur.execute(
            "INSERT INTO courses (slug, name, year, term) VALUES (%s, %s, %s, %s) "
            "RETURNING id",
            (course.slug, course.name, course.year, course.term),
        ).fetchone()
        assert created is not None
        return created["id"]

    # Adopt a course created earlier without TUM Live's ID (same slug).
    cur.execute(
        """
        UPDATE courses SET tum_course_id = %(tum_course_id)s
        WHERE id = (
            SELECT id FROM courses
            WHERE slug = %(slug)s AND tum_course_id IS NULL
              AND NOT EXISTS (
                  SELECT 1 FROM courses WHERE tum_course_id = %(tum_course_id)s)
            ORDER BY id LIMIT 1 FOR UPDATE)
        """,
        {"slug": course.slug, "tum_course_id": course.tum_course_id},
    )
    row = cur.execute(
        """
        INSERT INTO courses (tum_course_id, slug, name, year, term)
        VALUES (%s, %s, %s, %s, %s)
        ON CONFLICT (tum_course_id) DO UPDATE SET
            slug = EXCLUDED.slug, name = EXCLUDED.name,
            year = EXCLUDED.year, term = EXCLUDED.term
        RETURNING id
        """,
        (course.tum_course_id, course.slug, course.name, course.year, course.term),
    ).fetchone()
    assert row is not None
    return row["id"]


def _upsert_lecture(
    cur: psycopg.Cursor[DictRow],
    demo: DemoLectureFile,
    lecture_id: uuid.UUID,
    course_id: int,
    base_url: str,
) -> None:
    lecture = demo.lecture
    cur.execute(
        """
        INSERT INTO lectures (
            id, tum_stream_id, course_id, title, lecture_url, duration_sec,
            detected_language, speech_start_sec, speech_end_sec, silences_json,
            status, processed_until_sec, error_message, uploaded_slides_text,
            created_at, updated_at)
        VALUES (%(id)s, %(tum_stream_id)s, %(course_id)s, %(title)s,
                %(lecture_url)s, %(duration_sec)s, %(detected_language)s,
                %(speech_start_sec)s, %(speech_end_sec)s, %(silences)s,
                %(status)s, %(processed_until_sec)s, %(error_message)s,
                %(uploaded_slides_text)s, %(created_at)s, %(created_at)s)
        ON CONFLICT (id) DO UPDATE SET
            tum_stream_id = EXCLUDED.tum_stream_id,
            course_id = EXCLUDED.course_id,
            title = EXCLUDED.title,
            lecture_url = EXCLUDED.lecture_url,
            duration_sec = EXCLUDED.duration_sec,
            detected_language = EXCLUDED.detected_language,
            speech_start_sec = EXCLUDED.speech_start_sec,
            speech_end_sec = EXCLUDED.speech_end_sec,
            silences_json = EXCLUDED.silences_json,
            status = EXCLUDED.status,
            processed_until_sec = EXCLUDED.processed_until_sec,
            error_message = EXCLUDED.error_message,
            uploaded_slides_text = EXCLUDED.uploaded_slides_text,
            created_at = EXCLUDED.created_at
        """,
        {
            "id": lecture_id,
            "tum_stream_id": lecture.tum_stream_id,
            "course_id": course_id,
            "title": lecture.title,
            "lecture_url": f"{base_url}/w/{demo.course.slug}/{lecture.tum_stream_id}",
            "duration_sec": lecture.duration_sec,
            "detected_language": lecture.detected_language,
            "speech_start_sec": lecture.speech_start_sec,
            "speech_end_sec": lecture.speech_end_sec,
            "silences": Jsonb(
                [{"start": s.start, "end": s.end} for s in lecture.silences]
            ),
            "status": lecture.status,
            "processed_until_sec": lecture.processed_until_sec,
            "error_message": lecture.error_message,
            "uploaded_slides_text": lecture.uploaded_slides_text,
            "created_at": demo.imported_at,
        },
    )


_CHILD_TABLES: dict[str, LiteralString] = {
    "transcript_segments": "transcript_segments",
    "slide_contexts": "slide_contexts",
    "break_slots": "break_slots",
}


def _sync_children(
    cur: psycopg.Cursor[DictRow],
    table: str,
    columns: tuple[str, ...],
    lecture_id: uuid.UUID,
    rows: list[tuple[Any, ...]],
) -> None:
    """Make the lecture's rows in `table` equal `rows`. Unchanged rows are
    left alone, so their IDs (break slot IDs reach the extension) stay stable."""
    table_sql = sql.Identifier(_CHILD_TABLES[table])
    column_sql = sql.SQL(", ").join(map(sql.Identifier, columns))
    current = cur.execute(
        sql.SQL("SELECT {} FROM {} WHERE lecture_id = %s").format(
            column_sql, table_sql
        ),
        (lecture_id,),
    ).fetchall()
    if Counter(tuple(row[c] for c in columns) for row in current) == Counter(rows):
        return
    cur.execute(
        sql.SQL("DELETE FROM {} WHERE lecture_id = %s").format(table_sql),
        (lecture_id,),
    )
    cur.executemany(
        sql.SQL("INSERT INTO {} (lecture_id, {}) VALUES (%s, {})").format(
            table_sql,
            column_sql,
            sql.SQL(", ").join(sql.Placeholder() * len(columns)),
        ),
        [(lecture_id, *row) for row in rows],
    )


def _sync_questions(
    cur: psycopg.Cursor[DictRow], demo: DemoLectureFile, lecture_id: uuid.UUID
) -> tuple[int, int]:
    """Upsert questions, rephrasings and attempts; remove the lecture's other
    questions and the demo questions' other rephrasings and attempts. Returns
    the numbers of rephrasings and attempts."""
    stream = demo.lecture.tum_stream_id
    base = demo.imported_at
    question_rows: list[dict[str, Any]] = []
    rephrase_rows: list[dict[str, Any]] = []
    attempt_rows: list[dict[str, Any]] = []
    for number, question in enumerate(demo.questions):
        question_id = demo_question_id(stream, question.key)
        question_rows.append(
            {
                "id": question_id,
                "lecture_id": lecture_id,
                "covered_start_sec": question.covered_start_sec,
                "covered_end_sec": question.covered_end_sec,
                "answer_timestamp_sec": question.answer_timestamp_sec,
                "topic_tag": question.topic_tag,
                "question_text": question.question_text,
                "options": Jsonb(question.options),
                "correct_option_index": question.correct_option_index,
                "explanation": question.explanation,
                "importance_score": question.importance_score,
                "source": question.source,
                "is_verified_by_lecturer": question.is_verified_by_lecturer,
                "is_pinned_mandatory": question.is_pinned_mandatory,
                "is_active": question.is_active,
                # Questions of one chunk are stored together, in this order.
                "created_at": base + timedelta(milliseconds=number),
            }
        )
        for index, rephrase in enumerate(question.rephrases):
            rephrase_rows.append(
                {
                    "id": demo_rephrase_id(stream, question.key, index),
                    "question_id": question_id,
                    "question_text": rephrase.question_text,
                    "options": Jsonb(rephrase.options),
                    "correct_option_index": rephrase.correct_option_index,
                    "explanation": rephrase.explanation,
                    # Generated after the first wrong answers; the last is newest.
                    "created_at": base + timedelta(days=1, minutes=10 * index),
                }
            )
        for index, attempt in enumerate(question.attempts):
            attempt_rows.append(
                {
                    "question_id": question_id,
                    "dedup_key": demo_dedup_key(question_id, index),
                    "selected_option_index": attempt.choice,
                    "is_correct": attempt.choice == question.correct_option_index,
                    "rewatched": attempt.rewatched,
                    "skipped": attempt.skipped,
                    "created_at": base + timedelta(hours=1, minutes=37 * index),
                }
            )

    question_ids = [row["id"] for row in question_rows]
    cur.execute(
        "DELETE FROM questions WHERE lecture_id = %s AND NOT (id = ANY(%s))",
        (lecture_id, question_ids),
    )
    cur.executemany(
        """
        INSERT INTO questions (
            id, lecture_id, covered_start_sec, covered_end_sec,
            answer_timestamp_sec, topic_tag, question_text, options_json,
            correct_option_index, explanation, importance_score, source,
            is_verified_by_lecturer, is_pinned_mandatory, is_active, created_at,
            updated_at)
        VALUES (%(id)s, %(lecture_id)s, %(covered_start_sec)s, %(covered_end_sec)s,
                %(answer_timestamp_sec)s, %(topic_tag)s, %(question_text)s,
                %(options)s, %(correct_option_index)s, %(explanation)s,
                %(importance_score)s, %(source)s, %(is_verified_by_lecturer)s,
                %(is_pinned_mandatory)s, %(is_active)s, %(created_at)s,
                %(created_at)s)
        ON CONFLICT (id) DO UPDATE SET
            lecture_id = EXCLUDED.lecture_id,
            covered_start_sec = EXCLUDED.covered_start_sec,
            covered_end_sec = EXCLUDED.covered_end_sec,
            answer_timestamp_sec = EXCLUDED.answer_timestamp_sec,
            topic_tag = EXCLUDED.topic_tag,
            question_text = EXCLUDED.question_text,
            options_json = EXCLUDED.options_json,
            correct_option_index = EXCLUDED.correct_option_index,
            explanation = EXCLUDED.explanation,
            importance_score = EXCLUDED.importance_score,
            source = EXCLUDED.source,
            is_verified_by_lecturer = EXCLUDED.is_verified_by_lecturer,
            is_pinned_mandatory = EXCLUDED.is_pinned_mandatory,
            is_active = EXCLUDED.is_active,
            created_at = EXCLUDED.created_at
        """,
        question_rows,
    )

    cur.execute(
        "DELETE FROM question_rephrases "
        "WHERE question_id = ANY(%s) AND NOT (id = ANY(%s))",
        (question_ids, [row["id"] for row in rephrase_rows]),
    )
    cur.executemany(
        """
        INSERT INTO question_rephrases (
            id, question_id, question_text, options_json, correct_option_index,
            explanation, created_at)
        VALUES (%(id)s, %(question_id)s, %(question_text)s, %(options)s,
                %(correct_option_index)s, %(explanation)s, %(created_at)s)
        ON CONFLICT (id) DO UPDATE SET
            question_id = EXCLUDED.question_id,
            question_text = EXCLUDED.question_text,
            options_json = EXCLUDED.options_json,
            correct_option_index = EXCLUDED.correct_option_index,
            explanation = EXCLUDED.explanation,
            created_at = EXCLUDED.created_at
        """,
        rephrase_rows,
    )

    cur.execute(
        "DELETE FROM anonymous_attempts "
        "WHERE question_id = ANY(%s) AND NOT (dedup_key = ANY(%s))",
        (question_ids, [row["dedup_key"] for row in attempt_rows]),
    )
    cur.executemany(
        """
        INSERT INTO anonymous_attempts (
            question_id, dedup_key, selected_option_index, is_correct,
            rewatched_before_answer, skipped, created_at)
        VALUES (%(question_id)s, %(dedup_key)s, %(selected_option_index)s,
                %(is_correct)s, %(rewatched)s, %(skipped)s, %(created_at)s)
        ON CONFLICT (question_id, dedup_key) DO UPDATE SET
            selected_option_index = EXCLUDED.selected_option_index,
            is_correct = EXCLUDED.is_correct,
            rewatched_before_answer = EXCLUDED.rewatched_before_answer,
            skipped = EXCLUDED.skipped,
            created_at = EXCLUDED.created_at
        """,
        attempt_rows,
    )
    return len(rephrase_rows), len(attempt_rows)


# Writing files in the demo format


def dump_demo_json(document: Any) -> str:
    """JSON in the layout of the shipped files: one line per flat object
    (segment, slide, attempt, ...), so diffs stay readable."""
    return _dump(document, 0) + "\n"


def _is_scalar(value: Any) -> bool:
    return not isinstance(value, dict | list)


def _dump(value: Any, level: int) -> str:
    inner, outer = "  " * (level + 1), "  " * level
    if isinstance(value, dict) and value:
        flat = all(
            _is_scalar(item) or (isinstance(item, list) and all(map(_is_scalar, item)))
            for item in value.values()
        )
        if flat and level > 0:
            return json.dumps(value, ensure_ascii=False)
        items = [
            f"{inner}{json.dumps(key, ensure_ascii=False)}: {_dump(item, level + 1)}"
            for key, item in value.items()
        ]
        return "{\n" + ",\n".join(items) + f"\n{outer}}}"
    if isinstance(value, list) and value and not all(map(_is_scalar, value)):
        items = [f"{inner}{_dump(item, level + 1)}" for item in value]
        return "[\n" + ",\n".join(items) + f"\n{outer}]"
    return json.dumps(value, ensure_ascii=False)


# Command line


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m scripts.seed_demo",
        description=(
            "Seed the demo lectures from scripts/demo_data/*.json into the database "
            "(DATABASE_URL). Idempotent; resets the demo lectures to their files."
        ),
    )
    parser.add_argument(
        "--only",
        type=int,
        nargs="+",
        metavar="STREAM_ID",
        help="seed only these TUM Live stream IDs",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="replace lectures that were imported through the pipeline",
    )
    parser.add_argument(
        "--remove",
        action="store_true",
        help=(
            "delete the demo lectures instead of seeding them (for example before "
            "importing the same recording live); live imports are left alone"
        ),
    )
    parser.add_argument(
        "--data-dir",
        type=Path,
        default=DATA_DIR,
        help=f"directory with the demo files (default: {DATA_DIR})",
    )
    args = parser.parse_args(argv)
    if args.remove and args.force:
        parser.error("--remove and --force can't be combined")
    started = time.perf_counter()

    try:
        lectures = load_demo_files(args.data_dir, args.only)
    except DemoDataError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1

    # Seeding never calls AWS: skip the settings' AWS credential lookup (which
    # can take seconds outside AWS) and its warning in this process.
    os.environ["MOCK_AWS"] = "true"
    from app.config import settings

    try:
        with psycopg.connect(
            settings.database_url, autocommit=True, connect_timeout=10
        ) as conn:
            if args.remove:
                results = remove(conn, lectures)
            else:
                results = seed(
                    conn,
                    lectures,
                    force=args.force,
                    tum_live_base_url=settings.tum_live_base_url,
                )
    except SeedError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    except psycopg.Error as error:
        print(f"error: database error: {error}", file=sys.stderr)
        return 1

    for result in results:
        print(result.message)
    elapsed = time.perf_counter() - started
    if not args.remove:
        seeded = sum(result.seeded for result in results)
        print(
            f"Demo data: {seeded} of {len(results)} lecture(s) seeded in {elapsed:.2f} s."
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
