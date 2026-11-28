"""Question pool management, cached rephrasings and weak-spot practice.

Rephrasing and weak-spot practice call the AI, so those endpoints take no
request-scoped `DbConn`: they hold a pool connection only around their SQL.
"""

from typing import Annotated, Any, LiteralString
from uuid import UUID, uuid4

from fastapi import APIRouter, Body, Response, status
from psycopg import Connection, sql
from psycopg.rows import DictRow
from psycopg.types.json import Jsonb

from app.analytics.router import question_stats
from app.db import DbConn, pool
from app.dependencies import (
    StreamId,
    ensure_course_enabled,
    error_responses,
    lecture_id,
)
from app.models import Language
from app.questions.schemas import (
    QuestionCreate,
    QuestionUpdate,
    RephraseOut,
    RephraseRequest,
    WeakSpotQuestionsOut,
    WeakSpotRequest,
)
from app.schemas.common import GeneratedQuestion, QuestionOut, QuestionWithStats
from app.services import providers
from app.services.ai.base import AIProviderError, QuestionToRephrase, arrange_options
from app.services.context import Window, build_context, load_lecture, processed_end
from app.services.errors import (
    BadRequestError,
    ConflictError,
    NotFoundError,
    UpstreamError,
)
from app.services.locks import KeyedLocks

router = APIRouter(prefix="/api", tags=["questions"])

# Questions with their lecture's stream ID; callers append WHERE/ORDER BY.
_QUESTION_SELECT = sql.SQL(
    """
    SELECT q.id, q.lecture_id, l.tum_stream_id, q.covered_start_sec,
           q.covered_end_sec, q.answer_timestamp_sec, q.topic_tag, q.question_text,
           q.options_json, q.correct_option_index, q.explanation, q.importance_score,
           q.source, q.is_verified_by_lecturer, q.is_pinned_mandatory, q.is_active,
           q.created_at, q.updated_at
    FROM questions q JOIN lectures l ON l.id = q.lecture_id
    """
)
# Rephrasing: context before and after the covered part of the lecture.
REPHRASE_CONTEXT_BEFORE_SEC = 60.0
REPHRASE_CONTEXT_AFTER_SEC = 30.0
# Default covered window of a lecturer's question: 5 minutes up to the answer.
DEFAULT_COVERED_SEC = 300.0

_UPDATABLE_COLUMNS: dict[str, str] = {
    "question_text": "question_text",
    "options": "options_json",
    "correct_option_index": "correct_option_index",
    "explanation": "explanation",
    "answer_timestamp_sec": "answer_timestamp_sec",
    "covered_start_sec": "covered_start_sec",
    "covered_end_sec": "covered_end_sec",
    "topic_tag": "topic_tag",
    "importance_score": "importance_score",
    "is_pinned_mandatory": "is_pinned_mandatory",
    "is_active": "is_active",
    "is_verified_by_lecturer": "is_verified_by_lecturer",
}
# Changing these makes cached rephrasings stale.
_CONTENT_FIELDS = frozenset({"question_text", "options", "correct_option_index"})

_QUESTION_GONE = "This question doesn't exist (any more)."

_rephrase_locks = KeyedLocks[UUID]()


@router.get(
    "/lectures/{tum_stream_id}/questions",
    responses=error_responses(status.HTTP_404_NOT_FOUND),
)
def list_lecture_questions(
    tum_stream_id: StreamId, db: DbConn
) -> list[QuestionWithStats]:
    """All questions of a lecture (inactive ones too) with their statistics."""
    lecture = lecture_id(db, tum_stream_id)
    stats = question_stats(db, lecture)
    rows = db.execute(
        question_query(
            "WHERE q.lecture_id = %s ORDER BY q.answer_timestamp_sec, q.created_at"
        ),
        (lecture,),
    ).fetchall()
    return [
        QuestionWithStats(**question_out(row).model_dump(), stats=stats[row["id"]])
        for row in rows
    ]


