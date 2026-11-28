"""The FastAPI application: the feature routers (`app/<tag>/router.py`),
CORS, error mapping and the lifespan (connection pool, background ingestion)."""

import logging
import math
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from enum import Enum
from typing import Any

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute

from app.analytics.router import router as analytics_router
from app.chat.router import router as chat_router
from app.config import settings
from app.courses.router import router as courses_router
from app.db import lifespan_pool, pool
from app.lectures.router import router as lectures_router
from app.questions.router import router as questions_router
from app.services import ingestion
from app.services.errors import ServiceError

# The extension's background script has one of these origins.
EXTENSION_ORIGIN_REGEX = r"^(chrome-extension|moz-extension)://[A-Za-z0-9-]+$"


def generate_unique_openapi_id(route: APIRoute) -> str:
    """`<first tag>.<function name in camelCase>`, such as
    `lectures.getQuizData`: the operation IDs the Hey API clients use."""
    first, *rest = route.name.split("_")
    name = first.lower() + "".join(part.title() for part in rest)
    if not route.tags:
        return name
    tag = route.tags[0]
    return f"{tag.value if isinstance(tag, Enum) else tag}.{name}"


def _configure_app_logging() -> None:
    """Show the app's INFO logs (ingestion progress) next to uvicorn's, unless
    the host already configured logging."""
    app_logger = logging.getLogger("app")
    if app_logger.handlers or logging.getLogger().handlers:
        return
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("%(levelname)s:     [%(name)s] %(message)s"))
    app_logger.addHandler(handler)
    app_logger.setLevel(logging.INFO)


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    with lifespan_pool():
        ingestion.start()
        try:
            yield
        finally:
            ingestion.stop()


_configure_app_logging()

app = FastAPI(
    generate_unique_id_function=generate_unique_openapi_id,
    title="Elenchus Backend",
    description="Elenchus: active-recall quizzes for TUM Live lectures (ingestion, quizzes, analytics, chat).",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=EXTENSION_ORIGIN_REGEX,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(courses_router)
app.include_router(lectures_router)
app.include_router(questions_router)
app.include_router(analytics_router)
app.include_router(chat_router)


@app.exception_handler(ServiceError)
async def handle_service_error(_: Request, error: ServiceError) -> JSONResponse:
    return JSONResponse(status_code=error.status_code, content={"detail": error.detail})


@app.exception_handler(RequestValidationError)
async def handle_validation_error(
    _: Request, error: RequestValidationError
) -> JSONResponse:
    """FastAPI's 422 response, except that rejected Infinity/NaN inputs are
    echoed as strings: strict JSON can't encode them, which would turn the
    422 into a 500."""
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        content={"detail": _json_safe(jsonable_encoder(error.errors()))},
    )


def _json_safe(value: Any) -> Any:
    if isinstance(value, float) and not math.isfinite(value):
        return str(value)
    if isinstance(value, dict):
        return {key: _json_safe(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_json_safe(item) for item in value]
    return value


@app.get("/api/health", include_in_schema=False)
def health() -> dict[str, str]:
    """Liveness and database check for container health probes."""
    try:
        with pool.connection(timeout=5) as conn:
            conn.execute("SELECT 1")
    except Exception as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        ) from error
    return {"status": "ok"}
