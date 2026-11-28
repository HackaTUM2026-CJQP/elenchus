"""Courses and the lecturer's consent to process them.

A course's recordings are downloaded, transcribed, sent to the AI and shown to
students only while `allowed_for_processing` is set. A course appears here
as soon as anyone tries to import one of its lectures (it starts disabled), so
its lecturer can turn quizzes on. Turning them off stops running jobs at their
next step and hides the course's quizzes from students; what was already
stored stays visible in the dashboard. Turning them on again resumes lectures
whose processing was left unfinished (the startup resume skips disabled
courses).
"""

from typing import Annotated, Any

from fastapi import APIRouter, Path, status

from app.courses.schemas import CourseOverview, CourseUpdate
from app.db import DbConn
from app.dependencies import error_responses
from app.schemas.common import MAX_STREAM_ID
from app.services import ingestion
from app.services.errors import NotFoundError

router = APIRouter(prefix="/api", tags=["courses"])

# Course IDs are bigint identities; clients (JavaScript) need exact integers.
CourseId = Annotated[int, Path(gt=0, le=MAX_STREAM_ID, description="Course ID")]

_COURSE_SQL = """
SELECT c.id, c.tum_course_id, c.slug, c.name, c.year, c.term,
       c.allowed_for_processing,
       (SELECT count(*) FROM lectures l WHERE l.course_id = c.id) AS lecture_count
FROM courses c
"""


@router.get("/courses")
def list_courses(db: DbConn) -> list[CourseOverview]:
    """Every known course, enabled ones first, then by name."""
    rows = db.execute(
        _COURSE_SQL + "ORDER BY c.allowed_for_processing DESC, c.name, c.id"
    ).fetchall()
    return [_overview(row) for row in rows]


@router.patch(
    "/courses/{course_id}", responses=error_responses(status.HTTP_404_NOT_FOUND)
)
def update_course(
    course_id: CourseId, body: CourseUpdate, db: DbConn
) -> CourseOverview:
    """Enable or turn off quizzes for a course."""
    updated = db.execute(
        "UPDATE courses SET allowed_for_processing = %s WHERE id = %s RETURNING id",
        (body.allowed_for_processing, course_id),
    ).fetchone()
    if updated is None:
        raise NotFoundError(f"Course {course_id} is unknown.")
    if body.allowed_for_processing:
        ingestion.resume_unfinished_lectures(course_id)
    row = db.execute(_COURSE_SQL + "WHERE c.id = %s", (course_id,)).fetchone()
    assert row is not None
    return _overview(row)


def _overview(row: dict[str, Any]) -> CourseOverview:
    return CourseOverview(**row)
