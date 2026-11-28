"""Shared fixtures.

The suite runs against the test database (`TEST_DATABASE_URL`, default: the
configured `DATABASE_URL` with `_test` appended to the database name, so
`reply_challenge_test`). The session builds a fresh schema there with
Alembic (`upgrade head`), and every test that uses the database starts from
empty tables, except for the approved course's row (see
`approve_itp_course`). `MOCK_AWS=true` is forced, so nothing calls AWS, and
TUM Live is replaced by `FakeTumLive`: no test touches the network.

Both environment variables are set before `app` is imported, because the
settings and the connection pool are created at import time.
"""

import os
from collections.abc import Iterator
from pathlib import Path

import pytest
from dotenv import dotenv_values
from sqlalchemy.engine import make_url

BACKEND_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DATABASE_URL = (
    "postgresql://reply_challenge:reply_challenge@localhost:5432/reply_challenge"
)


def _test_database_url() -> str:
    explicit = os.environ.get("TEST_DATABASE_URL")
    if explicit:
        url = make_url(explicit)
    else:
        configured = (
            os.environ.get("DATABASE_URL")
            or dotenv_values(BACKEND_DIR / ".env").get("DATABASE_URL")
            or DEFAULT_DATABASE_URL
        )
        url = make_url(configured)
        if not (url.database or "").endswith("_test"):
            url = url.set(database=f"{url.database}_test")
    if not (url.database or "").endswith("_test"):
        raise pytest.UsageError(
            f"Refusing to run against database {url.database!r}: the tests empty "
            "every table, so the database name must end in '_test'."
        )
    return url.render_as_string(hide_password=False)


TEST_DATABASE_URL = _test_database_url()
os.environ["DATABASE_URL"] = TEST_DATABASE_URL
os.environ["MOCK_AWS"] = "true"

# Imported after the environment is prepared (see the module docstring).
import httpx
import psycopg
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from psycopg import Connection, sql
from psycopg.rows import DictRow

from app.config import settings
from app.db import pool
from app.main import app
from app.services import ingestion, providers, tum_live
from tests.helpers import TABLES, FakeTumLive, approve_itp_course

IDLE_TIMEOUT_SEC = 60


def alembic_config() -> Config:
    """Alembic as configured in `pyproject.toml` (no `alembic.ini`, so the
    test run's logging stays untouched)."""
    return Config(toml_file=str(BACKEND_DIR / "pyproject.toml"))


def _reset_schema() -> None:
    with psycopg.connect(
        TEST_DATABASE_URL, autocommit=True, connect_timeout=10
    ) as conn:
        conn.execute("DROP SCHEMA IF EXISTS public CASCADE")
        conn.execute("CREATE SCHEMA public")


@pytest.fixture(scope="session")
def database() -> Iterator[None]:
    """A fresh schema built by the migrations, and the app's pool opened on it."""
    assert settings.database_url == TEST_DATABASE_URL
    assert settings.mock_aws
    try:
        _reset_schema()
    except psycopg.OperationalError as error:
        pytest.exit(f"The test database is not reachable: {error}", returncode=3)
    command.upgrade(alembic_config(), "head")
    pool.open(wait=True, timeout=10)
    yield
    ingestion.stop()
    pool.close()


@pytest.fixture
def db(database: None) -> Iterator[Connection[DictRow]]:
    """A connection to the emptied test database (with the approved course
    restored). Background ingestion is running during the test and drained
    afterwards."""
    truncate = sql.SQL("TRUNCATE {} RESTART IDENTITY CASCADE").format(
        sql.SQL(", ").join(map(sql.Identifier, TABLES))
    )
    with pool.connection() as conn:
        conn.execute(truncate)
        approve_itp_course(conn)
        ingestion.start()
        try:
            yield conn
        finally:
            ingestion.wait_until_idle(IDLE_TIMEOUT_SEC)
            ingestion.stop()


@pytest.fixture
def client(db: Connection[DictRow]) -> TestClient:
    """The API, on the test database. The lifespan is not run: the session
    owns the pool, and `db` starts and stops the ingestion workers."""
    return TestClient(app)


@pytest.fixture(autouse=True)
def fake_tum_live(monkeypatch: pytest.MonkeyPatch) -> FakeTumLive:
    """TUM Live, simulated with httpx's MockTransport. Unregistered URLs fail
    like an unreachable network."""
    fake = FakeTumLive()

    def client_factory() -> httpx.Client:
        return httpx.Client(
            transport=httpx.MockTransport(fake.handle),
            timeout=5.0,
            headers={"User-Agent": tum_live.USER_AGENT},
            follow_redirects=False,
        )

    monkeypatch.setattr(tum_live, "_client", client_factory)
    return fake


@pytest.fixture(autouse=True)
def _reset_providers() -> Iterator[None]:
    """Each test starts with the configured (mock) providers."""
    providers.reset_providers()
    yield
    providers.reset_providers()
