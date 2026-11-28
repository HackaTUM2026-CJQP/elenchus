"""TUM Live: lecture URL parsing, the watch endpoint (httpx mocked) and HLS
playlist probing."""

import httpx
import pytest

from app.services import tum_live
from app.services.timeline import Silence
from app.services.tum_live import (
    LectureRef,
    LectureUrlError,
    TumLiveAccessDeniedError,
    TumLiveNotFoundError,
    TumLiveUnavailableError,
    fetch_watch_metadata,
    parse_lecture_url,
    parse_watch_response,
    probe_playlist_duration,
)
from tests.helpers import (
    FakeTumLive,
    hls_playlists,
    playlist_url,
    watch_75078,
    watch_76593,
)

REF_76593 = LectureRef("950942542", 76593)


class TestParseLectureUrl:
    @pytest.mark.parametrize(
        "url",
        [
            "https://live.rbg.tum.de/w/950942542/76593",
            "https://live.rbg.tum.de/w/950942542/76593/",
            "https://live.rbg.tum.de/w/950942542/76593/PRES",
            "https://live.rbg.tum.de/w/950942542/76593?t=120",
            "https://live.rbg.tum.de/w/950942542/76593#chat",
            "http://live.rbg.tum.de/w/950942542/76593",
            "https://tum.live/w/950942542/76593",
            "https://LIVE.RBG.TUM.DE./w/950942542/76593",
            "https://live.rbg.tum.de:443/w/950942542/76593",
            "live.rbg.tum.de/w/950942542/76593",
            "  https://tum.live/w/950942542/76593  ",
        ],
    )
    def test_accepts_recording_urls(self, url: str) -> None:
        assert parse_lecture_url(url) == REF_76593

    def test_keeps_the_slug_as_written(self) -> None:
        ref = parse_lecture_url("https://live.rbg.tum.de/w/WiSe24ItP/54741")
        assert ref == LectureRef("WiSe24ItP", 54741)
        assert ref.lecture_url == "https://live.rbg.tum.de/w/WiSe24ItP/54741"

    @pytest.mark.parametrize(
        "url",
        [
            "https://evil.example.com/w/950942542/76593",
            "https://live.rbg.tum.de.evil.com/w/950942542/76593",
            "https://edge.live.rbg.tum.de/w/950942542/76593",
            "https://user:pass@live.rbg.tum.de/w/950942542/76593",
            "https://live.rbg.tum.de:8443/w/950942542/76593",
            "ftp://live.rbg.tum.de/w/950942542/76593",
        ],
    )
    def test_rejects_other_hosts(self, url: str) -> None:
        with pytest.raises(LectureUrlError, match="Only TUM Live recordings"):
            parse_lecture_url(url)

    @pytest.mark.parametrize(
        "url",
        [
            "",
            "https://live.rbg.tum.de/",
            "https://live.rbg.tum.de/w/950942542",
            "https://live.rbg.tum.de/w/950942542/abc",
            "https://live.rbg.tum.de/w/950942542/0",
            "https://live.rbg.tum.de/course/2026/W/950942542",
            "https://live.rbg.tum.de/w/../76593",
            "https://live.rbg.tum.de/w/950942542/76593/a/b",
            "https://live.rbg.tum.de/w/" + "x" * 3000 + "/1",
            "https://[::1/w/a/1",
            "javascript:alert(1)//live.rbg.tum.de/w/950942542/76593",
        ],
    )
    def test_rejects_non_recording_paths(self, url: str) -> None:
        with pytest.raises(LectureUrlError, match="Expected a TUM Live recording URL"):
            parse_lecture_url(url)


