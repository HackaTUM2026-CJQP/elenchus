"""Mock media source (`MOCK_AWS=true`): no download, no ffmpeg.

`extract_audio` writes a small JSON descriptor instead of audio, which the
mock transcriber turns into the mock lecture's sentences for that range;
`extract_keyframes` returns tiny JPEGs tagged with the second they show,
which the mock AI provider turns into the matching slide notes;
`find_speech` hears nothing, so TUM Live's dead air is skipped as reported. Only the
playlist's path seeds the mock lecture; its signed query is never kept.
"""

import json
import os
import tempfile
from pathlib import Path

from app.services.media_base import Keyframe, MediaError, MediaSource, SpeechSpan
from app.services.mock_content import (
    MockLectureScript,
    default_language,
    lecture_seed,
    mock_frame_jpeg,
)

MOCK_AUDIO_KIND = "tumlive-mock-audio"
MAX_FRAMES_PER_CALL = 15
MIN_FRAME_GAP_SEC = 20.0
# A new slide is captured shortly after its section begins.
SLIDE_CAPTURE_DELAY_SEC = 2.0


class MockMediaSource(MediaSource):
    def extract_audio(
        self, playlist_url: str, start_sec: float, end_sec: float
    ) -> Path:
        if end_sec <= start_sec:
            raise MediaError("The requested audio range is empty.")
        descriptor = {
            "kind": MOCK_AUDIO_KIND,
            "seed": lecture_seed(playlist_url),
            "start_sec": float(start_sec),
            "end_sec": float(end_sec),
        }
        handle, name = tempfile.mkstemp(prefix="tumlive-mock-audio-", suffix=".json")
        with os.fdopen(handle, "w", encoding="utf-8") as file:
            json.dump(descriptor, file)
        return Path(name)

    def find_speech(
        self, playlist_url: str, start_sec: float, end_sec: float
    ) -> list[SpeechSpan]:
        """None: the mock lecture is silent wherever TUM Live reports dead air
        (its script has sentences everywhere, so it couldn't tell)."""
        return []

    def extract_keyframes(
        self, playlist_url: str, start_sec: float, end_sec: float
    ) -> list[Keyframe]:
        if end_sec <= start_sec:
            return []
        seed = lecture_seed(playlist_url)
        script = MockLectureScript(seed, default_language(seed))
        # The slide already showing when the range starts, then every new one.
        times = [start_sec + 1.0]
        for section in script.sections_until(end_sec):
            captured = section.start_sec + SLIDE_CAPTURE_DELAY_SEC
            if start_sec + 1.0 < captured < end_sec:
                times.append(captured)
        spaced: list[float] = []
        for time_sec in times:
            if not spaced or time_sec - spaced[-1] >= MIN_FRAME_GAP_SEC:
                spaced.append(time_sec)
        if len(spaced) > MAX_FRAMES_PER_CALL:
            step = (len(spaced) - 1) / (MAX_FRAMES_PER_CALL - 1)
            spaced = [
                spaced[round(index * step)] for index in range(MAX_FRAMES_PER_CALL)
            ]
        return [
            Keyframe(
                timestamp_sec=round(time_sec, 2),
                jpeg=mock_frame_jpeg({"seed": seed, "t": round(time_sec, 2)}),
            )
            for time_sec in spaced
        ]


def read_mock_audio_descriptor(path: Path) -> dict[str, object] | None:
    """The descriptor `MockMediaSource.extract_audio` wrote, or None for a
    real audio file."""
    try:
        if path.stat().st_size > 4096:
            return None
        data = json.loads(path.read_text(encoding="utf-8"))
    except OSError, UnicodeDecodeError, ValueError:
        return None
    if isinstance(data, dict) and data.get("kind") == MOCK_AUDIO_KIND:
        return data
    return None