@router.post(
    "/lectures/{tum_stream_id}/questions",
    status_code=status.HTTP_201_CREATED,
    responses=error_responses(status.HTTP_404_NOT_FOUND),
)
def create_lecture_question(
    tum_stream_id: StreamId, body: QuestionCreate, db: DbConn
) -> QuestionOut:
    """Add a lecturer's own question (verified by definition)."""
    lecture = lecture_id(db, tum_stream_id)
    answer = body.answer_timestamp_sec
    start = body.covered_start_sec
    end = body.covered_end_sec
    if end is None:
        end = max(answer, start) if start is not None else answer
    if start is None:
        start = max(0.0, min(answer, end) - DEFAULT_COVERED_SEC)
    row = db.execute(
        """
        INSERT INTO questions (
            lecture_id, covered_start_sec, covered_end_sec, answer_timestamp_sec,
            topic_tag, question_text, options_json, correct_option_index,
            explanation, importance_score, source, is_verified_by_lecturer,
            is_pinned_mandatory)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'lecturer', true, %s)
        RETURNING id
        """,
        (
            lecture,
            start,
            end,
            answer,
            body.topic_tag,
            body.question_text,
            Jsonb(body.options),
            body.correct_option_index,
            body.explanation,
            body.importance_score,
            body.is_pinned_mandatory,
        ),
    ).fetchone()
    assert row is not None
    return _get_question(db, row["id"])


@router.patch(
    "/questions/{question_id}",
    responses=error_responses(status.HTTP_400_BAD_REQUEST, status.HTTP_404_NOT_FOUND),
)
def update_question(question_id: UUID, body: QuestionUpdate, db: DbConn) -> QuestionOut:
    """Edit, verify, pin, enable or disable a question."""
    # Only the fields sent change. Editing an AI question keeps `source`.
    changes = body.model_dump(exclude_unset=True)
    with db.transaction():
        current = db.execute(
            "SELECT covered_start_sec, covered_end_sec FROM questions "
            "WHERE id = %s FOR UPDATE",
            (question_id,),
        ).fetchone()
        if current is None:
            raise NotFoundError(_QUESTION_GONE)
        start = changes.get("covered_start_sec", current["covered_start_sec"])
        end = changes.get("covered_end_sec", current["covered_end_sec"])
        if end < start:
            raise BadRequestError(
                "covered_end_sec must not be before covered_start_sec "
                f"(the question covers {current['covered_start_sec']:.0f}-"
                f"{current['covered_end_sec']:.0f} s)."
            )
        if changes:
            assignments = sql.SQL(", ").join(
                sql.SQL("{} = %s").format(sql.Identifier(_UPDATABLE_COLUMNS[name]))
                for name in changes
            )
            values = [
                Jsonb(value) if name == "options" else value
                for name, value in changes.items()
            ]
            db.execute(
                sql.SQL("UPDATE questions SET {} WHERE id = %s").format(assignments),
                (*values, question_id),
            )
            if _CONTENT_FIELDS & changes.keys():
                db.execute(
                    "DELETE FROM question_rephrases WHERE question_id = %s",
                    (question_id,),
                )
            if "correct_option_index" in changes:
                # Re-score earlier attempts against the corrected answer key.
                db.execute(
                    "UPDATE anonymous_attempts SET is_correct = "
                    "(selected_option_index IS NOT NULL AND selected_option_index = %s) "
                    "WHERE question_id = %s",
                    (changes["correct_option_index"], question_id),
                )
    return _get_question(db, question_id)


