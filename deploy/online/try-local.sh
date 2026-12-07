#!/bin/sh
# D-1045: the whole online stack on THIS computer (macOS with Docker Desktop, or Linux), with a REAL worker: Postgres,
# the migrations, the web (http://127.0.0.1:$MANDAT_TRY_PORT, no TLS), runner-api, llm-proxy (org mode) and research in
# Docker; the worker on this computer as on a server (D-1040), running real tasks in Docker sandboxes.
#   deploy/online/try-local.sh init [--port 3100]   a new env file with random values (never printed)
#   deploy/online/try-local.sh up                    images, folders, the compose services; the worker's env
#   deploy/online/try-local.sh worker [--host NAME]  the worker in this terminal (Ctrl-C drains it); a second one with
#                                                    another --host shows a takeover (D-940)
#   deploy/online/try-local.sh status | down
# Options before the command: --env FILE (default ~/.config/harnova/try.env), --project NAME (default harnova-try).
# Its own folder (MANDAT_HOME, default ~/.harnova-try), ports and proxy name, so the desktop app (~/.mandat, its
# mandat-llm-proxy on 8787/8788) keeps running beside it.
set -eu
ENV_FILE="${HOME}/.config/harnova/try.env"
PROJECT=harnova-try
while [ $# -gt 0 ]; do
  case "$1" in
    --env) ENV_FILE=${2:?--env needs a file}; shift 2 ;;
    --project) PROJECT=${2:?--project needs a name}; shift 2 ;;
    *) break ;;
  esac
done
CMD=${1:-}
[ $# -eq 0 ] || shift
fail() { echo "try-local: $*" >&2; exit 1; }
[ -f deploy/docker-compose.online.yml ] || fail "run from the repository folder"
case "$PROJECT" in *[!a-z0-9-]* | "") fail "--project: lowercase letters, digits and - only" ;; esac
export MANDAT_HOME="${MANDAT_HOME:-$HOME/.harnova-try}"
RUN_ENV="$MANDAT_HOME/try.env"       # the env file + this computer's defaults (mode 600)
WORKER_ENV="$MANDAT_HOME/worker.env" # the worker's names only (deploy/worker/worker-env.sh)
compose() { docker compose -p "$PROJECT" --env-file "$RUN_ENV" -f deploy/docker-compose.online.yml -f deploy/docker-compose.online-try.yml "$@"; }
val() { sed -n "s/^$1=//p" "$2" | tail -n 1; }

