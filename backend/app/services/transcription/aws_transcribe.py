"""Amazon Transcribe via S3 (``TRANSCRIPTION_PROVIDER=aws``, mission 3.4.3).

Per chunk:

1. Make sure the bucket exists (``head_bucket``; on 404 ``create_bucket`` in
   eu-central-1, ``BucketAlreadyOwnedByYou`` counts as success), once per
   process.
2. Upload the audio to ``s3://<bucket>/team01-media/<uuid10>/audio.mp3``.
3. Start ``team01-transcribe-<tum_stream_id>-<uuid10>``: the first chunk with
   ``IdentifyLanguage`` restricted to de-DE/en-US, later chunks with the known
   ``LanguageCode``. The transcript JSON goes to the same ``team01-media``
   prefix.
4. Poll until the job completes, fails or the deadline passes.
5. Parse the word-level ``items`` (pronunciations with times, punctuation
   attached to the word before) into sentence segments in recording time.
6. Always, in ``finally``: delete the S3 objects and the job, so nothing of
   ours lingers in the account another team shares.

The same uuid names the S3 prefix and the job, so leftovers can be matched.
"""

import json
import logging
import threading
import time
from collections.abc import Callable, Iterable, Mapping
from pathlib import Path
from typing import Any
from uuid import uuid4

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from app.config import settings
from app.models import Language
from app.services.transcription.base import (
    Transcriber,
    TranscriptionError,
    TranscriptResult,
    TranscriptSegment,
)
from app.services.transcription.sentences import TimedWord, group_sentences

logger = logging.getLogger(__name__)

NAME_PREFIX = "team01-"
MEDIA_PREFIX = f"{NAME_PREFIX}media"
JOB_PREFIX = f"{NAME_PREFIX}transcribe"
LANGUAGE_OPTIONS = ("de-DE", "en-US")
LANGUAGE_CODES: dict[Language, str] = {"de": "de-DE", "en": "en-US"}

# Polling: start every 5 s, back off to every 15 s.
POLL_INITIAL_SEC = 5.0
POLL_MAX_SEC = 15.0
# The deadline grows with the audio: Transcribe usually needs well under
# real time, plus queueing.
JOB_BASE_TIMEOUT_SEC = 600.0
JOB_TIMEOUT_PER_AUDIO_SEC = 1.0
JOB_MAX_TIMEOUT_SEC = 3600.0
# 48 kbit/s MP3 (see MediaSource.extract_audio): bytes -> seconds.
AUDIO_BYTES_PER_SEC = 48_000 / 8

_CLIENT_CONFIG = Config(
    connect_timeout=10,
    read_timeout=60,
    retries={"mode": "standard", "total_max_attempts": 4},
)


def new_token() -> str:
    """The random part of our S3 keys and job names (10 hex characters)."""
    return uuid4().hex[:10]


def job_name(tum_stream_id: int, token: str) -> str:
    return f"{JOB_PREFIX}-{tum_stream_id}-{token}"


def audio_key(token: str) -> str:
    return f"{MEDIA_PREFIX}/{token}/audio.mp3"


def transcript_key(token: str) -> str:
    return f"{MEDIA_PREFIX}/{token}/transcript.json"


def write_check_key(token: str) -> str:
    """Empty marker Transcribe writes next to OutputKey when a job starts."""
    return f"{MEDIA_PREFIX}/{token}/.write_access_check_file.temp"


def to_language(code: str | None) -> Language:
    """``de-DE`` -> ``de``; anything else counts as English."""
    return "de" if (code or "").lower().startswith("de") else "en"


