"""Anonymous attempts (deduplicated) and the lecturer's analytics."""

from itertools import count as counter
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from psycopg import Connection
from psycopg.rows import DictRow

from tests.helpers import count, dedup_key, insert_lecture, insert_question

STREAM = 12345
_installs = counter()


@pytest.fixture
def lecture(db: Connection[DictRow]) -> UUID:
    return insert_lecture(db, STREAM)


def attempt(
    client: TestClient,
    question_id: UUID,
    choice: int | None,
    *,
    skipped: bool = False,
    rewatched: bool = False,
    install: str | None = None,
    is_correct: bool = False,
) -> dict[str, Any]:
    response = client.post(
        f"/api/questions/{question_id}/attempts",
        json={
            "dedup_key": dedup_key(
                install or f"install-{next(_installs)}", question_id
            ),
            "selected_option_index": choice,
            "is_correct": is_correct,
            "rewatched_before_answer": rewatched,
            "skipped": skipped,
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


class TestAttempts:
    def test_only_the_first_attempt_per_install_counts(
        self, client: TestClient, db: Connection[DictRow], lecture: UUID
    ) -> None:
        first, second = (
            insert_question(db, lecture),
            insert_question(db, lecture, answer=900),
        )
        assert attempt(client, first, 0, install="install-a") == {"recorded": True}
        assert attempt(client, first, 2, install="install-a") == {"recorded": False}
        # The same install's key for another question is a different key.
        assert attempt(client, second, 1, install="install-a") == {"recorded": True}
        rows = db.execute(
            "SELECT selected_option_index FROM anonymous_attempts WHERE question_id = %s",
            (first,),
        ).fetchall()
        assert rows == [{"selected_option_index": 0}]

    def test_correctness_is_decided_by_the_server(
        self, client: TestClient, db: Connection[DictRow], lecture: UUID
    ) -> None:
        question_id = insert_question(db, lecture, correct=2)
        attempt(client, question_id, 1, is_correct=True)  # a client claiming success
        attempt(client, question_id, 2, is_correct=False)
        stats = client.get(f"/api/lectures/{STREAM}/questions").json()[0]["stats"]
        assert stats["correct"] == 1
        assert stats["accuracy"] == 0.5
        assert stats["choice_counts"] == [0, 1, 1, 0]

    def test_a_corrected_answer_key_rescores_earlier_attempts(
        self, client: TestClient, db: Connection[DictRow], lecture: UUID
    ) -> None:
        question_id = insert_question(db, lecture, correct=0)
        for choice in (1, 1, 1, 0):
            attempt(client, question_id, choice)
        attempt(client, question_id, None, skipped=True)
        before = client.get(f"/api/lectures/{STREAM}/analytics").json()
        assert before["questions"][0]["accuracy"] == 0.25
        assert [item["question_id"] for item in before["needs_attention"]] == [
            str(question_id)
        ]

        response = client.patch(
            f"/api/questions/{question_id}", json={"correct_option_index": 1}
        )
        assert response.status_code == 200

        after = client.get(f"/api/lectures/{STREAM}/analytics").json()
        item = after["questions"][0]
        assert (item["correct"], item["accuracy"]) == (3, 0.75)
        assert item["choice_counts"] == [1, 3, 0, 0]
        assert after["overall_accuracy"] == 0.75
        assert after["needs_attention"] == []
        stats = client.get(f"/api/lectures/{STREAM}/questions").json()[0]["stats"]
        assert (stats["correct"], stats["accuracy"]) == (3, 0.75)
        lectures = client.get("/api/lectures").json()
        assert lectures[0]["avg_accuracy"] == 0.75
        stored = db.execute(
            "SELECT count(*) FILTER (WHERE is_correct) AS correct "
            "FROM anonymous_attempts WHERE question_id = %s",
            (question_id,),
        ).fetchone()
        assert stored == {"correct": 3}

    def test_a_skip_never_counts_as_an_answer(
        self, client: TestClient, db: Connection[DictRow], lecture: UUID
    ) -> None:
        question_id = insert_question(db, lecture, correct=0)
        attempt(client, question_id, 0, skipped=True, is_correct=True)
        attempt(client, question_id, None, skipped=True)
        row = db.execute(
            "SELECT count(*) FILTER (WHERE selected_option_index IS NULL) AS no_choice, "
            "count(*) FILTER (WHERE is_correct) AS correct FROM anonymous_attempts"
        ).fetchone()
        assert row == {"no_choice": 2, "correct": 0}
        stats = client.get(f"/api/lectures/{STREAM}/questions").json()[0]["stats"]
        assert (stats["attempts"], stats["skipped"], stats["accuracy"]) == (2, 2, None)

    @pytest.mark.parametrize(
        "body",
        [
            {"dedup_key": "short", "selected_option_index": 0, "is_correct": True},
            {"dedup_key": "x" * 65, "selected_option_index": 0, "is_correct": True},
            {
                "dedup_key": "contains spaces!" * 2,
                "selected_option_index": 0,
                "is_correct": True,
            },
            {"dedup_key": "a" * 64, "selected_option_index": None, "is_correct": False},
            {"dedup_key": "a" * 64, "selected_option_index": 4, "is_correct": False},
            {"dedup_key": "a" * 64, "is_correct": False},
            {"dedup_key": "a" * 64, "selected_option_index": 0},
        ],
    )
    def test_invalid_attempts_are_422(
        self,
        client: TestClient,
        db: Connection[DictRow],
        lecture: UUID,
        body: dict[str, Any],
    ) -> None:
        question_id = insert_question(db, lecture)
        response = client.post(f"/api/questions/{question_id}/attempts", json=body)
        assert response.status_code == 422
        assert count(db, "SELECT count(*) FROM anonymous_attempts") == 0

    def test_unknown_question(
        self, client: TestClient, db: Connection[DictRow]
    ) -> None:
        response = client.post(
            f"/api/questions/{uuid4()}/attempts",
            json={
                "dedup_key": "a" * 64,
                "selected_option_index": 0,
                "is_correct": True,
            },
        )
        assert response.status_code == 404


class TestAnalytics:
    def test_accuracy_distribution_rates_and_attention(
        self, client: TestClient, db: Connection[DictRow], lecture: UUID
    ) -> None:
        # Answered 3 (2 correct), 1 skip, 1 rewatch.
        solid = insert_question(db, lecture, answer=300, correct=0, topic="Loops")
        for choice in (0, 0, 3):
            attempt(client, solid, choice, rewatched=choice == 3)
        attempt(client, solid, None, skipped=True)
        # 0 of 3 correct: needs attention.
        hard = insert_question(db, lecture, answer=600, correct=1, topic="Recursion")
        for choice in (0, 0, 2):
            attempt(client, hard, choice, rewatched=True)
        # 2 of 5 correct (40 %): needs attention, but less than `hard`.
        weak = insert_question(db, lecture, answer=900, correct=2, topic="Generics")
        for choice in (2, 2, 0, 1, 3):
            attempt(client, weak, choice)
        # Only 2 answered (plus skips): too few answers to flag.
        few = insert_question(db, lecture, answer=1200, correct=0, topic="Few")
        for choice in (1, 1):
            attempt(client, few, choice)
        for _ in range(3):
            attempt(client, few, None, skipped=True)
        # Disabled questions are never flagged.
        inactive = insert_question(db, lecture, answer=1500, correct=0, active=False)
        for choice in (3, 3, 3):
            attempt(client, inactive, choice)
        # Exactly at the threshold is fine: 9 of 20 = 45 %.
        borderline = insert_question(db, lecture, answer=1800, correct=0, topic="Edge")
        for choice in [0] * 9 + [1] * 11:
            attempt(client, borderline, choice)
        untouched = insert_question(db, lecture, answer=2100)

        response = client.get(f"/api/lectures/{STREAM}/analytics")
        assert response.status_code == 200
        data = response.json()
        total = 4 + 3 + 5 + 5 + 3 + 20
        answered = 3 + 3 + 5 + 2 + 3 + 20
        correct = 2 + 0 + 2 + 0 + 0 + 9
        assert data["tum_stream_id"] == STREAM
        assert data["total_attempts"] == total
        assert data["answered_attempts"] == answered
        assert data["overall_accuracy"] == round(correct / answered, 4)
        assert data["rewatch_before_answer_rate"] == round(4 / total, 4)
        assert data["skip_rate"] == round(4 / total, 4)

        attention = data["needs_attention"]
        assert [item["question_id"] for item in attention] == [str(hard), str(weak)]
        assert attention[0] == {
            "question_id": str(hard),
            "topic_tag": "Recursion",
            "question_text": attention[0]["question_text"],
            "answer_timestamp_sec": 600,
            "accuracy": 0.0,
            "attempts": 3,
        }
        assert attention[1]["accuracy"] == 0.4

        by_id = {item["question_id"]: item for item in data["questions"]}
        assert [item["question_id"] for item in data["questions"]] == [
            str(q) for q in (solid, hard, weak, few, inactive, borderline, untouched)
        ]
        first = by_id[str(solid)]
        assert (first["attempts"], first["correct"], first["skipped"]) == (4, 2, 1)
        assert first["accuracy"] == round(2 / 3, 4)
        assert first["rewatched_before_answer"] == 1
        assert first["choice_counts"] == [2, 0, 0, 1]
        assert first["choice_distribution"] == [
            round(2 / 3, 4),
            0.0,
            0.0,
            round(1 / 3, 4),
        ]
        assert by_id[str(few)]["accuracy"] == 0.0
        assert by_id[str(few)]["choice_distribution"] == [0.0, 1.0, 0.0, 0.0]
        assert by_id[str(inactive)]["is_active"] is False
        assert by_id[str(borderline)]["accuracy"] == 0.45
        empty = by_id[str(untouched)]
        assert (empty["attempts"], empty["accuracy"]) == (0, None)
        assert empty["choice_distribution"] == [0.0, 0.0, 0.0, 0.0]

        # The lecture list and the question list agree with the analytics.
        (summary,) = client.get("/api/lectures").json()
        assert summary["total_attempts"] == total
        assert summary["avg_accuracy"] == data["overall_accuracy"]
        stats = {
            q["id"]: q["stats"]
            for q in client.get(f"/api/lectures/{STREAM}/questions").json()
        }
        assert stats[str(weak)] == {
            "attempts": 5,
            "correct": 2,
            "accuracy": 0.4,
            "skipped": 0,
            "rewatched_before_answer": 0,
            "choice_counts": [1, 1, 2, 1],
            "thumbs_up": 0,
            "thumbs_down": 0,
            "downvote_reasons": [],
            "downvote_comments": [],
        }

    def test_without_attempts(
        self, client: TestClient, db: Connection[DictRow], lecture: UUID
    ) -> None:
        insert_question(db, lecture)
        data = client.get(f"/api/lectures/{STREAM}/analytics").json()
        assert data["total_attempts"] == data["answered_attempts"] == 0
        assert data["overall_accuracy"] is None
        assert data["rewatch_before_answer_rate"] is None
        assert data["skip_rate"] is None
        assert data["needs_attention"] == []
        assert len(data["questions"]) == 1

    def test_only_skips(
        self, client: TestClient, db: Connection[DictRow], lecture: UUID
    ) -> None:
        question_id = insert_question(db, lecture)
        for _ in range(3):
            attempt(client, question_id, None, skipped=True)
        data = client.get(f"/api/lectures/{STREAM}/analytics").json()
        assert data["overall_accuracy"] is None
        assert data["skip_rate"] == 1.0
        assert data["needs_attention"] == []

    def test_unknown_lecture(self, client: TestClient, db: Connection[DictRow]) -> None:
        assert client.get("/api/lectures/999/analytics").status_code == 404


def feedback(
    client: TestClient,
    question_id: UUID,
    vote: str,
    *,
    reason: str | None = None,
    comment: str | None = None,
    install: str | None = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "dedup_key": dedup_key(install or f"install-{next(_installs)}", question_id),
        "vote": vote,
    }
    if reason is not None:
        payload["reason"] = reason
    if comment is not None:
        payload["comment"] = comment
    response = client.post(f"/api/questions/{question_id}/feedback", json=payload)
    assert response.status_code == 200, response.text
    return response.json()


class TestFeedback:
    def test_vote_upsert_switch_and_delete(
        self, client: TestClient, db: Connection[DictRow], lecture: UUID
    ) -> None:
        q1 = insert_question(db, lecture, answer=300)
        q2 = insert_question(db, lecture, answer=600)

        first = feedback(client, q1, "up", install="student-a")
        assert first == {
            "question_id": str(q1),
            "vote": "up",
            "thumbs_up": 1,
            "thumbs_down": 0,
        }

        # Same install switches from up to down with a reason and comment.
        switched = feedback(
            client,
            q1,
            "down",
            reason="unclear_wording",
            comment="  Options B and C overlap  ",
            install="student-a",
        )
        assert switched == {
            "question_id": str(q1),
            "vote": "down",
            "thumbs_up": 0,
            "thumbs_down": 1,
        }

        # Second student also downvotes without comment.
        feedback(client, q1, "down", reason="unclear_wording", install="student-b")
        # Third student upvotes q1 and downvotes q2.
        feedback(client, q1, "up", install="student-c")
        feedback(
            client,
            q2,
            "down",
            reason="wrong_or_ambiguous",
            comment="Sign is flipped",
            install="student-a",
        )

        analytics = client.get(f"/api/lectures/{STREAM}/analytics").json()
        by_id = {item["question_id"]: item for item in analytics["questions"]}
        assert by_id[str(q1)]["thumbs_up"] == 1
        assert by_id[str(q1)]["thumbs_down"] == 2
        assert by_id[str(q1)]["downvote_reasons"] == [
            {"reason": "unclear_wording", "count": 2}
        ]
        assert len(by_id[str(q1)]["downvote_comments"]) == 1
        assert by_id[str(q1)]["downvote_comments"][0]["comment"] == (
            "Options B and C overlap"
        )
        assert by_id[str(q1)]["downvote_comments"][0]["reason"] == "unclear_wording"

        # Questions endpoint includes the same stats for the lecturer drawer.
        q_stats = {
            q["id"]: q["stats"]
            for q in client.get(f"/api/lectures/{STREAM}/questions").json()
        }
        assert q_stats[str(q1)]["thumbs_up"] == 1
        assert q_stats[str(q1)]["thumbs_down"] == 2
        assert q_stats[str(q1)]["downvote_reasons"] == [
            {"reason": "unclear_wording", "count": 2}
        ]
        assert len(q_stats[str(q1)]["downvote_comments"]) == 1

        # Switching back to thumbs-up clears the previous downvote reason/comment.
        feedback(client, q1, "up", install="student-a")
        after_up = client.get(f"/api/lectures/{STREAM}/analytics").json()["questions"][
            0
        ]
        assert (after_up["thumbs_up"], after_up["thumbs_down"]) == (2, 1)
        assert after_up["downvote_reasons"] == [
            {"reason": "unclear_wording", "count": 1}
        ]
        assert after_up["downvote_comments"] == []

        # Removing a vote deletes it cleanly.
        deleted = client.delete(
            f"/api/questions/{q1}/feedback",
            params={"dedup_key": dedup_key("student-b", q1)},
        )
        assert deleted.status_code == 200
        assert deleted.json() == {
            "question_id": str(q1),
            "thumbs_up": 2,
            "thumbs_down": 0,
        }

    @pytest.mark.parametrize(
        "body",
        [
            {"dedup_key": "short", "vote": "up"},
            {"dedup_key": "a" * 64, "vote": "sideways"},
            {"dedup_key": "a" * 64, "vote": "down", "reason": "made_up"},
            {"dedup_key": "a" * 64, "vote": "down", "comment": "x" * 501},
        ],
    )
    def test_invalid_feedback_is_422(
        self,
        client: TestClient,
        db: Connection[DictRow],
        lecture: UUID,
        body: dict[str, Any],
    ) -> None:
        question_id = insert_question(db, lecture)
        response = client.post(f"/api/questions/{question_id}/feedback", json=body)
        assert response.status_code == 422
        assert count(db, "SELECT count(*) FROM question_feedback") == 0

    def test_unknown_question(
        self, client: TestClient, db: Connection[DictRow]
    ) -> None:
        missing = uuid4()
        key = "a" * 64
        assert (
            client.post(
                f"/api/questions/{missing}/feedback",
                json={"dedup_key": key, "vote": "up"},
            ).status_code
            == 404
        )
        assert (
            client.delete(
                f"/api/questions/{missing}/feedback",
                params={"dedup_key": key},
            ).status_code
            == 404
        )
