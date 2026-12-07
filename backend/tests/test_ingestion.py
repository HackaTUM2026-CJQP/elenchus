"""Ingestion: the API, state transitions, failures and retries, idempotency
and duplicate-job protection. Mock providers, TUM Live simulated."""

import logging
import threading
from pathlib import Path
from typing import Any
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from psycopg import Connection
from psycopg.rows import DictRow

from app.services import ingestion, providers, tum_live
from app.services.ingestion import IngestHints
from app.services.media_base import MediaError, SpeechSpan
from app.services.media_mock import MockMediaSource
from app.services.timeline import Silence, SpeechBounds
from app.services.tum_live import LectureRef, ViewPlaylists, WatchMetadata
from tests.helpers import (
    ITP_COURSE_ID,
    ITP_COURSE_NAME,
    ITP_ERRORS_HLS_SEC,
    ITP_SLUG,
    SILENCES_54307,
    FailingMediaSource,
    FakeTumLive,
    RecordingTranscriber,
    SpyAI,
    count,
    hls_playlists,
    insert_lecture,
    lecture_row,
    playlist_url,
    stored_text,
    wait_until_idle,
    watch_54307,
    watch_55140,
)

URL_55140 = "https://live.rbg.tum.de/w/WiSe24ItP/55140"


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
def tum_55140(fake_tum_live: FakeTumLive) -> FakeTumLive:
    fake_tum_live.add_watch(ITP_SLUG, 55140, watch_55140())
    return fake_tum_live


class UrlQuotingMediaSource(MockMediaSource):
    def extract_audio(
        self, playlist_url: str, start_sec: float, end_sec: float
    ) -> Path:
        raise MediaError(f"{playlist_url}: Server returned 403 Forbidden")


class SpeakingMediaSource(MockMediaSource):
    """The mock media source, hearing speech in `[speech_from, speech_until)`
    (the mock hears none) and recording each range checked for speech."""

    def __init__(
        self, speech_from: float, speech_until: float, *, fail: bool = False
    ) -> None:
        self.speech = (speech_from, speech_until)
        self.fail = fail
        self.checked: list[tuple[float, float]] = []

    def find_speech(
        self, playlist_url: str, start_sec: float, end_sec: float
    ) -> list[SpeechSpan]:
        self.checked.append((start_sec, end_sec))
        if self.fail:
            raise MediaError("ffmpeg timed out while extracting the audio.")
        start, end = max(start_sec, self.speech[0]), min(end_sec, self.speech[1])
        return [SpeechSpan(start, end)] if start < end else []


def quiz_data(client: TestClient, stream: int = 55140) -> dict[str, Any]:
    response = client.get(f"/api/lectures/{stream}/quiz-data")
    assert response.status_code == 200, response.text
    return response.json()


