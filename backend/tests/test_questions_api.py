"""Question CRUD for lecturers, quiz data for the extension and the lecture
list."""

from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from psycopg import Connection
from psycopg.rows import DictRow

from tests.helpers import (
    count,
    dedup_key,
    insert_break_slot,
    insert_lecture,
    insert_question,
)

STREAM = 12345


def new_question(**overrides: Any) -> dict[str, Any]:
    body = {
        "question_text": "When does a finally block run?",
        "options": ["Always", "Only after an exception", "Never", "Only without one"],
        "correct_option_index": 0,
        "explanation": "It runs whether or not the try block throws.",
        "answer_timestamp_sec": 2462.6,
        "topic_tag": "finally block",
    }
    return body | overrides


@pytest.fixture
def lecture(db: Connection[DictRow]) -> UUID:
    return insert_lecture(db, STREAM, speech=(0, 3600))


class TestCreate:
    def test_lecturer_question_is_verified_with_default_window(
        self, client: TestClient, lecture: UUID
    ) -> None:
        response = client.post(f"/api/lectures/{STREAM}/questions", json=new_question())
        assert response.status_code == 201, response.text
        question = response.json()
        assert question["source"] == "lecturer"
        assert question["is_verified_by_lecturer"] is True
        assert question["is_pinned_mandatory"] is False
        assert question["is_active"] is True
        assert question["importance_score"] == 5
        assert question["lecture_id"] == str(lecture)
        assert question["tum_stream_id"] == STREAM
        assert question["options"] == [
            "Always",
            "Only after an exception",
            "Never",
            "Only without one",
        ]
        # Default window: the five minutes up to the answer.
        assert question["covered_start_sec"] == pytest.approx(2162.6)
        assert question["covered_end_sec"] == pytest.approx(2462.6)
        assert question["created_at"] == question["updated_at"]

    def test_explicit_window_pin_and_importance(
        self, client: TestClient, lecture: UUID
    ) -> None:
        body = new_question(
            covered_start_sec=2400,
            covered_end_sec=2520,
            importance_score=9,
            is_pinned_mandatory=True,
        )
        question = client.post(f"/api/lectures/{STREAM}/questions", json=body).json()
        assert (question["covered_start_sec"], question["covered_end_sec"]) == (
            2400,
            2520,
        )
        assert question["importance_score"] == 9
        assert question["is_pinned_mandatory"] is True

    def test_window_start_only_and_early_answers(
        self, client: TestClient, lecture: UUID
    ) -> None:
        only_start = client.post(
            f"/api/lectures/{STREAM}/questions",
            json=new_question(covered_start_sec=2000),
        ).json()
        assert (only_start["covered_start_sec"], only_start["covered_end_sec"]) == (
            2000,
            pytest.approx(2462.6),
        )
        early = client.post(
            f"/api/lectures/{STREAM}/questions",
            json=new_question(answer_timestamp_sec=60, question_text="Early?"),
        ).json()
        assert (early["covered_start_sec"], early["covered_end_sec"]) == (0, 60)

    def test_unknown_lecture(self, client: TestClient, db: Connection[DictRow]) -> None:
        response = client.post("/api/lectures/999/questions", json=new_question())
        assert response.status_code == 404

    @pytest.mark.parametrize(
        "overrides",
        [
            {"options": ["A", "B", "C"]},
            {"options": ["A", "B", "C", "D", "E"]},
            {"options": ["Same", "same", "Other", "Third"]},
            {"options": ["A", "B", "", "D"]},
            {"correct_option_index": 4},
            {"correct_option_index": -1},
            {"question_text": "   "},
            {"topic_tag": ""},
            {"importance_score": 11},
            {"answer_timestamp_sec": -1},
            {"covered_start_sec": 300, "covered_end_sec": 200},
        ],
    )
    def test_invalid_questions_are_422(
        self, client: TestClient, lecture: UUID, overrides: dict[str, Any]
    ) -> None:
        response = client.post(
            f"/api/lectures/{STREAM}/questions", json=new_question(**overrides)
        )
        assert response.status_code == 422


