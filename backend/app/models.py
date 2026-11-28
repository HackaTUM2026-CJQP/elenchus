"""SQLAlchemy models: the single source of truth for the Postgres schema.

Alembic autogenerates migrations from `Base.metadata` (see
`migrations/env.py`). At runtime the API and the ingestion pipeline don't use
the ORM: they run hand-written SQL through psycopg (`app/db.py`). Everything
the data relies on is therefore enforced by Postgres itself:

- Defaults are server defaults: `gen_random_uuid()` for UUID keys, `now()`
  for timestamps, and literal values for statuses, flags and counters, so an
  `INSERT` may leave those columns out.
- `updated_at` is maintained by the trigger function `set_updated_at()`,
  which runs before every `UPDATE` that changes a row of `lectures`,
  `questions` or `question_feedback`. SQL updates don't need to set it.
- Enum-like columns are `VARCHAR` with a `CHECK` constraint instead of a
  Postgres `ENUM` type (a new value is a one-line migration); numeric ranges
  and the four answer options are checked as well.
- Child rows go away with their parent through `ON DELETE CASCADE`.

Constraint and index names follow `NAMING_CONVENTION`, so later migrations can
refer to them by predictable names.
"""

import uuid
from datetime import datetime
from typing import Literal, get_args

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import (
    DeclarativeBase,
    Mapped,
    mapped_column,
    registry,
    relationship,
)

LectureStatus = Literal[
    "pending", "processing_first_chunk", "first_chunk_ready", "completed", "failed"
]
Language = Literal["de", "en"]
QuestionSource = Literal["ai", "lecturer"]
FeedbackVote = Literal["up", "down"]
FeedbackReason = Literal[
    "unclear_wording",
    "wrong_or_ambiguous",
    "off_topic",
    "too_easy",
    "other",
]

LECTURE_STATUSES: tuple[LectureStatus, ...] = get_args(LectureStatus)
LANGUAGES: tuple[Language, ...] = get_args(Language)
QUESTION_SOURCES: tuple[QuestionSource, ...] = get_args(QuestionSource)
FEEDBACK_VOTES: tuple[FeedbackVote, ...] = get_args(FeedbackVote)
FEEDBACK_REASONS: tuple[FeedbackReason, ...] = get_args(FeedbackReason)

OPTION_COUNT = 4
"""Every question and rephrase has exactly four answer options."""

NAMING_CONVENTION = {
    "ix": "ix_%(table_name)s_%(column_0_N_name)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    registry = registry(
        metadata=sa.MetaData(naming_convention=NAMING_CONVENTION),
        # Timestamps are timestamptz, floats double precision.
        type_annotation_map={datetime: sa.DateTime(timezone=True), float: sa.Double()},
    )


def _one_of(column_name: str, values: tuple[str, ...]) -> sa.CheckConstraint:
    return sa.CheckConstraint(
        sa.column(column_name).in_(values), name=f"{column_name}_valid"
    )


def _option_index(column_name: str) -> sa.CheckConstraint:
    """`column_name` points at one of the four options (NULL passes)."""
    return sa.CheckConstraint(
        sa.column(column_name).between(0, OPTION_COUNT - 1),
        name=f"{column_name}_range",
    )


def _four_options() -> sa.CheckConstraint:
    """`options_json` is a JSON array of exactly four items.

    The CASE makes sure `jsonb_array_length` only sees arrays (it raises on
    scalars and objects).
    """
    return sa.CheckConstraint(
        "CASE WHEN jsonb_typeof(options_json) = 'array' "
        "THEN jsonb_array_length(options_json) = 4 ELSE false END",
        name="options_json_four_items",
    )


class Course(Base):
    __tablename__ = "courses"

    id: Mapped[int] = mapped_column(sa.BigInteger, sa.Identity(), primary_key=True)
    tum_course_id: Mapped[int | None] = mapped_column(sa.BigInteger, unique=True)
    slug: Mapped[str] = mapped_column(sa.String(255), index=True)
    name: Mapped[str] = mapped_column(sa.String)
    year: Mapped[int | None]
    term: Mapped[str | None] = mapped_column(sa.String(16))
    # True only once the course's lecturer has agreed that we transcribe and
    # process its recordings. Nothing of a course without it is downloaded,
    # transcribed, sent to the AI or shown to students.
    allowed_for_processing: Mapped[bool] = mapped_column(server_default=sa.false())
    created_at: Mapped[datetime] = mapped_column(server_default=sa.func.now())

    lectures: Mapped[list[Lecture]] = relationship(
        back_populates="course", cascade="all, delete-orphan", passive_deletes=True
    )


