# TUM Live Active Recall — Lecturer Portal (`frontend/`)

Next.js 16 dashboard for professors and teaching assistants (*Übungsleitung*) to review AI-generated Active-Recall lecture questions, curate mandatory checks, and inspect zero-PII student comprehension analytics.

## Quick Start (Works Standalone without Backend!)

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000` (or `npx next dev -p 3001` if port `3000` is already in use).

- **Offline Demo Preview Mode:** If the FastAPI backend (`http://localhost:8000`) is not running, the portal automatically loads two realistic TUM sample lectures (`#76593` *Introduction to Deep Learning* and `#75078` *iLab Praktikum*) with interactive **Verify**, **Pin Mandatory**, **Hide/Show**, **Edit**, **Add Custom Question**, and **Delete** controls in browser state.
- **Live Backend Mode:** When FastAPI is running on `http://localhost:8000` (configurable via `BACKEND_URL` / `NEXT_PUBLIC_BACKEND_URL`), the portal automatically switches to live PostgreSQL data and TUM Live URL + PDF slide ingestion.

## Scripts

- `npm run dev` — Start development server
- `npm run build` — Production Next.js build
- `npm run build:api-client` — Regenerate `lib/api-client/` from `./openapi.json` (or `OPENAPI_INPUT=http://localhost:8000/openapi.json`)
- `npm run typecheck` — TypeScript check
- `npm run lint` — ESLint check
- `npm run format` — Format with Prettier
