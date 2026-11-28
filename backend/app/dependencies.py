"""Helpers shared by the feature routers (``app/<tag>/router.py``).

Every route's function name becomes its operation ID (``<tag>.<camelCase>``,
see ``app.main.generate_unique_openapi_id``), which the generated Hey API
clients use, so renaming one is an API change.
"""

from typing import Annotated, Any
from uuid import UUID

from fastapi import Path
from psycopg import Connection
from psycopg.rows import DictRow

from app.schemas.common import MAX_STREAM_ID, ErrorOut
from app.services.errors import NotFoundError

StreamId = Annotated[
    int, Path(gt=0, le=MAX_STREAM_ID, description="TUM Live stream ID")
]

_ERROR_DESCRIPTIONS = {
    400: "Invalid input",
    404: "Not found",
    409: "Not possible in the current state",
    413: "Upload too large",
    502: "TUM Live or the AI provider failed",
}


def error_responses(*codes: int) -> dict[int | str, dict[str, Any]]:
    """OpenAPI entries for the ``{"detail": ...}`` errors a route can return."""
    return {
        code: {"model": ErrorOut, "description": _ERROR_DESCRIPTIONS[code]}
        for code in codes
    }


def unknown_lecture(tum_stream_id: int) -> NotFoundError:
    return NotFoundError(f"Lecture {tum_stream_id} is unknown. Import it first.")


def lecture_id(conn: Connection[DictRow], tum_stream_id: int) -> UUID:
    """The ID of the lecture with this stream ID, or a 404."""
    row = conn.execute(
        "SELECT id FROM lectures WHERE tum_stream_id = %s", (tum_stream_id,)
    ).fetchone()
    if row is None:
        raise unknown_lecture(tum_stream_id)
    return row["id"]
