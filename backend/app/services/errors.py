"""Errors the services raise; ``app.main`` maps them to ``{"detail": ...}``.

Their messages are shown to users (dashboard, extension), so they must be
clear and must never contain secrets or signed URLs.
"""

from typing import ClassVar


class ServiceError(Exception):
    """Base class: an error with an HTTP status code and a user-facing message."""

    status_code: ClassVar[int] = 500

    def __init__(self, detail: str) -> None:
        super().__init__(detail)
        self.detail = detail


class BadRequestError(ServiceError):
    status_code = 400


class NotFoundError(ServiceError):
    status_code = 404


class ConflictError(ServiceError):
    status_code = 409


class PayloadTooLargeError(ServiceError):
    status_code = 413


class UpstreamError(ServiceError):
    """TUM Live or the AI provider failed or could not be reached."""

    status_code = 502
