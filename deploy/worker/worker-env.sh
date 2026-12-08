#!/bin/sh
# D-1042: the environment of the worker that runs on the host (D-1040), made from the operator's env file. Only the names
# the worker needs go in: its own database login (mandat_worker), the KEK, where things are on this host. Never the
# database owner's password, the web's secrets or a provider's key (those stay with migrate, the web and llm-proxy).
# The values are copied, never printed. The output file is created mode 600.
# Usage: deploy/worker/worker-env.sh ENV_FILE OUT_FILE   (MANDAT_HOME and DOCKER_HOST from the caller's environment)
set -eu
in=${1:?usage: worker-env.sh ENV_FILE OUT_FILE}
out=${2:?usage: worker-env.sh ENV_FILE OUT_FILE}
[ -f "$in" ] || { echo "worker-env: no env file $in" >&2; exit 1; }
: "${MANDAT_HOME:?worker-env: set MANDAT_HOME (the worker folder on this host)}"
case "$MANDAT_HOME" in /*) ;; *) echo "worker-env: MANDAT_HOME must be an absolute path" >&2; exit 1 ;; esac
# the last NAME=value line of the env file (as docker compose reads it); empty when absent
val() { sed -n "s/^$1=//p" "$in" | tail -n 1; }
has() { [ -n "$(val "$1")" ]; }

url=$(val MANDAT_WORKER_DB_URL)
if [ -z "$url" ]; then
  # one server (deploy/docker-compose.online.yml): Postgres on this host's loopback
  pw=$(val MANDAT_WORKER_DB_PASSWORD)
  [ -n "$pw" ] || { echo "worker-env: neither MANDAT_WORKER_DB_URL nor MANDAT_WORKER_DB_PASSWORD in $in" >&2; exit 1; }
  port=$(val MANDAT_PG_PORT)
  url="postgresql://mandat_worker:${pw}@127.0.0.1:${port:-5432}/mandat"
fi
has MANDAT_KEK || { echo "worker-env: no MANDAT_KEK in $in" >&2; exit 1; }
research=$(val MANDAT_RESEARCH_PORT)

umask 077
tmp="$out.tmp.$$"
{
  echo "NODE_ENV=production"
  echo "MANDAT_MODE=worker"
  # /healthz and /readyz on loopback for deploy.sh and systemd; the internet-facing port is runner-api's (D-1041)
  echo "MANDAT_HOSTED=1"
  echo "MANDAT_WEBHOOK_HOST=127.0.0.1"
  echo "MANDAT_WEBHOOK_PORT=$(val MANDAT_WORKER_PORT | grep . || echo 8790)"
  echo "MANDAT_ORG_KEYS=1"
  echo "MANDAT_HOME=$MANDAT_HOME"
  [ -z "${DOCKER_HOST:-}" ] || echo "DOCKER_HOST=$DOCKER_HOST"
  echo "MANDAT_SEARXNG_URL=http://127.0.0.1:${research:-8780}"
  echo "MANDAT_DB_URL=$url"
  echo "MANDAT_KEK=$(val MANDAT_KEK)"
  echo "MANDAT_DRAIN_SECONDS=$(val MANDAT_DRAIN_SECONDS | grep . || echo 300)"
  # optional, copied when the env file sets them
  for n in MANDAT_WORKER_HOST MANDAT_STORAGE_ID MANDAT_WORKER_SLOTS MANDAT_PROXY_ADMIN_PORT MANDAT_PROXY_INFERENCE_PORT \
    MANDAT_GATE_LLM_PROXY MANDAT_EXTRA_CA_CERTS MANDAT_HOSTED_SUBSCRIPTIONS GITHUB_WRITER_APP_ID GITHUB_WRITER_PRIVATE_KEY GITHUB_WRITER_INSTALLATION_ID; do
    if has "$n"; then echo "$n=$(val "$n")"; fi
  done
  # the server's name when the env file has none (deploy.sh exports them from the hostname)
  if ! has MANDAT_WORKER_HOST && [ -n "${MANDAT_WORKER_HOST:-}" ]; then echo "MANDAT_WORKER_HOST=$MANDAT_WORKER_HOST"; fi
  if ! has MANDAT_STORAGE_ID && [ -n "${MANDAT_STORAGE_ID:-}" ]; then echo "MANDAT_STORAGE_ID=$MANDAT_STORAGE_ID"; fi
} > "$tmp"
chmod 600 "$tmp"
mv "$tmp" "$out"
echo "worker-env: wrote $out"