@router.delete(
    "/questions/{question_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=error_responses(status.HTTP_404_NOT_FOUND),
)
def delete_question(question_id: UUID, db: DbConn) -> Response:
    deleted = db.execute(
        "DELETE FROM questions WHERE id = %s RETURNING id", (question_id,)
    ).fetchone()
    if deleted is None:
        raise NotFoundError(_QUESTION_GONE)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/questions/{question_id}/rephrase",
    responses=error_responses(
        status.HTTP_403_FORBIDDEN,
        status.HTTP_404_NOT_FOUND,
        status.HTTP_502_BAD_GATEWAY,
    ),
)
def rephrase_question(
    question_id: UUID, body: Annotated[RephraseRequest | None, Body()] = None
) -> RephraseOut:
    """A rephrased variant of the question (same concept, fresh wording and
    distractors), cached unless `force_new`."""
    # The newest cached rephrasing, or a newly generated one when there is none
    # or `force_new` is set. Concurrent requests for one question share one
    # generation.
    force_new = body.force_new if body is not None else False
    with _rephrase_locks.hold(question_id):
        with pool.connection() as conn:
            question = conn.execute(
                "SELECT q.id, q.question_text, q.options_json, q.correct_option_index, "
                "q.explanation, q.topic_tag, q.answer_timestamp_sec, "
                "q.covered_start_sec, q.covered_end_sec, l.tum_stream_id, "
                "c.name AS course_name, c.allowed_for_processing "
                "FROM questions q JOIN lectures l ON l.id = q.lecture_id "
                "JOIN courses c ON c.id = l.course_id WHERE q.id = %s",
                (question_id,),
            ).fetchone()
            if question is None:
                raise NotFoundError(_QUESTION_GONE)
            ensure_course_enabled(question)
            previous = conn.execute(
                "SELECT id, question_id, question_text, options_json, "
                "correct_option_index, explanation, created_at "
                "FROM question_rephrases WHERE question_id = %s "
                "ORDER BY created_at DESC, id",
                (question_id,),
            ).fetchall()
            if previous and not force_new:
                return _rephrase_out(previous[0])
            lecture = load_lecture(conn, question["tum_stream_id"])
            window: Window = (
                max(0.0, question["covered_start_sec"] - REPHRASE_CONTEXT_BEFORE_SEC),
                question["covered_end_sec"] + REPHRASE_CONTEXT_AFTER_SEC,
            )
            context = build_context(conn, lecture, [window])

        original = QuestionToRephrase(
            question_id=question["id"],
            question_text=question["question_text"],
            options=tuple(question["options_json"]),
            correct_option_index=question["correct_option_index"],
            explanation=question["explanation"],
            topic_tag=question["topic_tag"],
            answer_timestamp_sec=question["answer_timestamp_sec"],
            previous_rephrasings=tuple(row["question_text"] for row in previous),
        )
        language: Language = lecture["detected_language"]
        try:
            rephrased = providers.get_ai_provider().rephrase_question(
                original, context, language
            )
        except AIProviderError as error:
            raise UpstreamError(f"Could not rephrase the question: {error}") from error
        # The answer moves to another position than the original's.
        options, correct_option_index = arrange_options(
            [rephrased], avoid_index=original.correct_option_index
        )[0]

        with pool.connection() as conn:
            row = conn.execute(
                """
                INSERT INTO question_rephrases (
                    question_id, question_text, options_json, correct_option_index,
                    explanation)
                SELECT %s, %s, %s, %s, %s
                WHERE EXISTS (SELECT 1 FROM questions WHERE id = %s)
                RETURNING id, question_id, question_text, options_json,
                          correct_option_index, explanation, created_at
                """,
                (
                    question_id,
                    rephrased.question_text,
                    Jsonb(options),
                    correct_option_index,
                    rephrased.explanation,
                    question_id,
                ),
            ).fetchone()
        if row is None:
            raise NotFoundError(_QUESTION_GONE)
        return _rephrase_out(row)


