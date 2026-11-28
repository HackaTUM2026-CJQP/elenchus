"""TUM Live: lecture URL parsing, the watch endpoint and playlist URLs.

The backend asks TUM Live's watch endpoint without any session: no cookies, no
student data, only the course slug and stream ID. That answers for public
recordings only. For courses that need a login, the extension sends the signed
`playlistUrl` of each view from the student's own watch response (team
decision, see `.agents/skills/tum-live`). Signed playlist URLs, from either
source, are used in memory only: never stored, logged unredacted or returned.

Only `live.rbg.tum.de` and `tum.live` lecture URLs are accepted, and only
the slug and stream ID are taken from them: every API request goes to
`settings.tum_live_base_url`. Playlist URLs from clients must be https URLs
on `live.rbg.tum.de`, `tum.live` or their subdomains, so a client can't
make the backend fetch anything else.
"""

import logging
import math
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Any
from urllib.parse import quote, urljoin, urlsplit

import httpx

from app.config import settings
from app.services.redaction import install_log_filter
from app.services.timeline import Section, Silence

logger = logging.getLogger(__name__)

LECTURE_URL_HOSTS = frozenset({"live.rbg.tum.de", "tum.live"})
# Where TUM Live serves HLS playlists: these hosts and their subdomains
# (edge.live.rbg.tum.de and friends).
PLAYLIST_HOSTS = frozenset({"live.rbg.tum.de", "tum.live"})
PLAYLIST_HOST_SUFFIXES = tuple(f".{host}" for host in sorted(PLAYLIST_HOSTS))
MAX_PLAYLIST_URL_LENGTH = 4096

# A generic client name: no personal data, no contact address.
USER_AGENT = "tumlive-active-recall-backend/1.0"

SLUG_PATTERN = r"[A-Za-z0-9][A-Za-z0-9_-]{0,127}"
_WATCH_PATH_RE = re.compile(
    rf"^/w/(?P<slug>{SLUG_PATTERN})/(?P<stream_id>[0-9]{{1,18}})"
    r"(?:/(?P<version>[A-Za-z0-9_-]{1,32}))?/?$"
)
_EXTINF_RE = re.compile(r"^#EXTINF:\s*([0-9]+(?:\.[0-9]+)?)", re.MULTILINE)

MAX_WATCH_RESPONSE_BYTES = 2_000_000
MAX_SECTION_TITLE_CHARS = 200
MAX_PLAYLIST_BYTES = 5_000_000

# View kinds, without TUM Live's WATCH_VIEW_KIND_ prefix.
PRESENTATION = "PRESENTATION"
COMBINED = "COMBINED"
CAMERA = "CAMERA"
VIEW_KINDS = (COMBINED, PRESENTATION, CAMERA)

# httpx logs every request URL (signed playlists included) at INFO level.
install_log_filter("httpx")


class LectureUrlError(ValueError):
    """Not a TUM Live recording URL (the message says what is expected)."""


class TumLiveError(Exception):
    """TUM Live could not provide the stream; the message is user-facing."""


class TumLiveNotFoundError(TumLiveError):
    """The stream doesn't exist or the slug isn't its course's (HTTP 400/404)."""


class TumLiveAccessDeniedError(TumLiveError):
    """The recording isn't public (HTTP 401/403)."""


class TumLiveUnavailableError(TumLiveError):
    """TUM Live couldn't be reached or answered something unusable."""


class PlaylistUrlError(ValueError):
    """Not an https playlist URL on a TUM Live host. The message never
    contains the URL, which may carry a token."""


@dataclass(frozen=True, slots=True)
class LectureRef:
    """A recording as addressed in TUM Live's URLs: `/w/<course_slug>/<id>`."""

    course_slug: str
    tum_stream_id: int

    @property
    def lecture_url(self) -> str:
        """The canonical watch page URL."""
        return f"{settings.tum_live_base_url}/w/{self.course_slug}/{self.tum_stream_id}"


# How a recording that needs a login gets processed.
VIEWER_ACCESS_HINT = (
    "It is processed as soon as a student who may watch it opens it on TUM Live "
    "with the extension installed, which shares the recording's temporary "
    "playlist links with the backend."
)


