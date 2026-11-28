"""initial tumlive quiz schema

Creates the eight tables of app/models.py (courses, lectures,
transcript_segments, slide_contexts, break_slots, questions,
question_rephrases, anonymous_attempts) and the set_updated_at() trigger
function with its triggers on lectures and questions, which keep updated_at
current on every UPDATE that changes a row.

Revision ID: f3484ec87453
Revises:
Create Date: 2026-11-28 08:17:32.287319

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "f3484ec87453"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Autogenerate doesn't see functions or triggers; they are written by hand.
SET_UPDATED_AT_FUNCTION = """\
CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$"""


def upgrade() -> None:
    op.execute(SET_UPDATED_AT_FUNCTION)
    op.create_table(
        "courses",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("tum_course_id", sa.BigInteger(), nullable=True),
        sa.Column("slug", sa.String(length=255), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("year", sa.Integer(), nullable=True),
        sa.Column("term", sa.String(length=16), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_courses")),
        sa.UniqueConstraint("tum_course_id", name=op.f("uq_courses_tum_course_id")),
    )
    op.create_index(op.f("ix_courses_slug"), "courses", ["slug"], unique=False)
    op.create_table(
        "lectures",
        sa.Column(
            "id", sa.Uuid(), server_default=sa.text("gen_random_uuid()"), nullable=False
        ),
        sa.Column("tum_stream_id", sa.BigInteger(), nullable=False),
        sa.Column("course_id", sa.BigInteger(), nullable=False),
        sa.Column("title", sa.String(), nullable=False),
        sa.Column("lecture_url", sa.String(), nullable=False),
        sa.Column("duration_sec", sa.Integer(), nullable=True),
        sa.Column(
            "detected_language",
            sa.String(length=2),
            server_default="en",
            nullable=False,
        ),
        sa.Column(
            "speech_start_sec",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
        ),
        sa.Column("speech_end_sec", sa.Integer(), nullable=True),
        sa.Column(
            "silences_json",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "status", sa.String(length=32), server_default="pending", nullable=False
        ),
        sa.Column(
            "processed_until_sec",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
        ),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("uploaded_slides_text", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "detected_language IN ('de', 'en')",
            name=op.f("ck_lectures_detected_language_valid"),
        ),
        sa.CheckConstraint(
            "status IN ('pending', 'processing_first_chunk', 'first_chunk_ready', 'completed', 'failed')",
            name=op.f("ck_lectures_status_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["course_id"],
            ["courses.id"],
            name=op.f("fk_lectures_course_id_courses"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_lectures")),
        sa.UniqueConstraint("tum_stream_id", name=op.f("uq_lectures_tum_stream_id")),
    )
    op.create_index(
        op.f("ix_lectures_course_id"), "lectures", ["course_id"], unique=False
    )
    op.create_table(
        "break_slots",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("lecture_id", sa.Uuid(), nullable=False),
        sa.Column("timestamp_sec", sa.Double(), nullable=False),
        sa.Column("quality_score", sa.Double(), nullable=False),
        sa.Column("reason", sa.String(), nullable=True),
        sa.ForeignKeyConstraint(
            ["lecture_id"],
            ["lectures.id"],
            name=op.f("fk_break_slots_lecture_id_lectures"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_break_slots")),
    )
    op.create_index(
        "ix_break_slots_lecture_id_timestamp_sec",
        "break_slots",
        ["lecture_id", "timestamp_sec"],
        unique=False,
    )
    op.create_table(
        "questions",
        sa.Column(
            "id", sa.Uuid(), server_default=sa.text("gen_random_uuid()"), nullable=False
        ),
        sa.Column("lecture_id", sa.Uuid(), nullable=False),
        sa.Column("covered_start_sec", sa.Double(), nullable=False),
        sa.Column("covered_end_sec", sa.Double(), nullable=False),
        sa.Column("answer_timestamp_sec", sa.Double(), nullable=False),
        sa.Column("topic_tag", sa.String(), nullable=False),
        sa.Column("question_text", sa.Text(), nullable=False),
        sa.Column(
            "options_json", postgresql.JSONB(astext_type=sa.Text()), nullable=False
        ),
        sa.Column("correct_option_index", sa.Integer(), nullable=False),
        sa.Column("explanation", sa.Text(), nullable=False),
        sa.Column(
            "importance_score", sa.Double(), server_default=sa.text("5"), nullable=False
        ),
        sa.Column("source", sa.String(length=16), server_default="ai", nullable=False),
        sa.Column(
            "is_verified_by_lecturer",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column(
            "is_pinned_mandatory",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column(
            "is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "CASE WHEN jsonb_typeof(options_json) = 'array' THEN jsonb_array_length(options_json) = 4 ELSE false END",
            name=op.f("ck_questions_options_json_four_items"),
        ),
        sa.CheckConstraint(
            "source IN ('ai', 'lecturer')", name=op.f("ck_questions_source_valid")
        ),
        sa.CheckConstraint(
            "correct_option_index BETWEEN 0 AND 3",
            name=op.f("ck_questions_correct_option_index_range"),
        ),
        sa.CheckConstraint(
            "importance_score BETWEEN 1 AND 10",
            name=op.f("ck_questions_importance_score_range"),
        ),
        sa.ForeignKeyConstraint(
            ["lecture_id"],
            ["lectures.id"],
            name=op.f("fk_questions_lecture_id_lectures"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_questions")),
    )
    op.create_index(
        "ix_questions_lecture_id_answer_timestamp_sec",
        "questions",
        ["lecture_id", "answer_timestamp_sec"],
        unique=False,
    )
    op.create_table(
        "slide_contexts",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("lecture_id", sa.Uuid(), nullable=False),
        sa.Column("timestamp_sec", sa.Double(), nullable=False),
        sa.Column("extracted_markdown", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(
            ["lecture_id"],
            ["lectures.id"],
            name=op.f("fk_slide_contexts_lecture_id_lectures"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_slide_contexts")),
    )
    op.create_index(
        "ix_slide_contexts_lecture_id_timestamp_sec",
        "slide_contexts",
        ["lecture_id", "timestamp_sec"],
        unique=False,
    )
    op.create_table(
        "transcript_segments",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("lecture_id", sa.Uuid(), nullable=False),
        sa.Column("start_sec", sa.Double(), nullable=False),
        sa.Column("end_sec", sa.Double(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(
            ["lecture_id"],
            ["lectures.id"],
            name=op.f("fk_transcript_segments_lecture_id_lectures"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_transcript_segments")),
    )
    op.create_index(
        "ix_transcript_segments_lecture_id_start_sec",
        "transcript_segments",
        ["lecture_id", "start_sec"],
        unique=False,
    )
    op.create_table(
        "anonymous_attempts",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("question_id", sa.Uuid(), nullable=False),
        sa.Column("dedup_key", sa.String(length=64), nullable=False),
        sa.Column("selected_option_index", sa.Integer(), nullable=True),
        sa.Column("is_correct", sa.Boolean(), nullable=False),
        sa.Column(
            "rewatched_before_answer",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column(
            "skipped", sa.Boolean(), server_default=sa.text("false"), nullable=False
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "selected_option_index BETWEEN 0 AND 3",
            name=op.f("ck_anonymous_attempts_selected_option_index_range"),
        ),
        sa.ForeignKeyConstraint(
            ["question_id"],
            ["questions.id"],
            name=op.f("fk_anonymous_attempts_question_id_questions"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_anonymous_attempts")),
        sa.UniqueConstraint(
            "question_id",
            "dedup_key",
            name=op.f("uq_anonymous_attempts_question_id_dedup_key"),
        ),
    )
    op.create_table(
        "question_rephrases",
        sa.Column(
            "id", sa.Uuid(), server_default=sa.text("gen_random_uuid()"), nullable=False
        ),
        sa.Column("question_id", sa.Uuid(), nullable=False),
        sa.Column("question_text", sa.Text(), nullable=False),
        sa.Column(
            "options_json", postgresql.JSONB(astext_type=sa.Text()), nullable=False
        ),
        sa.Column("correct_option_index", sa.Integer(), nullable=False),
        sa.Column("explanation", sa.Text(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "CASE WHEN jsonb_typeof(options_json) = 'array' THEN jsonb_array_length(options_json) = 4 ELSE false END",
            name=op.f("ck_question_rephrases_options_json_four_items"),
        ),
        sa.CheckConstraint(
            "correct_option_index BETWEEN 0 AND 3",
            name=op.f("ck_question_rephrases_correct_option_index_range"),
        ),
        sa.ForeignKeyConstraint(
            ["question_id"],
            ["questions.id"],
            name=op.f("fk_question_rephrases_question_id_questions"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_question_rephrases")),
    )
    op.create_index(
        "ix_question_rephrases_question_id_created_at",
        "question_rephrases",
        ["question_id", "created_at"],
        unique=False,
    )
    op.execute(
        "CREATE TRIGGER trg_lectures_updated_at BEFORE UPDATE ON lectures "
        "FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) "
        "EXECUTE FUNCTION set_updated_at()"
    )
    op.execute(
        "CREATE TRIGGER trg_questions_updated_at BEFORE UPDATE ON questions "
        "FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) "
        "EXECUTE FUNCTION set_updated_at()"
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER trg_questions_updated_at ON questions")
    op.execute("DROP TRIGGER trg_lectures_updated_at ON lectures")
    op.drop_index(
        "ix_question_rephrases_question_id_created_at", table_name="question_rephrases"
    )
    op.drop_table("question_rephrases")
    op.drop_table("anonymous_attempts")
    op.drop_index(
        "ix_transcript_segments_lecture_id_start_sec", table_name="transcript_segments"
    )
    op.drop_table("transcript_segments")
    op.drop_index(
        "ix_slide_contexts_lecture_id_timestamp_sec", table_name="slide_contexts"
    )
    op.drop_table("slide_contexts")
    op.drop_index(
        "ix_questions_lecture_id_answer_timestamp_sec", table_name="questions"
    )
    op.drop_table("questions")
    op.drop_index("ix_break_slots_lecture_id_timestamp_sec", table_name="break_slots")
    op.drop_table("break_slots")
    op.drop_index(op.f("ix_lectures_course_id"), table_name="lectures")
    op.drop_table("lectures")
    op.drop_index(op.f("ix_courses_slug"), table_name="courses")
    op.drop_table("courses")
    op.execute("DROP FUNCTION set_updated_at()")