class TestFetchWatchMetadata:
    def test_parses_the_watch_response(self, fake_tum_live: FakeTumLive) -> None:
        fake_tum_live.add_watch("950942542", 76593, watch_76593())
        metadata = fetch_watch_metadata(REF_76593)

        assert metadata.title == "Lecture: Nov 24, 2026"
        assert metadata.course_name == "Introduction to Deep Learning (IN2346)"
        assert metadata.course_slug == "950942542"
        assert (metadata.tum_course_id, metadata.course_year, metadata.course_term) == (
            2469,
            2026,
            "W",
        )
        assert metadata.duration_sec == 7799
        assert metadata.silences == (
            Silence(0, 1535),
            Silence(2207, 2244),
            Silence(4839, 4869),
            Silence(5787, 7800),
        )
        assert metadata.view_kinds == ("COMBINED", "PRESENTATION", "CAMERA")
        assert metadata.audio_playlist_url() == playlist_url(
            "950942542", 76593, "COMBINED"
        )
        assert metadata.slides_playlist_url() == playlist_url(
            "950942542", 76593, "PRESENTATION"
        )
        assert metadata.unplayable_reason() is None
        # The signed playlist URLs never show up in logs or reprs.
        assert "signed-test-token" not in repr(metadata)

    def test_requests_the_slug_path_without_any_session(
        self, fake_tum_live: FakeTumLive
    ) -> None:
        fake_tum_live.add_watch("950942542", 76593, watch_76593())
        fetch_watch_metadata(REF_76593)
        (request,) = fake_tum_live.watch_requests()
        assert str(request.url) == (
            "https://live.rbg.tum.de/api/v2/streams/950942542/76593/watch"
        )
        assert "cookie" not in request.headers
        assert "authorization" not in request.headers
        assert request.headers["user-agent"] == tum_live.USER_AGENT
        assert request.headers["accept"] == "application/json"

    @pytest.mark.parametrize("status", [400, 404])
    def test_unknown_stream_or_wrong_slug(
        self, fake_tum_live: FakeTumLive, status: int
    ) -> None:
        fake_tum_live.add_watch("950942542", 76593, {"error": "x"}, status=status)
        with pytest.raises(
            TumLiveNotFoundError, match="has no recording 950942542/76593"
        ):
            fetch_watch_metadata(REF_76593)

    def test_wrong_slug_for_a_known_stream(self, fake_tum_live: FakeTumLive) -> None:
        fake_tum_live.add_watch("950942542", 76593, watch_76593())
        with pytest.raises(TumLiveNotFoundError):
            fetch_watch_metadata(LectureRef("other_course", 76593))

    @pytest.mark.parametrize("status", [401, 403])
    def test_private_recording(self, fake_tum_live: FakeTumLive, status: int) -> None:
        fake_tum_live.add_watch("950942542", 76593, {}, status=status)
        with pytest.raises(TumLiveAccessDeniedError, match="not publicly accessible"):
            fetch_watch_metadata(REF_76593)

    @pytest.mark.parametrize(
        ("answer", "message"),
        [
            ({"status": 500, "payload": {}}, "answered HTTP 500"),
            ({"status": 200, "content": b"<html>maintenance</html>"}, "unreadable"),
            ({"status": 200, "payload": [1, 2, 3]}, "unexpected response"),
            (
                {"error": httpx.ConnectTimeout("timed out")},
                r"could not be reached \(ConnectTimeout\)",
            ),
        ],
    )
    def test_unusable_answers(
        self, fake_tum_live: FakeTumLive, answer: dict, message: str
    ) -> None:
        fake_tum_live.add_watch(
            "950942542",
            76593,
            answer.get("payload"),
            status=answer.get("status", 200),
            content=answer.get("content"),
            error=answer.get("error"),
        )
        with pytest.raises(TumLiveUnavailableError, match=message):
            fetch_watch_metadata(REF_76593)

    def test_unknown_stream_by_default(self) -> None:
        with pytest.raises(TumLiveNotFoundError):
            fetch_watch_metadata(LectureRef("950942542", 1))

    def test_network_down(self, fake_tum_live: FakeTumLive) -> None:
        fake_tum_live.add_watch(
            "950942542", 76593, error=httpx.ConnectError("connection refused")
        )
        with pytest.raises(TumLiveUnavailableError, match="could not be reached"):
            fetch_watch_metadata(REF_76593)


