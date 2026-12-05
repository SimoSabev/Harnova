# Harnova онлайн — отчет (5.12.2026)

**Клон:** `web-online` (от `main`, локален; не е качен и не е слят — това е на Симо).
**Защо:** на НЕТИТ журито каза, че Harnova е десктоп приложение, а категорията е „разпределени приложения“.
**Решения:** D-908 (какво зависи от компютъра и как става онлайн), D-909 (профили), D-910 (ключове), D-911 (проект от
git адрес), D-912 (хостинг), D-913 (код за одобрения); втора част: D-914 (ключ на профила в проксито), D-915 (роля на
базата), D-916 (думи онлайн), D-917 (IP зад прокси), D-918 (частни GitHub хранилища); трета част: D-919 (проучване и
разговори с ключа на профила), D-920 (роля на worker-а в базата); четвърта част (Vercel): D-921 (проект чрез
worker-а), D-922 (лимитът на входа в базата), D-923 (адресът на Vercel, search_path), D-924 (Vercel + Supabase + VPS)
в `docs/decisions.md`. Стъпки: `docs/hosting.md` (един VPS) или `docs/hosting-vercel.md` (Vercel + Supabase + VPS).

## Какво е направено

| Част | Какво | Доказателство |
|---|---|---|
| Режим `online` | `MANDAT_ONLINE=1` + `BETTER_AUTH_URL` + `BETTER_AUTH_SECRET` + `MANDAT_DB_URL`. Десктопът (`MANDAT_LOCAL_OWNER`) винаги печели, демо и supabase режимите са непроменени | `online/config.test.ts` |
| Профили | Better Auth 1.7.14 (вече зависимост): имейл + парола (≥ 12 знака), GitHub по избор, сесия 14 дни, бисквитки `harnova.*`, ограничение на опитите | `online/auth.test.ts`, `online/routes.test.ts` |
| Изолация | всеки профил при регистрация получава своя org (`private.online_provision`); съществуващият RLS по org пази всяка таблица. pgTAP проверява, че **всяка** публична таблица има `org_id`/`user_id` и принудителен RLS, и че втори профил не вижда org, проект, задача и канали на първия | `supabase/tests/online_profiles.test.sql` (14) |
| Ключове | API ключовете на профила се запечатват (AES-256-GCM, `MANDAT_KEK`) в неговата org; отговорът никога не съдържа ключ; друг профил не ги вижда и не ги трие | `online/keys.test.ts` (8) |
| Настройки | онлайн се крият абонаменти, локален достъп и системни задачи; добавена е страница „Код за одобрения“ | `settings-nav.test.ts` |
| Код за одобрения | профилът сам задава TOTP приложение; пази се само след верен код; смяна иска код от старото | `online/totp.test.ts` (6) |
| Проекти | „Добави проект“ онлайн приема публичен адрес (GitHub, GitLab, Codeberg, Bitbucket, само https); сървърът прави свое огледало в org-а и пуска проверката на харнеса | `add-remote-project.test.ts`, `local-control.test.ts` |
| Пренасочвания зад прокси | пренасочванията са относителни, а Secure бисквитката следва публичния адрес — зад Caddy заявката стига като `http://0.0.0.0:3000` | `guard.test.ts` |
| Хостинг | `docker/web/Dockerfile`, `deploy/docker-compose.online.yml` (caddy, web, worker, llm-proxy, research, postgres, migrate), `deploy/online/migrate.sh`, `deploy/online/Caddyfile`, локална проба `deploy/docker-compose.online-try.yml` | локалната проба по-долу |
| `.env.example` | само имена: `MANDAT_ONLINE`, `MANDAT_KEK`, `MANDAT_DOMAIN`, `MANDAT_PG_PASSWORD`, `MANDAT_ROOTLESS_DOCKER_SOCK`, `MANDAT_RUNNER_JWT_SECRET`, `MANDAT_SEARXNG_SECRET`, `MANDAT_LLM_PROXY_IMAGE` (+ вече наличните `BETTER_AUTH_*`, `MANDAT_AUTH_GITHUB_*`) | `pnpm no-dotenv` |

