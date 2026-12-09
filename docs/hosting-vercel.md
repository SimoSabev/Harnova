# Harnova онлайн: уеб на Vercel, база в Supabase, worker на VPS (D-935)

Вариант на `docs/hosting.md`: същото приложение, разделено на три места. Деплойва **Симо** (AGENTS.md, правило 3);
кодерът не регистрира, не плаща и не качва.

| Къде | Какво | Защо там |
|---|---|---|
| **Vercel** | уебът (Next.js в режим `online`): вход, профили, ключове, задачи, екраните | Vercel пуска само функции без свой диск и без Docker; уебът вече не пази нищо на диск (D-932) |
| **Supabase** | Postgres: миграциите, RLS по org, Better Auth, лимитът на входа (D-933) | хостната база, до която стигат и Vercel, и VPS-ът |
| **VPS с Docker** | worker-ът на хоста като systemd услуга (D-1040); `llm-proxy`, `research`, `migrate` в `deploy/docker-compose.worker.yml` | агентите вървят в Docker пясъчници; проксито е единственото с истински ключ |

Нищо на VPS-а не слуша навън: worker-ът само се свързва (към базата, GitHub и доставчиците през проксито). Уебът и
worker-ът се срещат само в базата: задачите, заявките за проекти (`private.project_adds`, D-932) и запечатаните ключове.

## 1. Supabase

