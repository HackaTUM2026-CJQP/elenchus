"""Errors the services raise; `app.main` maps them to `{"detail": ...}`.

Their messages are shown to users (dashboard, extension), so they must be
clear and must never contain secrets or signed URLs.
"""

from typing import ClassVar

from fastapi import status


class ServiceError(Exception):
    """Base class: an error with an HTTP status code and a user-facing message."""

    status_code: ClassVar[int] = status.HTTP_500_INTERNAL_SERVER_ERROR

    def __init__(self, detail: str) -> None:
        super().__init__(detail)
        self.detail = detail


class BadRequestError(ServiceError):
    status_code = status.HTTP_400_BAD_REQUEST


class CourseNotEnabledError(ServiceError):
    """The course's lecturer hasn't allowed us to process its recordings
    (`courses.allowed_for_processing`)."""

    status_code = status.HTTP_403_FORBIDDEN


def course_not_enabled(course_name: str) -> CourseNotEnabledError:
    return CourseNotEnabledError(
        f"Quizzes are not enabled for the course {course_name}. Its lecturer can "
        "turn them on in the dashboard."
    )


class NotFoundError(ServiceError):
    status_code = status.HTTP_404_NOT_FOUND


class ConflictError(ServiceError):
    status_code = status.HTTP_409_CONFLICT


class PayloadTooLargeError(ServiceError):
    status_code = status.HTTP_413_CONTENT_TOO_LARGE


class UpstreamError(ServiceError):
    """TUM Live or the AI provider failed or could not be reached."""

    status_code = status.HTTP_502_BAD_GATEWAY
