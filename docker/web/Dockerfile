# D-912: the online web (Next.js, MANDAT_ONLINE=1). Built from the repository root; not published (AGENTS.md rule 3).
# git is in the image for one job only: "Add project" clones a public https repository into the mirror folder it
# shares with the worker (D-911). No API key ever reaches this image; keys are sealed with MANDAT_KEK at runtime.
FROM node:24.22.0-bookworm-slim AS build
RUN corepack enable
WORKDIR /src
COPY . .
RUN --mount=type=cache,id=mandat-pnpm-store,target=/pnpm-store --mount=type=secret,id=extra_ca,required=false set -eu; \
    if [ -s /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    pnpm install --frozen-lockfile --store-dir /pnpm-store --filter "@mandat/web..." \
 && NEXT_TELEMETRY_DISABLED=1 pnpm --filter "@mandat/web..." build

FROM node:24.22.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/* \
 && useradd -u 1001 -m mandat && mkdir -p /home/mandat/.mandat && chown mandat:mandat /home/mandat/.mandat
COPY --from=build --chown=mandat:mandat /src /opt/mandat
USER mandat
WORKDIR /opt/mandat/apps/web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 MANDAT_ONLINE=1 MANDAT_HOME=/home/mandat/.mandat
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --retries=12 CMD node -e "fetch('http://127.0.0.1:3000/login').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["node", "/opt/mandat/apps/web/node_modules/next/dist/bin/next", "start", "-p", "3000", "-H", "0.0.0.0"]