class Lecture(Base):
    __tablename__ = "lectures"
    __table_args__ = (
        _one_of("detected_language", LANGUAGES),
        _one_of("status", LECTURE_STATUSES),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        primary_key=True, server_default=sa.func.gen_random_uuid()
    )
    # The unique constraint's index also serves lookups by stream ID.
    tum_stream_id: Mapped[int] = mapped_column(sa.BigInteger, unique=True)
    course_id: Mapped[int] = mapped_column(
        sa.ForeignKey("courses.id", ondelete="CASCADE"), index=True
    )
    title: Mapped[str] = mapped_column(sa.String)
    lecture_url: Mapped[str] = mapped_column(sa.String)
    duration_sec: Mapped[int | None]
    detected_language: Mapped[str] = mapped_column(sa.String(2), server_default="en")
    speech_start_sec: Mapped[int] = mapped_column(server_default=sa.text("0"))
    speech_end_sec: Mapped[int | None]
    # TUM Live's silences, [{"start": float, "end": float}] in recording seconds.
    silences_json: Mapped[list[dict[str, float]]] = mapped_column(
        JSONB, server_default=sa.text("'[]'::jsonb")
    )
    status: Mapped[str] = mapped_column(sa.String(32), server_default="pending")
    processed_until_sec: Mapped[int] = mapped_column(server_default=sa.text("0"))
    error_message: Mapped[str | None] = mapped_column(sa.Text)
    uploaded_slides_text: Mapped[str | None] = mapped_column(sa.Text)
    created_at: Mapped[datetime] = mapped_column(server_default=sa.func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=sa.func.now())

    course: Mapped[Course] = relationship(back_populates="lectures")
    transcript_segments: Mapped[list[TranscriptSegment]] = relationship(
        back_populates="lecture",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="TranscriptSegment.start_sec",
    )
    slide_contexts: Mapped[list[SlideContext]] = relationship(
        back_populates="lecture",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="SlideContext.timestamp_sec",
    )
    break_slots: Mapped[list[BreakSlot]] = relationship(
        back_populates="lecture",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="BreakSlot.timestamp_sec",
    )
    questions: Mapped[list[Question]] = relationship(
        back_populates="lecture",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="Question.answer_timestamp_sec",
    )


class TranscriptSegment(Base):
    __tablename__ = "transcript_segments"
    __table_args__ = (
        sa.Index(
            "ix_transcript_segments_lecture_id_start_sec", "lecture_id", "start_sec"
        ),
    )

    id: Mapped[int] = mapped_column(sa.BigInteger, sa.Identity(), primary_key=True)
    lecture_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("lectures.id", ondelete="CASCADE")
    )
    start_sec: Mapped[float]
    end_sec: Mapped[float]
    text: Mapped[str] = mapped_column(sa.Text)

    lecture: Mapped[Lecture] = relationship(back_populates="transcript_segments")


class SlideContext(Base):
    __tablename__ = "slide_contexts"
    __table_args__ = (
        sa.Index(
            "ix_slide_contexts_lecture_id_timestamp_sec", "lecture_id", "timestamp_sec"
        ),
    )

    id: Mapped[int] = mapped_column(sa.BigInteger, sa.Identity(), primary_key=True)
    lecture_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("lectures.id", ondelete="CASCADE")
    )
    timestamp_sec: Mapped[float]
    extracted_markdown: Mapped[str] = mapped_column(sa.Text)

    lecture: Mapped[Lecture] = relationship(back_populates="slide_contexts")


class BreakSlot(Base):
    __tablename__ = "break_slots"
    __table_args__ = (
        sa.Index(
            "ix_break_slots_lecture_id_timestamp_sec", "lecture_id", "timestamp_sec"
        ),
    )

    id: Mapped[int] = mapped_column(sa.BigInteger, sa.Identity(), primary_key=True)
    lecture_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("lectures.id", ondelete="CASCADE")
    )
    timestamp_sec: Mapped[float]
    quality_score: Mapped[float]
    reason: Mapped[str | None] = mapped_column(sa.String)

    lecture: Mapped[Lecture] = relationship(back_populates="break_slots")


class Question(Base):
    __tablename__ = "questions"
    __table_args__ = (
        _four_options(),
        _option_index("correct_option_index"),
        sa.CheckConstraint(
            sa.column("importance_score").between(1, 10), name="importance_score_range"
        ),
        _one_of("source", QUESTION_SOURCES),
        # Quiz data: a lecture's questions in playback order.
        sa.Index(
            "ix_questions_lecture_id_answer_timestamp_sec",
            "lecture_id",
            "answer_timestamp_sec",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        primary_key=True, server_default=sa.func.gen_random_uuid()
    )
    lecture_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("lectures.id", ondelete="CASCADE")
    )
    # The part of the lecture the question is about, in recording seconds.
    covered_start_sec: Mapped[float]
    covered_end_sec: Mapped[float]
    # Where the lecture explains the answer: "Rewatch this part" jumps here, and
    # a lecture's questions are listed in this order.
    answer_timestamp_sec: Mapped[float]
    topic_tag: Mapped[str] = mapped_column(sa.String)
    question_text: Mapped[str] = mapped_column(sa.Text)
    options_json: Mapped[list[str]] = mapped_column(JSONB)
    correct_option_index: Mapped[int]
    explanation: Mapped[str] = mapped_column(sa.Text)
    importance_score: Mapped[float] = mapped_column(server_default=sa.text("5"))
    source: Mapped[str] = mapped_column(sa.String(16), server_default="ai")
    is_verified_by_lecturer: Mapped[bool] = mapped_column(server_default=sa.false())
    is_pinned_mandatory: Mapped[bool] = mapped_column(server_default=sa.false())
    is_active: Mapped[bool] = mapped_column(server_default=sa.true())
    created_at: Mapped[datetime] = mapped_column(server_default=sa.func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=sa.func.now())

    lecture: Mapped[Lecture] = relationship(back_populates="questions")
    rephrases: Mapped[list[QuestionRephrase]] = relationship(
        back_populates="question",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="QuestionRephrase.created_at",
    )
    attempts: Mapped[list[AnonymousAttempt]] = relationship(
        back_populates="question",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="AnonymousAttempt.id",
    )
    feedback: Mapped[list[QuestionFeedback]] = relationship(
        back_populates="question",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="QuestionFeedback.id",
    )


