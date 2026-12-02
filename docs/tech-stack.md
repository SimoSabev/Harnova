# Технологии на Мандат / Harnova

Списък за техническото описание на проекта. Версиите са взети от `package.json` файловете, `pnpm-lock.yaml`,
`apps/desktop/package.json`, Dockerfile-ите в `docker/`, compose файловете в `deploy/` и `supabase/config.toml`
(състояние на 26.11.2026). „—“ значи, че в репото няма закрепена версия. Лицензите и датите на публикуване са в
docs/dependencies.md, а мотивите са в docs/decisions.md.

## Езици и среда

| Технология | Версия | За какво служи |
| --- | --- | --- |
| TypeScript | 6.0.3 | езикът на целия код; в packages/core служи и за AST на тестовите файлове (D2) |
| Node.js | 24.22.0 (`engines`: >=24.22.0 <25, `.nvmrc`) | средата на CLI, worker, прокси, врата и образите |
| ESM модули | — | единственият формат на модулите (`"type": "module"`) |
| SQL (PostgreSQL) | — | схемата, RLS и частните функции в supabase/migrations |
| Bash / sh | — | стъпките в Dockerfile-ите и initdb скрипта |

## Монорепо и инструменти за билд

| Технология | Версия | За какво служи |
| --- | --- | --- |
| pnpm | 12.14.0 | пакетен мениджър и workspace; `minimumReleaseAge: 4320` (≥ 3 дни) |
| pnpm-lock.yaml | lockfileVersion 9.0 | заключени версии за целия workspace |
| Turborepo (`turbo`) | 2.11.9 | реда и кеша на `build` задачите в монорепото |
| tsc (TypeScript компилатор) | 6.0.3 | build на пакетите (`tsc -b`) и проверка на типовете |
| ESLint | 10.13.0 | lint на кода |
| @eslint/js | 10.0.1 | базовите правила на ESLint |
| typescript-eslint | 8.71.2 | TypeScript правилата (вкл. забрана на `any`) |
| Prettier | 3.9.10 | форматиране |
| @types/node | 24.19.2 | типовете на Node 24 |

## Общ договор и данни (packages/contract)

| Технология | Версия | За какво служи |
| --- | --- | --- |
| zod | 4.6.7 | схемите на всички граници; единният източник на типовете |
| canonicalize | 5.1.0 | JCS (RFC 8785) за хешовете на записите в дневника |
| yaml | 2.9.1 | четене на `.mandat.yml` и GitHub workflows (contract, onboard, desktop) |
| picomatch | 4.0.7 | glob за allowed_paths / protected_paths в core |
| @types/picomatch | 4.0.3 | типове |
| tar | 7.5.22 | поточно четене на tar при безопасния износ и в mandat-verify |
| commander | 15.0.0 | разборът на аргументите на `mandat` CLI |

## Бекенд / worker (apps/worker)

| Технология | Версия | За какво служи |
| --- | --- | --- |
| Node.js `http` сървър | 24.22.0 | webhook и runner портът на worker-а (8790), `/healthz` |
| pg (node-postgres) | 8.23.1 | Postgres клиентът на worker, web, memory и research-mcp |
| @types/pg | 8.23.1 | типове |
| @octokit/app | 16.1.4 | GitHub App-овете (Writer / Observer) в packages/gate-github |
| @octokit/webhooks | 14.2.0 | проверката и разборът на GitHub webhooks в worker-а |
| web-push | 3.6.7 | VAPID-подписаните push известия (само генериране на заявката) |
| @types/web-push | 3.6.4 | типове |
| GitLab REST API | v4 | GitLab портът със същия интерфейс като GitHub (D-662) |
| @modelcontextprotocol/server | 2.3.1 | MCP сървърите `mandat`, `research` и паметта |
| @modelcontextprotocol/client | 2.3.1 | stdio клиентът на mcp-bridge и тестовете |
| @anthropic-ai/sdk | 1.1.0 | моделите и web search на ресърча през проксито с mdt_ токен |
| @mozilla/readability | 0.6.0 | основният текст на страница за ресърча |
| linkedom | 0.18.14 | DOM без браузър за Readability |
| unpdf | 1.9.1 | текстът на PDF източници |

