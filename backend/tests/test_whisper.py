"""WhisperTranscriber with a fake faster-whisper model: device choice and
fallback, German/English detection, transcription options, sentence
segments in recording time and error handling."""

import threading
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from app.services.transcription import whisper
from app.services.transcription.base import TranscriptionError
from app.services.transcription.whisper import (
    DeviceChoice,
    WhisperTranscriber,
    _LoadedModel,
    choose_language,
    device_candidates,
)


@dataclass
class FakeWord:
    start: float
    end: float
    word: str
    probability: float = 0.9


@dataclass
class FakeSegment:
    start: float
    end: float
    text: str
    words: list[FakeWord] | None


@dataclass
class FakeModel:
    detected: list[tuple[str, float]] = field(
        default_factory=lambda: [("fr", 0.5), ("de", 0.3), ("en", 0.2)]
    )
    fail_transcribe: bool = False
    detect_calls: list[dict[str, Any]] = field(default_factory=list)
    transcribe_calls: list[dict[str, Any]] = field(default_factory=list)

    def detect_language(self, audio, **kwargs):
        self.detect_calls.append(kwargs)
        return self.detected[0][0], self.detected[0][1], self.detected

    def transcribe(self, audio, **kwargs):
        self.transcribe_calls.append(kwargs)
        if self.fail_transcribe:
            raise RuntimeError("MPS kernel failed")
        words = [
            FakeWord(0.5, 0.9, " Heute"),
            FakeWord(1.0, 1.4, " lernen"),
            FakeWord(1.5, 1.9, " wir"),
            FakeWord(2.0, 2.6, " Ausnahmen."),
            FakeWord(3.0, 3.4, " Das"),
            FakeWord(3.5, 3.9, " ist"),
            FakeWord(4.0, 4.6, " wichtig."),
        ]
        segments = [
            FakeSegment(0.5, 3.4, " Heute lernen wir Ausnahmen. Das", words[:5]),
            FakeSegment(3.5, 4.6, " ist wichtig.", words[5:]),
            FakeSegment(5.0, 6.0, " Ohne Wortzeiten.", None),
        ]
        return iter(segments), object()


@pytest.fixture
def audio_file(tmp_path: Path) -> Path:
    path = tmp_path / "chunk.mp3"
    path.write_bytes(b"\x00" * 2048)
    return path


@pytest.fixture
def fake_models(monkeypatch: pytest.MonkeyPatch) -> dict[str, FakeModel]:
    """Replace model loading and audio decoding; one fake model per device."""
    models = {"mps": FakeModel(), "cpu": FakeModel()}
    loaded: dict[str, _LoadedModel] = {}

    def fake_load(model_name: str, device_setting: str) -> _LoadedModel:
        device = "cpu" if device_setting == "cpu" else "mps"
        if device not in loaded:
            compute = "int8" if device == "cpu" else "float16"
            loaded[device] = _LoadedModel(
                models[device], DeviceChoice(device, compute), threading.Lock()
            )
        return loaded[device]

    monkeypatch.setattr(whisper, "load_model", fake_load)
    monkeypatch.setattr(
        WhisperTranscriber,
        "_decode",
        staticmethod(lambda path: np.zeros(16000 * 10, dtype=np.float32)),
    )
    return models


