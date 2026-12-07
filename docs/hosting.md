# Хостинг на Harnova онлайн (D-919…D-924)

Онлайн вариантът е същият Harnova, но в браузъра: всеки си прави профил (имейл и парола или GitHub), вижда само своите
проекти, задачи, ключове и памет, а агентите работят в пясъчници на сървъра. Деплойва **Симо**; кодерът не регистрира,
не плаща и не публикува (AGENTS.md, правило 3).

## Какво се вдига

Един сървър с Docker и `deploy/docker-compose.online.yml` (D-923 — защо един VPS, а не Vercel/Railway/Render/Fly):

| Услуга | Какво прави | Мрежа |
|---|---|---|
| `caddy` | единствените отворени портове (443, и 80 за сертификата); TLS от Let's Encrypt | edge |
| `web` | Next.js в режим `online`: вход с Better Auth, лична org на всеки профил, ключовете запечатани с `MANDAT_KEK` | edge, db |
| `worker` | изпълнява задачите: агентите в пясъчници през **rootless** Docker на хоста (SANDBOX_HARDENING) | edge, db, internal, research |
| `llm-proxy` | единственият с истински ключ; агентът получава само `mdt_` токен | internal (без изход навън през edge) |
| `research` | SearXNG за проучване | research |
| `postgres` | базата; никога не е публикувана | db (вътрешна) |
| `migrate` | еднократно: shim + миграциите, всяка веднъж | db |

Уебът не пази нищо на диск: проект по адрес е заявка, която worker-ът клонира в своя `mandat-home` (D-932). Затова
уебът може да е и на Vercel, с базата в Supabase и worker-а на VPS: `docs/hosting-vercel.md` (D-935).

## 1. Сървър (VPS)

