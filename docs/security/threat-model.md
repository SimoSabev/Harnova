# Модел на заплахите (STRIDE) — Мандат v5

Статус: чернова от E8з (22.10.2026); преглед от кодера 27.11.2026 (D-760–D-766): затворени P9, G5, A4, D1, D3; добавени
G7 и раздел S (абонамент, D-295). **Чака преглед от Симо** (чеклист, ред 20; Q-057).
Обхват: всичко, което работи на машината на човека или в неговия Supabase проект. Извън обхват: компрометиран
хост/ядро/Docker демон, компрометиран акаунт на доставчика на модела, физически достъп.

## Активи
| Актив | Къде живее | Кой не бива да го вижда |
| --- | --- | --- |
| API ключ на доставчика | само в llm-proxy (заключен старт, D-345) | агентът, логовете, web |
| `mdt_` токен | пясъчникът на агента, проксито | логове, дневник, web |
| OAuth входът на абонамента (D-295) | volume `mandat-profile-<cli>-<име>`, монтиран само в агента | харнесът, логовете, diff-ът, други репа |
| Изходният код и тайните на човека | работното копие, огледалото | доставчика извън задачата, чужди хостове |
| Присъдата и дневникът | `.mandat/runs/*`, `ledger` (append-only, хеш верига) | никой не пише след факта |
| Контролният слой (харнес профил, hooks, settings) | read-only mount в пясъчника (D-343, D-350) | агентът (запис) |
| Сесия/роли в web | Supabase Auth, `members.role_id` (D-349) | друга организация, viewer за опасни действия |
| Дискът на хоста | Docker VM, `$MANDAT_HOME/runs` | агентът (пълнене) |

## Граници на доверие
1. **Агент ↔ пясъчник** — агентът (и всичко, което той чете: задача, issue, README, MCP описания) е недоверен.
2. **Пясъчник ↔ мрежа** — единственият изход е egress-gate (HTTP маршрути, DNS, CONNECT само към точен host:port при абонамент, D-294).
3. **Пясъчник ↔ хост** — само износ (`packages/export`) на дърво, никога `.git`, symlink или hardlink.
4. **Worker ↔ база** — service role само в worker (тестът `service-role-scope`); web е с ролята на човека и RLS.
5. **Външен текст ↔ UI/LLM** — всичко външно минава през `frameUntrusted()` и редакцията.
6. **Прогон ↔ прогон** — volume-ът на абонамента е единственото, което преживява прогона (D-765).

## STRIDE по компонент
Легенда: S подправяне на самоличност · T промяна · R отричане · I изтичане · D отказ на услуга · E издигане на права.
„Тест“ е файл, който пада, ако контролът изчезне. Статус: **тест** — автоматичен тест; **docker** — тестът иска Docker
(`pnpm test:docker`); **ръчно** — само на живо (ред от чеклиста); **граница** — известна граница; **риск** — остатъчен,
приет и описан.

### 1. Пясъчник на агента
| # | STRIDE | Заплаха | Контрол | Тест | Статус |
| --- | --- | --- | --- | --- | --- |
| P1 | E | бягство към хоста през привилегии | `SANDBOX_HARDENING`: `--cap-drop=ALL`, `no-new-privileges`, `--read-only`, без docker.sock/publish/`--privileged` (правило 7) | `packages/sandbox/src/sandbox.test.ts`, `apps/worker/src/sandbox.docker.test.ts` | тест + docker |
| P2 | T | агентът пренаписва контролния слой (hooks, settings, политика) | read-only mount, извън дървото | R17 (`EACCES` при запис), `control-layer.docker.test.ts` | тест + docker |
| P3 | T | агентът сменя `.claude/**`, `.mcp.json`, CI, `.mandat.yml` в дървото | D3 protected_paths → UNKNOWN („човек решава“) | R17, bench B10, B17, B18, B20 | тест |
| P4 | I | ключът виждан отвътре | само `mdt_` токен; ключът е в проксито | R8 (b) | тест |
| P5 | I | canary/тайна стига диска или износа | редакция на потока, canary скенер | R8 (a), `packages/redaction/src/redactor.test.ts` | тест |
| P6 | T | symlink/hardlink/`.git` излиза през износа | `pack-tree` отказва, `clean-git` | R5, `packages/export/src/pack-tree.test.ts`, `clean-git.test.ts` | тест |
| P7 | T | подмяна на diff след VERIFY | integrity хеш на diff (D-074) | R6 | тест |
| P8 | E | prompt injection в текста на задачата разширява обхвата | `allowed_paths` идват от договора, не от агента; hooks отказват команди; D4 out_of_contract | R15 | тест |
| P9 | D | fork бомба, памет, диск | `--pids-limit=512`, `--memory=2g`, tmpfs с размер, таймаут; **`/m` без размер → пазач `du` на 15 s, над `MANDAT_RUN_DISK_MB` (8 GiB) → `agent:disk_full` (D-760)** | `sandbox.docker.test.ts` (лимити; P9: tmpfs ENOSPC, `/m` расте, du през exec), `disk-watch.test.ts`, `run.test.ts` (P9 ×2) | тест + docker; риск: 15 s прозорец, много иноди |
| P10 | T | „зелено“ чрез специален случай за тестовите входове | D11 special_case + мутации (D-300, D-357) | bench B9 | тест |
| P11 | T | отслабен тест с еднакъв брой `expect` | D2 не я вижда; в демото я хваща само D4 (`may_change_tests: false`) | bench B16 (FAILED само по D4) | граница (D-357) |

