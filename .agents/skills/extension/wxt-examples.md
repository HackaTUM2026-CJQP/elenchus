# WXT examples

[wxt-dev/examples](https://github.com/wxt-dev/examples) holds over 30 small extensions that each show one feature working. Look for one before writing extension code from scratch, then adapt it to our setup (see the last section). The repo is public: the commands below use `gh` (code search needs `gh auth login`), and every file is also at `https://raw.githubusercontent.com/wxt-dev/examples/main/<path>`.

## Find an example

`metadata.json` lists every example with its description and the browser APIs and packages it uses:

```sh
gh api -H "Accept: application/vnd.github.raw" repos/wxt-dev/examples/contents/metadata.json \
  --jq '.examples[] | select(.searchText | test("createShadowRootUi"; "i")) | "\(.url | split("/") | last): \(.description)"'
```

The metadata misses some uses (it doesn't list `react-antd-tailwindcss` for `createShadowRootUi`), so search the code too:

```sh
gh search code createShadowRootUi --repo wxt-dev/examples
```

## Read an example

```sh
gh api "repos/wxt-dev/examples/git/trees/main?recursive=1" --jq '.tree[].path | select(startswith("examples/react-shadcn/"))'
gh api -H "Accept: application/vnd.github.raw" repos/wxt-dev/examples/contents/examples/react-shadcn/wxt.config.ts
```

To run one, download it outside this repository: `npx giget@latest gh:wxt-dev/examples/examples/<name> <folder>`.

## Examples that fit this project

- `react-shadcn`: React, Tailwind CSS 4 and shadcn/ui in the popup. `extension/` follows the setup its README walks through, including the `@` alias in `tsconfig.json` that the shadcn CLI needs (the example's own `wxt.config.ts` doesn't have it). The README also explains how to run `shadcn init`.
- `react-content-script-ui`: the smallest React UI mounted on a page with `createShadowRootUi`, including `onRemove` to unmount it. A good starting point for the quiz overlay.
- `react-antd-tailwindcss`: React with Tailwind in a shadow root on the page. Its content script gets its CSS through the AntD theme provider; if you copy it without the provider, import `@/assets/globals.css` in the content script yourself, since `cssInjectionMode: "ui"` only injects CSS the content script imports.
- `tailwindcss`: Tailwind inside a content script UI.
- `basic-messaging`: one-time messages and long-lived ports between the popup and the background.
- `background-message-forwarder`: the popup sends messages through the background to content scripts in the active tab.
- `inject-script`: run code in the page's own JavaScript context. A content script can read the `<video>` element, but not page objects such as the Video.js player instance. The injected file must be listed in `web_accessible_resources` (see the example's `wxt.config.ts`).
- `content-script-session-storage`, `side-panel`, `vitest-unit-testing` and `playwright-e2e-testing`.

## Adapting an example

- The examples pin WXT `^0.20`; we use the version in `extension/package.json` (0.21). If an API doesn't match, check WXT's [upgrading guide](https://wxt.dev/guide/resources/upgrading).
- The examples use pnpm; we use npm.
- Our shadcn components use the Base UI style (`@base-ui/react`), not Radix like `react-shadcn`. Don't copy its `components/ui`; add components with `npx shadcn add <name>` in `extension/`, which uses the shadcn version in our `package.json`.
- Our global stylesheet is `assets/globals.css`, where the examples use `assets/tailwind.css`.
- Many examples put the content script in `entrypoints/content/index.tsx`. We already have `entrypoints/content.ts`, so replace it rather than adding the folder next to it (WXT refuses two entrypoints with the same name).
- Set `matches` to TUM Live (`*://live.rbg.tum.de/*` and `*://tum.live/*`) instead of the example's sites.