**Проверки (5.12.2026, втора част):** `pnpm check` → `CHECK OK` (551 файла, 3784 теста минали, 7 пропуснати), pgTAP вкл.
`web_role` (13); gitleaks върху всички променени от клона файлове → няма находки. Първа част: `pnpm check` → `CHECK OK` (546 файла, 3752 теста, 7 пропуснати с D- бележка — Docker и
живи тестове); pgTAP 28 файла, вкл. `online_profiles`; `pnpm test:sentinel` → 0 ключа в сборката; gitleaks върху
разликата на клона → няма находки. Docker и живите тестове не са пускани (`pnpm test:docker`).

## Втора част (5.12.2026): пропуските без Симо

| Част | Какво | Доказателство |
|---|---|---|
| Ключ на профила (D-914) | llm-proxy в режим по org (`MANDAT_PROXY_ORG_KEYS=1`): mdt_ токенът носи org-а (claim `o`, UUID); преди всяка задача worker-ът чете ключовете на org-а от `private.api_keys` и ги дава на проксито през admin порта (`POST /admin/org-keys`, admin bearer). Агентът пак вижда само mdt_ токен. Org без ключ → 403 `org_key_missing` преди нещо да излезе; токен без org → 403 `org_required`. Ключът на оператора е резерва само с `MANDAT_PROXY_OPERATOR_FALLBACK=1` (по подразбиране 0). Проксито е в мрежата `mandat-upstream`, worker-ът го търси на `mandat-llm-proxy` | `proxy-org-keys.test.ts` (6: **A плаща с ключа на A, B с ключа на B, никога с чуждия и никога с оператора**), `org-mode.test.ts`, `channels.test.ts`, `run.test.ts`, `daemon.test.ts`, `keys.test.ts`, `host.test.ts`, `online-compose.test.ts` |
| Роля на базата (D-915) | миграция `20261205000915_web_role.sql`: `mandat_web` — без superuser, createdb, createrole, replication, bypassrls; NOINHERIT, член на `authenticated`/`service_role` само за SET ROLE; права само върху `better_auth`. Паролата идва от `MANDAT_WEB_DB_PASSWORD` в `migrate` (psql `\getenv`, не в командния ред); уебът влиза с `postgresql://mandat_web:…` | `supabase/tests/web_role.test.sql` (13), `online-compose.test.ts` |
| Думи „този компютър“ (D-916) | 61 ключа имат онлайн версия на двата езика (`enOnline`/`bgOnline`); `t()` избира по място (`local`/`online`), десктопът е непроменен. Тестът намира **всеки** низ с „този компютър“ и иска онлайн версия, без тези думи и със същите `{параметри}` | `i18n/online.test.ts` (3) |
| IP зад прокси (D-917) | Caddy: `trusted_proxies` (по подразбиране само 127.0.0.1) + `trusted_proxies_strict` + `client_ip_headers X-Forwarded-For` — подменен X-Forwarded-For от клиента се маха. Better Auth чете `x-forwarded-for` отдясно и прескача само зададените в `MANDAT_TRUSTED_PROXIES` (IP/CIDR; грешен запис не доверява нищо). Rootless Docker: `userland-proxy: false` или slirp4netns, иначе всички идват от един адрес (`docs/hosting.md`, т. 1.5) | `online/auth.test.ts` (3), `online/config.test.ts`, `online-compose.test.ts`; Caddyfile валиден с caddy 2.10.2 |
| Частни хранилища (D-918) | „Добави проект“ онлайн приема по избор GitHub токен (само за github.com адрес; формат `ghp_…`/`github_pat_…`, zod). Токенът влиза само в клонирането като `http.https://github.com/.extraheader` през `GIT_CONFIG_*` env (не в argv), огледалото няма remote, токенът не се пази никъде | `add-remote-project.test.ts` (2), `local-control.test.ts`, `keys.test.ts` |

