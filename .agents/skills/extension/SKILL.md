---
name: extension
description: Build or change the browser extension in extension/ (WXT, React, Tailwind CSS, shadcn/ui). Use when adding or changing content scripts, the popup, background logic, quiz UI shown on TUM Live or calls to our backend, when looking for WXT example code to start from, or when running the extension in a browser.
---

# Extension

[WXT](https://wxt.dev) with React 19, Tailwind CSS 4 and shadcn/ui components built on Base UI. Run every command from `extension/`, with Node 22.18 or newer: WXT requires Node 22, and older versions can't load `prettier.config.ts`.

```sh
npm ci                # also runs `wxt prepare`, which generates .wxt/ (types, tsconfig)
npm run dev           # opens Chrome with the extension loaded, reloads on changes
npm run dev:firefox
npm run build         # production build into .output/
```

WXT generates the manifest from the entrypoints and `wxt.config.ts`; there is no `manifest.json` to edit. `npm run dev` starts a fresh browser profile each time. To stay signed in to TUM Live between runs, create `extension/web-ext.config.ts` (git ignores it):

```ts
import { defineWebExtConfig } from "wxt";

export default defineWebExtConfig({
  chromiumArgs: ["--user-data-dir=./.wxt/chrome-data"],
  startUrls: ["https://live.rbg.tum.de/"],
});
```

## Layout

- `entrypoints/`: each file or folder is one part of the extension. `background.ts` (`defineBackground`), `content.ts` (`defineContentScript`) and `popup/` (the toolbar popup: `index.html`, `main.tsx`, `App.tsx`).
- `entrypoints/example.content/`: a demo copied from a WXT example. It still runs on example.com and imports no CSS; delete it or turn it into real UI.
- `components/ui/`: shadcn/ui components. Add more with `npx shadcn add <name>`.
- `assets/globals.css`: Tailwind and the shadcn theme variables.
- `@/` points at the `extension/` folder.

Each entrypoint name may exist once: `content.ts` and `content/index.tsx` are both called `content`, and WXT stops with "Multiple entrypoints with the same name". To give the content script more files, replace `content.ts` with a `content/` folder instead of adding one next to it.

WXT auto-imports its helpers (`defineBackground`, `defineContentScript`, `createShadowRootUi`, `browser`), so they need no import statement. Use `browser.*` for extension APIs, not `chrome.*`.

## Start from a working example

Before building a new feature (content script UI, messaging, storage, injected scripts, a side panel, tests), look for a WXT example that already does it. [wxt-examples.md](wxt-examples.md) explains how to search and read them, which ones fit this project, and what to change when copying one.

## Content script on TUM Live

- `content.ts` runs on every TUM Live page, at both `live.rbg.tum.de` and `tum.live`. Recordings are under `/w/`, so check the URL before looking for the player.
- TUM Live is a single-page app, so the content script has to react to navigation and find the player again. The [tum-live skill](../tum-live/SKILL.md) explains how, along with TUM Live's API and which data may leave the browser.
- Show quiz UI on the lecture page with WXT's [content script UI](https://wxt.dev/guide/essentials/content-scripts.html#ui): set `cssInjectionMode: "ui"`, import `@/assets/globals.css` in the content script and mount React with `createShadowRootUi`. The shadow root keeps TUM Live's styles and ours from affecting each other.

## Calling our backend

- Call the backend from the background script, and have the content script ask it with `browser.runtime.sendMessage`. A content script's `fetch` is subject to TUM Live's CORS rules; the background script can reach any origin listed in `host_permissions` (under `manifest` in `wxt.config.ts`).
- Read the backend URL from `import.meta.env.WXT_BACKEND_URL`, set in `extension/.env` (git ignores it). WXT only exposes variables that start with `WXT_` or `VITE_`, and `process.env` doesn't exist in an extension.
- There is no generated backend client yet. To add one, install `@hey-api/openapi-ts` as a dev dependency and copy `frontend/openapi-ts.config.ts` and `frontend/hey-api.ts`, replacing `process.env.BACKEND_URL` with `import.meta.env.WXT_BACKEND_URL`. Keep the generated `lib/api-client/` out of git, as `frontend/` does.
- The hosted backend (see `deploy/aws/README.md`) only forwards the routes in `deploy/aws/Caddyfile`. When the extension calls a new endpoint, add its method and path there, or the students' build gets a 404.

## Check your change

```sh
npm run compile   # type check
npm run format
npm run lint      # typescript-eslint and React Hooks rules
```

Then run `npm run dev`, open a TUM Live recording and go through the flow by hand.
