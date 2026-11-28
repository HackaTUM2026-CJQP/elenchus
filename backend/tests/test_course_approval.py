"""Issue #18: only courses whose lecturer agreed are processed.

A course that isn't `allowed_for_processing` gets no download, no
transcription, no AI call and nothing shown to students; its lecturer finds it
in `GET /api/courses` and turns quizzes on or off with `PATCH`.
"""

from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from psycopg import Connection
from psycopg.rows import DictRow

from app.services import ingestion, providers
from app.services.ingestion import COURSE_DISABLED_MESSAGE
from app.services.transcription.base import TranscriptResult
from scripts.seed_demo import demo_question_id, load_demo_files, seed
from tests.helpers import (
    ITP_COURSE_ID,
    ITP_COURSE_NAME,
    ITP_SLUG,
    FakeTumLive,
    RecordingTranscriber,
    SpyAI,
    count,
    insert_lecture,
    insert_question,
    lecture_row,
    wait_until_idle,
    watch_55140,
    watch_payload,
)

DEMO = 54307
FINALLY = demo_question_id(DEMO, "finally-block-194440a1")
OTHER_SLUG = "WiSe26Other"
OTHER_STREAM = 90001
OTHER_NAME = "A Course Without Consent (IN0000)"


@pytest.fixture
def transcriber() -> RecordingTranscriber:
    recording = RecordingTranscriber()
    providers.override_providers(transcriber=recording)
    return recording


@pytest.fixture
def ai() -> SpyAI:
    spy = SpyAI()
    providers.override_providers(ai_provider=spy)
    return spy


@pytest.fixture
def other_course(fake_tum_live: FakeTumLive) -> FakeTumLive:
    fake_tum_live.add_watch(
        OTHER_SLUG,
        OTHER_STREAM,
        watch_payload(
            OTHER_SLUG,
            OTHER_STREAM,
            title="Lecture 1",
            duration=3600,
            course_id=4242,
            course_name=OTHER_NAME,
        ),
    )
    return fake_tum_live


def course(db: Connection[DictRow], tum_course_id: int) -> dict[str, Any]:
    row = db.execute(
        "SELECT * FROM courses WHERE tum_course_id = %s", (tum_course_id,)
    ).fetchone()
    assert row is not None
    return row


def set_allowed(client: TestClient, course_id: int, allowed: bool) -> dict[str, Any]:
    response = client.patch(
        f"/api/courses/{course_id}", json={"allowed_for_processing": allowed}
    )
    assert response.status_code == 200, response.text
    return response.json()


