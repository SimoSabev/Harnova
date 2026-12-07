# Как да тестваш всяка нишка поотделно (7.12.2026)

Всички команди са от корена на хранилището. Docker трябва да е пуснат.
Преди първото пускане (веднъж): `pnpm install --frozen-lockfile && pnpm build`.

| # | Какво | Колко време | Нужно ли е API ключ |
|---|---|---|---|
| 1 | Онлайн уеб в браузъра (регистрация, org, „Състояние“) | 5 мин | не |
| 2 | Разпределено: worker умира, друг поема | ~1 мин | не |
| 3 | Целият онлайн стек e2e | ~2 мин | не |
| 4 | Бекъп и миграции | ~1 мин | не |
| 5 | Сигурност: заглавки и изолация по org | 3 мин | не |
| 6 | Реален резултат: bench 53 сценария | ~6–10 мин | не (фалшиви агенти) |
| 7 | Памет: таван, споделяне, M1 | 1 мин + ~1 мин | не |
| 8 | Хостинг и презентация | четене | — |

---

## 1. Онлайн уебът в браузъра

Пуснат е локално от `main` на **http://127.0.0.1:3200** (Postgres + миграции + уеб, без worker).
Тайните за пробата са във файл извън хранилището (`…/scratchpad/online-try.secrets`).

1. Отвори http://127.0.0.1:3200 → праща те на „Sign in to Harnova“.
2. Натисни „No profile yet? Create one“ и регистрирай профил с измислен имейл (напр. `a@test.local`) и парола.
   **Очаквано:** влизаш, имаш собствена org.
3. Отвори **Състояние**: http://127.0.0.1:3200/status (`/system` е настройките на системата).
   **Очаквано:** пише, че няма жив worker (защото не е пуснат). Това е правилно поведение (D-944).
4. Създай задача или проект. **Очаквано:** задачата стои „чака worker“, не гърми.
5. Отвори в нов прозорец инкогнито, регистрирай **втори** профил `b@test.local`.
   **Очаквано:** вторият не вижда нищо от първия (RLS по org).
6. Здраве (в терминал):

```bash
curl -i http://127.0.0.1:3200/api/readyz
```

```bash
curl -i "http://127.0.0.1:3200/api/readyz?need=worker"
```

**Очаквано:** първото 200, второто 503 (няма worker) — точно това гледа UptimeRobot.

Спиране и чистене на пробата:

```bash
docker compose -p harnova-online-main -f deploy/docker-compose.online.yml -f deploy/docker-compose.online-try.yml down -v
```

## 2. Разпределено: 3 worker-а, единият умира

```bash
pnpm vitest run --config vitest.docker.config.ts apps/worker/src/online/workers.docker.test.ts
```

**Очаквано:** 2 зелени теста:
- „36 tasks, 3 workers, one dies holding 2–3: every task closes…“ — истински Postgres 17, задачите на мъртвия се връщат
  на опашката веднъж и пак завършват;
- „three workers ask for the lease at once: exactly one holds it“ — само един държи наема на cron.

## 3. Целият онлайн стек от край до край

```bash
pnpm vitest run --config vitest.docker.config.ts apps/web/src/lib/server/online-stack.docker.test.ts
```

**Очаквано:** зелено. Сценарий: регистрация → ключ → проект → задача → worker умира → друг я довършва.

## 4. Бекъп и миграции

```bash
pnpm vitest run --config vitest.docker.config.ts apps/worker/src/online/backup.docker.test.ts apps/worker/src/online/migrate.docker.test.ts
```

**Очаквано:** 4 зелени (3 за бекъп/възстановяване, 1 за миграции с advisory lock — две копия не ги пускат двойно).

## 5. Сигурност

1. Заглавките на живата проба:

```bash
curl -sI http://127.0.0.1:3200/login | grep -iE "content-security|strict-transport|x-frame|x-content-type|referrer"
```

   **Очаквано:** `Content-Security-Policy` (с `frame-ancestors 'none'`), `Strict-Transport-Security`,
   `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: same-origin`. До днес CSP и HSTS липсваха в Docker образа.
   Хванато е при тази проба и е поправено в c3723ca4 (D-1020).
2. Unit тестът на заглавките:

```bash
pnpm vitest run apps/web/src/next-config.test.ts
```

3. Изолацията по org — стъпка 1.5 по-горе (двата профила).
4. Червеният отбор (атаки срещу пясъчника, по-дълго):

```bash
pnpm mandat redteam
```

5. Прочети анализа на заплахите: `docs/security/online-threat-model.md` (STRIDE по граници).
   Известни дупки: CSP още има `'unsafe-inline'`.

## 6. Реален резултат: bench

```bash
pnpm mandat bench
```

**Очаквано на края:** 53/53, `0 false VERIFIED`, `0 false UNKNOWN`, честни 16/16 и ред `GATE …` срещу
`bench/baseline.json`. Ако машината е натоварена, p90 може да е над базата — тогава пусни пак при спокойна машина.

Бързо, само честните нови сценарии:

```bash
pnpm mandat bench --only B41,B42,B43,B53
```

Проверка, че счупен проверител се хваща (трябва exit 1 = хванат):

```bash
pnpm mandat bench --fail-gate
```

Unit тестовете на мерките:

```bash
pnpm vitest run bench/bench-metrics.test.ts bench/scenarios.test.ts packages/cli/src/bench-gate.test.ts
```

## 7. Памет

Unit (таван 2 400, стабилен префикс, обхвати, споделяне с отпечатък и отнемане):

```bash
pnpm vitest run packages/memory/src/core.test.ts packages/memory/src/share.test.ts packages/memory/src/policy.test.ts packages/contract/src/memory-shared.test.ts apps/worker/src/memory-ablation.test.ts
```

В Docker, истински агент в пясъчник с капан, с памет и без:

```bash
pnpm mandat bench --memory
```

**Очаквано:** с паметта 1 кръг, без нея 2, и двете VERIFIED, ред с токените на блока (~298) и „memory helped“.

## 8. Хостинг и презентация

- Проучването: `docs/research/hosting-2026-12.md` (цени с линкове, препоръка ~9 €/мес).
- Операции: `docs/hosting-operations.md`, деплой на worker: `deploy/worker/deploy.sh`.
- Презентацията: `docs/presentation/arch/Harnova-архитектура.pptx`, текстът: `docs/presentation/arch/script.md`.

## Ако нещо падне

- Таймаут в unit тестове → машината е натоварена; пусни само падналия файл.
- `E_DOCKER` / няма образ → `pnpm mandat images build` и `pnpm mandat fixtures build`.
- Порт 3200 зает → `MANDAT_TRY_PORT=3300` във файла с тайните и пусни пак.
