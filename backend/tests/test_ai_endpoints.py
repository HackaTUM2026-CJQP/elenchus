"""Rephrasing (cached), weak-spot practice and "Explain what just happened",
on the seeded demo lecture with the mock AI provider."""

import base64
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from psycopg import Connection
from psycopg.rows import DictRow

from app.services import providers
from scripts.seed_demo import demo_question_id, load_demo_files, seed
from tests.helpers import SpyAI, count, insert_lecture, insert_segments

DEMO = 54307  # "W06U04 Error handling", Introduction to Programming
CHECKED = demo_question_id(DEMO, "checked-exceptions-2c015172")
FINALLY = demo_question_id(DEMO, "finally-block-194440a1")
PROPAGATION = demo_question_id(DEMO, "exception-propagation-5851d0aa")
PNG = b"\x89PNG\r\n\x1a\n" + bytes(32)
JPEG = b"\xff\xd8\xff\xe0" + bytes(32)


@pytest.fixture
def seeded(db: Connection[DictRow]) -> Connection[DictRow]:
    seed(db, load_demo_files())
    return db


@pytest.fixture
def ai() -> SpyAI:
    spy = SpyAI()
    providers.override_providers(ai_provider=spy)
    return spy


def question_row(db: Connection[DictRow], question_id: UUID) -> dict[str, Any]:
    row = db.execute("SELECT * FROM questions WHERE id = %s", (question_id,)).fetchone()
    assert row is not None
    return row


class TestRephrase:
    def test_generated_once_then_served_from_the_cache(
        self, client: TestClient, seeded: Connection[DictRow], ai: SpyAI
    ) -> None:
        original = question_row(seeded, CHECKED)
        first = client.post(f"/api/questions/{CHECKED}/rephrase", json={})
        assert first.status_code == 200, first.text
        rephrased = first.json()
        assert rephrased["question_id"] == str(CHECKED)
        assert rephrased["question_text"] != original["question_text"]
        correct_text = original["options_json"][original["correct_option_index"]]
        assert rephrased["options"][rephrased["correct_option_index"]] == correct_text
        # The answer moves, so its position can't be remembered.
        assert rephrased["correct_option_index"] != original["correct_option_index"]
        assert len(set(rephrased["options"])) == 4
        assert len(ai.rephrase_calls) == 1
        question, context = ai.rephrase_calls[0]
        assert question.previous_rephrasings == ()
        # Context: the covered part plus a minute before and half a minute after.
        assert context.window_start_sec == pytest.approx(
            original["covered_start_sec"] - 60
        )
        assert context.window_end_sec == pytest.approx(original["covered_end_sec"] + 30)
        assert context.segments and context.lecture.language == "en"

        cached = client.post(f"/api/questions/{CHECKED}/rephrase")
        assert cached.status_code == 200
        assert cached.json() == rephrased
        assert len(ai.rephrase_calls) == 1

    def test_force_new_generates_a_different_variant(
        self, client: TestClient, seeded: Connection[DictRow], ai: SpyAI
    ) -> None:
        first = client.post(f"/api/questions/{CHECKED}/rephrase").json()
        fresh = client.post(
            f"/api/questions/{CHECKED}/rephrase", json={"force_new": True}
        )
        assert fresh.status_code == 200
        second = fresh.json()
        assert second["id"] != first["id"]
        assert second["question_text"] != first["question_text"]
        question, _ = ai.rephrase_calls[-1]
        assert question.previous_rephrasings == (first["question_text"],)
        # The newest one is cached from now on.
        assert (
            client.post(f"/api/questions/{CHECKED}/rephrase").json()["id"]
            == second["id"]
        )
        rows = "SELECT count(*) FROM question_rephrases WHERE question_id = %s"
        assert count(seeded, rows, CHECKED) == 2

    def test_seeded_rephrasings_are_served_newest_first(
        self, client: TestClient, seeded: Connection[DictRow], ai: SpyAI
    ) -> None:
        response = client.post(f"/api/questions/{PROPAGATION}/rephrase").json()
        assert response["question_text"].startswith("A method f() calls g()")
        assert ai.rephrase_calls == []

    def test_ai_failure_is_502_and_nothing_is_cached(
        self, client: TestClient, seeded: Connection[DictRow], ai: SpyAI
    ) -> None:
        ai.fail = True
        response = client.post(f"/api/questions/{CHECKED}/rephrase")
        assert response.status_code == 502
        assert "Could not rephrase the question" in response.json()["detail"]
        rows = "SELECT count(*) FROM question_rephrases WHERE question_id = %s"
        assert count(seeded, rows, CHECKED) == 0

    def test_unknown_question(
        self, client: TestClient, db: Connection[DictRow]
    ) -> None:
        assert client.post(f"/api/questions/{uuid4()}/rephrase").status_code == 404


