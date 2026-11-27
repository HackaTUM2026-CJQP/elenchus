FROM ghcr.io/astral-sh/uv:python3.14-trixie

COPY uv.lock pyproject.toml /code/

WORKDIR /code

# Disable development dependencies
ENV UV_NO_DEV=1
RUN uv sync --locked

COPY . .

# Apply pending Alembic migrations (migrations/versions/), then start the API.
CMD ["sh", "-c", "/code/.venv/bin/alembic upgrade head && exec /code/.venv/bin/fastapi run app/main.py --port 80"]
