"""Write a lecture from the database as a demo data file:
``uv run python -m scripts.export_demo 76593``.

This turns real pipeline output into seedable demo data: remove the demo
lecture (``python -m scripts.seed_demo --remove --only <id>``), import the
recording (``POST /api/lectures/ingest``), wait until it is ``completed``, then
export it over ``scripts/demo_data/lecture_<id>.json``.
``python -m scripts.seed_demo --force`` then seeds it like any other demo file
(``--force`` replaces the live import with the demo rows). Anonymous attempts
are only exported with ``--with-attempts``.

``--keep-demo-attempts`` carries the demo state of the file being replaced
over to the fresh pipeline questions: each AI question of the old file is
matched to the exported AI question closest in answer time (at most
``MAX_CARRY_DISTANCE_SEC`` apart, each used once) and hands over its anonymous
attempts (answers remapped so right stays right and wrong stays wrong), its
verified/mandatory/active flags; the old file's lecturer-written questions are
kept as they are. The notice then says which parts are real and which are demo.

Exporting a seeded demo lecture keeps its file's question keys, origin and
notice, so its question IDs stay the same when the file is seeded again.
"""

import argparse
import os
import re
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import psycopg
from psycopg.rows import DictRow, dict_row

from scripts.seed_demo import (
    DATA_DIR,
    DemoAttempt,
    DemoDataError,
    DemoLectureFile,
    demo_lecture_id,
    demo_question_id,
    dump_demo_json,
    load_demo_files,
)

MAX_CARRY_DISTANCE_SEC = 600.0
"""How far apart (answer time) an old demo question and a fresh one may be."""


class ExportError(RuntimeError):
    """The lecture can't be exported (unknown or not completed)."""


def export_lecture(
    conn: psycopg.Connection[Any],
    tum_stream_id: int,
    *,
    with_attempts: bool = False,
    data_dir: Path = DATA_DIR,
) -> dict[str, Any]:
    """The lecture as a demo document (validated). Raises ``ExportError``.

    A seeded demo lecture keeps the question keys, origin and notice of its
    file in ``data_dir``."""
    with conn.cursor(row_factory=dict_row) as cur:
        lecture = cur.execute(
            """
            SELECT l.*, c.tum_course_id, c.slug AS course_slug,
                   c.name AS course_name, c.year AS course_year,
                   c.term AS course_term
            FROM lectures l JOIN courses c ON c.id = l.course_id
            WHERE l.tum_stream_id = %s
            """,
            (tum_stream_id,),
        ).fetchone()
        if lecture is None:
            raise ExportError(f"Lecture {tum_stream_id} is not in the database.")
        if lecture["status"] != "completed":
            raise ExportError(
                f"Lecture {tum_stream_id} is still '{lecture['status']}'. Export it "
                "once its processing is completed."
            )
        shipped = None
        if lecture["id"] == demo_lecture_id(tum_stream_id):
            shipped = _shipped_file(data_dir, tum_stream_id)
        document = _document(cur, lecture, with_attempts=with_attempts, shipped=shipped)
    DemoLectureFile.model_validate(document)
    return document


def _shipped_file(data_dir: Path, tum_stream_id: int) -> DemoLectureFile | None:
    """The demo file the lecture was seeded from, if it is still there."""
    try:
        (shipped,) = load_demo_files(data_dir, [tum_stream_id])
    except DemoDataError:
        return None
    return shipped


