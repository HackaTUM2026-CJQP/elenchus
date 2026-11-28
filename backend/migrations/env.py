"""Alembic environment.

The database URL is ``app.config.settings.database_url`` (``DATABASE_URL`` or
``backend/.env``), the autogenerate target is ``app.models.Base.metadata``, and
every migration runs in its own transaction.

Programmatic callers (for example a test fixture) can pass an open SQLAlchemy
connection as ``config.attributes["connection"]`` to run on it instead.
"""

import logging
from logging.config import fileConfig
from typing import Any

from alembic import context
from alembic.operations.ops import MigrationScript
from alembic.runtime.migration import MigrationContext
from sqlalchemy import Connection, create_engine, pool
from sqlalchemy.engine import URL, make_url

from app.config import settings
from app.models import Base

config = context.config

if config.config_file_name is not None:
    # Keep the loggers created while importing the app above.
    fileConfig(config.config_file_name, disable_existing_loggers=False)

logger = logging.getLogger("alembic.env")

target_metadata = Base.metadata

CONNECT_TIMEOUT_SEC = 10


def database_url() -> URL:
    """``settings.database_url`` with the psycopg 3 driver spelled out.

    psycopg itself (``app/db.py``) takes the plain ``postgresql://`` URL, and
    SQLAlchemy 2.1 maps it to psycopg 3 as well; naming the driver keeps that
    independent of SQLAlchemy's default and also accepts ``postgres://``.
    """
    url = make_url(settings.database_url)
    if url.drivername in ("postgres", "postgresql"):
        url = url.set(drivername="postgresql+psycopg")
    return url


def skip_empty_autogenerate(
    _context: MigrationContext, _revision: Any, directives: list[MigrationScript]
) -> None:
    """Don't write a migration file when autogenerate finds no changes."""
    if not getattr(config.cmd_opts, "autogenerate", False):
        return
    script = directives[0]
    if all(ops.is_empty() for ops in script.upgrade_ops_list):
        directives[:] = []
        logger.info("No schema changes detected; no migration generated.")


def configure_options() -> dict[str, Any]:
    return {
        "target_metadata": target_metadata,
        "transaction_per_migration": True,
        "compare_type": True,
        "compare_server_default": True,
        "process_revision_directives": skip_empty_autogenerate,
    }


def run_migrations_offline() -> None:
    """Emit the migrations as SQL (``alembic upgrade head --sql``)."""
    context.configure(
        url=database_url(),
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        **configure_options(),
    )
    with context.begin_transaction():
        context.run_migrations()


def run_on_connection(connection: Connection) -> None:
    context.configure(connection=connection, **configure_options())
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connection = config.attributes.get("connection")
    if connection is not None:
        run_on_connection(connection)
        return

    engine = create_engine(
        database_url(),
        poolclass=pool.NullPool,
        connect_args={"connect_timeout": CONNECT_TIMEOUT_SEC},
    )
    try:
        with engine.connect() as connection:
            run_on_connection(connection)
    finally:
        engine.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
