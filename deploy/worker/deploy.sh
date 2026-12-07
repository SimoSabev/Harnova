#!/bin/sh
# D-950, D-1040: one command puts a worker on a server (or updates one): run as the user `mandat` (rootless Docker) from
# the repository folder, after docs/hosting-vercel.md step 3 (or docs/hosting.md) made the env file. It checks before it
# changes anything:
#   - never root; the Docker daemon is rootless (SANDBOX_HARDENING, D-700)
#   - the env file exists, only its owner can read it, and every name the compose file needs is in it (values never read
#     by this script beyond the presence of the name, never printed)
# then builds (pnpm install, build, the sandbox images — never published), names this server (MANDAT_WORKER_HOST and
# MANDAT_STORAGE_ID from the hostname unless the env file sets them), starts the compose file (proxy, research, migrate;
# with --stack online also Postgres, the web, runner-api and Caddy) and runs the worker ON THE HOST as the user's systemd
# service harnova-worker (D-1040): its sandboxes, their bind mounts and the Docker socket are the host's own.
# Running it again updates: the worker drains (D-945) and comes back with the new code.
# Usage: deploy/worker/deploy.sh [--env FILE] [--stack vercel|online] [--no-build] [--check]
set -eu
ENV_FILE="${HOME}/harnova-worker.env"
STACK=vercel
BUILD=1
CHECK_ONLY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --env) ENV_FILE=${2:?--env needs a file}; shift 2 ;;
    --stack) STACK=${2:?--stack needs vercel or online}; shift 2 ;;
    --no-build) BUILD=0; shift ;;
    --check) CHECK_ONLY=1; shift ;;
    *) echo "usage: deploy/worker/deploy.sh [--env FILE] [--stack vercel|online] [--no-build] [--check]" >&2; exit 2 ;;
  esac
done
fail() { echo "deploy: $*" >&2; exit 1; }

case "$STACK" in
  vercel) COMPOSE=deploy/docker-compose.worker.yml; PROJECT=harnova-worker
    NAMES="MANDAT_DB_HOST MANDAT_DB_ADMIN_USER MANDAT_DB_ADMIN_PASSWORD MANDAT_WEB_DB_PASSWORD MANDAT_WORKER_DB_PASSWORD MANDAT_WORKER_DB_URL MANDAT_KEK MANDAT_SEARXNG_SECRET" ;;
  online) COMPOSE=deploy/docker-compose.online.yml; PROJECT=harnova-online
    NAMES="MANDAT_PG_PASSWORD MANDAT_WEB_DB_PASSWORD MANDAT_WORKER_DB_PASSWORD MANDAT_KEK BETTER_AUTH_SECRET MANDAT_DOMAIN MANDAT_RUNNER_JWT_SECRET MANDAT_SEARXNG_SECRET" ;;
  *) fail "--stack must be vercel or online" ;;
esac

[ "$(id -u)" != "0" ] || fail "run as the user mandat (rootless Docker), not as root"
[ -f "$COMPOSE" ] || fail "run from the repository folder"
[ -f "$ENV_FILE" ] || fail "no env file $ENV_FILE (docs/hosting-vercel.md, step 3)"
mode=$(stat -c %a "$ENV_FILE" 2>/dev/null || stat -f %Lp "$ENV_FILE")
case "$mode" in 600 | 400) ;; *) fail "$ENV_FILE is mode $mode; make it 600 (chmod 600 $ENV_FILE)" ;; esac
missing=""
for n in $NAMES; do
  grep -q "^$n=." "$ENV_FILE" || missing="$missing $n"
done
[ -z "$missing" ] || fail "missing in $ENV_FILE:$missing"

export DOCKER_HOST="${DOCKER_HOST:-unix:///run/user/$(id -u)/docker.sock}"
docker info --format '{{json .SecurityOptions}}' 2>/dev/null | grep -q rootless || fail "the Docker daemon at $DOCKER_HOST is not rootless (docs/hosting.md, step 1)"

