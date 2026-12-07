"""App configuration, read from environment variables and `backend/.env`.

Environment variables take precedence over `backend/.env`, which in turn
overrides the defaults below. The file is located relative to this module, so
the API, scripts, Alembic and tests read the same configuration from any
working directory.
"""

import json
import logging
from functools import cache
from pathlib import Path
from typing import Annotated, Any, Literal, Self

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

logger = logging.getLogger(__name__)

BACKEND_DIR = Path(__file__).resolve().parent.parent
ENV_FILE = BACKEND_DIR / ".env"


@cache
def _default_aws_credentials_found() -> bool:
    """Whether boto3's default credential chain finds credentials.

    Covers what the explicit settings don't: shared profiles, SSO, and
    container or instance roles in a deployment. Cached because probing the
    instance metadata endpoint can take about a second off AWS.
    """
    # Deferred: botocore is only needed when no keys are configured.
    import botocore.session
    from botocore.exceptions import BotoCoreError, ClientError

    try:
        return botocore.session.get_session().get_credentials() is not None
    except (BotoCoreError, ClientError) as error:  # e.g. a broken profile
        logger.debug("AWS credential lookup failed: %s", error)
        return False


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=ENV_FILE, env_file_encoding="utf-8", extra="ignore"
    )

    # Database. Local dev default; docker-compose points it at the `db` service.
    database_url: str = Field(
        default="postgresql://reply_challenge:reply_challenge@localhost:5432/reply_challenge",
        repr=False,  # may contain a password
    )
    db_pool_min_size: int = 1
    db_pool_max_size: int = 10

    # The deterministic mock providers instead of real media, transcription
    # and AI (tests, demos). Forced on when a provider that needs AWS is
    # selected but no AWS credentials are found (see below).
    mock_aws: bool = False

    # AWS: only for TRANSCRIPTION_PROVIDER=aws and AI_PROVIDER=bedrock.
    aws_region: str = "eu-central-1"
    aws_access_key_id: str | None = Field(default=None, repr=False)
    aws_secret_access_key: str | None = Field(default=None, repr=False)
    aws_session_token: str | None = Field(default=None, repr=False)
    s3_bucket_name: str = "team01-tumlive-quiz-405780148883"
    # A Claude model here gets Bedrock's native structured output
    # (`outputConfig`), so pick one that supports it; any other model is forced
    # to call a tool with the schema instead (see app/services/ai/bedrock.py).
    bedrock_model_id: str = "eu.anthropic.claude-haiku-5-5"
    bedrock_fallback_model_id: str = "eu.amazon.nova-pro-v1:0"

    # Transcription: local faster-whisper, or Amazon Transcribe via S3.
    transcription_provider: Literal["whisper", "aws"] = "whisper"
    # large-v3-turbo: about 2.2 min per 25 min of audio on an M3 Pro (Metal),
    # far more accurate than `small` on German and technical terms.
    whisper_model: str = "large-v3-turbo"
    whisper_device: str = "auto"

    # AI: a local model on Ollama, or Amazon Bedrock.
    ai_provider: Literal["ollama", "bedrock"] = "ollama"
    # Also Ollama's own variable: host:port or a URL. In Docker, point it at
    # the host (http://host.docker.internal:11434).
    ollama_host: str = "http://localhost:11434"
    # Needs vision for slide notes and for the frame sent with explanations.
    ollama_model: str = "qwen3.5:9b"
    # Context window in tokens for every request: a 30 min chunk's transcript,
    # slide notes and the answer fit. Ollama's default would cut the prompt.
    ollama_num_ctx: int = Field(default=32_768, ge=2_048)
    # How long Ollama keeps the model in memory after a request (Ollama's
    # duration syntax, e.g. 5m, 1h; -1 keeps it loaded). Long enough for the
    # gaps between a student's quizzes; a cold start adds about 6 s.
    ollama_keep_alive: str = "10m"

    # TUM Live and the HTTP API.
    tum_live_base_url: str = "https://live.rbg.tum.de"
    # Accepts a JSON array or a comma-separated list in CORS_ORIGINS.
    cors_origins: Annotated[list[str], NoDecode] = ["http://localhost:3000"]

    # Chunked ingestion, in seconds of recording.
    first_chunk_sec: int = Field(default=1500, gt=0)
    chunk_sec: int = Field(default=1500, gt=0)
    max_chunk_sec: int = Field(default=1800, gt=0)
    # Lectures processed at the same time. Unset: one while Whisper or Ollama
    # runs on this machine (they share its GPU, so a second lecture only
    # slows the first down), two with Amazon Transcribe and Bedrock.
    ingestion_workers: int | None = Field(default=None, ge=1)

    # Upper bounds for slow external calls, in seconds.
    http_timeout_sec: float = Field(default=20.0, gt=0)
    ffmpeg_timeout_sec: float = Field(default=900.0, gt=0)
    # Generous for local models: a chunk's questions take a few minutes on a
    # laptop.
    ai_timeout_sec: float = Field(default=600.0, gt=0)

    @field_validator("transcription_provider", "ai_provider", mode="before")
    @classmethod
    def _normalize_provider(cls, value: Any) -> Any:
        return value.strip().lower() if isinstance(value, str) else value

    @field_validator("tum_live_base_url")
    @classmethod
    def _strip_trailing_slash(cls, value: str) -> str:
        return value.rstrip("/")

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _parse_cors_origins(cls, value: Any) -> Any:
        if not isinstance(value, str):
            return value
        value = value.strip()
        if value.startswith("["):
            return json.loads(value)
        return [origin.strip() for origin in value.split(",") if origin.strip()]

    @model_validator(mode="after")
    def _check_chunk_sizes(self) -> Self:
        if self.chunk_sec > self.max_chunk_sec:
            raise ValueError("chunk_sec must not exceed max_chunk_sec")
        return self

    @model_validator(mode="after")
    def _fall_back_to_mock_without_credentials(self) -> Self:
        if not self.mock_aws and self.needs_aws() and not self.has_aws_credentials():
            logger.warning(
                "TRANSCRIPTION_PROVIDER=%s and AI_PROVIDER=%s need AWS, but no AWS "
                "credentials were found (neither AWS_ACCESS_KEY_ID/"
                "AWS_SECRET_ACCESS_KEY nor a profile or role); using the mock "
                "providers. Choose whisper and ollama to run locally, or set "
                "MOCK_AWS=true to silence this.",
                self.transcription_provider,
                self.ai_provider,
            )
            self.mock_aws = True
        return self

    def ingestion_worker_count(self) -> int:
        """`ingestion_workers`, or its default for the selected providers."""
        if self.ingestion_workers is not None:
            return self.ingestion_workers
        local = self.transcription_provider == "whisper" or self.ai_provider == "ollama"
        return 1 if local and not self.mock_aws else 2

    def needs_aws(self) -> bool:
        """Whether a selected provider calls AWS (Transcribe or Bedrock)."""
        return self.transcription_provider == "aws" or self.ai_provider == "bedrock"

    def has_aws_credentials(self) -> bool:
        """Whether AWS calls can be signed: explicit keys or boto3's default chain."""
        if self.aws_access_key_id and self.aws_secret_access_key:
            return True
        return _default_aws_credentials_found()

    def aws_client_kwargs(self) -> dict[str, str]:
        """Keyword arguments for `boto3.client(...)`: the region, plus the keys
        from the settings when they are set (keys in `backend/.env` never reach
        `os.environ`, so boto3 can't find them on its own)."""
        kwargs = {"region_name": self.aws_region}
        if self.aws_access_key_id and self.aws_secret_access_key:
            kwargs["aws_access_key_id"] = self.aws_access_key_id
            kwargs["aws_secret_access_key"] = self.aws_secret_access_key
            if self.aws_session_token:
                kwargs["aws_session_token"] = self.aws_session_token
        return kwargs


settings = Settings()
