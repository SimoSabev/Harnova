# Облачно ядро: N worker-а над една база (6.12.2026)

Клон `claude/cloud-core-37b190` (върху `main`). Нищо не е пуснато навън; push и деплой — Симо.
Решения D-939…D-953; миграция `20261207000939_workers.sql`.

## 1. Сливане и преномериране

`web-online` (база d2fff31a) е слят в `main` (merge 635b4f17), после 35 комита от `claude/real-apps-143234`.
Номерата на решенията се застъпваха с тези в `main`, затова:

| Откъде | Беше | Стана |
|---|---|---|
| web-online | D-908 … D-925 | D-919 … D-936 (+11, във всички файлове, които web-online пипа) |
| real-apps | D-910 | D-937 (профилът: синхронизацията на уменията не е засаждане) |
| real-apps | D-911 | D-938 („Донеси“: неследен файл спира само на същия път) |

D-918 в `main` (ML5, `daemon.ts`) остана. Съобщенията на старите комити от web-online пазят старите номера (историята не
е пренаписвана) — търси по новия номер в `docs/decisions.md`.

| Миграция в main | Стана | Защо |
|---|---|---|
| `20261205000908_memory_exposures.sql` | `20261206000908_memory_exposures.sql` | web-online вече има `20261205000908…` (приложена в Supabase) |
| `20261205000909_memory_trial.sql` | `20261206000909_memory_trial.sql` | същото |

Миграциите на web-online не са пипани. По пътя: `repo-facts.ts` — `git show --end-of-options` (падаше
`scripts/git-safety.test.ts` още в `main`).

## 2. Архитектура

```mermaid
flowchart LR
  B[Браузър] -- "HTTPS: страници, /api/*, SSE /api/events" --> W[Уеб — Vercel или VPS]
  W -- "SQL като mandat_web\n(SET LOCAL ROLE, RLS)" --> DB[(Postgres / Supabase\nопашка, регистър, наеми)]
  DB -- "NOTIFY mandat_tasks\n(LISTEN през MANDAT_EVENTS_DB_URL;\nбез него проверка на 2 s)" --> W
  subgraph VPS1[VPS 1 — storage vps-1]
    K1[worker A] -- "админ bearer:\nключовете на org-а" --> P1[llm-proxy]
    K1 -- "SearXNG" --> R1[research]
    S1[пясъчник + гейт] -- "само mdt_ токен" --> P1
    K1 --> S1
  end
  subgraph VPS2[VPS 2 — storage vps-2]
    K2[worker B] --> P2[llm-proxy]
  end
  K1 -- "SQL като mandat_worker:\nclaim skip locked, удар 10 s,\nнаем cron, поемане" --> DB
  K2 -- "SQL като mandat_worker" --> DB
  P1 -- "ключът на профила" --> U[Anthropic / OpenAI]
  P2 --> U
  M[Външен монитор] -- "/api/readyz\n/api/readyz?need=worker" --> W
```

Worker-ите не говорят помежду си — само през базата.

### Какво става при отказ

| Отказ | Какво става | Решение |
|---|---|---|
| worker умира (ток, OOM, kill -9) | след 45 s без удар друг worker връща задачите му на опашката с нов опит; изчерпани опити → `BLOCKED runner_offline` | D-940 |
| „мъртвият“ се връща | при следващия удар чува `stopped`, спира, излиза с 75 (до 10 s може още да пише в стария опит) | D-940 |
| worker се спира/обновява | drain до 300 s, недовършеното обратно на опашката (`worker_stopped`) | D-945 |
| няма нито един жив worker | задачите чакат; лентата и „Състояние“ казват „няма worker“; задачата — „чака worker“; мониторът `?need=worker` → 503 | D-944, D-951 |
| проект на диск, чийто worker е мъртъв | задачите му чакат (не ги взима чужд worker без клонинга); „Състояние“ ги брои като заседнали | D-941, D-944 |
| държателят на `cron` умира | наемът изтича за 30 s, друг го взима | D-942 |
| проксито на worker не отговаря | worker-ът го съобщава при удара (`proxy_ok`); „Състояние“ → влошено | D-944 |
| базата пада | уеб `/api/readyz` → 503; worker-ът не се смята за мъртъв (fence иска изричен `stopped`), опитва пак | D-946 |
| LISTEN връзката пада | преконектира с отстъп; потокът междувременно — проверка на 2 s | D-943 |
| два сървъра деплойват едновременно | всяка миграция веднъж (advisory lock) | D-949 |
| базата е загубена | `restore.sh` от `backup.sh` в празна база, после обикновен деплой | D-948 |

