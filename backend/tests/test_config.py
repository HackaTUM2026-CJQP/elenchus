"""Settings: the local providers by default, the fall back to the mock
providers when a selected AWS provider can't be used, how boto3 gets the keys,
and the parsing of list and chunk settings."""

import pytest
from pydantic import ValidationError

from app import config
from app.config import Settings
from app.services import providers
from app.services.ai.bedrock import BedrockAIProvider
from app.services.ai.mock import MockAIProvider
from app.services.ai.ollama import OllamaAIProvider
from app.services.media import FfmpegMediaSource
from app.services.media_mock import MockMediaSource
from app.services.transcription.aws_transcribe import AwsTranscriber
from app.services.transcription.mock import MockTranscriber
from app.services.transcription.whisper import WhisperTranscriber

AWS_VARIABLES = (
    "MOCK_AWS",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "AWS_SESSION_TOKEN",
    "CORS_ORIGINS",
    "TRANSCRIPTION_PROVIDER",
    "AI_PROVIDER",
)


@pytest.fixture
def no_aws(monkeypatch: pytest.MonkeyPatch) -> None:
    """No keys in the environment and nothing in boto3's default chain."""
    for name in AWS_VARIABLES:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(config, "_default_aws_credentials_found", lambda: False)


def make_settings(**values: object) -> Settings:
    """Settings from the arguments only, never from `backend/.env`."""
    return Settings(_env_file=None, **values)  # type: ignore[call-arg]


