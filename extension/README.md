# TUM Live Active Recall (extension)

Browser extension for TUM Live recordings, built with WXT, React, Tailwind CSS
and shadcn/ui (Base UI). See `.agents/skills/extension/SKILL.md` for commands
and conventions; Node 22.18 or newer is required.

```sh
npm ci
npm run build           # Chrome MV3 into .output/chrome-mv3
npm run build:firefox   # Firefox MV2 into .output/firefox-mv2
```

The backend URL comes from `WXT_BACKEND_URL` in `extension/.env` (default
`http://localhost:8000`); the build also derives the manifest's
`host_permissions` from it.

## Entrypoints

- `entrypoints/background.ts`: opens the welcome page on install and routes
  messages to the backend.
- `entrypoints/popup/`: settings, the active tab's lecture status, the live
  accuracy badge and "Open Lecture Summary".
- `entrypoints/welcome/`: the one-page welcome tab.
- `entrypoints/content.ts`: the content script on TUM Live.

## Shared modules (`lib/`)

| Module | What it holds |
| --- | --- |
| `api-types.ts` | Backend request/response types (from `.overnight/api-contract.md`) |
| `background/backend-client.ts` | Backend client with timeouts; background only |
| `background/router.ts` | Validates messages, whitelists request fields, calls the backend |
| `messaging.ts` | Content script/popup → background protocol, `{ ok, data } \| { ok: false, error, status }` envelope, `sendBackgroundMessage` |
| `tab-messaging.ts` | Popup → content script protocol (`getLectureStatus`, `openLectureSummary`), `sendTabMessage`, `listenForTabMessages` |
| `lecture-status.ts` | `LectureStatusSnapshot` the content script reports to the popup |
| `settings.ts` | Settings in `storage.local` with defaults, per-lecture overrides and change events |
| `session-store.ts` | Per-lecture progress: quiz blocks, first answers, retries, scores |
| `identity.ts` | Anonymous install ID and per-question SHA-256 dedup key |
| `tum-live.ts` | Recording URL parsing and links |
| `format.ts`, `theme.ts`, `hooks/` | Display helpers, system dark mode, React hooks for settings and progress |

## Privacy

Only the background script talks to the backend. It sends the course slug,
the stream ID and non-identifying hints, never cookies, sessions or TUM Live's
signed playlist URLs. Attempts carry only `hex(SHA-256(installId + ":" +
questionId))`, and nothing is sent when "Share anonymous stats" is off.
Progress stays in `storage.local`.
