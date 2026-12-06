#!/bin/sh
# D-950: one command puts a worker on a new VPS (or updates one): run as the user `mandat` (rootless Docker) from the
# repository folder, after docs/hosting-vercel.md step 3 made the env file. It checks before it changes anything:
#   - never root; the Docker daemon is rootless (SANDBOX_HARDENING, D-700)
#   - the env file exists, only its owner can read it, and every name the compose file needs is in it (values never read
#     by this script beyond the presence of the name, never printed)
# then builds (pnpm install, build, the sandbox images — never published), names this server (MANDAT_WORKER_HOST and
# MANDAT_STORAGE_ID from the hostname unless the env file sets them) and starts the compose file, waiting until every
# service is healthy. Running it again updates: the worker drains (D-945) and comes back with the new code.
# Usage: deploy/worker/deploy.sh [--env FILE] [--no-build] [--check]
set -eu
ENV_FILE="${HOME}/harnova-worker.env"
BUILD=1
CHECK_ONLY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --env) ENV_FILE=${2:?--env needs a file}; shift 2 ;;
    --no-build) BUILD=0; shift ;;
    --check) CHECK_ONLY=1; shift ;;
    *) echo "usage: deploy/worker/deploy.sh [--env FILE] [--no-build] [--check]" >&2; exit 2 ;;
  esac
done
fail() { echo "deploy: $*" >&2; exit 1; }

[ "$(id -u)" != "0" ] || fail "run as the user mandat (rootless Docker), not as root"
[ -f deploy/docker-compose.worker.yml ] || fail "run from the repository folder"
[ -f "$ENV_FILE" ] || fail "no env file $ENV_FILE (docs/hosting-vercel.md, step 3)"
mode=$(stat -c %a "$ENV_FILE" 2>/dev/null || stat -f %Lp "$ENV_FILE")
case "$mode" in 600 | 400) ;; *) fail "$ENV_FILE is mode $mode; make it 600 (chmod 600 $ENV_FILE)" ;; esac
missing=""
for n in MANDAT_DB_HOST MANDAT_DB_ADMIN_USER MANDAT_DB_ADMIN_PASSWORD MANDAT_WEB_DB_PASSWORD MANDAT_WORKER_DB_PASSWORD \
  MANDAT_WORKER_DB_URL MANDAT_KEK MANDAT_RUNNER_JWT_SECRET MANDAT_SEARXNG_SECRET MANDAT_ROOTLESS_DOCKER_SOCK; do
  grep -q "^$n=." "$ENV_FILE" || missing="$missing $n"
done
[ -z "$missing" ] || fail "missing in $ENV_FILE:$missing"

export DOCKER_HOST="${DOCKER_HOST:-unix:///run/user/$(id -u)/docker.sock}"
docker info --format '{{json .SecurityOptions}}' 2>/dev/null | grep -q rootless || fail "the Docker daemon at $DOCKER_HOST is not rootless (docs/hosting.md, step 1)"

# this server's name: the worker's row in System status and the disk its clones live on (D-939, D-941)
grep -q "^MANDAT_WORKER_HOST=." "$ENV_FILE" || export MANDAT_WORKER_HOST="$(hostname)"
grep -q "^MANDAT_STORAGE_ID=." "$ENV_FILE" || export MANDAT_STORAGE_ID="$(hostname)"
echo "deploy: checks passed (worker ${MANDAT_WORKER_HOST:-from $ENV_FILE}, storage ${MANDAT_STORAGE_ID:-from $ENV_FILE})"
[ "$CHECK_ONLY" = "0" ] || exit 0

if [ "$BUILD" = "1" ]; then
  pnpm install --frozen-lockfile
  pnpm build
fi
images=$(pnpm --silent mandat images build) || fail "pnpm mandat images build failed"
proxy=$(printf '%s\n' "$images" | sed -n 's/^\(mandat-llm-proxy:[^ ]*\) .*/\1/p' | head -n 1)
[ -n "$proxy" ] || fail "no mandat-llm-proxy image in the output of images build"
export MANDAT_LLM_PROXY_IMAGE="$proxy"

docker compose -p harnova-worker --env-file "$ENV_FILE" -f deploy/docker-compose.worker.yml up -d --build --wait --wait-timeout 600
docker compose -p harnova-worker --env-file "$ENV_FILE" -f deploy/docker-compose.worker.yml ps --format '{{.Service}}\t{{.Status}}'
echo "deploy: the worker is up; it shows in the web under System status within 10 s"