class TestIngest:
    def test_a_course_without_consent_is_recorded_but_nothing_is_processed(
        self,
        client: TestClient,
        db: Connection[DictRow],
        other_course: FakeTumLive,
        transcriber: RecordingTranscriber,
        ai: SpyAI,
    ) -> None:
        response = client.post(
            "/api/lectures/ingest",
            json={"course_slug": OTHER_SLUG, "tum_stream_id": OTHER_STREAM},
        )
        assert response.status_code == 403
        assert response.json()["detail"] == (
            f"Quizzes are not enabled for the course {OTHER_NAME}. Its lecturer "
            "can turn them on in the dashboard."
        )
        wait_until_idle()
        # Only the course itself, disabled, so its lecturer can find it.
        stored = course(db, 4242)
        assert (stored["name"], stored["allowed_for_processing"]) == (
            OTHER_NAME,
            False,
        )
        assert lecture_row(OTHER_STREAM) is None
        assert transcriber.calls == []
        assert ai.plan_contexts == []
        # TUM Live was asked for the metadata only, never for media.
        assert [r.url.path for r in other_course.watch_requests()] == [
            f"/api/v2/streams/{OTHER_SLUG}/{OTHER_STREAM}/watch"
        ]
        # Asking again changes nothing.
        again = client.post(
            "/api/lectures/ingest",
            json={"course_slug": OTHER_SLUG, "tum_stream_id": OTHER_STREAM},
        )
        assert again.status_code == 403
        assert count(db, "SELECT count(*) FROM courses WHERE tum_course_id = 4242") == 1

    def test_turning_quizzes_on_lets_the_next_import_through(
        self,
        client: TestClient,
        db: Connection[DictRow],
        other_course: FakeTumLive,
        transcriber: RecordingTranscriber,
    ) -> None:
        body = {"course_slug": OTHER_SLUG, "tum_stream_id": OTHER_STREAM}
        assert client.post("/api/lectures/ingest", json=body).status_code == 403
        enabled = set_allowed(client, course(db, 4242)["id"], True)
        assert enabled["allowed_for_processing"] is True

        response = client.post("/api/lectures/ingest", json=body)
        assert response.status_code == 202, response.text
        wait_until_idle()
        lecture = lecture_row(OTHER_STREAM)
        assert lecture is not None and lecture["status"] == "completed"
        assert transcriber.calls

    def test_the_approved_course_is_processed(
        self,
        client: TestClient,
        fake_tum_live: FakeTumLive,
        transcriber: RecordingTranscriber,
    ) -> None:
        fake_tum_live.add_watch(ITP_SLUG, 55140, watch_55140())
        response = client.post(
            "/api/lectures/ingest",
            json={"lecture_url": f"https://live.rbg.tum.de/w/{ITP_SLUG}/55140"},
        )
        assert response.status_code == 202, response.text
        wait_until_idle()
        assert len(transcriber.calls) == 3

    def test_a_known_lecture_of_a_disabled_course_is_refused(
        self, client: TestClient, db: Connection[DictRow]
    ) -> None:
        insert_lecture(db, 7, slug="off", course_name="Off Course", allowed=False)
        response = client.post(
            "/api/lectures/ingest", json={"course_slug": "off", "tum_stream_id": 7}
        )
        assert response.status_code == 403
        assert "Off Course" in response.json()["detail"]


