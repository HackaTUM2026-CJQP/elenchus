"""remove unapproved demo lectures

Deletes what earlier demo seeds and imports stored for two courses whose
lecturers never agreed that we process their recordings: Introduction to Deep
Learning (IN2346, TUM Live course 2469, demo stream 76593) and the iLab info
event (course 2434, demo stream 75078). Their transcripts, slide notes,
questions, rephrasings and attempts go with the lectures (ON DELETE CASCADE).
The demo files are gone, so `seed_demo` no longer removes them itself.

Revision ID: 6ccd75308fc4
Revises: 58f513c50000
Create Date: 2026-11-28 18:52:10.118243

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "6ccd75308fc4"
down_revision: str | Sequence[str] | None = "58f513c50000"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UNAPPROVED_STREAMS = (76593, 75078)
UNAPPROVED_COURSES = (2469, 2434)


def upgrade() -> None:
    op.execute(
        sa.text("DELETE FROM lectures WHERE tum_stream_id IN :streams").bindparams(
            sa.bindparam("streams", UNAPPROVED_STREAMS, expanding=True)
        )
    )
    # Also any other lecture imported for these courses, and the courses
    # themselves; a course comes back (disabled) if someone opens it again.
    op.execute(
        sa.text(
            "DELETE FROM courses WHERE tum_course_id IN :courses "
            "AND NOT allowed_for_processing"
        ).bindparams(sa.bindparam("courses", UNAPPROVED_COURSES, expanding=True))
    )


def downgrade() -> None:
    # Deleted data can't be restored, and it must not come back anyway.
    pass
