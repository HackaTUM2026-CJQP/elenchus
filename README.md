# Elenchus

**Turning passive lecture recordings into interactive active-recall sessions—with zero setup for students and actionable topic analytics for lecturers.**

Built for **HackaTUM 2026 (Reply Challenge)**, **Elenchus** tackles a core challenge at TUM: roughly 80% of students watch lecture recordings online via TUM Live rather than attending in person, often losing focus after 20–25 minutes. Instead of letting recordings play passively, our system intelligently pauses at natural speech and topic breaks to test understanding, explain confusing moments on demand, and show lecturers exactly where students struggle.

[Download for Chrome](https://github.com/HackaTUM2026-CJQP/reply-challenge/releases/download/v1.0.0/elenchus-0.1.0-chrome.zip)
- Unpack the Zip
- Go to chrome://extensions/
- Enable Developermode
- Press on "Load unpacked extension" and selected the folder

---

## Key Features

### For Students (Browser Extension)
- **Zero-Setup Experience:** Works immediately on any `live.rbg.tum.de/w/<course>/<streamId>` recording—no account, no login, and no configuration required.
- **Natural Break Pauses:** Combines AI transcript analysis with TUM Live's speech silence metadata so quizzes never interrupt mid-sentence or mid-derivation.
- **Zero-Wait First Quiz:** When an uncached lecture is opened, the backend trims leading dead air and prioritizes the first ~25 minutes in the background, ensuring Quiz 1 is ready before the 20-minute mark.
- **Interactive Quiz Overlays (Fullscreen-Ready):**
  - Progress bar markers show upcoming (blue), aced (green), missed (orange), and skipped (faint) quiz checkpoints.
  - **Pre- & Post-Answer Rewatch:** Jump directly to the timestamp where the professor explained a concept, then return via a floating **↩ Back to Quiz** button (with shuffled options to prevent position memorization).
  - **Smart Mistake Retries:** Wrong answers trigger background LLM rephrasing—testing the exact same concept with fresh wording and distractors at the end of the lecture.
- **" Explain What Just Happened":** Pausing manually brings up a non-intrusive corner button that explains the last ~2–3 minutes and current slide, complete with follow-up chat.
- **Study Exports & Weak-Spot Practice:** Generate targeted practice questions on weak topics or export results in one click to **Anki (`.tsv`)** or **CSV (`.csv`)**.
- **Privacy by Default (GDPR / DSGVO Compliant):** Personal answers, progress, and settings stay strictly in `browser.storage.local`. Cookies and TUM identities never leave the browser; only opt-out anonymous option counters and optional thumbs-up/down ratings are shared to help lecturers improve their courses.

### For Lecturers (Web Dashboard)
- **Course & Lecture Curation:** Import TUM Live recordings (with optional slide PDF uploads), inspect AI-generated questions, edit wording, pin mandatory questions, or verify them (`Verified by Lecturer`).
- **Topic & Distractor Analytics:** View overall accuracy, rewatch-before-answer rates, A/B/C/D answer distributions, and automatically flagged difficult topics (`<45%` accuracy) to revisit in the next lecture or exercise sheet.

---

## System Architecture

The platform connects a privacy-first browser extension, a Python/PostgreSQL ingestion engine, a Next.js lecturer dashboard, and AI models that run locally: **Whisper** for speech-to-text and a vision language model on **Ollama** for slides, questions and explanations. No lecture audio or student question leaves the machine that runs the backend. Amazon Transcribe and Bedrock in `eu-central-1` remain available as an alternative (`TRANSCRIPTION_PROVIDER=aws`, `AI_PROVIDER=bedrock`); the diagram below shows that AWS variant.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture-dark.png">
  <img src="docs/architecture-light.png" alt="UML deployment diagram: in the student's browser the content script reads TUM Live and controls the player, and the extension's background worker is the only part that calls the FastAPI backend. The backend, the Next.js dashboard and PostgreSQL run in Docker Compose; the backend reads TUM Live's API and HLS media and calls Amazon Bedrock, Transcribe and S3 in eu-central-1.">
</picture>

### How the AI Pipeline Works
- **Dead-Air Trimming & Chunking:** Using TUM Live's `silences` metadata, pre-lecture waiting time is trimmed and the recording is split into ~25-minute chunks—processing Chunk 1 immediately while the student starts watching.
- **Multimodal Context Extraction:** `ffmpeg` extracts mono audio for **Whisper** (`large-v3-turbo` through faster-whisper, on Metal on Apple Silicon, auto-detecting German or English) while scene-change detection captures slide keyframes from TUM Live's presentation stream, which the local vision model turns into markdown notes.
- **Question & Break-Slot Synthesis:** a local model on **Ollama** (`qwen3.5:9b` by default, JSON-schema-constrained output) aligns slide markdown summaries with timestamped transcript segments to generate conceptual multiple-choice questions and natural pause points.
- **Login-Protected Course Support:** For restricted TUM courses, the extension passes the student's temporary signed HLS playlist URL in memory for active ingestion—it is never logged or persisted on the backend[cite: 1].

---

## Project Structure

```text
├── backend/       # FastAPI (Python 3.14), psycopg3, Alembic migrations, Whisper + Ollama AI pipeline
├── extension/     # Cross-browser extension (Chrome MV3 & Firefox MV2) with Shadow-DOM UI
├── frontend/      # Next.js 16 Lecturer Control & Analytics Dashboard
├── docs/          # Architecture diagrams & product documentation
└── docker-compose.yml

```

> Looking for local installation and developer instructions? See the technical setup guide in [`SETUP.md`](SETUP.md).

---

## Team

Built by **Team 01 (CJQP)** for the **Reply Challenge @ HackaTUM 2026**.
