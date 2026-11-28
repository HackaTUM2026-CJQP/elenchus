
# IMPORTANT: Remember to regularly update NODE_VERSION to the latest LTS version.
ARG NODE_VERSION=24.15.0-slim

# ============================================
# Stage 0: OpenAPI schema of the backend
# ============================================
# lib/api-client is generated (and ignored by git), so the image generates it
# from the backend source in the named build context "backend"
# (docker-compose.yml sets it; with plain docker build, pass
# --build-context backend=../backend).
FROM ghcr.io/astral-sh/uv:python3.14-trixie AS openapi

WORKDIR /code

ENV UV_NO_DEV=1
COPY --from=backend uv.lock pyproject.toml ./
RUN uv sync --locked

COPY --from=backend app ./app
# MOCK_AWS: importing the app must not look for AWS credentials.
RUN MOCK_AWS=true /code/.venv/bin/python -c \
    "import json; from app.main import app; print(json.dumps(app.openapi()))" \
    > /openapi.json


# ============================================
# Stage 1: Install Dependencies
# ============================================
FROM node:${NODE_VERSION} AS dependencies

WORKDIR /app

COPY package.json package-lock.json ./

RUN npm ci --no-audit --no-fund


# ============================================
# Stage 2: Build Next.js App
# ============================================
FROM node:${NODE_VERSION} AS builder

WORKDIR /app

# Copy project dependencies from dependencies stage
COPY --from=dependencies /app/node_modules ./node_modules

# Copy application source code
COPY . .

# Generate the Hey API client from the schema of stage 0
COPY --from=openapi /openapi.json /tmp/openapi.json
RUN OPENAPI_INPUT=/tmp/openapi.json npm run build:api-client

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN npm run build

# ============================================
# Stage 3: Serve Application with Node
# ============================================
FROM node:${NODE_VERSION} AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
ENV NEXT_TELEMETRY_DISABLED=1


# Copy production assets
COPY --from=builder --chown=node:node /app/public ./public

# Set the correct permission for prerender cache
RUN mkdir .next
RUN chown node:node .next

# Automatically leverage output traces to reduce image size
# https://nextjs.org/docs/advanced-features/output-file-tracing
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static

# Switch to non-root user for security best practices
USER node

# Expose port 3000 to allow HTTP traffic
EXPOSE 3000

# Start Next.js standalone server
CMD ["node", "server.js"]