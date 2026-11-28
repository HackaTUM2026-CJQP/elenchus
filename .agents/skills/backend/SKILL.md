---
name: backend
description: Add or change FastAPI endpoints, Pydantic request/response models, settings, Python dependencies or SQL queries in backend/. Use when touching backend/app (except schema changes in app/models.py, which the database-migrations skill covers), the database connection pool, or any API the frontend or extension calls.
---

# Backend

FastAPI with Pydantic models and hand-written SQL through psycopg 3 and a connection pool. Python 3.14, dependencies managed with uv. Run every command from `backend/`.

- `app/main.py`: the app, its lifespan (opens and closes the pool) and the OpenAPI operation IDs.
- `app/config.py`: `Settings`, read from environment variables or `backend/.env`. Give new settings a default that works for local development.
- `app/db.py`: the pool and the `DbConn` dependency.
- Each feature is a package named after its tag: `app/<tag>/router.py` (`router = APIRouter(tags=["<tag>"])`, registered in `app/main.py` with `app.include_router(...)`), `app/<tag>/schemas.py` for its Pydantic models and `app/<tag>/service.py` for its database logic. Models shared by several features go in `app/schemas/`; the ingestion pipeline and AI/transcription providers live in `app/services/`.

Add Python packages with `uv add <package>` (`uv add --dev` for tools) and commit `pyproject.toml` and `uv.lock` together. The Docker build runs `uv sync --locked`, which fails on an outdated lock file.

## Endpoints

- Give every route a plain string tag. Operation IDs are built from the first tag and the function name, so tag `quiz` with `def list_questions` becomes `quiz.listQuestions`. The frontend's Hey API SDK uses those names, so renaming a function or tag changes its API.
- Declare request and response bodies as Pydantic models and annotate the endpoint's return type, so `/docs` and the generated SDK show the real shapes.
- After changing endpoints or models, regenerate the SDK: run `npm run build:api-client` in `frontend/` while the backend is running.
- The backend has no CORS setup. If the frontend calls it from the browser, add `CORSMiddleware` in `app/main.py` for the frontend's origin (`http://localhost:3000` in development). The extension calls the backend from its background script, which doesn't need CORS.

## Database access

- Get a connection by adding a `db: DbConn` parameter to the endpoint.
- Write endpoints that use `DbConn` as plain `def`, not `async def`. psycopg's `Connection` is synchronous: FastAPI runs `def` endpoints in a thread pool, while an `async def` endpoint making these calls blocks the event loop for every request.
- `DbConn` takes a connection from the pool before the endpoint runs and holds it until the response is sent. The pool has at most 10 (`db_pool_max_size`); a request that can't get one waits 30 seconds and then fails. So an endpoint that makes slow calls (an LLM, transcription, other HTTP requests) must not take `DbConn`. Open a connection only around the SQL with `with pool.connection() as conn:` (`from app.db import pool`), or run the work as a background task.
- Connections are in autocommit mode and return rows as dicts. Each statement commits on its own; wrap writes that must succeed or fail together in `with db.transaction():`.
- Pass values as `%s` parameters. Insert column or table names with `psycopg.sql` (`sql.Identifier`). Never build SQL with f-strings or string concatenation.
- Return 404 when `fetchone()` gives `None`, and 409 when you catch `psycopg.errors.UniqueViolation`.
- Schema changes need a migration: see the [database-migrations skill](../database-migrations/SKILL.md).

## Check your change

```sh
uv run ruff format
uv run ruff check
uv run fastapi dev   # needs Postgres; see README.md
```

Call the endpoint from `http://localhost:8000/docs` and check the response and any rows it wrote. Under Docker Compose (copy `.env.example` to `.env` in the repository root first) the API docs are at `http://localhost:3457/docs`.
