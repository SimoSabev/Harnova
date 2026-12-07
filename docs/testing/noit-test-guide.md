# Как да тестваш всяка нишка поотделно (7.12.2026)

Всички команди са от корена на хранилището. Docker трябва да е пуснат.
Преди първото пускане (веднъж): `pnpm install --frozen-lockfile && pnpm build`.

| # | Какво | Колко време | Нужно ли е API ключ |
|---|---|---|---|
| 1 | Целият онлайн стек като потребител: worker, падане, свързан компютър (абонамент, локален модел) | 15 мин | за истинска задача — твой ключ или абонамент |
| 2 | Разпределено: worker умира, друг поема | ~1 мин | не |
| 3 | Целият онлайн стек e2e | ~2 мин | не |
| 4 | Бекъп и миграции | ~1 мин | не |
| 5 | Сигурност: заглавки и изолация по org | 3 мин | не |
| 6 | Реален резултат: bench 53 сценария | ~6–10 мин | не (фалшиви агенти) |
| 7 | Памет: таван, споделяне, M1 | 1 мин + ~1 мин | не |
| 8 | Хостинг и презентация | четене | — |

---

## 1. Целият онлайн стек на твоя Mac (уеб + база + прокси + истински worker)

Пуска се с `deploy/online/try-local.sh` (D-1045). Тайните са случайни, във `~/.config/harnova/try.env`, и не се
печатат. Своята папка е `~/.harnova-try`, затова десктопът може да си работи успоредно.

```bash
deploy/online/try-local.sh init --port 3200
```

```bash
deploy/online/try-local.sh up
```

```bash
deploy/online/try-local.sh worker
```

Последното е в отделен терминал (Ctrl-C го спира чисто). Втори worker с друго име показва поемането:

```bash
deploy/online/try-local.sh worker --host worker-b
```

### Като потребител

1. Отвори http://127.0.0.1:3200, натисни „No profile yet? Create one“ и направи профил.
2. **Състояние** (http://127.0.0.1:3200/status): 1 worker онлайн, проксито достъпно, „Connected computers: None“.
3. **Ключ:** Settings → API keys → твоят Anthropic ключ. Той се запечатва на сървъра и агентът никога не го вижда.
4. **Проект** от публичен git адрес, после **задача** с агент Claude Code (API ключ). В терминала на worker-а се
   вижда пускането, а в уеба задачата стига до присъда.
5. **Падане:** пусни втори worker (`--host worker-b`), пусни задача и натисни Ctrl-C на първия, докато тече.
   След ~45 s вторият я поема като опит 2.
6. **Изолация:** втори профил в инкогнито не вижда нищо от първия.

### Свързан компютър: абонамент и локален модел (D-1021…D-1029)

1. На компютъра влез в абонамента (десктоп → Настройки → Абонаменти) или добави локален модел (Ollama).
2. В уеба: Settings → **Connected computers**, име `simo-mac` → „Make a one-time token“. Важи 60 мин.
3. Копирай показаната команда и я пусни в терминал:

```bash
pnpm mandat runner connect --url http://127.0.0.1:3200 --token mrr_… --name simo-mac
```

4. Страницата и „Състояние“ показват компютъра „на линия“ и какво може („Claude Code · …“, „Ollama · …“).
5. Нова задача с агент „… чрез simo-mac“ върви на твоя компютър с твоя абонамент. Сървърът не вижда входа.
6. Спри командата (Ctrl-C). Нова такава задача пише „чака компютъра simo-mac“ и не отива на сървърния worker.
   `pnpm mandat runner start` и тя тръгва сама. В уеба „Revoke“ спира достъпа веднага.

Здраве: първото трябва да е 200, а второто 200 само ако има жив worker (иначе 503):

```bash
curl -i http://127.0.0.1:3200/api/readyz
```

```bash
curl -i "http://127.0.0.1:3200/api/readyz?need=worker"
```

Спиране:

```bash
deploy/online/try-local.sh down
```

### Доказателствата в Docker (без ключ)

```bash
pnpm vitest run --config vitest.docker.config.ts apps/worker/src/online/hosted-worker-real.docker.test.ts apps/worker/src/online/connected-machine.docker.test.ts
```

Първият: истински пясъчник и врата, worker A убит по средата, B довършва → VERIFIED. Вторият: задача с абонамент и
задача с локален модел отиват на свързания компютър; убит компютър → задачата чака него, не сървъра.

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
- Порт зает → `deploy/online/try-local.sh init --port 3300` (нов файл с тайни) и `up` пак.
