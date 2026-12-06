# Модел на заплахите (STRIDE) — Harnova онлайн с много worker-и (6.12.2026)

Допълва `docs/security/threat-model.md` (харнесът на машината на човека). Тук: уебът (Vercel или VPS), базата
(Supabase или Postgres), N worker-а на един или повече VPS, llm-proxy до всеки worker и SearXNG. Извън обхват:
компрометиран доставчик (Vercel, Supabase, VPS), компрометиран акаунт на Симо, физически достъп.

## Активи

| Актив | Къде | Кой не бива |
|---|---|---|
| API ключът на профила | запечатан с `MANDAT_KEK` в базата; отворен само в llm-proxy за едно пускане | агентът, уебът след запис, логовете, друга org |
| `mdt_` токенът | пясъчникът, проксито | логове, дневник, уеб |
| Задачите, присъдите, дневникът на org-а | Postgres под RLS | друга org |
| Опашката и регистърът на worker-ите | `public.tasks`, `private.workers`, `private.worker_leases` | профил (само броя през `system_status`) |
| Паролата на собственика на базата | само `migrate` и еднократния `backup` | уебът, worker-ът |
| Бекъпите | `~/harnova-backup` (600) и извън сървъра | всеки без достъп до сървъра |

## Граници на доверие

1. Браузър ↔ уеб (HTTPS; бисквитка на Better Auth).
2. Уеб ↔ база (`mandat_web`, `SET LOCAL ROLE authenticated` под RLS, или `service_role` за записи).
3. Worker ↔ база (`mandat_worker` → `service_role`).
4. Worker ↔ llm-proxy (вътрешна мрежа; админ bearer; агентът — само `mdt_` токен).
5. Пясъчник ↔ всичко (гейт; изход само до проксито).
6. Worker ↔ worker — само през базата (няма директна връзка).

## STRIDE

Всеки ред: заплаха → защита → тест (зелен). „Остатък“ — какво не е затворено.

### S — подправяне на самоличност

| # | Заплаха | Защита | Тест |
|---|---|---|---|
| S1 | Профил се представя за worker (пише в регистъра, взима задачи) | регистърът и наемите — само `service_role`; профилът е `authenticated` | `supabase/tests/workers.test.sql` (privileges) |
| S2 | Някой във вътрешната мрежа дава ключове на проксито | админ портът иска bearer; org трябва да е UUID | `packages/llm-proxy/src/proxy-org-keys.test.ts` „setting keys needs the admin bearer“ |
| S3 | Откраднат `mdt_` токен на една org плаща с ключа на друга | токенът носи org (claim `o`); проксито взима само нейния ключ | `proxy-org-keys.test.ts` „A's run goes out with A's key…“ |
| S4 | XSS краде сесията | CSP `script-src 'self'`, `connect-src 'self'` (скрипт от чужд адрес не тръгва, данни не излизат) | `apps/web/src/next-config.test.ts` (D-947) |

### T — подправяне на данни

| # | Заплаха | Защита | Тест |
|---|---|---|---|
| T1 | „Мъртъв“ worker се връща и пише в задача, която вече е на друг | fence: собственикът се отбелязва `stopped` при поемане; при удар чува го и спира (код 75); опитът е в ключа на всяка стъпка | `workers.test.ts` „the fence“, `presence.test.ts` „the fence“ |
| T2 | Две копия поемат една задача на мъртъв worker | `for update skip locked` на задача в отделна транзакция | `workers.docker.test.ts` (3 worker-а, 36 задачи, един task_retry на задача) |
| T3 | Подменен бекъп се възстановява | SHA-256 на всеки дъмп преди каквото и да е | `backup.docker.test.ts` „a changed dump is refused“ |
| T4 | Възстановяване върху жива база я заличава | `restore.sh` спира, ако има `public.tasks`; иска `MANDAT_RESTORE_CONFIRM=<база>` | `backup.docker.test.ts` |
| T5 | Два сървъра деплойват едновременно и миграция се прилага два пъти | advisory lock + проверка под него | `migrate.docker.test.ts` (D-949) |

Остатък T1: между последния удар и следващия (до 10 s) „мъртвият“ може още да пише. Ключовете на стъпките и
присъдата съдържат опита, така че нищо от стария опит не се брои; стар diff може да се появи в стъпките.

