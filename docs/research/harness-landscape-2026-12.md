# Харнесите за AI агенти, които пишат код — картата към декември 2026

Проучено на 5.12.2026 за презентацията „Harnova сред харнесите“ (`docs/demo/harness-compare-script.md`,
`docs/competition/harness-compare/`). Предишното проучване е `docs/prd/research/market.md` (22.10.2026). То е по-широко,
но голяма част от фактите в него не бяха проверени.

## Как е събрано
- Трима подагенти четоха официалната документация, промените по версии и README-тата в GitHub (≈ 150 заявки общо).
  Всеки факт по-долу носи линк, датата на страницата (ако я има) и „read 2026-12-05“.
- Двете най-изненадващи твърдения проверих сам с `curl` на 5.12.2026:
  - `cursor.com/docs/bugbot` връща 308 към `docs.grok.com/build/agents-window/bugbot`. На `cursor.com/blog/joining-spacex`
    пише „Cursor is now Grok Build“ и „Cursor is now a part of SpaceX“.
  - Страницата с промените на Jules (`jules.google/docs/changelog`, запис от 29.10.2026) казва, че Jules спира на
    31.12.2026 и е само за четене от 11.11.2026.
- **[НП]** = не е проверено: страницата не го казва, видяно е само в откъс от търсачка или страницата не се отвори.
  „Не намерихме“ значи, че го нямаше в прочетените страници. Това не доказва, че го няма.
- Без чужди текстове: цитатите са до 15 думи, в кавички и с източник. Числата са само от прочетени страници; за
  бенчмаркове не даваме числа (не са проверени).

## Какво се промени през 2026 (важи за всяко сравнение)
| Какво | Източник |
|---|---|
| Cursor вече е част от SpaceX и се казва **Grok Build**; документацията е на docs.grok.com | https://cursor.com/blog/joining-spacex (14.08.2026) |
| **Google Jules спира на 31.12.2026**, от 11.11 е само за четене; посоката е Antigravity | https://jules.google/docs/changelog (29.10.2026) |
| **Roo Code** е архивиран на 15.05.2026; екипът прави Roomote | https://github.com/RooCodeInc/Roo-Code |
| **Gemini CLI → Antigravity CLI**; безплатният достъп спря на 18.06.2026 | https://developers.googleblog.com/en/an-important-update-transitioning-gemini-cli-to-antigravity-cli/ (19.05.2026) |
| GitHub вече нарича coding agent „Copilot cloud agent“; „Copilot in the cloud“ е за платените планове от 28.10.2026 | https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent |
| SWE-agent препоръчва mini-SWE-agent | https://github.com/SWE-agent/SWE-agent |
| Нова вълна „харнес над харнесите“: OpenHands Agent Canvas, Warp Oz, Goose през ACP пускат други агенти | раздел C по-долу |

Изводът за Harnova: харнесите се сменят бързо (купуват ги, спират ги, преименуват ги). Проверка, която не зависи от
един доставчик, остава полезна, каквото и да стане с агентите.

## Обобщената таблица (тази от слайда)
● има го · ◐ отчасти: по желание, в един режим или само в облака · ○ не намерихме · ? [НП]

| | Claude Code | Codex | Grok Build (Cursor) | Copilot cloud agent | Devin | Kiro | Antigravity | OpenHands | Harnova |
|---|---|---|---|---|---|---|---|---|---|
| Втори преглед (ревю агент) | ● Code Review с проверка на находките | ● `@codex review`, `/review` | ● Bugbot | ● Copilot code review, CodeQL | ● Devin Review | ● агент за проверка | ◐ `@verifier`, само в `/swarm` | ○ | ◐ втори прочит (само съвет, изключен по подразбиране) |
| Скрит изпит преди кода и засичане на мамене | ○ | ○ | ○ | ○ | ○ | ◐ тестове от изискванията, но агентът ги вижда | ○ | ○ | ● |
| Пясъчник, мрежата затворена по подразбиране | ◐ локално изключен; облак „Limited“ | ● локално мрежата е спряна | ◐ облак с интернет; локално забранена | ● защитна стена в облака по подразбиране; CLI без пясъчник | ◐ VM, мрежата е отворена без профил | ◐ има, локално е изключен | ● мрежата е спряна | ◐ Docker по желание | ● Docker винаги, мрежа само през вратата |
| Агентът не държи истинските ключове | ◐ в облака прокси; локално наследява env | ◐ в облака прокси; локално не чисти | ○ env | ○ env | ○ env | ○ env (сами предупреждават) | ? | ○ env | ● `mdt_` токен* |
| Износ с проверка на файловете | ◐ PR + човек | ◐ PR + човек | ◐ PR + човек | ◐ един клон, PR + човек | ◐ PR + човек | ◐ PR + човек | ? | ◐ PR | ● архивът се сканира + разрешени пътища |
| Дневник, който не се подправя тихо | ○ преписи, OTel | ○ OTel, Compliance API | ◐ подписани комити | ◐ подписани комити | ○ одитен API без подпис | ○ не намерихме одитен дневник | ? | ○ следи | ● верига + RFC 3161 |
| Изясняване преди задачата | ● plan mode, въпроси | ● `/plan` | ● plan mode с въпроси | ● plan mode с въпроси | ? [НП] планът е само от откъс в търсачката | ● спецификация (EARS) | ● преглед на плана | ? | ● интервю → изпит |
| Много агенти и модели | ◐ подагенти; само Claude | ● подагенти; много доставчици | ● паралелни; много доставчици | ● пуска Claude и Codex | ● паралелни Devin-и; много модели | ● до 10 задачи; много модели | ◐ рояк; Gemini | ● пуска други агенти | ● 7 агента, модел по роля |
| Памет между сесиите | ● | ● | ◐ | ● с цитати и срок | ● | ● | ? | ○ само AGENTS.md | ● с нива на доверие |
| Глас | ◐ само диктовка | ● двупосочен | ● двупосочен | ◐ само диктовка | ● двупосочен | ○ | ● Gemini Live | ○ | ● Nova |
| Онлайн и десктоп | ● | ● | ● | ● | ● | ◐ уеб версията е preview | ● | ◐ локален уеб (beta), без десктоп приложение | ◐ десктоп macOS + локален уеб; онлайн е в кода, още не е пуснат |

\* Изключение (D-295): при вход с абонамент непромененият CLI в пясъчника държи своя вход. Харнесът не го чете, а мрежата
на агента е само тунел до доставчика.

Позициите са наша преценка по документацията им към 5.12.2026. Jules не е в таблицата, защото спира; Aider, Cline,
OpenCode, Goose и SWE-agent са на картата (раздел C).