class TestDeadAir:
    def test_speech_in_tum_lives_dead_air_is_processed(
        self,
        client: TestClient,
        tum_55140: FakeTumLive,
        transcriber: RecordingTranscriber,
    ) -> None:
        # TUM Live reports 0-1535 and 5787-7800 silent; there is speech in
        # 1000-6000.
        media = SpeakingMediaSource(1000, 6000)
        providers.override_providers(media_source=media)
        response = client.post("/api/lectures/ingest", json={"lecture_url": URL_55140})
        assert response.status_code == 202, response.text
        wait_until_idle()

        # Checked once, before chunk 1: the leading dead air forwards up to
        # the first piece with speech, the trailing one backwards.
        assert media.checked == [
            (0, 300),
            (300, 600),
            (600, 900),
            (900, 1200),
            (7587, 7799),
            (7287, 7587),
            (6987, 7287),
            (6687, 6987),
            (6387, 6687),
            (6087, 6387),
            (5787, 6087),
        ]
        assert transcriber.calls[0].chunk_start_sec == 1000
        data = quiz_data(client)
        assert data["status"] == "completed"
        assert (data["speech_start_sec"], data["speech_end_sec"]) == (1000, 6000)
        assert data["processed_until_sec"] == 6000

    def test_dead_air_without_speech_is_skipped(
        self, client: TestClient, tum_55140: FakeTumLive
    ) -> None:
        media = SpeakingMediaSource(0, 0)
        providers.override_providers(media_source=media)
        client.post("/api/lectures/ingest", json={"lecture_url": URL_55140})
        wait_until_idle()

        assert len(media.checked) == 5 + 7  # every piece of both stretches
        data = quiz_data(client)
        assert data["status"] == "completed"
        assert (data["speech_start_sec"], data["speech_end_sec"]) == (1535, 5787)

    def test_a_failed_check_fails_the_lecture_and_a_retry_checks_again(
        self, client: TestClient, tum_55140: FakeTumLive
    ) -> None:
        # The network went away: TUM Live's word must not settle the bounds.
        media = SpeakingMediaSource(1000, 6000, fail=True)
        providers.override_providers(media_source=media)
        client.post("/api/lectures/ingest", json={"lecture_url": URL_55140})
        wait_until_idle()

        data = quiz_data(client)
        assert data["status"] == "failed"
        assert "ffmpeg timed out" in data["error_message"]
        assert media.checked == [(0, 300)]

        media.fail = False
        client.post("/api/lectures/ingest", json={"lecture_url": URL_55140})
        wait_until_idle()
        data = quiz_data(client)
        assert data["status"] == "completed"
        assert (data["speech_start_sec"], data["speech_end_sec"]) == (1000, 6000)

    def test_leading_dead_air_is_kept_once_a_chunk_is_processed(
        self, client: TestClient
    ) -> None:
        media = SpeakingMediaSource(0, 7799)
        providers.override_providers(media_source=media)
        lecture = {
            "id": uuid4(),
            "tum_stream_id": 55140,
            "processed_until_sec": 3035,
            "speech_start_sec": 1000,  # where chunk 1 started, after a check
        }
        playlists = ViewPlaylists.of(
            {"COMBINED": playlist_url(ITP_SLUG, 55140, "COMBINED")}
        )

        bounds = ingestion._check_dead_air(
            lecture,
            playlists,
            reported=SpeechBounds(1535, 5787),
            cut=SpeechBounds(0, 7799),
        )
        # The stored start stays; only the trailing dead air is checked.
        assert bounds == SpeechBounds(1000, 7799)
        assert media.checked == [(7587, 7799)]

    def test_importing_a_failed_lecture_again_keeps_its_checked_start(
        self, client: TestClient, tum_55140: FakeTumLive, db: Connection[DictRow]
    ) -> None:
        # Chunk 1 ran from 16:40, found in TUM Live's dead air (0-25:35);
        # then the lecture failed (the server restarted, say).
        insert_lecture(
            db,
            55140,
            slug=ITP_SLUG,
            title="W10U05 Regular expressions",
            status="failed",
            duration_sec=7799,
            speech=(1000, 5787),
            processed_until_sec=2500,
            silences=[{"start": 0, "end": 1535}],
        )
        db.commit()
        media = SpeakingMediaSource(1000, 6000)
        providers.override_providers(media_source=media)
        client.post("/api/lectures/ingest", json={"lecture_url": URL_55140})
        wait_until_idle()

        data = quiz_data(client)
        assert data["status"] == "completed"
        assert (data["speech_start_sec"], data["speech_end_sec"]) == (1000, 6000)
        assert all(start >= 5787 for start, _ in media.checked)