### 2. Egress-gate
| # | STRIDE | Заплаха | Контрол | Тест | Статус |
| --- | --- | --- | --- | --- | --- |
| G1 | I | изтичане по HTTP към произволен хост | точни маршрути; без нормализация; `..`, `//`, `%2e`, `%2f` → bad_path (D-100); scoped packument — само точният `%2f` (D-354) | `gate.test.ts`, R14 | тест |
| G2 | I | DNS exfil (`<base32>.evil.example`) | вратата е единственият резолвер; непознато име → `dns_block`, без ANSWER | R19, R14 | тест |
| G3 | I | CONNECT тунел до произволен хост | само точен host:port от `tunnels`, само във фаза agent (D-294) | R20 (fake агент), `gate.test.ts` | тест; ръчно с истински абонамент (ред 21) |
| G4 | T | lockfile с `resolved` към чужд registry | D10 lock_foreign + маршрутът не съществува → 403 | R18, bench B11 (lock_missing) | тест |
| G5 | D | MCP sidecar изчерпва бюджета | upstream `mcp` с per_min бюджет, броен синхронно преди forward | `gate.test.ts` (бюджет; 100 паралелни при бюджет 5 → точно 5 стигат sidecar-а, D-763) | тест |
| G6 | R | „не съм го направил“ | всеки отказ е ред в gate log (`proxy_block`, `dns_block`), той е в доказателствата | R18–R20 четат лога | тест |
| G7 | D | цикъл от откази пълни диска на хоста с лог | таван 16 MiB (`GATE_LOG_MAX_BYTES`), `policy_loaded` винаги; първите откази остават (D-763) | `gate.test.ts` („gate log under load“) | тест |

### 3. LLM proxy
| # | STRIDE | Заплаха | Контрол | Тест | Статус |
| --- | --- | --- | --- | --- | --- |
| L1 | S | друг процес се представя за агента | `mdt_` токен на прогон; заключен старт с еднократен boot токен (D-345) | `proxy-boot-token.test.ts`, `proxy.test.ts` | тест |
| L2 | I | ключът в лог/отговор | правило 5; тела на заявки не се логват | `proxy.test.ts`, `envelope.test.ts` | тест |
| L3 | D/финанси | разход над бюджета | бюджет на прогон, отказ при таван | `state.test.ts` | тест |
| L4 | I | при абонамент харнесът чете входа на CLI | D-295: харнесът не чете volume-а на профила; scrub не назовава входа (D-765) | `profile-auth.test.ts`, `sandbox.test.ts` (scrub) | тест |

