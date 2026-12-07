# Elenchus

A browser extension for [TUM Live](https://live.rbg.tum.de) lecture recordings. It pauses the video three or four times per lecture at natural moments (a topic change, never mid-sentence) and asks a short block of quiz questions, so students check that they understood the material. A FastAPI backend turns a recording into a transcript, slide notes, pause points and questions with local models (Whisper through faster-whisper, a vision language model on Ollama; Amazon Transcribe and Bedrock as an option); lecturers review the questions and see where students struggle in a Next.js dashboard.

[`userExperience.md`](userExperience.md) describes the student's flow; [`WALKTHROUGH.md`](WALKTHROUGH.md) is the handover with the demo script.

| Part | Directory | Stack | Local address |
| --- | --- | --- | --- |
| Backend | `backend/` | Python 3.14, FastAPI, uv, PostgreSQL (psycopg), Alembic | `http://localhost:8000` (API docs at `/docs`) |
| Dashboard | `frontend/` | Next.js, shadcn/ui, Hey API client | `http://localhost:3000` |
| Extension | `extension/` | WXT, React, Tailwind CSS, shadcn/ui, Hey API client | Chrome MV3 / Firefox MV2 |
| Database | Docker `postgres:17` | | `localhost:5433` |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture-dark.png">
  <img src="docs/architecture-light.png" alt="UML deployment diagram: in the student's browser the content script reads TUM Live and controls the player, and the extension's background worker is the only part that calls the FastAPI backend. The backend, the Next.js dashboard and PostgreSQL run in Docker Compose; the backend reads TUM Live's API and HLS media and calls Amazon Bedrock, Transcribe and S3 in eu-central-1.">
</picture>

## Prerequisites

- [uv](https://docs.astral.sh/uv/) (installs Python 3.14 for the backend).
- Node.js **22.18 or newer** for `frontend/` and `extension/` (older versions can't load `prettier.config.ts`; WXT needs Node 22).
- Docker (for PostgreSQL, or the whole stack).
- `ffmpeg` on the `PATH` for live ingestion (Workflow B). The backend image installs it.
- [Ollama](https://ollama.com/download) with about 9 GB of disk for the models, for live ingestion (Workflow B).

### Ports

| Service | Port | Note |
| --- | --- | --- |
| PostgreSQL | **5433** | Not 5432, which another local Postgres often occupies. Set `POSTGRES_PORT` in `.env` to change it. |
| Backend | 8000 | The extension and the dashboard default to `http://localhost:8000`. |
| Dashboard | 3000 | The backend's default `CORS_ORIGINS`. |

The backend's built-in default `DATABASE_URL` still uses port 5432, so set `DATABASE_URL` (as `backend/.env.example` does) when you run the backend outside Docker.

## Configuration

| File | Copy from | Used by |
| --- | --- | --- |
| `.env` | `.env.example` | Docker Compose: database credentials and published ports |
| `backend/.env` | `backend/.env.example` | Backend: database, transcription, AI model, AWS (optional), timeouts (every setting is listed there) |
| `frontend/.env.local` | `frontend/.env.example` | Dashboard: `BACKEND_URL` (server side) |
| `extension/.env` | `extension/.env.example` | Extension build: `WXT_BACKEND_URL` (https unless localhost) |

All of them are ignored by git; only the `.env.example` files are tracked and they hold placeholders. Never commit real keys.

## Workflow A: instant demo without models

Everything runs locally with deterministic mock providers and one seeded lecture ([Introduction to Programming, W06U04 Error handling, stream 54307](https://live.rbg.tum.de/w/WiSe24ItP/54307)), including questions, pause points and anonymous answer statistics. No model download or AWS account is needed.

Only courses whose lecturer agreed are processed (`courses.allowed_for_processing`). The migrations approve Introduction to Programming (CIT5230000), WS 2024/25, the one course we have that agreement for. For every other course the backend answers 403: it downloads, transcribes and sends nothing to the AI, and shows students nothing. It only records the course itself, so the course's lecturer can turn quizzes on under **Courses** in the dashboard.

1. Start PostgreSQL on port 5433:

   ```sh
   docker compose up -d db
   ```

2. Configure and start the backend:

   ```sh
   cd backend/
   cp .env.example .env          # MOCK_AWS=true, DATABASE_URL on port 5433
   uv sync --locked
   uv run alembic upgrade head
   uv run python -m scripts.seed_demo   # idempotent, about a second
   uv run fastapi dev                   # http://localhost:8000
   ```

3. Start the dashboard (second terminal):

   ```sh
   cd frontend/
   npm ci
   npm run build:api-client   # generates lib/api-client from the running backend
   npm run dev                # http://localhost:3000
   ```

4. Build and load the extension (see [Extension](#extension)), then open https://live.rbg.tum.de/w/WiSe24ItP/54307 and play the video. The first quiz pauses the player at about 20:15 (seek to 20:00 to get there quickly).

`seed_demo` replaces only the demo lectures; `uv run python -m scripts.seed_demo --help` lists its options.

### Everything in Docker

```sh
docker compose up --build -d
docker compose exec backend /code/.venv/bin/python -m scripts.seed_demo
```

This starts PostgreSQL (5433), the backend (8000; it applies migrations on start) and the dashboard (3000), all bound to `127.0.0.1`. The backend reads `backend/.env` when it exists (`MOCK_AWS=true` for the mock providers) and reaches Ollama on the host at `host.docker.internal:11434`. Docker on macOS has no Metal, so Whisper runs on the CPU in the container (about 2.5 times slower); for live runs on a Mac start the backend with `uv run fastapi dev` instead. The dashboard image generates its API client from the backend source during the build. If a standalone `reply_challenge_db` container already publishes 5433, stop it first (`docker stop reply_challenge_db`) or set another `POSTGRES_PORT` in `.env`.

## Workflow B: live run with any TUM Live recording

The backend downloads the recording's audio and slides with ffmpeg, transcribes the audio with Whisper, and has a local vision language model on [Ollama](https://ollama.com) read the slides and plan pause points and questions. Everything runs on the machine that runs the backend; no audio, transcript or student question goes to a cloud AI service. On a MacBook Pro M3 Pro (18 GB) the first ~25 minutes of speech are ready after about 6 minutes (audio 20 s, Whisper 130 s, slide notes 90 s, pause points and questions 100 s); the rest follows chunk by chunk. Explanations take about 10 s, a rephrased question or practice questions about 20 s.

1. Install Ollama ([download](https://ollama.com/download), or `brew install ollama`), start it and pull the model (6.6 GB):

   ```sh
   ollama pull qwen3.5:9b
   ```

2. Put the provider settings into `backend/.env` (all of them are the defaults except `MOCK_AWS`):

   ```sh
   MOCK_AWS=false
   TRANSCRIPTION_PROVIDER=whisper
   WHISPER_MODEL=large-v3-turbo   # 1.6 GB, downloads on first use
   AI_PROVIDER=ollama
   OLLAMA_MODEL=qwen3.5:9b
   ```

   Run the backend natively (`uv run fastapi dev`) on a Mac: faster-whisper then uses Metal, which Docker can't. `qwen3.5:9b` takes 8 to 10 GB of memory while loaded (Ollama frees it 10 minutes after the last request, `OLLAMA_KEEP_ALIVE`) and Whisper about 2 GB, so on a 16 to 18 GB Mac close other memory-hungry apps while lectures are processed. See [Choosing the models](#choosing-the-models) for the measurements behind these defaults.

2. Start the backend and dashboard as in Workflow A (skip `seed_demo` if you only want live data).

3. Open a TUM Live recording of an approved course with the extension installed (any other course shows "Quizzes aren't enabled for this course yet" until its lecturer turns them on). The extension sends the recording's identifiers, title, duration, TUM Live's speech pauses and the views' **signed playlist URLs** to `POST /api/lectures/ingest`. Because those URLs carry the student's access token, recordings of **login-only courses work too**. The backend uses them only in memory for ffmpeg, never stores or logs them, and accepts only `live.rbg.tum.de` / `tum.live` hosts. Cookies and session data never leave the browser.

   Alternatively, import a **public** recording in the dashboard (**Import lecture**, paste `https://live.rbg.tum.de/w/<course>/<streamId>`, optionally attach the slides PDF). Without the extension's signed URLs, the backend can only fetch recordings TUM Live serves anonymously; private ones end as `failed` with a clear message.

`BACKEND_URL=http://localhost:8000 uv run python -m scripts.e2e_check` checks a running backend against the API contract (it calls the configured AI model in live mode, a few minutes with a local one).

### Choosing the models

Measured on a MacBook Pro M3 Pro (18 GB) with stream 53092 (25 minutes, English), through the backend's own prompts, schemas and validation:

| Task | `qwen3.5:9b` (default) | `gemma4:12b-it-qat` |
| --- | --- | --- |
| Slide notes for 15 frames | 145 s | 196 s |
| Pause points and 8 questions for 25 minutes | 95 s | 170 s |
| Rephrase a question | 14 s | 25 s |
| Explanation with the student's frame | 18 s | 23 s |
| Follow-up answer | 8 s | 15 s |
| 3 practice questions | 65 s | 116 s |

Both wrote correct, lecture-specific questions with plausible distractors and near-identical slide notes; Qwen is 1.4 to 1.8 times faster, so it is the default. Both have vision, which slide notes and the student's frame need; a model without it still works, but skips the slides and explains without the frame. Larger models (Gemma 4 26B, Qwen 3.5 27B) need 16 GB or more for the weights alone and don't fit next to Whisper on an 18 GB Mac.

Whisper on 5 minutes of the same lecture: `small` on the CPU 53 s, `large-v3-turbo` on the CPU 67 s and on Metal 29 s. All three agree with Amazon Transcribe's transcript to within 6 to 8 % of words on this English lecture; `large-v3-turbo` is far more accurate than `small` on German and on technical terms, which is why it is the default.

### Amazon Transcribe and Bedrock (optional)

The AWS providers are still available, for a server too small for local models (the hosted EC2 instance uses them):

```sh
MOCK_AWS=false
TRANSCRIPTION_PROVIDER=aws
AI_PROVIDER=bedrock
AWS_REGION=eu-central-1
AWS_ACCESS_KEY_ID=<your-access-key-id>
AWS_SECRET_ACCESS_KEY=<your-secret-access-key>
S3_BUCKET_NAME=team01-tumlive-quiz-<aws-account-id>
BEDROCK_MODEL_ID=eu.anthropic.claude-haiku-5-5
BEDROCK_FALLBACK_MODEL_ID=eu.amazon.nova-pro-v1:0
```

Instead of keys you can use any credential boto3 finds (`AWS_PROFILE`, SSO, an instance or task role). Without any credentials the backend logs a warning and falls back to the mock providers. Either provider can be combined with a local one (for example Whisper with Bedrock). `TRANSCRIPTION_PROVIDER=aws` sends the audio through the S3 bucket to Amazon Transcribe (audio and transcript are deleted after each job).

## Extension

```sh
cd extension/
npm ci
cp .env.example .env          # optional: WXT_BACKEND_URL (default http://localhost:8000)
npm run build:api-client      # needs the backend on :8000, or OPENAPI_INPUT=<schema file>
npm run build                 # Chrome MV3 into .output/chrome-mv3
npm run build:firefox         # Firefox MV2 into .output/firefox-mv2
```

- **Chrome / Edge / Brave:** open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select `extension/.output/chrome-mv3`. A welcome tab opens; pin the extension to the toolbar.
- **Firefox:** open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and select `extension/.output/firefox-mv2/manifest.json` (temporary add-ons are removed when Firefox closes; `npm run zip:firefox` builds a package for signing).
- During development, `npm run dev` / `npm run dev:firefox` start a browser with hot reload.

Rebuild after changing `WXT_BACKEND_URL`: it is inlined at build time and determines the manifest's host permissions. A remote backend must use https.

On a recording, the popup (toolbar icon) switches quizzes on or off for this lecture, sets how often quizzes appear (every 10/15/20/30 minutes or 2 to 6 times per lecture), questions per quiz (1 to 5) and anonymous statistics sharing, shows the live accuracy and opens the lecture summary. Pausing the video manually offers **Explain what just happened**. Answers and progress stay in `storage.local`; only anonymous attempts (picked option or skip, rewatched first) reach the backend when sharing is on.

## Dashboard

`http://localhost:3000` lists all lectures with their processing status (it refreshes while a lecture is processing). **Import lecture** ingests a public recording by URL with an optional slides PDF (up to 25 MB). A lecture page shows:

- key figures: overall accuracy, total attempts, rewatch-before-answer and skip rates;
- **Topics needing attention**: active questions with low accuracy;
- the question timeline with the answer distribution (A to D) per question;
- per question: **Verified by Lecturer**, **Pin Mandatory**, **Disable**/**Enable** (hide it from students), edit, delete; **Add Custom Question** writes a lecturer question.

All statistics are anonymous. The dashboard has no login: do not expose it publicly without access control in front of it.

## Production deployment (AWS eu-central-1)

**Hosted backend:** the extension build students get talks to https://35-157-177-131.sslip.io, one EC2 instance with PostgreSQL, the backend and Caddy (TLS, and only the extension's routes are public). The instance is too small for local models, so `deploy/aws/compose.yml` pins it to Amazon Transcribe and Bedrock. [deploy/aws/README.md](deploy/aws/README.md) covers deploying a new version (`deploy/aws/deploy.sh`), packaging the extension zip (`deploy/aws/package-extension.sh`), setting up a new instance and tearing it down. When the extension starts calling another endpoint, add it to `deploy/aws/Caddyfile`.

`docker-compose.prod.yml` runs the same three services for a server:

```sh
cp .env.example .env                    # set a strong POSTGRES_PASSWORD
cp backend/.env.example backend/.env    # MOCK_AWS=false, models, CORS_ORIGINS=https://<dashboard-domain>
docker compose -f docker-compose.prod.yml config --quiet
docker compose -f docker-compose.prod.yml up --build -d
docker compose -f docker-compose.prod.yml exec backend /code/.venv/bin/python -m scripts.seed_demo   # optional demo data
```

- PostgreSQL publishes **no port**; data lives in the `db_data` volume. The backend (`BACKEND_PORT`, default 8000) applies migrations on start; the dashboard (`FRONTEND_PORT`, default 3000) is the Next.js standalone build. Every service has a health check (`/api/health` checks the database), `restart: always` and rotated logs.
- Terminate TLS in front of both (a reverse proxy or a load balancer): the extension only accepts an https backend, so build it with `WXT_BACKEND_URL=https://<api-domain>`.
- Prefer an instance or task role over keys in `backend/.env`.

AWS conventions for the team account:

- Region **eu-central-1** for everything; resources are prefixed **`team01-`** (bucket `team01-tumlive-quiz-<aws-account-id>`, objects under `team01-media/`, Transcribe jobs `team01-transcribe-<stream>-<id>`).
- IAM permissions the backend needs: `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject` on `arn:aws:s3:::team01-tumlive-quiz-<aws-account-id>/team01-media/*` and `s3:ListBucket` on the bucket (for `HeadBucket`); `transcribe:StartTranscriptionJob`, `transcribe:GetTranscriptionJob`, `transcribe:DeleteTranscriptionJob` (only with `TRANSCRIPTION_PROVIDER=aws`); `bedrock:InvokeModel` on the `eu.anthropic.claude-haiku-5-5` and `eu.amazon.nova-pro-v1:0` inference profiles and their foundation models.
- Bedrock: Claude Haiku 5.5 does not take a `temperature`; Nova Pro is the fallback on access errors or repeated throttling.

## Development

### Backend

```sh
cd backend/
uv sync --locked
uv run fastapi dev            # http://localhost:8000, docs at /docs
uv run ruff format && uv run ruff check
uv run pytest -q              # uses <database>_test (reply_challenge_test), forces MOCK_AWS
```

Feature routers live in `app/<tag>/router.py` (endpoints with their SQL and business logic) next to `app/<tag>/schemas.py`; the ingestion pipeline and the media, transcription (Whisper, Transcribe) and AI (Ollama, Bedrock) providers are in `app/services/`. See the [backend skill](.agents/skills/backend/SKILL.md).

### API clients

The dashboard and the extension call the backend through SDKs that [Hey API](https://heyapi.dev/) generates from the backend's OpenAPI schema into `lib/api-client/` (ignored by git). Regenerate them whenever the API changes:

```sh
npm run build:api-client      # reads http://localhost:8000/openapi.json
# without a running backend:
(cd ../backend && uv run python -c "import json; from app.main import app; print(json.dumps(app.openapi()))") > /tmp/openapi.json
OPENAPI_INPUT=/tmp/openapi.json npm run build:api-client
```

### Database migrations

Migrations are managed with [Alembic](https://alembic.sqlalchemy.org/). The SQLAlchemy models in `backend/app/models.py` are the single source of truth; migrations live in `backend/migrations/versions/`. Every migration runs in its own transaction.

```sh
cd backend/
uv run alembic upgrade head   # apply all pending migrations
uv run alembic current        # show the applied revision
uv run alembic history        # list all migrations
uv run alembic downgrade -1   # revert the last migration
```

The backend container applies pending migrations on every start. See the [database-migrations skill](.agents/skills/database-migrations/SKILL.md).

## Best practices

The backend uses `ruff check` for linting and `ruff format` for formatting.\
The frontend and extension use `eslint` (`npm run lint`) for linting and `prettier` (`npm run format`) for formatting; `npm run typecheck` (frontend) and `npm run compile` (extension) type-check them.\
Before committing, always run the formatters, linters and type checks and make sure they pass.

The frontend should render components on the server where possible and follow the [Next.js Guide for interactive applications](https://nextjs.org/docs/app/guides/interactive-apps).