@router.post(
    "/lectures/{tum_stream_id}/weak-spot-questions",
    responses=error_responses(
        status.HTTP_403_FORBIDDEN,
        status.HTTP_404_NOT_FOUND,
        status.HTTP_409_CONFLICT,
        status.HTTP_502_BAD_GATEWAY,
    ),
)
def generate_weak_spot_questions(
    tum_stream_id: StreamId, body: Annotated[WeakSpotRequest | None, Body()] = None
) -> WeakSpotQuestionsOut:
    """New practice questions on the given questions, windows or topics."""
    # Built from the transcript and slides of the parts the student struggled
    # with; not stored with the lecture.
    request = body or WeakSpotRequest()
    with pool.connection() as conn:
        lecture = load_lecture(conn, tum_stream_id)
        windows: list[Window] = []
        focus: list[str] = []
        if request.question_ids:
            rows = conn.execute(
                "SELECT covered_start_sec, covered_end_sec, topic_tag FROM questions "
                "WHERE lecture_id = %s AND id = ANY(%s)",
                (lecture["id"], request.question_ids),
            ).fetchall()
            windows += [(r["covered_start_sec"], r["covered_end_sec"]) for r in rows]
            focus += [r["topic_tag"] for r in rows]
        if request.time_windows:
            windows += [(w.start_sec, w.end_sec) for w in request.time_windows]
        if request.topic_tags:
            rows = conn.execute(
                "SELECT covered_start_sec, covered_end_sec FROM questions "
                "WHERE lecture_id = %s AND lower(topic_tag) = ANY(%s)",
                (lecture["id"], [tag.casefold() for tag in request.topic_tags]),
            ).fetchall()
            windows += [(r["covered_start_sec"], r["covered_end_sec"]) for r in rows]
            focus += request.topic_tags
        if not windows:
            end = processed_end(lecture)
            if end <= lecture["speech_start_sec"]:
                raise ConflictError(
                    "This lecture has no processed content yet. Try again once its "
                    "first part is ready."
                )
            windows = [(float(lecture["speech_start_sec"]), float(end))]

        avoid = [
            row["question_text"]
            for row in conn.execute(
                "SELECT question_text FROM questions WHERE lecture_id = %s",
                (lecture["id"],),
            ).fetchall()
        ]
        context = build_context(
            conn,
            lecture,
            windows,
            focus_topics=list(dict.fromkeys(focus)),
            avoid_questions=avoid,
        )
    if not context.segments:
        raise ConflictError(
            "There is no transcript for the selected parts of the lecture yet."
        )

    try:
        drafts = providers.get_ai_provider().weak_spot_questions(
            context, request.count, lecture["detected_language"]
        )
    except AIProviderError as error:
        raise UpstreamError(
            f"Could not generate practice questions: {error}"
        ) from error
    if not drafts:
        raise UpstreamError("No practice questions could be generated for these parts.")
    drafts = drafts[: request.count]
    return WeakSpotQuestionsOut(
        questions=[
            GeneratedQuestion(
                id=uuid4(),
                question_text=draft.question_text,
                options=arranged.options,
                correct_option_index=arranged.correct_option_index,
                explanation=draft.explanation,
                answer_timestamp_sec=draft.answer_timestamp_sec,
                covered_start_sec=draft.covered_start_sec,
                covered_end_sec=draft.covered_end_sec,
                topic_tag=draft.topic_tag,
            )
            for draft, arranged in zip(drafts, arrange_options(drafts), strict=True)
        ]
    )


# Question rows (the `lectures` feature's quiz data uses them too)


def question_query(clauses: LiteralString) -> sql.Composed:
    """The question SELECT followed by static `clauses` (with %s parameters)."""
    return sql.SQL("{} {}").format(_QUESTION_SELECT, sql.SQL(clauses))


def question_out(row: dict[str, Any]) -> QuestionOut:
    return QuestionOut(
        id=row["id"],
        lecture_id=row["lecture_id"],
        tum_stream_id=row["tum_stream_id"],
        covered_start_sec=row["covered_start_sec"],
        covered_end_sec=row["covered_end_sec"],
        answer_timestamp_sec=row["answer_timestamp_sec"],
        topic_tag=row["topic_tag"],
        question_text=row["question_text"],
        options=row["options_json"],
        correct_option_index=row["correct_option_index"],
        explanation=row["explanation"],
        importance_score=row["importance_score"],
        source=row["source"],
        is_verified_by_lecturer=row["is_verified_by_lecturer"],
        is_pinned_mandatory=row["is_pinned_mandatory"],
        is_active=row["is_active"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _get_question(conn: Connection[DictRow], question_id: UUID) -> QuestionOut:
    row = conn.execute(question_query("WHERE q.id = %s"), (question_id,)).fetchone()
    if row is None:
        raise NotFoundError(_QUESTION_GONE)
    return question_out(row)


def _rephrase_out(row: dict[str, Any]) -> RephraseOut:
    return RephraseOut(
        id=row["id"],
        question_id=row["question_id"],
        question_text=row["question_text"],
        options=row["options_json"],
        correct_option_index=row["correct_option_index"],
        explanation=row["explanation"],
        created_at=row["created_at"],
    )