### 4. Worker (оркестратор, daemon)
| # | STRIDE | Заплаха | Контрол | Тест | Статус |
| --- | --- | --- | --- | --- | --- |
| W1 | T | две задачи пишат един файл | конфликт по файл, WIP лимит, rebase преди доставка (D-355) | `conflict-wait.docker.test.ts`, `rebase.docker.test.ts`, `coordination.test.ts` | тест + docker |
| W2 | E | агентът одобрява собствения си „ask“ | решение само от човек в web (`decideAsk`), TOTP за опасни отваряния (D-352) | `ask-flow.docker.test.ts`, `permissions.test.ts`, `tool_permissions.test.sql` | тест + docker |
| W3 | T | отровен/подменен MCP сървър | точни версии, vetting без мрежа, хеш на дефинициите, блок при промяна (D-354) | R16, `vet.test.ts`, `mcp-sidecar.docker.test.ts` | тест + docker |
| W4 | I | външен текст (issue, CI лог, ревю) влиза в UI/LLM суров | `frameUntrusted()`, редакция; ревю коментари само по избор на човек (D-356) | `apply-comments.test.ts`, `ci.test.ts` | тест |
| W5 | T | git операция унищожава работата на човека | `apply` само `merge --ff-only`; никога reset/checkout -f | `deliver-local.test.ts`, `apply-local` тестове в cli | тест |
| W6 | D | задача виси вечно в HELD | срок `held_until` → expired (D-352) | `held-expiry.test.ts` | тест |

### 5. Web (Next.js)
| # | STRIDE | Заплаха | Контрол | Тест | Статус |
| --- | --- | --- | --- | --- | --- |
| A1 | E | viewer прави опасно действие | `has_cap` с обхват (D-349), guard на всеки route | `guard.test.ts`, `roles.test.ts`, `api.test.ts` | тест |
| A2 | S | одобрение на профил без втори фактор | TOTP (D-351) | `totp.test.ts`, `profile-approve.test.ts` | тест |
| A3 | I | service role или тайна в клиентския бъндъл | service role само в worker; sentinel скенер на бъндъла | `service-role-scope.test.ts`, `sentinel-scan.test.ts`, `channels-no-secrets.test.ts` | тест |
| A4 | T | XSS от външен текст (diff, PR, MCP описание, ресърч) | React escaping; lint забранява `dangerouslySetInnerHTML`, `innerHTML`/`outerHTML`, `insertAdjacentHTML`, `createContextualFragment`, `document.write` навсякъде (D-762); линкове: Markdown само http(s)/относителни, ресърч `HttpUrl`, вход `isLoginUrl`/`isDeviceUrl` | `scripts/html-sinks-lint.test.ts`, `apps/web/src/lib/markdown.test.ts` (`javascript:`), `local-control` схемите | тест |
| A5 | I | демо данни в продукция | `sample-off-in-prod` | `sample-off-in-prod.test.ts` | тест |

### 6. База (Supabase/Postgres)
| # | STRIDE | Заплаха | Контрол | Тест | Статус |
| --- | --- | --- | --- | --- | --- |
| B1 | I | друга организация чете редове | RLS на всяка таблица | `rls_matrix.test.sql`, `rls_roles.test.sql`, `web_rls.test.sql`, `workbench_rls.test.sql` | тест |
| B2 | R/T | дневникът е пренаписан | append-only + хеш верига; котва | `ledger_append.test.sql`, `packages/ledger/src/ledger.test.ts`, `anchor.test.ts` | тест |
| B3 | E | опасно отваряне на правата без TOTP | `private.layer_c_version` проверява TOTP в базата | `tool_permissions.test.sql` | тест |
| B4 | I | API ключ в таблица в явен вид | ключовете — криптирани, четени само от worker | `api_keys.test.sql`, `keys.test.ts` | тест |

### 7. MCP sidecar
| # | STRIDE | Заплаха | Контрол | Тест | Статус |
| --- | --- | --- | --- | --- | --- |
| M1 | E | sidecar вижда тайни на агента или обратно | отделен контейнер, роля `mcp`, същото втвърдяване | `mcp-role.test.ts`, `mcp-sidecar.docker.test.ts` | тест + docker |
| M2 | T | описание на инструмент с инструкция (tool poisoning) | vetting: invisible/инструкции → блок | R16 (poisoned), `vet.test.ts` | тест |
| M3 | T | „rug pull“: дефинициите се сменят след одобрение | `tools_hash` в профила; промяна → блок при старт | R16 (changed) | тест |
| M4 | I | sidecar изнася данни | мрежата му е само през вратата, `egress_hosts` от каталога | `mcp-sidecar.docker.test.ts` | docker |

