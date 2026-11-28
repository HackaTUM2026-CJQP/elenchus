"""The demo seed (``python -m scripts.seed_demo``) and its data files: real
TUM Live metadata, a consistent timeline, idempotent and fast seeding, resets,
live imports left alone, and the export that turns pipeline output into a
demo file."""

import json
import os
import re
import subprocess
import sys
import time
from itertools import pairwise
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from psycopg import Connection, sql
from psycopg.rows import DictRow

from app.models import OPTION_COUNT
from scripts.export_demo import ExportError, carry_over_demo_state, export_lecture
from scripts.seed_demo import (
    DATA_DIR,
    DemoDataError,
    DemoLectureFile,
    demo_lecture_id,
    demo_question_id,
    dump_demo_json,
    load_demo_files,
    main,
    remove,
    seed,
)
from tests.conftest import BACKEND_DIR, TEST_DATABASE_URL
from tests.helpers import (
    SILENCES_75078,
    SILENCES_76593,
    TABLES,
    FakeTumLive,
    count,
    insert_lecture,
    lecture_row,
    stored_text,
    wait_until_idle,
    watch_76593,
)

DL = 76593
ILAB = 75078
SENTENCE_END = (".", "?", "!", "…")
SOFTMAX = demo_question_id(DL, "softmax-as-soft-max-4fa2e413")
XAVIER = demo_question_id(DL, "xavier-kaiming-variance")
ZERO_INIT = demo_question_id(DL, "zero-weight-initialization-e70224fa")
TCP_CUBIC = demo_question_id(ILAB, "tcp-cubic-growth")
MATCHING = demo_question_id(ILAB, "matching-preference")


@pytest.fixture(scope="module")
def demo() -> dict[int, DemoLectureFile]:
    return {item.lecture.tum_stream_id: item for item in load_demo_files()}


def snapshot(
    conn: Connection[DictRow], ignore: frozenset[str] = frozenset()
) -> dict[str, list[tuple[Any, ...]]]:
    """Every row of every table (minus the ``ignore``d columns), sorted."""
    tables: dict[str, list[tuple[Any, ...]]] = {}
    for table in TABLES:
        rows = conn.execute(
            sql.SQL("SELECT * FROM {}").format(sql.Identifier(table))
        ).fetchall()
        tables[table] = sorted(
            (
                tuple(
                    (name, json.dumps(value, sort_keys=True, default=str))
                    for name, value in row.items()
                    if f"{table}.{name}" not in ignore
                )
                for row in rows
            ),
        )
    return tables


def accuracy(question: Any) -> float | None:
    answered = [a for a in question.attempts if not a.skipped]
    if not answered:
        return None
    correct = sum(a.choice == question.correct_option_index for a in answered)
    return correct / len(answered)


