from pydantic import BaseModel, Field

from app.schemas.common import CourseOut


class CourseOverview(CourseOut):
    lecture_count: int = Field(description="Lectures imported for this course.")


class CourseUpdate(BaseModel):
    allowed_for_processing: bool = Field(
        description="Enable (true) or turn off (false) quizzes for the course."
    )