def test_device_candidates(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(
        whisper,
        "_compute_types",
        lambda device: frozenset({"float32"} if device == "mps" else {"float16"}),
    )
    assert device_candidates("cpu") == [DeviceChoice("cpu", "int8")]
    assert device_candidates("mps") == [
        DeviceChoice("mps", "float32"),
        DeviceChoice("cpu", "int8"),
    ]
    assert device_candidates("cuda")[0] == DeviceChoice("cuda", "float16")


def test_auto_device_tries_mps_on_apple_silicon(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(whisper, "_has_cuda", lambda: False)
    monkeypatch.setattr(whisper, "_is_apple_silicon", lambda: True)
    monkeypatch.setattr(
        whisper,
        "_compute_types",
        lambda device: frozenset({"float32"} if device == "mps" else ()),
    )
    assert device_candidates("auto") == [
        DeviceChoice("mps", "float32"),
        DeviceChoice("cpu", "int8"),
    ]
    monkeypatch.setattr(whisper, "_is_apple_silicon", lambda: False)
    assert device_candidates("auto") == [DeviceChoice("cpu", "int8")]


def test_model_loading_falls_back_to_cpu(monkeypatch: pytest.MonkeyPatch):
    import faster_whisper

    created: list[tuple[str, str]] = []

    class FakeWhisperModel:
        def __init__(self, name: str, *, device: str, compute_type: str, **kwargs):
            created.append((device, compute_type))
            if device == "mps":
                raise ValueError("unsupported device mps")

        def detect_language(self, audio):
            return "en", 1.0, [("en", 1.0)]

    monkeypatch.setattr(faster_whisper, "WhisperModel", FakeWhisperModel)
    loaded = whisper._load(
        "small", [DeviceChoice("mps", "float16"), DeviceChoice("cpu", "int8")]
    )
    assert loaded.choice == DeviceChoice("cpu", "int8")
    assert created == [("mps", "float16"), ("cpu", "int8")]

    monkeypatch.setattr(
        faster_whisper,
        "WhisperModel",
        lambda *args, **kwargs: (_ for _ in ()).throw(OSError("no model files")),
    )
    with pytest.raises(TranscriptionError, match="could not be loaded"):
        whisper._load("small", [DeviceChoice("cpu", "int8")])


def test_choose_language_is_restricted_to_german_and_english():
    assert choose_language([("fr", 0.6), ("de", 0.3), ("en", 0.1)]) == "de"
    assert choose_language([("en", 0.9), ("de", 0.05)]) == "en"
    assert choose_language([("ja", 0.99)]) == "en"


def test_first_chunk_detects_language_and_shifts_sentences(
    fake_models: dict[str, FakeModel], audio_file: Path
):
    result = WhisperTranscriber(model_name="small", device="auto").transcribe(
        audio_file, chunk_start_sec=1535.0, language=None, tum_stream_id=55140
    )

    model = fake_models["mps"]
    assert result.language == "de"
    assert model.detect_calls[0]["vad_filter"] is True
    options = model.transcribe_calls[0]
    assert options["language"] == "de"
    assert options["vad_filter"] is True
    assert options["word_timestamps"] is True
    assert [segment.text for segment in result.segments] == [
        "Heute lernen wir Ausnahmen.",
        "Das ist wichtig.",
        "Ohne Wortzeiten.",
    ]
    first, second, third = result.segments
    assert (first.start_sec, first.end_sec) == (1535.5, 1537.6)
    # A sentence spanning two Whisper segments is joined by its words.
    assert (second.start_sec, second.end_sec) == (1538.0, 1539.6)
    assert (third.start_sec, third.end_sec) == (1540.0, 1541.0)


def test_later_chunks_use_the_known_language(
    fake_models: dict[str, FakeModel], audio_file: Path
):
    result = WhisperTranscriber().transcribe(
        audio_file, chunk_start_sec=3035.0, language="en", tum_stream_id=55140
    )
    model = fake_models["mps"]
    assert result.language == "en"
    assert model.detect_calls == []
    assert model.transcribe_calls[0]["language"] == "en"


def test_gpu_failure_retries_on_the_cpu(
    fake_models: dict[str, FakeModel], audio_file: Path
):
    fake_models["mps"].fail_transcribe = True
    result = WhisperTranscriber().transcribe(
        audio_file, chunk_start_sec=0.0, language="de", tum_stream_id=1
    )
    assert fake_models["cpu"].transcribe_calls
    assert result.segments[0].text == "Heute lernen wir Ausnahmen."

    fake_models["cpu"].fail_transcribe = True
    with pytest.raises(TranscriptionError, match="speech recognition failed"):
        WhisperTranscriber(device="cpu").transcribe(
            audio_file, chunk_start_sec=0.0, language="de", tum_stream_id=1
        )


def test_missing_audio_file(fake_models: dict[str, FakeModel], tmp_path: Path):
    with pytest.raises(TranscriptionError, match="missing"):
        WhisperTranscriber().transcribe(
            tmp_path / "gone.mp3", chunk_start_sec=0.0, language=None, tum_stream_id=1
        )


def test_model_is_loaded_once_per_settings(monkeypatch: pytest.MonkeyPatch):
    calls: list[str] = []

    def fake_load(name, candidates):
        calls.append(name)
        return _LoadedModel(FakeModel(), candidates[-1], threading.Lock())

    monkeypatch.setattr(whisper, "_models", {})
    monkeypatch.setattr(whisper, "_load", fake_load)
    threads = [
        threading.Thread(target=whisper.load_model, args=("tiny", "cpu"))
        for _ in range(8)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert calls == ["tiny"]
    assert whisper.load_model("tiny", "cpu") is whisper.load_model("tiny", "cpu")
