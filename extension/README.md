# TUM Live Active Recall (extension)

Browser extension for TUM Live recordings, built with WXT, React, Tailwind CSS
and shadcn/ui (Base UI). See `.agents/skills/extension/SKILL.md` for commands
and conventions; Node 22.18 or newer is required.

```sh
npm ci
npm run build:api-client  # needs the backend on :8000 (or OPENAPI_INPUT)
npm run build             # Chrome MV3 into .output/chrome-mv3
npm run build:firefox     # Firefox MV2 into .output/firefox-mv2
npm test                  # Vitest unit tests (scheduler, playback, quiz flow)
```

The background script calls the backend through a client that
[Hey API](https://heyapi.dev) generates from the backend's OpenAPI schema into
`lib/api-client/` (ignored by git, so generate it before the first build and
whenever the API changes). `npm run build:api-client` reads
`http://localhost:8000/openapi.json`; to generate without a running backend,
point `OPENAPI_INPUT` at a schema file:

```sh
(cd ../backend && uv run python -c "import json; from app.main import app; print(json.dumps(app.openapi()))") > /tmp/openapi.json
OPENAPI_INPUT=/tmp/openapi.json npm run build:api-client
```

The backend URL comes from `WXT_BACKEND_URL` in `extension/.env` (default
`http://localhost:8000`); `hey-api.ts` hands it to the generated client, and
the build also derives the manifest's `host_permissions` from it.

## Entrypoints

- `entrypoints/background.ts`: opens the welcome page on install and routes
  messages to the backend.
- `entrypoints/popup/`: settings, the active tab's lecture status, the live
  accuracy badge and "Open Lecture Summary".
- `entrypoints/welcome/`: the one-page welcome tab.
- `entrypoints/content/`: the content script on TUM Live. `index.tsx` follows
  SPA navigation and mounts the UI in a shadow root inside the main
  `.video-js` element (so it stays visible in fullscreen);
  `lecture-controller.ts` loads the lecture, plans the quizzes, pauses the
  player at break slots and runs the quiz flow; `player.ts` finds and
  re-finds the Video.js player; `progress-markers.ts` marks the quizzes on
  its progress bar; `quiz-overlay.tsx`, `back-to-quiz-pill.tsx` and
  `lecture-summary.tsx` are the overlays.

## Shared modules (`lib/`)

| Module | What it holds |
| --- | --- |
| `api-client/` | Generated Hey API SDK and types (`npm run build:api-client`, never edited) |
| `background/backend-client.ts` | Generated SDK instance, timeouts and readable errors; background only |
| `background/router.ts` | Validates messages, whitelists request fields, calls the backend through the SDK |
| `messaging.ts` | Content script/popup → background protocol, `{ ok, data } \| { ok: false, error, status }` envelope, `sendBackgroundMessage` |
| `tab-messaging.ts` | Popup → content script protocol (`getLectureStatus`, `openLectureSummary`, `resetQuizProgress`), `sendTabMessage`, `listenForTabMessages` |
| `lecture-status.ts` | `LectureStatusSnapshot` the content script reports to the popup |
| `settings.ts` | Settings in `storage.local` with defaults, per-lecture overrides and change events |
| `session-store.ts` | Per-lecture progress: quiz blocks, first answers, retries, scores, "Start quizzes over" |
| `identity.ts` | Anonymous install ID and per-question SHA-256 dedup key |
| `tum-live.ts` | Recording URL parsing, links and the TUM Live playlist URL check |
| `tum-live-watch.ts` | TUM Live's watch response: title, duration, silences, offsets and the views' signed playlist URLs (memory only) |
| `quiz/scheduler.ts` | Pure quiz planning: targets from the settings, snapping to break slots, 10-minute spacing, question selection |
| `quiz/playback.ts` | Tells natural playback from seeks, so only watching across a break pauses the video |
| `quiz/quiz-flow.ts` | Pure state transitions of one quiz block (answer, rewatch, reshuffle, skip, summary) |
| `format.ts`, `theme.ts`, `hooks/` | Display helpers, system dark mode, React hooks for settings and progress |

## Privacy

Only the background script talks to the backend. To ingest a lecture it sends
the course slug, the stream ID, hints from the watch response (title,
duration, silences) and each view's signed `playlistUrl` (a 7-hour token with
the student's TUM Live user ID). The backend needs those links to download a
recording that requires a login; it uses them only in memory while it
processes the lecture and never stores or logs them. The extension never logs
them or keeps them in `storage.local` either, and the background script
forwards only https HLS playlists on TUM Live's hosts. Cookies, the session
and the password never leave the browser. Attempts and question
feedback (thumbs up or down, an optional reason and a note of up to 500
characters) carry only `hex(SHA-256(installId + ":" + questionId))`, and
nothing is sent when "Share anonymous stats" is off; the thumbs are hidden
then. Taking a vote back deletes it on the server, also with sharing off. Progress and answer history stay in `storage.local`.