def parse_lecture_url(url: str) -> LectureRef:
    """Parse `https://live.rbg.tum.de/w/<slug>/<streamId>[/<version>]` (or
    `tum.live`), with an optional query or fragment and an optional scheme.

    Raises `LectureUrlError` for anything else.
    """
    expected = (
        "Expected a TUM Live recording URL such as "
        "https://live.rbg.tum.de/w/<course>/<streamId>."
    )
    text = url.strip()
    if not text or len(text) > 2048:
        raise LectureUrlError(expected)
    if "://" not in text:
        text = f"https://{text}"
    try:
        parts = urlsplit(text)
        port = parts.port
    except ValueError as error:
        raise LectureUrlError(expected) from error
    host = (parts.hostname or "").lower().rstrip(".")
    if (
        parts.scheme.lower() not in ("http", "https")
        or host not in LECTURE_URL_HOSTS
        or port not in (None, 80, 443)
        or parts.username is not None
        or parts.password is not None
    ):
        raise LectureUrlError(
            "Only TUM Live recordings (live.rbg.tum.de or tum.live) are supported. "
            + expected
        )
    match = _WATCH_PATH_RE.match(parts.path)
    if match is None:
        raise LectureUrlError(expected)
    stream_id = int(match["stream_id"])
    if stream_id <= 0:
        raise LectureUrlError(expected)
    return LectureRef(course_slug=match["slug"], tum_stream_id=stream_id)


def check_playlist_url(url: str) -> str:
    """`url` if it is an https URL on `live.rbg.tum.de`, `tum.live` or a
    subdomain of either (default port, no user info), else
    `PlaylistUrlError`."""
    if not url or len(url) > MAX_PLAYLIST_URL_LENGTH:
        raise PlaylistUrlError(
            f"A playlist URL must be 1 to {MAX_PLAYLIST_URL_LENGTH} characters long."
        )
    if any(character.isspace() or ord(character) < 32 for character in url):
        raise PlaylistUrlError("A playlist URL must not contain whitespace.")
    if not is_tum_live_media_url(url):
        raise PlaylistUrlError(
            "Playlist URLs must be https URLs on live.rbg.tum.de, tum.live or one "
            "of their subdomains."
        )
    return url


def is_tum_live_media_url(url: str) -> bool:
    """Whether `url` is an https URL on a TUM Live host (see
    `check_playlist_url`)."""
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError:
        return False
    host = (parts.hostname or "").lower()
    return (
        parts.scheme.lower() == "https"
        and (host in PLAYLIST_HOSTS or host.endswith(PLAYLIST_HOST_SUFFIXES))
        and port in (None, 443)
        and parts.username is None
        and parts.password is None
    )


def playlist_belongs_to(url: str, course_slug: str, tum_stream_id: int) -> bool:
    """Whether a signed recording playlist is one of this stream's (path
    `/vod/<stream ID>/...`) or one of this course's (older recordings:
    `/vod/<course slug>_<date><view>.mp4/...`). TUM Live signs the path, so a
    playlist of another stream or course fails this check."""
    try:
        segments = urlsplit(url).path.split("/")
    except ValueError:
        return False
    if len(segments) < 4 or segments[0] != "" or segments[1] != "vod":
        return False
    first = segments[2]
    return first == str(tum_stream_id) or (
        bool(course_slug) and first.startswith(f"{course_slug}_")
    )