def parse_transcript(
    document: Mapping[str, Any], *, offset_sec: float = 0.0
) -> list[TranscriptSegment]:
    """Sentence segments from an Amazon Transcribe result document, shifted by
    ``offset_sec``. Punctuation items carry no times; they attach to the word
    before them."""
    results = document.get("results")
    items = results.get("items") if isinstance(results, Mapping) else None
    if not isinstance(items, list):
        raise TranscriptionError("Amazon Transcribe returned a malformed transcript.")
    words: list[TimedWord] = []
    for item in items:
        if not isinstance(item, Mapping):
            continue
        content = _best_content(item)
        if not content:
            continue
        if item.get("type") == "punctuation":
            if words:
                last = words[-1]
                words[-1] = TimedWord(last.start_sec, last.end_sec, last.text + content)
            continue
        try:
            start = float(item["start_time"])
            end = float(item["end_time"])
        except KeyError, TypeError, ValueError:
            continue  # a pronunciation without times can't be placed
        words.append(TimedWord(start, end, content))
    return group_sentences(words, offset_sec=offset_sec)


def _best_content(item: Mapping[str, Any]) -> str:
    alternatives = item.get("alternatives")
    if not isinstance(alternatives, list) or not alternatives:
        return ""
    first = alternatives[0]
    content = first.get("content") if isinstance(first, Mapping) else None
    return content.strip() if isinstance(content, str) else ""


def job_timeout_sec(audio_path: Path) -> float:
    audio_sec = audio_path.stat().st_size / AUDIO_BYTES_PER_SEC
    return min(
        JOB_MAX_TIMEOUT_SEC,
        JOB_BASE_TIMEOUT_SEC + JOB_TIMEOUT_PER_AUDIO_SEC * audio_sec,
    )