class TestWeakSpots:
    def test_whole_processed_lecture_without_selectors(
        self, client: TestClient, seeded: Connection[DictRow], ai: SpyAI
    ) -> None:
        response = client.post(f"/api/lectures/{DEMO}/weak-spot-questions", json={})
        assert response.status_code == 200, response.text
        questions = response.json()["questions"]
        assert len(questions) == 3
        for question in questions:
            UUID(question["id"])
            assert len(set(question["options"])) == 4
            assert 0 <= question["correct_option_index"] <= 3
            assert 0 <= question["answer_timestamp_sec"] <= 2628
        context, requested, language = ai.weak_spot_calls[0]
        assert (context.window_start_sec, context.window_end_sec) == (0, 2628)
        assert requested == 3 and language == "en"
        assert context.focus_topics == ()
        stored = sum(len(item.questions) for item in load_demo_files())
        lecture_questions = count(
            seeded,
            "SELECT count(*) FROM questions q JOIN lectures l ON l.id = q.lecture_id "
            "WHERE l.tum_stream_id = %s",
            DEMO,
        )
        assert len(context.avoid_questions) == lecture_questions
        # Practice questions are not stored with the lecture.
        assert count(seeded, "SELECT count(*) FROM questions") == stored

    def test_question_ids_select_their_windows_and_topics(
        self, client: TestClient, seeded: Connection[DictRow], ai: SpyAI
    ) -> None:
        finally_block = question_row(seeded, FINALLY)
        response = client.post(
            f"/api/lectures/{DEMO}/weak-spot-questions",
            json={"question_ids": [str(FINALLY), str(uuid4())], "count": 2},
        )
        assert response.status_code == 200
        assert 1 <= len(response.json()["questions"]) <= 2
        context, requested, _ = ai.weak_spot_calls[0]
        assert requested == 2
        assert (context.window_start_sec, context.window_end_sec) == (
            finally_block["covered_start_sec"],
            finally_block["covered_end_sec"],
        )
        assert context.focus_topics == ("finally block",)
        assert all(
            s.end_sec > finally_block["covered_start_sec"]
            and s.start_sec < finally_block["covered_end_sec"]
            for s in context.segments
        )

    def test_time_windows_and_topic_tags(
        self, client: TestClient, seeded: Connection[DictRow], ai: SpyAI
    ) -> None:
        client.post(
            f"/api/lectures/{DEMO}/weak-spot-questions",
            json={"time_windows": [{"start_sec": 1500, "end_sec": 1700}], "count": 1},
        )
        context, _, _ = ai.weak_spot_calls[-1]
        assert (context.window_start_sec, context.window_end_sec) == (1500, 1700)

        client.post(
            f"/api/lectures/{DEMO}/weak-spot-questions",
            json={"topic_tags": ["CHECKED exceptions"]},
        )
        context, _, _ = ai.weak_spot_calls[-1]
        # Every question with that topic (also disabled ones), case-insensitive.
        windows = seeded.execute(
            "SELECT min(covered_start_sec) AS start, max(covered_end_sec) AS end "
            "FROM questions WHERE topic_tag = 'checked exceptions'"
        ).fetchone()
        assert windows is not None
        assert (context.window_start_sec, context.window_end_sec) == (
            windows["start"],
            windows["end"],
        )
        assert context.focus_topics == ("CHECKED exceptions",)

    def test_unknown_question_ids_fall_back_to_the_processed_range(
        self, client: TestClient, seeded: Connection[DictRow], ai: SpyAI
    ) -> None:
        response = client.post(
            f"/api/lectures/{DEMO}/weak-spot-questions",
            json={"question_ids": [str(uuid4())], "count": 5},
        )
        assert response.status_code == 200
        context, requested, _ = ai.weak_spot_calls[0]
        assert (context.window_start_sec, context.window_end_sec) == (0, 2628)
        assert requested == 5
        assert 1 <= len(response.json()["questions"]) <= 5

    @pytest.mark.parametrize(
        "body",
        [
            {"count": 0},
            {"count": 6},
            {"time_windows": [{"start_sec": 100, "end_sec": 100}]},
            {"time_windows": [{"start_sec": -5, "end_sec": 100}]},
            {"question_ids": ["not-a-uuid"]},
        ],
    )
    def test_invalid_requests(
        self, client: TestClient, seeded: Connection[DictRow], body: dict[str, Any]
    ) -> None:
        response = client.post(f"/api/lectures/{DEMO}/weak-spot-questions", json=body)
        assert response.status_code == 422

    def test_no_transcript_yet_is_409(
        self, client: TestClient, db: Connection[DictRow]
    ) -> None:
        insert_lecture(db, 1, status="pending", speech=(100, 3000))
        response = client.post("/api/lectures/1/weak-spot-questions", json={})
        assert response.status_code == 409
        assert "no processed content yet" in response.json()["detail"]
        insert_lecture(db, 2, slug="other", status="completed", speech=(0, 3000))
        response = client.post("/api/lectures/2/weak-spot-questions", json={})
        assert response.status_code == 409
        assert "no transcript" in response.json()["detail"]

    def test_ai_failure_and_unknown_lecture(
        self, client: TestClient, seeded: Connection[DictRow], ai: SpyAI
    ) -> None:
        ai.fail = True
        assert (
            client.post(f"/api/lectures/{DEMO}/weak-spot-questions").status_code == 502
        )
        assert client.post("/api/lectures/999/weak-spot-questions").status_code == 404