## 3. Какво е направено

| Стъпка | Резултат |
|---|---|
| Договор web ↔ db ↔ workers | регистър + удар (D-939), собственик на задачата и поемане (D-940), storage (D-941), наем (D-942); `claimNext` с worker и storage |
| Живи събития | SSE + LISTEN/NOTIFY или проверка (D-943); проучване с връзки в D-943 |
| Честно състояние | `system_status`, `/api/status`, `/status`, лента, „чака worker“ (D-944) |
| Работа | проби (D-946), healthcheck/restart навсякъде, drain (D-945), бекъп/възстановяване (D-948), безопасен migrate (D-949), `deploy/worker/deploy.sh` (D-950), монитор (D-951), `docs/hosting-operations.md` |
| Сигурност | CSP/HSTS/COOP (D-947), лимит на потоците (D-952), `docs/security/online-threat-model.md` |
| E2E | `online-stack.docker.test.ts` (D-953) |

## 4. Критично към вчерашния код (намерено и оправено)

1. **Sweeper-ът смяташе за жива само собствената задача** → worker A би блокирал живата задача на B (D-940).
2. **Огледалото на проекта е на диска на worker-а**, а всеки worker взимаше всеки проект → втори VPS би провалял чужди
   задачи (D-941).
3. **Нощните/периодичните задачи на всеки worker** → N пъти (D-942).
4. **Без обработка на SIGTERM** → всеки рестарт оставяше задачи да висят (D-945).
5. **`migrate.sh` без заключване** → вторият VPS пада при едновременен деплой (D-949).
6. **Празно `${MANDAT_STORAGE_ID:-}` от compose → storage „local“ за всички** (намерено днес в моя код; D-941).
7. **`/api/events` без лимит на профил** (D-952).

Проучването и разговорите вече имаха собствено „изоставено → failed“ по удар; оставени са.

## 5. Тестове

- Unit: `workers.test.ts` (14), `presence.test.ts` (6), `system.test.ts` (7), `health.test.ts` (2),
  `hosted-server.test.ts` (2), `next-config.test.ts`, `system-status.test.ts`, `system-bar.test.ts`,
  `online-resilience.test.ts` (8), `worker-deploy.test.ts` (5), `workers.test.sql` (pgTAP 9).
- Docker (истински Postgres 17, пускани веднъж днес, зелени): `workers.docker.test.ts` (3 worker-а, 36 задачи, смърт;
  наем), `backup.docker.test.ts` (3), `migrate.docker.test.ts` (1), `online-stack.docker.test.ts` (e2e).
- `pnpm check` (7.12.2026, 00:00): build, lint, типове, лицензи, no-dotenv — зелени; unit 3913 минали, 15 паднали на
  таймаут (машината беше с натоварване 133 от паралелни сесии) — същите 9 файла (200 теста) пуснати отделно: всички
  зелени. Затова не е буквален `CHECK OK` от едно пускане; при спокойна машина `pnpm check` трябва да мине.

## 6. Остава / [НП]

1. `docker compose up --wait` с еднократните услуги на версията на VPS-а; `pg_dump` 17 през session pooler-а;
   `LISTEN` през директната връзка на Supabase от Vercel (IPv6). Без последното всичко работи с проверка на 2 s.
2. CSP без `'unsafe-inline'` (nonce в middleware).
3. Лимитът на потоците е за процес; общ лимит в базата, ако трябва.
4. До 10 s прозорец за стар worker след поемане (ключовете носят опита; стар diff може да се види в стъпките).
5. Цялото `pnpm test:docker` (пясъчници, бенч) не е пускано — само новите Docker тестове.
6. Деплой на Vercel/Supabase/VPS с новата миграция `20261207000939` — Симо (`docs/hosting-operations.md`).