case "$CMD" in
  init)
    port=3100
    [ "${1:-}" != "--port" ] || port=${2:?--port needs a number}
    [ ! -e "$ENV_FILE" ] || fail "$ENV_FILE exists; remove it first or use --env"
    mkdir -p "$(dirname "$ENV_FILE")"
    umask 077
    {
      for n in BETTER_AUTH_SECRET MANDAT_KEK MANDAT_RUNNER_JWT_SECRET MANDAT_SEARXNG_SECRET; do echo "$n=$(openssl rand -hex 32)"; done
      for n in MANDAT_PG_PASSWORD MANDAT_WEB_DB_PASSWORD MANDAT_WORKER_DB_PASSWORD; do echo "$n=$(openssl rand -hex 24)"; done
      echo "MANDAT_DOMAIN=127.0.0.1"
      echo "MANDAT_TRY_PORT=$port"
    } > "$ENV_FILE"
    echo "try-local: wrote $ENV_FILE (random values, mode 600); next: deploy/online/try-local.sh up"
    ;;
  up)
    [ -f "$ENV_FILE" ] || fail "no env file $ENV_FILE (deploy/online/try-local.sh init)"
    docker info >/dev/null 2>&1 || fail "Docker is not running"
    [ -f packages/cli/dist/main.js ] || fail "build first: pnpm install --frozen-lockfile && pnpm build"
    images=$(pnpm --silent mandat images build) || fail "pnpm mandat images build failed"
    proxy=$(printf '%s\n' "$images" | sed -n 's/^\(mandat-llm-proxy:[^ ]*\) .*/\1/p' | head -n 1)
    [ -n "$proxy" ] || fail "no mandat-llm-proxy image in the output of images build"
    mkdir -p "$MANDAT_HOME/proxy"
    chmod 700 "$MANDAT_HOME"
    [ -s "$MANDAT_HOME/proxy/secret" ] || node -e "require('fs').writeFileSync(process.argv[1], require('crypto').randomBytes(32), { mode: 0o600 })" "$MANDAT_HOME/proxy/secret"
    # the proxy runs as the owner of that secret: uid 0 under rootless Docker, this user otherwise (as `mandat proxy start`)
    if docker info --format '{{json .SecurityOptions}}' 2>/dev/null | grep -q rootless; then infra=0:0; else infra="$(id -u):$(id -g)"; fi
    umask 077
    {
      cat "$ENV_FILE"
      # this computer's defaults; a line in the env file wins (it comes first, and only absent names are added)
      for kv in MANDAT_PG_PORT=54330 MANDAT_PROXY_ADMIN_PORT=8798 MANDAT_PROXY_INFERENCE_PORT=8797 MANDAT_RESEARCH_PORT=8781 \
        MANDAT_WORKER_PORT=8791 MANDAT_GATE_LLM_PROXY=$PROJECT-llm-proxy MANDAT_STORAGE_ID=$PROJECT MANDAT_WORKER_HOST=$(hostname -s); do
        grep -q "^${kv%%=*}=." "$ENV_FILE" || echo "$kv"
      done
      echo "MANDAT_LLM_PROXY_IMAGE=$proxy"
      echo "MANDAT_INFRA_USER=$infra"
      echo "MANDAT_HOME=$MANDAT_HOME"
    } > "$RUN_ENV.tmp"
    mv "$RUN_ENV.tmp" "$RUN_ENV"
    # the image and the infra user of THIS run win over stale lines of the env file (compose: the shell env first)
    MANDAT_LLM_PROXY_IMAGE=$proxy MANDAT_INFRA_USER=$infra compose up -d --build --remove-orphans --wait --wait-timeout 600 postgres migrate web runner-api llm-proxy research
    compose ps --format '{{.Service}}\t{{.Status}}'
    sh deploy/worker/worker-env.sh "$RUN_ENV" "$WORKER_ENV"
    echo "try-local: the web is on http://127.0.0.1:$(val MANDAT_TRY_PORT "$RUN_ENV"); now start the worker: deploy/online/try-local.sh worker"
    ;;
  worker)
    [ -f "$WORKER_ENV" ] || fail "no $WORKER_ENV yet (deploy/online/try-local.sh up)"
    host=""
    [ "${1:-}" != "--host" ] || host=${2:?--host needs a name}
    case "$host" in *[!A-Za-z0-9.-]*) fail "--host: letters, digits, . and - only" ;; esac
    # a clean environment: only the worker's names, never this shell's keys (AGENTS.md rules 2, 4)
    exec env -i HOME="$HOME" PATH="$PATH" TMPDIR="${TMPDIR:-/tmp}" ${DOCKER_HOST:+DOCKER_HOST=$DOCKER_HOST} TRY_HOST="$host" TRY_ENV="$WORKER_ENV" \
      sh -c 'set -a; . "$TRY_ENV"; set +a; if [ -n "$TRY_HOST" ]; then MANDAT_WORKER_HOST=$TRY_HOST; MANDAT_WEBHOOK_PORT=$((MANDAT_WEBHOOK_PORT + 1)); fi; unset TRY_HOST TRY_ENV; exec node packages/cli/dist/main.js worker'
    ;;
  status)
    [ -f "$RUN_ENV" ] || fail "not up yet"
    compose ps --format '{{.Service}}\t{{.Status}}'
    web=$(val MANDAT_TRY_PORT "$RUN_ENV")
    wport=$(val MANDAT_WEBHOOK_PORT "$WORKER_ENV")
    curl -fsS "http://127.0.0.1:$web/api/readyz" >/dev/null 2>&1 && echo "web     ready (http://127.0.0.1:$web)" || echo "web     not ready"
    curl -fsS "http://127.0.0.1:${wport:-8791}/readyz" >/dev/null 2>&1 && echo "worker  ready" || echo "worker  not running (deploy/online/try-local.sh worker)"
    ;;
  down)
    [ -f "$RUN_ENV" ] || fail "not up yet"
    compose down
    ;;
  *) echo "usage: deploy/online/try-local.sh [--env FILE] [--project NAME] init [--port N] | up | worker [--host NAME] | status | down" >&2; exit 2 ;;
esac
