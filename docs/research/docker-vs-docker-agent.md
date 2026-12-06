# Docker или „docker agent“ — какво да ползва пясъчникът на Харнова (05.12.2026)

Въпрос на Симо: „виж дали вместо Docker не е по-ефективен docker agent“.
Кратък отговор: **оставаме на собствения пясъчник върху `docker run`.** „Docker agent“ е друго нещо — рамка за писане на
агенти (бившият cagent), а не по-силна кутия. Близкият продукт, който наистина е кутия, е **Docker Sandboxes (`sbx`)**.
Той е добър, но е затворен код, иска вход в Docker акаунт и маха половината от гаранциите, на които стои присъдата. Взимаме
само едно парче: отделяме „рънтайм“ зад сегашния интерфейс и първи добавяме gVisor (`runsc`) за Linux сървърите
(продължение на D-706). `sbx` и Apple `container` остават кандидати за по-късно, с ясни условия.

Всички външни факти са проверени на 05.12.2026, освен където пише друго. Непровереното е **[НП]**.
Документът не променя код и не е решение в `docs/decisions.md`. Решението е на Симо.

---

## 0. Два слоя, които лесно се бъркат

| Слой | Какво прави | Кой е при нас | Кой е при Docker |
| --- | --- | --- | --- |
| **Агент (рънтайм на агента)** | цикълът „модел → инструмент → модел“; чете файлове, пуска команди | непроменените CLI-и на доставчиците: Claude Code, Codex, Gemini CLI, Copilot, Cursor и др. (`packages/agents/src/*`) | **Docker Agent** (бивш cagent): агенти, описани в YAML |
| **Оркестратор** | задача → интервю → спец + скрити тестове → пускане → независима проверка → присъда → дневник | `apps/worker/src/run.ts`, `packages/verify`, `packages/core`, `packages/ledger` | няма аналог |
| **Пясъчник (граница на изолация)** | къде тече агентът и какво може да стигне | `packages/sandbox` + `egress-gate` + `llm-proxy`, всичко с `docker run` | **Docker Sandboxes (`sbx`)**: microVM с прокси на хоста |

Значи:
- **Docker Agent** би заменил *агента* (Claude Code и т.н.), не пясъчника. Сам по себе си той пуска инструментите на хоста;
  изолация получава само ако го пуснеш с `--sandbox`, а тогава кутията е `sbx`.
- **Docker Sandboxes** би заменил *пясъчника*, не агента и не оркестратора.
- **Да заменим оркестратора** с Docker Agent няма смисъл. Нашият оркестратор не е агент. Той е детерминиран код, който
  проверява агента отвън (D1–D12, хеш-верига). Ако присъдата мине в LLM цикъл, губим точно „независимата проверка“, която
  продаваме.

---

## 1. Какво има днес под това име (първични източници, 05.12.2026)

### 1.1 Docker Agent (бивш cagent)
- **Какво е:** рамка с отворен код за екипи от агенти. Всеки агент има модел, инструкции и набор инструменти (`filesystem`,
  `shell`, `mcp`), може да има `sub_agents`. Пуска се от терминала с произволен доставчик на модели.
  https://docs.docker.com/ai/docker-agent/
- **Име и версии:** „In Docker Desktop versions 4.49 through 4.62, this feature was called cagent“. Влиза в Docker
  Desktop 4.63+; има и отделен двоичен файл (Homebrew, Winget, GitHub releases). Същата страница.
