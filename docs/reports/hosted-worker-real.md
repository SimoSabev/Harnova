# Хостнатият worker пуска истински задачи (D-1040…D-1045, 7.12.2026)

## Какво беше счупено

На 7.12 вдигнах `deploy/docker-compose.online.yml` локално. Worker-ът в контейнер тръгваше, записваше се и пращаше
удари, но истинска задача не можеше да мине. Причините бяха три и всяка сама стига да я спре:

1. **Таговете на образите.** `imageTags(repoRoot)` хешира изходните файлове на пакетите. В образа на worker-а ги
   няма, там е само изходът на `pnpm deploy`. Резултат: ENOENT `/opt/packages/egress-gate/package.json`
   (`mandat doctor` в контейнера).
2. **Bind mount-овете.** Гейтът, `sandbox-exec` и research/ui монтират пътища от `MANDAT_HOME` (именуван том в
   контейнера) или от кода в образа. Docker демонът търси тези пътища на хоста и монтира празни папки.
3. **Сокетът.** Worker-ът е uid 1001, сокетът е root 660, отговорът е permission denied. При rootless Docker само
   uid 0 в контейнера съвпада със собственика на сокета.

Досегашният e2e (`online-stack.docker.test.ts`) ползва фалшиво пускане без пясъчник. Затова не хвана нито една
от трите.

## Какво промених

- **Worker-ът тича на хоста** като systemd услуга на потребителя (`harnova-worker`), от чекаута, с rootless
  Docker-а на същия потребител (D-1040). Така образите, пътищата и сокетът са на хоста и трите проблема изчезват
  наведнъж. Пътят е същият, по който `mandat local` вече пуска истински задачи. Изолация почти не губим: контейнер
  със Docker сокета и без това командва хоста.
- **В compose остават** llm-proxy, research и migrate. При един сървър остават още Postgres, уебът, Caddy и новият
  `runner-api`. Проксито, research и Postgres слушат само на `127.0.0.1`. Тайната на проксито е файл в
  `MANDAT_HOME` (600), а проксито тича като собственика ѝ, както при `mandat proxy start`.
- **`runner-api`** (D-1041) е `mandat worker` с роля `api`. Той поема webhooks и runner протокола зад Caddy, без
  задачи, без Docker сокет, без KEK.
- **`deploy/worker/deploy.sh`** вече прави и: `~/.mandat` и тайната на проксито, средата на worker-а и
  systemd услугата. `--stack online` е за един сървър, `--stack vercel` (по подразбиране) е за VPS-а при Vercel и
  Supabase.
- **`deploy/worker/worker-env.sh`** (D-1042) взима от env файла на оператора само имената на worker-а. Паролата на
  собственика на базата, тайните на уеба и ключовете на доставчиците не влизат.
- **`MANDAT_GATE_LLM_PROXY`** (D-1043) е друго име на проксито за гейтовете. Трябва, когато на машината има втори
  стек. На твоя Mac десктоп приложението вече има `mandat-llm-proxy` в същата Docker мрежа.
- **`deploy/online/try-local.sh`** (D-1045) вдига целия стек с истински worker на Mac или Linux.
- **Нов фалшив агент `fake:proxy-fix`**: прави един истински модел-повик през гейта, чака 20 s и прави честната
  поправка.

## Доказателства

- `apps/worker/src/online/hosted-worker-real.docker.test.ts` (D-1044) **минава, 95 s.** Какво е истинско в теста:
  - Postgres от `migrate.sh`;
  - проксито от `deploy/docker-compose.worker.yml` в org режим;
  - два процеса `mandat worker` със средата от `worker-env.sh`;
  - пясъчникът, гейтът и фикстурата shop.

  Фалшиви са само агентът и Anthropic API (upstream, който записва ключа). Сценарият: A взема задачата, агентът
  вика модела, A получава `kill -9`. B я поема след 45 s като опит 2 и стига до **VERIFIED**. В дневника има един
  `task_retry` с A. Upstream-ът е видял само ключа на организацията, а ключът не е в нито един файл на пусканията.
  B спира чисто със SIGTERM.
- Unit тестове: `scripts/online-compose.test.ts`, `scripts/online-resilience.test.ts`,
  `scripts/worker-deploy.test.ts` (worker-env.sh, `--stack online`, `try-local.sh init`), `packages/verify/src/host.test.ts`.
- Проба на този Mac: виж „Проба на Mac-а на 7.12“ по-долу.

## Как да го пробваш на своя Mac, стъпка по стъпка

Трябват Docker Desktop (пуснат), Node 24.22.0, pnpm 12.14.0. Десктоп приложението може да си работи успоредно:
пробата има своя папка (`~/.harnova-try`), свои портове и свое име на проксито.

1. Кодът:

   ```bash
   pnpm install --frozen-lockfile && pnpm build
   ```

2. Тайните на пробата (случайни стойности във `~/.config/harnova/try.env`, права 600, не се печатат):

   ```bash
   deploy/online/try-local.sh init
   ```

   Ако порт 3100 е зает (например от стара проба): `deploy/online/try-local.sh init --port 3300`.

3. Стекът: образите на пясъчника, Postgres, миграциите, уебът, runner-api, проксито, research. Първия път отнема
   няколко минути.

   ```bash
   deploy/online/try-local.sh up
   ```