class TestDemoFiles:
    def test_lecture_76593_has_its_real_tum_live_metadata(
        self, demo: dict[int, DemoLectureFile]
    ) -> None:
        item = demo[DL]
        assert item.notice.startswith("DEMO DATA")
        assert (item.course.slug, item.course.name, item.course.tum_course_id) == (
            "950942542",
            "Introduction to Deep Learning (IN2346)",
            2469,
        )
        lecture = item.lecture
        assert lecture.title == "Lecture: Nov 24, 2026"
        assert lecture.duration_sec == 7799
        assert [(s.start, s.end) for s in lecture.silences] == [
            (s["start"], s["end"]) for s in SILENCES_76593
        ]
        assert (lecture.speech_start_sec, lecture.speech_end_sec) == (1535, 5787)
        assert (lecture.status, lecture.detected_language) == ("completed", "en")
        assert lecture.processed_until_sec == 5787

    def test_lecture_75078_has_its_real_tum_live_metadata(
        self, demo: dict[int, DemoLectureFile]
    ) -> None:
        item = demo[ILAB]
        assert item.notice.startswith("DEMO DATA")
        assert (item.course.slug, item.course.name, item.course.tum_course_id) == (
            "ilab_info",
            "iLab info event",
            2434,
        )
        lecture = item.lecture
        assert lecture.title == "Info Event"
        # TUM Live reports no duration; this is the length of its HLS playlist.
        assert lecture.duration_sec == 7799
        assert [(s.start, s.end) for s in lecture.silences] == [
            (s["start"], s["end"]) for s in SILENCES_75078
        ]
        assert (lecture.speech_start_sec, lecture.speech_end_sec) == (908, 4503)
        assert (lecture.status, lecture.detected_language) == ("completed", "en")

    def test_the_question_pool_covers_every_dashboard_state(
        self, demo: dict[int, DemoLectureFile]
    ) -> None:
        questions = [q for item in demo.values() for q in item.questions]
        assert len(questions) >= 15
        assert any(q.is_verified_by_lecturer for q in questions)
        assert any(q.is_pinned_mandatory for q in questions)
        assert sum(not q.is_active for q in questions) == 1
        assert {q.source for q in questions} == {"ai", "lecturer"}
        assert any(q.rephrases for q in questions)
        attempts = [a for q in questions for a in q.attempts]
        assert any(a.skipped for a in attempts)
        assert any(a.rewatched for a in attempts)
        # At least one active question a lecturer must look at.
        assert any(
            q.is_active
            and sum(not a.skipped for a in q.attempts) >= 3
            and (accuracy(q) or 0) < 0.45
            for q in questions
        )

    def test_correct_answers_are_spread_over_the_four_positions(
        self, demo: dict[int, DemoLectureFile]
    ) -> None:
        for item in demo.values():
            positions = [q.correct_option_index for q in item.questions]
            assert set(positions) == set(range(OPTION_COUNT)), (
                item.lecture.tum_stream_id
            )
            assert (
                max(positions.count(i) for i in range(OPTION_COUNT))
                <= len(positions) / 2
            )

    @pytest.mark.parametrize("stream", [DL, ILAB])
    def test_the_timeline_matches_the_recording(
        self, demo: dict[int, DemoLectureFile], stream: int
    ) -> None:
        item = demo[stream]
        lecture = item.lecture
        speech_start, speech_end = lecture.speech_start_sec, lecture.speech_end_sec
        assert speech_end is not None
        segments = item.transcript_segments
        assert len(segments) > 100
        assert all(
            speech_start <= s.start_sec < s.end_sec <= speech_end for s in segments
        )
        for before, after in pairwise(segments):
            assert before.end_sec <= after.start_sec, (before, after)
        # TUM Live's silences are quiet but not empty: its detector also flags
        # quiet stretches such as a student's answer, which Amazon Transcribe
        # still transcribes, and its sentence segments span short pauses. So a
        # silence may contain some speech, but never be spoken through.
        inner = [s for s in lecture.silences if 0 < s.start and s.end < 7799]
        assert inner
        for silence in inner:
            spoken = sum(
                max(0.0, min(s.end_sec, silence.end) - max(s.start_sec, silence.start))
                for s in segments
            )
            assert spoken < silence.end - silence.start, silence
        assert all(
            speech_start <= s.timestamp_sec <= speech_end for s in item.slide_contexts
        )
        assert len(item.slide_contexts) >= 20

        sentence_ends = [s.end_sec for s in segments if s.text.endswith(SENTENCE_END)]
        slots = [slot.timestamp_sec for slot in item.break_slots]
        assert slots == sorted(slots) and len(slots) >= 10
        assert all(b - a >= 150 for a, b in pairwise(slots))
        silence_starts = [s.start for s in lecture.silences]
        for slot in slots:
            assert speech_start + 90 < slot <= speech_end
            # Never in the middle of a sentence ...
            assert not any(s.start_sec < slot < s.end_sec for s in segments), slot
            # ... but right after one, or at the start of a speech pause.
            at_silence = any(0 <= slot - start <= 1.5 for start in silence_starts)
            after_sentence = any(0 <= slot - end <= 1.0 for end in sentence_ends)
            assert at_silence or after_sentence, slot
        # Like the pipeline: the end of the lecture can be quizzed too.
        assert speech_end - slots[-1] <= 180

        for question in item.questions:
            assert speech_start <= question.covered_start_sec
            assert question.covered_end_sec <= speech_end
            assert (
                question.covered_start_sec
                <= question.answer_timestamp_sec
                <= question.covered_end_sec
            ), question.key

    def test_the_files_are_written_in_the_demo_layout(self) -> None:
        for path in sorted(DATA_DIR.glob("*.json")):
            text = path.read_text(encoding="utf-8")
            assert dump_demo_json(json.loads(text)) == text, path.name

    def test_no_file_contains_playlist_urls_or_tokens(self) -> None:
        for path in sorted(DATA_DIR.glob("*.json")):
            text = path.read_text(encoding="utf-8").casefold()
            for secret in ("m3u8", "jwt", "playlist", "cookie", "token="):
                assert secret not in text, (path.name, secret)


