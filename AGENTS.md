<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `frontend/node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `frontend/node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:general-development-rules -->

This repository has detailed instructions in the README.md.
Read everything regarding the tech-stack, repository structure, setup, workflow and development rules BEFORE making any changes.
Pay special attention to the sections `### Installation and Setup` and `## Best practices`!

<!-- END:general-development-rules -->

## What we're building

A browser extension for TUM Live lecture recordings. It pauses the video three or four times per lecture, at moments that suit a question (not mid-sentence), and asks a short block of quiz questions so students can check that they understood the material. The video continues once the student finishes the block. The backend generates and stores the questions.

The GitHub issues hold the plan: [#5 Brainstorming](https://github.com/HackaTUM2026-CJQP/reply-challenge/issues/5) lists the feature ideas and [#2 Reverse-Engineer TUM Live](https://github.com/HackaTUM2026-CJQP/reply-challenge/issues/2) has what we learned about TUM Live. Check them before starting a feature. Being GDPR (DSGVO) compliant is part of the pitch, so collect only the student data a feature needs.

## Repository layout

- `backend/`: FastAPI, Python 3.14, uv, PostgreSQL through psycopg, Alembic migrations.
- `extension/`: the browser extension, built with WXT, React, Tailwind CSS and shadcn/ui.
- `frontend/`: a Next.js app with shadcn/ui. It calls the backend through an SDK that Hey API generates into `frontend/lib/api-client` (`npm run build:api-client`, with the backend running). The generated folder is ignored by git; don't commit it.

`extension/` and `frontend/` need Node 22.18 or newer: older versions can't load their `prettier.config.ts`, and WXT requires Node 22.

## Guidance per task

- Endpoints, request/response models, settings and SQL in `backend/`: [backend skill](.agents/skills/backend/SKILL.md).
- Tables, columns, indexes or constraints: [database-migrations skill](.agents/skills/database-migrations/SKILL.md).
- Anything in `extension/`: [extension skill](.agents/skills/extension/SKILL.md). Before building a new extension feature, look for a working WXT example ([wxt-examples.md](.agents/skills/extension/wxt-examples.md)).
- Anything that reads from or controls TUM Live (its API, subtitles, the video player, what may be sent to our backend): [tum-live skill](.agents/skills/tum-live/SKILL.md).
- Anything in `frontend/`: the Next.js note at the top of this file and the frontend part of `## Best practices` in the README.

## Before committing

Run the formatters, linters and type checks for what you changed and make sure they pass:

- `backend/`: `uv run ruff format` and `uv run ruff check`.
- `extension/`: `npm run format`, `npm run lint` and `npm run compile`.
- `frontend/`: `npm run format`, `npm run lint` and `npm run typecheck`.

Never commit `.env` files, secrets or real user data.

## Skills

Skills live in `.agents/skills/<name>/SKILL.md`, so any agent tool can read them. `.claude/skills/<name>` is a symlink to the same folder so Claude Code loads them too. To add one:

1. Create `.agents/skills/<name>/SKILL.md` with `name` and `description` frontmatter. The description says when to use the skill; agents decide from it alone.
2. Link it for Claude Code: `ln -s ../../.agents/skills/<name> .claude/skills/<name>`.
3. Add a line under "Guidance per task" saying which tasks need it.