@dataclass(frozen=True, slots=True)
class ViewPlaylists:
    """HLS playlist URLs by view kind (`COMBINED`, `PRESENTATION`,
    `CAMERA`). TUM Live signs them for one viewer (a JWT with the TUM Live
    user ID, valid for 7 hours): keep them in memory only and never store, log
    or return them. `repr` shows only the view kinds."""

    urls: Mapping[str, str] = field(
        default_factory=lambda: MappingProxyType({}), repr=False
    )

    @classmethod
    def of(cls, urls: Mapping[str, str | None]) -> ViewPlaylists:
        """From `{kind: url}`; empty URLs and unknown kinds are left out."""
        return cls(
            MappingProxyType(
                {kind: url for kind, url in urls.items() if kind in VIEW_KINDS and url}
            )
        )

    @property
    def kinds(self) -> tuple[str, ...]:
        return tuple(self.urls)

    def __bool__(self) -> bool:
        return bool(self.urls)

    def belong_to(self, course_slug: str, tum_stream_id: int) -> bool:
        """Whether every playlist is this stream's (see `playlist_belongs_to`)."""
        return all(
            playlist_belongs_to(url, course_slug, tum_stream_id)
            for url in self.urls.values()
        )

    def first(self, *kinds: str) -> str | None:
        """The playlist of the first available view among `kinds`."""
        for kind in kinds:
            url = self.urls.get(kind)
            if url:
                return url
        return None

    def audio_url(self) -> str | None:
        """The view to take the audio from: the combined view carries the
        lecture hall's audio; any other view has the same soundtrack."""
        return self.first(COMBINED, PRESENTATION, CAMERA)

    def slides_url(self) -> str | None:
        """The view to take slide keyframes from (camera-only has no slides)."""
        return self.first(PRESENTATION, COMBINED)

    def over(self, fallback: ViewPlaylists | None) -> ViewPlaylists:
        """These playlists, with views only `fallback` has added."""
        if not fallback:
            return self
        return ViewPlaylists(MappingProxyType({**fallback.urls, **self.urls}))


@dataclass(frozen=True, slots=True)
class WatchMetadata:
    """What the watch endpoint says about a recording. Every field TUM Live
    may leave out is optional here; times are seconds into the recording."""

    course_slug: str
    tum_stream_id: int
    title: str | None
    course_name: str | None
    tum_course_id: int | None
    course_year: int | None
    course_term: str | None
    duration_sec: float | None
    silences: tuple[Silence, ...]
    start_offset_sec: float | None
    end_offset_sec: float | None
    subtitle_languages: tuple[str, ...]
    is_private: bool
    live_now: bool
    recording: bool
    ended: bool
    # View kind (PRESENTATION, COMBINED, CAMERA) -> HLS playlist URL. Signed
    # for this request and valid for 7 hours: never store, log or return them.
    playlist_urls: Mapping[str, str] = field(repr=False)

    @property
    def view_kinds(self) -> tuple[str, ...]:
        return tuple(self.playlist_urls)

    @property
    def playlists(self) -> ViewPlaylists:
        return ViewPlaylists(self.playlist_urls)

    def audio_playlist_url(self) -> str | None:
        return self.playlists.audio_url()

    def slides_playlist_url(self) -> str | None:
        return self.playlists.slides_url()

    def unplayable_reason(self, *, has_viewer_playlists: bool = False) -> str | None:
        """Why this recording can't be processed, or None if it can.
        `has_viewer_playlists`: a student's extension sent the signed
        playlist URLs, so neither a private flag nor missing views of this
        (anonymous) answer stop processing."""
        if self.live_now:
            return (
                "This lecture is being streamed live right now. It can be processed "
                "once the recording is available after the lecture."
            )
        if has_viewer_playlists:
            return None
        if self.is_private:
            return f"This recording is private on TUM Live. {VIEWER_ACCESS_HINT}"
        if not self.playlist_urls:
            return (
                "TUM Live offers no playable video for this recording yet (it may "
                "still be processing, or it was removed)."
            )
        return None