1. Нов проект (регион близо до VPS-а и до Vercel, напр. `eu-central-1`). Запиши паролата на базата в мениджър на пароли.
2. **Connect** в таблото → два адреса на pooler-а (Supavisor) [проверено в документацията 5.12.2026:
   https://supabase.com/docs/guides/database/connecting-to-postgres]:
   - **session** — `aws-<регион>.pooler.supabase.com:5432`, потребител `postgres.<project ref>`: за `migrate` и worker-а;
   - **transaction** — същият хост, порт **6543**: за Vercel (много краткотрайни връзки).

## 2. Тайните (генерират се веднъж; пазят се в мениджър на пароли)

```bash
openssl rand -base64 48   # BETTER_AUTH_SECRET
openssl rand -hex 32      # MANDAT_KEK (едни и същи 64 hex знака на Vercel и на VPS-а)
openssl rand -hex 24      # MANDAT_WEB_DB_PASSWORD
openssl rand -hex 24      # MANDAT_WORKER_DB_PASSWORD
openssl rand -base64 48   # MANDAT_RUNNER_JWT_SECRET
openssl rand -hex 32      # MANDAT_SEARXNG_SECRET
```

## 3. VPS: сървърът, миграциите, worker-ът

Сървърът е като в `docs/hosting.md`, т. 1 и 4 (потребител `mandat`, rootless Docker, ufw само 22; 80/443 не трябват,
защото тук няма Caddy), после кодът и образите (`pnpm mandat images build` → `MANDAT_LLM_PROXY_IMAGE`).

Файл `~/harnova-worker.env` (права 600, извън хранилището):

| Име | Стойност |
|---|---|
| `MANDAT_DB_HOST` | хостът на session pooler-а |
| `MANDAT_DB_ADMIN_USER` | `postgres.<project ref>` |
| `MANDAT_DB_ADMIN_PASSWORD` | паролата на базата от Supabase |
| `MANDAT_WEB_DB_PASSWORD`, `MANDAT_WORKER_DB_PASSWORD` | от т. 2 |
| `MANDAT_WORKER_DB_URL` | `postgresql://mandat_worker.<project ref>:<MANDAT_WORKER_DB_PASSWORD>@<session хост>:5432/postgres?sslmode=require` |
| `MANDAT_KEK`, `MANDAT_SEARXNG_SECRET` | от т. 2 |
| `MANDAT_HOSTED_SUBSCRIPTIONS` | по избор: `claude` — вход в Claude Pro/Max направо от сайта; същото и във Vercel (D-1070) |

(`MANDAT_LLM_PROXY_IMAGE` и `MANDAT_ROOTLESS_DOCKER_SOCK` вече не трябват: deploy.sh взима тага от `images build`, а
worker-ът ползва Docker-а на потребителя направо.)

Една команда (проверки, build, образите, име на сървъра, `up --wait` на проксито, research и migrate, после worker-ът
като `systemctl --user` услуга `harnova-worker`; D-950, D-1040). Веднъж като root: `loginctl enable-linger mandat`.

```bash
deploy/worker/deploy.sh
```

Още worker-и, бекъп, монитор: `docs/hosting-operations.md`.

`migrate` пуска миграциите в Supabase без shim-а (`MANDAT_DB_SUPABASE=1`; там ролите и `auth.users` вече ги има) и
дава вход на `mandat_web` и `mandat_worker`. Очаквано в `docker compose logs migrate`: `mandat_web can sign in`,
`mandat_worker can sign in`, `migrations up to date`.

## 4. Vercel

1. Нов проект от хранилището; **Root Directory** `apps/web`. `apps/web/vercel.json` казва как: инсталация от корена
   на монорепото и build на `@mandat/web` с пакетите, от които зависи (както `docker/web/Dockerfile`)
   [https://vercel.com/docs/monorepos, 5.12.2026].
2. Node: от `engines` в `package.json` (`>=24.22.0 <25` → 24.x)
   [https://vercel.com/docs/functions/runtimes/node-js/node-js-versions, 5.12.2026].
3. pnpm 12.14.0: `packageManager` в `package.json` с `ENABLE_EXPERIMENTAL_COREPACK=1` като променлива на проекта
   [https://vercel.com/docs/builds/configure-a-build, 5.12.2026]. Проверено при първия деплой (5.12.2026): инсталацията
   върви с pnpm 12.14.0, build-ът на `@mandat/web...` минава за ~2 min.
4. Променливи (Production):

| Име | Стойност |
|---|---|
| `MANDAT_ONLINE` | `1` |
| `BETTER_AUTH_URL`, `MANDAT_WEB_ORIGIN` | `https://<домейн или проект>.vercel.app` |
| `BETTER_AUTH_SECRET`, `MANDAT_KEK` | от т. 2 (KEK е същият като на VPS-а) |
| `MANDAT_DB_URL` | `postgresql://mandat_web.<project ref>:<MANDAT_WEB_DB_PASSWORD>@<transaction хост>:6543/postgres?sslmode=require` |
| `ENABLE_EXPERIMENTAL_COREPACK` | `1` |
| `MANDAT_AUTH_GITHUB_ID`, `MANDAT_AUTH_GITHUB_SECRET` | по избор; Callback `https://<домейн>/api/online-auth/callback/github` |
| `MANDAT_AUTH_GOOGLE_ID`, `MANDAT_AUTH_GOOGLE_SECRET` | по избор; Callback `https://<домейн>/api/online-auth/callback/google` (D-1049) |
| `MANDAT_AUTH_GITLAB_ID`, `MANDAT_AUTH_GITLAB_SECRET` | по избор; Callback `https://<домейн>/api/online-auth/callback/gitlab` (D-1049) |
| `MANDAT_RUNNER_JWT_SECRET` | от т. 2; включва свързаните компютри (`pnpm mandat runner connect --url https://<домейн>`, D-1052) |
| `MANDAT_HOSTED_SUBSCRIPTIONS` | по избор: `claude`, само след Commercial Terms на Anthropic; същото и на VPS-а, иначе входът чака и пада с „няма сървър“ (D-1070, D-1076) |

`MANDAT_TRUSTED_PROXIES` не трябва: на Vercel адресът за лимита на входа е `x-vercel-forwarded-for`, който Vercel пише
сам (D-934) [https://vercel.com/docs/headers/request-headers, 5.12.2026].

## 5. Проверка

- `https://<адрес>/login` → 200; профил → API ключ → „Добави проект“ с публичен адрес: worker-ът го клонира, проектът
  се появява (до 50 s отговор на място; иначе „още се копира“ и се появява после).
- Задача, проучване и разговор с ключа на профила (в конзолата на Anthropic разходът е по неговия ключ).
- 11 грешни входа от един адрес → отказ (429), и от второ копие на уеба (лимитът е в базата).

## Непроверено [НП] — да се види при първия деплой

1. ~~pnpm 12.14.0 в build-а на Vercel през Corepack~~ — проверено 5.12.2026, работи.
2. ~~Supabase: `grant service_role to mandat_worker` и `alter role … set role` (915, 920)~~ — проверено 5.12.2026, работи;
   `alter role … nosuperuser` там не може и вече не се вика (D-936).
3. ~~Pooler-ът с роли `mandat_web.<ref>`~~ — проверено 8.12.2026: `mandat_web` влиза през Supavisor (transaction, 6543).
   Сертификатът на pooler-а е от собствения корен на Supabase; `pg` го проверява срещу корените в
   `apps/worker/src/online/db-tls.ts` (D-1048) — `sslmode=require` в адреса може да остане. `mandat_worker.<ref>` — с VPS-а.
4. Transaction режимът и `SET LOCAL ROLE` в транзакциите на уеба (документацията забранява сесийни `SET`; `SET LOCAL`
   е в рамките на транзакцията).
5. 60 s `maxDuration` на `/api/repos` на плана на проекта
   [https://vercel.com/docs/functions/configuring-functions/duration, 5.12.2026].

## Първото внедряване (5.12.2026)

| Какво | Стойност |
|---|---|
| Supabase | проект `harnova`, ref `jlwvizskvibrhbpgjqwc`, `eu-central-1`, безплатен план; 68/68 миграции |
| Vercel | проект `harnova-online` (не `harnova` — това е отделният сайт на Симо), клон `web-online`, регион `fra1` |
| Адрес | `https://harnova-online-simosabevs-projects.vercel.app` |
| Вече зададено | `MANDAT_ONLINE`, `ENABLE_EXPERIMENTAL_COREPACK`, `BETTER_AUTH_URL`, `MANDAT_WEB_ORIGIN`; Node 24.x |

Build-ът минава; `/login` отговаря 200. 8.12.2026: тайните са вътре, уебът е в режим `online`; първият опит за
регистрация пропадна на TLS (D-1048), след поправката (`30dba96e`, пусната в production от клона `web-online`, PR #3 към
`main`) `mandat_web` влиза в базата и в логовете няма грешка.

Остава за Симо (тайните не минават през кодера; стойностите са в `~/harnova-online-secrets.txt`, права 600):

1. Supabase → SQL Editor: двата реда `alter role … login password …` от файла.
2. Supabase → **Connect** → Transaction pooler: хостът (`aws-…-eu-central-1.pooler.supabase.com`) — сложи го в
   `MANDAT_DB_URL` от файла.
3. Vercel → `harnova-online` → Settings → Environment Variables (Production, Sensitive): `BETTER_AUTH_SECRET`,
   `MANDAT_KEK`, `MANDAT_DB_URL`. После Redeploy и (по желание) Deployment Protection → изключи Vercel Authentication.
4. VPS за worker-а (т. 3) — без него задачите и „Добави проект“ остават на опашка.
