"""Provider factory: mock or real media, transcription and AI implementations.

`settings.mock_aws` (`MOCK_AWS`, forced on when an AWS provider is selected
but no AWS credentials are found) selects the deterministic mocks; otherwise
the real implementations are used: by default local faster-whisper and a
local model on Ollama, or Amazon Transcribe and Bedrock when
`TRANSCRIPTION_PROVIDER=aws` and `AI_PROVIDER=bedrock`. Each provider is
created once per process on first use and then shared, so it must be
thread-safe. Real modules are imported lazily, only when chosen.

Contracts for the real implementations (interfaces and result types in
`app.services.media_base`, `app.services.transcription.base` and
`app.services.ai.base`; constructors take no arguments and read
`app.config.settings`)::

    # app/services/media.py
    class FfmpegMediaSource(MediaSource):
        def extract_audio(
            self, playlist_url: str, start_sec: float, end_sec: float
        ) -> Path: ...
            # ffmpeg -nostdin -y -ss <start> -to <end> -i <url> -vn -ac 1
            # -ar 16000 -b:a 48k <new temp .mp3>, settings.ffmpeg_timeout_sec;
            # the caller deletes the file; raise MediaError (no URL in it)
        def extract_keyframes(
            self, playlist_url: str, start_sec: float, end_sec: float
        ) -> list[Keyframe]: ...
            # scene filter select='eq(n,0)+gt(scene,0.06)', <= 1 frame / 20 s,
            # ~15 per call, <= 1280 px wide, JPEG quality 5; timestamps in
            # recording seconds (start_sec + frame offset)
        def find_speech(
            self, playlist_url: str, start_sec: float, end_sec: float
        ) -> list[SpeechSpan]: ...
            # extract_audio, then Silero VAD (app/services/vad.py) on the CPU;
            # spans in recording seconds

    # app/services/transcription/whisper.py (TRANSCRIPTION_PROVIDER=whisper,
    # the default)
    class WhisperTranscriber(Transcriber):
        def transcribe(
            self, audio_path: Path, *, chunk_start_sec: float,
            language: Language | None, tum_stream_id: int,
        ) -> TranscriptResult: ...
            # faster-whisper (settings.whisper_model / whisper_device), detect
            # de/en when language is None, segments shifted by chunk_start_sec;
            # load the model once and serialize calls with a lock

    # app/services/transcription/aws_transcribe.py (TRANSCRIPTION_PROVIDER=aws)
    class AwsTranscriber(Transcriber):
        def transcribe(...same signature...) -> TranscriptResult: ...
            # upload to s3://<settings.s3_bucket_name>/team01-media/<uuid10>/...,
            # job team01-transcribe-<tum_stream_id>-<uuid10>, IdentifyLanguage
            # with de-DE/en-US when language is None (else LanguageCode), poll,
            # parse items into sentence segments + chunk_start_sec, delete the
            # S3 objects and the job; raise TranscriptionError

    # app/services/ai/ollama.py (AI_PROVIDER=ollama, the default)
    class OllamaAIProvider(AIProvider):
        ...the AIProvider methods below...
            # /api/chat at settings.ollama_host with settings.ollama_model,
            # the task's JSON schema as `format`, thinking off, a fixed
            # settings.ollama_num_ctx; images only for a vision model;
            # validate like Bedrock (app/services/ai/structured.py) with one
            # repair retry; raise AIProviderError

    # app/services/ai/bedrock.py (AI_PROVIDER=bedrock)
    class BedrockAIProvider(AIProvider):
        def describe_slides(
            self, frames: Sequence[Keyframe], language: Language
        ) -> list[SlideNote]: ...
        def plan_chunk(self, context: ChunkContext) -> ChunkPlan: ...
        def rephrase_question(
            self, question: QuestionToRephrase, context: LectureContext,
            language: Language,
        ) -> RephrasedQuestion: ...
        def weak_spot_questions(
            self, context: LectureContext, count: int, language: Language
        ) -> list[QuestionDraft]: ...
        def explain(
            self, context: LectureContext, messages: Sequence[ChatMessage],
            frame: FrameImage | None, language: Language,
        ) -> str: ...
            # bedrock-runtime converse in settings.aws_region with
            # settings.bedrock_model_id, falling back to
            # settings.bedrock_fallback_model_id; no temperature for Claude
            # Haiku 5.5; join only the text blocks; validate JSON answers into
            # the Pydantic outputs with one repair retry; raise AIProviderError

Tests can swap providers with `override_providers(...)` or by
monkeypatching the getters, and call `reset_providers()` after changing
settings.
"""