class TestLoader:
    def _write(self, directory: Path, name: str, document: dict[str, Any]) -> None:
        (directory / name).write_text(dump_demo_json(document), encoding="utf-8")

    def _document(self, stream: int = ILAB) -> dict[str, Any]:
        return json.loads(
            (DATA_DIR / f"lecture_{stream}.json").read_text(encoding="utf-8")
        )

    def test_only_selects_streams_in_the_given_order(self) -> None:
        selected = load_demo_files(only=[DL, ILAB, DL])
        assert [item.lecture.tum_stream_id for item in selected] == [DL, ILAB]

    def test_unknown_streams_are_reported(self) -> None:
        with pytest.raises(DemoDataError, match=r"No demo data for stream\(s\) 1 "):
            load_demo_files(only=[1])

    def test_empty_directory(self, tmp_path: Path) -> None:
        with pytest.raises(DemoDataError, match="No demo data files"):
            load_demo_files(tmp_path)

    def test_the_same_stream_twice(self, tmp_path: Path) -> None:
        self._write(tmp_path, "a.json", self._document())
        self._write(tmp_path, "b.json", self._document())
        with pytest.raises(
            DemoDataError, match="b.json: stream 75078 is described twice"
        ):
            load_demo_files(tmp_path)

    @pytest.mark.parametrize(
        "change",
        [
            lambda d: d.update(playlist_url="https://edge.live.rbg.tum.de/x.m3u8"),
            lambda d: d.update(demo=False),
            lambda d: d.update(imported_at="2026-07-08T12:00:00"),
            lambda d: d["lecture"].update(status="done"),
            lambda d: d["course"].update(slug="../etc"),
            lambda d: d["questions"][0].update(options=["a", "b", "c"]),
            lambda d: d["questions"][0].update(options=["a", "b", "c", "A"]),
            lambda d: d["questions"][0].update(correct_option_index=4),
            lambda d: d["questions"][1].update(key=d["questions"][0]["key"]),
            lambda d: d["questions"][0]["attempts"].append(
                {"choice": 1, "skipped": True}
            ),
            lambda d: d["questions"][0]["attempts"].append({}),
            lambda d: d["break_slots"].append(
                {"timestamp_sec": 9000, "quality_score": 0.5}
            ),
            lambda d: d["transcript_segments"].append(
                {"start_sec": 1000, "end_sec": 990, "text": "Backwards."}
            ),
        ],
    )
    def test_invalid_files_are_rejected(self, tmp_path: Path, change: Any) -> None:
        document = self._document()
        change(document)
        self._write(tmp_path, "lecture_75078.json", document)
        with pytest.raises(
            DemoDataError, match="lecture_75078.json: invalid demo data"
        ):
            load_demo_files(tmp_path)

    def test_unreadable_json(self, tmp_path: Path) -> None:
        (tmp_path / "broken.json").write_text("{", encoding="utf-8")
        with pytest.raises(DemoDataError, match="broken.json"):
            load_demo_files(tmp_path)