class TestUpdate:
    def test_lecturer_flags_toggle(
        self, client: TestClient, db: Connection[DictRow], lecture: UUID
    ) -> None:
        question_id = insert_question(db, lecture)
        before = client.get(f"/api/lectures/{STREAM}/questions").json()[0]
        for field in ("is_verified_by_lecturer", "is_pinned_mandatory"):
            on = client.patch(f"/api/questions/{question_id}", json={field: True})
            assert on.status_code == 200 and on.json()[field] is True
            off = client.patch(f"/api/questions/{question_id}", json={field: False})
            assert off.json()[field] is False
        disabled = client.patch(
            f"/api/questions/{question_id}", json={"is_active": False}
        )
        assert disabled.json()["is_active"] is False
        assert disabled.json()["updated_at"] > before["updated_at"]
        assert disabled.json()["created_at"] == before["created_at"]

    def test_editing_an_ai_question_keeps_its_source(
        self, client: TestClient, db: Connection[DictRow], lecture: UUID
    ) -> None:
        question_id = insert_question(db, lecture, source="ai")
        response = client.patch(
            f"/api/questions/{question_id}",
            json={
                "question_text": "  Reworded by the lecturer?  ",
                "options": ["One", "Two", "Three", "Four"],
                "correct_option_index": 3,
                "explanation": "Four is right.",
                "topic_tag": "Edited",
                "importance_score": 8,
                "answer_timestamp_sec": 700,
                "covered_start_sec": 650,
                "covered_end_sec": 720,
            },
        )
        assert response.status_code == 200
        question = response.json()
        assert question["source"] == "ai"
        assert question["question_text"] == "Reworded by the lecturer?"
        assert question["options"] == ["One", "Two", "Three", "Four"]
        assert question["correct_option_index"] == 3
        assert (question["covered_start_sec"], question["covered_end_sec"]) == (
            650,
            720,
        )
        assert question["is_verified_by_lecturer"] is False

    def test_empty_patch_changes_nothing(
        self, client: TestClient, db: Connection[DictRow], lecture: UUID
    ) -> None:
        question_id = insert_question(db, lecture)
        before = client.get(f"/api/lectures/{STREAM}/questions").json()[0]
        after = client.patch(f"/api/questions/{question_id}", json={}).json()
        assert after["updated_at"] == before["updated_at"]
        assert after["question_text"] == before["question_text"]

    def test_content_edits_drop_cached_rephrasings_but_flags_keep_them(
        self, client: TestClient, db: Connection[DictRow], lecture: UUID
    ) -> None:
        question_id = insert_question(db, lecture)
        assert client.post(f"/api/questions/{question_id}/rephrase").status_code == 200
        rephrases = "SELECT count(*) FROM question_rephrases WHERE question_id = %s"
        client.patch(
            f"/api/questions/{question_id}", json={"is_pinned_mandatory": True}
        )
        assert count(db, rephrases, question_id) == 1
        client.patch(f"/api/questions/{question_id}", json={"correct_option_index": 2})
        assert count(db, rephrases, question_id) == 0

    def test_window_must_stay_ordered(
        self, client: TestClient, db: Connection[DictRow], lecture: UUID
    ) -> None:
        question_id = insert_question(db, lecture, answer=600, covered=(300, 630))
        response = client.patch(
            f"/api/questions/{question_id}", json={"covered_end_sec": 200}
        )
        assert response.status_code == 400
        assert (
            "covered_end_sec must not be before covered_start_sec"
            in response.json()["detail"]
        )
        ok = client.patch(
            f"/api/questions/{question_id}",
            json={"covered_start_sec": 100, "covered_end_sec": 200},
        )
        assert ok.status_code == 200

    @pytest.mark.parametrize(
        "body",
        [
            {"question_text": None},
            {"is_active": None},
            {"options": ["A", "A", "B", "C"]},
            {"correct_option_index": 7},
            {"unknown_field_is_ignored_but_null_is_not": None, "topic_tag": None},
        ],
    )
    def test_invalid_patches_are_422(
        self,
        client: TestClient,
        db: Connection[DictRow],
        lecture: UUID,
        body: dict[str, Any],
    ) -> None:
        question_id = insert_question(db, lecture)
        assert (
            client.patch(f"/api/questions/{question_id}", json=body).status_code == 422
        )

    def test_unknown_question(
        self, client: TestClient, db: Connection[DictRow]
    ) -> None:
        response = client.patch(f"/api/questions/{uuid4()}", json={"is_active": False})
        assert response.status_code == 404
        assert client.patch("/api/questions/not-a-uuid", json={}).status_code == 422


