FROM ghcr.io/astral-sh/uv:python3.14-trixie

# ffmpeg extracts audio and slide keyframes from TUM Live's HLS streams.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

COPY uv.lock pyproject.toml /code/

WORKDIR /code

# Disable development dependencies
ENV UV_NO_DEV=1
RUN uv sync --locked

# faster-whisper (TRANSCRIPTION_PROVIDER=whisper) downloads its model here on
# first use; mount a volume to keep it, or bake one into the image with
# `--build-arg WHISPER_PRELOAD_MODEL=large-v3-turbo`.
ENV HF_HOME=/code/.cache/huggingface
ARG WHISPER_PRELOAD_MODEL=""
RUN if [ -n "$WHISPER_PRELOAD_MODEL" ]; then \
        /code/.venv/bin/python -c "import sys; from faster_whisper import download_model; download_model(sys.argv[1])" "$WHISPER_PRELOAD_MODEL"; \
    fi

COPY . .

# Apply pending Alembic migrations (migrations/versions/), then start the API.
CMD ["sh", "-c", "/code/.venv/bin/alembic upgrade head && exec /code/.venv/bin/fastapi run app/main.py --port 80"]
