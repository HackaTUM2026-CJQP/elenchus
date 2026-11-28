"""add courses allowed_for_processing

Adds courses.allowed_for_processing (false by default): only courses whose
lecturer agreed may be downloaded, transcribed, sent to the AI and shown to
students. Approves the one course we have that agreement for, Introduction to
Programming (CIT5230000), WS 2024/25 (TUM Live course 1483, slug WiSe24ItP),
creating its row if it doesn't exist yet. Every other course starts disabled.

Revision ID: 58f513c50000
Revises: f3484ec87453
Create Date: 2026-11-28 17:01:17.021628

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "58f513c50000"
down_revision: str | Sequence[str] | None = "f3484ec87453"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APPROVED_COURSE = {
    "tum_course_id": 1483,
    "slug": "WiSe24ItP",
    "name": "Introduction to Programming (CIT5230000)",
    "year": 2024,
    "term": "W",
}


def upgrade() -> None:
    op.add_column(
        "courses",
        sa.Column(
            "allowed_for_processing",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
    )
    op.execute(
        sa.text(
            """
            INSERT INTO courses
                (tum_course_id, slug, name, year, term, allowed_for_processing)
            VALUES (:tum_course_id, :slug, :name, :year, :term, true)
            ON CONFLICT (tum_course_id) DO UPDATE SET allowed_for_processing = true
            """
        ).bindparams(**APPROVED_COURSE)
    )


def downgrade() -> None:
    # The approved course's row goes again unless lectures were imported for it.
    op.execute(
        sa.text(
            """
            DELETE FROM courses c WHERE c.tum_course_id = :tum_course_id
              AND NOT EXISTS (SELECT 1 FROM lectures l WHERE l.course_id = c.id)
            """
        ).bindparams(tum_course_id=APPROVED_COURSE["tum_course_id"])
    )
    op.drop_column("courses", "allowed_for_processing")