# this server's name: the worker's row in System status and the disk its clones live on (D-939, D-941)
grep -q "^MANDAT_WORKER_HOST=." "$ENV_FILE" || export MANDAT_WORKER_HOST="$(hostname)"
grep -q "^MANDAT_STORAGE_ID=." "$ENV_FILE" || export MANDAT_STORAGE_ID="$(hostname)"
echo "deploy: checks passed (stack $STACK, worker ${MANDAT_WORKER_HOST:-from $ENV_FILE}, storage ${MANDAT_STORAGE_ID:-from $ENV_FILE})"
[ "$CHECK_ONLY" = "0" ] || exit 0

command -v systemctl >/dev/null || fail "no systemctl: the worker runs as a systemd user service (docs/hosting.md)"
if [ "$BUILD" = "1" ]; then
  pnpm install --frozen-lockfile
  pnpm build
fi
images=$(pnpm --silent mandat images build) || fail "pnpm mandat images build failed"
proxy=$(printf '%s\n' "$images" | sed -n 's/^\(mandat-llm-proxy:[^ ]*\) .*/\1/p' | head -n 1)
[ -n "$proxy" ] || fail "no mandat-llm-proxy image in the output of images build"
export MANDAT_LLM_PROXY_IMAGE="$proxy"

# D-1040: the worker's folder on this host and the proxy's token secret in it (32 random bytes, mode 600, never printed);
# under rootless Docker the proxy's uid 0 is this user, so it reads the file it owns
export MANDAT_HOME="${MANDAT_HOME:-$HOME/.mandat}"
mkdir -p "$MANDAT_HOME/proxy"
chmod 700 "$MANDAT_HOME"
[ -s "$MANDAT_HOME/proxy/secret" ] || node -e "require('fs').writeFileSync(process.argv[1], require('crypto').randomBytes(32), { mode: 0o600 })" "$MANDAT_HOME/proxy/secret"
chmod 600 "$MANDAT_HOME/proxy/secret"
export MANDAT_INFRA_USER=0:0

# --remove-orphans: a worker container from before D-1040 drains (its stop grace) and goes
docker compose -p "$PROJECT" --env-file "$ENV_FILE" -f "$COMPOSE" up -d --build --remove-orphans --wait --wait-timeout 600
docker compose -p "$PROJECT" --env-file "$ENV_FILE" -f "$COMPOSE" ps --format '{{.Service}}\t{{.Status}}'

conf="$HOME/.config"
mkdir -p "$conf/harnova" "$conf/systemd/user"
sh deploy/worker/worker-env.sh "$ENV_FILE" "$conf/harnova/worker.env"
repo=$(pwd -P)
node=$(command -v node)
sed -e "s#@REPO@#$repo#g" -e "s#@NODE@#$node#g" -e "s#@PATH@#$(dirname "$node"):/usr/local/bin:/usr/bin:/bin#g" \
  deploy/worker/harnova-worker.service > "$conf/systemd/user/harnova-worker.service"
systemctl --user daemon-reload
systemctl --user enable harnova-worker.service >/dev/null
# a running worker drains (SIGTERM, D-945) and starts again with the new code
systemctl --user restart harnova-worker.service
port=$(sed -n 's/^MANDAT_WEBHOOK_PORT=//p' "$conf/harnova/worker.env")
i=0
until curl -fsS "http://127.0.0.1:${port:-8790}/healthz" >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -lt 60 ] || fail "the worker did not answer /healthz in 60 s (journalctl --user -u harnova-worker)"
  sleep 1
done
loginctl show-user "$(id -un)" -p Linger 2>/dev/null | grep -q yes || echo "deploy: run once as root: loginctl enable-linger $(id -un) (else the worker stops when you log out)"
echo "deploy: the worker is up (systemctl --user status harnova-worker); it shows in the web under System status within 10 s"