## Трета част (5.12.2026): останалото без Симо

| Част | Какво | Доказателство |
|---|---|---|
| Проучване и разговори (D-919) | като пусканията: преди проучване и преди първия отговор в разговор worker-ът дава ключовете на org-а на проксито (`pushOrgKeys`, общ за трите пътя), а mdt_ токенът носи org-а. Разговор, планиращ, съветник и вторият четец на оракула подават org-а си. Проучването брои моделите по ключовете на org-а, не по `/healthz` на проксито (онлайн проксито няма свой ключ). Адресът на проксито за двете е `MANDAT_PROXY_ADMIN_HOST` (онлайн `mandat-llm-proxy`). **С изключена резерва на оператора работят — без 403 `org_required`** | `org-keys-host.test.ts` (3, истинско прокси в режим по org без резерва): разговор на A с ключа на A, на B с ключа на B; токен без org → отказ преди нещо да излезе; проучването отговаря с ключа на org-а. `channels.test.ts` |
| Роля на worker-а (D-920) | миграция `20261205000920_worker_role.sql`: `mandat_worker` — без superuser, createdb, createrole, replication, bypassrls; NOINHERIT; член само на `service_role`, а всяка негова сесия започва като `service_role` (`alter role … set role`). Паролата е от `MANDAT_WORKER_DB_PASSWORD` в `migrate`; паролата на `postgres` вече е само в `postgres` и `migrate` | `supabase/tests/worker_role.test.sql` (15), `online-compose.test.ts`; на живо в postgres 17.6: `session_user = mandat_worker`, `current_user = service_role`, `pg_read_file` и `set role postgres` → отказ |
| e2e без истински ключ (D-919) | ключът на профила запечатан в org-а му (същото `pgKeyStore`, което вика онлайн уебът) → задача → `runDaemonOnce` с истинския `runTask` (Docker е фалшив; агентът прави една LLM заявка с каквото контейнерът му е получил) → истинското прокси в режим по org без резерва → фалшив Anthropic upstream | `org-keys-e2e.test.ts`: upstream вижда **само ключа на A** (не на B, не на оператора), агентът вижда само mdt_ токен, проксито брои заявката към бюджета на пускането |

**Проверки (трета част):** `pnpm check` → `CHECK OK` (553 файла, 3790 теста минали, 7 пропуснати), pgTAP вкл.
`worker_role` (15); gitleaks върху всички променени от клона файлове → няма находки.

Колко стига ролята на worker-а: онлайн тестовете му бяха пуснати временно с всяка заявка като `service_role` — 373
минаха; петте паднали са тестове, които нарочно подправят данни, или демо/локалният seed, не код на worker-а онлайн
(D-920).

## Четвърта част (5.12.2026): уебът на Vercel, базата в Supabase, worker-ът на VPS

Симо избра Vercel. Vercel пуска само функции без диск и без Docker, затова на него е само уебът; worker-ът, проксито и
търсачката остават на VPS с Docker, а базата е в Supabase.