import threading
from collections.abc import Callable

from app.config import settings
from app.services.ai.base import AIProvider
from app.services.media_base import MediaSource
from app.services.transcription.base import Transcriber


class _Provider[T]:
    """One lazily created, shared provider. Each has its own lock, so loading
    a slow one (a Whisper model) doesn't block the others."""

    def __init__(self, factory: Callable[[], T]) -> None:
        self._factory = factory
        self._lock = threading.Lock()
        self._instance: T | None = None

    def get(self) -> T:
        with self._lock:
            if self._instance is None:
                try:
                    self._instance = self._factory()
                except ImportError as error:
                    raise RuntimeError(
                        f"The configured provider is not available ({error}). Set "
                        "MOCK_AWS=true to use the mock providers."
                    ) from error
            return self._instance

    def set(self, instance: T | None) -> None:
        with self._lock:
            self._instance = instance


def _media_factory() -> MediaSource:
    if settings.mock_aws:
        from app.services.media_mock import MockMediaSource

        return MockMediaSource()
    from app.services.media import FfmpegMediaSource

    return FfmpegMediaSource()


def _transcriber_factory() -> Transcriber:
    if settings.mock_aws:
        from app.services.transcription.mock import MockTranscriber

        return MockTranscriber()
    if settings.transcription_provider == "aws":
        from app.services.transcription.aws_transcribe import AwsTranscriber

        return AwsTranscriber()
    from app.services.transcription.whisper import WhisperTranscriber

    return WhisperTranscriber()


def _ai_factory() -> AIProvider:
    if settings.mock_aws:
        from app.services.ai.mock import MockAIProvider

        return MockAIProvider()
    if settings.ai_provider == "bedrock":
        from app.services.ai.bedrock import BedrockAIProvider

        return BedrockAIProvider()
    from app.services.ai.ollama import OllamaAIProvider

    return OllamaAIProvider()


_media_source = _Provider[MediaSource](_media_factory)
_transcriber = _Provider[Transcriber](_transcriber_factory)
_ai_provider = _Provider[AIProvider](_ai_factory)


def get_media_source() -> MediaSource:
    return _media_source.get()


def get_transcriber() -> Transcriber:
    return _transcriber.get()


def get_ai_provider() -> AIProvider:
    return _ai_provider.get()


def override_providers(
    *,
    media_source: MediaSource | None = None,
    transcriber: Transcriber | None = None,
    ai_provider: AIProvider | None = None,
) -> None:
    """Use these instances instead of the configured ones (tests, scripts)."""
    if media_source is not None:
        _media_source.set(media_source)
    if transcriber is not None:
        _transcriber.set(transcriber)
    if ai_provider is not None:
        _ai_provider.set(ai_provider)


def reset_providers() -> None:
    """Forget the created providers; the next call creates them again."""
    for provider in (_media_source, _transcriber, _ai_provider):
        provider.set(None)


def describe_providers() -> str:
    """Which implementations the settings select, for the startup log."""
    if settings.mock_aws:
        return "mock media, mock transcription, mock AI (MOCK_AWS)"
    transcription = (
        f"faster-whisper {settings.whisper_model}"
        if settings.transcription_provider == "whisper"
        else "Amazon Transcribe"
    )
    ai = (
        f"Ollama {settings.ollama_model} at {settings.ollama_host}"
        if settings.ai_provider == "ollama"
        else f"Bedrock {settings.bedrock_model_id}"
    )
    return f"ffmpeg media, {transcription} transcription, {ai} AI"
