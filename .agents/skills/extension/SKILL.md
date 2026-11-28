---
name: extension
description: Build or change the browser extension in extension/ (WXT, React, Tailwind CSS, shadcn/ui). Use when adding or changing content scripts, the popup, background logic or quiz UI shown on TUM Live, when looking for WXT example code to start from, or when running the extension in a browser.
---

# Extension

[WXT](https://wxt.dev) with React 19, Tailwind CSS 4 and shadcn/ui components built on Base UI. Run every command from `extension/`, with Node 22 or newer: WXT requires it, and older Node can't load `prettier.config.ts`.

```sh
npm ci                # also runs `wxt prepare`, which generates .wxt/ (types, tsconfig)
npm run dev           # opens Chrome with the extension loaded, reloads on changes
npm run dev:firefox
npm run build         # production build into .output/
```

WXT generates the manifest from the entrypoints and `wxt.config.ts`; there is no `manifest.json` to edit.

## Layout

- `entrypoints/`: each file or folder is one part of the extension. `background.ts` (`defineBackground`), `content.ts` (`defineContentScript`) and `popup/` (the toolbar popup: `index.html`, `main.tsx`, `App.tsx`).
- `components/ui/`: shadcn/ui components.
- `assets/globals.css`: Tailwind and the shadcn theme variables.
- `@/` points at the `extension/` folder.

WXT auto-imports its helpers (`defineBackground`, `defineContentScript`, `createShadowRootUi`, `browser`), so they need no import statement. Use `browser.*` for extension APIs, not `chrome.*`.

## Start from a working example

Before building a new feature (content script UI, messaging, storage, injected scripts, a side panel, tests), look for a WXT example that already does it. [wxt-examples.md](wxt-examples.md) explains how to search and read them, which ones fit this project, and what to change when copying one.

## Content script on TUM Live

- `content.ts` runs on every TUM Live page (`*://live.rbg.tum.de/*`). Recordings are under `/w/`, so check the URL before looking for the player.
- Show quiz UI on the lecture page with WXT's [content script UI](https://wxt.dev/guide/essentials/content-scripts.html#ui): set `cssInjectionMode: "ui"`, import the CSS in the content script and mount React with `createShadowRootUi`. The shadow root keeps TUM Live's styles and ours from affecting each other.
- For TUM Live's API and the video player, read the [tum-live skill](../tum-live/SKILL.md).- The extension has no generated backend client yet. If it needs one, copy the Hey API setup from `frontend/openapi-ts.config.ts` and `frontend/hey-api.ts`.

## Check your change

```sh
npm run compile   # type check
npm run format
npm run lint      # typescript-eslint and React Hooks rules
```

Then run `npm run dev`, open a TUM Live recording and go through the flow by hand.