class TestTurningQuizzesOff:
    def test_a_running_job_stops_and_stores_nothing_more(
        self,
        client: TestClient,
        db: Connection[DictRow],
        fake_tum_live: FakeTumLive,
    ) -> None:
        class DisablingTranscriber(RecordingTranscriber):
            """Turns the course off while chunk 1 is being transcribed."""

            def transcribe(self, audio_path: Path, **kwargs: Any) -> TranscriptResult:
                result = super().transcribe(audio_path, **kwargs)
                set_allowed(client, course(db, ITP_COURSE_ID)["id"], False)
                return result

        transcriber = DisablingTranscriber()
        providers.override_providers(transcriber=transcriber)
        fake_tum_live.add_watch(ITP_SLUG, 55140, watch_55140())
        response = client.post(
            "/api/lectures/ingest",
            json={"course_slug": ITP_SLUG, "tum_stream_id": 55140},
        )
        assert response.status_code == 202
        wait_until_idle()

        lecture = lecture_row(55140)
        assert lecture is not None
        assert lecture["status"] == "failed"
        assert lecture["error_message"].startswith(COURSE_DISABLED_MESSAGE)
        assert len(transcriber.calls) == 1  # chunk 2 and 3 never started
        for table in ("transcript_segments", "slide_contexts", "questions"):
            assert count(db, f"SELECT count(*) FROM {table}") == 0, table

    def test_students_see_nothing_but_the_lecturer_keeps_the_dashboard(
        self, client: TestClient, db: Connection[DictRow], ai: SpyAI
    ) -> None:
        seed(db, load_demo_files())
        set_allowed(client, course(db, ITP_COURSE_ID)["id"], False)

        student_requests = [
            ("GET", f"/api/lectures/{DEMO}/quiz-data", None),
            (
                "POST",
                f"/api/questions/{FINALLY}/attempts",
                {
                    "dedup_key": "a" * 64,
                    "selected_option_index": 0,
                    "is_correct": False,
                },
            ),
            (
                "POST",
                f"/api/questions/{FINALLY}/feedback",
                {"dedup_key": "a" * 64, "vote": "down", "reason": "off_topic"},
            ),
            ("POST", f"/api/questions/{FINALLY}/rephrase", {}),
            ("POST", f"/api/lectures/{DEMO}/weak-spot-questions", {}),
            ("POST", f"/api/lectures/{DEMO}/explain", {"current_time_sec": 1200}),
        ]
        for method, path, body in student_requests:
            response = client.request(method, path, json=body)
            assert response.status_code == 403, (path, response.text)
            assert ITP_COURSE_NAME in response.json()["detail"]
        assert ai.rephrase_calls == [] and ai.explain_calls == []
        assert ai.weak_spot_calls == []
        pdf = client.post(
            f"/api/lectures/{DEMO}/slides-pdf",
            files={"file": ("slides.pdf", b"%PDF-1.4 not really", "application/pdf")},
        )
        assert pdf.status_code == 403

        # The lecturer's own views keep working.
        for path in (
            "/api/lectures",
            f"/api/lectures/{DEMO}/questions",
            f"/api/lectures/{DEMO}/analytics",
        ):
            assert client.get(path).status_code == 200, path
        (summary,) = client.get("/api/lectures").json()
        assert summary["course"]["allowed_for_processing"] is False

        # Turned on again, students get their quizzes back.
        set_allowed(client, course(db, ITP_COURSE_ID)["id"], True)
        assert client.get(f"/api/lectures/{DEMO}/quiz-data").status_code == 200

    def test_unfinished_lectures_of_a_disabled_course_are_not_resumed(
        self, db: Connection[DictRow]
    ) -> None:
        insert_lecture(db, 8, slug="off", status="pending", allowed=False)
        insert_lecture(db, 9, slug="on", status="pending", allowed=True)
        # What the startup does; counted before any job runs.
        assert ingestion.resume_unfinished_lectures() == 1
        assert not ingestion.is_active(8)

    def test_turning_quizzes_on_again_resumes_unfinished_lectures(
        self,
        client: TestClient,
        db: Connection[DictRow],
        other_course: FakeTumLive,
        transcriber: RecordingTranscriber,
    ) -> None:
        # Left unfinished while the course was off (the startup skipped it).
        insert_lecture(
            db,
            OTHER_STREAM,
            slug=OTHER_SLUG,
            course_name=OTHER_NAME,
            status="processing_first_chunk",
            allowed=False,
            duration_sec=3600,
            speech=(0, 3600),
        )
        assert ingestion.resume_unfinished_lectures() == 0
        course_id = db.execute(
            "SELECT id FROM courses WHERE slug = %s", (OTHER_SLUG,)
        ).fetchone()
        assert course_id is not None

        set_allowed(client, course_id["id"], True)
        wait_until_idle()
        lecture = lecture_row(OTHER_STREAM)
        assert lecture is not None and lecture["status"] == "completed"
        assert transcriber.calls


class TestCoursesApi:
    def test_lists_every_course_enabled_first(
        self, client: TestClient, db: Connection[DictRow]
    ) -> None:
        lecture = insert_lecture(
            db, 10, slug="off", course_name="Algebra", allowed=False
        )
        insert_question(db, lecture)
        courses = client.get("/api/courses").json()
        assert [
            (c["name"], c["allowed_for_processing"], c["lecture_count"])
            for c in courses
        ] == [
            (ITP_COURSE_NAME, True, 0),
            ("Algebra", False, 1),
        ]
        approved = courses[0]
        assert (approved["tum_course_id"], approved["slug"], approved["year"]) == (
            ITP_COURSE_ID,
            ITP_SLUG,
            2024,
        )

    def test_update_toggles_and_unknown_is_404(
        self, client: TestClient, db: Connection[DictRow]
    ) -> None:
        course_id = course(db, ITP_COURSE_ID)["id"]
        assert set_allowed(client, course_id, False)["allowed_for_processing"] is False
        assert course(db, ITP_COURSE_ID)["allowed_for_processing"] is False
        assert set_allowed(client, course_id, True)["allowed_for_processing"] is True
        missing = client.patch(
            "/api/courses/999999", json={"allowed_for_processing": True}
        )
        assert missing.status_code == 404
        for invalid_id in ("0", str(2**63)):
            out_of_range = client.patch(
                f"/api/courses/{invalid_id}", json={"allowed_for_processing": True}
            )
            assert out_of_range.status_code == 422, invalid_id
        invalid = client.patch(f"/api/courses/{course_id}", json={})
        assert invalid.status_code == 422
