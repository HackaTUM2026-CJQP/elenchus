#!/usr/bin/env bash
# Ships the backend of a git ref plus compose.yml and Caddyfile to the server
# and restarts the stack there. The server keeps its own .env and backend/.env.
#
#   deploy/aws/deploy.sh              # origin/main
#   deploy/aws/deploy.sh my-branch    # origin/my-branch if it exists
#
# The ref must contain deploy/aws/ (compose.yml and Caddyfile).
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
# A branch name means the pushed branch, not a possibly stale local one.
if git -C "$root" rev-parse --verify --quiet "origin/$ref^{commit}" >/dev/null; then
  ref="origin/$ref"
fi
echo "Deploying $ref ($(git -C "$root" rev-parse --short "$ref"))"

# Backend, compose.yml and Caddyfile all come from the same ref.
git -C "$root" archive "$ref" backend deploy/aws/compose.yml deploy/aws/Caddyfile |
  tar -x -C "$stage"
mv "$stage/deploy/aws/compose.yml" "$stage/deploy/aws/Caddyfile" "$stage/"
rm -r "$stage/deploy"

rsync -az --delete --exclude /.env --exclude /backend/.env \
  -e "ssh -i $key" "$stage/" "$host:/opt/elenchus/"
ssh -i "$key" "$host" \
  'cd /opt/elenchus && docker compose up --build -d --wait && docker compose ps'
