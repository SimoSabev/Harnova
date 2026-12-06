# Хостинг за онлайн Harnova — проучване (6.12.2026, D-1000…D-1006)

Цел: НОИТ 2027, категория „Разпределени приложения“. Трябва да работи винаги, да се отваря лесно и да расте с още
worker-и. Само проучване: нищо не е купено и нищо не е деплойнато.

Цените са от сайтовете на доставчиците на 6.12.2026, освен където пише друго. Без ДДС, освен ако е отбелязано.
[НП] = непроверено от първоизточник (трета страна, страницата не се зареди, или е по памет). Курс за сметките:
1 $ ≈ 0,86 € [НП].

## 0. Какво трябва да върви

| Част | Нужда | Днес |
|---|---|---|
| Уеб | Next.js 16 в режим `online` (в кода е Next, не SvelteKit: `apps/web/package.json`), Node 24 | Vercel, `fra1`, клон `web-online` |
| База | Postgres с RLS по org, Better Auth | Supabase free, `eu-central-1` |
| Worker | Docker на хоста (rootless), `llm-proxy`, SearXNG; 2–4 vCPU, 4–8 GB RAM, 40+ GB диск | няма VPS |

Важно от кода (`web-online`):
- Worker-ите взимат задачи с `for update skip locked` (`apps/worker/src/online/coordination.ts`, `claimNext`). Значи
  N worker-а върху една база работят без координатор. Мащабът е „добави VPS“.
- Worker-ът не слуша навън (`deploy/docker-compose.worker.yml`). Не му трябват домейн, TLS и отворени портове.
- Разговорите имат heartbeat (2 мин → „the worker stopped“). Задачите нямат: задача, взета от умрял worker, остава
  в живо състояние. Това е пропуск за мащаба (виж т. 4 и D-1006).

## 1. Цени и възможности

### 1.1 Worker (VPS с Docker)

