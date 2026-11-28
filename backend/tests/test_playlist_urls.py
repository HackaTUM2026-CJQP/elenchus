"""Signed playlist URLs from the extension (team decision, Joel's review of
PR #6): only TUM Live hosts are accepted, ingestion reads the recording with
them, later ingest calls refresh them, and they are never stored or logged.
Mock providers, TUM Live simulated."""

import logging
import subprocess
import threading
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from psycopg import Connection
from psycopg.rows import DictRow

from app.services import ingestion, providers, tum_live
from app.services.media_base import Keyframe, MediaError
from app.services.media_mock import MockMediaSource
from app.services.redaction import install_log_filter, redact
from app.services.tum_live import (
    PlaylistUrlError,
    ViewPlaylists,
    check_playlist_url,
    playlist_belongs_to,
    probe_playlist_duration,
)
from tests.helpers import (
    ITP_SLUG,
    SYNTHETIC_SILENCES,
    FakeTumLive,
    RecordingTranscriber,
    count,
    hls_playlists,
    lecture_row,
    playlist_url,
    stored_text,
    wait_until_idle,
    watch_55140,
)

SLUG = ITP_SLUG
STREAM = 55140
TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJ1c2VySUQiOjQyfQ.c2lnbmF0dXJl"


def viewer_url(kind: str, token: str = TOKEN) -> str:
    """A playlist URL as a signed-in student's /watch response has it."""
    return (
        f"https://edge.live.rbg.tum.de/vod/{STREAM}/STREAM_VERSION_{kind}/"
        f"playlist.m3u8?jwt={token}"
    )


def viewer_urls(
    token: str = TOKEN, kinds: tuple[str, ...] = ("COMBINED", "PRESENTATION", "CAMERA")
) -> dict[str, str]:
    return {kind.lower(): viewer_url(kind, token) for kind in kinds}


def ingest_body(**extra: Any) -> dict[str, Any]:
    """The extension's ingest request for lecture 55140."""
    return {
        "course_slug": SLUG,
        "tum_stream_id": STREAM,
        "title": "W10U05 Regular expressions",
        "silences": SYNTHETIC_SILENCES,
        **extra,
    }


class RecordingMediaSource(MockMediaSource):
    """The mock media source, recording the playlist each call was given.
    `hold_first_audio` makes the first audio extraction wait for `release`."""

    def __init__(
        self, *, hold_first_audio: bool = False, fail_for: str | None = None
    ) -> None:
        self.audio_urls: list[str] = []
        self.keyframe_urls: list[str] = []
        self.first_audio = threading.Event()
        self.release = threading.Event()
        if not hold_first_audio:
            self.release.set()
        self.fail_for = fail_for
        self._lock = threading.Lock()

    def extract_audio(
        self, playlist_url: str, start_sec: float, end_sec: float
    ) -> Path:
        with self._lock:
            self.audio_urls.append(playlist_url)
            first = len(self.audio_urls) == 1
        if first:
            self.first_audio.set()
            assert self.release.wait(10), "the test never released the first chunk"
        if self.fail_for is not None and self.fail_for in playlist_url:
            # ffmpeg quotes the URL it couldn't read, token included.
            raise MediaError(f"{playlist_url}: Server returned 403 Forbidden")
        return super().extract_audio(playlist_url, start_sec, end_sec)

    def extract_keyframes(
        self, playlist_url: str, start_sec: float, end_sec: float
    ) -> list[Keyframe]:
        with self._lock:
            self.keyframe_urls.append(playlist_url)
        return super().extract_keyframes(playlist_url, start_sec, end_sec)


@pytest.fixture
def media() -> RecordingMediaSource:
    source = RecordingMediaSource()
    providers.override_providers(media_source=source)
    return source


@pytest.fixture
def transcriber() -> RecordingTranscriber:
    recording = RecordingTranscriber()
    providers.override_providers(transcriber=recording)
    return recording


