"""Speech detection with Silero VAD, the voice activity detector that comes
with faster-whisper (an ONNX model in the package, run on the CPU, nothing to
download). It finds speech in about 4 s per 25 minutes of audio on an M3 Pro
and holds only the piece it reads, so ingestion can check long stretches.

TUM Live's silence detection misses quiet lecturers (a recording can be
reported silent for half an hour of speech), so ingestion asks this detector
before it skips the dead air TUM Live reports."""

from pathlib import Path

from app.services.media_base import MediaError, SpeechSpan

SAMPLE_RATE = 16_000
# Pauses shorter than this belong to the speech around them.
MIN_SILENCE_MS = 2_000


def find_speech(audio_path: Path, *, start_sec: float) -> list[SpeechSpan]:
    """The spans of `audio_path` with speech, shifted by `start_sec` into
    recording time. Raises `MediaError` when the audio can't be read."""
    from faster_whisper.audio import decode_audio
    from faster_whisper.vad import VadOptions, get_speech_timestamps

    try:
        audio = decode_audio(str(audio_path), sampling_rate=SAMPLE_RATE)
        spans = get_speech_timestamps(
            audio, VadOptions(min_silence_duration_ms=MIN_SILENCE_MS)
        )
    except Exception as error:  # PyAV and onnxruntime raise their own types
        raise MediaError(
            "The recording's audio could not be checked for speech."
        ) from error
    return [
        SpeechSpan(
            start_sec + span["start"] / SAMPLE_RATE,
            start_sec + span["end"] / SAMPLE_RATE,
        )
        for span in spans
    ]