class TestMockFallback:
    def test_the_local_providers_need_no_aws_credentials(self, no_aws: None) -> None:
        settings = make_settings(mock_aws=False)
        assert settings.transcription_provider == "whisper"
        assert settings.ai_provider == "ollama"
        assert settings.needs_aws() is False
        assert settings.mock_aws is False

    @pytest.mark.parametrize(
        "providers_needing_aws",
        [
            {"transcription_provider": "aws"},
            {"ai_provider": "bedrock"},
            {"transcription_provider": "aws", "ai_provider": "bedrock"},
        ],
    )
    def test_aws_providers_without_credentials_fall_back_to_the_mocks(
        self,
        no_aws: None,
        caplog: pytest.LogCaptureFixture,
        providers_needing_aws: dict[str, str],
    ) -> None:
        settings = make_settings(mock_aws=False, **providers_needing_aws)
        assert settings.mock_aws is True
        assert "no AWS credentials were found" in caplog.text

    def test_explicit_keys_keep_the_real_providers(self, no_aws: None) -> None:
        settings = make_settings(
            mock_aws=False,
            transcription_provider="aws",
            ai_provider="bedrock",
            aws_access_key_id="AKIATESTEXAMPLE",
            aws_secret_access_key="test-secret",
        )
        assert settings.mock_aws is False

    def test_a_profile_or_role_keeps_the_real_providers(
        self, no_aws: None, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(config, "_default_aws_credentials_found", lambda: True)
        settings = make_settings(mock_aws=False, ai_provider="bedrock")
        assert settings.mock_aws is False

    def test_a_key_without_its_secret_is_not_enough(self, no_aws: None) -> None:
        settings = make_settings(
            mock_aws=False,
            ai_provider="bedrock",
            aws_access_key_id="AKIATESTEXAMPLE",
        )
        assert settings.mock_aws is True

    @pytest.mark.parametrize(
        ("transcription", "ai", "transcriber_type", "ai_type"),
        [
            ("whisper", "ollama", WhisperTranscriber, OllamaAIProvider),
            ("aws", "bedrock", AwsTranscriber, BedrockAIProvider),
        ],
    )
    def test_the_settings_select_the_real_providers(
        self,
        monkeypatch: pytest.MonkeyPatch,
        transcription: str,
        ai: str,
        transcriber_type: type,
        ai_type: type,
    ) -> None:
        monkeypatch.setattr(config.settings, "mock_aws", False)
        monkeypatch.setattr(config.settings, "transcription_provider", transcription)
        monkeypatch.setattr(config.settings, "ai_provider", ai)
        providers.reset_providers()
        try:
            assert isinstance(providers.get_media_source(), FfmpegMediaSource)
            assert isinstance(providers.get_transcriber(), transcriber_type)
            assert isinstance(providers.get_ai_provider(), ai_type)
        finally:
            providers.reset_providers()

    def test_mock_aws_selects_every_mock_provider(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(config.settings, "mock_aws", True)
        providers.reset_providers()
        assert isinstance(providers.get_media_source(), MockMediaSource)
        assert isinstance(providers.get_transcriber(), MockTranscriber)
        assert isinstance(providers.get_ai_provider(), MockAIProvider)
        assert providers.describe_providers().startswith("mock media")

    def test_the_test_run_never_reaches_aws(self) -> None:
        assert config.settings.mock_aws is True


class TestAwsClientArguments:
    def test_region_only_without_keys(self, no_aws: None) -> None:
        settings = make_settings(mock_aws=True, aws_region="eu-central-1")
        assert settings.aws_client_kwargs() == {"region_name": "eu-central-1"}

    def test_keys_and_session_token_are_passed_on(self, no_aws: None) -> None:
        settings = make_settings(
            aws_access_key_id="AKIATESTEXAMPLE",
            aws_secret_access_key="test-secret",
            aws_session_token="test-session",
        )
        assert settings.aws_client_kwargs() == {
            "region_name": "eu-central-1",
            "aws_access_key_id": "AKIATESTEXAMPLE",
            "aws_secret_access_key": "test-secret",
            "aws_session_token": "test-session",
        }

    def test_secrets_and_the_database_url_stay_out_of_the_repr(
        self, no_aws: None
    ) -> None:
        settings = make_settings(
            database_url="postgresql://user:db-password@localhost:5433/db",
            aws_access_key_id="AKIATESTEXAMPLE",
            aws_secret_access_key="test-secret",
            aws_session_token="test-session",
        )
        text = repr(settings)
        for secret in ("db-password", "AKIATESTEXAMPLE", "test-secret", "test-session"):
            assert secret not in text


class TestParsing:
    @pytest.mark.parametrize(
        ("value", "expected"),
        [
            (
                '["http://localhost:3000", "chrome-extension://abc"]',
                ["http://localhost:3000", "chrome-extension://abc"],
            ),
            (
                "http://localhost:3000, http://localhost:3001,",
                ["http://localhost:3000", "http://localhost:3001"],
            ),
        ],
    )
    def test_cors_origins_from_json_or_a_comma_separated_list(
        self,
        no_aws: None,
        monkeypatch: pytest.MonkeyPatch,
        value: str,
        expected: list[str],
    ) -> None:
        monkeypatch.setenv("CORS_ORIGINS", value)
        assert make_settings(mock_aws=True).cors_origins == expected

    def test_providers_are_case_insensitive(self, no_aws: None) -> None:
        settings = make_settings(
            mock_aws=True, transcription_provider=" Whisper ", ai_provider="Ollama"
        )
        assert settings.transcription_provider == "whisper"
        assert settings.ai_provider == "ollama"

    def test_tum_live_base_url_loses_its_trailing_slash(self, no_aws: None) -> None:
        settings = make_settings(mock_aws=True, tum_live_base_url="https://tum.live/")
        assert settings.tum_live_base_url == "https://tum.live"

    def test_chunks_may_not_exceed_the_maximum(self, no_aws: None) -> None:
        with pytest.raises(ValidationError, match="chunk_sec must not exceed"):
            make_settings(mock_aws=True, chunk_sec=2000, max_chunk_sec=1800)

    def test_one_lecture_at_a_time_on_the_local_gpu(self, no_aws: None) -> None:
        local = make_settings(mock_aws=False)
        assert local.ingestion_worker_count() == 1
        aws = make_settings(
            mock_aws=False,
            transcription_provider="aws",
            ai_provider="bedrock",
            aws_access_key_id="AKIDEXAMPLE",
            aws_secret_access_key="secret",
        )
        assert aws.ingestion_worker_count() == 2
        assert make_settings(mock_aws=True).ingestion_worker_count() == 2
        explicit = make_settings(mock_aws=False, ingestion_workers=3)
        assert explicit.ingestion_worker_count() == 3