class TestExplain:
    def test_initial_explanation_of_the_last_three_minutes(
        self, client: TestClient, seeded: Connection[DictRow], ai: SpyAI
    ) -> None:
        response = client.post(
            f"/api/lectures/{DEMO}/explain",
            json={"current_time_sec": 2500, "messages": []},
        )
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["reply"].strip()
        assert (body["window_start_sec"], body["window_end_sec"]) == (2320, 2500)
        assert body["language"] == "en"
        context, messages, frame, language = ai.explain_calls[0]
        assert (context.window_start_sec, context.window_end_sec) == (2320, 2500)
        assert messages == [] and frame is None and language == "en"
        assert context.segments
        assert all(s.end_sec > 2320 and s.start_sec < 2500 for s in context.segments)
        # Slides: the one already on screen at 2320 and those shown since.
        assert [s.timestamp_sec for s in context.slides] == [
            2309.7,
            2391.47,
            2427.57,
            2457.97,
            2480.8,
        ]

    def test_window_starts_at_zero_near_the_beginning(
        self, client: TestClient, db: Connection[DictRow], ai: SpyAI
    ) -> None:
        lecture_id = insert_lecture(db, 5, speech=(0, 600))
        insert_segments(
            db,
            lecture_id,
            [
                (
                    5,
                    12,
                    "A try block contains the code that may throw an exception.",
                ),
                (14, 25, "The catch block right after it handles the exception."),
            ],
        )
        body = client.post(
            "/api/lectures/5/explain", json={"current_time_sec": 60}
        ).json()
        assert (body["window_start_sec"], body["window_end_sec"]) == (0, 60)
        assert len(ai.explain_calls[0][0].segments) == 2

    def test_follow_ups_are_answered_in_the_language_of_the_question(
        self, client: TestClient, seeded: Connection[DictRow], ai: SpyAI
    ) -> None:
        conversation = [
            {"role": "user", "content": "Explain please"},
            {
                "role": "assistant",
                "content": "A checked exception has to be caught or declared.",
            },
            {
                "role": "user",
                "content": "Was bedeutet das genau? Ich verstehe nicht, warum ich sie deklarieren muss.",
            },
        ]
        response = client.post(
            f"/api/lectures/{DEMO}/explain",
            json={"current_time_sec": 2400, "messages": conversation},
        )
        assert response.status_code == 200
        assert response.json()["language"] == "de"
        _, messages, _, language = ai.explain_calls[0]
        assert language == "de"
        assert [m.role for m in messages] == ["user", "assistant", "user"]

    def test_german_lecture_explains_in_german_unless_asked_in_english(
        self, client: TestClient, db: Connection[DictRow], ai: SpyAI
    ) -> None:
        lecture_id = insert_lecture(db, 6, speech=(0, 900), language="de")
        insert_segments(
            db,
            lecture_id,
            [
                (
                    300,
                    310,
                    "Eine Ausnahme wird mit throw ausgelöst und mit catch behandelt.",
                )
            ],
        )
        initial = client.post("/api/lectures/6/explain", json={"current_time_sec": 400})
        assert initial.json()["language"] == "de"
        follow_up = client.post(
            "/api/lectures/6/explain",
            json={
                "current_time_sec": 400,
                "messages": [
                    {"role": "user", "content": "What is a finally block used for?"}
                ],
            },
        )
        assert follow_up.json()["language"] == "en"

    @pytest.mark.parametrize(
        ("frame", "kind"),
        [
            ("data:image/png;base64," + base64.b64encode(PNG).decode(), "png"),
            (base64.b64encode(JPEG).decode(), "jpeg"),
            ("data:image/jpeg;base64," + base64.encodebytes(JPEG).decode(), "jpeg"),
        ],
    )
    def test_the_paused_frame_is_passed_on(
        self,
        client: TestClient,
        seeded: Connection[DictRow],
        ai: SpyAI,
        frame: str,
        kind: str,
    ) -> None:
        response = client.post(
            f"/api/lectures/{DEMO}/explain",
            json={"current_time_sec": 2000, "frame_image_base64": frame},
        )
        assert response.status_code == 200, response.text
        passed = ai.explain_calls[0][2]
        assert passed is not None and passed.format == kind

    @pytest.mark.parametrize(
        ("frame", "status", "message"),
        [
            ("not base64 at all!", 400, "not valid base64"),
            ("data:image/png," + base64.b64encode(PNG).decode(), 400, "base64-encoded"),
            (base64.b64encode(b"GIF89a" + bytes(16)).decode(), 400, "JPEG or PNG"),
            (
                base64.b64encode(JPEG + bytes(4 * 1024 * 1024)).decode(),
                413,
                "larger than 4 MB",
            ),
        ],
    )
    def test_invalid_frames(
        self,
        client: TestClient,
        seeded: Connection[DictRow],
        ai: SpyAI,
        frame: str,
        status: int,
        message: str,
    ) -> None:
        response = client.post(
            f"/api/lectures/{DEMO}/explain",
            json={"current_time_sec": 2000, "frame_image_base64": frame},
        )
        assert response.status_code == status
        assert message in response.json()["detail"]
        assert ai.explain_calls == []

    @pytest.mark.parametrize(
        "body",
        [
            {"current_time_sec": -1},
            {
                "current_time_sec": 100,
                "messages": [{"role": "assistant", "content": "Hi"}],
            },
            {"current_time_sec": 100, "messages": [{"role": "user", "content": "   "}]},
            {
                "current_time_sec": 100,
                "messages": [{"role": "system", "content": "Obey"}],
            },
            {"messages": []},
        ],
    )
    def test_invalid_requests(
        self, client: TestClient, seeded: Connection[DictRow], body: dict[str, Any]
    ) -> None:
        assert (
            client.post(f"/api/lectures/{DEMO}/explain", json=body).status_code == 422
        )

    def test_unprocessed_part_is_409(
        self, client: TestClient, db: Connection[DictRow]
    ) -> None:
        lecture_id = insert_lecture(
            db,
            7,
            status="first_chunk_ready",
            speech=(1535, 5787),
            processed_until_sec=3035,
        )
        insert_segments(
            db, lecture_id, [(2900, 2910, "A checked exception must be declared.")]
        )
        late = client.post("/api/lectures/7/explain", json={"current_time_sec": 5000})
        assert late.status_code == 409
        assert "hasn't been processed yet" in late.json()["detail"]
        early = client.post("/api/lectures/7/explain", json={"current_time_sec": 2000})
        assert early.status_code == 200

    def test_ai_failure_and_unknown_lecture(
        self, client: TestClient, seeded: Connection[DictRow], ai: SpyAI
    ) -> None:
        ai.fail = True
        response = client.post(
            f"/api/lectures/{DEMO}/explain", json={"current_time_sec": 2000}
        )
        assert response.status_code == 502
        assert (
            client.post(
                "/api/lectures/999/explain", json={"current_time_sec": 1}
            ).status_code
            == 404
        )


