"""Silero speech detection on real audio files (no model download)."""

import wave
from pathlib import Path

import pytest

from app.services.media_base import MediaError
from app.services.vad import SAMPLE_RATE, find_speech


def test_silence_has_no_speech(tmp_path: Path) -> None:
    path = tmp_path / "silence.wav"
    with wave.open(str(path), "wb") as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(SAMPLE_RATE)
        audio.writeframes(b"\x00\x00" * SAMPLE_RATE * 10)
    assert find_speech(path, start_sec=600) == []


def test_unreadable_audio_is_a_media_error(tmp_path: Path) -> None:
    path = tmp_path / "broken.mp3"
    path.write_bytes(b"not audio")
    with pytest.raises(MediaError, match="checked for speech"):
        find_speech(path, start_sec=0)
