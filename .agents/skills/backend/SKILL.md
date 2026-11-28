---
name: backend
description: Add or change FastAPI endpoints, Pydantic request/response models, settings or SQL queries in backend/. Use when touching backend/app, the database connection pool, or any API the frontend or extension calls.
---

# Backend

FastAPI with Pydantic models and hand-written SQL through psycopg 3 and a connection pool. Python 3.14, dependencies managed with uv. Run every command from `backend/`.

- `app/main.py`: the app, its lifespan (opens and closes the pool) and the OpenAPI operation IDs. Register new `APIRouter`s here with `app.include_router(...)`.
- `app/config.py`: `Settings`, read from environment variables or `backend/.env`. Give new settings a default that works for local development.
- `app/db.py`: the pool and the `DbConn` dependency.

## Endpoints

- Give every route a plain string tag. Operation IDs are built from the first tag and the function name, so tag `quiz` with `def list_questions` becomes `quiz.listQuestions`. The frontend's Hey API SDK uses those names, so renaming a function or tag changes its API.
- Declare request and response bodies as Pydantic models and annotate the endpoint's return type, so `/docs` and the generated SDK show the real shapes.
- After changing endpoints or models, regenerate the SDK: run `npm run build:api-client` in `frontend/` while the backend is running.

## Database access

- Get a connection by adding a `db: DbConn` parameter to the endpoint.
- Write endpoints that use `DbConn` as plain `def`, not `async def`. psycopg's `Connection` is synchronous: FastAPI runs `def` endpoints in a thread pool, while an `async def` endpoint making these calls blocks the event loop for every request.
- Connections are in autocommit mode and return rows as dicts. Each statement commits on its own; wrap writes that must succeed or fail together in `with db.transaction():`. Do slow work such as hashing or HTTP calls before opening the transaction.
- Pass values as `%s` parameters. Insert column or table names with `psycopg.sql` (`sql.Identifier`). Never build SQL with f-strings or string concatenation.
- Return 404 when `fetchone()` gives `None`, and 409 when you catch `psycopg.errors.UniqueViolation`.
- Hash passwords with argon2-cffi (already a dependency); never store or log them in plain text.
- Schema changes need a migration: see the [database-migrations skill](../database-migrations/SKILL.md).

## Check your change

```sh
uv run ruff format
uv run ruff check
uv run fastapi dev   # needs Postgres; see README.md
```

Call the endpoint from `http://localhost:8000/docs` and check the response and any rows it wrote. Under Docker Compose the API is at `http://localhost:3457` instead.