class TestSeed:
    def test_seeds_every_row_of_the_files(
        self, db: Connection[DictRow], demo: dict[int, DemoLectureFile]
    ) -> None:
        results = seed(db, load_demo_files())
        assert [(r.tum_stream_id, r.seeded) for r in results] == [
            (ILAB, True),
            (DL, True),
        ]
        for stream, item in demo.items():
            lecture = lecture_row(stream)
            assert lecture is not None
            assert lecture["id"] == demo_lecture_id(stream)
            assert lecture["lecture_url"] == (
                f"https://live.rbg.tum.de/w/{item.course.slug}/{stream}"
            )
            assert lecture["created_at"] == item.imported_at
            lecture_id = lecture["id"]
            for table, expected in (
                ("transcript_segments", len(item.transcript_segments)),
                ("slide_contexts", len(item.slide_contexts)),
                ("break_slots", len(item.break_slots)),
                ("questions", len(item.questions)),
            ):
                query = sql.SQL("SELECT count(*) FROM {} WHERE lecture_id = %s").format(
                    sql.Identifier(table)
                )
                assert count(db, query.as_string(db), lecture_id) == expected, table
            for question in item.questions:
                question_id = demo_question_id(stream, question.key)
                row = db.execute(
                    "SELECT q.*, "
                    "(SELECT count(*) FROM question_rephrases r WHERE r.question_id = q.id) "
                    "AS rephrases, "
                    "(SELECT count(*) FROM anonymous_attempts a WHERE a.question_id = q.id) "
                    "AS attempts, "
                    "(SELECT count(*) FROM anonymous_attempts a "
                    " WHERE a.question_id = q.id AND a.is_correct) AS correct "
                    "FROM questions q WHERE q.id = %s",
                    (question_id,),
                ).fetchone()
                assert row is not None, question.key
                assert row["options_json"] == question.options
                assert row["rephrases"] == len(question.rephrases)
                assert row["attempts"] == len(question.attempts)
                assert row["correct"] == sum(
                    a.choice == question.correct_option_index for a in question.attempts
                )
        assert count(db, "SELECT count(*) FROM courses") == 2
        # Seeding stores no playlist URL, token or session of any kind.
        text = stored_text(db).casefold()
        for secret in ("m3u8", "jwt", "playlist", "cookie"):
            assert secret not in text

    def test_a_second_run_changes_nothing(self, db: Connection[DictRow]) -> None:
        seed(db, load_demo_files())
        first = snapshot(db)
        results = seed(db, load_demo_files())
        assert all(result.seeded for result in results)
        assert snapshot(db) == first

    def test_reseeding_resets_lecturer_edits_and_new_rows(
        self, client: TestClient, db: Connection[DictRow]
    ) -> None:
        seed(db, load_demo_files())
        # The trigger moves updated_at of reset rows, and re-created attempts
        # get new serial IDs; everything else must be restored exactly.
        ignore = frozenset(
            {"lectures.updated_at", "questions.updated_at", "anonymous_attempts.id"}
        )
        seeded = snapshot(db, ignore)

        edited = client.patch(
            f"/api/questions/{SOFTMAX}",
            json={
                "question_text": "Edited by the lecturer?",
                "is_verified_by_lecturer": True,
            },
        )
        assert edited.status_code == 200
        created = client.post(
            f"/api/lectures/{DL}/questions",
            json={
                "question_text": "A lecturer's own question?",
                "options": ["One", "Two", "Three", "Four"],
                "correct_option_index": 2,
                "explanation": "Because.",
                "answer_timestamp_sec": 3000,
                "topic_tag": "Custom",
            },
        )
        assert created.status_code == 201
        assert client.delete(f"/api/questions/{XAVIER}").status_code == 204
        recorded = client.post(
            f"/api/questions/{TCP_CUBIC}/attempts",
            json={
                "dedup_key": "f" * 64,
                "selected_option_index": 0,
                "is_correct": False,
            },
        )
        assert recorded.json() == {"recorded": True}
        assert (
            client.post(
                f"/api/questions/{MATCHING}/rephrase", json={"force_new": True}
            ).status_code
            == 200
        )
        assert snapshot(db, ignore) != seeded

        seed(db, load_demo_files())
        assert snapshot(db, ignore) == seeded

    def test_seeding_stays_well_under_two_seconds(
        self, db: Connection[DictRow]
    ) -> None:
        lectures = load_demo_files()
        for _ in range(2):  # into empty tables, then over the seeded rows
            started = time.perf_counter()
            seed(db, lectures)
            assert time.perf_counter() - started < 2.0

    def test_a_live_import_is_kept_unless_forced(self, db: Connection[DictRow]) -> None:
        live_id = insert_lecture(
            db, DL, slug="950942542", duration_sec=7799, speech=(1535, 5787)
        )
        results = {r.tum_stream_id: r for r in seed(db, load_demo_files())}
        assert results[ILAB].seeded
        assert not results[DL].seeded
        assert "--force" in results[DL].message
        lecture = lecture_row(DL)
        assert lecture is not None and lecture["id"] == live_id

        results = {r.tum_stream_id: r for r in seed(db, load_demo_files(), force=True)}
        assert results[DL].seeded
        lecture = lecture_row(DL)
        assert lecture is not None and lecture["id"] == demo_lecture_id(DL)
        assert count(db, "SELECT count(*) FROM lectures") == 2

    def test_remove_deletes_only_demo_lectures(self, db: Connection[DictRow]) -> None:
        seed(db, load_demo_files(only=[DL]))
        live_id = insert_lecture(db, ILAB, slug="ilab_info")
        results = remove(db, load_demo_files())
        messages = {r.tum_stream_id: r.message for r in results}
        assert messages[DL] == f"Removed demo lecture {DL}."
        assert "nothing removed" in messages[ILAB]
        assert [
            row["id"] for row in db.execute("SELECT id FROM lectures").fetchall()
        ] == [live_id]
        assert count(db, "SELECT count(*) FROM questions") == 0
        assert count(db, "SELECT count(*) FROM anonymous_attempts") == 0