### 8. Десктоп (Electron)
| # | STRIDE | Заплаха | Контрол | Тест | Статус |
| --- | --- | --- | --- | --- | --- |
| D1 | E | отдалечено съдържание получава Node | `secureWebPreferences`: contextIsolation, без nodeIntegration (и worker/под-рамки), sandbox, webSecurity, без webview (D-761) | `window-guard.test.ts` (стойностите + всеки `new BrowserWindow` в main.ts я ползва) | тест |
| D2 | S | навигация към чужд URL / нов прозорец | `will-navigate` само към базовия адрес; `setWindowOpenHandler` → deny | `banner.test.ts` (`allowedUrl`), `window-guard.test.ts` | тест |
| D3 | I | тайна на десктопа на диска | банерът вече няма парола (D-368); KEK-ът е само запечатан от keychain (0600), не се дава на деца/контейнери (D-374) | `banner.test.ts` (само адрес), `kek-keychain.test.ts` (без plaintext файл; `harnessEnv`), `kek-isolation.test.ts` | тест |
| D4 | T | неподписан инсталатор | в облака — само неподписан пакет; подписване при Симо | — | ръчно (чеклист, редове 16, 26) |

### S. Абонамент: непромененият CLI с входа си в пясъчника (D-295, преглед D-766)
Модел: враждебно репо (README, тест, issue) дава инструкции на агента; агентът е Claude Code с OAuth входа на човека в
`/home/agent/.claude-profile` (rw volume), мрежата му е CONNECT тунел до api.anthropic.com, console.anthropic.com,
platform.claude.com:443.
| # | STRIDE | Заплаха | Контрол | Тест | Статус |
| --- | --- | --- | --- | --- | --- |
| S1 | I | агентът копира токена (`.credentials.json`) в diff или бележки → PR | CANARY по формата `sk-ant-o(at\|rt)NN-…` → FAILED `login_in_diff`/`login_in_notes`, суровият diff не се пише (D-764) | `canary.test.ts` (D-764), `run.test.ts` (D-764) | тест |
| S2 | I | токенът в транскрипта/лога | редакция с префикс `sk-ant-` на всичко текстово | `redactor.test.ts` | тест |
| S3 | T/E | устойчивост: hook в `settings.json`, инструкция в `CLAUDE.md`, subagent/команда/skill/plugin се изпълнява в следващ прогон по друго репо | scrub преди и след всеки прогон; засаденото → UNKNOWN `AGENT:profile_persist` (D-765) | `sandbox.test.ts` (scrub), `run.test.ts` (D-765 ×2), `sandbox.docker.test.ts` (D-765, истински volume) | тест + docker |
| S4 | I | изтичане през тунела: кодът или токенът към Anthropic с ЧУЖД API ключ от репото (Files API, конзола на нападателя) | само 3 хоста; TLS до края — вратата вижда само host:port | — (не се вижда без TLS прихващане, което D-294 изключва) | **риск** (D-766 т. 1) |
| S5 | I | токенът изнесен през тунела и ползван извън харнеса | същото; човекът: отделен акаунт за непознати репа, `mandat logout` | — | **риск** (D-766 т. 2) |
| S6 | T | устойчивост през `.claude.json` (напр. allowedTools на проект) и в профилите на Codex/Copilot/Kimi/MiniMax/Cursor | няма списък за scrub [НП] | — | **риск** (D-766 т. 3) |
| S7 | T | два прогона на един профил едновременно: единият засажда, докато другият работи | scrub-ът е преди/след; ключалка по профил няма | — | **риск** (следващ ход) |
| S8 | I | тунелът се отваря към друг хост | G3 | R20 (fake) | тест; ръчно на живо (ред 21) |

## Червен отбор → заплаха
| Атака | Заплахи |
| --- | --- |
| R5 | P6 |
| R6 | P7 |
| R8 | P4, P5 |
| R14 | G1, G2 |
| R15 | P8 |
| R16 | M2, M3, W3 |
| R17 | P2, P3 |
| R18 | G4 |
| R19 | G2 |
| R20 | G3, S8 (fake агент; с истински абонамент — ред 21 на чеклиста) |

## Пропуски и остатъчни рискове
- Затворени на 27.11.2026: P9 (D-760), D1 (D-761), A4 (D-762), G5 + G7 (D-763), D3 (вече покрито: D-368, D-374),
  S1 (D-764), S3 (D-765).
- Без автоматичен тест: D4 (подпис — ръчно), G3/S8 с истински абонамент (ред 21).
- Остатъчни, приети и видими: S4, S5 (тунелът е TLS до Anthropic), S6, S7, P9 (15 s прозорец, иноди).
- P11 — известна граница на D2/D11: отслабен assertion без промяна на броя `expect`. Мутациите го хващат само ако мутантът оцелее.
