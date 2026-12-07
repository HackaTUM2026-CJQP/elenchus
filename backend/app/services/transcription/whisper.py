"""Local transcription with faster-whisper (`TRANSCRIPTION_PROVIDER=whisper`).

- Model `settings.whisper_model` (`large-v3-turbo` by default), loaded once
  per process and shared; inference is serialized with a lock, because one
  transcription already uses all the cores (or the GPU) it is given.
- Device `settings.whisper_device`: `auto` tries CTranslate2's Metal (MPS)
  backend on Apple Silicon and CUDA where available, each with the fastest
  compute type it reports (float16, or float32 where float16 isn't
  supported) and checked with a warm-up, falling back to the CPU with int8
  weights; `cpu`, `cuda` and `mps` force a device. On an M3 Pro,
  large-v3-turbo takes about 2.2 min per 25 min of audio on MPS and about
  5.6 min on the CPU.
- The first chunk detects the language, restricted to German vs English (the
  larger of the two probabilities wins); later chunks pass it in.
- Silero VAD skips silence, which avoids Whisper's hallucinations on dead air.
- Word timestamps are grouped into sentence segments (`sentences`) and
  shifted by the chunk's start into recording time.
"""

import logging
import os
import platform
import threading
import time
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any

from app.config import settings
from app.models import Language
from app.services.transcription.base import (
    Transcriber,
    TranscriptionError,
    TranscriptResult,
)
from app.services.transcription.sentences import TimedWord, group_sentences

if TYPE_CHECKING:
    import numpy as np
    from faster_whisper import WhisperModel

logger = logging.getLogger(__name__)

SAMPLE_RATE = 16_000
SUPPORTED_LANGUAGES: tuple[Language, ...] = ("de", "en")
# Seconds of speech (in 30 s windows) used to detect the language.
LANGUAGE_DETECTION_SEGMENTS = 3
BEAM_SIZE = 5
VAD_PARAMETERS = {"min_silence_duration_ms": 500, "speech_pad_ms": 300}
CPU_COMPUTE_TYPE = "int8"
# Best first; CTranslate2's MPS backend may offer only float32.
GPU_COMPUTE_TYPES = ("float16", "float32")
MAX_CPU_THREADS = 8


@dataclass(frozen=True, slots=True)
class DeviceChoice:
    device: str
    compute_type: str


@dataclass(slots=True)
class _LoadedModel:
    model: WhisperModel
    choice: DeviceChoice
    lock: threading.Lock


_models: dict[tuple[str, str], _LoadedModel] = {}
_models_lock = threading.Lock()


def device_candidates(setting: str) -> list[DeviceChoice]:
    """Devices to try, best first, for `settings.whisper_device`."""
    cpu = DeviceChoice("cpu", CPU_COMPUTE_TYPE)
    requested = setting.strip().lower() or "auto"
    if requested == "cpu":
        return [cpu]
    if requested in ("cuda", "mps"):
        return [DeviceChoice(requested, _gpu_compute_type(requested)), cpu]
    if requested != "auto":
        logger.warning("Unknown WHISPER_DEVICE %r; using auto", setting)
    candidates = []
    if _has_cuda():
        candidates.append(DeviceChoice("cuda", _gpu_compute_type("cuda")))
    if _is_apple_silicon() and _supports_device("mps"):
        candidates.append(DeviceChoice("mps", _gpu_compute_type("mps")))
    return [*candidates, cpu]


def _gpu_compute_type(device: str) -> str:
    """The fastest of `GPU_COMPUTE_TYPES` that `device` supports."""
    supported = _compute_types(device)
    return next(
        (kind for kind in GPU_COMPUTE_TYPES if kind in supported), GPU_COMPUTE_TYPES[0]
    )


def _is_apple_silicon() -> bool:
    return platform.system() == "Darwin" and platform.machine() == "arm64"


def _supports_device(device: str) -> bool:
    return bool(_compute_types(device))


def _compute_types(device: str) -> frozenset[str]:
    import ctranslate2

    try:
        return frozenset(ctranslate2.get_supported_compute_types(device))
    except ValueError, RuntimeError:  # not compiled with this backend
        return frozenset()


def _has_cuda() -> bool:
    import ctranslate2

    try:
        return ctranslate2.get_cuda_device_count() > 0
    except RuntimeError:
        return False


def _cpu_threads() -> int:
    return max(1, min(MAX_CPU_THREADS, os.cpu_count() or 4))


def load_model(model_name: str, device_setting: str) -> _LoadedModel:
    """The shared model for these settings, loading it on first use."""
    key = (model_name, device_setting)
    with _models_lock:
        loaded = _models.get(key)
        if loaded is None:
            loaded = _load(model_name, device_candidates(device_setting))
            _models[key] = loaded
        return loaded