| Доставчик / план | vCPU / RAM / диск | €/мес | Трафик | Бекъп | Nested virt (KVM) | ЕС | Източник |
|---|---|---|---|---|---|---|---|
| **OVH VPS-2** (гама „VPS 2027“) | 4 / 8 GB / 75 GB NVMe | **7,21** | неограничен, 1 Gbps | дневен, включен | не е споменат [НП] | да (локации [НП]) | [ovhcloud.com/en-ie/vps](https://www.ovhcloud.com/en-ie/vps/) |
| OVH VPS-3 | 6 / 12 GB / 100 GB | 10,40 | неограничен, 2 Gbps | дневен, включен | [НП] | да | същият |
| OVH VPS-1 | 2 / 4 GB / 40 GB | 3,81 | неограничен | дневен | [НП] | да | същият |
| Hetzner CX33 (x86, cost-optimized) | 4 / 8 GB / 80 GB | 8,99 (вкл. IPv4) | 20 TB | от 1,098 €/мес | **не** [НП: общност, не официално] | DE, FI | [hetzner.com/cloud/cost-optimized](https://www.hetzner.com/cloud/cost-optimized) |
| Hetzner CAX21 (ARM) | 4 / 8 GB / 80 GB | 10,99 | 20 TB | същото | не | DE, FI | същият |
| Hetzner CPX32 (x86, regular) | 4 / 8 GB / 160 GB | 30,49 HEL / 35,99 NBG | 20 TB | същото | не | DE, FI | [hetzner.com/cloud/regular-performance](https://www.hetzner.com/cloud/regular-performance/) |
| netcup VPS 1000 G12.5 | 4 / 8 GB / 128 GB | ~14,50 при 12 мес. (16,68 с ДДС) [НП: двете цифри не се връзват] | включен | snapshots | **не** (SVM изключен) | DE, AT | [netcup.com/en/server/vps](https://www.netcup.com/en/server/vps), [FAQ](https://www.netcup.com/en/helpcenter/faq) |
| netcup RS 1000 G12.5 (dedicated ядра) | 4 / 8 GB / 128 GB | ~21,73 при 12 мес. | [НП] | — | не | DE, AT | [netcup.com/en/server/root-server](https://www.netcup.com/en/server/root-server) |
| Contabo Cloud VPS 8 | 8 / 24 GB / 150 GB NVMe | ~11,20–14,00 при 24 мес. [НП: ДДС неясен] | „неограничен*“, 600 Mbit/s | snapshots | [НП] | DE | [contabo.com/en/vps](https://contabo.com/en/vps/) |
| Scaleway DEV1-L | 4 / 8 GB | ~31,27 | [НП] | платен | [НП] | FR, NL, PL | [scaleway.com/en/pricing/virtual-instances](https://www.scaleway.com/en/pricing/virtual-instances/) |
| DigitalOcean Basic 4 GB | 2 / 4 GB | ~$24 ≈ 20,6 [НП] | 4 TB | +20 % | да (по блог) [НП] | FRA, AMS | [трета страна](https://www.fluence.network/blog/digitalocean-droplets-vs-fluence/) |
| Vultr Regular 4 GB | 2 / 4 GB / 80 GB | ~$20 ≈ 17,2 [НП] | 3 TB | платен | [НП] | FRA, AMS | [трета страна](https://tech-insider.org/hetzner-cloud-vs-digitalocean-vultr-linode-4gb-pricing-2026/) |
| Akamai (Linode) 8 GB | 4 / 8 GB | ~$36–40 ≈ 31–34 [НП] | [НП] | платен | не (общност) | FRA, AMS | [трета страна](https://tech-insider.org/hetzner-cloud-vs-digitalocean-vultr-linode-4gb-pricing-2026/), [Linode Q&A](https://www.linode.com/community/questions/19459) |
| Oracle Always Free A1 (ARM) | до 2 OCPU / 12 GB общо (от 15.6.2026) | 0 | 10 TB [НП] | — | не | Франкфурт и др. | [InfoQ, 07.2026](https://www.infoq.com/news/2026/07/oracle-cloud-free-tier-limits/) [НП: docs.oracle.com не е отворен] |
| Fly.io | Firecracker microVM | по машина [НП] | платен | volume snapshots | не | FRA, AMS | [общност: Docker daemon върви](https://community.fly.io/t/does-fly-io-support-privileged-containers/15848) [НП] |
| Railway | контейнер | по употреба | — | — | — | да | [без privileged, без Docker daemon](https://station.railway.com/feedback/docker-in-docker-d07c4730) [НП] |
| Render | контейнер | — | — | — | — | FRA | [без privileged](https://community.render.com/t/run-docker-container-in-privileged-mode/1814) |
| Koyeb | контейнер | — | — | — | — | FRA | [само compose-стил DinD](https://feedback.koyeb.com/feature-requests/p/docker-inside-docker) [НП] |

Критично за Hetzner. На 6.12.2026 **всички** cost-optimized планове (CX23…CX53, CAX11…CAX41) пишат „This product is
currently unavailable“ ([страницата](https://www.hetzner.com/cloud/cost-optimized)). Недостигът на хардуер е от юни
2026 ([статус, инцидент от 26.6.2026](https://pulsetic.com/status/hetzner/incidents/3687/) [НП: агрегатор]). Цените
скочиха два пъти през 2026: 1.4 и 15.6 (CX23 2,99 → 3,99 → 5,49 без IPv4; CPX22 7,99 → 19,49)
([Northflank](https://northflank.com/blog/hetzner-cloud-server-price-increases), [Better Stack](https://betterstack.com/community/guides/web-servers/hetzner-cloud-review/) [НП: трети страни]).
Поръчваемият x86 у Hetzner (CPX32) е ~4–5 пъти по-скъп от OVH VPS-2. Hetzner вече не е „най-евтиното“.

Fly, Railway, Render, Koyeb: отпадат за worker-а. Пясъчникът иска Docker на хоста с нашите флагове
(SANDBOX_HARDENING, правило 7). Railway и Render нямат Docker daemon. Fly пуска daemon в microVM, но плащаш по
машина и губиш rootless модела на `docs/setup/vps.md`. Същото решение като D-912.

### 1.2 Nested virtualization: трябва ли?

Не за олимпиадата. Пясъчникът днес е Docker (runc) с SANDBOX_HARDENING. gVisor (`runsc`) не иска KVM: платформата
по подразбиране systrap работи в обикновена VM ([gvisor.dev, платформи](https://gvisor.dev/docs/architecture_guide/platforms/) [НП: не е отворена днес]).
KVM трябва само за Firecracker и Docker Sandboxes (`sbx`) — D-706 вече го отбеляза. Евтините VPS (Hetzner Cloud,
netcup, вероятно OVH VPS) нямат `/dev/kvm`. Ако някога потрябва microVM: dedicated сървър (Hetzner Server Auction,
без такса за настройка, [FAQ](https://docs.hetzner.com/robot/general/server-auction-faqs)) или OVH bare metal.

### 1.3 ARM или x86

Образите в `docker/` вървят и на arm64: `sandbox`, `sandbox-go`, `sandbox-rust` имат клон `TARGETARCH` с отделни
хешове за amd64 и arm64 (Claude Code, Codex, Copilot, Cursor, bun, Go, Rust). Базите (`node:24.22.0-bookworm-slim`,
`mcr.microsoft.com/playwright:v1.63.0-noble`, `searxng/searxng`) се строят на Mac-а на Симо, който е arm64
(`uname -m` → `arm64`). [НП: пълен `pnpm mandat images build` на Linux arm64 сървър не е пускан.]

Въпреки това worker-ът да е **x86**. Агентът пуска чужди хранилища: `npm install`, `pip install`, Playwright. Част от
пакетите нямат arm64 бинарни файлове и се компилират бавно или падат. Скритите тестове трябва да дават същото като
у потребителя (почти винаги x86 CI). ARM е само резерва (Hetzner CAX, Oracle A1).

### 1.4 База

| Вариант | Цена | Спиране | Бекъп | Източник |
|---|---|---|---|---|
| Supabase Free | 0 | пауза след ~седмица ниска активност; имейл седмица преди | няма (само свой `pg_dump`) | [docs: pausing](https://supabase.com/docs/guides/platform/free-project-pausing), [pricing](https://supabase.com/pricing) |
| Supabase Pro | $25/мес ≈ 21,5 € (с кредит за compute) | не спира | дневен, 7 дни | [supabase.com/pricing](https://supabase.com/pricing) |
| Neon Free | 0; 100 CU-ч/мес на проект, 1 GB | заспива след 5 мин | история на клонове | [neon.com/docs/introduction/limits](https://neon.com/docs/introduction/limits) |
| Neon Launch | $0,106/CU-ч + $0,35/GB-мес | заспива | да | същият |
| Postgres на VPS | 0 отгоре | зависи от теб | свой `pg_dump` + snapshot | `docs/hosting.md` |

Neon е капан за нас: worker-ите питат базата постоянно, значи тя никога не заспива. 0,25 CU × 730 ч = 182 CU-ч
> 100 безплатни; на Launch това е ~$19/мес — почти колкото Supabase Pro, без неговите бекъпи.
Supabase Free всъщност не спира, докато worker-ът работи: всеки цикъл е заявка към базата. Спира, ако worker-ът
падне за седмица. Затова: мониторинг на worker-а (т. 4) и собствен нощен `pg_dump`.

### 1.5 Уеб

| Вариант | Цена | Условие / риск | Източник |
|---|---|---|---|
| Vercel Hobby | 0 | **само лично, некомерсиално ползване**; функции до 60 s | [условия](https://vercel.com/terms), [fair use](https://vercel.com/docs/limits/fair-use-guidelines), [Hobby](https://vercel.com/docs/plans/hobby) |
| Vercel Pro | $20/мес на член [НП] | комерсиално | [vercel.com/pricing](https://vercel.com/pricing) [НП] |
| Cloudflare Workers/Pages | 0 на старт | Next.js през OpenNext, не е пробвано; `pg` от Workers иска Hyperdrive [НП] | — |
| Същият VPS зад Caddy | 0 отгоре | един сървър = една точка на отказ; TLS сам | `docs/hosting.md` (D-912) |

Ученически проект за олимпиада без плащания е некомерсиален. Vercel Hobby става. Ако Harnova почне да взима пари,
уебът минава на Vercel Pro или на VPS зад Caddy (`deploy/docker-compose.online.yml` вече го може).

## 2. Домейн

| Регистратор | .com | .dev | .app | .eu | .bg | Източник |
|---|---|---|---|---|---|---|
| Porkbun (USD, вкл. такси) | 11,81 / 11,81 | 8,75 / 12,87 | 8,75 / 14,93 | 5,88 / 5,88 | няма | [porkbun.com/products/domains](https://porkbun.com/products/domains) |
| Cloudflare Registrar | на себестойност, ~$10,4–11 [НП] | на себестойност [НП] | на себестойност [НП] | [НП] | няма [НП] | [cloudflare.com/products/registrar](https://www.cloudflare.com/products/registrar/) |
| Namecheap | [НП: 403 за автоматичен достъп] | | | | | — |
| .bg (Регистър.БГ / препродавачи) | | | | | ~29,60 €/г при Jump.bg, до 140 € другаде [НП: register.bg не се зареди] | [jump.bg](https://www.jump.bg/en/blog/how-much-does-a-domain-name-cost-en) |

Формат: първа година / подновяване. .bg е 3–5 пъти по-скъп и не дава нищо за журито. .dev и .app са в HSTS preload
(само HTTPS) — за нас е плюс. Подновяването е реалната цена, не промоцията.

DNS: безплатният DNS на Cloudflare или този на регистратора. Записи: `CNAME`/`A` към Vercel за уеба. Worker-ите нямат
записи (нищо не слуша). TLS: Vercel издава сертификата сам. При вариант „всичко на VPS“ го взима Caddy от Let's Encrypt.

Избор: **`harnova.dev`** при Porkbun или Cloudflare (~11 €/г от втората година) [НП: свободен ли е]. Ако е зает или
трябва да е най-евтино: `harnova.eu` (~5 €/г, Симо е в ЕС).

## 3. Три варианта

### А. Минимум за олимпиадата (~9 €/мес)

| Част | Избор | €/мес |
|---|---|---|
| Уеб | Vercel Hobby, `fra1` | 0 |
| База | Supabase Free, `eu-central-1` + нощен `pg_dump` към worker-а | 0 |
| Worker | 1 × OVH VPS-2 (4 vCPU / 8 GB / 75 GB), x86 | 7,21 |
| Домейн | `.dev` ~$12,87/г | ~0,92 |
| Мониторинг | UptimeRobot Free + Healthchecks.io Free | 0 |
| **Общо** | | **~8,1 без ДДС, ~9,7 с 20 % ДДС** |

Рискове: един worker — падне ли, задачите чакат. Supabase Free без бекъп от доставчика. 75 GB диск: образите
(браузърът 3,6 GB + пясъчниците) и огледалата на хранилищата се събират, но чисти `docker image prune` всяка седмица.

### Б. Препоръчан (2 worker-а, надежден) (~37 €/мес)

| Част | Избор | €/мес |
|---|---|---|
| Уеб | Vercel Hobby | 0 |
| База | Supabase Pro (не спира, дневен бекъп 7 дни) + свой нощен `pg_dump` извън Supabase | ~21,5 |
| Worker | 2 × OVH VPS-2, в два различни центъра [НП: кои са налични] | 14,42 |
| Домейн | `.dev` | ~0,92 |
| Мониторинг | UptimeRobot Free + Healthchecks.io Free | 0 |
| **Общо** | | **~36,8 без ДДС, ~44 с ДДС** |

Евтин подвариант: Supabase Pro само в месеца на състезанието, иначе Free + `pg_dump` → ~15,3 €/мес извън него.

### В. Мащаб (N worker-а)

`цена ≈ 7,21 × N + 21,5 (Supabase Pro) + 0,92 (+ ~17 за Vercel Pro при комерсиално ползване)`

| N | €/мес без ДДС (Hobby) | с Vercel Pro |
|---|---|---|
| 3 | 44,0 | ~61 |
| 5 | 58,5 | ~75 |
| 10 | 94,5 | ~111 |

Над ~5 worker-а: Supabase compute add-on, ако връзките стигнат лимита на pooler-а [НП]. По-тежки задачи: OVH VPS-3
(6 / 12 GB, 10,40 €) вместо повече малки.

### Рискове, честно

| Риск | Какво става | Мярка |
|---|---|---|
| Supabase Free пауза | след ~седмица без заявки проектът спира; уебът дава грешка | worker-ът пита базата постоянно; Healthchecks.io вика, ако worker-ът мълчи; Pro преди НОИТ |
| Vercel Hobby | само некомерсиално; Vercel решава „по свое усмотрение“ | без плащания в Harnova; резерва: уебът на VPS зад Caddy (D-912), готов compose |
| Hetzner недостиг | евтините планове не се поръчват от юни 2026 | OVH като основен; Hetzner CX33 само ако се върне |
| Oracle Always Free | лимитът падна наполовина без обявяване (15.6.2026); празни машини се прибират; ARM | не за основен worker; най-много резерва |
| Contabo | евтино и голямо, но оферта за 24 мес. и слаба слава за споделен CPU [НП] | резерва за тежък worker, не основен |
| Умрял worker с взета задача | задачата стои в `RUNNING`/`CONTRACTED` | D-1006: heartbeat за задачите (код, отделна задача) |
| Бекъп само при същия доставчик | загуба на акаунт = загуба на всичко | нощен `pg_dump` към worker-а + седмично копие извън OVH |

## 4. Как да не спира

- **Рестарт.** Услугите в `deploy/docker-compose.worker.yml` вече са `restart: unless-stopped`. Rootless Docker като
  user-service с `loginctl enable-linger mandat` (`docs/hosting.md`, т. 1) тръгва след рестарт на машината.
- **Мониторинг на уеба.** UptimeRobot Free: 50 монитора, на 5 мин, разрешено и комерсиално
  ([uptimerobot.com/pricing](https://uptimerobot.com/pricing/)). Монитор на `/login` и на път, който пипа базата.
- **Мониторинг на worker-ите.** Нищо не слуша навън, затова worker-ът сам вика навън (heartbeat). Healthchecks.io
  Hobbyist: 20 проверки безплатно ([healthchecks.io/pricing](https://healthchecks.io/pricing/)). По една на worker
  (cron на 5 мин: `curl` само ако `docker compose ps` е здрав) и една за нощния бекъп. Better Stack Free е „за лични
  проекти“, 10 монитора ([betterstack.com/pricing](https://betterstack.com/pricing)) — резерва.
- **Бекъп на базата.** Нощен `pg_dump` през session pooler-а, `gzip`, пази 14 дни на worker-а. Седмично копие извън
  OVH (Cloudflare R2 free tier или машината на Симо) [НП: R2 лимити]. Веднъж месечно проба: `pg_restore` в празна база.
- **Паднал worker.** С два worker-а другият продължава (SKIP LOCKED). Задачата на падналия остава взета, докато няма
  heartbeat за задачите (D-1006). Дотогава: ръчно я връщаш в опашката.
- **Обновяване.** По един worker наведнъж: другият поема новите задачи.

## 5. Препоръка

**Уеб на Vercel Hobby, база в Supabase (Pro поне за състезанието), два x86 worker-а OVH VPS-2 по 7,21 € и домейн
`harnova.dev` — около 37 €/мес, или ~9 €/мес с един worker и Supabase Free до олимпиадата.**

```mermaid
flowchart LR
  U[Потребител / жури] -->|HTTPS harnova.dev| V[Vercel Hobby<br/>Next.js online, fra1]
  V -->|transaction pooler :6543, RLS по org| DB[(Supabase Postgres<br/>eu-central-1)]
  subgraph W1[OVH VPS-2 #1 · rootless Docker]
    A1[worker] --> P1[llm-proxy<br/>единственият с ключ]
    A1 --> S1[SearXNG]
    A1 --> X1[пясъчници<br/>SANDBOX_HARDENING]
  end
  subgraph W2[OVH VPS-2 #2 · rootless Docker]
    A2[worker] --> P2[llm-proxy]
    A2 --> S2[SearXNG]
    A2 --> X2[пясъчници]
  end
  A1 -->|session pooler :5432<br/>SKIP LOCKED| DB
  A2 -->|session pooler :5432<br/>SKIP LOCKED| DB
  P1 --> LLM[Anthropic / OpenAI<br/>ключ на профила]
  P2 --> LLM
  A1 -. heartbeat .-> HC[Healthchecks.io]
  A2 -. heartbeat .-> HC
  UR[UptimeRobot] -. на 5 мин .-> V
  A1 -. нощен pg_dump .-> B[(бекъп извън OVH)]
```
