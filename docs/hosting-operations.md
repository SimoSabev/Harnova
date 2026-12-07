# Harnova онлайн в работа: worker-и, спиране, бекъп, монитор (D-939…D-951)

Допълва `docs/hosting.md` (един VPS) и `docs/hosting-vercel.md` (уеб на Vercel, база в Supabase, worker на VPS).
Деплойва **Симо**; кодерът не пуска нищо навън (AGENTS.md, правило 3). Тайните са само във файловете с права 600.

## Как си говорят частите

- **Опашката е Postgres.** Задача се взима с `for update skip locked` (D-940): двама worker-а никога не взимат една и
  съща. Задачата пази кой я държи (`tasks.claimed_by`).
- **Всеки worker се записва** в `private.workers` и „бие сърце“ на 10 s (D-939). Мълчи ли 45 s, или е отбелязан
  `stopped`, другите връщат задачите му на опашката с нов опит (`retry_reason = worker_lost`); изчерпани опити →
  `BLOCKED runner_offline`. Ако „мъртвият“ се върне, при следващия удар чува `stopped` и спира сам (fence, код 75).
- **Нощните и периодичните задачи** (нощна смяна, CI проверки, памет…) вървят само на един worker — този, който държи
  наема `cron` (D-942, 30 s).
- **Клонингът на проект е на диска на worker-а**, който го е добавил (`repos.storage`, D-941). Задачите на проекта
  взима само worker със същия `MANDAT_STORAGE_ID`. Два сървъра с едно и също име биха взимали чужди проекти — затова
  на сървър само с worker името е задължително (`deploy/worker/deploy.sh` слага hostname-а).
- **Уебът научава за промени без опресняване** (D-943): `/api/events` (Server-Sent Events). С `MANDAT_EVENTS_DB_URL`
  (директна или session връзка — transaction pooler-ът на порт 6543 не може `LISTEN`) го буди `LISTEN mandat_tasks`;
  без нея пита базата на 2 s. Потокът се затваря след 4 min (лимитът на функциите във Vercel) и браузърът го отваря сам.
- **„Състояние“** (`/status`) и лентата отгоре показват worker-ите, опашката и проксито (D-944). Задача на опашката без
  нито един жив worker казва „чака worker“.

## Втори (трети…) worker на нов VPS

Подготовката на сървъра е като в `docs/hosting.md`, т. 1 и 4 (потребител `mandat`, rootless Docker, ufw само 22).
Файлът `~/harnova-worker.env` е като в `docs/hosting-vercel.md`, т. 3 (същите стойности като на първия worker; KEK
трябва да е същият). После, като `mandat`, от папката на хранилището — **една команда**:

```bash
deploy/worker/deploy.sh
```

Какво прави (D-950): проверява, преди да пипне нещо — не е root, Docker-ът е rootless, файлът е 600 и има всички имена
(стойностите не се печатат); build, образите на пясъчника (не се публикуват), име на сървъра от hostname-а, после
`docker compose up -d --build --wait` за проксито, research и migrate. Самият worker тича на хоста (D-1040): deploy.sh
пише `~/.config/harnova/worker.env` (само имената на worker-а, 600 — D-1042) и пуска `systemctl --user` услугата
`harnova-worker`. Само проверката: `deploy/worker/deploy.sh --check`. Същата команда и обновява. Веднъж като root:
`loginctl enable-linger mandat` (иначе услугата спира при изход). Дневник: `journalctl --user -u harnova-worker -f`.

`migrate` минава и от този сървър; ако два сървъра деплойват едновременно, всяка миграция пак се прилага веднъж
(advisory lock, D-949).

## Спиране и обновяване без загубени задачи

`systemctl --user stop harnova-worker` (и всеки `restart` при обновяване, deploy.sh го прави) праща SIGTERM.
Worker-ът спира да взима нови задачи, чака текущите до `MANDAT_DRAIN_SECONDS` (300 s), после връща недовършените на
опашката (`worker_stopped`) и излиза (D-945). systemd чака 330 s (`TimeoutStopSec`), преди да го убие; след падане го
пуска пак след 5 s (`Restart=always`). Внезапна смърт (ток, OOM, `kill -9`) → другите поемат задачите след 45 s —
проверено с истински пясъчник в `apps/worker/src/online/hosted-worker-real.docker.test.ts` (D-1044).

## Проверки на здравето (D-946)

| Какво | Адрес | Значение |
|---|---|---|
| уеб жив | `GET /api/healthz` | процесът отговаря |
| уеб готов | `GET /api/readyz` | базата отговаря до 2 s; иначе 503 `{"why":"db"}` |
| има worker | `GET /api/readyz?need=worker` | и поне един жив worker; иначе 503 `{"why":"no_worker"}` (D-951) |
| worker | `curl 127.0.0.1:8790/readyz` на хоста | база, свеж удар, не спира |