@pytest.fixture
def login_only(fake_tum_live: FakeTumLive) -> FakeTumLive:
    """55140 as a course that needs a login: TUM Live answers the backend's
    anonymous watch request with 403, but serves the student's playlists."""
    fake_tum_live.add_watch(SLUG, STREAM, {}, status=403)
    fake_tum_live.add_playlists(hls_playlists(viewer_url("COMBINED"), 7799.0))
    return fake_tum_live


def quiz_data(client: TestClient) -> dict[str, Any]:
    response = client.get(f"/api/lectures/{STREAM}/quiz-data")
    assert response.status_code == 200, response.text
    return response.json()


def assert_not_leaked(text: str, *tokens: str) -> None:
    assert "jwt" not in text.casefold()
    for token in (TOKEN, *tokens):
        assert token not in text


# Host allow-list


@pytest.mark.parametrize(
    "url",
    [
        viewer_url("COMBINED"),
        "https://live.rbg.tum.de/vod/1/playlist.m3u8?jwt=x",
        "https://tum.live/vod/1/playlist.m3u8",
        "https://stream.tum.live/vod/1/playlist.m3u8?jwt=x",
        "https://a.b.live.rbg.tum.de/playlist.m3u8",
        "HTTPS://EDGE.LIVE.RBG.TUM.DE/vod/1/playlist.m3u8",
        "https://edge.live.rbg.tum.de:443/vod/1/playlist.m3u8",
    ],
)
def test_tum_live_playlist_urls_are_accepted(url: str) -> None:
    assert check_playlist_url(url) == url


@pytest.mark.parametrize(
    "url",
    [
        "http://edge.live.rbg.tum.de/vod/1/playlist.m3u8?jwt=secret",
        "https://evil.example.com/playlist.m3u8?jwt=secret",
        "https://live.rbg.tum.de.evil.example/playlist.m3u8?jwt=secret",
        "https://evillive.rbg.tum.de/playlist.m3u8?jwt=secret",
        "https://rbg.tum.de/playlist.m3u8?jwt=secret",
        "https://www.tum.de/playlist.m3u8?jwt=secret",
        "https://faketum.live/playlist.m3u8?jwt=secret",
        "https://user:secret@edge.live.rbg.tum.de/playlist.m3u8",
        "https://edge.live.rbg.tum.de:8443/playlist.m3u8?jwt=secret",
        "ftp://edge.live.rbg.tum.de/playlist.m3u8?jwt=secret",
        "file:///etc/passwd?jwt=secret",
        "https://edge.live.rbg.tum.de/a b.m3u8?jwt=secret",
        "edge.live.rbg.tum.de/playlist.m3u8?jwt=secret",
        "https://[::1]/playlist.m3u8?jwt=secret",
        "",
        "https://edge.live.rbg.tum.de/" + "x" * 5000,
    ],
)
def test_other_urls_are_rejected_without_echoing_them(url: str) -> None:
    with pytest.raises(PlaylistUrlError) as caught:
        check_playlist_url(url)
    assert "secret" not in str(caught.value)


@pytest.mark.parametrize(
    "playlist_urls",
    [
        {"combined": "https://evil.example.com/playlist.m3u8?jwt=secret"},
        {"presentation": "http://edge.live.rbg.tum.de/p.m3u8?jwt=secret"},
        {"camera": ""},
        {"combined": 42},
        {"dash": viewer_url("COMBINED")},
        ["https://edge.live.rbg.tum.de/p.m3u8"],
    ],
)
def test_ingest_rejects_invalid_playlist_urls_with_422(
    client: TestClient,
    db: Connection[DictRow],
    fake_tum_live: FakeTumLive,
    playlist_urls: Any,
) -> None:
    response = client.post(
        "/api/lectures/ingest", json=ingest_body(playlist_urls=playlist_urls)
    )
    assert response.status_code == 422
    assert fake_tum_live.requests == []
    assert count(db, "SELECT count(*) FROM lectures") == 0