def _document(
    cur: psycopg.Cursor[DictRow],
    lecture: dict[str, Any],
    *,
    with_attempts: bool,
    shipped: DemoLectureFile | None,
) -> dict[str, Any]:
    lecture_id = lecture["id"]
    segments = cur.execute(
        "SELECT start_sec, end_sec, text FROM transcript_segments "
        "WHERE lecture_id = %s ORDER BY start_sec, id",
        (lecture_id,),
    ).fetchall()
    slides = cur.execute(
        "SELECT timestamp_sec, extracted_markdown FROM slide_contexts "
        "WHERE lecture_id = %s ORDER BY timestamp_sec, id",
        (lecture_id,),
    ).fetchall()
    slots = cur.execute(
        "SELECT timestamp_sec, quality_score, reason FROM break_slots "
        "WHERE lecture_id = %s ORDER BY timestamp_sec, id",
        (lecture_id,),
    ).fetchall()
    questions = cur.execute(
        "SELECT * FROM questions WHERE lecture_id = %s "
        "ORDER BY answer_timestamp_sec, created_at, id",
        (lecture_id,),
    ).fetchall()
    stream = lecture["tum_stream_id"]
    if shipped is not None:
        origin, notice = shipped.origin, shipped.notice
        keys = {demo_question_id(stream, q.key): q.key for q in shipped.questions}
    else:
        exported_at = datetime.now(UTC).strftime("%Y-%m-%d")
        origin = "pipeline"
        notice = (
            f"DEMO DATA exported from the database on {exported_at}: transcript, "
            "slide notes, break slots and questions as stored for this recording"
            + (" (with its anonymous attempts)." if with_attempts else ".")
        )
        keys = {}
    return {
        "demo": True,
        "origin": origin,
        "notice": notice,
        "imported_at": lecture["created_at"].isoformat(),
        "course": {
            "tum_course_id": lecture["tum_course_id"],
            "slug": lecture["course_slug"],
            "name": lecture["course_name"],
            "year": lecture["course_year"],
            "term": lecture["course_term"],
        },
        "lecture": {
            "tum_stream_id": lecture["tum_stream_id"],
            "title": lecture["title"],
            "duration_sec": lecture["duration_sec"],
            "detected_language": lecture["detected_language"],
            "silences": [
                {"start": float(item["start"]), "end": float(item["end"])}
                for item in lecture["silences_json"] or []
            ],
            "speech_start_sec": lecture["speech_start_sec"],
            "speech_end_sec": lecture["speech_end_sec"],
            "status": lecture["status"],
            "processed_until_sec": lecture["processed_until_sec"],
            "error_message": lecture["error_message"],
            "uploaded_slides_text": lecture["uploaded_slides_text"],
        },
        "transcript_segments": [
            {"start_sec": s["start_sec"], "end_sec": s["end_sec"], "text": s["text"]}
            for s in segments
        ],
        "slide_contexts": [
            {"timestamp_sec": s["timestamp_sec"], "markdown": s["extracted_markdown"]}
            for s in slides
        ],
        "break_slots": [
            {
                "timestamp_sec": s["timestamp_sec"],
                "quality_score": s["quality_score"],
                "reason": s["reason"],
            }
            for s in slots
        ],
        "questions": [
            _question(
                cur,
                question,
                key=keys.get(question["id"])
                or question_key(question["topic_tag"], question["id"].hex),
                with_attempts=with_attempts,
            )
            for question in questions
        ],
    }


def _question(
    cur: psycopg.Cursor[DictRow],
    question: dict[str, Any],
    *,
    key: str,
    with_attempts: bool,
) -> dict[str, Any]:
    rephrases = cur.execute(
        "SELECT question_text, options_json, correct_option_index, explanation "
        "FROM question_rephrases WHERE question_id = %s ORDER BY created_at, id",
        (question["id"],),
    ).fetchall()
    attempts = (
        cur.execute(
            "SELECT selected_option_index, skipped, rewatched_before_answer "
            "FROM anonymous_attempts WHERE question_id = %s ORDER BY id",
            (question["id"],),
        ).fetchall()
        if with_attempts
        else []
    )
    return {
        "key": key,
        "topic_tag": question["topic_tag"],
        "question_text": question["question_text"],
        "options": question["options_json"],
        "correct_option_index": question["correct_option_index"],
        "explanation": question["explanation"],
        "covered_start_sec": question["covered_start_sec"],
        "covered_end_sec": question["covered_end_sec"],
        "answer_timestamp_sec": question["answer_timestamp_sec"],
        "importance_score": question["importance_score"],
        "source": question["source"],
        "is_verified_by_lecturer": question["is_verified_by_lecturer"],
        "is_pinned_mandatory": question["is_pinned_mandatory"],
        "is_active": question["is_active"],
        "rephrases": [
            {
                "question_text": r["question_text"],
                "options": r["options_json"],
                "correct_option_index": r["correct_option_index"],
                "explanation": r["explanation"],
            }
            for r in rephrases
        ],
        "attempts": [_attempt(a) for a in attempts],
    }


def _attempt(row: dict[str, Any]) -> dict[str, Any]:
    if row["skipped"] or row["selected_option_index"] is None:
        attempt: dict[str, Any] = {"skipped": True}
    else:
        attempt = {"choice": row["selected_option_index"]}
    if row["rewatched_before_answer"]:
        attempt["rewatched"] = True
    return attempt