def fetch_watch_metadata(ref: LectureRef) -> WatchMetadata:
    """`GET /api/v2/streams/{slug}/{id}/watch` without a session.

    Raises `TumLiveNotFoundError` (unknown stream or wrong slug),
    `TumLiveAccessDeniedError` (not public) or `TumLiveUnavailableError`.
    """
    url = (
        f"{settings.tum_live_base_url}/api/v2/streams/"
        f"{quote(ref.course_slug, safe='')}/{ref.tum_stream_id}/watch"
    )
    try:
        # A fresh client per call, so no cookie TUM Live sets is ever replayed.
        with _client() as client:
            response = client.get(url, headers={"Accept": "application/json"})
    except httpx.HTTPError as error:
        raise TumLiveUnavailableError(
            f"TUM Live could not be reached ({type(error).__name__}). Try again later."
        ) from error

    status = response.status_code
    if status in (400, 404):
        raise TumLiveNotFoundError(
            f"TUM Live has no recording {ref.course_slug}/{ref.tum_stream_id}. Check "
            "that the URL is a recording's watch page (/w/<course>/<streamId>)."
        )
    if status in (401, 403):
        raise TumLiveAccessDeniedError(
            "This recording is not publicly accessible on TUM Live (it is private "
            f"or restricted to enrolled students). {VIEWER_ACCESS_HINT}"
        )
    if status != 200:
        raise TumLiveUnavailableError(
            f"TUM Live answered HTTP {status} for this recording. Try again later."
        )
    if len(response.content) > MAX_WATCH_RESPONSE_BYTES:
        raise TumLiveUnavailableError("TUM Live sent an unexpectedly large response.")
    try:
        data = response.json()
    except ValueError as error:
        raise TumLiveUnavailableError(
            "TUM Live sent an unreadable response."
        ) from error
    if not isinstance(data, dict):
        raise TumLiveUnavailableError("TUM Live sent an unexpected response.")
    return parse_watch_response(data, ref)


def parse_watch_response(data: Mapping[str, Any], ref: LectureRef) -> WatchMetadata:
    """Read the watch response defensively: wrong types count as missing."""
    stream = _as_mapping(data.get("stream"))
    course = _as_mapping(data.get("course"))

    silences: list[Silence] = []
    for item in _as_list(data.get("silences")):
        entry = _as_mapping(item)
        start, end = _as_float(entry.get("start")), _as_float(entry.get("end"))
        if start is not None and end is not None and 0 <= start < end:
            silences.append(Silence(start=start, end=end))
    silences.sort(key=lambda silence: silence.start)

    playlists: dict[str, str] = {}
    for item in _as_list(data.get("views")):
        entry = _as_mapping(item)
        kind = (_as_str(entry.get("kind")) or "").removeprefix("WATCH_VIEW_KIND_")
        url = _as_str(entry.get("playlistUrl"))
        if kind and kind != "UNSPECIFIED" and url and url.startswith("https://"):
            playlists.setdefault(kind, url)

    duration = _as_float(stream.get("duration"))
    start_offset = _as_float(data.get("startOffset"))
    if start_offset is None:
        start_offset = _as_float(stream.get("startOffset"))
    end_offset = _as_float(data.get("endOffset"))
    if end_offset is None:
        end_offset = _as_float(stream.get("endOffset"))

    return WatchMetadata(
        course_slug=_as_str(course.get("slug")) or ref.course_slug,
        tum_stream_id=_as_int(stream.get("id")) or ref.tum_stream_id,
        title=_as_str(stream.get("displayName")) or _as_str(stream.get("name")),
        course_name=_as_str(course.get("name")),
        tum_course_id=_as_int(course.get("id")),
        course_year=_as_int(course.get("year")),
        course_term=_as_str(course.get("term")),
        duration_sec=duration if duration is not None and duration > 0 else None,
        silences=tuple(silences),
        start_offset_sec=start_offset if start_offset and start_offset > 0 else None,
        end_offset_sec=end_offset if end_offset and end_offset > 0 else None,
        subtitle_languages=tuple(
            language
            for language in (
                _as_str(item) for item in _as_list(data.get("subtitleLanguages"))
            )
            if language
        ),
        is_private=stream.get("isPrivate") is True,
        live_now=stream.get("liveNow") is True,
        recording=stream.get("recording") is True,
        ended=stream.get("ended") is True,
        playlist_urls=MappingProxyType(playlists),
    )