def test_view_playlists_pick_views_and_hide_urls() -> None:
    both = ViewPlaylists.of(
        {"COMBINED": viewer_url("COMBINED"), "PRESENTATION": viewer_url("PRESENTATION")}
    )
    assert both.audio_url() == viewer_url("COMBINED")
    assert both.slides_url() == viewer_url("PRESENTATION")
    combined_only = ViewPlaylists.of(
        {"COMBINED": viewer_url("COMBINED"), "CAMERA": None}
    )
    assert combined_only.kinds == ("COMBINED",)
    assert combined_only.slides_url() == viewer_url("COMBINED")
    camera_only = ViewPlaylists.of({"CAMERA": viewer_url("CAMERA"), "SPLIT": "x"})
    assert camera_only.kinds == ("CAMERA",)
    assert camera_only.audio_url() == viewer_url("CAMERA")
    assert camera_only.slides_url() is None
    assert not ViewPlaylists.of({})
    # The student's views win; the fallback only adds views they lack.
    anonymous = ViewPlaylists.of(
        {
            "COMBINED": "https://edge.live.rbg.tum.de/c?jwt=a",
            "CAMERA": "https://edge.live.rbg.tum.de/k?jwt=a",
        }
    )
    merged = both.over(anonymous)
    assert merged.audio_url() == viewer_url("COMBINED")
    assert merged.first("CAMERA") == "https://edge.live.rbg.tum.de/k?jwt=a"
    assert both.over(None) is both
    assert TOKEN not in repr(merged) and "jwt" not in repr(merged)


# Redaction


@pytest.mark.parametrize(
    "text",
    [
        f"{viewer_url('COMBINED')}: Server returned 403 Forbidden",
        f"Opening '{viewer_url('PRESENTATION')}' for reading",
        f"[hls @ 0x1] HTTP error 403 Forbidden (url={viewer_url('CAMERA')})",
        f"jwt={TOKEN}",
        f"segment.ts?foo=1&jwt={TOKEN}",
        f"https%3A%2F%2Fedge.live.rbg.tum.de%2Fp.m3u8%3Fjwt%3D{TOKEN}",
        f"the token {TOKEN} expired",
        str(
            subprocess.TimeoutExpired(
                ["ffmpeg", "-i", viewer_url("COMBINED"), "out.mp3"], 900
            )
        ),
    ],
)
def test_redact_removes_tokens(text: str) -> None:
    redacted = redact(text)
    assert TOKEN not in redacted
    assert "eyJ" not in redacted


def test_redact_keeps_the_rest_of_a_url_and_harmless_text() -> None:
    assert redact(viewer_url("COMBINED") + ": 403") == (
        f"https://edge.live.rbg.tum.de/vod/{STREAM}/STREAM_VERSION_COMBINED/"
        "playlist.m3u8?<redacted> 403"
    )
    plain = "ffmpeg failed: Invalid data found when processing input (1:02:03)"
    assert redact(plain) == plain


