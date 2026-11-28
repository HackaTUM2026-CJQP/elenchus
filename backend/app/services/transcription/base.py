"""Transcriber interface and its result types."""

from abc import ABC, abstractmethod
from dataclasses import dataclass
from pathlib import Path

from app.models import Language


class TranscriptionError(RuntimeError):
    """Transcription failed. The message is stored as the lecture's
    ``error_message``, so it must be user-facing and free of secrets."""


@dataclass(frozen=True, slots=True)
class TranscriptSegment:
    """A sentence-like piece of speech, in seconds into the recording."""

    start_sec: float
    end_sec: float
    text: str


@dataclass(frozen=True, slots=True)
class TranscriptResult:
    language: Language
    segments: list[TranscriptSegment]


class Transcriber(ABC):
    """Turns an audio file of one chunk into timestamped text.

    Implementations must be thread-safe (serialize internally if the
    underlying model isn't): ingestion workers may call them concurrently.
    """

    @abstractmethod
    def transcribe(
        self,
        audio_path: Path,
        *,
        chunk_start_sec: float,
        language: Language | None,
        tum_stream_id: int,
    ) -> TranscriptResult:
        """Transcribe ``audio_path``, which starts at ``chunk_start_sec`` in the
        recording.

        - ``language``: ``None`` for the first chunk, to detect German vs
          English (anything else counts as English); later chunks pass the
          detected language, which the result then repeats.
        - ``tum_stream_id``: only for naming external jobs, such as Amazon
          Transcribe's ``team01-transcribe-<tum_stream_id>-<uuid10>``.

        Segments are sorted, sentence-aligned where the engine allows it,
        stripped of empty text, and shifted by ``chunk_start_sec`` into
        recording time. Raises ``TranscriptionError``.
        """
