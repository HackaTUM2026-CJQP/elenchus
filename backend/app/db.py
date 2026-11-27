"""Postgres connection pool + FastAPI dependency.

Connections are in autocommit mode: single statements commit immediately,
and anything that must be atomic uses `with conn.transaction(): ...`.
That way commits happen *inside* the endpoint, before the response is sent.
"""

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated

from fastapi import Depends
from psycopg import Connection
from psycopg.rows import DictRow, dict_row
from psycopg_pool import ConnectionPool

from app.config import settings

pool: ConnectionPool[Connection[DictRow]] = ConnectionPool(
    settings.database_url,
    min_size=settings.db_pool_min_size,
    max_size=settings.db_pool_max_size,
    kwargs={"autocommit": True, "row_factory": dict_row},
    connection_class=Connection[DictRow],
    open=False,  # opened in the FastAPI lifespan, see app/main.py
)


@contextmanager
def lifespan_pool() -> Iterator[None]:
    pool.open(wait=True, timeout=10)  # fail fast if the DB is unreachable
    try:
        yield
    finally:
        pool.close()


def get_conn() -> Iterator[Connection[DictRow]]:
    with pool.connection() as conn:
        yield conn


DbConn = Annotated[Connection[DictRow], Depends(get_conn)]
