from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from enum import Enum

from fastapi import FastAPI
from fastapi.routing import APIRoute

from app.db import lifespan_pool


def generate_unique_openapi_id(route: APIRoute) -> str:
    """Generate custom IDs for the auto-generated OpenAPI documentation that match the JavaScript code style"""

    def snake_case_to_camel_case(input: str) -> str:
        parts = input.split("_")

        output = parts.pop(0).strip().lower()

        hardcoded_replacements: dict[str, str] = {"Pdf": "PDF"}

        for part in parts:
            p = part.strip().title()
            output += hardcoded_replacements.get(p, p)

        return output

    unique_id: str = ""

    if len(route.tags) > 0:
        first_tag = route.tags[0]
        if type(first_tag) == str:
            unique_id += first_tag
        elif type(first_tag) == Enum:
            unique_id += first_tag.value

        unique_id += "."

    unique_id += snake_case_to_camel_case(route.name)
    return unique_id


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    with lifespan_pool():
        yield


app = FastAPI(
    generate_unique_id_function=generate_unique_openapi_id,
    title="Reply Challenge Backend",
    lifespan=lifespan,
)