### R — отричане

| # | Заплаха | Защита | Тест |
|---|---|---|---|
| R1 | Не се знае кой worker е изгубил задача | `task_retry` в дневника с `worker`, `reason`, `attempt` (хеш верига) | `workers.test.ts` „owner silent 45 s“ |

### I — изтичане на информация

| # | Заплаха | Защита | Тест |
|---|---|---|---|
| I1 | Агентът вижда истинския ключ | ключът е само в проксито; агентът получава `mdt_` токен | `org-keys-e2e.test.ts` (D-930), `proxy-boot-token.test.ts` |
| I2 | Профил вижда опашката или worker-ите на друга org | `system_status` дава броя на org-а само на член; иначе нули | `workers.test.sql` „Boris … gets zeros“ |
| I3 | Потокът `/api/events` носи промени на друга org | един LISTEN, разпределен по org; payload, който не е наш, се пуска | `system.test.ts` (D-943) |
| I4 | Мониторът научава колко и кои са worker-ите | `/api/readyz?need=worker` казва само да/не | `health.test.ts` (D-951) |
| I5 | Грешка от базата (име на роля, хост) стига до клиента | пробите връщат само `why` | `health.test.ts`, `hosted-server.test.ts` |
| I6 | Сайтът се вгражда в чужда страница (clickjacking) | `frame-ancestors 'none'`, `X-Frame-Options` | `next-config.test.ts` |
| I7 | Стойност от env файла се печата при деплой | `deploy.sh` проверява само наличието на имената | `scripts/worker-deploy.test.ts` |

### D — отказ от услуга

| # | Заплаха | Защита | Тест |
|---|---|---|---|
| D1 | Профил отваря стотици потоци `/api/events` (всеки чете базата) | най-много 6 на профил в процес → 429 | `system.test.ts` (D-952) |
| D2 | Профил залива с задачи/проекти | лимит на създаване на профил | `RateLimiter` в `api.ts`; тестовете на `keys.test.ts`, `job-bring.test.ts` |
| D3 | Worker умира с задачи в ръка → задачите висят вечно | поемане след 45 s мълчание | `workers.test.ts`, `workers.docker.test.ts` |
| D4 | Задача, която убива worker-ите, се върти безкрай | `attempts_max` → `BLOCKED runner_offline` | `workers.test.ts` „its attempts used up“ |
| D5 | Спиране за обновяване губи текущите задачи | drain до 300 s, после връщане на опашката | `presence.test.ts` „drain“, `online-resilience.test.ts` (grace 330 s) |
| D6 | Периодичните задачи вървят N пъти | наем `cron` | `workers.docker.test.ts` „exactly one holds it“ |

Остатък D1: лимитът е за процес; на Vercel всяко копие брои отделно. Потокът се затваря след 4 min.

### E — повишаване на права

| # | Заплаха | Защита | Тест |
|---|---|---|---|
| E1 | Бъг в уеба чете файлове или сменя роли | уебът е `mandat_web`, не суперпотребител | `scripts/online-compose.test.ts` (D-926) |
| E2 | Бъг в worker-а прави същото | `mandat_worker`, сесиите започват като `service_role` | `online-compose.test.ts` (D-931) |
| E3 | Нов worker тръгва с обикновен (root) Docker | `deploy.sh` отказва root и не-rootless демон | `worker-deploy.test.ts` |
| E4 | Чужд код в пясъчника излиза навън | гейт, само `SANDBOX_HARDENING` флагове | съществуващите тестове на пясъчника (`threat-model.md`) |

## Съзнателно оставено

- **Подправено `NOTIFY mandat_tasks`** от роля с връзка към базата: payload-ът само подсказва „опресни“; данните се
  четат отново под RLS. Връзка към базата имат само уебът, worker-ите и `migrate`.
- **CSP с `'unsafe-inline'`** за скриптове и стилове (Next.js без nonce). Следващ ход: nonce в middleware.
- **Worker на чужд диск** (`MANDAT_STORAGE_ID` на два сървъра едно и също): задълженото име на сървър само с worker и
  hostname-ът от `deploy.sh` го правят малко вероятно; няма проверка в базата.