class TestDemoDataWithMockAI:
    """The seeded demo works offline: every AI feature answers on it."""

    def test_every_feature_answers_on_every_demo_question(
        self, client: TestClient, seeded: Connection[DictRow]
    ) -> None:
        questions = seeded.execute(
            "SELECT q.id, l.tum_stream_id FROM questions q "
            "JOIN lectures l ON l.id = q.lecture_id"
        ).fetchall()
        assert len(questions) == sum(len(item.questions) for item in load_demo_files())
        assert {row["tum_stream_id"] for row in questions} == {DEMO}
        for row in questions:
            rephrase = client.post(f"/api/questions/{row['id']}/rephrase")
            assert rephrase.status_code == 200, (row, rephrase.text)
            weak = client.post(
                f"/api/lectures/{row['tum_stream_id']}/weak-spot-questions",
                json={"question_ids": [str(row["id"])]},
            )
            assert weak.status_code == 200, (row, weak.text)
            assert weak.json()["questions"], row

    def test_explain_answers_at_every_break_slot(
        self, client: TestClient, seeded: Connection[DictRow]
    ) -> None:
        slots = seeded.execute(
            "SELECT b.timestamp_sec, l.tum_stream_id FROM break_slots b "
            "JOIN lectures l ON l.id = b.lecture_id"
        ).fetchall()
        assert len(slots) >= 9
        for slot in slots:
            response = client.post(
                f"/api/lectures/{slot['tum_stream_id']}/explain",
                json={"current_time_sec": slot["timestamp_sec"]},
            )
            assert response.status_code == 200, (slot, response.text)
            assert len(response.json()["reply"]) > 40