1. Наеми VPS: Ubuntu 24.04, поне 4 vCPU / 8 GB RAM / 80 GB диск (напр. Hetzner CX32). Добави своя SSH ключ.
2. Влез като root и направи потребител `mandat` с rootless Docker (docs/setup/vps.md):
   ```bash
   adduser --disabled-password mandat && loginctl enable-linger mandat
   ```
   ```bash
   apt-get update && apt-get install -y docker-ce docker-ce-rootless-extras uidmap git
   ```
   (Docker CE от https://docs.docker.com/engine/install/ubuntu/ — добави хранилището им по описанието там.)
3. Като `mandat`:
   ```bash
   dockerd-rootless-setuptool.sh install && systemctl --user enable --now docker
   ```
   Сокетът е `/run/user/$(id -u)/docker.sock` — това е `MANDAT_ROOTLESS_DOCKER_SOCK`.
   Работи с rootless Docker: в терминала на `mandat` сложи и `export DOCKER_HOST=unix:///run/user/$(id -u)/docker.sock`
   (в `~/.bashrc`), за да вървят `docker compose` и `images build` в същия демон.
4. Caddy слуша на 80 и 443, а rootless Docker по подразбиране не пуска портове под 1024. Като root (източник:
   https://docs.docker.com/engine/security/rootless/tips/, „Exposing privileged ports“, проверено 5.12.2026):
   ```bash
   setcap cap_net_bind_service=ep $(which rootlesskit)
   ```
   После като `mandat`:
   ```bash
   systemctl --user restart docker
   ```
5. Истинският адрес на посетителя (за ограничението на опитите за вход, D-928). Rootless Docker по подразбиране не
   предава адреса на клиента към публикуван порт — тогава Caddy вижда всички като един адрес и 10 грешни опита от
   когото и да е спират входа за всички за минута. Източник: https://docs.docker.com/engine/security/rootless/troubleshoot/
   („Networking errors“ → source IP, проверено 5.12.2026). Провери версията с `rootlesskit --version`. За RootlessKit
   v3.0 или по-нов, като `mandat`, в `~/.config/docker/daemon.json`:
   ```json
   { "userland-proxy": false }
   ```
   За по-стар RootlessKit — файл `~/.config/systemd/user/docker.service.d/override.conf`:
   ```ini
   [Service]
   Environment="DOCKERD_ROOTLESS_ROOTLESSKIT_NET=slirp4netns"
   Environment="DOCKERD_ROOTLESS_ROOTLESSKIT_PORT_DRIVER=slirp4netns"
   ```
   И в двата случая:
   ```bash
   systemctl --user daemon-reload && systemctl --user restart docker
   ```
   Мрежата в потребителски режим е по-бавна (същият източник); за един уеб сайт това не се усеща. Ако пред Caddy
   сложиш CDN, впиши диапазоните му в `MANDAT_TRUSTED_PROXIES` (само тях, не частни мрежи) — Caddy и уебът пропускат
   само техните стъпки от X-Forwarded-For.
6. Защитна стена (като root):
   ```bash
   ufw default deny incoming && ufw allow 22 && ufw allow 80 && ufw allow 443 && ufw enable
   ```

## 2. Домейн

1. Купи домейн (или поддомейн на свой), напр. `harnova.example.org`.
2. DNS: `A` запис `harnova.example.org` → IP на VPS-а (и `AAAA`, ако има IPv6). Изчакай да се разпространи:
   ```bash
   dig +short harnova.example.org
   ```
   Caddy сам взима сертификата при първото пускане.

## 3. GitHub вход (по избор)

Без него входът е само с имейл и парола. С него се появява бутон „Влез с GitHub“.

1. GitHub → Settings → Developer settings → OAuth Apps → New OAuth App
   (https://github.com/settings/applications/new).
2. Homepage URL: `https://harnova.example.org`
3. Authorization callback URL: `https://harnova.example.org/api/online-auth/callback/github`
   (точно това; тестът `routes.test.ts` го пази).
4. Запази Client ID → `MANDAT_AUTH_GITHUB_ID`, генерирай Client secret → `MANDAT_AUTH_GITHUB_SECRET`.

## 4. Кодът и образите на пясъчника

Като `mandat` на VPS-а (Node 24.22.0 и pnpm 12.14.0, напр. през nvm и corepack):

```bash
git clone https://github.com/SimoSabev/Harnova.git harnova && cd harnova
```
```bash
pnpm install --frozen-lockfile && pnpm build
```
```bash
DOCKER_HOST=unix:///run/user/$(id -u)/docker.sock pnpm mandat images build
```

Последната команда печата тага на проксито (`mandat-llm-proxy:v…`) — това е `MANDAT_LLM_PROXY_IMAGE`. Образите се
правят на сървъра и не се публикуват никъде.

## 5. Тайните

Генерират се на VPS-а, по веднъж. **Пази ги в мениджър на пароли**: без същия `MANDAT_KEK` запечатаните API ключове на
профилите не могат да се отворят; без същия `MANDAT_PG_PASSWORD` базата не пуска уеба.

```bash
openssl rand -base64 48   # BETTER_AUTH_SECRET (≥ 32 знака)
```
```bash
openssl rand -hex 32      # MANDAT_KEK (точно 64 hex знака)
```
```bash
openssl rand -hex 24      # MANDAT_PG_PASSWORD
```
```bash
openssl rand -hex 24      # MANDAT_WEB_DB_PASSWORD (входът на уеба в базата, не суперпотребител; D-926)
openssl rand -hex 24      # MANDAT_WORKER_DB_PASSWORD (входът на worker-а в базата, не суперпотребител; D-931)
```
```bash
openssl rand -hex 32      # MANDAT_RUNNER_JWT_SECRET
```
```bash
openssl rand -hex 24      # MANDAT_SEARXNG_SECRET
```

Сложи ги във файл **извън хранилището**, четим само от `mandat` (имената са в `.env.example`; стойности никога в git):

```bash
install -m 600 /dev/null ~/harnova-online.env && nano ~/harnova-online.env
```

Съдържание (по един ред `ИМЕ=стойност`):

| Име | Стойност |
|---|---|
| `MANDAT_DOMAIN` | `harnova.example.org` |
| `BETTER_AUTH_SECRET` | от `openssl rand -base64 48` |
| `MANDAT_KEK` | от `openssl rand -hex 32` |
| `MANDAT_PG_PASSWORD` | от `openssl rand -hex 24` |
| `MANDAT_WEB_DB_PASSWORD` | от `openssl rand -hex 24` (само hex — влиза в адреса на базата) |
| `MANDAT_WORKER_DB_PASSWORD` | от `openssl rand -hex 24` (само hex; worker-ът влиза като `mandat_worker`, D-931) |
| `MANDAT_RUNNER_JWT_SECRET` | от `openssl rand -hex 32` |
| `MANDAT_SEARXNG_SECRET` | от `openssl rand -hex 24` |
| `MANDAT_ROOTLESS_DOCKER_SOCK` | `/run/user/<uid на mandat>/docker.sock` |
| `MANDAT_LLM_PROXY_IMAGE` | тагът от `images build` |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | по избор: ключ на оператора, ползва се **само** с `MANDAT_PROXY_OPERATOR_FALLBACK=1` (D-925) |
| `MANDAT_PROXY_OPERATOR_FALLBACK` | по избор: `1` = профил без свой ключ плаща с ключа на оператора; иначе празно |
| `MANDAT_PROXY_OPENAI_PRICES` | по избор: цени на моделите на OpenAI (JSON); без тях OpenAI модели не се пускат |
| `MANDAT_TRUSTED_PROXIES` | по избор: диапазоните на CDN пред Caddy (D-928); без CDN — празно |
| `MANDAT_AUTH_GITHUB_ID`, `MANDAT_AUTH_GITHUB_SECRET` | от стъпка 3 (по избор) |

## 6. Пускане (бутонът за деплой)

Няма бутон в облака — деплоят е една команда на VPS-а, от папката `harnova`:

```bash
docker compose -p harnova-online --env-file ~/harnova-online.env -f deploy/docker-compose.online.yml up -d --build
```

Редът е сам: `postgres` → `migrate` (shim + миграциите) → `web` → `caddy`; `proxy-init` → `llm-proxy` → `worker`.

## 7. Проверка

```bash
docker compose -p harnova-online logs migrate | tail -1
```
→ `migrations up to date`.

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://harnova.example.org/login
```
→ `200`.

```bash
ss -ltn
```
→ слушат само 22, 80 и 443.

После в браузъра:
1. `https://harnova.example.org/login?mode=signup` → профил (парола ≥ 12 знака).
2. Настройки → „Код за одобрения“: добави ключа в приложение за кодове и потвърди с код (D-924). Без това не можеш да
   одобриш описанието на проект.
3. Настройки → „API ключове“: ключ за Anthropic или OpenAI (запечатва се в твоята org).
4. „Добави проект“ → публичен адрес в GitHub, GitLab, Codeberg или Bitbucket (D-922).
5. Втори профил в частен прозорец: не вижда нищо от първия.

## 8. Обновяване и архив

Обновяване (миграциите минават сами, всяка веднъж):

```bash
git pull && pnpm install --frozen-lockfile && pnpm build && docker compose -p harnova-online --env-file ~/harnova-online.env -f deploy/docker-compose.online.yml up -d --build
```

Архив на базата всяка нощ, възстановяване, втори worker, спиране без загубени задачи и външен монитор:
`docs/hosting-operations.md` (D-945…D-951).

```bash
docker compose -p harnova-online --env-file ~/harnova-online.env -f deploy/docker-compose.online.yml run --rm backup
```

## Локална проба (без сървър)

Само Postgres, миграциите и уеба, на `http://127.0.0.1:3100` (без TLS, без worker и прокси; без worker „Добави проект“
отговаря, че хранилището още се копира). Тайните са за пробата,
във файл в scratch папка, не в хранилището: `BETTER_AUTH_SECRET`, `MANDAT_KEK`, `MANDAT_PG_PASSWORD` и
`MANDAT_WEB_DB_PASSWORD` и `MANDAT_WORKER_DB_PASSWORD` (без тях `migrate` спира — уебът и worker-ът влизат като
`mandat_web` и `mandat_worker`, D-926, D-931):

```bash
docker compose -p harnova-online-try --env-file <файл с тайните> -f deploy/docker-compose.online.yml -f deploy/docker-compose.online-try.yml up -d --build postgres migrate web
```

Спиране и изтриване на пробата:

```bash
docker compose -p harnova-online-try -f deploy/docker-compose.online.yml -f deploy/docker-compose.online-try.yml down -v
```

## Граници днес (подробно: docs/reports/web-online.md)

- Всеки профил плаща със своя ключ (D-925, D-930): worker-ът дава ключовете на org-а на проксито преди всяко пускане,
  проучване и разговор. Търсенето през Exa (ако е включено) още е с ключа на оператора.
- Частни хранилища: клониране с GitHub токен на профила (D-929); PR и webhooks към частно хранилище искат GitHub App.
- CLI абонамент и локален модел онлайн: само чрез свързан компютър (D-1021…D-1027, docs/reports/connected-machine.md).
  Входът остава на компютъра на човека; сървърът не го държи.
- Онлайн няма: терминал на хоста, локални папки, системни задачи, глас на живо — те са на десктопа. Настройките ги
  крият.
- Ограничението на опитите за вход е в базата (D-933), общо за всички копия на уеба; адресът е истинският само след
  стъпка 1.5 (на Vercel — `x-vercel-forwarded-for`, D-934).
- Уебът и worker-ът влизат в базата като `mandat_web` и `mandat_worker` (D-926, D-931); суперпотребителят `postgres` е
  само в `postgres` и `migrate`.
