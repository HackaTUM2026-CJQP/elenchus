"""Infinity and NaN are valid JSON for Python's parser, but never valid input:
every float in a request body rejects them with 422 (they would serialize as
null in responses, and Postgres rejects them inside JSON columns)."""

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient
from psycopg import Connection
from psycopg.rows import DictRow

from scripts.seed_demo import demo_question_id, load_demo_files, seed
from tests.helpers import count

DEMO = 54307
FINALLY = demo_question_id(DEMO, "finally-block-194440a1")
LECTURE_URL = f"https://live.rbg.tum.de/w/WiSe24ItP/{DEMO}"
QUESTION = {
    "question_text": "When does a finally block run?",
    "options": ["Always", "Only after an exception", "Never", "Only without one"],
    "correct_option_index": 0,
    "explanation": "It runs whether or not the try block throws.",
    "answer_timestamp_sec": 1170.2,
    "topic_tag": "finally block",
}


@pytest.fixture
def seeded(db: Connection[DictRow]) -> Connection[DictRow]:
    seed(db, load_demo_files())
    return db


def post_raw(client: TestClient, method: str, path: str, body: dict[str, Any]) -> int:
    # httpx refuses to encode non-finite floats, so the body is encoded here.
    content = json.dumps(body, allow_nan=True)
    response = client.request(
        method, path, content=content, headers={"Content-Type": "application/json"}
    )
    return response.status_code


@pytest.mark.parametrize("value", [float("inf"), float("-inf"), float("nan")])
@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        (
            "POST",
            f"/api/lectures/{DEMO}/questions",
            lambda v: QUESTION | {"answer_timestamp_sec": v},
        ),
        (
            "POST",
            f"/api/lectures/{DEMO}/questions",
            lambda v: QUESTION | {"covered_start_sec": v},
        ),
        (
            "POST",
            f"/api/lectures/{DEMO}/questions",
            lambda v: QUESTION | {"importance_score": v},
        ),
        ("PATCH", f"/api/questions/{FINALLY}", lambda v: {"covered_end_sec": v}),
        ("PATCH", f"/api/questions/{FINALLY}", lambda v: {"importance_score": v}),
        (
            "POST",
            f"/api/lectures/{DEMO}/weak-spot-questions",
            lambda v: {"time_windows": [{"start_sec": 10, "end_sec": v}]},
        ),
        ("POST", f"/api/lectures/{DEMO}/explain", lambda v: {"current_time_sec": v}),
        (
            "POST",
            "/api/lectures/ingest",
            lambda v: {"lecture_url": LECTURE_URL, "duration_sec": v},
        ),
        (
            "POST",
            "/api/lectures/ingest",
            lambda v: {
                "lecture_url": LECTURE_URL,
                "silences": [{"start": 1, "end": v}],
            },
        ),
    ],
)
def test_non_finite_numbers_are_422(
    client: TestClient,
    seeded: Connection[DictRow],
    method: str,
    path: str,
    body: Any,
    value: float,
) -> None:
    questions = count(seeded, "SELECT count(*) FROM questions")
    assert post_raw(client, method, path, body(value)) == 422
    assert count(seeded, "SELECT count(*) FROM questions") == questions


def test_positions_beyond_the_longest_recording_are_422(
    client: TestClient, seeded: Connection[DictRow]
) -> None:
    body = QUESTION | {"answer_timestamp_sec": 86_401}
    assert client.post(f"/api/lectures/{DEMO}/questions", json=body).status_code == 422