## База данни и миграции

| Технология | Версия | За какво служи |
| --- | --- | --- |
| PostgreSQL | 17 (`major_version` в supabase/config.toml) | основната база: задачи, дневник, екипи, RLS |
| postgres (Docker образ) | 17.6-alpine | базата на `pnpm local` и на локалния hosted overlay |
| Supabase CLI (`supabase`) | 2.119.0 | локален Supabase (`db:start`), миграции, `supabase test db` |
| Supabase миграции | 55 файла в supabase/migrations | схема, частни функции, RLS, hosted runners |
| pgTAP | — (за PGlite: @electric-sql/pglite-pgtap 0.0.9) | SQL тестовете в supabase/tests |
| @electric-sql/pglite | 0.5.8 | Postgres в WASM за `pnpm test:db` и офлайн демото на worker-а |
| pgcrypto | — | sha256 в частните функции на базата |
| Row Level Security | — | изолация между екипите (D-703) |

## Уеб (apps/web, apps/site)

| Технология | Версия | За какво служи |
| --- | --- | --- |
| Next.js | 16.3.8 | App Router UI на харнеса; статичният сайт (`output: "export"`) |
| React, React DOM | 19.3.0 | UI компонентите |
| @types/react, @types/react-dom | 19.3.0 | типове |
| Tailwind CSS | 4.3.3 | стиловете на web и site |
| @tailwindcss/postcss | 4.3.3 | PostCSS плъгинът на Tailwind v4 (при build) |
| @supabase/supabase-js | 2.117.2 | Auth и Realtime клиент в онлайн режим |
| @supabase/ssr | 0.12.7 | сесия в бисквитки за SSR |
| better-auth | 1.7.14 | незадължителният вход и сървърът за синхрон: device flow, GitHub/Google, magic link |
| server-only | 0.0.1 | грешка при build, ако сървърен модул влезе в клиента |
| @xterm/xterm | 6.0.0 | панелът с терминала на хоста в десктопа |
| @elevenlabs/client | 1.36.1 | гласовият асистент Jarvis (ElevenLabs Agents, само в браузъра) |
| Шрифтове Geologica, Martian Mono | — | собствени woff2 файлове (OFL-1.1), без заявки към Google |

## Десктоп (apps/desktop, Harnova)

| Технология | Версия | За какво служи |
| --- | --- | --- |
| Electron | 44.9.0 | прозорецът на харнеса около `pnpm local`, tray, safeStorage за KEK |
| electron-builder | 26.17.0 | инсталаторите dmg (macOS), nsis (Windows), AppImage и deb (Linux); `productName: Harnova` |
| electron-updater | 6.8.10 | auto-update, изключен без `MANDAT_UPDATE_FEED` |
| node-pty | 1.1.0 | терминалът на хоста (prebuilds, без install скриптове) |
| TypeScript, @types/node | 6.0.3, 24.19.2 | build на main и preload |
| @playwright/test | 1.63.0 | Electron e2e тестове |
| zod, yaml, canonicalize | 4.6.7, 2.9.1, 5.1.0 | зависимостите на @mandat/contract, изрично в app.asar |

## Пясъчник и Docker

| Технология | Версия | За какво служи |
| --- | --- | --- |
| Docker Engine | ≥ 25.0.5 | изпълнението на всяка фаза в отделен `docker run --rm`; rootless на Linux |
| Docker Desktop | — | Docker на macOS и Windows (WSL2) |
| BuildKit (`# syntax=docker/dockerfile:1`) | — | build на образите; secret mount за допълнителен CA |
| node (базов образ) | 24.22.0-bookworm-slim @ sha256:a5f4366e…daee5 | основа на sandbox, egress-gate, llm-proxy, worker |
| Debian | 12 (bookworm) | операционната система в образите |
| apt пакети в mandat-sandbox: curl, bind9-dnsutils, ca-certificates, ripgrep | — (Debian bookworm при build) | мрежовите проби R14 и търсенето за агентите |
| mcr.microsoft.com/playwright | v1.63.0-noble @ sha256:eff16c30…4a27 | основа на mandat-sandbox-ui (UI проверки) |
| playwright, playwright-core | 1.63.0 (по integrity) | runner-ът на UI проверките в packages/verify |
| pnpm в образа | 12.14.0 | инсталиране на репа с pnpm-lock.yaml |
| yarn (classic) в образа | 1.22.22 | инсталиране на репа с yarn.lock v1 |
| @yarnpkg/cli-dist (yarn berry) в образа | 4.18.1 | инсталиране на репа с yarn.lock v8–10 |
| bun в образа (@oven/bun-linux-*) | 1.4.3 | `bun install` за репа с bun.lock |
| SANDBOX_HARDENING | — | единственият източник на флаговете на контейнера (без --privileged, --cap-add, docker.sock) |
| gVisor (runsc), Docker Sandboxes (sbx) | — | само спайк, не е в продукта (D-706) |

