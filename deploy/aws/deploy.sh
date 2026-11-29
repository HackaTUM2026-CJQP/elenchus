#!/usr/bin/env bash
# Ships the backend of a git ref plus compose.yml and Caddyfile to the server
# and restarts the stack there. The server keeps its own .env and backend/.env.
#
#   deploy/aws/deploy.sh              # origin/main
#   deploy/aws/deploy.sh my-branch
#
# ELENCHUS_HOST and ELENCHUS_SSH_KEY override the defaults below.
set -euo pipefail

host="${ELENCHUS_HOST:-ubuntu@35.157.177.131}"
key="${ELENCHUS_SSH_KEY:-$HOME/.ssh/team01-elenchus.pem}"
ref="${1:-origin/main}"

here="$(cd "$(dirname "$0")" && pwd)"
root="$(git -C "$here" rev-parse --show-toplevel)"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

git -C "$root" fetch --quiet origin
git -C "$root" archive "$ref" backend | tar -x -C "$stage"
cp "$here/compose.yml" "$here/Caddyfile" "$stage/"

rsync -az --delete --exclude /.env --exclude /backend/.env \
  -e "ssh -i $key" "$stage/" "$host:/opt/elenchus/"
ssh -i "$key" "$host" \
  'cd /opt/elenchus && docker compose up --build -d --wait && docker compose ps'