- **Лиценз:** Apache-2.0. https://github.com/docker/docker-agent
- **Зрялост:** страницата не казва GA/бета **[НП]**.
- **Ключове:** обикновени env променливи (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_API_KEY`). Същата страница.
- **Изолация:** няма собствена. Режимът `--sandbox` „does not implement the sandbox or start a raw `docker run` container“.
  Той вика `sbx` (или стария плъгин `docker sandbox`). Без `--sandbox` инструментите текат на хоста (страницата го
  подразбира, не го казва изрично **[НП]**). https://docs.docker.com/ai/docker-agent/configuration/sandbox/
- **За нас:** това е още един агент, като Claude Code. Най-много може да е нов адаптер в `packages/agents`. Не решава нито
  един от проблемите ни с Docker.

### 1.2 Docker Sandboxes (`sbx`)
- **Какво е:** пуска агенти за код (Claude Code, Codex, Copilot и др.) в изолирана среда, локално или в облака на Docker.
  https://docs.docker.com/ai/sandboxes/
- **Изолация:** microVM със собствено ядро и собствен Docker Engine за всяка кутия. „Each sandbox gets its own kernel“.
  Docker е написал свой VMM върху Hypervisor.framework (macOS), Windows Hypervisor Platform и KVM (Linux). Firecracker
  отхвърлят, защото няма macOS/Windows. Блог от 16.04.2026:
  https://www.docker.com/blog/why-microvms-the-architecture-behind-docker-sandboxes/ ;
  https://docs.docker.com/ai/sandboxes/architecture/
- **Мрежа:** целият изходящ TCP минава през прокси на хоста, „deny-by-default“. UDP и ICMP са спрени. Правилата са по
  host (с wildcard и порт); могат да се стеснят по `--method`, `--path`, `--query`. За метод и път проксито трябва да
  разшифрова TLS. Предварителни нива: `allow-all`, `balanced`, `deny-all`.
  https://docs.docker.com/ai/sandboxes/security/ ; https://docs.docker.com/ai/governance/local/network-rules/
- **Ключове:** в кутията влиза само „sentinel“ стойност; проксито на хоста слага истинския ключ. Ключовете са в keychain-а
  на ОС (`sbx secret set`). OAuth за Claude Code, Codex, Cursor и Droid минава на хоста.
  https://docs.docker.com/ai/sandboxes/configuration/credentials/
  Как агентът да се насочи към *наш* `BASE_URL` (нашето прокси) — не е описано **[НП]**.
- **Файлове:** три режима: директно монтиране (агентът пише в работното дърво на хоста веднага), `--clone` (хранилището е
  само за четене, агентът работи в свое копие) и без монтиране. Предупреждение: в директен режим промени в `.git/hooks` не
  се виждат в `git diff`. В кутията агентът е root (sudo). https://docs.docker.com/ai/sandboxes/security/
- **Ресурси:** `sbx run --cpus`, `--memory` (по подразбиране 50% от паметта на хоста, 512 MiB–32 GiB), `--template`
  (собствен образ), `--kit` (експериментално), `-d`, глобално `--no-input`. https://docs.docker.com/reference/cli/sbx/run/
- **Снимки:** `sbx template save` пази кутията като шаблон за нови кутии. За облака: „multi-GB“ и „several minutes“.
  `sbx stop` пази VM-а. Бърза снимка/връщане на работещо състояние не е документирана **[НП]**.
  https://docs.docker.com/reference/cli/sbx/template/
- **Платформи:** macOS 14+ **само Apple silicon**; Windows 11 x64 с Windows Hypervisor Platform; Ubuntu 24.04+ с KVM
  (потребителят в група `kvm`; във VM трябва nested virtualization). **Не иска Docker Desktop.** Иска `sbx login`
  (Docker OAuth в браузъра; за CI — личен токен). https://docs.docker.com/ai/sandboxes/install/
- **Лиценз:** „Proprietary — Docker Inc.“ https://github.com/docker/sbx-releases
- **Цена:** локалните кутии са безплатни и за търговска работа; облакът е pay-as-you-go; централни политики — платен
  абонамент. https://docs.docker.com/ai/sandboxes/
- **Зрялост:** няма изрично „GA“. Хронология от търсенето (само резюмета, **[НП]** за точните дати): експериментален
  preview в Docker Desktop → microVM за macOS/Windows (≈30.01.2026) → Linux → Cloud Sandboxes (≈01.10.2026). Старата
  команда `docker sandbox` в Docker Desktop е премахната. Изходът на Docker 29.9.3 на тази машина на 26.11.2026 казва
  „"docker sandbox" is deprecated and has been removed … migrate to Docker Sandboxes“ (`docs/spikes/RUNSC.md`).
- **Скриптуемост от Node:** само CLI (`sbx create/run/exec/cp/rm/policy`). JSON изход не е документиран **[НП]**.
- **Време за старт:** Docker пише „cold starts are fast“ и „in seconds“, без числа **[НП]**.

### 1.3 Docker MCP Toolkit / MCP Gateway
- Плъгин `docker mcp`. Всеки локален MCP сървър тече в свой контейнер. Тайните се държат от Docker Desktop. Може и без
  Desktop (`DOCKER_MCP_IN_CONTAINER=1`). Лиценз MIT. https://github.com/docker/mcp-gateway
- **За нас:** вече имаме собствен MCP сайдкар с наш хардънинг (роля `mcp` в `packages/sandbox/src/hardening.ts:104-112`,
  D-354). Gateway-ят не дава мрежов филтър по метод и път (страницата не описва такъв) **[НП]**. Не е нужен.

### 1.4 Docker Model Runner
- Пуска локални модели с OpenAI- и Ollama-съвместим API (llama.cpp, vLLM, Diffusers). macOS само Apple silicon; на Linux
  с Docker Engine. https://docs.docker.com/ai/model-runner/
- **За нас:** това е още един локален upstream за `llm-proxy`, като Ollama и LM Studio (`MANDAT_UPSTREAM_LOCAL_*`,
  `docs/tech-stack.md`). Не засяга пясъчника. Може да се добави като upstream по-късно, ако някой го поиска.

### 1.5 Docker Offload
- Платена облачна услуга: build и run на контейнери в облака, през тунел от Docker Desktop. Влиза в абонамента Docker
  Agentic Platform, плаща се по време. https://docs.docker.com/offload/
- **За нас:** не. Изнася кода на клиента в облака на Docker и зависи от Docker Desktop. Обратното на local-first.

### 1.6 Docker Desktop (за контекст)
- Безплатен за фирми под 250 души **и** под 10 млн. $ оборот; над това — платен абонамент. Docker Engine (Moby) остава с
  отворен код. https://docs.docker.com/subscription/desktop-license/

---

## 2. Как продуктът ползва Docker днес

### 2.1 Механика
- Всяка фаза е отделен `docker run --rm`: seed, install, agent, export, test, по едно дърво (agent, base, a, b).
  `packages/verify/src/sandbox-exec.ts:39-73` (`runSandbox`), оркестрирано от `apps/worker/src/run.ts:401-443` (volume,
  seed, install), `:622` и `:743` (агентът), `:797` и `:934-938` (почистване).
- Docker се вика като процес, през интерфейс `DockerRunner` (`packages/sandbox/src/docker.ts:8-21`, `:35-75`). Env-ът на
  процеса съдържа само ключовете на самия docker CLI и стойностите на тайните (`docker.ts:23-33`, D-084). **Това е
  естественото място за друг рънтайм.**
- Режимът се открива сам: rootless / rootful / Docker Desktop (`docker.ts:91-101`, D-034).
- Мрежи: обща `mandat-upstream` (`packages/sandbox/src/network.ts:5-18`) и по една `--internal` мрежа за всяко дърво
  (`packages/verify/src/gate.ts:79-90`). Пясъчникът стига само вратата.
- Почистване на сираци по етикет `mandat.run` (`packages/sandbox/src/sweep.ts:15-42`), пуска се при всяко пускане
  (`run.ts:299`).
- Образи с тагове от хеш на съдържанието (`packages/sandbox/src/images.ts:53-79`), отделни образи за Python/Go/Rust
  (`images.ts:89-107`, D-687) и за UI проверката (Playwright).
- Агентите вътре са непроменените CLI-и, сложени в `mandat-sandbox` при build с проверка на integrity
  (`docker/sandbox/Dockerfile:26-241`). Пример: Claude Code тръгва с `--permission-mode dontAsk` (`packages/agents/src/claude/argv.ts:37-38`).
- `llm-proxy` и вратата също са контейнери (`hardening.ts:319-330` за проксито).

### 2.2 Гаранции, които сегашният дизайн държи (с доказателство)
| # | Гаранция | Къде е в кода |
| --- | --- | --- |
| Г1 | Агентът няма истински API ключ; има само `mdt_` токен, вързан за един доставчик. Ключът е в паметта на проксито, на диска е запечатан с AES-256-GCM | AGENTS.md пр. 2; `docs/security.md:8`; `SECRET_ENV_NAMES` в `hardening.ts:38`; име без стойност в argv `hardening.ts:121` |
| Г2 | KEK-ът никога не влиза в контейнер | `hardening.ts:109` (D-374) |
| Г3 | Изходът е само през вратата: allowlist по **метод и точен път**, собствен DNS, фази (install / agent / closed). `CONNECT` е забранен, освен до точен `host:port` за вход с абонамент и само във фаза agent | `packages/egress-gate/src/policy.ts:11-36` (D-100, D-294); `--internal` мрежа `gate.ts:90` |
| Г4 | Без `docker.sock` | `hardening.ts:134`, `:345` |
| Г5 | Без `--privileged`, без `--cap-add` в пясъчника; `--cap-drop=ALL`, `no-new-privileges`, `--read-only`, лимити на pids/памет/CPU, IPv6 изключен, без логове | `SANDBOX_HARDENING` `hardening.ts:42-65`; `:181`; `:345` |
| Г6 | Пясъчникът винаги е 1000:1000 (само seed на contract.txt е 0:0) | `hardening.ts:183-184` |
| Г7 | Без bind на `$HOME` или негов родител | `hardening.ts:135` (D-066) |
| Г8 | Скритите тестове са извън агента: копират се в дърво B само при проверката, никога в неговия volume | `apps/worker/src/run.ts:68-69`; `packages/verify/src/hidden-copy.ts` |
| Г9 | Проверката тече в нови контейнери върху отделни volume-и (base/a/b), не в средата, която агентът е пипал | `run.ts:822-856`; `sandbox-exec.ts:76-85` (безопасно четене) |
| Г10 | Профилът на абонамент се монтира само на агента, само на неговото място | `hardening.ts:211-215` (D-295, D-392) |
| Г11 | Всеки флаг идва от едно място (`SANDBOX_HARDENING`), с тестове | AGENTS.md пр. 7; `packages/sandbox/src/sandbox.test.ts` |

Уточнение към задачата: изходът **не е „само CONNECT“**. По подразбиране CONNECT е отказан. Пясъчникът говори обикновен
HTTP към вратата, тя пуска само изброени (метод, път). CONNECT тунел има само при вход с абонамент (D-294/D-295).

### 2.3 Болки (с доказателство, където го има)
- **Размер на образите:** sandbox 1,66 GB, proxy и gate по 361 MB, общо ~5 GB; UI образът е 3,6 GB
  (`docs/decisions.md:2393-2394`, `:1961`). Изискване ≥ 10 GB свободно (D-302).
- **Време за build:** образът на вратата е строен 18,5 мин преди кеша (`docs/decisions.md:2708-2709`, D-389).
- **Време на тестовете:** Docker тестовете отнемат ~70 мин на Mac с 4 CPU / 8 GB (`HANDOFF-WINDOWS.md:94`).
- **Старт на контейнер:** много кратки `docker run --rm` за една задача (seed, install, agent, export, тестове за 3 дървета,
  мутанти). Цената на един старт не е мерена в репото **[НП]**. Това е първото нещо за мерене.
- **Зависимост от Docker Desktop:** на macOS и Windows трябва Docker Desktop (или Colima). Desktop е платен над 250 души /
  10 млн. $. Colima споделя само `$HOME` и това чупеше тестовете (D-389, `docs/decisions.md:2697-2706`). Ред „Чакам Docker:
  пусни Docker Desktop“ в `mandat local` (`docs/decisions.md:2648`).
- **Windows:** само през WSL2 + Docker Desktop; пясъчникът директно в PowerShell не е проверен (`HANDOFF-WINDOWS.md:7-8`, D-392).
- **Ресурси:** изискване ≥ 2 CPU за Docker (`--cpus=2`, `docs/decisions.md:830`); на Desktop всичко е в една
  Linux VM, която заема памет и когато не се ползва.
- **Сигурност — общо ядро:** runc контейнерите делят ядрото. На Linux сървър това е ядрото на хоста. На Mac/Windows това е
  ядрото на VM-а на Docker Desktop, **в който е и контейнерът на `llm-proxy` с ключовете в паметта**. Пробив в ядрото от
  враждебно репо (install скриптове текат в пясъчника) би стигнал проксито. Това е реалният остатъчен риск, не флаговете.
- **gVisor и microVM** са записани само като спайк (D-706, `docs/spikes/RUNSC.md`, `docs/tech-stack.md:122`).

---

## 3. Сравнение

Легенда: ✅ държи се както е · 🟡 държи се с работа или с условие · ❌ губи се или не става · **[НП]** непроверено.

### 3.1 Общи качества
| Вариант | Слой | Изолация | Лиценз / GPL-3.0 | Офлайн, local-first | Платформи | Скорост | Снимки | Зрялост | Работа по миграция |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Сегашният `docker run` + SANDBOX_HARDENING** | пясъчник | общо ядро, силно стеснен контейнер | Engine Apache-2.0; Desktop затворен, платен над прага; ние само викаме CLI — OK | ✅ напълно офлайн | Linux, macOS, Windows (WSL2) | старт [НП]; тежки образи | volume + git; `docker checkpoint` е експериментален и иска CRIU (https://docs.docker.com/reference/cli/docker/checkpoint/) | зрял | 0 |
| **Docker Agent (cagent)** | агент | няма своя; с `--sandbox` = `sbx` | Apache-2.0 — OK | 🟡 моделът е външен | macOS, Windows, Linux | — | — | [НП] | нов адаптер; не решава нищо |
| **Docker Sandboxes (`sbx`)** | пясъчник | microVM, свое ядро | **затворен код** (Docker Inc.); не можем да го вградим в dmg; можем да го викаме, ако потребителят го инсталира сам [НП: условията за ползване] | ❌ иска `sbx login` с Docker акаунт | macOS 14+ Apple silicon, Windows 11 + WHP, Ubuntu 24.04+ с KVM; **няма Intel Mac**; VPS без nested virt — не | „в секунди“ [НП] | `template save` (тежко); `stop` пази VM | млад, без изрично GA | голяма: отделен адаптер, нова мрежа, нов износ |
| **Docker MCP Gateway** | инструменти | контейнер на MCP сървър | MIT — OK | 🟡 | където е Docker | — | — | [НП] | не е нужен (имаме сайдкар) |
| **Docker Model Runner** | upstream на модели | — | [НП] | ✅ | Apple silicon, Linux, Windows с GPU | — | — | [НП] | малка, по желание |
| **Docker Offload** | облачен Docker | облак на Docker | платен | ❌ | през Desktop | — | паузира | [НП] | не |
| **gVisor (`runsc`)** | рънтайм под Docker | потребителско ядро (Sentry), прихваща syscalls | Apache-2.0 — OK | ✅ | **само Linux** (няма го в Docker Desktop за Mac) | малко по-бавни syscalls и I/O [НП] | checkpoint/restore има, но Docker не възстановява в нов контейнер (https://gvisor.dev/docs/user_guide/checkpoint_restore/) | зрял (GKE Sandbox) | малка: `--runtime=runsc` + `--add-host` за вратата (RUNSC.md) |
| **Kata / Firecracker** | рънтайм / microVM | VM на контейнер | Apache-2.0 — OK | ✅ | Linux с KVM (https://github.com/kata-containers/kata-containers) | ~стотици ms [НП] | Firecracker има снимки на памет и диск | зрял | средна за Kata (containerd shim, Docker поддръжката [НП]); голяма за чист Firecracker |
| **Apple `container`** | рънтайм на Mac | лека Linux VM за всеки контейнер | Apache-2.0 — OK | ✅ | **macOS 26+ Apple silicon** (https://github.com/apple/container) | [НП] | [НП] | „under active development“, не 1.0 | голяма: друг CLI, мрежите (`--internal`) [НП] |
| **Podman rootless** | рънтайм | като Docker rootless | Apache-2.0 — OK | ✅ | Linux; Mac/Win през `podman machine` (VM) (https://github.com/containers/podman) | като Docker | CRIU checkpoint | зрял | малка-средна: CLI-ят е съвместим, `--internal` и флаговете [НП] |
| **E2B (самохостнат)** | облачен/свой пясъчник | Firecracker microVM | Apache-2.0 — OK | 🟡 само на Linux с KVM; иначе облак | Linux KVM сървър (https://github.com/e2b-dev/infra) | бърз resume от снимка | ✅ pause/resume/fork от снимка | зрял като услуга | голяма |
| **Daytona** | облачен пясъчник | свое ядро | хранилището е архивирано (юни 2026) (https://github.com/daytonaio/daytona) | ❌ | облак | „под 90 ms“ [НП] | снимки | спрян | не |
| **Modal и подобни хоствани** | облачен пясъчник | [НП] | затворени | ❌ кодът излиза навън | облак | бърз | да | зрели | голяма; против local-first |

### 3.2 Гаранциите една по една
| Гаранция | runc днес | + gVisor | `sbx` | Kata/Firecracker | Apple `container` | Podman | E2B/хоствани |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Г1 Без ключ, само `mdt_` през нашето прокси | ✅ | ✅ | 🟡 `sbx` има своя подмяна на ключа, но бюджет, отнемане, usage и вързване за доставчик са в *нашето* прокси. Трябва агентът да стига нашия `BASE_URL` на хоста и `sbx` да не слага свой ключ [НП] | ✅ | ✅ [НП: мрежата] | ✅ | 🟡 проксито трябва да е достъпно отвън |
| Г2 KEK не влиза | ✅ | ✅ | ✅ (не го подаваме) | ✅ | ✅ | ✅ | ✅ |
| Г3 Врата по метод+път, свой DNS, фази | ✅ | 🟡 DNS в user-defined мрежа не работи под gVisor → `--add-host` с IP на вратата (RUNSC.md) | 🟡 правилата на `sbx` са по host и (с разшифроване на TLS) по метод/път, но с техен CA и техни пресети; фазите install/agent/closed трябва да се сменят с `sbx policy` за всяка кутия [НП]; нашата врата става излишна или двойна | 🟡 мрежата на VM-а [НП] | [НП] | 🟡 [НП] | ❌/🟡 мрежата е тяхна |
| Г4 Без docker.sock | ✅ | ✅ | 🟡 вътре има свой Docker и агентът е root; сокет към *хоста* няма — приемливо, но е друг модел | ✅ | ✅ | ✅ | ✅ |
| Г5 Флаговете на SANDBOX_HARDENING | ✅ | 🟡 повечето флагове вървят [НП: `--sysctl`, `--ipc`, tmpfs под runsc — проба в RUNSC.md] | ❌ няма docker-run флагове; има само `--cpus`, `--memory`, политики | 🟡 | ❌ друг CLI | 🟡 | ❌ |
| Г6 1000:1000 | ✅ | ✅ | ❌ агентът има sudo в VM-а | ✅ | [НП] | ✅ | [НП] |
| Г7 Без bind на `$HOME` | ✅ | ✅ | 🟡 само `--clone` е безопасен; директният режим пише в дървото на хоста веднага | ✅ | [НП] | ✅ | ✅ |
| Г8 Скритите тестове извън агента | ✅ | ✅ | ✅ ако проверката остане в наши контейнери | ✅ | ✅ | ✅ | ✅ |
| Г9 Проверка в нови среди | ✅ | ✅ | 🟡 агентът е в `sbx`, проверката в Docker → **два рънтайма на една машина** (VM на `sbx` + Docker) | ✅ | ✅ | ✅ | 🟡 |
| Г10 Профил само за агента | ✅ | ✅ | 🟡 `sbx` пуска OAuth на хоста и държи входа сам; D-295 трябва да се преосмисли [НП] | ✅ | ✅ | ✅ | ❌ |
| Г11 Един източник на флаговете | ✅ | ✅ (един флаг отгоре) | ❌ втори източник | 🟡 | ❌ | ✅ | ❌ |

### 3.3 Снимки и връщане назад (за паралелната нишка)
- За връщане на **файлове** не трябва снимка на паметта. Най-евтиното е независимо от рънтайма: git commit в `/m/work` на
  всяка стъпка плюс копие на volume-а (`docker volume` → tar, или reflink/btrfs/ZFS на Linux). Работи днес на всички
  платформи. Препоръчвам нишката за снимки да стъпи на това.
- Снимка на **работещ процес** (памет): евтина само при Firecracker/E2B (pause/resume/fork от снимка). gVisor има
  checkpoint/restore, но Docker не възстановява в нов контейнер. `docker checkpoint` (CRIU) е експериментален.
  `sbx template save` е тежък (за облака GB и минути) и не е за чести стъпки.
- Извод: снимките не са причина да сменяме рънтайма.

---

## 4. Препоръка

### 4.1 Отговор
**Оставаме на собствения пясъчник (`docker run` + `SANDBOX_HARDENING` + врата + прокси). Не минаваме на Docker Agent и
не минаваме на `sbx`. Взимаме едно парче: явен „рънтайм“ зад сегашния `DockerRunner`, и първата нова стойност е gVisor
(`runsc`) за Linux сървърите (`deploy/`, hosted).**

Защо:
1. **Docker Agent е грешният слой.** Той е агент, не кутия. Ние нарочно пускаме *непроменените* CLI-и на доставчиците —
   това е обещанието на продукта и основата на D-295. Да го сложим вместо оркестратора значи присъдата да мине в LLM.
2. **`sbx` е силна кутия, но струва повече, отколкото дава днес.**
   - Затворен код и задължителен вход в Docker акаунт: удря local-first и не можем да го разпространяваме.
   - Губим Г5, Г6, Г11 напълно и трябва да преправим Г1, Г3, Г10. Нашата врата по метод и път е по-строга и е проверена
     от червения отбор (R14, R19, R20).
   - Агентът би бил в `sbx`, а проверката — в Docker. Значи на Mac трябват *и* Docker Desktop, *и* `sbx`. Болката
     „зависим от Docker Desktop“ не изчезва, а се добавя втора.
   - Няма Intel Mac. На VPS без nested virtualization не тръгва.
3. **gVisor решава истинския остатъчен риск на сървъра** (общото ядро) с най-малка промяна: един флаг отгоре, без да
   махаме нищо от `SANDBOX_HARDENING`. Пътят вече е описан в D-706 и `docs/spikes/RUNSC.md`.
4. **На Mac днес няма евтин по-силен рънтайм.** gVisor го няма в Docker Desktop; Apple `container` иска macOS 26 и още
   не е стабилен. Затова на Mac оставаме runc в VM-а на Docker Desktop/Colima.

### 4.2 Отхвърлени варианти
| Вариант | Защо не (сега) |
| --- | --- |
| Docker Agent вместо агентите | губим „непроменения CLI“; сменя агента, не кутията |
| Docker Agent вместо оркестратора | присъдата става LLM; губим независимата проверка |
| `sbx` вместо целия пясъчник | затворен, иска акаунт, губи 3 гаранции и преправя 3; два рънтайма на Mac |
| Kata/Firecracker | само Linux с KVM; повечето евтини VPS нямат nested virt |
| Podman | не дава по-силна изолация от Docker rootless; смисъл има само заради лиценза на Desktop — да се провери по-късно |
| E2B, Daytona, Modal | облак или само Linux с KVM; Daytona е архивиран |
| Docker Offload | облак на Docker, платен, през Desktop |
| MCP Gateway, Model Runner | не засягат пясъчника; Model Runner може да е upstream по желание |

### 4.3 Кога да се върнем към въпроса
- **`sbx`** като незадължителен рънтайм *само за фазата agent*, ако: (а) агентът в `sbx` може да говори само с нашето
  прокси и нашата врата на хоста, без ключ от `sbx`; (б) правилата могат да се сменят по фази от скрипт; (в) Docker
  позволи разпространение или потребителят го инсталира сам; (г) `sbx` поддържа офлайн режим без вход.
- **Apple `container`**, когато стигне 1.0 и има вътрешни мрежи — тогава може да маха Docker Desktop от Mac изобщо.
- **Podman** — ако клиент над 250 души откаже лиценза на Docker Desktop.

### 4.4 Скица на миграцията (само за `runsc`)
1. В `packages/sandbox`: `MANDAT_SANDBOX_RUNTIME=runc|runsc` (по подразбиране `runc`). `buildRunArgs` добавя само
   `--runtime=runsc` и `--add-host egress-gate:<ip на вратата>`; нищо не маха от `SANDBOX_HARDENING` (пр. 7 остава).
   Червен тест първо: снимка на argv с `runsc`.
2. Вратата: при `runsc` пясъчникът не разчита на вградения DNS 127.0.0.11; IP-то на вратата вече е известно
   (`resolv.conf`/`hosts` се монтират от `sandbox-exec.ts:42-46`).
3. `mandat doctor`: открива `runsc` в `docker info` и казва ясно „gVisor: няма / има“.
4. Червеният отбор (R14, R19, R20) и Docker тестовете под `runsc` на Linux. Ново решение D-xxx с линкове и дата.
5. `deploy/`: в `docs/setup/vps.md` — как се слага `runsc` при rootless Docker.
6. Desktop: без промяна.

### 4.5 Спайк, който доказва най-рисковото
**Рискът:** gVisor в **rootless** Docker на VPS (както е в `deploy/`) с нашата `--internal` мрежа и вратата. Документирано
е само през Netstack с TAP+Slirp (https://gvisor.dev/docs/user_guide/rootless/, прочетено 26.11.2026). Ако това не
тръгне, `runsc` е само за rootful и препоръката трябва да се смени.

**Спайкът (≈ половин ден, на Linux машина с KVM или без — gVisor работи и със systrap):**
1. Ubuntu 24.04, rootless Docker като във `docs/setup/vps.md`, `runsc install` за rootless.
2. `node spikes/runsc-probe.mjs` (вече съществува) + две добавки: `--add-host` към вратата и една реална фаза.
3. Да се отговори с JSON на четири въпроса:
   - всички флагове на `SANDBOX_HARDENING` приети под `runsc` (да/не, кой не);
   - пясъчникът стига вратата по `--add-host` и **не** стига нищо друго (R14 под `runsc`);
   - `pnpm install` на `fixtures/shop` през вратата минава;
   - време за студен старт на един `docker run --rm` с `runc` и с `runsc` (медиана от 20) — това дава и липсващото число
     за болката „старт на контейнер“.
4. Изход: ред в `docs/spikes/RUNSC.md` и чеклист ред 41. Ако някое от първите три е „не“ — спираме и питаме Симо.

---

## Източници (всички прочетени 05.12.2026, освен ако не е казано друго)
- Docker Agent: https://docs.docker.com/ai/docker-agent/ ; https://docs.docker.com/ai/docker-agent/configuration/sandbox/ ; https://github.com/docker/docker-agent
- Docker Sandboxes: https://docs.docker.com/ai/sandboxes/ ; https://docs.docker.com/ai/sandboxes/architecture/ ; https://docs.docker.com/ai/sandboxes/install/ ; https://docs.docker.com/ai/sandboxes/security/ ; https://docs.docker.com/ai/governance/local/network-rules/ ; https://docs.docker.com/ai/sandboxes/configuration/credentials/ ; https://docs.docker.com/reference/cli/sbx/ ; https://docs.docker.com/reference/cli/sbx/run/ ; https://docs.docker.com/reference/cli/sbx/template/ ; https://github.com/docker/sbx-releases ; https://www.docker.com/blog/why-microvms-the-architecture-behind-docker-sandboxes/ (16.04.2026) ; https://www.docker.com/blog/introducing-cloud-sandboxes/ [НП: датата е от резюме на търсене]
- MCP Gateway: https://github.com/docker/mcp-gateway
- Model Runner: https://docs.docker.com/ai/model-runner/
- Offload: https://docs.docker.com/offload/
- Docker Desktop лиценз: https://docs.docker.com/subscription/desktop-license/
- `docker checkpoint`: https://docs.docker.com/reference/cli/docker/checkpoint/
- gVisor: https://gvisor.dev/docs/user_guide/checkpoint_restore/ ; RUNSC.md (26.11.2026): install, FAQ, rootless, platforms
- Apple container: https://github.com/apple/container
- Podman: https://github.com/containers/podman
- Kata: https://github.com/kata-containers/kata-containers
- E2B: https://github.com/e2b-dev/infra
- Daytona: https://github.com/daytonaio/daytona