def fetch_sections(ref: LectureRef) -> tuple[Section, ...]:
    """The chapters the lecturer set (`GET /api/v2/streams/{slug}/{id}/
    sections`, without a session), sorted by start. Empty when there are none
    or TUM Live doesn't answer: sections only refine the pause points."""
    url = (
        f"{settings.tum_live_base_url}/api/v2/streams/"
        f"{quote(ref.course_slug, safe='')}/{ref.tum_stream_id}/sections"
    )
    try:
        with _client() as client:
            response = client.get(url, headers={"Accept": "application/json"})
    except httpx.HTTPError as error:
        logger.info("TUM Live sections unavailable (%s)", type(error).__name__)
        return ()
    if response.status_code != 200 or len(response.content) > MAX_WATCH_RESPONSE_BYTES:
        logger.info("TUM Live sections request answered HTTP %s", response.status_code)
        return ()
    try:
        data = response.json()
    except ValueError:
        logger.info("TUM Live sent unreadable sections")
        return ()
    return parse_sections(data)


def parse_sections(data: Any) -> tuple[Section, ...]:
    """Sections from the sections response, read defensively. Start times
    come as `startHours`/`startMinutes`/`startSeconds` (possibly as
    strings, and left out when zero), in seconds into the recording."""
    starts: dict[float, Section] = {}
    for item in _as_list(_as_mapping(data).get("sections")):
        entry = _as_mapping(item)
        title = _as_str(entry.get("description"))
        parts = [
            _as_float(entry.get(key))
            for key in ("startHours", "startMinutes", "startSeconds")
        ]
        if title is None or any(part is not None and part < 0 for part in parts):
            continue
        hours, minutes, seconds = (part or 0.0 for part in parts)
        start = hours * 3600 + minutes * 60 + seconds
        starts.setdefault(start, Section(start, title[:MAX_SECTION_TITLE_CHARS]))
    return tuple(starts[start] for start in sorted(starts))


def probe_playlist_duration(playlist_url: str) -> float | None:
    """The recording's length from its HLS playlist (sum of `#EXTINF`), for
    streams whose watch response has no `duration` yet. None on any problem.
    """
    if "{{" in playlist_url:
        return None  # a {{quality}} template only the edge expands
    try:
        with _client() as client:
            text = _get_playlist(client, playlist_url)
            if text is None:
                return None
            if "#EXT-X-STREAM-INF" in text:  # a master playlist: open its first variant
                variant = next(
                    (
                        line.strip()
                        for line in text.splitlines()
                        if line.strip() and not line.startswith("#")
                    ),
                    None,
                )
                if variant is None:
                    return None
                text = _get_playlist(client, urljoin(playlist_url, variant))
                if text is None:
                    return None
    except httpx.HTTPError as error:
        logger.info("Could not read the HLS playlist (%s)", type(error).__name__)
        return None
    if "#EXT-X-ENDLIST" not in text:
        return None  # still growing (live): no final length yet
    total = sum(float(match) for match in _EXTINF_RE.findall(text))
    return total if total > 0 else None


def _get_playlist(client: httpx.Client, url: str) -> str | None:
    if not is_tum_live_media_url(url):
        logger.info("Not reading a playlist outside TUM Live's hosts")
        return None
    response = client.get(url)
    if response.status_code != 200 or len(response.content) > MAX_PLAYLIST_BYTES:
        logger.info("HLS playlist request answered HTTP %s", response.status_code)
        return None
    return response.text


def _client() -> httpx.Client:
    timeout = httpx.Timeout(
        settings.http_timeout_sec, connect=min(10.0, settings.http_timeout_sec)
    )
    return httpx.Client(
        timeout=timeout,
        headers={"User-Agent": USER_AGENT},
        follow_redirects=False,
    )


def _as_mapping(value: Any) -> Mapping[str, Any]:
    return value if isinstance(value, Mapping) else {}


def _as_list(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


def _as_str(value: Any) -> str | None:
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None


def _as_float(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int | float):
        number = float(value)
    elif isinstance(value, str):
        try:
            number = float(value)
        except ValueError:
            return None
    else:
        return None
    return number if math.isfinite(number) else None


def _as_int(value: Any) -> int | None:
    number = _as_float(value)
    return int(number) if number is not None and number.is_integer() else None