class AwsTranscriber(Transcriber):
    """Thread-safe: boto3 clients are, and the bucket check runs once."""

    def __init__(
        self,
        *,
        s3_client: Any | None = None,
        transcribe_client: Any | None = None,
        bucket: str | None = None,
        sleep: Callable[[float], None] = time.sleep,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        kwargs = settings.aws_client_kwargs()
        self._s3 = s3_client or boto3.client("s3", **kwargs, config=_CLIENT_CONFIG)
        self._transcribe = transcribe_client or boto3.client(
            "transcribe", **kwargs, config=_CLIENT_CONFIG
        )
        self._bucket = bucket or settings.s3_bucket_name
        self._region = settings.aws_region
        self._sleep = sleep
        self._clock = clock
        self._bucket_ready = False
        self._bucket_lock = threading.Lock()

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
        token = new_token()
        name = job_name(tum_stream_id, token)
        keys = [audio_key(token), transcript_key(token), write_check_key(token)]
        job_started = False
        try:
            self._ensure_bucket()
            self._upload(audio_path, keys[0])
            self._start_job(name, keys, language)
            job_started = True
            job = self._wait_for(name, job_timeout_sec(audio_path))
            document = self._read_json(keys[1])
            detected = (
                language
                if language is not None
                else to_language(job.get("LanguageCode"))
            )
            segments = parse_transcript(document, offset_sec=chunk_start_sec)
            logger.info(
                "Amazon Transcribe job %s: %s, %d segments",
                name,
                detected,
                len(segments),
            )
            return TranscriptResult(language=detected, segments=segments)
        except ClientError as error:
            raise TranscriptionError(_describe_client_error(error)) from error
        except BotoCoreError as error:
            raise TranscriptionError(
                f"Amazon Transcribe could not be reached ({type(error).__name__})."
            ) from error
        finally:
            self._cleanup(name if job_started else None, keys)

    # Steps

    def _ensure_bucket(self) -> None:
        with self._bucket_lock:
            if self._bucket_ready:
                return
            try:
                self._s3.head_bucket(Bucket=self._bucket)
            except ClientError as error:
                code = _error_code(error)
                if code not in ("404", "NoSuchBucket", "NotFound"):
                    raise
                try:
                    self._s3.create_bucket(
                        Bucket=self._bucket,
                        CreateBucketConfiguration={"LocationConstraint": self._region},
                    )
                except ClientError as create_error:
                    if _error_code(create_error) != "BucketAlreadyOwnedByYou":
                        raise
                logger.info("Created S3 bucket %s", self._bucket)
            self._bucket_ready = True

    def _upload(self, audio_path: Path, key: str) -> None:
        with audio_path.open("rb") as body:
            self._s3.put_object(
                Bucket=self._bucket, Key=key, Body=body, ContentType="audio/mpeg"
            )

    def _start_job(self, name: str, keys: list[str], language: Language | None) -> None:
        params: dict[str, Any] = {
            "TranscriptionJobName": name,
            "Media": {"MediaFileUri": f"s3://{self._bucket}/{keys[0]}"},
            "MediaFormat": "mp3",
            "OutputBucketName": self._bucket,
            "OutputKey": keys[1],
        }
        if language is None:
            params["IdentifyLanguage"] = True
            params["LanguageOptions"] = list(LANGUAGE_OPTIONS)
        else:
            params["LanguageCode"] = LANGUAGE_CODES[language]
        self._transcribe.start_transcription_job(**params)

    def _wait_for(self, name: str, timeout_sec: float) -> Mapping[str, Any]:
        deadline = self._clock() + timeout_sec
        delay = POLL_INITIAL_SEC
        while True:
            job = self._transcribe.get_transcription_job(TranscriptionJobName=name)[
                "TranscriptionJob"
            ]
            status = job.get("TranscriptionJobStatus")
            if status == "COMPLETED":
                return job
            if status == "FAILED":
                reason = job.get("FailureReason") or "no reason given"
                raise TranscriptionError(f"Amazon Transcribe failed: {reason[:300]}")
            remaining = deadline - self._clock()
            if remaining <= 0:
                raise TranscriptionError(
                    f"Amazon Transcribe did not finish within {timeout_sec:.0f} s."
                )
            self._sleep(min(delay, remaining))
            delay = min(POLL_MAX_SEC, delay * 1.5)

    def _read_json(self, key: str) -> Mapping[str, Any]:
        response = self._s3.get_object(Bucket=self._bucket, Key=key)
        with response["Body"] as body:
            raw = body.read()
        try:
            document = json.loads(raw)
        except ValueError as error:
            raise TranscriptionError(
                "Amazon Transcribe returned an unreadable transcript."
            ) from error
        if not isinstance(document, Mapping):
            raise TranscriptionError(
                "Amazon Transcribe returned a malformed transcript."
            )
        return document

    def _cleanup(self, name: str | None, keys: Iterable[str]) -> None:
        """Delete our S3 objects and the job; never masks the real error."""
        try:
            self._s3.delete_objects(
                Bucket=self._bucket,
                Delete={"Objects": [{"Key": key} for key in keys], "Quiet": True},
            )
        except (ClientError, BotoCoreError) as error:
            logger.warning("Could not delete temporary S3 objects %s: %s", keys, error)
        if name is None:
            return
        try:
            self._transcribe.delete_transcription_job(TranscriptionJobName=name)
        except (ClientError, BotoCoreError) as error:
            logger.warning("Could not delete Transcribe job %s: %s", name, error)


def _error_code(error: ClientError) -> str:
    return str(error.response.get("Error", {}).get("Code", ""))


def _describe_client_error(error: ClientError) -> str:
    code = _error_code(error)
    operation = error.operation_name
    if code in ("AccessDenied", "AccessDeniedException", "UnauthorizedOperation"):
        return (
            f"The AWS credentials may not use {operation} (access denied). Allow "
            "Amazon Transcribe and S3 for them, or set TRANSCRIPTION_PROVIDER=whisper."
        )
    if code in ("LimitExceededException", "ThrottlingException", "SlowDown"):
        return "Amazon Transcribe is busy right now (rate limit). Try again shortly."
    if code in ("BadRequestException", "ConflictException"):
        message = str(error.response.get("Error", {}).get("Message", ""))[:200]
        return f"Amazon Transcribe rejected the job: {message or code}."
    return f"Amazon Transcribe or S3 failed ({operation}: {code or 'unknown error'})."