Всяка дългоживееща услуга в compose има healthcheck и `restart: unless-stopped`.

## Външен монитор (uptime)

Worker-ите нямат адрес в интернет, затова мониторът пита уеба. В който и да е HTTP монитор (UptimeRobot, Better Stack,
Healthchecks и т.н.) — два монитора, на 1–5 min, тревога при код ≠ 200:

1. `https://<адрес>/api/readyz` — уебът и базата.
2. `https://<адрес>/api/readyz?need=worker` — поне един worker жив.

Отговорът е само да/не; не казва колко са worker-ите, нито кои.

## Бекъп на базата (D-948)

Свое копие, независимо от снимките на доставчика. Две `pg_dump -Fc` на всяко пускане: нашите схеми (`public`,
`private`, `better_auth`, `mandat_local`) и редовете на `auth.users`; SHA-256 и manifest; пазят се последните
`MANDAT_BACKUP_KEEP` (14). В папката `MANDAT_BACKUP_HOST_DIR` (по подразбиране `~/harnova-backup`).

Един VPS:
```bash
docker compose -p harnova-online --env-file ~/harnova-online.env -f deploy/docker-compose.online.yml run --rm backup
```
Supabase, от VPS-а на worker-а:
```bash
docker compose -p harnova-worker --env-file ~/harnova-worker.env -f deploy/docker-compose.worker.yml run --rm backup
```
Всяка нощ — ред в `crontab -e` на `mandat` (папката на хранилището е `~/harnova`):
```
15 3 * * * cd ~/harnova && docker compose -p harnova-worker --env-file ~/harnova-worker.env -f deploy/docker-compose.worker.yml run --rm backup >> ~/harnova-backup/backup.log 2>&1
```
Копирай папката и извън сървъра (друг доставчик), иначе бекъпът умира заедно с него.

### Възстановяване

Само в **празна** база (нов Postgres или нов Supabase проект); скриптът спира, ако вече има `public.tasks`.

```bash
docker compose -p harnova-worker --env-file ~/harnova-worker.env -f deploy/docker-compose.worker.yml run --rm -e MANDAT_RESTORE_CONFIRM=postgres -e MANDAT_DB_SUPABASE=1 --entrypoint sh backup /mandat/bin/restore.sh harnova-<време>
```

Ред: проверка на SHA-256 → shim (само без Supabase) → ролите и членствата им → `auth.users` → нашите схеми. После
обикновен деплой: `migrate` прилага само миграциите след бекъпа и дава паролите на `mandat_web` и `mandat_worker`.
Проверено в Docker тест (`apps/worker/src/online/backup.docker.test.ts`): същите редове, същата верига на дневника.

Граница: политиките на `realtime.messages` (миграция 004) не са в бекъпа — онлайн уебът не ползва Supabase Realtime
(D-943), а SSE.

## Променливи (имена; стойностите — само във файла)

| Име | Къде | Какво |
|---|---|---|
| `MANDAT_WORKER_HOST` | worker | името в „Състояние“; по подразбиране hostname-а (deploy.sh) или `main` |
| `MANDAT_STORAGE_ID` | worker | дискът на клонингите; задължително на сървър само с worker |
| `MANDAT_DRAIN_SECONDS` | worker | колко чака спирането (300, до 3600) |
| `MANDAT_WORKER_REGISTRY` | worker | `0` изключва регистъра (само за отстраняване на проблеми) |
| `MANDAT_HOME` | deploy.sh | папката на worker-а на хоста (по подразбиране `~/.mandat`): клонинги, пускания, тайната на проксито |
| `MANDAT_PROXY_ADMIN_PORT`, `MANDAT_PROXY_INFERENCE_PORT`, `MANDAT_RESEARCH_PORT`, `MANDAT_PG_PORT` | compose, worker | портовете на `127.0.0.1` (8788, 8787, 8780, 5432) |
| `MANDAT_GATE_LLM_PROXY` | compose, worker | друго име на проксито в `mandat-upstream`, само ако на машината има втори стек (D-1043) |
| `MANDAT_EVENTS_DB_URL` | уеб | по избор: директна/session връзка за `LISTEN`; без нея — проверка на 2 s |
| `MANDAT_BACKUP_HOST_DIR`, `MANDAT_BACKUP_KEEP` | backup | папката и колко копия |

## Непроверено [НП]

1. `docker compose up --wait` с еднократните `migrate`/`proxy-init` (завършват с 0) на версията на VPS-а; ако спре с
   грешка, `deploy.sh` пак е пуснал всичко — провери с `docker compose ps`.
2. `pg_dump` 17 през session pooler-а на Supabase (5432) с потребителя `postgres.<ref>`.
3. `LISTEN` през директната връзка на Supabase от Vercel (IPv6) — без нея уебът пита на 2 s, което работи навсякъде.
