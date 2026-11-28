"""Anonymous attempts and the lecturer's analytics.

Accuracy is correct / answered: skipped attempts count as skipped, not as
wrong. A question needs attention when it is active, has at least
`MIN_ANSWERED_FOR_ATTENTION` answered attempts and an accuracy below
`ATTENTION_ACCURACY`.
"""

from dataclasses import dataclass
from typing import Any
from uuid import UUID

import psycopg
from fastapi import APIRouter, status
from psycopg import Connection
from psycopg.rows import DictRow

from app.analytics.schemas import (
    AnalyticsOut,
    AttemptCreate,
    AttemptRecorded,
    NeedsAttentionItem,
    QuestionAnalytics,
)
from app.db import DbConn
from app.dependencies import (
    StreamId,
    ensure_course_enabled,
    error_responses,
    lecture_id,
)
from app.models import OPTION_COUNT
from app.schemas.common import QuestionStats
from app.services.errors import NotFoundError

router = APIRouter(prefix="/api", tags=["analytics"])

ATTENTION_ACCURACY = 0.45
MIN_ANSWERED_FOR_ATTENTION = 3

_STATS_SQL = """
SELECT q.id, q.question_text, q.topic_tag, q.answer_timestamp_sec, q.is_active,
       count(a.id) AS attempts,
       count(a.id) FILTER (WHERE a.skipped) AS skipped,
       count(a.id) FILTER (WHERE NOT a.skipped) AS answered,
       count(a.id) FILTER (
           WHERE NOT a.skipped AND a.selected_option_index = q.correct_option_index
       ) AS correct,
       count(a.id) FILTER (WHERE a.rewatched_before_answer) AS rewatched,
       count(a.id) FILTER (WHERE NOT a.skipped AND a.selected_option_index = 0) AS c0,
       count(a.id) FILTER (WHERE NOT a.skipped AND a.selected_option_index = 1) AS c1,
       count(a.id) FILTER (WHERE NOT a.skipped AND a.selected_option_index = 2) AS c2,
       count(a.id) FILTER (WHERE NOT a.skipped AND a.selected_option_index = 3) AS c3
FROM questions q
LEFT JOIN anonymous_attempts a ON a.question_id = q.id
WHERE q.lecture_id = %s
GROUP BY q.id
ORDER BY q.answer_timestamp_sec, q.created_at
"""


@router.post(
    "/questions/{question_id}/attempts",
    status_code=status.HTTP_201_CREATED,
    responses=error_responses(status.HTTP_403_FORBIDDEN, status.HTTP_404_NOT_FOUND),
)
def submit_attempt(
    question_id: UUID, body: AttemptCreate, db: DbConn
) -> AttemptRecorded:
    """Count a student's first attempt at a question, anonymously."""
    # Later attempts of the same install are ignored. `is_correct` records the
    # answer key at the time of the attempt; the statistics compare the selected
    # option with the current key instead, so a corrected answer key re-scores
    # earlier attempts and accuracy always agrees with the option histogram.
    question = db.execute(
        "SELECT q.correct_option_index, c.name AS course_name, "
        "c.allowed_for_processing FROM questions q "
        "JOIN lectures l ON l.id = q.lecture_id JOIN courses c ON c.id = l.course_id "
        "WHERE q.id = %s",
        (question_id,),
    ).fetchone()
    if question is None:
        raise NotFoundError("This question doesn't exist (any more).")
    ensure_course_enabled(question)
    selected = None if body.skipped else body.selected_option_index
    is_correct = selected is not None and selected == question["correct_option_index"]
    try:
        inserted = db.execute(
            """
            INSERT INTO anonymous_attempts (
                question_id, dedup_key, selected_option_index, is_correct,
                rewatched_before_answer, skipped)
            VALUES (%s, %s, %s, %s, %s, %s)
            ON CONFLICT (question_id, dedup_key) DO NOTHING
            RETURNING id
            """,
            (
                question_id,
                body.dedup_key,
                selected,
                is_correct,
                body.rewatched_before_answer,
                body.skipped,
            ),
        ).fetchone()
    except psycopg.errors.ForeignKeyViolation as error:  # deleted meanwhile
        raise NotFoundError("This question doesn't exist (any more).") from error
    return AttemptRecorded(recorded=inserted is not None)