class TestCommandLine:
    def test_main_seeds_and_reports(
        self, db: Connection[DictRow], capsys: pytest.CaptureFixture[str]
    ) -> None:
        assert main([]) == 0
        out = capsys.readouterr().out
        assert (
            "Seeded demo lecture 76593 (Introduction to Deep Learning (IN2346)" in out
        )
        assert "Seeded demo lecture 75078 (iLab info event: Info Event)" in out
        match = re.search(
            r"Demo data: 2 of 2 lecture\(s\) seeded in ([0-9.]+) s\.", out
        )
        assert match is not None and float(match[1]) < 2.0

        assert main(["--remove", "--only", str(ILAB)]) == 0
        assert capsys.readouterr().out.strip() == f"Removed demo lecture {ILAB}."
        assert lecture_row(ILAB) is None
        assert lecture_row(DL) is not None

    def test_invalid_data_is_an_error_without_database_changes(
        self,
        db: Connection[DictRow],
        tmp_path: Path,
        capsys: pytest.CaptureFixture[str],
    ) -> None:
        (tmp_path / "lecture.json").write_text('{"demo": true}', encoding="utf-8")
        assert main(["--data-dir", str(tmp_path)]) == 1
        assert "invalid demo data" in capsys.readouterr().err
        assert main(["--only", "1"]) == 1
        assert "No demo data for stream(s) 1" in capsys.readouterr().err
        assert count(db, "SELECT count(*) FROM lectures") == 0

    def test_remove_and_force_cannot_be_combined(self) -> None:
        with pytest.raises(SystemExit) as raised:
            main(["--remove", "--force"])
        assert raised.value.code == 2

    def test_the_module_runs_as_a_script(self, db: Connection[DictRow]) -> None:
        completed = subprocess.run(
            [sys.executable, "-m", "scripts.seed_demo", "--only", str(ILAB)],
            cwd=BACKEND_DIR,
            env={**os.environ, "DATABASE_URL": TEST_DATABASE_URL},
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
        assert completed.returncode == 0, completed.stderr
        assert "Demo data: 1 of 1 lecture(s) seeded" in completed.stdout
        assert lecture_row(ILAB) is not None


class TestSeededDemoThroughTheApi:
    def test_lecture_list_quiz_data_and_analytics(
        self,
        client: TestClient,
        db: Connection[DictRow],
        demo: dict[int, DemoLectureFile],
    ) -> None:
        seed(db, load_demo_files())
        lectures = client.get("/api/lectures").json()
        # Newest first: the Deep Learning lecture was recorded after the info event.
        assert [item["tum_stream_id"] for item in lectures] == [DL, ILAB]
        dl = lectures[0]
        assert dl["status"] == "completed"
        assert dl["question_count"] == len(demo[DL].questions)
        assert dl["active_question_count"] == len(demo[DL].questions) - 1
        assert dl["total_attempts"] == sum(len(q.attempts) for q in demo[DL].questions)

        quiz = client.get(f"/api/lectures/{DL}/quiz-data").json()
        ids = [q["id"] for q in quiz["questions"]]
        assert str(ZERO_INIT) not in ids  # the inactive question
        assert len(ids) == len(demo[DL].questions) - 1
        times = [q["answer_timestamp_sec"] for q in quiz["questions"]]
        assert times == sorted(times)
        assert [s["timestamp_sec"] for s in quiz["break_slots"]] == [
            s.timestamp_sec for s in demo[DL].break_slots
        ]
        badges = {
            (q["source"], q["is_verified_by_lecturer"], q["is_pinned_mandatory"])
            for q in quiz["questions"]
        }
        assert ("lecturer", True, True) in badges
        assert ("ai", True, True) in badges
        assert ("ai", False, False) in badges

        analytics = client.get(f"/api/lectures/{DL}/analytics").json()
        attention = [item["question_id"] for item in analytics["needs_attention"]]
        assert attention == [str(SOFTMAX), str(XAVIER)]  # worst first
        assert analytics["rewatch_before_answer_rate"] > 0
        assert analytics["skip_rate"] > 0
        ilab = client.get(f"/api/lectures/{ILAB}/analytics").json()
        # 5 of 11 correct is 45.5 %: just above the threshold.
        assert [item["question_id"] for item in ilab["needs_attention"]] == [
            str(TCP_CUBIC)
        ]
        assert str(MATCHING) not in {
            item["question_id"] for item in ilab["needs_attention"]
        }


class TestExport:
    def test_exporting_a_seeded_lecture_reproduces_its_file(
        self, db: Connection[DictRow], demo: dict[int, DemoLectureFile], tmp_path: Path
    ) -> None:
        seed(db, load_demo_files())
        for stream, item in demo.items():
            document = export_lecture(db, stream, with_attempts=True)
            assert DemoLectureFile.model_validate(document) == item
            (tmp_path / f"lecture_{stream}.json").write_text(
                dump_demo_json(document), encoding="utf-8"
            )
            without = export_lecture(db, stream)
            assert all(q["attempts"] == [] for q in without["questions"])
        # Seeding the exported files changes nothing: same IDs, same rows.
        before = snapshot(db)
        seed(db, load_demo_files(tmp_path))
        assert snapshot(db) == before

    def test_pipeline_output_becomes_a_seedable_demo_file(
        self,
        client: TestClient,
        db: Connection[DictRow],
        fake_tum_live: FakeTumLive,
        tmp_path: Path,
    ) -> None:
        fake_tum_live.add_watch("950942542", DL, watch_76593())
        assert (
            client.post(
                "/api/lectures/ingest",
                json={"course_slug": "950942542", "tum_stream_id": DL},
            ).status_code
            == 202
        )
        wait_until_idle()
        # The backend fetched signed playlist URLs, but stored none of them.
        assert "signed-test-token" not in stored_text(db)
        assert "m3u8" not in stored_text(db)

        document = export_lecture(db, DL, with_attempts=True)
        assert document["origin"] == "pipeline"
        assert document["notice"].startswith("DEMO DATA exported from the database")
        question_count = len(document["questions"])
        assert question_count > 0
        (tmp_path / f"lecture_{DL}.json").write_text(
            dump_demo_json(document), encoding="utf-8"
        )

        (result,) = seed(db, load_demo_files(tmp_path))
        assert not result.seeded  # the live import is kept ...
        (result,) = seed(db, load_demo_files(tmp_path), force=True)
        assert result.seeded  # ... unless forced
        quiz = client.get(f"/api/lectures/{DL}/quiz-data").json()
        assert quiz["lecture_id"] == str(demo_lecture_id(DL))
        assert len(quiz["questions"]) == question_count

    def test_demo_attempts_carry_over_to_fresh_questions(
        self, demo: dict[int, DemoLectureFile]
    ) -> None:
        previous = demo[ILAB]
        document = previous.model_dump(mode="json")
        old_ai = [q for q in previous.questions if q.source == "ai"]
        for number, question in enumerate(document["questions"]):
            question["key"] = f"fresh-{number}"
            question["attempts"] = []
            question["is_verified_by_lecturer"] = False
            question["is_pinned_mandatory"] = False
            question["is_active"] = True
            # Same concept, but the pipeline put the right answer elsewhere.
            question["correct_option_index"] = (
                question["correct_option_index"] + 1
            ) % 4
        document["questions"] = [
            q for q in document["questions"] if q["source"] == "ai"
        ]

        counts = carry_over_demo_state(document, previous)

        assert counts["questions"] == len(old_ai)
        carried = DemoLectureFile.model_validate(document)
        fresh = [q for q in carried.questions if q.key.startswith("fresh-")]
        for old, new in zip(old_ai, fresh, strict=True):
            assert len(new.attempts) == len(old.attempts)
            right_before = sum(
                a.choice == old.correct_option_index for a in old.attempts
            )
            right_after = sum(
                a.choice == new.correct_option_index for a in new.attempts
            )
            assert right_after == right_before
            assert [a.skipped for a in new.attempts] == [
                a.skipped for a in old.attempts
            ]
            assert new.is_verified_by_lecturer == old.is_verified_by_lecturer
            assert new.is_pinned_mandatory == old.is_pinned_mandatory
            assert new.is_active == old.is_active
        lecturer = [q.key for q in previous.questions if q.source == "lecturer"]
        assert [q.key for q in carried.questions if q.source == "lecturer"] == lecturer

    def test_unknown_and_unfinished_lectures_are_not_exported(
        self, db: Connection[DictRow]
    ) -> None:
        with pytest.raises(ExportError, match="not in the database"):
            export_lecture(db, DL)
        insert_lecture(db, DL, slug="950942542", status="first_chunk_ready")
        with pytest.raises(ExportError, match="still 'first_chunk_ready'"):
            export_lecture(db, DL)