class QuestionRephrase(Base):
    __tablename__ = "question_rephrases"
    __table_args__ = (
        _four_options(),
        _option_index("correct_option_index"),
        # The newest rephrase of a question is served from the cache.
        sa.Index(
            "ix_question_rephrases_question_id_created_at", "question_id", "created_at"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        primary_key=True, server_default=sa.func.gen_random_uuid()
    )
    question_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("questions.id", ondelete="CASCADE")
    )
    question_text: Mapped[str] = mapped_column(sa.Text)
    options_json: Mapped[list[str]] = mapped_column(JSONB)
    correct_option_index: Mapped[int]
    explanation: Mapped[str] = mapped_column(sa.Text)
    created_at: Mapped[datetime] = mapped_column(server_default=sa.func.now())

    question: Mapped[Question] = relationship(back_populates="rephrases")


class AnonymousAttempt(Base):
    """A student's first answer to a question, without anything that identifies
    them. `dedup_key` is a per-install, per-question hash, so one install
    counts once per question and its attempts can't be linked across questions.
    """

    __tablename__ = "anonymous_attempts"
    __table_args__ = (
        # Also the index for looking up a question's attempts.
        sa.UniqueConstraint("question_id", "dedup_key"),
        _option_index("selected_option_index"),
    )

    id: Mapped[int] = mapped_column(sa.BigInteger, sa.Identity(), primary_key=True)
    question_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("questions.id", ondelete="CASCADE")
    )
    dedup_key: Mapped[str] = mapped_column(sa.String(64))
    selected_option_index: Mapped[int | None]  # NULL when skipped
    is_correct: Mapped[bool]
    rewatched_before_answer: Mapped[bool] = mapped_column(server_default=sa.false())
    skipped: Mapped[bool] = mapped_column(server_default=sa.false())
    created_at: Mapped[datetime] = mapped_column(server_default=sa.func.now())

    question: Mapped[Question] = relationship(back_populates="attempts")


class QuestionFeedback(Base):
    """Anonymous thumbs-up / thumbs-down rating per install and question."""

    __tablename__ = "question_feedback"
    __table_args__ = (
        sa.UniqueConstraint("question_id", "dedup_key"),
        _one_of("vote", FEEDBACK_VOTES),
        sa.CheckConstraint(
            sa.column("reason").is_(None) | sa.column("reason").in_(FEEDBACK_REASONS),
            name="reason_valid",
        ),
    )

    id: Mapped[int] = mapped_column(sa.BigInteger, sa.Identity(), primary_key=True)
    question_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("questions.id", ondelete="CASCADE")
    )
    dedup_key: Mapped[str] = mapped_column(sa.String(64))
    vote: Mapped[str] = mapped_column(sa.String(8))
    reason: Mapped[str | None] = mapped_column(sa.String(32))
    comment: Mapped[str | None] = mapped_column(sa.Text)
    created_at: Mapped[datetime] = mapped_column(server_default=sa.func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=sa.func.now())

    question: Mapped[Question] = relationship(back_populates="feedback")


# updated_at maintenance. The initial migration creates the same function and
# triggers; these DDL events give `Base.metadata.create_all()` the same schema.
SET_UPDATED_AT_FUNCTION = """\
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$"""

UPDATED_AT_TRIGGER = (
    "CREATE TRIGGER trg_%(table)s_updated_at BEFORE UPDATE ON %(fullname)s "
    "FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) "
    "EXECUTE FUNCTION set_updated_at()"
)

TABLES_WITH_UPDATED_AT = (
    Lecture.__table__,
    Question.__table__,
    QuestionFeedback.__table__,
)

sa.event.listen(
    Base.metadata,
    "before_create",
    sa.DDL(SET_UPDATED_AT_FUNCTION).execute_if(dialect="postgresql"),
)
sa.event.listen(
    Base.metadata,
    "after_drop",
    sa.DDL("DROP FUNCTION IF EXISTS set_updated_at()").execute_if(dialect="postgresql"),
)
for _table in TABLES_WITH_UPDATED_AT:
    sa.event.listen(
        _table,
        "after_create",
        sa.DDL(UPDATED_AT_TRIGGER).execute_if(dialect="postgresql"),
    )
