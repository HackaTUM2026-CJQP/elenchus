"""Removing signed tokens from text before it is logged, stored or shown.

TUM Live's playlist URLs carry a JWT with the viewer's TUM Live user ID in
their query (``?jwt=...``). Every error message that is logged, stored as a
lecture's ``error_message`` or returned to a client goes through ``redact``:
ffmpeg's stderr, httpx and subprocess errors, exception messages and
tracebacks. ``install_log_filter`` applies the same to third-party loggers
that print request URLs (httpx logs every request at INFO level).
"""

import logging
import re

REDACTED = "<redacted>"

# scheme://host/path?query -> scheme://host/path?<redacted>
_URL_QUERY_RE = re.compile(
    r"(?P<url>\b[a-z][a-z0-9+.-]*://[^\s?#\"'<>]*)\?[^\s#\"'<>]*", re.IGNORECASE
)
# Token parameters outside a complete URL, also percent-encoded (%3Fjwt%3D...).
_TOKEN_PARAM_RE = re.compile(
    r"(?:(?<![A-Za-z0-9])|(?<=%3F)|(?<=%26))"
    r"(?P<key>(?:jwt|token|signature|sig)(?:=|%3D))[^\s&#\"'<>%]+",
    re.IGNORECASE,
)
# A JSON Web Token on its own (base64url header.payload.signature).
_JWT_RE = re.compile(r"eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*")


def redact(text: str) -> str:
    """``text`` without URL queries, token parameters or JWTs. The rest of a
    URL (host and path) stays, so errors remain useful."""
    text = _URL_QUERY_RE.sub(rf"\g<url>?{REDACTED}", text)
    text = _TOKEN_PARAM_RE.sub(rf"\g<key>{REDACTED}", text)
    return _JWT_RE.sub(REDACTED, text)


class RedactingFilter(logging.Filter):
    """Redacts the formatted message of every record of the logger it is
    attached to."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            message = record.getMessage()
        except TypeError, ValueError:
            return True  # a broken record: logging reports it as usual
        redacted = redact(message)
        if redacted != message:
            record.msg = redacted
            record.args = None
        return True


def install_log_filter(*logger_names: str) -> None:
    """Attach a ``RedactingFilter`` to each logger (once). Logger filters only
    see records logged on that very logger, not on its children."""
    for name in logger_names:
        logger = logging.getLogger(name)
        if not any(isinstance(item, RedactingFilter) for item in logger.filters):
            logger.addFilter(RedactingFilter())