@router.get(
    "/lectures/{tum_stream_id}/analytics",
    responses=error_responses(status.HTTP_404_NOT_FOUND),
)
def get_lecture_analytics(tum_stream_id: StreamId, db: DbConn) -> AnalyticsOut:
    """Accuracy, option distribution, rewatch and skip rates, hard topics."""
    counts = [
        _Counts(row)
        for row in db.execute(_STATS_SQL, (lecture_id(db, tum_stream_id),)).fetchall()
    ]
    questions = [
        QuestionAnalytics(
            question_id=item.row["id"],
            question_text=item.row["question_text"],
            topic_tag=item.row["topic_tag"],
            answer_timestamp_sec=item.row["answer_timestamp_sec"],
            is_active=item.row["is_active"],
            attempts=item.attempts,
            correct=item.correct,
            accuracy=item.accuracy,
            skipped=item.row["skipped"],
            rewatched_before_answer=item.row["rewatched"],
            choice_counts=item.choice_counts,
            choice_distribution=[
                _ratio(count, item.answered) or 0.0 for count in item.choice_counts
            ],
        )
        for item in counts
    ]
    attention = sorted(
        (
            item
            for item in counts
            if item.row["is_active"]
            and item.answered >= MIN_ANSWERED_FOR_ATTENTION
            and (item.accuracy or 0.0) < ATTENTION_ACCURACY
        ),
        key=lambda item: (item.accuracy or 0.0, -item.answered),
    )

    total = sum(item.attempts for item in counts)
    answered = sum(item.answered for item in counts)
    return AnalyticsOut(
        tum_stream_id=tum_stream_id,
        total_attempts=total,
        answered_attempts=answered,
        overall_accuracy=_ratio(sum(item.correct for item in counts), answered),
        rewatch_before_answer_rate=_ratio(
            sum(item.row["rewatched"] for item in counts), total
        ),
        skip_rate=_ratio(sum(item.row["skipped"] for item in counts), total),
        needs_attention=[
            NeedsAttentionItem(
                question_id=item.row["id"],
                topic_tag=item.row["topic_tag"],
                question_text=item.row["question_text"],
                answer_timestamp_sec=item.row["answer_timestamp_sec"],
                accuracy=item.accuracy or 0.0,
                attempts=item.attempts,
            )
            for item in attention
        ],
        questions=questions,
    )


def question_stats(
    conn: Connection[DictRow], lecture_id: UUID
) -> dict[UUID, QuestionStats]:
    """Statistics of every question of a lecture, keyed by question ID (the
    question list of the `questions` feature shows them)."""
    return {
        row["id"]: _Counts(row).stats()
        for row in conn.execute(_STATS_SQL, (lecture_id,)).fetchall()
    }


@dataclass(frozen=True, slots=True)
class _Counts:
    row: dict[str, Any]

    @property
    def attempts(self) -> int:
        return self.row["attempts"]

    @property
    def answered(self) -> int:
        return self.row["answered"]

    @property
    def correct(self) -> int:
        return self.row["correct"]

    @property
    def accuracy(self) -> float | None:
        return _ratio(self.correct, self.answered)

    @property
    def choice_counts(self) -> list[int]:
        return [self.row[f"c{index}"] for index in range(OPTION_COUNT)]

    def stats(self) -> QuestionStats:
        return QuestionStats(
            attempts=self.attempts,
            correct=self.correct,
            accuracy=self.accuracy,
            skipped=self.row["skipped"],
            rewatched_before_answer=self.row["rewatched"],
            choice_counts=self.choice_counts,
        )


def _ratio(part: int, whole: int) -> float | None:
    return round(part / whole, 4) if whole else None
