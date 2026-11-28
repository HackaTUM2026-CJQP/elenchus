"""Speech-to-text providers behind the ``Transcriber`` interface in ``base``.

``mock`` is the deterministic fallback; the real ones are ``whisper``
(local faster-whisper) and ``aws_transcribe`` (Amazon Transcribe via S3).
"""