## LLM прокси и мрежа

| Технология | Версия | За какво служи |
| --- | --- | --- |
| mandat-llm-proxy (packages/llm-proxy) | — (собствен код, Node 24.22.0) | държи истинския ключ; сменя mdt_ токена с ключа; бюджет, отнемане, usage |
| mandat-egress-gate (packages/egress-gate) | — (собствен код, Node 24.22.0) | единственият изход на пясъчника: allowlist по метод и път, собствен DNS, CONNECT тунел само за вход с абонамент |
| Docker мрежа `--internal` | — | пясъчникът няма друг изход освен вратата |
| AES-256-GCM (node:crypto) | — | запечатаните API ключове в `$MANDAT_HOME/keys.sealed.json` |
| Anthropic API | — | основният доставчик (api.anthropic.com) |
| OpenAI API | — | незадължителен доставчик (api.openai.com, Responses за Codex) |
| Google Gemini API | — | доставчик за Gemini (generativelanguage.googleapis.com) |
| ElevenLabs API | — | гласът; проксито дава временен signed URL (api.elevenlabs.io) |
| Локални модели (Ollama, LM Studio, vLLM) | — | незадължителни upstream-и през `MANDAT_UPSTREAM_LOCAL_*` |
| SearXNG (searxng/searxng) | 2026.10.19-81371861f @ sha256:5ed0323b…e271 | собствената метатърсачка на ресърча, в отделен контейнер |

## Агенти (CLI-ите в mandat-sandbox)

Всички вървят като отделни, непроменени процеси в локално построен образ; tarball-ите са закрепени по integrity.

| Технология | Версия | За какво служи |
| --- | --- | --- |
| Claude Code (@anthropic-ai/claude-code) | 2.1.302 | основният агент; с API ключ през проксито или с вход claude.ai |
| Codex CLI (@openai/codex) | 0.160.1 | агентът на OpenAI |
| Gemini CLI (@google/gemini-cli) | 0.65.0 | агентът на Google |
| Kimi Code (@moonshot-ai/kimi-code) | 2.4.1 | вход с членство Kimi Code |
| MiniMax Code (@minimax-ai/code) | 0.7.4 | вход с M Plan |
| GitHub Copilot CLI (@github/copilot-linux-*) | 1.0.105 | вход с GitHub Copilot |
| Cursor CLI (agent-cli-package) | 2026.10.22-27dcf5f | вход с план на Cursor |
| Fake агенти (packages/agents/fakes) | — | детерминистичните сценарии за bench и тестовете, без ключ |

## Тестове и проверки

| Технология | Версия | За какво служи |
| --- | --- | --- |
| Vitest | 5.0.5 | unit, Docker, live и DB тестовете |
| @vitest/coverage-v8 | 5.0.5 | покритие в `pnpm check` |
| fast-check | 4.10.2 | property тестове |
| @playwright/test | 1.63.0 | e2e на web, site и desktop |
| @axe-core/playwright | 4.13.0 | проверка за достъпност на страниците |
| pgTAP | — | тестовете на базата (`supabase test db`) |
| Bench и червен отбор (bench/) | — | сценариите B1–B8 и R5, R6, R8, R14 |
| scripts/check-licenses.mjs | — | лицензите на всички зависимости срещу license-allowlist.json |
| scripts/check-no-dotenv.mjs | — | забрана за зареждане на .env |
| GitHub Actions: actions/checkout, pnpm/action-setup, actions/setup-node, actions/upload-artifact | v7.0.1, v6.1.0, v7.1.0, v7.0.2 | CI (`ci.yml`) и build на десктопа (`desktop-build.yml`) |
| Ubuntu (CI runner) | 24.04 | средата на CI |
| jest (само фикстура) | 30.2.0 | Docker тест на pnpm + jest репо |
| vite (само фикстури) | 8.3.4 | фикстурите за yarn и bun |