class TestDelete:
    def test_delete_removes_question_attempts_and_rephrasings(
        self, client: TestClient, db: Connection[DictRow], lecture: UUID
    ) -> None:
        question_id = insert_question(db, lecture)
        client.post(
            f"/api/questions/{question_id}/attempts",
            json={
                "dedup_key": dedup_key("install-1", question_id),
                "selected_option_index": 0,
                "is_correct": True,
            },
        )
        client.post(f"/api/questions/{question_id}/rephrase")

        response = client.delete(f"/api/questions/{question_id}")
        assert response.status_code == 204
        assert response.content == b""
        assert client.delete(f"/api/questions/{question_id}").status_code == 404
        assert count(db, "SELECT count(*) FROM anonymous_attempts") == 0
        assert count(db, "SELECT count(*) FROM question_rephrases") == 0
        assert client.get(f"/api/lectures/{STREAM}/quiz-data").json()["questions"] == []


class TestListingAndQuizData:
    def test_quiz_data_has_active_questions_and_slots_in_playback_order(
        self, client: TestClient, db: Connection[DictRow], lecture: UUID
    ) -> None:
        late = insert_question(db, lecture, answer=2400, text="Late?")
        early = insert_question(db, lecture, answer=300, text="Early?")
        hidden = insert_question(db, lecture, answer=900, text="Hidden?", active=False)
        middle = insert_question(db, lecture, answer=1200, text="Middle?", pinned=True)
        insert_break_slot(db, lecture, 1500, 0.9, "Topic finished")
        insert_break_slot(db, lecture, 400.5, 0.7)

        response = client.get(f"/api/lectures/{STREAM}/quiz-data")
        assert response.status_code == 200
        data = response.json()
        assert [q["id"] for q in data["questions"]] == [
            str(early),
            str(middle),
            str(late),
        ]
        assert str(hidden) not in {q["id"] for q in data["questions"]}
        assert [s["timestamp_sec"] for s in data["break_slots"]] == [400.5, 1500]
        assert data["break_slots"][1]["reason"] == "Topic finished"
        assert data["questions"][1]["is_pinned_mandatory"] is True
        assert data["status"] == "completed"
        assert data["detected_language"] == "en"
        assert set(data) == {
            "lecture_id",
            "tum_stream_id",
            "title",
            "status",
            "error_message",
            "processed_until_sec",
            "speech_start_sec",
            "speech_end_sec",
            "duration_sec",
            "detected_language",
            "break_slots",
            "questions",
        }

    def test_question_list_includes_inactive_questions_with_stats(
        self, client: TestClient, db: Connection[DictRow], lecture: UUID
    ) -> None:
        insert_question(db, lecture, answer=900, active=False)
        insert_question(db, lecture, answer=300)
        questions = client.get(f"/api/lectures/{STREAM}/questions").json()
        assert [q["answer_timestamp_sec"] for q in questions] == [300, 900]
        assert [q["is_active"] for q in questions] == [True, False]
        assert questions[0]["stats"] == {
            "attempts": 0,
            "correct": 0,
            "accuracy": None,
            "skipped": 0,
            "rewatched_before_answer": 0,
            "choice_counts": [0, 0, 0, 0],
            "thumbs_up": 0,
            "thumbs_down": 0,
            "downvote_reasons": [],
            "downvote_comments": [],
        }

    @pytest.mark.parametrize(
        "path",
        ["/api/lectures/999/quiz-data", "/api/lectures/999/questions"],
    )
    def test_unknown_lecture(
        self, client: TestClient, db: Connection[DictRow], path: str
    ) -> None:
        assert client.get(path).status_code == 404

    @pytest.mark.parametrize("stream", ["0", "-5", "abc", str(2**53)])
    def test_invalid_stream_ids(
        self, client: TestClient, db: Connection[DictRow], stream: str
    ) -> None:
        assert client.get(f"/api/lectures/{stream}/quiz-data").status_code == 422

    def test_lecture_list_is_newest_first_with_counts(
        self, client: TestClient, db: Connection[DictRow]
    ) -> None:
        older = insert_lecture(db, 1, slug="a", title="Older")
        newer = insert_lecture(
            db, 2, slug="b", title="Newer", status="processing_first_chunk"
        )
        db.execute(
            "UPDATE lectures SET created_at = now() - interval '1 day' WHERE id = %s",
            (older,),
        )
        insert_question(db, newer, active=False)
        insert_question(db, newer)
        lectures = client.get("/api/lectures").json()
        assert [lecture["title"] for lecture in lectures] == ["Newer", "Older"]
        assert lectures[0]["question_count"] == 2
        assert lectures[0]["active_question_count"] == 1
        assert lectures[0]["status"] == "processing_first_chunk"
        assert lectures[0]["processed_until_sec"] == 0
        assert lectures[1]["question_count"] == 0
        assert lectures[1]["course"]["slug"] == "a"