def test_httpx_request_logs_are_redacted(
    fake_tum_live: FakeTumLive, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    fake_tum_live.add_playlists(hls_playlists(viewer_url("COMBINED"), 600.0))
    assert probe_playlist_duration(viewer_url("COMBINED")) == pytest.approx(600.0)
    assert "playlist.m3u8?<redacted>" in caplog.text  # httpx did log the request
    assert_not_leaked(caplog.text)


def test_log_filter_is_installed_once() -> None:
    install_log_filter("httpx")
    install_log_filter("httpx")
    assert len(logging.getLogger("httpx").filters) == 1


# Ingestion


def test_ingestion_reads_the_recording_with_the_students_playlists(
    client: TestClient,
    db: Connection[DictRow],
    login_only: FakeTumLive,
    media: RecordingMediaSource,
    transcriber: RecordingTranscriber,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    response = client.post(
        "/api/lectures/ingest", json=ingest_body(playlist_urls=viewer_urls())
    )
    assert response.status_code == 202, response.text
    assert response.json()["status"] == "pending"
    wait_until_idle()

    data = quiz_data(client)
    assert data["status"] == "completed", data["error_message"]
    assert data["title"] == "W10U05 Regular expressions"
    # The length came from the student's playlist, the speech from the hints.
    assert data["duration_sec"] == 7799
    assert (data["speech_start_sec"], data["speech_end_sec"]) == (1535, 5787)
    assert data["questions"] and data["break_slots"]
    assert transcriber.chunk_starts == [1535, 3035, 4535]
    # Audio from COMBINED, slides from PRESENTATION, for every chunk.
    assert media.audio_urls == [viewer_url("COMBINED")] * 3
    assert media.keyframe_urls == [viewer_url("PRESENTATION")] * 3

    lecture = lecture_row(STREAM)
    assert lecture is not None
    assert lecture["lecture_url"] == f"https://live.rbg.tum.de/w/{SLUG}/{STREAM}"
    assert_not_leaked(stored_text(db))
    assert_not_leaked(caplog.text)
    assert "playlist.m3u8?<redacted>" in caplog.text  # the length probe
    # The URLs were held for the job only.
    assert not ingestion.holds_viewer_playlists(STREAM)


def test_slides_fall_back_to_the_combined_view(
    client: TestClient, login_only: FakeTumLive, media: RecordingMediaSource
) -> None:
    body = ingest_body(playlist_urls=viewer_urls(kinds=("COMBINED",)))
    assert client.post("/api/lectures/ingest", json=body).status_code == 202
    wait_until_idle()
    assert quiz_data(client)["status"] == "completed"
    assert media.audio_urls == [viewer_url("COMBINED")] * 3
    assert media.keyframe_urls == [viewer_url("COMBINED")] * 3


def test_students_views_take_precedence_over_the_anonymous_ones(
    client: TestClient, fake_tum_live: FakeTumLive, media: RecordingMediaSource
) -> None:
    fake_tum_live.add_watch(SLUG, STREAM, watch_55140())
    body = ingest_body(playlist_urls=viewer_urls(kinds=("PRESENTATION",)))
    assert client.post("/api/lectures/ingest", json=body).status_code == 202
    wait_until_idle()
    assert quiz_data(client)["status"] == "completed"
    # The student sent no combined view: its audio comes from the backend's
    # own anonymous watch request.
    assert media.audio_urls == [playlist_url(SLUG, STREAM, "COMBINED")] * 3
    assert media.keyframe_urls == [viewer_url("PRESENTATION")] * 3


def test_without_playlist_urls_the_anonymous_watch_response_is_used(
    client: TestClient, fake_tum_live: FakeTumLive, media: RecordingMediaSource
) -> None:
    fake_tum_live.add_watch(SLUG, STREAM, watch_55140())
    assert client.post("/api/lectures/ingest", json=ingest_body()).status_code == 202
    wait_until_idle()
    assert quiz_data(client)["status"] == "completed"
    assert media.audio_urls == [playlist_url(SLUG, STREAM, "COMBINED")] * 3
    assert media.keyframe_urls == [playlist_url(SLUG, STREAM, "PRESENTATION")] * 3


@pytest.mark.parametrize("playlist_urls", [None, {}, {"camera": None}])
def test_login_only_recording_without_playlists_fails_clearly_and_is_retried_with_them(
    client: TestClient,
    login_only: FakeTumLive,
    media: RecordingMediaSource,
    playlist_urls: dict[str, Any] | None,
) -> None:
    response = client.post(
        "/api/lectures/ingest", json=ingest_body(playlist_urls=playlist_urls)
    )
    assert response.status_code == 200
    assert response.json()["status"] == "failed"
    message = quiz_data(client)["error_message"]
    assert "not publicly accessible" in message
    assert "opens it on TUM Live with the extension" in message
    assert media.audio_urls == []

    retry = client.post(
        "/api/lectures/ingest", json=ingest_body(playlist_urls=viewer_urls())
    )
    assert retry.status_code == 202
    assert retry.json()["already_known"] is True
    wait_until_idle()
    assert quiz_data(client)["status"] == "completed"
    assert media.audio_urls == [viewer_url("COMBINED")] * 3


# Playlists of another recording (the approval is per course)


@pytest.mark.parametrize(
    ("path", "belongs"),
    [
        (f"/vod/{STREAM}/STREAM_VERSION_COMBINED/playlist.m3u8", True),
        (f"/vod/{SLUG}_2024_12_18_15_50COMB.mp4/playlist.m3u8", True),
        ("/vod/99999/STREAM_VERSION_COMBINED/playlist.m3u8", False),
        ("/vod/WiSe26Other_2026_01_01_10_00COMB.mp4/playlist.m3u8", False),
        (f"/vod/{SLUG}2024_12_18COMB.mp4/playlist.m3u8", False),
        (f"/vod/{STREAM}0/STREAM_VERSION_COMBINED/playlist.m3u8", False),
        (f"/hls/{STREAM}/playlist.m3u8", False),
        ("/vod/", False),
    ],
)
def test_playlist_belongs_to_its_stream_or_course(path: str, belongs: bool) -> None:
    url = f"https://edge.live.rbg.tum.de{path}?jwt={TOKEN}"
    assert playlist_belongs_to(url, SLUG, STREAM) is belongs


def other_recording(kind: str = "COMBINED") -> str:
    return (
        f"https://edge.live.rbg.tum.de/vod/99999/STREAM_VERSION_{kind}/"
        f"playlist.m3u8?jwt={TOKEN}"
    )


def test_playlists_of_another_recording_are_refused(
    client: TestClient,
    db: Connection[DictRow],
    login_only: FakeTumLive,
    media: RecordingMediaSource,
) -> None:
    # A login-only lecture of the approved course with another stream's audio.
    response = client.post(
        "/api/lectures/ingest",
        json=ingest_body(playlist_urls={"combined": other_recording()}),
    )
    assert response.status_code == 400
    assert "don't belong to this recording" in response.json()["detail"]
    assert TOKEN not in response.text
    assert count(db, "SELECT count(*) FROM lectures") == 0
    assert media.audio_urls == []


def test_a_known_lecture_refuses_playlists_of_another_recording(
    client: TestClient, fake_tum_live: FakeTumLive, media: RecordingMediaSource
) -> None:
    fake_tum_live.add_watch(SLUG, STREAM, watch_55140())
    assert client.post("/api/lectures/ingest", json=ingest_body()).status_code == 202
    wait_until_idle()
    mixed = viewer_urls(kinds=("COMBINED",)) | {"camera": other_recording("CAMERA")}
    response = client.post(
        "/api/lectures/ingest", json=ingest_body(playlist_urls=mixed)
    )
    assert response.status_code == 400
    assert not ingestion.holds_viewer_playlists(STREAM)


def test_a_later_ingest_call_refreshes_the_running_jobs_playlists(
    client: TestClient, login_only: FakeTumLive
) -> None:
    media = RecordingMediaSource(hold_first_audio=True)
    providers.override_providers(media_source=media)
    first = client.post(
        "/api/lectures/ingest", json=ingest_body(playlist_urls=viewer_urls("first"))
    )
    assert first.status_code == 202
    assert media.first_audio.wait(10)

    # A student opens the recording again, with freshly signed URLs.
    again = client.post(
        "/api/lectures/ingest", json=ingest_body(playlist_urls=viewer_urls("second"))
    )
    assert again.status_code == 200
    assert again.json()["already_known"] is True
    assert again.json()["status"] == "processing_first_chunk"
    media.release.set()
    wait_until_idle()

    assert quiz_data(client)["status"] == "completed"
    # Chunk 1 had already started with the first URLs; the rest use the new ones.
    assert media.audio_urls == [
        viewer_url("COMBINED", "first"),
        viewer_url("COMBINED", "second"),
        viewer_url("COMBINED", "second"),
    ]
    assert media.keyframe_urls[1:] == [viewer_url("PRESENTATION", "second")] * 2
    assert not ingestion.holds_viewer_playlists(STREAM)


def test_a_failed_lecture_restarts_with_fresh_playlists(
    client: TestClient,
    db: Connection[DictRow],
    login_only: FakeTumLive,
    transcriber: RecordingTranscriber,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    # TUM Live refuses the expired token in the middle of the lecture.
    media = RecordingMediaSource(fail_for="expired")
    providers.override_providers(media_source=media)
    client.post(
        "/api/lectures/ingest", json=ingest_body(playlist_urls=viewer_urls("expired"))
    )
    wait_until_idle()

    data = quiz_data(client)
    assert data["status"] == "failed"
    assert "Server returned 403 Forbidden" in data["error_message"]
    assert "playlist.m3u8?<redacted>" in data["error_message"]
    assert_not_leaked(data["error_message"], "expired")
    assert not ingestion.holds_viewer_playlists(STREAM)

    retry = client.post(
        "/api/lectures/ingest", json=ingest_body(playlist_urls=viewer_urls("fresh"))
    )
    assert retry.status_code == 202
    wait_until_idle()
    assert quiz_data(client)["status"] == "completed"
    assert media.audio_urls[-3:] == [viewer_url("COMBINED", "fresh")] * 3
    assert_not_leaked(stored_text(db), "expired", "fresh")
    assert_not_leaked(caplog.text, "expired", "fresh")


def test_playlists_older_than_their_token_lifetime_are_not_used(
    client: TestClient,
    login_only: FakeTumLive,
    media: RecordingMediaSource,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(ingestion, "PLAYLIST_URL_TTL_SEC", 0.0)
    response = client.post(
        "/api/lectures/ingest", json=ingest_body(playlist_urls=viewer_urls())
    )
    assert response.status_code == 202
    wait_until_idle()
    data = quiz_data(client)
    assert data["status"] == "failed"
    assert "not publicly accessible" in data["error_message"]
    assert media.audio_urls == []
    assert not ingestion.holds_viewer_playlists(STREAM)


def test_a_finished_lecture_does_not_keep_playlists(
    client: TestClient, login_only: FakeTumLive, media: RecordingMediaSource
) -> None:
    client.post("/api/lectures/ingest", json=ingest_body(playlist_urls=viewer_urls()))
    wait_until_idle()
    again = client.post(
        "/api/lectures/ingest", json=ingest_body(playlist_urls=viewer_urls("later"))
    )
    assert again.status_code == 200
    assert again.json()["status"] == "completed"
    assert not ingestion.holds_viewer_playlists(STREAM)
    assert media.audio_urls == [viewer_url("COMBINED")] * 3


def test_a_live_stream_is_not_processed_even_with_playlists(
    client: TestClient, fake_tum_live: FakeTumLive, media: RecordingMediaSource
) -> None:
    fake_tum_live.add_watch(SLUG, STREAM, watch_55140(live_now=True))
    response = client.post(
        "/api/lectures/ingest", json=ingest_body(playlist_urls=viewer_urls())
    )
    assert response.status_code == 200
    assert response.json()["status"] == "failed"
    assert "streamed live" in quiz_data(client)["error_message"]
    assert media.audio_urls == []
    assert not ingestion.holds_viewer_playlists(STREAM)


def test_tum_live_module_never_reprs_signed_urls() -> None:
    metadata = tum_live.parse_watch_response(
        watch_55140(), tum_live.LectureRef(SLUG, STREAM)
    )
    assert "signed-test-token" not in repr(metadata)
    assert "signed-test-token" not in repr(metadata.playlists)
