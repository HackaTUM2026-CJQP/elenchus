"""AwsTranscriber against stubbed boto3 clients (botocore Stubber, no network):
team01- names with a uuid, eu-central-1, S3 upload and cleanup (also on
failure), IdentifyLanguage vs LanguageCode, polling and transcript parsing."""

import io
import json
import re
from pathlib import Path

import boto3
import pytest
from botocore.response import StreamingBody
from botocore.stub import ANY, Stubber

from app.services.transcription import aws_transcribe
from app.services.transcription.aws_transcribe import (
    AwsTranscriber,
    audio_key,
    job_name,
    new_token,
    parse_transcript,
    transcript_key,
)
from app.services.transcription.base import TranscriptionError

BUCKET = "team01-tumlive-quiz-405780148883"
TOKEN = "0123456789"
STREAM = 76593
JOB = f"team01-transcribe-{STREAM}-{TOKEN}"
AUDIO_KEY = f"team01-media/{TOKEN}/audio.mp3"
TRANSCRIPT_KEY = f"team01-media/{TOKEN}/transcript.json"
WRITE_CHECK_KEY = TRANSCRIPT_KEY.replace(
    "transcript.json", ".write_access_check_file.temp"
)

TRANSCRIPT = {
    "jobName": JOB,
    "results": {
        "transcripts": [{"transcript": "Hallo zusammen. Heute geht es um Verluste!"}],
        "items": [
            {
                "type": "pronunciation",
                "start_time": "0.5",
                "end_time": "0.9",
                "alternatives": [{"confidence": "0.99", "content": "Hallo"}],
            },
            {
                "type": "pronunciation",
                "start_time": "1.0",
                "end_time": "1.6",
                "alternatives": [{"confidence": "0.98", "content": "zusammen"}],
            },
            {"type": "punctuation", "alternatives": [{"content": "."}]},
            {
                "type": "pronunciation",
                "start_time": "2.0",
                "end_time": "2.4",
                "alternatives": [{"confidence": "0.97", "content": "Heute"}],
            },
            {
                "type": "pronunciation",
                "start_time": "2.5",
                "end_time": "2.8",
                "alternatives": [{"content": "geht"}],
            },
            {
                "type": "pronunciation",
                "start_time": "2.9",
                "end_time": "3.0",
                "alternatives": [{"content": "es"}],
            },
            {
                "type": "pronunciation",
                "start_time": "3.1",
                "end_time": "3.3",
                "alternatives": [{"content": "um"}],
            },
            {
                "type": "pronunciation",
                "start_time": "3.4",
                "end_time": "4.2",
                "alternatives": [{"content": "Verluste"}],
            },
            {"type": "punctuation", "alternatives": [{"content": "!"}]},
        ],
    },
    "status": "COMPLETED",
}


def _client(service: str):
    return boto3.client(
        service,
        region_name="eu-central-1",
        aws_access_key_id="testing",
        aws_secret_access_key="testing",
    )


def _body(document: object) -> StreamingBody:
    raw = json.dumps(document).encode()
    return StreamingBody(io.BytesIO(raw), len(raw))


def _job(status: str, **extra: object) -> dict[str, object]:
    return {
        "TranscriptionJob": {
            "TranscriptionJobName": JOB,
            "TranscriptionJobStatus": status,
            **extra,
        }
    }


@pytest.fixture
def audio_file(tmp_path: Path) -> Path:
    path = tmp_path / "chunk.mp3"
    path.write_bytes(b"ID3" + b"\x00" * 6000)
    return path


