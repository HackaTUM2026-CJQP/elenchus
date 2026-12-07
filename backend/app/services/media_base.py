"""Media interface: audio and slide keyframes from a TUM Live HLS playlist.

The real implementation is `app.services.media.FfmpegMediaSource` (ffmpeg),
the mock one `app.services.media_mock.MockMediaSource`; see
`app.services.providers` for how one is chosen.
"""

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from pathlib import Path


class MediaError(RuntimeError):
    """Audio or frames could not be extracted (for example ffmpeg failed or
    timed out). The message is stored as the lecture's `error_message`, so it
    must be user-facing and must not contain the signed playlist URL."""


@dataclass(frozen=True, slots=True)
class SpeechSpan:
    """A stretch in which someone speaks, in seconds into the recording."""

    start_sec: float
    end_sec: float


@dataclass(frozen=True, slots=True)
class Keyframe:
    """One slide frame: when it appears, in seconds into the recording, and
    the frame as JPEG bytes."""

    timestamp_sec: float
    jpeg: bytes = field(repr=False)


class MediaSource(ABC):
    """Reads parts of a recording from its (signed, short-lived) HLS playlist.

    Implementations must be thread-safe: the ingestion workers call them
    concurrently for different lectures.
    """

    @abstractmethod
    def extract_audio(
        self, playlist_url: str, start_sec: float, end_sec: float
    ) -> Path:
        """Write `[start_sec, end_sec)` of the recording's audio (seconds into
        the recording) to a new temporary audio file and return its path:
        mono, 16 kHz, MP3 at about 48 kbit/s, which every transcriber reads.
        The caller owns the file and deletes it. Raises `MediaError`."""

    @abstractmethod
    def extract_keyframes(
        self, playlist_url: str, start_sec: float, end_sec: float
    ) -> list[Keyframe]:
        """Frames where the picture changes noticeably (a new slide) within
        `[start_sec, end_sec)`, sorted by time, with timestamps in seconds
        into the recording: at most one per 20 s and about 15 per call, at
        most 1280 px wide. Raises `MediaError`."""

    @abstractmethod
    def find_speech(
        self, playlist_url: str, start_sec: float, end_sec: float
    ) -> list[SpeechSpan]:
        """Where `[start_sec, end_sec)` of the recording has speech: sorted
        spans, in seconds into the recording, without text. Ingestion checks
        the dead air TUM Live reports with it before skipping any. Raises
        `MediaError`."""
