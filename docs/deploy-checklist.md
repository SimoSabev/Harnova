# Харнова онлайн: моята част стъпка по стъпка (8.12.2026)

Стойностите на тайните са в `~/harnova-online-secrets.txt` (права 600). Копирай оттам, не генерирай нови.
Подробно: `docs/hosting-vercel.md` и `docs/hosting-operations.md`.

## 0. Провери днешната поправка (2 мин)

Harnova → проект `test` → задачата „Опознай проекта…“ → **Пусни отново**. Трябва да тръгне агентът, а не
`INFRA:LOCKFILE_BASE`.

## 1. Качи кода в GitHub

Отказът при push е оправен: сливането на PR #2 от GitHub е слято и локално.

```bash
cd ~/Desktop/AI-Harness-NOIT && git push origin main
```

## 2. Supabase (проект `harnova`, ref `jlwvizskvibrhbpgjqwc`)

1. **SQL Editor** → пусни двата реда `alter role … login password …` от файла с тайните.
2. **Connect** → **Transaction pooler** → копирай хоста (`aws-…-eu-central-1.pooler.supabase.com`, порт 6543).
   Сложи го в `MANDAT_DB_URL` във файла с тайните:
   `postgresql://mandat_web.jlwvizskvibrhbpgjqwc:<MANDAT_WEB_DB_PASSWORD>@<transaction хост>:6543/postgres?sslmode=require`
3. От същото място вземи и **Session pooler** (порт 5432). Той е за VPS-а в т. 4.

Миграциите не се пускат на ръка: прави ги `deploy.sh` от VPS-а.

## 3. Vercel (проект `harnova-online`, не `harnova`)

1. **Settings → Git → Production Branch:** смени от `web-online` на `main`.
2. **Settings → Environment Variables** (Production, отбелязани като Sensitive):

| Име | Стойност | Състояние |
|---|---|---|
| `MANDAT_ONLINE` | `1` | вече е зададено |
| `ENABLE_EXPERIMENTAL_COREPACK` | `1` | вече е зададено |
| `BETTER_AUTH_URL` | `https://harnova-online-simosabevs-projects.vercel.app` (после домейнът) | вече е зададено |
| `MANDAT_WEB_ORIGIN` | същият адрес | вече е зададено |
| `BETTER_AUTH_SECRET` | от файла | **добави** |
| `MANDAT_KEK` | от файла (същият като на VPS-а) | **добави** |
| `MANDAT_DB_URL` | от т. 2.2 | **добави** |
| `MANDAT_AUTH_GITHUB_ID`, `MANDAT_AUTH_GITHUB_SECRET` | Callback `https://<адрес>/api/online-auth/callback/github` | по избор |
| `MANDAT_AUTH_GOOGLE_ID`, `MANDAT_AUTH_GOOGLE_SECRET` | Callback `https://<адрес>/api/online-auth/callback/google` | по избор |
| `MANDAT_AUTH_GITLAB_ID`, `MANDAT_AUTH_GITLAB_SECRET` | Callback `https://<адрес>/api/online-auth/callback/gitlab` | по избор |
| `MANDAT_RUNNER_JWT_SECRET` | нов: `openssl rand -base64 48`, запиши го и във файла с тайните; за абонамент и локални модели през свързан компютър (D-1052) | **добави** |

3. **Deployments → Redeploy** на последния деплой от `main`.
4. По желание: **Settings → Deployment Protection** → изключи Vercel Authentication, за да е сайтът публичен.
5. Провери: `https://harnova-online-simosabevs-projects.vercel.app/login` трябва да показва вход, а не
   „Sign-in is not set up“.

## 4. VPS за worker-а (OVH VPS-2, Ubuntu 24.04)

1. Наеми сървъра и добави своя SSH ключ.
2. Като **root**:

```bash
adduser --disabled-password mandat && loginctl enable-linger mandat
```

Инсталирай Docker CE по https://docs.docker.com/engine/install/ubuntu/, после:

```bash
apt-get install -y docker-ce-rootless-extras uidmap git
```

```bash
ufw default deny incoming && ufw allow 22 && ufw enable
```

3. Като **mandat**:

```bash
dockerd-rootless-setuptool.sh install && systemctl --user enable --now docker
```

Добави в `~/.bashrc`: `export DOCKER_HOST=unix:///run/user/$(id -u)/docker.sock`. После инсталирай Node 24.22.0 и
pnpm 12.14.0 (nvm + corepack) и пусни:

```bash
git clone https://github.com/SimoSabev/Harnova.git harnova && cd harnova && pnpm install --frozen-lockfile && pnpm build
```

Ако хранилището е частно, клонирането ще иска GitHub токен.

4. Направи `~/harnova-worker.env` и му дай права 600 (`chmod 600 ~/harnova-worker.env`):

| Име | Стойност |
|---|---|
| `MANDAT_DB_HOST` | хостът на session pooler-а (т. 2.3) |
| `MANDAT_DB_ADMIN_USER` | `postgres.jlwvizskvibrhbpgjqwc` |
| `MANDAT_DB_ADMIN_PASSWORD` | паролата на базата от Supabase |
| `MANDAT_WEB_DB_PASSWORD`, `MANDAT_WORKER_DB_PASSWORD` | от файла |
| `MANDAT_WORKER_DB_URL` | `postgresql://mandat_worker.jlwvizskvibrhbpgjqwc:<MANDAT_WORKER_DB_PASSWORD>@<session хост>:5432/postgres?sslmode=require` |
| `MANDAT_KEK` | от файла, същият като във Vercel |
| `MANDAT_SEARXNG_SECRET` | от файла |

5. Една команда, която прави образите, миграциите, проксито и worker-а като услуга:

```bash
deploy/worker/deploy.sh
```

6. Провери:

```bash
journalctl --user -u harnova-worker -f
```

## 5. Пробвай онлайн

На сайта:

1. Направи профил.
2. **Settings → API keys** → добави своя Anthropic ключ.
3. **Добави проект** от публичен git адрес.
4. Пусни задача.

На `/status` трябва да пише „1 worker онлайн“.

## 6. Домейн и монитор

1. Провери дали `harnova.dev` е свободен и го купи. Във Vercel го добави от **Settings → Domains**, после смени
   `BETTER_AUTH_URL` и `MANDAT_WEB_ORIGIN` на новия адрес и направи Redeploy.
2. В UptimeRobot направи два монитора: `https://<адрес>/api/readyz` и `https://<адрес>/api/readyz?need=worker`.
3. Преди състезанието мини Supabase на Pro. Безплатният план спира проекта, когато няма активност.

Нощен бекъп (по желание): ред в `crontab -e` на `mandat`, описан в `docs/hosting-operations.md`, раздел „Бекъп“.
