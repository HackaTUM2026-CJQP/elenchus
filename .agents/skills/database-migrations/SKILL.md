---
name: database-migrations
description: Change the Postgres schema in backend/ with SQLAlchemy models and Alembic migrations. Use when adding or changing tables, columns, indexes, constraints or enums, or when Alembic reports multiple heads.
---

# Database migrations

Run every command from `backend/`.

**Check first:** if `migrations/env.py` or `app/models.py` is missing, the Alembic setup isn't in the repository yet. Stop and ask instead of creating it yourself; how to set it up is the team's call. Until it exists, `alembic upgrade head` fails, both in the README's setup steps and in the backend's Docker container, which runs it before starting the API.

## How it's meant to work

The README makes the SQLAlchemy models in `app/models.py` the source of truth for the schema. `[tool.alembic]` in `pyproject.toml` puts revisions in `migrations/versions/` as `<rev>_<slug>.py`, and `migrations/env.py` is to read the database URL from `app/config.py` (`DATABASE_URL`). Whoever writes `env.py`:

- Sets `transaction_per_migration=True` in `context.configure(...)`. Without it, Alembic runs all pending migrations in one transaction, not one each as the README says.
- Adds SQLAlchemy as a direct dependency (`uv add sqlalchemy`); today it only comes in through Alembic. The locked SQLAlchemy 2.1 uses psycopg 3 for `postgresql://` URLs, so `DATABASE_URL` works unchanged.

## Make a change

1. Edit the model in `app/models.py`.
2. Generate the migration and give it a message that says what changes:

   ```sh
   uv run alembic revision --autogenerate -m "add question difficulty"
   ```

3. Read the generated file. Autogenerate turns a column rename into drop + add, which loses the data; replace that with `op.alter_column(..., new_column_name=...)`. It doesn't see changes to enum values, CHECK constraints, triggers or functions; write those with `op.execute(...)`.
4. Write `downgrade()` so it really reverses `upgrade()`.
5. To add a `NOT NULL` column to a table that already has rows, give it a `server_default`, or add it as nullable, backfill it and then set `NOT NULL`.
6. Update the SQL in the endpoints that use the changed tables.

## Rules

- One logical change per migration. Its message becomes the `<slug>` part of the file name.
- Never edit a migration that is on `main`. Add a new one that fixes it. Your own migrations that aren't merged yet you may still change.
- Two migrations with the same `down_revision` make `alembic heads` show two heads. This happens when you and a teammate add one at the same time:
  - If yours isn't merged yet: run `uv run alembic downgrade <the shared down_revision>` to take yours off your database, set your `down_revision` to the teammate's revision, then `uv run alembic upgrade head`. If you only change `down_revision`, your database still counts as being at your revision, and `upgrade head` silently skips the teammate's migration.
  - If both are already on `main`: run `uv run alembic merge heads -m "merge heads"` and commit the merge migration it creates.
- A broken migration stops the backend container from starting under Docker Compose.

## Check your change

```sh
uv run alembic upgrade head
uv run alembic downgrade -1
uv run alembic upgrade head
uv run alembic check   # models and database agree
uv run alembic heads   # exactly one head
```
