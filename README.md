# Reply Challenge

### Installation and Setup

The project is structured into two primary directories:
`backend/` contains the entire backend-code, which is written in Python using [FastAPI](https://fastapi.tiangolo.com/).
The browser extension lives in `extension/` and is written with [wxt](https://wxt.dev/guide/essentials/content-scripts.html#ui) in TypeScript.
The frontend, which is a TypeScript-based [Next.js](https://nextjs.org/) application with [Shadcn/ui](https://ui.shadcn.com/) components, lives in `frontend/`.

To install the necessary dependencies, open two separate terminal instances in the repository root and execute the following:

**Backend Setup:**

```sh
cd backend/
uv sync --locked
```

**Frontend Setup:**

```sh
cd frontend/
npm ci
```

#### Database Setup

The backend stores its data in PostgreSQL.
By default it connects to `postgresql://reply_challenge:reply_challenge@localhost:5432/reply_challenge`.
The quickest way to get a matching database is a Docker container:

```sh
docker run --name reply_challenge_db -d -p 5432:5432 \
  -e POSTGRES_USER=reply_challenge -e POSTGRES_PASSWORD=reply_challenge -e POSTGRES_DB=reply_challenge \
  postgres:17
```

To use a different database, set the `DATABASE_URL` environment variable or put it into `backend/.env`:

```sh
DATABASE_URL=postgresql://<user>:<password>@<host>:<port>/<database>
```

To run the application, execute the following commands in the terminals that you have just opened.
It is important that you start the backend first, the reasons for this will be explained later.

**Start the backend:**

```sh
source .venv/bin/activate
alembic upgrade head # Creates/updates the database tables, see "Database migrations"
fastapi dev
```

**Start the Frontend:**

```sh
cd frontend/
npm run build:api-client # Will be explained later
npm run dev
```

Once both services are running, the application can be accessed at the following addresses:

- **API Documentation:** `http://localhost:8000/docs`
- **Frontend:** `http://localhost:3000`

The API Documentation is one of the key reasons for using FastAPI in the backend:
It provides a complete and up-to-date documentation of the backend, because it is automatically generated from the backend-code by FastAPI.
In the frontend, we can then use [Hey API](https://heyapi.dev/) to generate an SDK for our backend automatically, saving tons of work wasted on writing `fetch`-statements by hand.
This is the reason why you need to start the backend first:
`npm run build:api-client` fetches the current API documentation from the backend and generates the SDK that the frontend uses for interacting with the backend.

## Database migrations

Database migrations are managed with [Alembic](https://alembic.sqlalchemy.org/).
The schema is defined by the [SQLAlchemy](https://www.sqlalchemy.org/) models in `backend/app/models.py`; these models are the single source of truth for what the database should look like.
Migrations live in `backend/migrations/versions/`, and Alembic records the currently applied revision in the table `alembic_version`.
Every migration runs in its own transaction: if it fails, all of its changes are rolled back and it can be fixed and rerun.

```sh
cd backend/
source .venv/bin/activate
alembic upgrade head   # Apply all pending migrations
alembic current        # Show the revision the database is at
alembic history        # List all migrations
alembic downgrade -1   # Revert the last migration
```

You don't need to run `alembic upgrade head` when using Docker Compose: the backend container applies pending migrations on every start, before the API comes up.

## Best practices

The backend uses `ruff check` for linting and `ruff format` for formatting.\
The frontend and extension use `eslint` (`npm run lint`) for linting and `prettier` (`npm run format`) for formatting.\
Before committing, you should always run the formatters and linters and make sure that they pass.

The frontend should render components on the server where possible and follow the [Next.js Guide for interactive applications](https://nextjs.org/docs/app/guides/interactive-apps).
