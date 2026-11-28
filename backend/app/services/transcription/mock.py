"""Mock transcriber (``MOCK_AWS=true``): the mock lecture's sentences for the
audio range described by ``MockMediaSource``, in recording time."""

from pathlib import Path

from app.models import Language
from app.services.media_mock import read_mock_audio_descriptor
from app.services.mock_content import MockLectureScript, default_language
from app.services.transcription.base import (
    Transcriber,
    TranscriptionError,
    TranscriptResult,
    TranscriptSegment,
)

# Real audio handed to the mock: its length follows from the documented
# 48 kbit/s MP3 format.
AUDIO_BITS_PER_SEC = 48_000


class MockTranscriber(Transcriber):
    def transcribe(
        self,
        audio_path: Path,
        *,
        chunk_start_sec: float,
        language: Language | None,
        tum_stream_id: int,
    ) -> TranscriptResult:
        descriptor = read_mock_audio_descriptor(audio_path)
        if descriptor is not None:
            seed = str(descriptor.get("seed") or f"stream-{tum_stream_id}")
            start_sec = _as_float(descriptor.get("start_sec"), chunk_start_sec)
            end_sec = _as_float(descriptor.get("end_sec"), start_sec)
        else:
            try:
                size = audio_path.stat().st_size
            except OSError as error:
                raise TranscriptionError(
                    "The audio file to transcribe is missing."
                ) from error
            seed = f"stream-{tum_stream_id}"
            start_sec = chunk_start_sec
            end_sec = chunk_start_sec + max(1.0, size * 8 / AUDIO_BITS_PER_SEC)

        detected: Language = language or default_language(seed)
        script = MockLectureScript(seed, detected)
        segments = [
            TranscriptSegment(sentence.start_sec, sentence.end_sec, sentence.text)
            for sentence in script.sentences_between(start_sec, end_sec)
        ]
        return TranscriptResult(language=detected, segments=segments)


def _as_float(value: object, default: float) -> float:
    if isinstance(value, int | float) and not isinstance(value, bool):
        return float(value)
    return default