def _load(model_name: str, candidates: list[DeviceChoice]) -> _LoadedModel:
    from faster_whisper import WhisperModel

    errors = []
    for choice in candidates:
        started = time.monotonic()
        try:
            model = WhisperModel(
                model_name,
                device=choice.device,
                compute_type=choice.compute_type,
                cpu_threads=_cpu_threads(),
            )
            if choice.device != "cpu":
                _warm_up(model)  # experimental backends can fail on first use
        except Exception as error:  # noqa: BLE001 - try the next device
            logger.warning(
                "faster-whisper %s on %s/%s unavailable: %s",
                model_name,
                choice.device,
                choice.compute_type,
                error,
            )
            errors.append(f"{choice.device}: {error}")
            continue
        logger.info(
            "Loaded faster-whisper %s on %s (%s) in %.1f s",
            model_name,
            choice.device,
            choice.compute_type,
            time.monotonic() - started,
        )
        return _LoadedModel(model, choice, threading.Lock())
    raise TranscriptionError(
        f"The speech recognition model {model_name!r} could not be loaded "
        f"({'; '.join(errors)[:300]})."
    )


def _warm_up(model: WhisperModel) -> None:
    import numpy as np

    model.detect_language(np.zeros(SAMPLE_RATE, dtype=np.float32))


def choose_language(probabilities: Iterable[tuple[str, float]]) -> Language:
    """German or English, whichever Whisper finds more likely."""
    scores = dict(probabilities)
    return "de" if scores.get("de", 0.0) > scores.get("en", 0.0) else "en"


class WhisperTranscriber(Transcriber):
    def __init__(
        self, *, model_name: str | None = None, device: str | None = None
    ) -> None:
        self._model_name = model_name or settings.whisper_model
        self._device = device or settings.whisper_device

    def transcribe(
        self,
        audio_path: Path,
        *,
        chunk_start_sec: float,
        language: Language | None,
        tum_stream_id: int,
    ) -> TranscriptResult:
        if not audio_path.is_file():
            raise TranscriptionError("The audio file to transcribe is missing.")
        audio = self._decode(audio_path)
        loaded = load_model(self._model_name, self._device)
        try:
            return self._transcribe(loaded, audio, chunk_start_sec, language)
        except TranscriptionError:
            raise
        except Exception as error:
            if loaded.choice.device == "cpu":
                raise TranscriptionError(
                    f"Local speech recognition failed ({type(error).__name__})."
                ) from error
            logger.warning(
                "faster-whisper failed on %s (%s); retrying on the CPU",
                loaded.choice.device,
                error,
            )
            cpu = load_model(self._model_name, "cpu")
            try:
                return self._transcribe(cpu, audio, chunk_start_sec, language)
            except Exception as cpu_error:
                raise TranscriptionError(
                    f"Local speech recognition failed ({type(cpu_error).__name__})."
                ) from cpu_error

    @staticmethod
    def _decode(audio_path: Path) -> np.ndarray:
        from faster_whisper import decode_audio

        try:
            return decode_audio(str(audio_path), sampling_rate=SAMPLE_RATE)
        except Exception as error:
            raise TranscriptionError(
                "The extracted audio could not be decoded for transcription."
            ) from error

    def _transcribe(
        self,
        loaded: _LoadedModel,
        audio: np.ndarray,
        chunk_start_sec: float,
        language: Language | None,
    ) -> TranscriptResult:
        audio_sec = len(audio) / SAMPLE_RATE
        with loaded.lock:
            started = time.monotonic()
            detected = language or self._detect_language(loaded.model, audio)
            segments, _info = loaded.model.transcribe(
                audio,
                language=detected,
                beam_size=BEAM_SIZE,
                vad_filter=True,
                vad_parameters=VAD_PARAMETERS,
                word_timestamps=True,
                condition_on_previous_text=False,
            )
            words = list(_timed_words(segments))  # the generator does the work
            elapsed = time.monotonic() - started
        result = group_sentences(words, offset_sec=chunk_start_sec)
        logger.info(
            "Transcribed %.0f s of %s audio on %s in %.1f s (%d segments)",
            audio_sec,
            detected,
            loaded.choice.device,
            elapsed,
            len(result),
        )
        return TranscriptResult(language=detected, segments=result)

    @staticmethod
    def _detect_language(model: WhisperModel, audio: np.ndarray) -> Language:
        try:
            _top, _probability, probabilities = model.detect_language(
                audio,
                vad_filter=True,
                language_detection_segments=LANGUAGE_DETECTION_SEGMENTS,
            )
        except (ValueError, IndexError, RuntimeError) as error:
            # No speech found by the VAD: nothing to tell the languages apart.
            logger.info("Language detection found no speech (%s); using en", error)
            return "en"
        language = choose_language(probabilities)
        scores = dict(probabilities)
        logger.info(
            "Detected language %s (de %.2f, en %.2f)",
            language,
            scores.get("de", 0.0),
            scores.get("en", 0.0),
        )
        return language


def _timed_words(segments: Iterable[Any]) -> Iterable[TimedWord]:
    """Words of faster-whisper's segments; a segment without word timings
    counts as one word."""
    for segment in segments:
        words = getattr(segment, "words", None) or []
        if words:
            for word in words:
                yield TimedWord(float(word.start), float(word.end), word.word)
        elif segment.text.strip():
            yield TimedWord(float(segment.start), float(segment.end), segment.text)
