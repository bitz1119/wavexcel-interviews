#!/usr/bin/env bash
# Deploys one commit on this server: update the code, rebuild the images,
# swap the containers, and check the web app answers.
#
# Run by GitHub Actions (.github/workflows/deploy.yml) over SSH, or by hand:
#   bash ~/wavexcel-interviews/deploy/oracle/deploy.sh            # latest main
#   bash ~/wavexcel-interviews/deploy/oracle/deploy.sh <commit>   # a specific commit
#
# The old containers keep serving until the new images have built, so a
# failed build never takes the site down. Database migrations are NOT run
# automatically; new migration files are listed so you can apply them.

set -euo pipefail

REF="${1:-origin/main}"
# REPO_DIR is set when the script is piped in (GitHub Actions runs the copy
# from the commit being deployed); otherwise it is found from this file.
if [ -z "${REPO_DIR:-}" ]; then
  REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
fi
SCRIPT_DIR="$REPO_DIR/deploy/oracle"

log() { printf '\n==> %s\n' "$*"; }

cd "$REPO_DIR"

if [ ! -f deploy/oracle/.env ]; then
  echo "deploy/oracle/.env is missing. Create it first (see docs/DEPLOY_ORACLE.md)." >&2
  exit 1
fi

log "Fetching code"
OLD_SHA="$(git rev-parse HEAD)"
git fetch --prune origin main
NEW_SHA="$(git rev-parse --verify "${REF}^{commit}")"

# Only deploy commits that are on main.
if ! git merge-base --is-ancestor "$NEW_SHA" origin/main; then
  echo "Refusing to deploy $NEW_SHA: it is not on origin/main." >&2
  exit 1
fi

# A deploy server has no local edits worth keeping. Ignored files such as
# deploy/oracle/.env are left alone.
git checkout -q --force main 2>/dev/null || git checkout -q -B main origin/main
git reset -q --hard "$NEW_SHA"
echo "Code: ${OLD_SHA:0:7} -> ${NEW_SHA:0:7}  ($(git log -1 --format=%s))"

cd "$SCRIPT_DIR"

# Start the voice relay only when realtime keys are configured
# (Azure OpenAI, or an OpenAI API key).
PROFILES=()
if grep -Eq '^(AZURE_OPENAI_API_KEY|OPENAI_API_KEY)=.+' .env; then
  PROFILES=(--profile voice)
fi
# Sarvam relay (Indian English + Hindi). With a Sarvam key it becomes the
# primary relay in the browser, unless .env sets VOICE_RELAY_PRIMARY itself.
if grep -Eq '^SARVAM_API_KEY=.+' .env; then
  PROFILES+=(--profile sarvam)
  if ! grep -Eq '^VOICE_RELAY_PRIMARY=.+' .env; then
    export VOICE_RELAY_PRIMARY=voice
  fi
  export VOICE_RELAY_INDIC=true
fi

log "Building images (the current site keeps running meanwhile)"
docker compose ${PROFILES[@]+"${PROFILES[@]}"} build --pull

log "Starting new containers"
docker compose ${PROFILES[@]+"${PROFILES[@]}"} up -d --remove-orphans

# This script is often piped in (bash -s), so every command that could read
# stdin gets </dev/null; otherwise it would swallow the rest of the script.
# Caddy reads the Caddyfile only at startup. Reload it gracefully on every
# deploy so route changes (for example /ws/voice) take effect without dropping
# connections. If the mounted file is stale (git replaced it under a
# single-file bind mount), recreate Caddy instead.
running_caddy="$(docker compose exec -T caddy cat /etc/caddy/Caddyfile </dev/null 2>/dev/null | sha256sum | cut -d' ' -f1 || true)"
wanted_caddy="$(sha256sum Caddyfile | cut -d' ' -f1)"
if [ "$running_caddy" != "$wanted_caddy" ]; then
  log "Caddyfile mount is stale: recreating Caddy"
  docker compose up -d --no-deps --force-recreate caddy
else
  log "Reloading Caddy config"
  docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile </dev/null \
    || { echo "Caddy reload failed; recreating Caddy" >&2; docker compose up -d --no-deps --force-recreate caddy; }
fi

log "Waiting for the web app"
healthy=""
for _ in $(seq 1 36); do
  code="$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/ || true)"
  if [[ "$code" =~ ^(2|3)[0-9][0-9]$ ]]; then
    healthy="yes"
    break
  fi
  sleep 5
done

if [ -z "$healthy" ]; then
  echo "The web app did not answer within 3 minutes. Recent logs:" >&2
  docker compose logs --tail=80 web >&2 || true
  exit 1
fi
echo "Web app is up (HTTP $code)."

log "Cleaning up old images"
docker image prune -f >/dev/null

NEW_MIGRATIONS="$(git -C "$REPO_DIR" diff --name-only --diff-filter=A "$OLD_SHA" "$NEW_SHA" -- supabase/migrations || true)"
if [ -n "$NEW_MIGRATIONS" ] && [ "$OLD_SHA" != "$NEW_SHA" ]; then
  echo
  echo "::warning title=New database migrations::Apply these by hand: $(echo "$NEW_MIGRATIONS" | tr '\n' ' ')"
  echo "New migration files in this deploy. Apply each one by hand:"
  for f in $NEW_MIGRATIONS; do
    echo "  docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < $REPO_DIR/$f"
  done
fi

log "Deployed ${NEW_SHA:0:7}"