| Част | Какво | Доказателство |
|---|---|---|
| Проект чрез worker-а (D-921) | уебът вече не клонира и не пише на диск: „Добави проект“ е заявка в `private.project_adds`, токенът на частно хранилище запечатан с KEK; worker-ът клонира, отговаря и трие токена; уебът чака до 50 s, иначе „още се копира“. Уебът е без git и без общ том | `project-adds.test.ts` (7), `keys.test.ts`, pgTAP `vercel_web` |
| Лимитът на входа в базата (D-922) | Better Auth брои опитите в `better_auth."rateLimit"`, общо за всички копия на уеба | `auth.test.ts`: две копия над една база — 5 + 5 опита, 11-ият отказан и от двете |
| Адресът и пуловете (D-923) | на Vercel адресът е `x-vercel-forwarded-for`; `search_path` на Better Auth идва от ролята `mandat_web` (pooler-ът на Supabase може да не подаде параметри при свързване); по-малки пулове на копие | `config.test.ts`, `auth.test.ts`, pgTAP |
| Деплой (D-924) | `apps/web/vercel.json`; `deploy/docker-compose.worker.yml` (migrate към Supabase без shim, worker, прокси, търсачка; нищо публикувано); нови имена в `.env.example`; `docs/hosting-vercel.md` | `online-compose.test.ts` |
| Намерена грешка | уебът и `docs/hosting.md` дават `MANDAT_KEK` като 64 hex знака, а worker-ът го четеше само като base64 → онлайн worker-ът не би отворил ключовете на профилите. Вече приема и двете | `envelope.test.ts` |

## Проверка в браузъра (локална проба)