## Подпис, сигурност и тайни

| Технология | Версия | За какво служи |
| --- | --- | --- |
| Верижен дневник (sha256 + JCS) | — | всяка присъда е ред; `mandat verify-log` хваща подмяна |
| pkijs | 3.4.1 | RFC 3161 заявка и проверка на времевия печат (TSA котва на дневника) |
| asn1js | 3.0.10 | ASN.1 за TSA заявката |
| SSH подпис на комити (ssh-keygen ed25519, `gpg.format=ssh`) | — | подписът на локалните комити на харнеса (D-661) |
| git | ≥ 2.43.0 | огледалото, клоновете и подписа; нужен е `attr.tree` |
| Verified комити на GitHub App | — | комитите през REST от Writer App (D-663) |
| JWT HS256 (node:crypto) | — | краткият токен на runner протокола (D-701) |
| Electron safeStorage | — | ключът за криптиране (KEK) в десктопа |
| gitleaks | v8.30.1 @ sha256:c00b6bd0…bb7f | търсене на тайни в хранилището (`pnpm gitleaks`) |
| packages/redaction | — (собствен код) | махане на ключове, токени и canary стойности от логове и износ |
| Integrity / sha256 закрепване | — | всеки tarball, wheel и архив в образите се проверява преди инсталиране |

## Деплой

| Технология | Версия | За какво служи |
| --- | --- | --- |
| Docker Compose | — | hosted стекът `mandat-core` (deploy/docker-compose.core.yml) и локалният overlay |
| Caddy | 2.10.2 | TLS и reverse proxy пред worker-а; пуска само `/api/webhooks/*` и `/api/runner/*` |
| mandat-worker образ (docker/worker) | node:24.22.0-bookworm-slim + git, docker.io от Debian | worker-ът в hosted режим (`MANDAT_HOSTED=1`) |
| Rootless Docker на VPS | — | Docker сокетът, през който worker-ът пуска пясъчниците |
| Supabase (облачен проект) | Postgres 17 | онлайн базата, Auth (email, TOTP MFA), Realtime; по желание |
| Vercel | — | по желание хостинг на apps/web (docs/setup/vercel.md); не е деплойнато |
| GitHub Pages / Vercel за apps/site | — | статичният сайт (docs/setup/site.md) |
| GitHub Action (action.yml) | — | Мандат като проверка в чуждо CI |

## Езиците на проверяваните проекти

| Технология | Версия | За какво служи |
| --- | --- | --- |
| JavaScript / TypeScript проекти | — | основният случай: npm, pnpm, yarn, bun; тестове с vitest или jest |
| Python (python3, python3-venv от Debian) | 3.11.2 | Python проекти в mandat-sandbox-python |
| pytest | 9.2.0 | тестовете на Python проекти |
| pluggy, iniconfig, packaging, pygments | 1.7.0, 2.3.1, 26.3, 2.21.0 | зависимостите на pytest; всеки wheel по sha256 (`--require-hashes`) |
| Go (официален архив от go.dev/dl) | 1.27.4 | Go проекти в mandat-sandbox-go; без module proxy и телеметрия |
| Rust (rustc, cargo, rust-std от static.rust-lang.org) | 1.100.0 | Rust проекти в mandat-sandbox-rust; cargo офлайн |
| gcc, libc6-dev, xz-utils (Debian) | — (Debian 12) | линкерът на rustc и разархивирането на toolchain-а |
| Общ TestReport | — (схема в packages/contract) | един формат на резултата от тестовете за всички езици |
