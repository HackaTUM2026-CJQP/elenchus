# Walkthrough and handover

State of branch `feat/full-product` after the overnight build: what exists, how to start it, how to demo it, and what to do next. Setup details for other machines are in the [README](README.md); the student flow is in [`userExperience.md`](userExperience.md).

## What was built

**Browser extension (`extension/`, WXT, Chrome MV3 and Firefox MV2).** On any TUM Live recording it requests the lecture from the backend (sending the views' signed playlist URLs so login-only courses work), then pauses the video at AI-chosen break slots (topic changes, never mid-sentence) and shows a block of quiz questions inside the Video.js player, also in fullscreen. Per question: instant feedback with explanation, "Unsure? Rewatch this part" with a "Back to Quiz" pill, shuffled options after rewatching, skip with Esc. A manual pause offers "Explain what just happened" (AI explanation of the last minutes plus the current frame, with follow-up chat). The end-of-lecture summary has total score, review, retry mistakes (rephrased by the LLM), practice weak areas (new questions) and Anki TSV / CSV export. Popup: per-lecture on/off, frequency (every 10/15/20/30 min or 2 to 6 times), questions per quiz, anonymous stats opt-out, live accuracy, Open Lecture Summary. Progress stays in `storage.local`; only anonymous attempts and question feedback (thumbs, reason, note) reach the backend, and neither does with the stats switch off.

**Backend (`backend/`, FastAPI, PostgreSQL, Alembic).** Chunked "zero-wait" ingestion: dead-air trimming, the first ~25 minutes of speech first (ready in 2 to 3 minutes), then 25-minute chunks. Per chunk: ffmpeg audio and slide keyframes from TUM Live's HLS streams, transcription (Amazon Transcribe via S3, or local faster-whisper), Bedrock vision notes for slides, Bedrock planning of pause points (TUM Live sections > sentence ends > silences) and questions. Endpoints for quiz data, attempts and analytics, lecturer edits, rephrasing, weak-spot questions, explain, slides PDF upload. Mock providers (`MOCK_AWS=true`) and an idempotent demo seed of two real lectures. 440 tests.

**Lecturer dashboard (`frontend/`, Next.js 16).** Lecture list with processing status and import by URL (plus optional slides PDF); per lecture key figures, topics needing attention, the question timeline with A to D answer distribution, verify / pin mandatory / disable / edit / delete / add custom question.

**Ops.** `docker-compose.yml` (local db, backend, dashboard) and `docker-compose.prod.yml` (no published database port, health checks, `restart: always`, rotated logs). Both validated with `docker compose config`; the local stack was built and smoke-tested (health, seed, dashboard pages) and removed again. The prod stack was not launched (no paid AWS hosting).

## Start everything (this machine)

Ports: **Postgres 5433**, **backend 8000**, **dashboard 3000**. Node commands need Node 24 from nvm first:

```sh
export PATH="$HOME/.nvm/versions/node/v24.22.1/bin:$PATH"
```

1. Database (container `reply_challenge_db`, already created, port 5433):

   ```sh
   docker start reply_challenge_db
   ```

2. Backend (terminal 1). `backend/.env` currently runs live mode: `MOCK_AWS=false`, Amazon Transcribe, Bedrock Haiku 5.5. For a demo without AWS set `MOCK_AWS=true`.

   ```sh
   cd backend
   uv sync --locked
   uv run alembic upgrade head
   uv run python -m scripts.seed_demo     # restores the demo lecture 54307
   uv run fastapi dev                     # http://localhost:8000/docs
   ```

3. Dashboard (terminal 2):

   ```sh
   cd frontend
   npm ci
   npm run build:api-client               # from the running backend
   npm run dev                            # http://localhost:3000
   ```

4. Extension:

   ```sh
   cd extension
   npm ci
   npm run build:api-client
   npm run build                          # .output/chrome-mv3
   npm run build:firefox                  # .output/firefox-mv2
   ```

   Chrome: `chrome://extensions`, Developer mode, **Load unpacked**, select `extension/.output/chrome-mv3`. Firefox: `about:debugging#/runtime/this-firefox`, **Load Temporary Add-on…**, select `extension/.output/firefox-mv2/manifest.json`.

Alternative, all in Docker: `docker stop reply_challenge_db && docker compose up --build -d && docker compose exec backend /code/.venv/bin/python -m scripts.seed_demo` (a root `.env` copied from `.env.example` exists locally; it holds only the development database values).

## Pitch demo script (about 6 minutes)

Lecture: **Introduction to Programming (CIT5230000), WS 2024/25, "W06U04 Error handling", stream 54307**, https://live.rbg.tum.de/w/WiSe24ItP/54307. Its lecturer approved processing; it is the only course the backend processes by default. It is seeded from a real faster-whisper + Bedrock run: 13 AI questions plus 1 lecturer-written question, 9 break slots and 262 invented demo attempts. Before the pitch: start everything as above, run `seed_demo` once more so the statistics are fresh, and keep the extension pinned.

1. **Problem (dashboard, `/`).** "Students binge recordings passively." Show the lecture list with its status badges (the seeded lecture, plus any you imported).
2. **Zero setup (extension).** Show the welcome tab (open it from the extension's details if closed) and the popup on the recording: "Quizzes on", every 20 min, 3 questions, live accuracy.
3. **Natural pause.** On 54307, seek to **20:00** and press play. At about 20:15 the video pauses at the end of a sentence and the quiz opens in the player (checked exceptions, try/catch, the finally block). Point out the source badge (AI-generated / Verified by Lecturer) and the progress header.
4. **Answer wrong on purpose.** Red/green feedback and explanation; click **Rewatch this part**: the player jumps to where the professor explained it and the **Back to Quiz** pill appears; return (options are reshuffled). Finish the block, **Continue watching**.
5. **Explain.** Pause manually: **Explain what just happened** opens a panel with an explanation of the last minutes and the current slide; ask one follow-up ("Why does finally run even after a return?").
6. **Review.** Popup, **Open Lecture Summary**: total score, **Retry mistakes** (the wrong question comes back rephrased), **Practice weak areas**, **Export Anki Deck (.tsv)**.
7. **Lecturer view (dashboard, `/lectures/54307`).** Key figures, **Topics needing attention** (matching catch blocks, exception propagation), the timeline with A to D bars. Click **Verified by Lecturer** and **Pin Mandatory** on a question; mention that the next student sees the verified badge.
8. **Lecturer consent (dashboard, `/courses`).** Only courses whose lecturer turned quizzes on are processed. Show the switch for Introduction to Programming; a recording of any other course gets "Quizzes aren't enabled for this course yet" in the extension, and nothing of it is downloaded or sent to the AI.
9. **Privacy close.** Everything personal stays in the browser; the backend sees anonymous attempts and, to process a recording, the signed playlist link only in memory.
10. **Optional live import (needs live mode).** In the dashboard, **Import lecture** with `https://live.rbg.tum.de/w/WiSe24ItP/54741` (a 163 s public recording): it completes in about 35 s with transcript, slide notes and a question. A full 2-hour lecture takes 5 to 7 minutes (first chunk after 2 to 3).

Fallback if Wi-Fi or AWS fail: set `MOCK_AWS=true` in `backend/.env` and restart the backend. Steps 1 to 4, 6 (review/export) and 7 work from the seeded data; explain, retry rephrasing and practice then come from the mock provider. The video itself still streams from TUM Live.

## Milestones (`.overnight/progress.json`)

| Milestone | State | Proof (short) |
| --- | --- | --- |
| M0 Bootstrap, git safety, AWS + TUM Live preflight | passing | push URL disabled, secret hook, Postgres on 5433, AWS and TUM Live preflight |
| M1 Database models and Alembic migrations | passing | 8 tables, single head `f3484ec87453`, up/down/up ok, `alembic check` clean |
| M2 Chunked ingestion, slide vision, question engine, mock, seed | passing | live smoke on 54741 (ffmpeg + Whisper + Bedrock), seed under 1 s |
| M3 FastAPI routers, CORS, OpenAPI, backend tests | passing | 13 contract operation IDs, CORS checks, full test suite |
| M4 Next.js lecturer dashboard | passing | client regen without diff; typecheck, format, lint, build |
| M5 Extension messaging, popup, welcome tab | passing | compile, format, lint, Chrome and Firefox builds |
| M6 Player integration, overlays, rewatch, explain, summary | passing | headless Chrome E2E on TUM Live, 130 unit tests |
| M7 End-to-end integration | passing | live ingest of a full 2-hour lecture, Playwright 14/14 on TUM Live, `e2e_check` 24/24 against real Bedrock |
| M8 Polish, anti-stub audit, secret scan, final checks | passing | this handover; checks below |

Final checks for M8: backend `ruff format --check`, `ruff check`, `pytest -q` (440 passed); frontend `typecheck`, `check-format`, `lint`, `build`; extension `compile`, `check-format`, `lint`, `build`, `build:firefox`, `npm test` (130 passed); both API clients regenerated without changes; `git log -p` secret scan empty.

## Known limitations

- **Amazon Transcribe was denied at first.** The preflight found `transcribe:StartTranscriptionJob` denied for the team IAM user, so the pipeline got a complete local [faster-whisper](https://github.com/SYSTRAN/faster-whisper) provider (`TRANSCRIPTION_PROVIDER=whisper`, Metal on Apple Silicon: 25 minutes of audio in about 80 s). The organisers granted Transcribe later in the night; `backend/.env` now uses `TRANSCRIPTION_PROVIDER=aws`; the demo data of 54307 comes from a local faster-whisper run. Keep `whisper` as the fallback if access is revoked.
- **Claude models for team01.** Of the `eu.*` inference profiles only `eu.anthropic.claude-haiku-5-5` (Claude) and the Amazon Nova models are allowed; Sonnet, Opus and Haiku 4.5 return AccessDenied and Claude 3.x is end-of-life. Haiku 5.5 is primary (no `temperature`, it is deprecated there), `eu.amazon.nova-pro-v1:0` the fallback on access errors or repeated throttling.
- **Signed playlist URLs.** TUM Live's `playlistUrl` carries a 7-hour JWT with the viewer's TUM Live user ID. The extension forwards it (only https `.m3u8` on `live.rbg.tum.de` / `tum.live`) so login-only courses can be processed; the backend holds it in memory only while the job is queued or running (at most 7 hours), never stores or logs it, and redacts tokens from errors. The backend accepts a client's URL only if its signed path belongs to the stream (`/vod/<stream ID>/…`) or its course (`/vod/<course slug>_…`), so a lecture of an approved course can't bring in another course's recording; TUM Live itself confirms the course slug, even for login-only recordings. Dashboard imports have no signed URLs, so they work only for public recordings.
- **No login on the dashboard** (prototype scope): put it behind access control before exposing it.
- **E2E browser coverage:** Chrome was tested end to end on TUM Live (headless Chrome 158; Playwright's bundled Chromium cannot play TUM Live's H.264 HLS). Firefox is built and type-checked but was not driven in a real browser.
- **Finished recordings only.** Ongoing live streams (`liveNow`) are rejected; only finished recordings are processed.
- **Branch split note:** commit `a40e1ed` (backend) also contains the deletion of `extension/entrypoints/content.ts`; move that one-line deletion into the extension commit when splitting the branch.

## Next steps for the team

1. **Rotate credentials.** A GitHub token and AWS access keys were pasted into the chat that started this run. Revoke the GitHub token (GitHub, Settings, Developer settings, Personal access tokens) and deactivate and replace the AWS access key of the team IAM user (IAM, Users, Security credentials), then update `backend/.env`. Neither value is in git (history scan empty).
2. **Re-enable pushing** (it was disabled so nothing could leave the machine):

   ```sh
   git config --unset remote.origin.pushurl
   ```

3. Split `feat/full-product` into the per-feature branches (planned stack: backend-db, backend-api, backend-ai-pipeline, backend-seed-tests, dashboard, extension, chore/e2e-docs), review, then push and open the pull requests.
4. Decisions taken without asking are logged in `.overnight/decisions.md` (local, not committed); skim it before the review.