4. Worker-ът, в отделен терминал (Ctrl-C го спира чисто):

   ```bash
   deploy/online/try-local.sh worker
   ```

5. В браузъра отвори `http://127.0.0.1:3100/login?mode=signup` и направи профил.
6. Отвори `http://127.0.0.1:3100/status`. Трябва да видиш един worker „на линия“ и проксито „работи“.
7. Добави проект с публичен адрес от GitHub. Worker-ът го клонира в `~/.harnova-try`.
8. Създай задача. Изпълнители:
   - **„демо“ (`fake:honest-fix`)** работи без ключ: прави фиксирана промяна в истинския пясъчник и получава
     истинска присъда.
   - **Claude** иска твой ключ в Настройки → „API ключове“. Ключът се запечатва в твоята org и стига само до
     проксито.
9. Поемане при смърт на worker (D-940): пусни втори worker в трети терминал:

   ```bash
   deploy/online/try-local.sh worker --host mac-2
   ```

   Създай задача. Когато тръгне, убий worker-а, който я е взел (`kill -9` на процеса му; Ctrl-C го спира чисто и
   задачата се връща веднага). След около 45 s другият я поема. В `/status` убитият вече не е на линия.
10. Състояние и спиране:

    ```bash
    deploy/online/try-local.sh status
    ```
    ```bash
    deploy/online/try-local.sh down
    ```

    `down` пази данните в томовете на Docker. Пълно изтриване:
    `docker compose -p harnova-try -f deploy/docker-compose.online.yml -f deploy/docker-compose.online-try.yml down -v`
    и `rm -rf ~/.harnova-try`.

Вече пусната проба (например `harnova-online-main` с файла с тайни на облачната сесия) се надгражда със същия
скрипт:

```bash
deploy/online/try-local.sh --env <файл с тайните> --project harnova-online-main up
```

Старият контейнер `worker` и `proxy-init` се махат сами (`--remove-orphans`).

## Проба на Mac-а на 7.12

Надградих вече пуснатата проба `harnova-online-main` (уеб на `http://127.0.0.1:3200`) с
`try-local.sh --project harnova-online-main up`. Старият контейнер `worker` изчезна, а Postgres, уебът,
`runner-api`, проксито и research станаха здрави. После пуснах `try-local.sh worker` на хоста.

- **`/status`** показа: „Everything works“, 1 worker на линия (`Simeons-MacBook-Pro`, storage
  `harnova-online-main`), проксито достъпно за 1 worker, базата отговаря.
- **„Добави проект“ в уеба** (`github.com/sindresorhus/escape-string-regexp`) работи. Worker-ът на хоста клонира
  проекта за секунди (`[projects] answered …`).
- **Задача през уеба** (`POST /api/tasks` от влезлия профил, демо агентът `fake:honest-fix`, който не иска ключ).
  Worker-ът на хоста я взе (`claimed_by` = неговото id) и я затвори като BLOCKED `policy_missing`: новият проект
  още няма одобрено описание. В уеба задачата стои под проекта като спряна на „Sandbox“.
  **Защо не стигна до пясъчника:** онлайн уебът пуска задачи само след разговор с модел. Описанието на нов проект
  се одобрява след интервю с модел и код за одобрения (D-924). И двете искат истински ключ, а в пробата ключ няма
  и аз не ползвам такъв. Затова задачата е създадена направо през `/api/tasks`, а не от полето за писане.
  Истинският пясъчник по хостнатия път е доказан от e2e теста по-горе (VERIFIED).
- **Спиране със SIGTERM:** worker-ът излезе с 0, а редът му е `stopped`.

С твой ключ в Настройки → „API ключове“ пълният път през полето за писане е: разговор → „Започни работа“ →
интервю за проекта → одобрение с код → задачата върви в пясъчника. Това е следващата ти ръчна проба.

Забелязах и още нещо в уеба: задача, спряна с `policy_missing` (пясъчникът изобщо не е пускан), се показва като
„Failed“ с текст „The check rejected the change“. Това подвежда. Оставям го за отделна поправка.

## [НП] — непроверено

- **Истински VPS с rootless Docker и systemd.** `deploy.sh` е проверен до `--check` (unit тестове с фалшив
  `docker`). Пълният път (build, compose, `systemctl --user`, `loginctl enable-linger`) не е пускан на сървър.
  Спайк: един свеж Debian/Ubuntu VPS по `docs/hosting.md`, т. 1–6.
- **Портове на `127.0.0.1` под rootless Docker.** По документацията rootlesskit ги препраща от хоста, но не съм
  го пробвал на сървър.
- **Webhooks и runner протоколът през `runner-api` зад Caddy** при един сървър. Ролята `api` е тествана досега
  (D-700), но новата услуга в `online.yml` не е вдигана с Caddy и TLS.
- **Истински агент (Claude Code) с истински ключ** по хостнатия път. Тестът и пробата ползват фалшиви агенти,
  защото в пробата няма ключ.
- **Сираците на убит worker.** При `kill -9` контейнерите на пускането му остават, докато агентът свърши сам. Тестът
  ги чисти, но на сървър ги чисти само общото метене (`packages/sandbox/src/sweep.ts`) на следващо пускане. Не съм
  проверил дали то хваща точно този случай.