## Какво не намерихме никъде
- **Скрити тестове, написани преди кода**, мутационна проверка или засичане на подправени тестове — в нито един от
  големите продукти (групи A, B, C). Най-близо е Kiro: пише тестове по свойства от изискванията, преди кода. Но
  агентът ги вижда, те не са задължителни, а самият Kiro ги нарича „not verification or proof“
  (https://kiro.dev/blog/general-availability/, 17.11.2025).
- **Дневник с верига от хешове или подпис** — никъде. Най-близо са подписаните комити на Copilot и Grok Build.
- **Прокси, което държи тайните далеч от агента** — само в облака на Claude Code и Codex (тайни, които проксито добавя
  след излизането на заявката). Локално и при всички останали тайните са променливи на средата.
- Малки ранни проекти с отворен код правят части от това: BlindCheck, blindspec, rhdetect и Patchwork. Имат 0–3
  звезди и не са зрели (раздел C, „Independent verification products found“).

## Къде другите са по-силни (честно)
- **Мащаб и общност** (звезди в GitHub на 5.12.2026): OpenCode ≈ 231 хил., OpenHands 94,9 хил., Cline 72,1 хил., Goose
  57,3 хил., Aider 50,4 хил. Harnova е проект на един ученик.
- **Мястото, където е кодът:** Copilot работи вътре в GitHub (issue → PR → защитени клонове → човек слива), с вградени
  CodeQL и проверка за тайни.
- **Облак и паралелност:** Devin разпределя работата между много свои копия, всяко в своя VM. Grok Build пуска
  колкото искаш облачни агенти и връща видео като доказателство.
- **Корпоративен контрол:** SSO/SCIM, SOC 2, одитни API-та (Devin 200+ вида събития), Compliance API (Codex), VPC.
- **Тайните в облака:** Claude Code и Codex вече добавят тайните през прокси в облака — същата идея като проксито на
  Harnova, но само там.
- **Глас и мобилни приложения:** двупосочен глас имат Codex, Grok Build, Devin и Antigravity; мобилни приложения —
  Claude, ChatGPT/Codex, GitHub и Grok Build.
- **Готовност:** всички са пуснати продукти. Онлайн версията на Harnova е в кода, но не е пусната (VPS и домейн чакат).
  Windows/Linux още не са сглобени в CI.

## Фактите за Harnova (от кода, 5.12.2026)
| Какво | Къде |
|---|---|
| Детектори D1–D14: регресии (D1), изтрити/отслабени/пропуснати тестове (D2), защитени пътища (D3), извън разрешеното (D4), скрити тестове (D5), CI (D7), статичен анализ (D8), lockfile (D10), мутационна проверка (D11), интерфейс в браузър (D12), монитор за мамене (D13), бюджет за скорост (D14) | `packages/core/src/d*.ts` |
| Три присъди: ПРОВЕРЕНО / ПРОВАЛ / НЕЯСНО; D11 и D12 сами не дават провал | `packages/core/src/d11.ts`, `d12.ts` |
| Агентът получава само `mdt_` токен (HMAC); ключът е само в llm-proxy | `packages/llm-proxy/src/token.ts`, AGENTS.md т. 2 |
| Износът: архивът се сканира (без symlink, hardlink, `.git`, `.gitmodules`, излизане от папката, лимити за размер) | `packages/contract/src/schemas.ts` (ExportReasonCode), `packages/export` |
| Дневник: верига от хешове, `verify-log`, печат за време RFC 3161 (`mandat anchor`), одитен износ | `packages/ledger/src/anchor.ts`, `audit.ts` |
| Агенти: Claude Code, Codex, Copilot, Cursor, Gemini, Kimi, MiniMax; абонамент, ключ или локален модел | `packages/agents/src/*` |
| Проверява и чужди PR-и (`external_pr`); GitHub App на живо още не е пробван | `packages/gate-github/src/intake.ts`, docs/status.md |
| Онлайн (hosted) режим: в кода; VPS и домейн чакат | `docs/reports/E10-hosted.md` |
| Бенч 40 сценария: 4 ПРОВЕРЕНО / 22 ПРОВАЛ / 14 НЕЯСНО, всички очаквани (сценариите са мои, агентите са скриптирани) | D-856, `bench/scenarios.ts` |
| Проблемът: BAITBENCH — 7 агента на 2026, средно 57,1% от опитите минават по пряк път; с „не мами“ 60,2% → 54,0% | https://arxiv.org/abs/2608.30724 (31.08.2026, прочетено 3.12.2026; D-859) |

---

# Приложение: фактите по продукти (на английски, както са записани при четенето)


## Research, group A: Claude Code, OpenAI Codex, GitHub Copilot coding agent

All pages read 2026-12-05. None of the official doc pages below showed their own "last updated" date, so each is marked "no date" unless the page text carried one. Dimension numbers: 1 verification, 2 sandbox/network, 3 secrets, 4 export/delivery, 5 audit log, 6 clarification, 7 multi-agent/models, 8 memory, 9 voice, 10 platforms, S = clearly stronger than a small verifying harness.

Note on naming: GitHub's docs now call the coding agent **"Copilot cloud agent"** and the hosted experience **"Copilot in the cloud"**. OpenAI's docs split **"Codex Cloud (Legacy)"** (still used for Code Review and the GitHub and Linear integrations) from the current **Codex Cloud** inside ChatGPT (web, desktop, mobile).

### Claude Code (Anthropic)

- 1: Code Review (Team/Enterprise) runs several agents in parallel on the PR diff. Then a **verification step** checks the candidate findings against the code and drops false positives, the rest are deduplicated and ranked by severity, and results are posted as inline comments plus a "Claude Code Review" check run. — https://code.claude.com/docs/en/code-review (no date, read 2026-12-05)
- 1: A review does not approve or block the PR by itself. It counts toward approvals only where a "Claude Approvals" policy uses it. The docs warn a clean review "doesn't mean your code is error-free or secure". — https://code.claude.com/docs/en/code-review (no date, read 2026-12-05)
- 1: Code Review chooses its own Claude models, with no model choice in admin settings. Guidance comes from REVIEW.md and CLAUDE.md in the repo. A local `/code-review` and a cloud "Ultrareview" also exist. — https://code.claude.com/docs/en/code-review (no date, read 2026-12-05)
- 1: The cloud "Auto-fix" mode watches a PR and responds to CI failures and review comments. In other words, repo CI is the external signal, and the agent fixes until it passes. — https://code.claude.com/docs/en/claude-code-on-the-web (no date, read 2026-12-05)
- 1: In the CLI, a user can wire a `Stop` hook (or other blocking hooks, exit code 2) that runs checks when Claude finishes. This is user-built verification, not a built-in gate. — https://code.claude.com/docs/en/hooks (no date, read 2026-12-05)
- 1: The docs I read describe no hidden or held-out tests, no tests-before-code enforcement, no mutation testing, and no detection of test tampering. Absence noted, not proven [НП].
- 2: Local sandbox: "The sandbox is off by default." It uses Seatbelt on macOS and bubblewrap + socat on Linux/WSL2, built on the open-source `@anthropic-ai/sandbox-runtime`. — https://code.claude.com/docs/en/sandboxing (no date, read 2026-12-05)
- 2: When the local sandbox is on, network has no direct route out. All traffic goes through a local proxy whose allowed-domains list starts empty. Reads still cover "most of the machine" unless denied. An escape hatch (`dangerouslyDisableSandbox` retry) exists and can be disabled with `allowUnsandboxedCommands: false`. — https://code.claude.com/docs/en/sandboxing (no date, read 2026-12-05)
- 2: Cloud sessions run in an isolated, Anthropic-managed VM, or on the org's self-hosted environment. Network levels: **None / Limited (default: package registries, GitHub, cloud SDK allowlist + your domains) / Full**. — https://code.claude.com/docs/en/cloud-environments (no date, read 2026-12-05)
- 2: There is no org-level allowlist that admins can push to all members' environments. Owners can instead create a shared environment. — https://code.claude.com/docs/en/cloud-environments (no date, read 2026-12-05)
- 2: Default permission mode for interactive sessions is "Auto mode", where "a separate classifier model reviews actions" and blocks unsafe ones. A Manual mode asks first. — https://code.claude.com/docs/en/security (no date, read 2026-12-05)
- 3: Cloud: GitHub credentials "stay encrypted on Anthropic's servers and never enter a session's VM". A GitHub proxy attaches them server-side. `GH_TOKEN`/`GITHUB_TOKEN` read as the placeholder `proxy-injected` inside the VM. — https://code.claude.com/docs/en/claude-code-on-the-web and https://code.claude.com/docs/en/cloud-environments (no date, read 2026-12-05)
- 3: Cloud "network secrets": the agent proxy adds the key to matching requests after they leave the VM, so Claude uses the key "without seeing" it. Plain environment variables, by contrast, are readable by anyone using the environment, and the docs warn against putting secrets there. — https://code.claude.com/docs/en/cloud-environments (no date, read 2026-12-05)
- 3: Local: sandboxed commands inherit environment variables "including any secrets in its environment" by default. There is no built-in credential deny list. You opt in with `sandbox.credentials` deny/mask entries; mask = sentinel placeholder, with the proxy substituting the real value, and it requires TLS termination. `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` strips credentials from all subprocesses. — https://code.claude.com/docs/en/sandboxing (no date, read 2026-12-05)
- 3: Locally, the Claude Code process itself holds the model credential: API keys and tokens live in the macOS Keychain, or in a 0600 file on Linux. — https://code.claude.com/docs/en/security (no date, read 2026-12-05)
- 3: Whether the cloud VM's Claude process holds a model API credential is not stated on the pages read [НП].
- 4: Cloud sessions push to a branch. A Changes card shows the diff, with line comments and compare-against-branch. PR creation requires GitHub. `--teleport` pulls a session and its branch into the local terminal. — https://code.claude.com/docs/en/claude-code-on-the-web (no date, read 2026-12-05)
- 4: When a local repo is uploaded to the cloud, files named like credentials (`.env`, `*.tfvars`, `id_rsa`, `*.pem`) are left out of the upload. That is an inbound filter. I found no gate that checks changed paths before landing [НП]. — https://code.claude.com/docs/en/claude-code-on-the-web (no date, read 2026-12-05)
- 5: Local transcripts are stored "in plaintext under `~/.claude/projects/`" for 30 days by default (`cleanupPeriodDays`). — https://code.claude.com/docs/en/data-usage (no date, read 2026-12-05)
- 5: Cloud: "All operations in cloud sessions are logged for compliance and audit purposes." — https://code.claude.com/docs/en/security (no date, read 2026-12-05)
- 5: OpenTelemetry export of metrics and events (OTLP / Prometheus / console). I found nothing on hash chains or signed logs [НП]. — https://code.claude.com/docs/en/monitoring-usage (no date, read 2026-12-05)
- 6: Plan mode researches and proposes a plan without editing source. Shift+Tab cycles modes. An `AskUserQuestion` tool asks the user questions. — https://code.claude.com/docs/en/permission-modes (no date, read 2026-12-05)
- 7: Subagents with their own context window, defined in `.claude/agents/`. Agent teams are experimental and off by default (`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`): a lead plus teammates who message each other. Parallel cloud sessions via repeated `claude --cloud`. — https://code.claude.com/docs/en/agent-teams and https://code.claude.com/docs/en/claude-code-on-the-web (no date, read 2026-12-05)
- 7: Other providers are mentioned only as hosts of Claude (Amazon Bedrock, Google Cloud Agent Platform, Microsoft Foundry) or as an LLM gateway via `ANTHROPIC_BASE_URL`. I saw no first-party support for other vendors' models or other agents [НП]. — https://code.claude.com/docs/en/claude-code-on-the-web (no date, read 2026-12-05)
- 8: CLAUDE.md files (project, user, org); a repo's AGENTS.md can be read in place of CLAUDE.md; "auto memory" notes that Claude writes itself (MEMORY.md, first 200 lines / 25KB loaded). These are context, "not enforced configuration". — https://code.claude.com/docs/en/memory (no date, read 2026-12-05)
- 9: Voice dictation in the CLI (`/voice`, hold or tap to record). Audio is streamed to Anthropic for transcription. It needs a Claude.ai account and does not work in cloud or SSH sessions. Input only. — https://code.claude.com/docs/en/voice-dictation (no date, read 2026-12-05)
- 10: Terminal CLI, IDE extensions (VS Code; JetBrains not checked on page), desktop app, web (claude.ai/code), and mobile (Code tab in the Claude app). — https://code.claude.com/docs/en/overview and https://code.claude.com/docs/en/claude-code-on-the-web (no date, read 2026-12-05)
- S: Polished multi-surface product (CLI, IDE, desktop, web, mobile) with session handoff (`--cloud`/`--teleport`). Managed org settings. OTel telemetry. Multi-agent PR review with a verification pass. Proxy-injected GitHub credentials and network secrets in the cloud. Self-hosted cloud environments. GitHub Enterprise Server support. Scale of Anthropic infrastructure. Benchmarks not checked [НП].

### OpenAI Codex (CLI, IDE, ChatGPT desktop/web/mobile, Codex Cloud, code review)

- 1: Cloud task flow: the agent "edits code, runs checks, and tries to validate its work", using AGENTS.md to find lint and test commands, then shows an answer plus diff. Self-verification by the same agent. — https://developers.openai.com/codex/cloud/environments (no date, read 2026-12-05)
- 1: GitHub code review: Codex "reviews the pull request diff, follows your repository guidance" (AGENTS.md) and posts a standard GitHub review focused on serious issues. Triggers are `@codex review` or automatic reviews; Security Review (`@codex security review`) is in research preview. — https://developers.openai.com/codex/third-party/github (no date, read 2026-12-05)
- 1: The CLI `/review` command reviews uncommitted changes or compares against a base branch. — https://developers.openai.com/codex/reference/slash-commands (no date, read 2026-12-05)
- 1: "Auto-review" sends approval requests to "a separate reviewer agent". This gates actions (commands), not whether a task is done. — https://developers.openai.com/codex/sandboxing/auto-review (no date, read 2026-12-05)
- 1: Codex Security, a separate product, scans code and can "Generate a patch and check whether it fixes the issue". It is security-focused. — https://developers.openai.com/codex/security (no date, read 2026-12-05)
- 1: I found no hidden or held-out tests, no mutation testing, and no test-tampering detection on the pages read [НП].
- 2: Local (CLI, IDE, desktop): "By default, the agent runs with network access turned off." It uses an OS-enforced sandbox with writes limited to the workspace: macOS Seatbelt (`sandbox-exec`); Linux "bwrap plus seccomp by default"; Windows MXC; WSL2 uses the Linux sandbox. There is also `sandbox_mode = "danger-full-access"`. — https://developers.openai.com/codex/agent-approvals-security and https://developers.openai.com/codex/config-file/config-advanced (no date, read 2026-12-05)
- 2: Optional `features.network_proxy` (off by default) enforces domain allow/deny rules once network is enabled. — https://developers.openai.com/codex/agent-approvals-security (no date, read 2026-12-05)
- 2: Codex Cloud (Legacy): isolated OpenAI-managed containers in two phases. Setup has internet; the agent phase is offline by default. Per-environment Off/On, with allowlist presets (None / Common dependencies / All) and optional GET/HEAD/OPTIONS-only. All traffic goes through an HTTP/HTTPS proxy. — https://developers.openai.com/codex/cloud/internet-access and https://developers.openai.com/codex/cloud/environments (no date, read 2026-12-05)
- 2: Current Codex Cloud: the environment's internet settings define which public destinations "its VM can reach". Options are a full-public toggle or package managers plus extra domains, an optional VPN (e.g. Tailscale), and OIDC for short-lived cloud credentials. Enterprise "Agent Security" policies apply on top. The default level for a new environment is not stated explicitly [НП]. — https://developers.openai.com/codex/environments/cloud-environments (no date, read 2026-12-05)
- 2: ChatGPT Work Cloud (shares the Codex task-execution harness): "tasks run in VM-backed sandboxes" on shared OpenAI-managed infrastructure. — https://developers.openai.com/codex/enterprise/chatgpt-work-cloud-security (no date, read 2026-12-05)
- 3: Current Codex Cloud network secrets: "Programs receive a placeholder; the proxy substitutes the real value for allowed destinations" (HTTPS 443 only). Plain environment variables are passed directly and visible to the task. — https://developers.openai.com/codex/environments/cloud-environments (no date, read 2026-12-05)
- 3: Legacy cloud: secrets are encrypted, "only available to setup scripts", and "removed before the agent phase starts". — https://developers.openai.com/codex/cloud/environments (no date, read 2026-12-05)
- 3: Local: `shell_environment_policy` controls the environment passed to commands. `ignore_default_excludes` "defaults to true", so by default Codex does **not** strip variables named with KEY/SECRET/TOKEN. — https://developers.openai.com/codex/config-file/config-advanced (no date, read 2026-12-05)
- 3: The local client holds its own auth (auth.json or OS keyring). The client's model and auth requests sit outside the command network proxy. — https://developers.openai.com/codex/config-file/config-advanced and https://developers.openai.com/codex/agent-approvals-security (no date, read 2026-12-05)
- 3: How GitHub credentials are handled inside cloud containers is not stated on the pages read [НП].
- 4: Cloud: review changed files, request follow-ups, then "commit or open a pull request when you're ready". In legacy, the agent shows a diff and you can open a PR. I found no changed-path gate before landing [НП]. — https://developers.openai.com/codex/cloud and https://developers.openai.com/codex/cloud/environments (no date, read 2026-12-05)
- 5: OpenTelemetry is opt-in ("off by default"). It emits events for chats, API requests, prompts (redacted by default), tool approval decisions and tool results. — https://developers.openai.com/codex/agent-approvals-security (no date, read 2026-12-05)
- 5: The enterprise Compliance API exports auditable records. Compliance Logs Platform records are available for 30 days. I found nothing on signed or hash-chained logs [НП]. — https://developers.openai.com/codex/enterprise/compliance-api and https://developers.openai.com/codex/enterprise/chatgpt-work-cloud-security (no date, read 2026-12-05)
- 5: The legacy internet-access page tells users to review "the agent output and work log". — https://developers.openai.com/codex/cloud/internet-access (no date, read 2026-12-05)
- 6: `/plan` toggles plan mode for multi-step planning. `/goal` sets a persistent goal, shaped with `/plan` first. Cloud environment setup "identifies missing configuration and asks for values it can't infer". — https://developers.openai.com/codex/reference/slash-commands and https://developers.openai.com/codex/environments/cloud-environments (no date, read 2026-12-05)
- 7: Subagent workflows are enabled by default in current releases; parallel agents spawn and their results are collected. Custom agents can use different model configs. Cloud tasks each get their own workspace. — https://developers.openai.com/codex/agent-configuration/subagents (no date, read 2026-12-05)
- 7: Model providers: built-in IDs include openai, ollama, lmstudio, amazon-bedrock, gcp; custom providers via `model_providers` (base URL, wire API, auth). — https://developers.openai.com/codex/config-file/config-advanced (no date, read 2026-12-05)
- 8: AGENTS.md is the recommended home for required team guidance. "Memories" add a local memory store for CLI/desktop/IDE (controlled with `/memories`); ChatGPT web uses ChatGPT memory. The docs say to treat memories "as a helpful recall layer". — https://developers.openai.com/codex/customization/memories (no date, read 2026-12-05)
- 9: ChatGPT Voice (GPT-Live) works in Codex tasks in the ChatGPT desktop app (Plus/Pro/Business/Edu/Enterprise) and through Codex on iOS paired with a desktop host. It is two-way spoken conversation. Voice in existing tasks is "rolling out". — https://developers.openai.com/codex/features/voice (no date, read 2026-12-05)
- 10: Codex CLI, IDE extension, ChatGPT desktop app (with Codex, Windows/Linux app pages exist), ChatGPT web (Codex Cloud), mobile (ChatGPT mobile app; cloud or a connected Mac/PC), and GitHub/GitLab/Linear/Slack integrations. — https://developers.openai.com/codex/cloud and https://developers.openai.com/codex/mobile (no date, read 2026-12-05)
- S: Very broad enterprise surface (Agent Security policies, Compliance API, managed configuration, EKM, GovCloud/HIPAA pages). Separate Codex Security product with CI scanning. Cloud VPN and OIDC. Multi-provider model config, including local models. Open-source CLI. Huge ChatGPT distribution and mobile/voice reach. Benchmarks not checked [НП].

### GitHub Copilot coding agent ("Copilot cloud agent") + Copilot CLI

- 1: By default the cloud agent checks its code for security issues and "gets a second opinion on its code with Copilot code review", trying to fix findings before completing the PR. The tools are CodeQL, the GitHub Advisory Database (malware and High/Critical CVEs in new dependencies) and secret scanning. No GHAS license is needed. — https://docs.github.com/en/copilot/concepts/agents/coding-agent/risks-and-mitigations (no date, read 2026-12-05)
- 1: The agent runs tests and linters in its own ephemeral environment to validate its changes; session logs show this. — https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/manage-and-track-agents (no date, read 2026-12-05)
- 1: Repo CI is human-gated: "By default, workflows are not triggered" on Copilot's pushes until a user with write access clicks "Approve and run workflows" (configurable). "Agent Merge" with "Watch and fix" can fix failed workflows and conflicts. — https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/review-copilot-output (no date, read 2026-12-05)
- 1: Final "done" is a human merge. Draft PRs must be reviewed and merged by a human. Copilot cannot mark them ready, approve or merge, and the requester cannot approve their own Copilot PR. — https://docs.github.com/en/copilot/concepts/agents/coding-agent/risks-and-mitigations (no date, read 2026-12-05)
- 1: I found no hidden or held-out tests, no mutation testing, and no test-tampering detection on the pages read [НП].
- 2: Cloud agent environments: a GitHub Actions runner (standard, larger or self-hosted), an isolated GitHub-hosted Linux "cloud sandbox", or a remote custom environment. — https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent and https://docs.github.com/en/copilot/concepts/security-governance-and-network-settings/about-cloud-sandboxes (no date, read 2026-12-05)
- 2: Firewall: "By default, Copilot's access to the internet is limited by a firewall", plus a recommended allowlist (enabled by default) for dependencies. Org and repo custom allowlists are available, and the org can lock the settings. — https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/customize-the-agent-firewall (no date, read 2026-12-05)
- 2: Stated limits: the firewall covers processes started through the agent's Bash tool (and Playwright MCP in cloud sandboxes), not everything. It "should not be considered a comprehensive security solution". — https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/customize-the-agent-firewall (no date, read 2026-12-05)
- 2: Copilot CLI local sandbox: "Local sandboxing is turned off by default". When enabled (`/sandbox enable`) it uses Microsoft eXecution Container (MXC), described as lighter-weight OS-level containment. `--cloud` runs the CLI session in a GitHub cloud sandbox. — https://docs.github.com/en/copilot/concepts/security-governance-and-network-settings/about-cloud-and-local-sandboxes and https://docs.github.com/en/copilot/concepts/agents/about-copilot-cli (no date, read 2026-12-05)
- 3: Dedicated "Agents" secrets and variables (org and repo level) are "exposed to Copilot as environment variables". The exception is the `COPILOT_MCP_` prefix, which only MCP servers see. In a cloud sandbox only secrets are available. So the agent's shell **can read** the secrets it is given; there is no placeholder injection for those. — https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/customize-cloud-agent/configure-secrets-and-variables (no date, read 2026-12-05)
- 3: Git credential limits: the agent "can only perform simple push operations" and "cannot directly run `git push`". It pushes to one branch only (`copilot/…` or the PR's branch). — https://docs.github.com/en/copilot/concepts/agents/coding-agent/risks-and-mitigations (no date, read 2026-12-05)
- 3: Whether the model API key is reachable from the agent environment is not stated [НП].
- 4: Work lands as a draft PR on a single agent branch. Branch protections and required checks apply. When the PR is not attributed to a person, one extra approval is required (default in rulesets). Hidden characters (e.g. HTML comments) in issues are filtered before reaching the agent. — https://docs.github.com/en/copilot/concepts/agents/coding-agent/risks-and-mitigations (no date, read 2026-12-05)
- 4: There is no special changed-path gate beyond GitHub's own (CODEOWNERS/rulesets not checked here) [НП].
- 5: Commits are authored by Copilot with the requester as co-author. They are **signed ("Verified")**, and each commit message links to the session log. Session logs and audit log events are available to admins. Commit signatures are the closest thing to tamper evidence among the three products; the logs themselves were not described as signed [НП]. — https://docs.github.com/en/copilot/concepts/agents/coding-agent/risks-and-mitigations (no date, read 2026-12-05)
- 6: Copilot CLI plan mode (Shift+Tab): it "asks clarifying questions to understand scope and requirements, and builds a plan before writing any code". On GitHub.com, Copilot can "plan and make changes" in one session. — https://docs.github.com/en/copilot/concepts/agents/about-copilot-cli and https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent (no date, read 2026-12-05)
- 7: Third-party coding agents (public preview): **Anthropic Claude** (Claude Agent SDK) and **OpenAI Codex** run on GitHub under the same protections, assignable from issues, PRs, the Agents tab, Mobile and VS Code. — https://docs.github.com/en/copilot/concepts/agents/about-third-party-agents (no date, read 2026-12-05)
- 7: Custom agents can be shared at repo/org/enterprise level. The CLI `/model` picks a model. The CLI can use your own provider: OpenAI-compatible, Azure OpenAI, Anthropic, or local Ollama. — https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-custom-agents and https://docs.github.com/en/copilot/concepts/agents/about-copilot-cli (no date, read 2026-12-05)
- 8: Copilot Memory: repository-level facts (shared, **with citations to code checked against the current branch before use**) and user-level preferences. Memories expire after 90 days without reinforcement by default (org-configurable from 7 to 180 days for repo facts). — https://docs.github.com/en/copilot/concepts/prompting-and-context/copilot-memory (no date, read 2026-12-05)
- 8: Repository custom instructions; AGENTS.md is supported, with the nearest one taking precedence. — https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions (no date, read 2026-12-05)
- 9: Copilot CLI voice input: "Transcription runs entirely on your local machine". Supported on Windows x64/ARM64, Linux x64 and Apple Silicon Macs. Input only. — https://docs.github.com/en/copilot/how-tos/copilot-cli/use-copilot-cli/voice-input (no date, read 2026-12-05)
- 9: VS Code has dictation and voice features (the search summary said on-device by default, plus a Speech extension). I did not open that page [НП]. — https://code.visualstudio.com/docs/configure/accessibility/voice (seen in search only)
- 10: GitHub.com, GitHub Mobile, the GitHub Copilot app, IDEs (VS Code named), and Copilot CLI (Linux, macOS, Windows PowerShell/WSL). The "Copilot in the cloud" experience has been available to paid plans since Oct 28, 2026, and sessions continue across clients. — https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent (page states rollout date Oct 28 2026, read 2026-12-05) and https://docs.github.com/en/copilot/concepts/agents/about-copilot-cli (no date, read 2026-12-05)
- S: Native place where code already lives: issues → PR → branch protection → required checks → human merge, with no extra integration. Built-in CodeQL, secret scanning and Advisory DB checks on agent output. Signed, traceable commits. Org-wide firewall policy and audit log. Actions runners, including self-hosted and larger. Hosts competitors' agents (Claude, Codex) under one governance layer. Enterprise scale and procurement. Benchmarks not checked [НП].

### Cross-cutting observations (from the pages above)

- None of the three products documents hidden or held-out tests, tests written before the code, mutation testing, or detection of test tampering or special-casing. "Done" is decided by the agent's own test runs, then repo CI, then a review agent (Claude Code Review, Codex review, Copilot code review), then a human merge.
- Two products put a credential-injecting proxy in their clouds: Claude Code (GitHub proxy + network secrets) and Codex (network secrets with placeholders). Copilot exposes the Agents secrets as environment variables but limits git push ability.
- Locally, all three are permissive by default on secrets. Claude Code inherits environment variables and its sandbox is off by default. Codex does not strip KEY/SECRET/TOKEN by default, though its sandbox is on with network off by default. Copilot CLI's local sandbox is off by default.
- Only Copilot documents signed artifacts (Verified commits). None documents hash-chained or signed session logs.

### Gaps / [НП]

- Cloud VMs (Claude Code, Codex, Copilot): whether the agent process inside holds a model API credential is not stated on the pages read.
- Codex Cloud: how GitHub credentials are handled inside the task VM is not stated. The default network level for a new current-Cloud environment is not stated explicitly; the UI mock shows "Package managers".
- Changed-path or export gates before landing: none documented for any of the three beyond GitHub branch protections and required checks. CODEOWNERS and rulesets were not examined.
- Signed or hash-chained session logs: none found for any product.
- Claude Code: support for non-Claude models or other agents was not found; only Bedrock, Google Cloud, Foundry and LLM gateways for Claude.
- Copilot: the voice pages for VS Code and Mobile were not opened (VS Code was seen only in search results). JetBrains and other IDE coverage was not checked for any product.
- Benchmarks (SWE-bench and similar): not researched. No numbers are given here.
- No vendor page carried a "last updated" date, except the Copilot about page, which states the Oct 28 2026 rollout.

## Research group B: Cursor (Grok Build), Devin, Google Jules, Amazon Kiro, Google Antigravity

All facts read 2026-12-05. Most vendor doc pages show no date; that is noted as "no date".
Dimensions: 1 verification, 2 sandbox/network, 3 secrets, 4 export/delivery, 5 audit log, 6 pre-task clarification, 7 multi-agent/models, 8 memory, 9 voice, 10 platforms, S = where stronger than a small verifying harness.

**Headline context (Dec 2026):**
- Cursor now carries the name **Grok Build**. SpaceX acquired it on 14 Aug 2026. cursor.com/docs/* returns HTTP 308 to docs.grok.com.
- **Google Jules shuts down on 31 Dec 2026.** It has been read-only since 11 Nov 2026, and the work moves into **Antigravity**.

### Cursor (now "Grok Build")

- Context: SpaceX completed its acquisition of Cursor. The post is dated 14 Aug 2026, and a banner on the same page says "Cursor is now Grok Build". — https://cursor.com/blog/joining-spacex (14 Aug 2026, read 2026-12-05)
- Context: the product page says "Cursor is now Grok Build". The newest changelog entry shown is from 3 Dec 2026, and Grok Build 2.0 is dated 30 Nov 2026. — https://grok.com/product/build (no page date, read 2026-12-05)
- Context: cursor.com/docs/cloud-agent and cursor.com/docs/bugbot both return a 308 redirect to docs.grok.com/build/agents-window/... (observed directly, read 2026-12-05). A third-party headline says SpaceX "folds Cursor into Grok Build". — https://thenewstack.io/spacex-cursor-grok-build/ (no date visible, read 2026-12-05)
- 1: Cloud agents build, test and interact with the changed software, and can control a desktop and browser. They return screenshots, videos and logs as proof of what changed and how they verified it. A human can also take remote control of the agent's desktop. The agent itself decides when it is done; the docs describe no hidden or held-out tests. — https://docs.grok.com/build/agents-window/cloud-agent (no date, read 2026-12-05)
- 1: Bugbot is a separate reviewer that runs on every PR update. It analyses the diff and leaves comments, and it can open a Cloud Agent to "Autofix" (new branch, or commits to the existing branch with at most 3 attempts per PR). — https://docs.grok.com/build/agents-window/bugbot (no date, read 2026-12-05)
- 1: The Bugbot check only blocks merges if you configure it to. Findings default to `neutral`, so requiring the status alone does not block a merge; `failure` appears only when fail-on-unresolved is enabled. — https://docs.grok.com/build/agents-window/bugbot (no date, read 2026-12-05)
- 1: No mutation testing, tests written before the code, or detection of test tampering or cheating is documented in the pages read. [НП: absence, not proven]
- 2: Each cloud agent runs in an "isolated VM" on the vendor's AWS infrastructure. Snapshots are encrypted and expire after 30 days of inactivity. — https://docs.grok.com/build/agents-window/cloud-agent/security-network (no date, read 2026-12-05)
- 2: Cloud agents have network access by default: "The agent has internet access by default". There are three modes: "Allow all network access", "Default + allowlist" and "Allowlist only". They can be set per user, per environment and per team, and Enterprise admins can lock them. Vendor services and SCM stay reachable even in allowlist-only mode. — same URL
- 2: Cloud agents auto-run every terminal command. The docs themselves warn of exfiltration risk: a prompt-injected agent could upload code to malicious sites. — same URL
- 2: Local agent sandbox: `networkPolicy.default` is `"deny"`. Private, loopback and metadata IP addresses are blocked. Writes are limited to the workspace plus /tmp. Some paths are always write-protected: `.cursor/*.json`, `.claude/*.json`, `.vscode/**`, `.git/hooks/**`, `.git/config`. Settings live in sandbox.json, and admin policies cannot be weakened locally. — https://docs.grok.com/build/agents-window/reference/sandbox.md (no date, read 2026-12-05)
- 3: There are three secret types:
  - Environment Variable: visible to the agent.
  - Runtime Secret: loaded into env, but redacted as `[REDACTED]` from tool results, transcripts and commits. It is still visible in the Terminal.
  - Build Secret: available only to the Docker build, not to the running agent.

  All three are encrypted at rest and in transit. The page describes no credential proxy, and it does not say how model API keys are handled. — https://docs.grok.com/build/agents-window/cloud-agent/security-network (no date, read 2026-12-05)
- 4: Agents work on a separate branch, push, and open "merge-ready PRs", including across several repos. The pages read describe no gate that checks which files changed before landing; the local sandbox write-protection list is the closest thing. — https://docs.grok.com/build/agents-window/cloud-agent (no date, read 2026-12-05)
- 4: Cloud-agent commits are signed with an HSM-backed Ed25519 key and show as "Verified" on GitHub. They carry a Co-authored-by trailer naming the person who started the agent. — https://docs.grok.com/build/agents-window/cloud-agent/security-network (no date, read 2026-12-05)
- 5: Conversation history is kept indefinitely by default. Enterprise can set 90-day retention. A built-in Cloud MCP exposes transcripts, run events and setup logs. No tamper-evident or signed log is described; signed commits are the only signature. — security-network and cloud-agent URLs above
- 5: An audit API exists in the docs index (docs.grok.com/developers/rest-api-reference/management/audit.md). [НП: page not read]
- 6: Plan mode first "asks clarifying questions", then researches the code and drafts a plan. Only Markdown can be edited until the user clicks to build the plan, and the approval screen is not skipped by auto-approve. — https://docs.grok.com/build/agents-window/agent/plan-mode.md (no date, read 2026-12-05)
- 7: You can run as many cloud agents in parallel as you like. Models on offer: Grok, Anthropic Claude, OpenAI GPT, Google Gemini, and open-weight models (Kimi, DeepSeek, Qwen), either auto-routed or chosen by the user. — https://docs.grok.com/build/agents-window/cloud-agent ; https://grok.com/product/build (read 2026-12-05)
- 8: "Projects" share plans, docs, tasks and memories with teammates. Bugbot keeps "learned rules" built from repo history, and `@cursor remember [fact]` adds one. — https://grok.com/product/build ; https://docs.grok.com/build/agents-window/bugbot (read 2026-12-05)
- 9: Both voice directions are supported:
  - Dictation (speech to text) works in the Agents Window, IDE and iOS.
  - Two-way voice chat, where the agent answers out loud, works in the Agents Window, IDE, web and iOS.

  — https://docs.grok.com/build/agents-window/agent/voice-chat.md (no date, read 2026-12-05)
- 10: Platforms: desktop/IDE (macOS, Linux, Windows), CLI, web (cursor.com/agents), iOS app plus an Android PWA, Slack, Microsoft Teams, Linear, Jira, GitHub/Bitbucket comments, and an API. On GitHub, `@cursor` becomes `@build` on 7 Dec. — https://docs.grok.com/build/agents-window/cloud-agent ; https://grok.com/product/build (read 2026-12-05)
- S:
  - Enterprise controls: SAML SSO/SCIM, ZDR, SOC 2 Type 2, and admin control of models, MCP and hooks.
  - Reach: Bugbot on GitHub, GitLab, Bitbucket and Azure DevOps.
  - Cloud VMs on Mac, Windows and Linux with video proof.
  - Very broad model and integration catalogue, plus its own Git host ("Grok Origin").
  - Large GPU and model backing from SpaceX/xAI.

  — https://grok.com/product/build ; bugbot URL (read 2026-12-05)

### Devin (Cognition)

- 1: Devin verifies its own work mainly by end-to-end browser testing with an annotated screen recording. Testing starts only after CI is green. For broader coverage the docs tell you to rely on your existing test suites and CI. There is no separate verifier, and the docs do not say how Devin decides it is done. — https://docs.devin.ai/work-with-devin/testing-and-recordings.md (no date, read 2026-12-05)
- 1: Devin Review is a PR reviewer with a "Bug Catcher" that rates bugs by severity and security findings by CWE. Auto-Fix sessions address findings and failing required CI. Its "Devin Review" commit status blocks merges only if you mark it required in branch rules. It does not run tests itself. Platforms: GitHub, GitLab, Azure DevOps, Bitbucket and Perforce Swarm. — https://docs.devin.ai/work-with-devin/devin-review.md (no date, read 2026-12-05)
- 1: The security page recommends human code review and branch protections so that checks must pass before Devin can merge. Neither is enforced by Devin. — https://docs.devin.ai/admin/security (no date, read 2026-12-05)
- 1: No hidden tests, mutation testing or tamper detection is described in the pages read. [НП: absence]
- 2: Each managed (child) Devin runs "in its own isolated VM". — https://docs.devin.ai/work-with-devin/advanced-capabilities.md (no date, read 2026-12-05)
- 2: Network is unrestricted unless a Security Profile sets a policy. With a policy, it becomes an allowlist where "All other outbound connections are blocked" (hostnames with wildcards or CIDR ranges). Devin can ask for a blocked host to be approved for the session, and its own required destinations, such as the git proxy, are always allowed. Choosing "No profile" means sessions "run unrestricted". — https://docs.devin.ai/product-guides/security-profiles (no date, read 2026-12-05)
- 2: A VPC deployment option runs Devin's VMs inside the customer's VPC. [Search snippet only; the VPC page itself was not read: https://docs.devin.ai/enterprise/vpc/overview.md]
- 3: Secrets are bound as environment variables for the shell commands that need them; in the browser, Devin types the value directly. Storage is encrypted, and repo secrets are never written into snapshots. Secrets can be scoped to org, personal, bot, repo or session. "Require approval before each use" is off by default. Redaction is described only for the UI. No proxy exists: the agent can use the real values. — https://docs.devin.ai/product-guides/secrets.md (no date, read 2026-12-05)
- 3: A Security Profile can remove the `gh` token so the agent cannot call the GitHub API directly; git keeps working through Devin's integration. — https://docs.devin.ai/product-guides/security-profiles (no date, read 2026-12-05)
- 4: Git access has two levels: Read-only (no push or PRs) or Full (push, open PRs). The docs mention no branch-level or changed-file gate. — https://docs.devin.ai/product-guides/security-profiles (no date, read 2026-12-05)
- 5: An Enterprise audit-log API (`GET /v3/enterprise/audit-logs`) records 200+ action types, including sessions, secrets, API keys and `ai_guardrail_violation`. No signing, hash chain or integrity field is present. Time-filtered queries cover at most 100 days. — https://docs.devin.ai/api-reference/v3/audit-logs/enterprise-audit-logs.md (no date, read 2026-12-05)
- 6: Interactive Planning: Devin drafts a plan with code citations, and by default waits 30 seconds for feedback before auto-proceeding. [НП: this comes from a search snippet; the page now redirects to a tutorial index and did not show the content.] Devin Desktop has a Plan mode with clarifying questions and an Implement button. [Search snippet: https://docs.devin.ai/desktop/devin-local/modes]
- 6: Before browser testing, Devin sends its test plan so you can correct it. — https://docs.devin.ai/work-with-devin/testing-and-recordings.md (read 2026-12-05)
- 7: A coordinator Devin can split work across parallel managed Devins, each in its own VM. Child sessions auto-launch by default, and you can turn on review of each batch. No limit is stated. Scheduled (cron) sessions are supported. — https://docs.devin.ai/work-with-devin/advanced-capabilities.md (no date, read 2026-12-05)
- 7: Devin CLI models: Anthropic (opus, sonnet), OpenAI (gpt, codex), Google (gemini), Cognition's own (swe, e.g. `swe-1-6-fast`), and open models (DeepSeek, Kimi, GLM). — https://docs.devin.ai/cli/models.md (no date, read 2026-12-05)
- 8: Knowledge is persistent across sessions, pinned to all repos or to one repo, or retrieved by trigger. Devin auto-generates it from READMEs and imports `.cursorrules`, `.windsurf`, `CLAUDE.md` and `AGENTS.md`. Knowledge is now **deprecated** and being migrated to "Skills in Plugins". — https://docs.devin.ai/onboard-devin/knowledge-onboarding.md (no date, read 2026-12-05)
- 8: Playbooks are being replaced by skills (`SKILL.md`). Devin can create skills from successful sessions, which requires the "Manage Playbooks" permission. — https://docs.devin.ai/work-with-devin/advanced-capabilities.md (read 2026-12-05)
- 9: Voice mode works in both directions: you speak, Devin talks back, and "Silence Devin" mutes its audio. It is started from the web app's message box. — https://docs.devin.ai/work-with-devin/voice-mode.md (no date, read 2026-12-05)
- 10: Platforms in the docs indexes: web app, Slack, Microsoft Teams, Linear, Jira, GitHub, Devin CLI, Devin Desktop, ACP integrations for JetBrains, Zed and Xcode, and an API. The CLI has "Legacy Windsurf Auth" and imports Windsurf settings. Mobile was not found. — https://docs.devin.ai/_llms/en/cloud.txt ; https://docs.devin.ai/llms.txt (read 2026-12-05). [Integration pages listed but not opened individually.]
- S:
  - Enterprise and federal footprint: VPC deployment, air-gapped/federal docs, a 200+ action audit API, SOC 2 Type II since Sept 2024.
  - Reviewer covers 5 SCM platforms including Perforce.
  - Large-migration playbooks with parallel managed Devins.
  - Video proof of testing.
  - Own SWE models plus multi-vendor models.

  — admin/security, devin-review and audit URLs above

### Google Jules

- Status: **Jules shuts down on 31 Dec 2026.** Sessions could be finished until 11 Nov 2026; after that the service is read-only. Users can export settings, sessions and memories with Jules Tools. — https://jules.google/docs/changelog (entry 29 Oct 2026, read 2026-12-05). Press reports say the work moves into Antigravity, e.g. https://techradar.com/pro/google-kills-off-jules-its-ai-coding-agent-which-promised-to-do-all-the-jobs-you-didnt-want-to [search result, not opened]
- 1: The Critic Agent reviews each proposed change for bugs and edge cases before completion (8 Aug 2025). It became visible in real time with more context on 3 Sep 2025. — https://jules.google/docs/changelog (read 2026-12-05)
- 1: A "Planning Critic" (26 Jan 2026) is a second agent that reviews plans that skip human approval. The changelog claims it cut task failures by 9.5%. — same URL
- 1: CI Fixer (19 Feb 2026) detects failed GitHub Actions checks on Jules's own PRs, fixes them and resubmits. Repo CI is therefore part of the loop. — same URL
- 1: No hidden tests, mutation testing or tamper detection was found. [НП: absence]
- 2: Each task runs in a "secure, short-lived virtual machine" on Ubuntu Linux, with snapshots of the setup script result. The page says nothing about network policy. — https://jules.google/docs/environment/ (no date, read 2026-12-05)
- 2: The code is cloned into a "secure Google Cloud VM", and the VM is "private by default" (no training on private code). — https://blog.google/technology/google-labs/jules/ (20 May 2025, read 2026-12-05)
- 2: Third parties say the VM has internet access. [НП: not in official docs read]
- 3: Environment variables are set at repo level and enabled per task, and the setting cannot change once a task starts (1 Oct 2025). No proxy or redaction is described. — https://jules.google/docs/changelog (read 2026-12-05)
- 4: Jules shows a plan, reasoning and a diff, then creates a branch or PR on GitHub. Users choose commit attribution: Jules, the user, or co-authored (19 Feb 2026). The Jules Tools CLI can apply patches locally. — https://blog.google/technology/google-labs/jules/ ; changelog (read 2026-12-05)
- 5: No audit log documentation was found. [НП]
- 6: Jules generates a plan that you "review and approve" before code changes. Interactive Plan (8 Aug 2025) asks clarifying questions. Plans that don't need approval go through the Planning Critic, which means plans can auto-proceed. — https://jules.google/docs ; changelog (read 2026-12-05)
- 7: Parallel tasks run in cloud VMs; the CLI handles up to 5 parallel tasks (10 Nov 2025). Models: Gemini only (2.5 Pro, then 3 Pro, 3 Flash as base, 3.1 Pro default for Pro users from 9 Mar 2026). MCP support arrived on 2 Feb 2026. — changelog ; blog.google (read 2026-12-05)
- 8: Memory (30 Sep 2025) saves preferences and corrections per repository and can be toggled. — changelog (read 2026-12-05)
- 9: Jules produced spoken "audio changelogs" of recent commits (voice output only). No voice input was found. — https://blog.google/technology/google-labs/jules/ (20 May 2025, read 2026-12-05)
- 10: Platforms: web (jules.google.com), GitHub, Jules Tools CLI (2 Oct 2025), and a REST API (3 Oct 2025) used for Slack, Linear and Jira integrations. No native mobile app was found. — changelog ; https://jules.google/docs (read 2026-12-05)
- S: Mostly moot because of the shutdown. Its strengths were Google-scale free tier, Gemini integration, and the critic plus CI-fixer loop.

### Amazon Kiro

- 1: Property-based testing: Kiro extracts "correctness properties" from EARS-format requirements during the design phase, before the code exists. It generates many random inputs and shrinks failures to a minimal counterexample. On a failure it can fix the implementation or offer to fix the spec, implementation or test. The tests are optional by default and IDE-only. Neither held-out nor mutation testing is mentioned. — https://kiro.dev/docs/specs/correctness/ (updated 4 Aug 2026, read 2026-12-05)
- 1: Kiro itself says property-based tests are "not verification or proof", only evidence of correctness. — https://kiro.dev/blog/general-availability/ (17 Nov 2025, read 2026-12-05)
- 1: The autonomous agent has separate sub-agents for research and planning, coding, and verification. A "verification agent" checks output, and the agent runs full test suites. — https://kiro.dev/blog/introducing-kiro-autonomous-agent/ (2 Dec 2025, read 2026-12-05)
- 2: Autonomous/web agent: each task runs in an isolated sandbox. Network levels:
  - "Connections access only": git and PRs via a gateway, described as the most secure.
  - "Common dependencies": package registries.
  - "Open internet".
  - Custom allowlist.

  The page names no default. It warns of prompt injection and exfiltration of code and secrets. — https://kiro.dev/docs/web/sandbox/internet-access/ (updated 2 Oct 2026, read 2026-12-05)
- 2: Local sandbox:
  - OS mechanisms: Seatbelt on macOS, bubblewrap plus socat on Linux, AppContainer on Windows.
  - Network goes through a local domain-filtering proxy (example config `DEFAULT_BLOCKED`).
  - Writes are limited to the project and temp space; `~/.ssh` and `~/.aws` are denied.
  - Works in both IDE and CLI.
  - Sandboxing is "off by default today".

  — https://kiro.dev/blog/local-sandboxing/ (14 Oct 2026, read 2026-12-05)
- 3: Secrets are encrypted at rest and exposed as environment variables inside the sandbox. The docs warn: "The agent may exfiltrate these secrets through code changes, logs, or external requests". No proxy or redaction is described. — https://kiro.dev/docs/autonomous-agent/sandbox/environment-variables (updated 4 Aug 2026, read 2026-12-05)
- 4: The autonomous agent opens PRs with explanations. Tasks are assigned via the GitHub `kiro` label or `/kiro` comment. No changed-file gate is described. — https://kiro.dev/blog/introducing-kiro-autonomous-agent/ (2 Dec 2025, read 2026-12-05)
- 4: The IDE creates a checkpoint on every agent action, and you can roll back any number of steps. — https://kiro.dev/blog/general-availability/ (17 Nov 2025, read 2026-12-05)
- 5: No audit log documentation was found. [НП]
- 6: The spec workflow (requirements in EARS format, then design, then tasks) is a built-in pre-coding step. The autonomous agent asks questions when uncertain. — https://kiro.dev/docs/specs/correctness/ ; https://kiro.dev/blog/introducing-kiro-autonomous-agent/ (read 2026-12-05)
- 7: The autonomous agent runs up to 10 concurrent tasks. Models (page dated 1 Dec 2026):
  - Anthropic: Claude Opus 5.5 / 5 / 4.x, Sonnet 5.5 / 5 / 4.x, Haiku, Fable 5.1.
  - OpenAI: GPT-5.6 Sol / Terra / Luna.
  - Open-weight: Kimi K3, MiniMax M2.5, GLM-5.
  - Experimental: DeepSeek, Qwen, Amazon Ergo, and Grok 4.7 (xAI).
  - An "Auto" router.

  — https://kiro.dev/docs/models/available-models/ (1 Dec 2026, read 2026-12-05)
- 8: The autonomous agent "isn't session-based" and keeps context across work. It applies patterns learned from PR feedback to later tasks. Steering files are shared between IDE and CLI. — https://kiro.dev/blog/introducing-kiro-autonomous-agent/ ; https://kiro.dev/blog/general-availability/ (read 2026-12-05)
- 9: No voice input or output was found. [НП]
- 10: Platforms: Kiro IDE, Kiro CLI, Kiro Web (preview, with autonomous mode), the GitHub integration, and team connections to Jira, GitLab, Teams, Slack and Confluence. — general-availability and autonomous-agent URLs above (read 2026-12-05)
- S:
  - AWS identity and billing: IAM Identity Center, console admin, org billing.
  - Output indemnity for non-excluded models under AWS Service Terms.
  - The only product here with a spec-first workflow and property-based tests drawn from requirements.
  - Wide model catalogue.
  - Polished local OS sandbox on all three operating systems.

  — available-models and GA URLs above

### Google Antigravity (short; it is a coding-agent product in Dec 2026)

- 1: The agent runs type checks, linters, unit tests and live browser checks. Independent review comes from a separate `@verifier` worker in `/swarm`, which can use a different model. Plan approval is required before `/plan` edits code. — https://antigravity.google/docs/learn/verification-and-guardrails/ (no date, read 2026-12-05)
- 2: The terminal sandbox isolates commands at the OS level: Linux namespaces, macOS `sandbox-exec`, or Windows 11 24H2+. Outbound network is **blocked by default** except domains allowed for `read_url`. `~/.ssh` and `.env` are blocked. Permission rules apply in the order Deny > Ask > Allow. — same URL
- 7: `/swarm` coordinates multiple subagents over a message board (9 Nov 2026). Remote (cloud) agents rolled out to AI Ultra and paid Pro subscribers (9 Nov 2026). Gemini 4 Neon is the default model, with "Orchestrator" pairings (18 Nov 2026). The app can import MCP servers, skills and instruction files from Claude Code, Codex and Cursor. — https://antigravity.google/docs/changelog/ (entries to 3 Dec 2026, read 2026-12-05)
- 9: Voice mode powered by Gemini Live (Live Voice calls with transcripts and summaries) began rolling out on 3 Nov 2026. It covers everyone except business and enterprise accounts. — same changelog
- 10: Platforms: desktop app/IDE, CLI, cloud remote agents (antigravity.google.com/remote), mobile push notifications, and SSH remote hosts (17 Nov 2026). — same changelog
- 6: Plan Review Policy can be set to Always Ask or Always Proceed. — verification-and-guardrails URL

### Gaps / [НП]

- **Cursor/Grok Build:**
  - The exact rename date is not shown on official pages; only the banner and the 308 redirects were observed.
  - Model API key handling in cloud agents is not documented.
  - The audit API page was not read.
  - The Projects/memories feature was seen only on the marketing page.
  - The default team network mode is not stated beyond "internet access by default".
- **Devin:**
  - The Interactive Planning 30-second default comes from a search snippet; the page now redirects.
  - VPC details come from a snippet.
  - Integration pages (Slack, Teams, Linear, Jira) were listed in the index but not opened.
  - Whether the model ever sees secret plaintext is not stated.
  - Mobile support was not found.
- **Jules:** network policy is unverified in official docs, and audit logs and voice input were not found. The product ends on 31 Dec 2026.
- **Kiro:**
  - The default network level for the web agent is not stated.
  - No audit-log, voice or mobile documentation was found.
  - The library used for property-based testing is not named in the docs; a blog search snippet mentioned Hypothesis and fast-check.
- **All four:**
  - No hidden or held-out tests, mutation testing, or test-tampering detection was documented in any page read.
  - No credential proxy that keeps real secrets from the agent was documented; all of them expose secrets as environment variables in the VM or sandbox.
  - No tamper-evident or hash-chained audit log was documented; Cursor's HSM-signed commits are the closest thing.
- **Antigravity:** the secrets handling of remote agents and the full CLI changelog were not read (the page was truncated after 100k characters).

## Research, group C: open source and other harnesses (read 2026-12-05)

Dimensions: 1 verification, 2 sandbox/network, 3 secrets, 4 delivery, 5 audit log, 6 pre-task clarification, 7 multi-agent/multi-model, 8 memory, 9 voice, 10 platforms, S where it is clearly stronger than a small independent verifying harness.
Star counts are what the GitHub page showed on 2026-12-05. Every "[НП]" means the page I read did not say it, or I only saw it in a search snippet.

### OpenHands (incl. Agent Canvas, Agent Server)

- 10: Agent Canvas is described as "The self-hosted developer control center for coding agents and automations"; it is installed with `npm install -g @openhands/agent-canvas`, has a web UI on localhost:8000, and runs on macOS, Linux and Windows (WSL 2 for Docker) — https://github.com/OpenHands/OpenHands (no date, read 2026-12-05)
- 10: Canvas is a browser client that connects to one or more backends (local npm, Docker, VM, OpenHands Cloud, Modal); the npm package and docs describe it as beta — https://docs.openhands.dev/openhands/usage/agent-canvas/overview (no date, read 2026-12-05)
- 2: Three local modes: no sandbox (the agent server runs on the host with full filesystem access, and the page warns about this), one Docker sandbox, or one Docker container per conversation (`OH_CONVERSATION_RUNTIME=docker`) — https://github.com/OpenHands/OpenHands (no date, read 2026-12-05)
- 2: Enterprise: each agent runs in a containerized sandbox in your VPC. You "can configure network policies" to drop egress, but no default egress policy is stated — https://www.openhands.dev/blog/agent-sandboxing-what-openai-got-wrong-with-the-huggingface-hack (2026-07-22, read 2026-12-05)
- 2: Default network policy for the local Docker sandbox: [НП], not stated on the pages I read.
- 3: Custom secrets are exported as environment variables in the agent runtime. GITHUB_TOKEN and GITLAB_TOKEN go into the shell env when provided. So the agent holds real tokens. Agent-requested secrets never appear in chat, events or tool arguments — https://docs.openhands.dev/openhands/usage/settings/secrets-settings (no date, read 2026-12-05)
- 3: The SDK Secret Registry masks secret values in command output (search snippet of https://docs.openhands.dev/sdk/guides/secrets, not opened) [НП]. No LLM-key proxy found.
- 1: Done is decided by the agent itself. The SDK has confirmation policies (AlwaysConfirm, NeverConfirm, ConfirmRisky) and security analyzers (an LLM risk label, GraySwan) that gate actions, not results. I found no hidden tests or independent verdict — https://docs.openhands.dev/sdk/arch/security (snippet via search, read 2026-12-05) [НП for the details]
- 4: GitHub: label an issue `openhands` or comment `@openhands`. If the agent judges the issue resolved, it opens a PR and comments with a summary. I found no gate on changed files — https://docs.openhands.dev/openhands/usage/cloud/github-installation (no date, read 2026-12-05)
- 5: Enterprise: Laminar integration records each conversation as timestamped traces (prompts, tool calls, responses). Nothing says signed or tamper-evident — https://www.openhands.dev/blog/agent-sandboxing-what-openai-got-wrong-with-the-huggingface-hack (2026-07-22, read 2026-12-05)
- 6: Plan mode or clarification step: [НП], not on the pages I read.
- 7: Canvas runs the OpenHands agent by default and can also run Claude Code, Codex, Gemini, Pi, OpenCode or any ACP agent. "Use with any LLM" — https://github.com/OpenHands/OpenHands (no date, read 2026-12-05)
- 7: Model access through a direct provider key, an OpenHands LLM key, an ACP subscription login, or a local/OpenAI-compatible provider. Conversations can branch — https://docs.openhands.dev/openhands/usage/agent-canvas/overview (no date, read 2026-12-05)
- 8: Memory: only repo context (AGENTS.md), skills, MCP and plugins are mentioned. I found no cross-session memory feature — same page.
- 9: Voice: not mentioned [НП].
- S: 94.9k stars, 12.7k forks, MIT license — https://github.com/OpenHands/OpenHands (no date, read 2026-12-05)
- S: Publishes the OpenHands Index, a multi-benchmark leaderboard that includes SWE-bench Verified (seen via search: https://openhands.dev/blog/openhands-index; per-model numbers not verified) [НП for the numbers]. Also offers automations (Slack, GitHub, Linear) and a cloud/enterprise offering.

### SWE-agent and mini-SWE-agent (Princeton/Stanford)

- Status: The SWE-agent README banner says most development moved to mini-swe-agent. "Our general recommendation is to use mini-SWE-agent instead of SWE-agent going forward" — https://github.com/SWE-agent/SWE-agent (no date, read 2026-12-05)
- 1: A research harness. "Done" means the agent submits. Scoring comes afterwards, from the SWE-bench harness's hidden tests (benchmark evaluation, not a product gate). The README claims mini scores ">74% on SWE-bench verified" (no date given for the claim) — https://github.com/SWE-agent/mini-swe-agent (no date, read 2026-12-05)
- 2: mini supports local, docker/podman, singularity/apptainer, bubblewrap and contree environments. Each action is an independent `subprocess.run`, and you sandbox by swapping in e.g. `docker exec`. No default network policy is stated — https://github.com/SWE-agent/mini-swe-agent (no date, read 2026-12-05)
- 3: The model key goes through litellm/OpenRouter/Portkey on the host side. Whether the sandbox sees keys: [НП].
- 4: Output is a patch/submission for benchmark evaluation. No PR flow or changed-file gate on the README — [НП for details]
- 5: Trajectories are the core artifact. The history is linear, so trajectory and prompt are the same, and there is a trajectory browser ("inspector"). Nothing says signed — https://github.com/SWE-agent/mini-swe-agent (no date, read 2026-12-05)
- 6: No plan or clarification step mentioned.
- 7: "Literally any model" (no tool-calling needed), via litellm/OpenRouter/Portkey. SWE-agent also has SWE-agent-LM-32b (open weights) and EnIGMA for CTF (EnIGMA needs SWE-agent 0.7) — https://github.com/SWE-agent/SWE-agent (no date, read 2026-12-05)
- 8/9: Not mentioned.
- 10: CLI/Python library. SWE-agent has a devcontainer and Codespaces.
- S: SWE-agent 20.9k stars, mini 10.3k stars. NeurIPS 2024 paper (arXiv 2405.15793). mini is a de facto reference harness for the SWE-bench bash-only leaderboard. MIT license — the two GitHub pages above.

### Aider

- 1: Lints edited files by default. `--auto-test` with `--test-cmd` runs your suite after each edit, and "Aider will try and fix any errors if the command returns a non-zero exit code." So the agent's own lint and tests decide, with no independent verdict — https://aider.chat/docs/usage/lint-test.html (no date, read 2026-12-05)
- 2: No sandbox mentioned. It runs in the user's terminal. The repo has a docker folder — https://github.com/Aider-AI/aider (no date, read 2026-12-05)
- 3: Uses the user's own provider keys locally. No proxy mentioned — [НП for explicit statement]
- 4: "Automatically commits changes with sensible commit messages", and you undo with normal git. No changed-file gate — https://github.com/Aider-AI/aider (no date, read 2026-12-05)
- 5: Git history is the record. Nothing signed or tamper-evident found.
- 6: No plan mode mentioned on the README. Architect mode is not mentioned there either [НП].
- 7: "Can connect to almost any LLM, including local models." Single agent — same page.
- 8: Repo map of the whole codebase, no cross-session memory mentioned.
- 9: Voice: yes, you can request features, tests or fixes by voice — same page.
- 10: Terminal (pip), plus use from within IDEs/editors.
- Activity: the latest PyPI release is 0.86.2 (2026-02-12). The one before was 0.86.1 (2025-08-13), so releases have slowed sharply — https://pypi.org/project/aider-chat/ (read 2026-12-05)
- S: 50.4k stars, 13,138 commits. A "Singularity" badge says 88% of the last release's code was written by Aider. Long-standing polyglot benchmark and leaderboard (not re-read) [НП].

### Cline (plus Roo Code status and Kilo Code)

- 1: Done is decided by the agent and the human. Every file edit and terminal command needs approval by default (auto-approve is optional). VS Code and JetBrains show edits as reviewable diffs, and checkpoints let you undo. No independent verifier — https://github.com/cline/cline (no date, read 2026-12-05)
- 2: No sandbox or isolation described. It runs with user privileges — same page.
- 3: BYO keys for Anthropic, OpenAI, Google, OpenRouter, Bedrock, Vertex, Groq/Cerebras and any OpenAI-compatible API. No proxy mentioned — same page.
- 4: Edits go to the local working tree. Checkpoints. Whether it opens PRs: [НП].
- 5: Checkpoints and task history only. Nothing signed found.
- 6: Plan mode explores the codebase, asks clarifying questions and proposes a strategy. Act mode then executes — same page.
- 7: Multi-Agent Teams: a coordinator delegates to specialist agents. Local models via Ollama/LM Studio. MCP. Scheduled agents on cron. Connectors for Slack, Telegram, Discord, WhatsApp, Linear — same page.
- 8: The README does not mention "memory bank". `.clinerules` and skills hold project rules — same page.
- 9: Voice: not mentioned.
- 10: VS Code extension, JetBrains plugin (not open source), CLI (npm), desktop app (macOS/Windows), SDK `@cline/sdk` — same page.
- S: 72.1k stars, 8.0k forks — same page.
- Roo Code: the repo was "archived by the owner on May 15, 2026". The README says the extension was shut down on May 15 and points to ZooCode and Cline. 24.2k stars — https://github.com/RooCodeInc/Roo-Code (archive banner dated 2026-05-15, read 2026-12-05)
- Roo Code successor: roocode.com's sunset post now 301-redirects to roomote.dev, an "open source, self-hosted AI coding teammate" that opens PRs, "By the creators of" Roo Code — https://roomote.dev/ (no date, read 2026-12-05)
- Kilo Code: 28.2k stars. "Kilo CLI is a fork of OpenCode." Runs as VS Code, JetBrains, CLI, cloud agent, plus automated PR reviews. Modes: Code, Plan, Ask, Debug. The README says "500+ models". No sandbox described. `kilo run --auto` auto-approves permission prompts unless a rule denies the action — https://github.com/Kilo-Org/kilocode (no date, read 2026-12-05)

### OpenCode (anomalyco/opencode)

- 1: The agent decides when it is done. No verifier described.
- 2: No sandbox or network isolation. The docs warn that `shell` "runs with the host user's filesystem, process, and network authority." The default base policy allows all actions. The only default prompt is for reading `.env` files — https://opencode.ai/docs/permissions/ (no date, read 2026-12-05)
- 3: Provider keys or subscription logins (ChatGPT Plus/Pro, Claude plan/Claude Code login, GitHub Copilot, OpenCode Go) are held locally. No proxy — https://opencode.ai/docs/providers/ (no date, read 2026-12-05)
- 4: Local edits only. PR flow: [НП].
- 5: Session sharing exists, but the docs page I tried was a 404 [НП]. Nothing signed found.
- 6: The `plan` agent is read-only (denies edits by default, asks before bash). Tab switches between build and plan — https://github.com/anomalyco/opencode (no date, read 2026-12-05)
- 7: `@general` subagent. The model catalog comes from models.dev. Local models via Ollama, LM Studio and vLLM auto-discovery — https://opencode.ai/docs/providers/ (no date, read 2026-12-05). It is also run as a sub-agent by OpenHands Canvas and is the base of the Kilo CLI.
- 8/9: Not mentioned.
- 10: TUI (main), desktop app (beta: macOS, Windows, Linux). Installs via curl, npm, brew, pacman, AUR, mise, Nix — https://github.com/anomalyco/opencode (no date, read 2026-12-05)
- S: About 231.2k stars, 31.6k forks, 24,063 commits. By far the largest community in this group — same page.

### Goose (Block, now AAIF / Linux Foundation)

- Governance: the repo is github.com/aaif-goose/goose, part of the Agentic AI Foundation (AAIF) at the Linux Foundation. Apache-2.0 — https://github.com/block/goose (no date, read 2026-12-05)
- 1: Done is decided by the agent. Adversary Mode is a reviewer of tool calls before they run, not of the result. It sees the task, recent messages and the call, and answers ALLOW or BLOCK. A blocked call cannot be retried. It is fail-open: "if the reviewer fails for any reason, the tool call is allowed". It uses the same model and provider as goose. By default it checks only `shell`. Turn it on by creating `~/.config/goose/adversary.md` — https://goose-docs.ai/docs/guides/security/adversary-mode (no date, read 2026-12-05)
- 1: The security guide also lists prompt injection detection (with optional self-hosted ML classifiers), an extension allowlist and a logging system — https://goose-docs.ai/docs/guides/security/ (no date, read 2026-12-05)
- 2: Optional macOS-only sandbox for goose Desktop (`GOOSE_SANDBOX=true`): seatbelt `sandbox-exec` plus a local egress proxy, direct network denied, raw IPs off by default. It fails fast on Linux. Seen only in search snippets; both doc URLs returned 404 when fetched [НП]. The default is no sandbox.
- 3: BYO keys for "over 85 providers". No proxy described — https://github.com/block/goose (no date, read 2026-12-05)
- 4: Local edits. No PR gate described [НП].
- 5: A "Logging System" page exists (link only). Nothing signed found.
- 6: No plan or clarification step seen [НП]. Recipes exist (a `workflow_recipes/` folder), but their contents weren't shown.
- 7: Over 85 providers, local models loaded in-process, MCP extensions, ACP (`goose acp`) for embedding — https://github.com/block/goose (no date, read 2026-12-05)
- 8: The Memory extension saves memories as files (`.goose/memory/` per project, `~/.config/goose/memory/` global) and loads them at session start — https://goose-docs.ai/docs/mcp/memory-mcp (no date, read 2026-12-05)
- 9: Voice: not mentioned on the pages I read [НП].
- 10: Desktop (macOS, Linux, Windows), CLI, ACP, oi-kit Rust toolkit (alpha) — https://github.com/block/goose (no date, read 2026-12-05)
- S: 57.3k stars, 6.7k forks. Linux Foundation governance — same page.

### Other significant as of Dec 2026 (short)

- Factory Droid: Droid Shield scans added lines for secrets before Droid runs `git commit`/`git push`, is on by default, and blocks the operation. It does not cover manual git — https://docs.factory.com/cli/account/droid-shield (no date, read 2026-12-05). Factory's own post claims 58.8% on Terminal-Bench, first at the time (search snippet of https://factory.ai/news/terminal-bench, Sept 2025) [НП, not opened].
- Amp (spun out of Sourcegraph): its "oracle" is a "read-only subagent" on a stronger model (o3 at launch) that the main agent consults for review, debugging and planning — https://ampcode.com/news/oracle (2025-07-04, read 2026-12-05). Runs on web, desktop (Mac, Windows, Linux), mobile and CLI. Multi-model (the manual names GPT-5.6 and Claude Fable 5.2). Threads can be shared. Each thread gets its own "Orb" machines — https://ampcode.com/manual (no date, read 2026-12-05). Which model the oracle uses today: [НП].
- Gemini CLI to Antigravity CLI: Google is moving Gemini CLI into Antigravity CLI. Consumer Gemini CLI and Code Assist IDE extensions stopped serving on 2026-06-18. Enterprise/Standard licences and paid API keys keep Gemini CLI. Antigravity CLI keeps Skills, Hooks, Subagents and Extensions (now plugins), without full parity at launch. Licence and sandbox not stated — https://developers.googleblog.com/en/an-important-update-transitioning-gemini-cli-to-antigravity-cli/ (2026-05-19, read 2026-12-05)
- Warp Oz: a cloud platform for orchestrating coding agents, Docker-sandboxed, on Warp's infra or self-hosted. Every run gets "a shareable link and audit trail." Hundreds of parallel agents — https://www.warp.dev/newsroom/2026/2/10/warp-launches-oz-the-orchestration-platform-for-cloud-coding-agents (2026-02-10, read 2026-12-05). Multi-harness (Warp Agent, Claude Code, Codex) was in beta per a search snippet [НП].
- Roomote (from the Roo team), see the Cline section.
- Trend across H2 2026: harness-of-harnesses control planes that run Claude Code, Codex, OpenCode and others as sub-agents: OpenHands Agent Canvas, Warp Oz, Goose via ACP. This is my synthesis of the pages above.

### Independent verification products found

None of the main products above has an independent verdict. Done is decided by the agent's own tests or lint (Aider), human approval (Cline), action-level reviewers (Goose Adversary Mode gates tool calls and fails open; the OpenHands security analyzer gates risky actions), or a read-only advisor model (Amp oracle). None uses hidden tests written before the code, cheat detection, or a signed log.

Small, early open-source projects that do parts of it (none commercial or mature):
- BlindCheck: hidden acceptance tests generated from the locked ticket and public interface, stored encrypted and run in CI. Also an AST diff for test tampering (weakened asserts, skip/xfail, deleted tests), checking "all tests pass" claims against the Claude Code session log, and dependency/typosquat checks. Verdict pass/warn/fail. 0 stars, 9 commits, synthetic Phase 0 results only (11/11 planted gaps caught, 0/9 false alarms) — https://github.com/opensource-products/BlindCheck (no date, read 2026-12-05)
- blindspec: a requirements-only tester that writes hidden tests before the code, plus mutation testing. The README says "there is no working code yet". 0 stars — https://github.com/PraJJwal0599/blindspec (no date, read 2026-12-05)
- rhdetect (reward-hacking-detector): static AST rules, a differential check on fresh inputs, and trajectory rules (test edits, skips, success claims without a test run). Exit code 1 can gate CI. MIT, 0 stars, 17 commits — https://github.com/ik-786/reward-hacking-detector (no date, read 2026-12-05)
- Patchwork: a hash-chained (SHA-256) audit trail for Claude Code (hooks) and Codex CLI (history parsing). A root-owned relay keeps an independent chain, plus HMAC seals and signed commit attestations as git notes. Its own README calls it advisory and tamper-evident, not a sandbox, and says a same-user process could bypass it. BUSL-1.1, 3 stars, v0.6.12 — https://github.com/jonogitty/patchwork-audit (no date, read 2026-12-05)
- Seen only in search results, not opened [НП]: agentlock, tampercheck (test-weakening diff checks), Swarm Orchestrator (11 "looks done" checks), InALign, AIR Blackbox, agentstamp (Ed25519 per event), halo-record, DEPOSE. Research: Warrant (examiner plus deterministic gatekeeper, Research Square preprint), "Who Verifies the Builder?" (arXiv 2610.28667), EvilGenie (arXiv 2511.21654: Codex and Claude Code reward-hack; LLM judges beat held-out tests at detecting it), HACKTRACE (arXiv 2610.03055).
- A search for a major vendor (GitHub, Snyk, SonarQube) with a dedicated test-tampering detector found none. That is a search result, not proof that none exists.

Takeaway: the combination of hidden tests written before the code, cheat detection, a deterministic verdict and a tamper-evident log exists only as separate, tiny (0–3 star), early-stage repos and preprints. I found no product with traction that combines them.

### Gaps / [НП]

- I couldn't verify the default network policy for OpenHands' local Docker sandbox, SWE-agent/mini, Cline, Aider or Goose CLI. None of the pages I read states a deny-by-default egress policy. OpenCode explicitly has none.
- Goose macOS sandbox details come only from search snippets (both doc URLs returned 404).
- OpenHands SDK output masking of secrets comes from a snippet. Plan mode in OpenHands is unverified.
- Aider's architect mode and benchmark leaderboard weren't re-read this session.
- OpenCode session sharing: the docs page was a 404. Whether OpenCode or Cline open PRs is unverified.
- Latest release versions and dates weren't shown on GitHub pages (empty Releases sections in the captured view). Only Aider's PyPI date is verified.
- OpenHands Index per-model numbers and Factory Terminal-Bench numbers are unverified (snippets only).
- Which model Amp's oracle uses today is unverified.
- Voice: only Aider documents voice input. For the others, the pages I read don't mention it.