class TestParseWatchResponse:
    def test_missing_fields_are_optional(self) -> None:
        metadata = parse_watch_response({}, REF_76593)
        assert metadata.course_slug == "950942542"
        assert metadata.tum_stream_id == 76593
        assert metadata.title is None and metadata.duration_sec is None
        assert metadata.silences == () and metadata.view_kinds == ()
        assert "no playable video" in (metadata.unplayable_reason() or "")

    def test_wrong_types_count_as_missing(self) -> None:
        data = {
            "stream": {
                "displayName": 42,
                "duration": "abc",
                "isPrivate": "yes",
                "id": True,
            },
            "course": ["not", "a", "mapping"],
            "silences": [
                {"start": 30, "end": 10},
                {"start": "40", "end": "100"},
                {"start": None, "end": 5},
                "junk",
                {"start": 0, "end": 20},
            ],
            "views": [
                {
                    "kind": "WATCH_VIEW_KIND_UNSPECIFIED",
                    "playlistUrl": "https://x/1.m3u8",
                },
                {
                    "kind": "WATCH_VIEW_KIND_COMBINED",
                    "playlistUrl": "http://insecure/1.m3u8",
                },
                {
                    "kind": "WATCH_VIEW_KIND_CAMERA",
                    "playlistUrl": "https://edge/cam.m3u8",
                },
                {
                    "kind": "WATCH_VIEW_KIND_CAMERA",
                    "playlistUrl": "https://edge/dup.m3u8",
                },
            ],
            "subtitleLanguages": ["en", 5, " "],
        }
        metadata = parse_watch_response(data, REF_76593)
        assert metadata.title is None
        assert metadata.duration_sec is None
        assert metadata.is_private is False
        assert metadata.tum_stream_id == 76593
        assert metadata.course_name is None
        # Only valid silences survive, sorted by start.
        assert metadata.silences == (Silence(0, 20), Silence(40, 100))
        assert dict(metadata.playlist_urls) == {"CAMERA": "https://edge/cam.m3u8"}
        assert metadata.subtitle_languages == ("en",)
        # A camera-only recording has audio but no slides.
        assert metadata.audio_playlist_url() == "https://edge/cam.m3u8"
        assert metadata.slides_playlist_url() is None

    def test_unplayable_reasons(self) -> None:
        private = parse_watch_response(watch_76593(is_private=True), REF_76593)
        assert "private" in (private.unplayable_reason() or "")
        live = parse_watch_response(watch_76593(live_now=True), REF_76593)
        assert "streamed live" in (live.unplayable_reason() or "")
        empty = parse_watch_response(watch_76593(views=()), REF_76593)
        assert "no playable video" in (empty.unplayable_reason() or "")

    def test_cut_offsets(self) -> None:
        data = watch_76593() | {"startOffset": 1500, "endOffset": 5800}
        metadata = parse_watch_response(data, REF_76593)
        assert (metadata.start_offset_sec, metadata.end_offset_sec) == (1500, 5800)
        assert parse_watch_response(watch_76593(), REF_76593).start_offset_sec is None


class TestProbePlaylistDuration:
    def test_sums_the_media_playlist_behind_a_master_playlist(
        self, fake_tum_live: FakeTumLive
    ) -> None:
        url = playlist_url("ilab_info", 75078, "COMBINED")
        fake_tum_live.add_playlists(hls_playlists(url, 7799.23))
        assert probe_playlist_duration(url) == pytest.approx(7799.23)

    def test_ilab_watch_response_has_no_duration(self) -> None:
        metadata = parse_watch_response(watch_75078(), LectureRef("ilab_info", 75078))
        assert metadata.duration_sec is None
        assert metadata.title == "Info Event"

    def test_still_growing_playlist_has_no_final_length(
        self, fake_tum_live: FakeTumLive
    ) -> None:
        url = playlist_url("ilab_info", 75078, "COMBINED")
        playlists = {
            key: text.replace("#EXT-X-ENDLIST\n", "")
            for key, text in hls_playlists(url, 600).items()
        }
        fake_tum_live.add_playlists(playlists)
        assert probe_playlist_duration(url) is None

    @pytest.mark.parametrize(
        "url",
        [
            "https://evil.example.com/playlist.m3u8",
            "http://edge.live.rbg.tum.de/vod/playlist.m3u8",
            "https://edge.live.rbg.tum.de/vod/{{quality}}/playlist.m3u8",
        ],
    )
    def test_never_fetches_outside_tum_live(
        self, fake_tum_live: FakeTumLive, url: str
    ) -> None:
        assert probe_playlist_duration(url) is None
        assert fake_tum_live.requests == []

    def test_errors_give_none(self, fake_tum_live: FakeTumLive) -> None:
        # Unregistered: the request fails like a network error.
        assert probe_playlist_duration(playlist_url("a", 1, "COMBINED")) is None