class TestStateTransitions:
    def test_chunk_one_is_finished_first_then_the_lecture_completes(
        self,
        client: TestClient,
        tum_55140: FakeTumLive,
        transcriber: RecordingTranscriber,
        db: Connection[DictRow],
    ) -> None:
        response = client.post("/api/lectures/ingest", json={"lecture_url": URL_55140})
        assert response.status_code == 202, response.text
        body = response.json()
        assert body["tum_stream_id"] == 55140
        assert body["status"] == "pending"
        assert body["already_known"] is False
        assert body["processed_until_sec"] == 0

        wait_until_idle()
        calls = transcriber.calls
        assert [c.chunk_start_sec for c in calls] == [1535, 3035, 4535]
        # Chunk 1: detect the language while the lecture is being processed.
        assert calls[0].language is None
        assert (calls[0].status, calls[0].processed_until_sec) == (
            "processing_first_chunk",
            0,
        )
        assert calls[0].questions_before == 0
        # Later chunks start only after chunk 1 was committed completely.
        for call, done in zip(calls[1:], (3035, 4535)):
            assert call.status == "first_chunk_ready"
            assert call.processed_until_sec == done
            assert call.language == call.detected_language
            assert call.questions_before > 0

        data = quiz_data(client)
        assert data["status"] == "completed"
        assert data["error_message"] is None
        assert data["processed_until_sec"] == 5787
        assert (data["speech_start_sec"], data["speech_end_sec"]) == (1535, 5787)
        assert data["duration_sec"] == 7799
        assert data["title"] == "W10U05 Regular expressions"
        slots = [slot["timestamp_sec"] for slot in data["break_slots"]]
        assert slots == sorted(slots) and len(slots) >= 5
        assert all(1535 + 90 < t <= 5787 for t in slots)
        # No break slot inside TUM Live's silences except right at their start.
        for start, end in ((2207, 2244), (4839, 4869)):
            assert not any(start + 1.5 < t < end for t in slots)
        answers = [q["answer_timestamp_sec"] for q in data["questions"]]
        assert answers == sorted(answers) and len(answers) >= 6
        assert all(1535 <= t <= 5787 for t in answers)
        assert all(q["source"] == "ai" for q in data["questions"])

        lecture = lecture_row(55140)
        assert lecture is not None
        assert lecture["silences_json"][0] == {"start": 0.0, "end": 1535.0}
        segments = count(
            db,
            "SELECT count(*) FROM transcript_segments WHERE lecture_id = %s",
            lecture["id"],
        )
        assert segments > 0
        course = db.execute("SELECT * FROM courses").fetchone()
        assert course is not None
        assert (course["tum_course_id"], course["slug"], course["name"]) == (
            ITP_COURSE_ID,
            ITP_SLUG,
            ITP_COURSE_NAME,
        )

    def test_ai_failure_marks_the_lecture_failed_and_a_retry_resumes(
        self,
        client: TestClient,
        tum_55140: FakeTumLive,
        transcriber: RecordingTranscriber,
        ai: SpyAI,
        db: Connection[DictRow],
    ) -> None:
        ai.fail_plan_at_sec = 3035
        assert (
            client.post(
                "/api/lectures/ingest", json={"lecture_url": URL_55140}
            ).status_code
            == 202
        )
        wait_until_idle()

        data = quiz_data(client)
        assert data["status"] == "failed"
        assert data["processed_until_sec"] == 3035
        assert "Bedrock is unavailable right now (test)." in data["error_message"]
        assert "Processed up to 50:35" in data["error_message"]
        # Chunk 1's questions stay available to students.
        assert data["questions"]
        assert all(q["answer_timestamp_sec"] <= 3035 for q in data["questions"])
        # Chunk 2's transcript was stored before the AI step failed.
        lecture_id = data["lecture_id"]
        stored = count(
            db,
            "SELECT count(*) FROM transcript_segments WHERE lecture_id = %s "
            "AND start_sec >= 3035",
            lecture_id,
        )
        assert stored > 0

        ai.fail_plan_at_sec = None
        retry = client.post("/api/lectures/ingest", json={"lecture_url": URL_55140})
        assert retry.status_code == 202
        assert retry.json()["already_known"] is True
        wait_until_idle()

        assert quiz_data(client)["status"] == "completed"
        # Never transcribed twice: chunk 2 reused its stored transcript.
        assert transcriber.chunk_starts == [1535, 3035, 4535]
        assert [c.chunk_start_sec for c in ai.plan_contexts] == [1535, 3035, 3035, 4535]

    def test_media_failure_in_chunk_one(
        self, client: TestClient, tum_55140: FakeTumLive
    ) -> None:
        providers.override_providers(media_source=FailingMediaSource())
        assert (
            client.post(
                "/api/lectures/ingest", json={"lecture_url": URL_55140}
            ).status_code
            == 202
        )
        wait_until_idle()
        data = quiz_data(client)
        assert data["status"] == "failed"
        assert data["error_message"] == "ffmpeg could not read the recording (test)."
        assert data["processed_until_sec"] == 0
        assert data["questions"] == [] and data["break_slots"] == []

    def test_recording_removed_after_import(
        self,
        client: TestClient,
        tum_55140: FakeTumLive,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        # TUM Live stops offering views between the import and the processing.
        original = tum_live.fetch_watch_metadata
        calls = 0

        def fetch(ref: LectureRef) -> WatchMetadata:
            nonlocal calls
            calls += 1
            if calls == 2:
                tum_55140.add_watch(ITP_SLUG, 55140, watch_55140(views=()))
            return original(ref)

        monkeypatch.setattr(tum_live, "fetch_watch_metadata", fetch)
        client.post("/api/lectures/ingest", json={"lecture_url": URL_55140})
        wait_until_idle()
        data = quiz_data(client)
        assert data["status"] == "failed"
        assert "no playable video" in data["error_message"]

    def test_signed_playlist_urls_are_never_stored_or_logged(
        self,
        client: TestClient,
        tum_55140: FakeTumLive,
        db: Connection[DictRow],
        caplog: pytest.LogCaptureFixture,
    ) -> None:
        # ffmpeg errors quote the URL they could not read, token included.
        providers.override_providers(media_source=UrlQuotingMediaSource())
        caplog.set_level(logging.DEBUG)
        assert (
            client.post(
                "/api/lectures/ingest", json={"lecture_url": URL_55140}
            ).status_code
            == 202
        )
        wait_until_idle()

        data = quiz_data(client)
        assert data["status"] == "failed"
        assert (
            "https://edge.live.rbg.tum.de/vod/55140/STREAM_VERSION_COMBINED/"
            in data["error_message"]
        )
        assert "?<redacted>" in data["error_message"]
        for leaked in ("signed-test-token", "jwt="):
            assert leaked not in data["error_message"]
            assert leaked not in stored_text(db)
            assert leaked not in caplog.text
        assert "Stream 55140" in caplog.text  # the failure itself was logged

    def test_unfinished_lectures_resume_on_start(
        self,
        db: Connection[DictRow],
        tum_55140: FakeTumLive,
        transcriber: RecordingTranscriber,
    ) -> None:
        ingestion.stop()
        insert_lecture(
            db,
            55140,
            slug=ITP_SLUG,
            status="processing_first_chunk",
            duration_sec=7799,
            speech=(1535, 5787),
        )
        ingestion.start()
        wait_until_idle()
        lecture = lecture_row(55140)
        assert lecture is not None and lecture["status"] == "completed"
        assert transcriber.chunk_starts == [1535, 3035, 4535]


class TestIngestRequests:
    def test_known_lecture_is_returned_and_never_processed_again(
        self,
        client: TestClient,
        tum_55140: FakeTumLive,
        transcriber: RecordingTranscriber,
    ) -> None:
        first = client.post("/api/lectures/ingest", json={"lecture_url": URL_55140})
        wait_until_idle()
        again = client.post(
            "/api/lectures/ingest",
            json={"course_slug": ITP_SLUG, "tum_stream_id": 55140},
        )
        assert again.status_code == 200
        assert again.json() == {
            "lecture_id": first.json()["lecture_id"],
            "tum_stream_id": 55140,
            "status": "completed",
            "processed_until_sec": 5787,
            "already_known": True,
        }
        wait_until_idle()
        assert len(transcriber.calls) == 3

    def test_extension_request_with_hints_and_playlist_duration(
        self,
        client: TestClient,
        fake_tum_live: FakeTumLive,
        transcriber: RecordingTranscriber,
    ) -> None:
        fake_tum_live.add_watch(ITP_SLUG, 54307, watch_54307())
        fake_tum_live.add_playlists(
            hls_playlists(playlist_url(ITP_SLUG, 54307, "COMBINED"), ITP_ERRORS_HLS_SEC)
        )
        response = client.post(
            "/api/lectures/ingest",
            json={
                "course_slug": ITP_SLUG,
                "tum_stream_id": 54307,
                "title": "Ignored: TUM Live has a title",
                "duration_sec": 2000,
                "silences": SILENCES_54307,
            },
        )
        assert response.status_code == 202
        lecture = lecture_row(54307)
        assert lecture is not None
        assert lecture["title"] == "W06U04 Error handling"
        wait_until_idle()

        data = quiz_data(client, 54307)
        assert data["status"] == "completed"
        # The client's 2000 s was only a fallback: the backend measured the
        # recording from its own playlist request. The unit has no dead air.
        assert data["duration_sec"] == 2628
        assert (data["speech_start_sec"], data["speech_end_sec"]) == (0, 2628)
        assert transcriber.chunk_starts == [0, 1500]

    def test_private_recording_is_stored_as_failed_without_a_job(
        self,
        client: TestClient,
        fake_tum_live: FakeTumLive,
        transcriber: RecordingTranscriber,
    ) -> None:
        fake_tum_live.add_watch(ITP_SLUG, 55140, {}, status=403)
        response = client.post(
            "/api/lectures/ingest",
            json={"lecture_url": URL_55140, "title": "Lecture title from the page"},
        )
        assert response.status_code == 200
        body = response.json()
        assert body["status"] == "failed" and body["already_known"] is False
        wait_until_idle()
        assert transcriber.calls == []
        data = quiz_data(client)
        assert "not publicly accessible" in data["error_message"]
        assert data["title"] == "Lecture title from the page"

        # Once public, a new ingest call retries it.
        fake_tum_live.add_watch(ITP_SLUG, 55140, watch_55140())
        retry = client.post("/api/lectures/ingest", json={"lecture_url": URL_55140})
        assert retry.status_code == 202
        assert retry.json()["already_known"] is True
        wait_until_idle()
        assert quiz_data(client)["status"] == "completed"

    def test_private_flag_in_the_watch_response(
        self, client: TestClient, fake_tum_live: FakeTumLive
    ) -> None:
        fake_tum_live.add_watch(ITP_SLUG, 55140, watch_55140(is_private=True))
        response = client.post("/api/lectures/ingest", json={"lecture_url": URL_55140})
        assert response.status_code == 200
        assert response.json()["status"] == "failed"
        assert "private" in quiz_data(client)["error_message"]

    def test_unknown_stream_is_404_and_nothing_is_stored(
        self, client: TestClient, db: Connection[DictRow]
    ) -> None:
        response = client.post(
            "/api/lectures/ingest", json={"course_slug": "nope", "tum_stream_id": 999}
        )
        assert response.status_code == 404
        assert "has no recording nope/999" in response.json()["detail"]
        assert count(db, "SELECT count(*) FROM lectures") == 0
        # Only the approved course's row, which every test starts with.
        assert count(db, "SELECT count(*) FROM courses") == 1

    @pytest.mark.parametrize(
        "answer",
        [{"status": 503}, {"error": httpx.ConnectError("connection refused")}],
    )
    def test_tum_live_unavailable_is_502(
        self,
        client: TestClient,
        fake_tum_live: FakeTumLive,
        db: Connection[DictRow],
        answer: dict[str, Any],
    ) -> None:
        fake_tum_live.add_watch(
            ITP_SLUG,
            55140,
            {},
            status=answer.get("status", 200),
            error=answer.get("error"),
        )
        response = client.post("/api/lectures/ingest", json={"lecture_url": URL_55140})
        assert response.status_code == 502
        assert count(db, "SELECT count(*) FROM lectures") == 0

    @pytest.mark.parametrize(
        "body",
        [
            {"lecture_url": URL_55140, "playlistUrl": "https://edge/x.m3u8?jwt=secret"},
            {"lecture_url": URL_55140, "cookies": "session=abc"},
            {
                "lecture_url": URL_55140,
                "course_slug": ITP_SLUG,
                "tum_stream_id": 55140,
            },
            {"course_slug": ITP_SLUG},
            {"tum_stream_id": 55140},
            {},
            {"course_slug": "../etc", "tum_stream_id": 1},
            {"course_slug": ITP_SLUG, "tum_stream_id": 0},
            {"course_slug": ITP_SLUG, "tum_stream_id": 2**53},
            {"lecture_url": URL_55140, "silences": [{"start": 10, "end": 5}]},
        ],
    )
    def test_invalid_requests_are_422(
        self, client: TestClient, db: Connection[DictRow], body: dict[str, Any]
    ) -> None:
        assert client.post("/api/lectures/ingest", json=body).status_code == 422
        assert count(db, "SELECT count(*) FROM lectures") == 0

    @pytest.mark.parametrize(
        "url",
        ["https://evil.example.com/w/WiSe24ItP/55140", "https://live.rbg.tum.de/w/x"],
    )
    def test_non_tum_live_urls_are_400(
        self, client: TestClient, fake_tum_live: FakeTumLive, url: str
    ) -> None:
        response = client.post("/api/lectures/ingest", json={"lecture_url": url})
        assert response.status_code == 400
        assert "TUM Live" in response.json()["detail"]
        assert fake_tum_live.requests == []

    def test_wrong_course_slug_for_a_known_lecture_is_404(
        self, client: TestClient, tum_55140: FakeTumLive
    ) -> None:
        client.post("/api/lectures/ingest", json={"lecture_url": URL_55140})
        wait_until_idle()
        response = client.post(
            "/api/lectures/ingest",
            json={"course_slug": "other", "tum_stream_id": 55140},
        )
        assert response.status_code == 404

    def test_lecture_list_shows_the_import(
        self, client: TestClient, tum_55140: FakeTumLive
    ) -> None:
        client.post("/api/lectures/ingest", json={"lecture_url": URL_55140})
        wait_until_idle()
        (lecture,) = client.get("/api/lectures").json()
        assert lecture["tum_stream_id"] == 55140
        assert lecture["lecture_url"] == URL_55140
        assert lecture["course"]["slug"] == ITP_SLUG
        assert lecture["status"] == "completed"
        assert lecture["question_count"] == lecture["active_question_count"] > 0
        assert lecture["total_attempts"] == 0 and lecture["avg_accuracy"] is None


class TestDuplicateJobs:
    def test_concurrent_ingest_calls_start_exactly_one_job(
        self,
        db: Connection[DictRow],
        tum_55140: FakeTumLive,
        transcriber: RecordingTranscriber,
    ) -> None:
        transcriber.delay_sec = 0.2
        callers = 8
        barrier = threading.Barrier(callers)
        outcomes: list[ingestion.IngestOutcome] = []
        errors: list[BaseException] = []
        lock = threading.Lock()

        def call() -> None:
            barrier.wait()
            try:
                outcome = ingestion.ingest(LectureRef(ITP_SLUG, 55140))
            except BaseException as error:  # noqa: BLE001 - reported below
                with lock:
                    errors.append(error)
                return
            with lock:
                outcomes.append(outcome)

        threads = [threading.Thread(target=call) for _ in range(callers)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=30)
        assert errors == []
        assert len(outcomes) == callers
        assert sum(outcome.started for outcome in outcomes) == 1
        assert len({outcome.lecture_id for outcome in outcomes}) == 1
        assert sum(not outcome.already_known for outcome in outcomes) == 1

        wait_until_idle()
        assert transcriber.chunk_starts == [1535, 3035, 4535]
        assert count(db, "SELECT count(*) FROM lectures") == 1
        assert count(db, "SELECT count(*) FROM courses") == 1
        # Every chunk's questions were stored once.
        texts = db.execute("SELECT question_text FROM questions").fetchall()
        assert len(texts) == len({row["question_text"] for row in texts})

    def test_resubmitting_a_running_lecture_does_not_duplicate_work(
        self,
        db: Connection[DictRow],
        tum_55140: FakeTumLive,
        transcriber: RecordingTranscriber,
    ) -> None:
        transcriber.delay_sec = 0.2
        outcome = ingestion.ingest(LectureRef(ITP_SLUG, 55140))
        assert outcome.started
        assert ingestion.is_active(55140)
        # Startup resumption racing with the running job.
        assert ingestion.resume_unfinished_lectures() == 1
        wait_until_idle()
        assert transcriber.chunk_starts == [1535, 3035, 4535]
        assert count(db, "SELECT count(*) FROM break_slots") == len(
            {
                row["timestamp_sec"]
                for row in db.execute(
                    "SELECT timestamp_sec FROM break_slots"
                ).fetchall()
            }
        )

    def test_ingest_hints_are_used_when_tum_live_has_no_metadata(
        self, db: Connection[DictRow], fake_tum_live: FakeTumLive
    ) -> None:
        fake_tum_live.add_watch(ITP_SLUG, 54307, {}, status=401)
        outcome = ingestion.ingest(
            LectureRef(ITP_SLUG, 54307),
            IngestHints(
                title="W06U04 Error handling",
                duration_sec=2628,
                silences=(Silence(0, 263),),
            ),
        )
        assert outcome.status == "failed" and not outcome.started
        lecture = lecture_row(54307)
        assert lecture is not None
        assert (
            lecture["title"],
            lecture["duration_sec"],
            lecture["speech_start_sec"],
        ) == (
            "W06U04 Error handling",
            2628,
            263,
        )
