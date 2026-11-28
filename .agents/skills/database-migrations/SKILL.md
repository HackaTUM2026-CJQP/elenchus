---
name: database-migrations
description: Change the Postgres schema in backend/ with SQLAlchemy models and Alembic migrations. Use when adding or changing tables, columns, indexes, constraints or enums, or when Alembic reports multiple heads.
---

# Database migrations

The README makes the SQLAlchemy models in `backend/app/models.py` the source of truth for the schema. Alembic is configured in `[tool.alembic]` in `backend/pyproject.toml`: revisions go in `backend/migrations/versions/` as `<rev>_<slug>.py`, and `migrations/env.py` takes the database URL from `app/config.py` (`DATABASE_URL`). Each migration runs in its own transaction. Run every command from `backend/`.

If `migrations/env.py` or `app/models.py` doesn't exist yet, the Alembic setup isn't in the repository. Stop and ask instead of creating your own.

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

- One logical change per migration. Its message becomes the file name.
- Never edit a migration that has been pushed. Add a new one that fixes it.
- If a teammate pushed a migration with the same `down_revision` as yours, `alembic heads` shows two heads. Point your migration's `down_revision` at theirs and test again.
- The backend container runs `alembic upgrade head` before starting the API, so a broken migration keeps the API from starting under Docker Compose.

## Check your change

```sh
uv run alembic upgrade head
uv run alembic downgrade -1
uv run alembic upgrade head
uv run alembic check   # models and database agree
uv run alembic heads   # exactly one head
```