@pytest.fixture
def clients(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(aws_transcribe, "new_token", lambda: TOKEN)
    s3, transcribe = _client("s3"), _client("transcribe")
    with Stubber(s3) as s3_stub, Stubber(transcribe) as transcribe_stub:
        yield s3, transcribe, s3_stub, transcribe_stub
        s3_stub.assert_no_pending_responses()
        transcribe_stub.assert_no_pending_responses()


def _transcriber(s3, transcribe, sleeps: list[float] | None = None) -> AwsTranscriber:
    sleeps = sleeps if sleeps is not None else []
    return AwsTranscriber(
        s3_client=s3,
        transcribe_client=transcribe,
        bucket=BUCKET,
        sleep=sleeps.append,
    )


def _expect_upload(s3_stub: Stubber) -> None:
    s3_stub.add_response("head_bucket", {}, {"Bucket": BUCKET})
    s3_stub.add_response(
        "put_object",
        {"ETag": '"abc"'},
        {"Bucket": BUCKET, "Key": AUDIO_KEY, "Body": ANY, "ContentType": "audio/mpeg"},
    )


def _expect_cleanup(s3_stub: Stubber, transcribe_stub: Stubber | None) -> None:
    s3_stub.add_response(
        "delete_objects",
        {"Deleted": [{"Key": AUDIO_KEY}, {"Key": TRANSCRIPT_KEY}]},
        {
            "Bucket": BUCKET,
            "Delete": {
                "Objects": [
                    {"Key": AUDIO_KEY},
                    {"Key": TRANSCRIPT_KEY},
                    {"Key": WRITE_CHECK_KEY},
                ],
                "Quiet": True,
            },
        },
    )
    if transcribe_stub is not None:
        transcribe_stub.add_response(
            "delete_transcription_job", {}, {"TranscriptionJobName": JOB}
        )


def test_names_use_team01_prefix_and_a_10_hex_uuid():
    token = new_token()
    assert re.fullmatch(r"[0-9a-f]{10}", token)
    assert new_token() != token
    assert job_name(STREAM, token) == f"team01-transcribe-{STREAM}-{token}"
    assert audio_key(token).startswith(f"team01-media/{token}/")
    assert transcript_key(token).startswith(f"team01-media/{token}/")


def test_default_clients_use_eu_central_1():
    transcriber = AwsTranscriber()
    assert transcriber._s3.meta.region_name == "eu-central-1"
    assert transcriber._transcribe.meta.region_name == "eu-central-1"


def test_first_chunk_identifies_language_and_parses_sentences(clients, audio_file):
    s3, transcribe, s3_stub, transcribe_stub = clients
    _expect_upload(s3_stub)
    transcribe_stub.add_response(
        "start_transcription_job",
        _job("IN_PROGRESS"),
        {
            "TranscriptionJobName": JOB,
            "Media": {"MediaFileUri": f"s3://{BUCKET}/{AUDIO_KEY}"},
            "MediaFormat": "mp3",
            "OutputBucketName": BUCKET,
            "OutputKey": TRANSCRIPT_KEY,
            "IdentifyLanguage": True,
            "LanguageOptions": ["de-DE", "en-US"],
        },
    )
    transcribe_stub.add_response(
        "get_transcription_job", _job("IN_PROGRESS"), {"TranscriptionJobName": JOB}
    )
    transcribe_stub.add_response(
        "get_transcription_job",
        _job("COMPLETED", LanguageCode="de-DE", IdentifiedLanguageScore=0.97),
        {"TranscriptionJobName": JOB},
    )
    s3_stub.add_response(
        "get_object",
        {"Body": _body(TRANSCRIPT)},
        {"Bucket": BUCKET, "Key": TRANSCRIPT_KEY},
    )
    _expect_cleanup(s3_stub, transcribe_stub)
    sleeps: list[float] = []

    result = _transcriber(s3, transcribe, sleeps).transcribe(
        audio_file, chunk_start_sec=1535.0, language=None, tum_stream_id=STREAM
    )

    assert result.language == "de"
    assert [(s.start_sec, s.end_sec, s.text) for s in result.segments] == [
        (1535.5, 1536.6, "Hallo zusammen."),
        (1537.0, 1539.2, "Heute geht es um Verluste!"),
    ]
    assert sleeps == [5.0]


def test_later_chunks_pass_the_language_code(clients, audio_file):
    s3, transcribe, s3_stub, transcribe_stub = clients
    _expect_upload(s3_stub)
    transcribe_stub.add_response(
        "start_transcription_job",
        _job("IN_PROGRESS"),
        {
            "TranscriptionJobName": JOB,
            "Media": {"MediaFileUri": f"s3://{BUCKET}/{AUDIO_KEY}"},
            "MediaFormat": "mp3",
            "OutputBucketName": BUCKET,
            "OutputKey": TRANSCRIPT_KEY,
            "LanguageCode": "en-US",
        },
    )
    transcribe_stub.add_response(
        "get_transcription_job",
        _job("COMPLETED", LanguageCode="en-US"),
        {"TranscriptionJobName": JOB},
    )
    s3_stub.add_response(
        "get_object",
        {"Body": _body(TRANSCRIPT)},
        {"Bucket": BUCKET, "Key": TRANSCRIPT_KEY},
    )
    _expect_cleanup(s3_stub, transcribe_stub)

    result = _transcriber(s3, transcribe).transcribe(
        audio_file, chunk_start_sec=3035.0, language="en", tum_stream_id=STREAM
    )
    assert result.language == "en"
    assert result.segments[0].start_sec == 3035.5


def test_failed_job_still_deletes_objects_and_job(clients, audio_file):
    s3, transcribe, s3_stub, transcribe_stub = clients
    _expect_upload(s3_stub)
    transcribe_stub.add_response("start_transcription_job", _job("IN_PROGRESS"), None)
    transcribe_stub.add_response(
        "get_transcription_job",
        _job("FAILED", FailureReason="The media file is corrupt."),
        {"TranscriptionJobName": JOB},
    )
    _expect_cleanup(s3_stub, transcribe_stub)

    with pytest.raises(TranscriptionError, match="media file is corrupt"):
        _transcriber(s3, transcribe).transcribe(
            audio_file, chunk_start_sec=0.0, language=None, tum_stream_id=STREAM
        )


def test_access_denied_upload_cleans_up_without_a_job(clients, audio_file):
    s3, transcribe, s3_stub, _transcribe_stub = clients
    s3_stub.add_response("head_bucket", {}, {"Bucket": BUCKET})
    s3_stub.add_client_error(
        "put_object", service_error_code="AccessDenied", http_status_code=403
    )
    _expect_cleanup(s3_stub, None)  # no job was started, so none is deleted

    with pytest.raises(TranscriptionError, match="access denied"):
        _transcriber(s3, transcribe).transcribe(
            audio_file, chunk_start_sec=0.0, language=None, tum_stream_id=STREAM
        )


def test_denied_transcribe_job_still_deletes_the_upload(clients, audio_file):
    s3, transcribe, s3_stub, transcribe_stub = clients
    _expect_upload(s3_stub)
    transcribe_stub.add_client_error(
        "start_transcription_job",
        service_error_code="AccessDeniedException",
        service_message="User is not authorized to perform transcribe:StartTranscriptionJob",
        http_status_code=400,
    )
    _expect_cleanup(s3_stub, None)

    with pytest.raises(TranscriptionError, match="TRANSCRIPTION_PROVIDER=whisper"):
        _transcriber(s3, transcribe).transcribe(
            audio_file, chunk_start_sec=0.0, language=None, tum_stream_id=STREAM
        )


def test_polling_gives_up_at_the_deadline(clients, audio_file, monkeypatch):
    s3, transcribe, s3_stub, transcribe_stub = clients
    monkeypatch.setattr(aws_transcribe, "job_timeout_sec", lambda path: 20.0)
    now = [0.0]

    def sleep(seconds: float) -> None:
        now[0] += seconds

    transcriber = AwsTranscriber(
        s3_client=s3,
        transcribe_client=transcribe,
        bucket=BUCKET,
        sleep=sleep,
        clock=lambda: now[0],
    )
    _expect_upload(s3_stub)
    transcribe_stub.add_response("start_transcription_job", _job("IN_PROGRESS"), None)
    for _ in range(4):  # t = 0, 5, 12.5, 20
        transcribe_stub.add_response(
            "get_transcription_job", _job("IN_PROGRESS"), {"TranscriptionJobName": JOB}
        )
    _expect_cleanup(s3_stub, transcribe_stub)

    with pytest.raises(TranscriptionError, match="did not finish within 20 s"):
        transcriber.transcribe(
            audio_file, chunk_start_sec=0.0, language="de", tum_stream_id=STREAM
        )


def test_missing_bucket_is_created_in_eu_central_1(clients, audio_file):
    s3, transcribe, s3_stub, transcribe_stub = clients
    s3_stub.add_client_error(
        "head_bucket", service_error_code="404", http_status_code=404
    )
    s3_stub.add_client_error(
        "create_bucket",
        service_error_code="BucketAlreadyOwnedByYou",
        http_status_code=409,
        expected_params={
            "Bucket": BUCKET,
            "CreateBucketConfiguration": {"LocationConstraint": "eu-central-1"},
        },
    )
    s3_stub.add_response(
        "put_object",
        {},
        {"Bucket": BUCKET, "Key": AUDIO_KEY, "Body": ANY, "ContentType": "audio/mpeg"},
    )
    transcribe_stub.add_response("start_transcription_job", _job("IN_PROGRESS"), None)
    transcribe_stub.add_response(
        "get_transcription_job",
        _job("COMPLETED", LanguageCode="en-US"),
        {"TranscriptionJobName": JOB},
    )
    s3_stub.add_response(
        "get_object",
        {"Body": _body(TRANSCRIPT)},
        {"Bucket": BUCKET, "Key": TRANSCRIPT_KEY},
    )
    _expect_cleanup(s3_stub, transcribe_stub)

    result = _transcriber(s3, transcribe).transcribe(
        audio_file, chunk_start_sec=0.0, language=None, tum_stream_id=STREAM
    )
    assert result.language == "en"


def test_parse_transcript_attaches_punctuation_and_skips_untimed_words():
    document = {
        "results": {
            "items": [
                {
                    "type": "pronunciation",
                    "start_time": "10.0",
                    "end_time": "10.4",
                    "alternatives": [{"content": "Yes"}],
                },
                {"type": "punctuation", "alternatives": [{"content": ","}]},
                {
                    "type": "pronunciation",
                    "alternatives": [{"content": "untimed"}],
                },
                {
                    "type": "pronunciation",
                    "start_time": "10.5",
                    "end_time": "10.9",
                    "alternatives": [{"content": "exactly"}],
                },
                {"type": "punctuation", "alternatives": [{"content": "."}]},
            ]
        }
    }
    segments = parse_transcript(document, offset_sec=100.0)
    assert [(s.start_sec, s.end_sec, s.text) for s in segments] == [
        (110.0, 110.9, "Yes, exactly.")
    ]
    assert parse_transcript({"results": {"items": []}}) == []
    with pytest.raises(TranscriptionError):
        parse_transcript({"results": {}})