`deploy/docker-compose.online-try.yml` (Postgres + миграциите + уебът в Docker, http://127.0.0.1:3100), вграденият
браузър, двама измислени профила (`ana@try.test`, `boris@try.test`), измислен ключ (не истински). Снимките са в
общата папка на сесиите: `side-session-notes/…/web-online-shots/`.

1. `migrate` → `applied 20261205000913_online_totp.sql`, `migrations up to date`; `/login` → 200.
2. Регистрация на Ана → добре дошла: онлайн се предлагат само API ключ за Anthropic и OpenAI; ключът се запечатва,
   изборът по подразбиране → полето за задача с „Anthropic API · claude-sonnet-5-5“.
3. „Код за одобрения“: грешен код → „Кодът не съвпада“; верен (изчислен от показания ключ) → „Готово“.
4. „Добави проект“ → `https://github.com/octocat/Hello-World` → проектът `local/hello-world` и интервюто му се
   отварят. (В пробата няма worker и ключът е измислен, затова интервюто не получава отговор — на сървъра го поема
   worker-ът.)
5. Изход → страницата за вход на същия адрес.
6. Регистрация на Борис → своя страница „добре дошъл“ (ключът на Ана не му важи); после: „Още няма задачи“, „Без
   проект“, няма ключове, няма код за одобрения. Адресът на разговора на Ана (`/?chat=c_…`) не се отваря;
   `GET /api/repos` → `{"projects":[]}`.
7. Изход, вход като Ана с парола → проектът и интервюто ѝ са там; `GET /api/repos` → `local/hello-world`.

Намерено и поправено по време на проверката:
- пренасочванията сочеха адреса на контейнера (`http://0.0.0.0:3000`) вместо адреса на браузъра → вече са относителни
  (`guard.ts`, `seeOther`), а Secure бисквитката следва публичния адрес;
- страницата „Код за одобрения“ четеше имейла от `auth.users`, до която уебът няма право → взима го от сесията;
- добре дошъл и API ключове предлагаха абонаменти, локални модели и всички доставчици и казваха „на този компютър“ →
  онлайн само Anthropic и OpenAI, със свои думи; блокът „абонаменти“ (който показваше „Error (502)“) е скрит;
- след грешен код страницата правеше нов ключ → пази същия в httpOnly бисквитка за 10 минути (никога в адреса).

Втора проба (5.12.2026, след D-914…D-918; стекът е пресглобен):
8. `migrate` → `applied 20261205000915_web_role.sql`, `mandat_web can sign in`, `migrations up to date`. Връзките на
   уеба в `pg_stat_activity` са само `mandat_web` (7); ролята е `rolsuper = f`, `rolbypassrls = f`.
9. Сесията на Ана от първата проба важи (Better Auth чете таблиците си като `mandat_web`); „API ключове“ казва, че ключът е запечатан
   в профила на сървъра — нито един низ „this computer“ на страницата.
10. „Добави проект“ показва полето „Токен за GitHub (само за частни хранилища)“ (на английски в пробата); невалиден токен → „Това не е токен на
    GitHub…“; без токен `https://github.com/octocat/Spoon-Knife` се добавя и интервюто се отваря
    (`web-online-shots/8-add-project-token-field.jpg`).
11. Нов профил Вера → онлайн „Добре дошли“ (ключът се запечатва в профила на сървъра) → „Още няма задачи“, „Свържи
    модел“; `GET /api/repos` → `{"projects":[]}` (не вижда проектите на Ана). Без „този компютър“ по пътя.
Частно хранилище с истински токен и задача, платена с ключа на профила, не са пробвани на живо (няма worker и истински
ключ в пробата) — покриват ги тестовете по-горе [НП на живо].

Трета проба (5.12.2026, след D-919, D-920):
12. `migrate` → `applied 20261205000920_worker_role.sql`, `mandat_web can sign in`, `mandat_worker can sign in`,
    `migrations up to date`.
13. Вход на Вера с парола → „API ключове“ → измислен ключ (`sk-ant-test-…`, не истински) → „ключ …af2a“.
14. Сесия като `mandat_worker` (паролата от пробата): `current_user` е `service_role`; в `private.api_keys` има ключ за
    Anthropic в два org-а (Ана и Вера), а шифрованият текст не съдържа ключа — worker-ът стига до ключа на профила само
    с KEK, а агентът никога.
Worker и прокси не вървят в пробата (искат rootless Docker сокет и образа на проксито); пътят уеб → worker → прокси →
upstream е покрит от e2e теста.

## Какво остава

1. **Exa е още с ключа на оператора.** Пусканията, проучването и разговорите плащат с ключа на профила (D-914, D-919);
   търсенето през Exa (ако е включено) ползва ключа от env на проксито.
2. **`service_role` е широка.** Worker-ът вече не е суперпотребител (D-920), но `service_role` вижда всички org-ове —
   по-тясна роля би искала права по таблица.
3. **Частни хранилища без GitHub App.** Токенът на профила стига за клонирането (D-918); за PR и webhooks към частно
   хранилище трябва GitHub App (docs/setup/github-apps.md). С истински токен не е пробвано [НП].
4. **Онлайн няма** вход в CLI абонамент, терминал на хоста, локални папки, системни задачи и глас на живо (D-908) —
   те остават на десктопа.
5. **Vercel и Supabase са създадени (5.12.2026), но без тайните:** build-ът минава с pnpm 12, 68/68 миграции в
   Supabase (D-925 махна `nosuperuser`, който там не минава), `/login` → 200. Остават тайните, които въвежда Симо, и
   [НП]: вход на `mandat_web.<ref>` през transaction pooler-а и `SET LOCAL ROLE` там (`docs/hosting-vercel.md`, края). Истинският IP на клиента зад rootless Docker (вариантът с един VPS) — също [НП].
6. **Изпращане на имейли** (потвърждение, забравена парола) не е включено: няма пощенска услуга.
7. Истински сървър, домейн и GitHub OAuth приложение не са пробвани — те са на Симо (списъкът по-долу).

## Какво трябва да направи Симо

### Път с Vercel (избран, D-924; подробно `docs/hosting-vercel.md`)

1. **Supabase:** нов проект (напр. `eu-central-1`); паролата на базата в мениджър на пароли; от **Connect** — хостът на
   pooler-а (session 5432 и transaction 6543).
2. **VPS с Docker** (за worker-а, проксито и търсачката; Vercel няма Docker): Ubuntu 24.04, ≥ 4 vCPU / 8 GB, rootless
   Docker, ufw само 22. Кодът и `pnpm mandat images build`.
3. **Тайните** (`openssl rand`): `BETTER_AUTH_SECRET`, `MANDAT_KEK` (един и същ на Vercel и на VPS-а),
   `MANDAT_WEB_DB_PASSWORD`, `MANDAT_WORKER_DB_PASSWORD`, `MANDAT_RUNNER_JWT_SECRET`, `MANDAT_SEARXNG_SECRET`.
4. **VPS:** `~/harnova-worker.env` по таблицата в `docs/hosting-vercel.md`, т. 3, после
   `docker compose -p harnova-worker --env-file ~/harnova-worker.env -f deploy/docker-compose.worker.yml up -d --build`
   (миграциите отиват в Supabase и ролите `mandat_web`/`mandat_worker` получават вход).
5. **Vercel:** проект от хранилището, Root Directory `apps/web`, променливите от `docs/hosting-vercel.md`, т. 4
   (`MANDAT_DB_URL` е `mandat_web` през transaction pooler-а; `ENABLE_EXPERIMENTAL_COREPACK=1`). За GitHub вход —
   OAuth приложение с Callback към адреса на Vercel.
6. **Проверка:** `/login` → 200, профил → API ключ → проект по адрес (worker-ът го клонира) → задача; 11 грешни входа →
   429. Петте [НП] точки в края на `docs/hosting-vercel.md` се виждат тук.
7. **Сливане:** прегледай клона `web-online` и го слей в `main`, когато решиш.

### Път с един VPS (D-912; `docs/hosting.md`)

1. **Хостинг акаунт и плащане:** VPS с Ubuntu 24.04, ≥ 4 vCPU / 8 GB / 80 GB (напр. Hetzner CX32; цената провери при наемане).
   Добави своя SSH ключ.
2. **Домейн:** купи (или ползвай поддомейн) и сложи `A` запис към IP-то на VPS-а.
3. **GitHub OAuth приложение** (по избор, за „Влез с GitHub“): https://github.com/settings/applications/new —
   Homepage `https://<домейн>`, Callback `https://<домейн>/api/online-auth/callback/github`. Запиши Client ID и secret.
4. **Сървърът:** потребител `mandat`, rootless Docker с `"userland-proxy": false` (за истинския IP на клиента),
   ufw 22/80/443 (`docs/hosting.md`, т. 1 и 1.5).
5. **Кодът и образите на VPS-а:** `git clone`, `pnpm install --frozen-lockfile && pnpm build`,
   `pnpm mandat images build` (тагът на проксито → `MANDAT_LLM_PROXY_IMAGE`).
6. **Тайните** (на VPS-а, `openssl rand`, пазят се в мениджър на пароли): `BETTER_AUTH_SECRET`, `MANDAT_KEK`,
   `MANDAT_PG_PASSWORD`, `MANDAT_WEB_DB_PASSWORD`, `MANDAT_WORKER_DB_PASSWORD`, `MANDAT_RUNNER_JWT_SECRET`,
   `MANDAT_SEARXNG_SECRET` и GitHub двойката. `ANTHROPIC_API_KEY` вече **не е нужен** — всеки профил плаща със своя ключ; сложи го само ако искаш
   резерва (`MANDAT_PROXY_OPERATOR_FALLBACK=1`). Ако пред сървъра има CDN — неговите адреси в
   `MANDAT_TRUSTED_PROXIES`. Във файл извън хранилището с права 600 (`docs/hosting.md`, т. 5).
7. **Деплой (бутонът):**
   `docker compose -p harnova-online --env-file ~/harnova-online.env -f deploy/docker-compose.online.yml up -d --build`
8. **Проверка:** `migrations up to date`, `https://<домейн>/login` → 200, `ss -ltn` само 22/80/443, после профил →
   „Код за одобрения“ → API ключ → проект по адрес (`docs/hosting.md`, т. 7). После: задача, проучване и разговор с
   ключа на профила (в конзолата на Anthropic разходът е по ключа на профила, не по твой), опит за вход с грешна
   парола от два различни адреса (броят се поотделно) и частно хранилище с fine-grained токен само за четене.
9. **Сливане:** прегледай клона `web-online` и го слей в `main`, когато решиш (кодерът не качва и не слива).