def carry_over_demo_state(
    document: dict[str, Any], previous: DemoLectureFile
) -> dict[str, int]:
    """Move the demo attempts and lecturer flags of ``previous`` onto the
    questions of ``document`` (see the module docstring). Returns counts."""
    fresh = [q for q in document["questions"] if q["source"] == "ai"]
    old_ai = [q for q in previous.questions if q.source == "ai"]
    pairs = sorted(
        (abs(new["answer_timestamp_sec"] - old.answer_timestamp_sec), i, j)
        for i, old in enumerate(old_ai)
        for j, new in enumerate(fresh)
    )
    used_old: set[int] = set()
    used_new: set[int] = set()
    carried = attempts = 0
    for distance, i, j in pairs:
        if distance > MAX_CARRY_DISTANCE_SEC:
            break
        if i in used_old or j in used_new:
            continue
        used_old.add(i)
        used_new.add(j)
        old, new = old_ai[i], fresh[j]
        new["attempts"] = [
            _remapped_attempt(a, old.correct_option_index, new["correct_option_index"])
            for a in old.attempts
        ]
        new["is_verified_by_lecturer"] = old.is_verified_by_lecturer
        new["is_pinned_mandatory"] = old.is_pinned_mandatory
        new["is_active"] = old.is_active
        carried += 1
        attempts += len(old.attempts)
    taken = {q["key"] for q in document["questions"]}
    lecturer = [
        q.model_dump(mode="json")
        for q in previous.questions
        if q.source == "lecturer" and q.key not in taken
    ]
    document["questions"] = sorted(
        document["questions"] + lecturer, key=lambda q: q["answer_timestamp_sec"]
    )
    attempts += sum(len(q["attempts"]) for q in lecturer)
    return {
        "questions": carried,
        "lecturer_questions": len(lecturer),
        "attempts": attempts,
    }


def _remapped_attempt(
    attempt: DemoAttempt, old_correct: int, new_correct: int
) -> dict[str, Any]:
    """The same kind of answer on the new question: right stays right, the
    n-th wrong option stays the n-th wrong option."""
    result: dict[str, Any] = {}
    if attempt.skipped or attempt.choice is None:
        result["skipped"] = True
    elif attempt.choice == old_correct:
        result["choice"] = new_correct
    else:
        old_wrong = [i for i in range(4) if i != old_correct]
        new_wrong = [i for i in range(4) if i != new_correct]
        result["choice"] = new_wrong[old_wrong.index(attempt.choice)]
    if attempt.rewatched:
        result["rewatched"] = True
    return result


def question_key(topic_tag: str, unique: str) -> str:
    """A readable, stable key: the topic as a slug plus part of the row's ID."""
    slug = re.sub(r"[^a-z0-9]+", "-", topic_tag.casefold()).strip("-")[:60]
    return f"{slug or 'question'}-{unique[:8]}"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m scripts.export_demo",
        description="Write a completed lecture from the database as a demo data file.",
    )
    parser.add_argument("tum_stream_id", type=int, help="TUM Live stream ID")
    parser.add_argument(
        "-o",
        "--output",
        type=Path,
        help="file to write (default: scripts/demo_data/lecture_<id>.json)",
    )
    parser.add_argument(
        "--with-attempts",
        action="store_true",
        help="include the anonymous attempts",
    )
    parser.add_argument(
        "--keep-demo-attempts",
        action="store_true",
        help="carry the demo attempts and lecturer flags of the replaced file over",
    )
    args = parser.parse_args(argv)
    output = args.output or DATA_DIR / f"lecture_{args.tum_stream_id}.json"
    previous = None
    if args.keep_demo_attempts:
        previous = _shipped_file(output.parent, args.tum_stream_id)
        if previous is None:
            print(
                f"error: no demo file to take attempts from in {output.parent}",
                file=sys.stderr,
            )
            return 1

    os.environ["MOCK_AWS"] = "true"  # no AWS calls here; skip the credential lookup
    from app.config import settings

    try:
        with psycopg.connect(
            settings.database_url, autocommit=True, connect_timeout=10
        ) as conn:
            document = export_lecture(
                conn, args.tum_stream_id, with_attempts=args.with_attempts
            )
    except ExportError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    except psycopg.Error as error:
        print(f"error: database error: {error}", file=sys.stderr)
        return 1
    if previous is not None:
        counts = carry_over_demo_state(document, previous)
        if "carried over" not in document["notice"]:
            document["notice"] = (
                f"{document['notice'].rstrip('.')}. The anonymous attempts, the "
                "verified/mandatory/hidden flags and the lecturer-written questions "
                "are demo data carried over from the previous demo file."
            )
        DemoLectureFile.model_validate(document)
        print(
            f"Carried demo state onto {counts['questions']} questions "
            f"(+{counts['lecturer_questions']} lecturer questions, "
            f"{counts['attempts']} attempts)."
        )
    output.write_text(dump_demo_json(document), encoding="utf-8")
    print(
        f"Wrote {output} ({len(document['transcript_segments'])} transcript segments, "
        f"{len(document['questions'])} questions)."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
