# ai/

AI coding setup for macOS and WSL: pi inside herdr, with Claude Code,
ai-memory, rtk, codebase-memory-mcp, browser tools and shared skills.
`sync-public.sh` publishes this directory except `ai/work/`, the private
work configuration. Logins and runtime state stay on each machine.

How to use the tools day to day: [USAGE.md](USAGE.md). This file covers
installing and wiring them.

```bash
~/.dotfiles/ai/bootstrap.sh            # WSL
~/work/repos/.dotfiles/ai/bootstrap.sh # Mac
```

Prerequisites: `claude`, `curl`, `git`, `python3` (3.11+ for the tests), `jq`,
Node.js (24+ for the Pi tests) and npm on PATH. Install Claude Code from its
[official instructions](https://code.claude.com/docs/en/setup), then authenticate
with `claude auth login`. On macOS, Homebrew is also needed. The root
`setup.sh` supplies the shell tools on WSL/Ubuntu; it does not run this AI
bootstrap automatically. `lazygit` is optional for the Git popup.

Every step checks before it acts. Re-run after adding credentials; MCP entries
with missing prerequisites stay pending. Automatic pulling and re-applying are
opt-in in public clones (see [Auto-sync](#auto-sync)).

## What it sets up

| Piece | Where it is declared | Notes |
|---|---|---|
| Claude Code settings | `claude/settings.base.json` | Deep-merged into `~/.claude/settings.json`; a backup is kept when it changes. Hooks are not part of the layers: the ai-memory installer and the codebase-memory step below register their own. |
| Status line | `claude/statusline-command.sh` | Copied to `~/.claude/`. Needs `jq`. pi's version of it is `pi/extensions/statusline.ts` (see the pi row). |
| Writing rule | `claude/WRITING.md` | Copied to `~/.claude/WRITING.md` and imported (`@WRITING.md`) from the global `~/.claude/CLAUDE.md`: all prose follows the humanizer skill. |
| Global skills | `claude/skills/<name>/`, optional private `work/skills/<name>/` | Each directory replaces `~/.claude/skills/<name>` when they differ, including references and evaluation fixtures. Edit these sources, not the installed copies. Pi also loads this location. Plugin and ai-memory skills keep their own installers. |
| Plugin marketplaces | `claude/marketplaces.txt` | `claude plugin marketplace add <owner/repo>` for each third-party marketplace not yet known, before the plugins step. |
| Plugins | `claude/plugins.txt` | `claude plugin install --scope user`; a line starting with `-` uninstalls that plugin. |
| MCP servers | `claude/mcp-servers.json` | `claude mcp add-json --scope user`. A same-name entry defined differently is replaced. The private `work/mcp-servers.json` layer, when present, merges after the base file. `_only_os`, `_requires_env` and `_check` gate new entries; `__HOME__` is substituted. |
| ai-memory | checksum-verified upstream release and installers | Preserves an existing deployment, including the WSL Docker wrapper, instead of starting a second server. Refreshes owned native hooks, session-aware Claude MCP, managed skills and compact routing on every apply. Pi gets its own routing block and native capture/MCP extension. Uses the public `/healthz` probe, which works with bearer auth. Claude's routing block is installed only where built-in memory is off. See [operations](#ai-memory-operations). |
| codebase-memory-mcp | official `install.sh --skip-config` + `claude/hooks/` | `--skip-config`: the installer would add a Bash hook (rtk owns Bash) and three subagents; on a machine installed before that, the bootstrap removes the installer's `hook-augment` hooks, `codebase-memory` skill and agents from Claude Code, and its `extensions/cbmem.ts` and skill from pi. MCP entry from `mcp-servers.json`; hooks `cbm-hook-augment.sh` (SessionStart + Grep/Glob graph context) and `cbm-prune-orphans.sh` (drops indexes of deleted worktrees). Index a repo once: `codebase-memory-mcp cli index_repository --repo-path "$PWD"`. |
| Secret-read guard | `claude/hooks/block-secret-reads.py` | PreToolUse hook that refuses Bash/Read/Edit/Write/Grep calls which would print `.env*` (not `.env.example`), `.sst/`, SSH keys, `~/.config/secrets`, `gh/hosts.yml` or MCP credentials, or dump environment variables. Using a secret without reading it still works (`--env-file`, `DOTENV_CONFIG_PATH`, `source`). Heredoc bodies are not inspected. After any edit run `claude/hooks/test_block_secret_reads.py` (the first five cases are the commands that leaked). |
| rtk | brew / official `install.sh` | Plus `rtk init -g`: a global hook that rewrites Bash commands, and `~/.claude/RTK.md` imported from `~/.claude/CLAUDE.md`. |
| pi | official `install.sh` + `pi/` | `AGENTS.md` and `pi/extensions/*.ts` are symlinked into `~/.pi/agent`, so an edit made from a pi session is an edit to this repo: commit and push it, and the other machine has it after its next pull (sync pauses while it is uncommitted). `settings.base.json`, `claude-bridge.json` and `auto-model.json` are deep-merged into their `~/.pi/agent` files (pi keeps its own state in `settings.json`, and `/auto-model policy` rewrites `auto-model.json`). Packages listed there are installed with `pi install`, and `rtk init -g --agent pi` adds `extensions/rtk.ts`. After the MCP servers step, Claude Code's user-scope servers are copied into `~/.pi/agent/mcp.json` (same format), so pi has the same MCPs as Claude on each machine, except ai-memory: `ai-memory install-hooks --agent pi` writes `extensions/ai-memory-pi.ts`, which captures pi's own events and bridges the memory tools with the pi session id. Claude Code's hooks also fire inside pi's bridge turns, so ai-memory's are prefixed with a `PI_CODING_AGENT` guard, or every pi session would be recorded twice. The humanizer skill is read from the plugin's marketplace clone, not from `plugins/cache`, which keeps superseded versions next to the current one for days and would give pi two skills with the same name. Plugins without a marketplace clone (stark comes from Claude's plugin directory) reach pi as a `git:` package pinned to the commit Claude Code installed, and the MCP server such a plugin brings goes in `pi/mcp.json`, merged after Claude's servers. |
| Pi PR review | `pi/prompts/code-review.md`, `pi/agents/code-review-*.md`, `pi/extensions/subagent/` | `/code-review` runs four read-only reviewers with at most two children at once. `--comment` opts into publishing confirmed findings. The bootstrap links the prompt, agents and extension on both machines, keeping previous entries under `~/.pi/agent/backups/`. Run `/reload` after applying. See [setup and offline checks](pi/extensions/subagent/README.md). |
| pi Codex models | `pi/settings.base.json` + `pi/extensions/usage-fallback.ts` | Loads `pi-codex-native@0.3.13` through the compatibility package for ChatGPT subscription access to `openai-codex/gpt-6.1-sol` and `openai-codex/gpt-6-astra`. Use `/login` → OpenAI Codex on each machine. When Claude exhausts its usage allowance, the extension continues the same conversation on Sol. The base model is Claude; automatic routing is described below. |
| pi automatic routing | `pi/settings.base.json`, `pi/auto-model.json` | `pi-auto-model@0.9.2`, matching the Mac. It enables automatic routing for new sessions; select a concrete model or use `/auto-model off` to keep that session on it. User prompts try Opus 5.5 on work Claude, then personal Claude on quota, then Sol 6.1. The user rule allows only Claude and Sol; Luna 6 and the free Big Pickle (`opencode-cli/opencode/big-pickle`, through `opencode-pi`) remain in the `general` pool for other triggers. `/auto-model pool gpt-sol` or `/auto-model pool claude` narrows a session, and `/conta` picks the Claude subscription. Devstral never answers your prompts: on the Mac, `llm-mode configure` makes it the preferred model for turns started by extensions. There is no first-output timeout, because Opus at `xhigh` can think for minutes before writing. Runtime budgets, decisions and provider logins are not synced. |
| pi replay compatibility | `pi/routing-compat/`, `pi/apply-settings.py` | Builds the pinned routing/Codex patch locally with verified hashes and relative links. The original extensions are filtered out; machine-local packages and runtime settings are preserved. The bootstrap requires Pi 1.11.0 or later and checks the native pilot's tested patch versions before linking directory extensions. Paging stays disabled because it breaks native checkpoint replay. See [tests and update rules](pi/routing-compat/README.md). |
| Pi native router pilot | `pi/extensions/native-router/`, `pi/apply-native-router.py` | Opt-in `pi-native-router/pilot` on Mac and WSL. Uses Pi's native virtual routing, physical-model context limits and auto-compaction, with a post-compaction safety check. The bootstrap validates and reapplies the pinned Pi/Claude bridge patches before linking the pilot. Direct Pi/package updates need manual reconciliation and a process restart. Defaults and logins stay local; see [activation, repair and offline tests](pi/extensions/native-router/README.md). |
| pi OpenCode | `pi/settings.base.json` | Installs `opencode-pi@1.5.0`; the `opencode-cli` provider requires the OpenCode CLI on each machine. |
| pi Ponytail | `pi/settings.base.json`, `pi/ponytail.json` | Installs `pi-ponytail@0.1.2` with the default set to `off`. Activate it per session with `/ponytail lite`. |
| uv | brew / official installer | Runs the Python MCP servers (`uvx`). |
| ub-mode | `ub-mode/revisions.tsv` + `ub-mode/install.sh` | Pinned shared skill and Crapper, Dryer and Mutator via uv. UML Viewer is opt-in; the workflow stays off until requested. See [ub-mode](#ub-mode). |
| ai-jail | brew (this formula trusted, not the tap) / release tarball | `~/.ai-jail` rendered from `ai-jail/<OS>.toml`. |
| MCP credentials | `mcp/` | `~/.config/ai-mcp/` (700) and `secrets.env` (600). Work-specific files come from the optional private overlay. Reached only through `~/.local/bin/ai-mcp-with-secrets`. |
| Playwright | `mcp-servers.json` + `npx -p @playwright/mcp@X playwright install chromium` | Same pinned MCP and Chromium revision on both machines (WSL has no Chrome). |
| Worktree workflow | `shell/devenv.zsh`, `bin/`, `../.tmux.conf` | `nt`/`nti`/`rv`/`wtmerge`/`wtdone`, `git-to-bare-container`, tmux plugins, `.ai-memory.toml` in the global gitignore. The helpers load through `~/.config/ai/env.sh`, so the public `.zshrc` does not change. See [Worktree workflow](#worktree-workflow). |
| Database commands | `shell/dbcreds.zsh` | `withdb TARGET COMMAND…` reads OpenBao first, then an encrypted GPG fallback. The public defaults use `kv/databases` and `~/.config/dbcreds/db.json.gpg`; local path settings stay outside the public repo. See [usage](USAGE.md#database-commands). |
| herdr, lazygit and gh-dash | `herdr/config.toml`, `lazygit/config.yml`, `gh-dash/config.yml` | Symlinked into `~/.config/herdr/`, lazygit's config directory (`lazygit --print-config-dir`, which is `~/Library/Application Support/lazygit` on macOS), and `${XDG_CONFIG_HOME:-~/.config}/gh-dash/`. Edits through those links land in this repo; herdr preserves its link when saving settings. `Ctrl+B`, `Ctrl+G` opens lazygit; `Ctrl+B`, `Ctrl+P` opens gh-dash scoped to the focused pane's GitHub repository, or to every clone in a folder that groups them. The bootstrap installs herdr from its checksum-verified stable installer when absent, installs/refreshes its Pi, Claude and OpenCode integrations for available agents, and installs gh-dash v4.26.2. Install lazygit separately (`brew install lazygit` on macOS). `gh auth login` is per machine. |
| Rex | `rex/init.lua`, `rex/themes/*.conf` | Runs beside herdr while it is adopted. The Mac app bundles its server; on Linux the bootstrap installs the server only (`install.sh --user`, into `~/.local/bin`) and runs it as a systemd user service with lingering, so Rex for Mac reaches WSL over SSH (the private `work/rex/hosts.lua`, linked beside `init.lua`, declares the `WSL` host on the Mac). `init.lua` and the themes are symlinked into `~/.config/rex/`; run `rex config reload` on the machine whose server should pick up an edit. It binds nothing to `Ctrl+B`, so herdr run inside a Rex tab keeps its prefix and its lazygit and PR popups. `shell/herdr.zsh`, installed into `~/.config/zsh/devenv.d/`, keeps a Rex terminal's `REX_*` out of a herdr server started from it. `rex terminfo setup` installs `xterm-rex` and its ssh guard; `rex skill setup` gives Claude, Codex, OpenCode and pi the Rex skill, and Claude and Codex its session hook (approve it once with `/hooks` in Codex). Pi 1.10 reports its status and session to Rex itself. Inside Rex, `REX_BLOCK` turns on pi's OSC 52 copies and is passed into ai-jail. |
| typescript-language-server | `npm i -g` | Required by the `typescript-lsp` plugin; installed for the active nvm Node. |
| Local coding (Mac) | `bin/llm-mode`, `ollama/llm-mode.json` | Opt-in Devstral Small 2 via a loopback-only Ollama server and a lean pi profile. `on` asks before closing Brave, Discord and Slack; `off` stops its server and reopens the apps. Pi's default model stays unchanged; automatic routing prefers Devstral only for turns started by extensions. The bootstrap installs the helper and provider configuration, but never installs Ollama or downloads models. See [usage](USAGE.md#local-coding-on-the-mac). |
| Auto-sync | `sync.sh` | LaunchAgent `com.dnl1.dotfiles-sync` (macOS) / `dotfiles-sync.timer` (Linux), every 15 min. See [Auto-sync](#auto-sync). |

### Skill selection

Pi chooses skills from their descriptions; no separate router or model call is configured. `pi/AGENTS.md` distinguishes debugging from test-first work, visual design from module design, and accessibility from ordinary API work. The skill descriptions use English examples and explicit exclusions. Existing command names, profile keys and multilingual test fixtures keep their original spelling for compatibility and coverage. `frontend-design` loads from the existing official marketplace checkout, which also works on WSL without the Mac's symlink. Impeccable remains optional; machines without it use frontend-design.

`security-audit` is Cloudflare's [security-audit-skill](https://github.com/cloudflare/security-audit-skill), copied unchanged with its MIT license. `claude/skills/security-audit/UPSTREAM.txt` records the commit and a content digest, and the tests fail if a file drifts from it. To update, replace every file with a reviewed upstream commit and refresh `UPSTREAM.txt`. A repository that keeps its own copy under `.agents/skills` loads both, and Pi keeps the first one it finds.

Run `node --test tests/pi-skills.test.mjs` to validate metadata and discovery with the installed Pi SDK. `pi/skill-routing-cases.json` contains 21 prompts and expected routes for manual checks after `/reload`; the offline tests do not measure model selection accuracy. Managed plugin and ai-memory descriptions are not rewritten. Changes to ordinary skills still require `/reload` in an active session.

### ub-mode

The bootstrap installs the [ub-mode](https://github.com/unclebob/ub-mode) skill
and its Python tools from the source commits in `ub-mode/revisions.tsv`.
Checkouts live in `~/.local/share/ub-mode/`; the shared skill is a symlink at
`~/.claude/skills/ub-mode`. Pi already loads that directory. Reload an existing
session, then use `/skill:ub-mode` in Pi or `/ub-mode` in Claude Code when wanted.
The installer does not change global instructions or activate the workflow.

Crapper uses the pinned commit from [dnl1/crapper](https://github.com/dnl1/crapper),
with C# analysis and Coverlet LCOV/Cobertura coverage. The optional third column
in `ub-mode/revisions.tsv` selects a source repository; omitted URLs use
`unclebob/<tool>`. Other tools keep their existing sources.

Crapper, Dryer and Mutator use separate uv tool environments with an installed
Python 3.11 or newer. Automatic Python downloads are disabled. Mutator also needs
Crapper inside its own environment, supplied with uv's `--with` option.
Re-running skips unchanged installations; changing Crapper's pin also rebuilds
Mutator. Modified checkouts, conflicting skills and unmanaged viewer launchers
are left untouched with an error. Review upstream changes before updating a pin.

To install just this suite, without running the rest of the bootstrap:

```bash
bash ~/.dotfiles/ai/ub-mode/install.sh
```

UML Viewer is optional:

```bash
UB_MODE_WITH_UML_VIEWER=1 bash ~/.dotfiles/ai/ub-mode/install.sh
```

This adds its checkout and `~/.local/bin/uml-viewer`, without starting it.
Install Java 21+ and Clojure CLI separately; the launcher also reuses an existing
runtime under `~/.local/share/ub-mode/runtime/`. The viewer needs a graphical
session, tmux and Grok. Upstream launches its Grok companion with
`--yolo --trust`, so run it only in a trusted project. The installer does not
download those runtimes or start Grok.

The offline tests use temporary homes and local Git repositories:

```bash
python3 -m unittest discover -s tests -p 'test_ub_mode.py'
```

### pi usage-limit fallback

In the TUI, `usage-fallback.ts` can try the personal Claude subscription before
`openai-codex/gpt-6.1-sol`. Enable this per machine in the private
`~/.pi/agent/claude-accounts.json` file:

```json
{
  "trabalho": { "directory": null, "expectedEmail": "work@example.com" },
  "pessoal": { "directory": "~/.claude-pessoal", "expectedEmail": "personal@example.com" },
  "rotation": ["trabalho", "pessoal"]
}
```

Authenticate the personal profile separately with
`CLAUDE_CONFIG_DIR="$HOME/.claude-pessoal" claude auth login`, then use `/reload`
and `/contas`. Both profiles must have different directories and verified
subscription emails. Missing logins, wrong emails and API authentication are
skipped. Exported Anthropic credentials or gateway variables disable account
rotation. Tokens are neither copied nor committed. A quota failure continues
the same request on the next available account; unrelated errors do not rotate.
With automatic routing, the bridge retries an empty quota failure on the next
verified subscription before returning it to the router. The default user rule
allows Claude and Sol only, so both Claude subscriptions run before Sol.
The session stays on automatic routing. An attempt that has emitted text,
thinking, or a tool event is never replayed.
An account keeps serving requests until it reaches its own limit. Each account
has its own reset time. When both are exhausted, Sol serves the session until
a Claude account becomes available. Remove `rotation` to keep single-account
fallback. `/claude-return off` disables automatic return, not quota fallback.

Put `"fallback"` between two subscriptions, as in
`["trabalho", "fallback", "pessoal"]`, to hold the ones after it in reserve:
work, then Sol, then personal. The reserve takes over only when Sol reports its
own usage limit; other Sol errors leave the session on Sol. While the reserve
serves, the session moves back to work or Sol as soon as either resets,
preferring work. With all three exhausted, the last error stays. The marker
must appear once, with a subscription on each side.

`claude-bridge-accounts.ts` loads `pi-claude-bridge@0.9.3` with the checked
system-prompt section-order patch from `pi/extensions/native-router/`.
Its package declaration has `extensions: []` to prevent loading it twice. The
adapter gives the bridge separate session IDs for each profile, including
compaction and tree events; Pi's history and memory hooks retain the original
session ID. The version is pinned because this adapter depends on the bridge's
per-session state. Revalidate it before upgrading. `/conta trabalho` and
`/conta pessoal` still allow manual switching and cancel a pending return.

Without account rotation, a Claude subscription/quota error switches the current
session directly to Sol and continues the interrupted request.
Completed tools and conversation history are kept. The extension records the
original Claude model and thinking level, then returns to it after the latest
blocked 5-hour or weekly reset, plus one minute. It checks the clock every 30
seconds and before user input; it switches only while idle, without queued work.
No probe prompts or usage-endpoint polling are sent. The next real request
confirms availability. Without reset headers it waits five minutes; repeated
quota failures back off for 5, 10, 20, then at most 30 minutes.

The wait survives session resume and reload. A manual model change or
`/claude-return off` disables return for that session; `/claude-return on` enables
it again and `/claude-return status` shows the wait. Reload existing pi sessions
with `/reload`; if already on a fallback from the old extension, also use
`/claude-return on`. Without a Codex login or the model in the catalog, the
original error remains. Network, authentication, context-window errors and
transient per-minute throttles do not trigger fallback. Errors from the fallback
model do not trigger the quota-recovery path.

Pi 1.3 treats quota errors as non-retryable, so a virtual model's `retry` route
alone cannot catch them. The extension uses `agent_before_settle` and an
append-only context edit to omit the failed response from model context while
keeping it in raw history. `pi.setModel` saves the session's model without
changing the global default. Verify the handler and the real Pi agent loop
offline with `node --test tests/pi-*.test.mjs ai/pi/tests/account-status.test.ts`
(Node 24+ and a managed Pi install with the pinned bridge; npm installs can set
`PI_SDK_DIR` to the coding-agent package path). The rotation tests exercise the
real Pi loop and bridge with an offline SDK transport; they send no requests to
Claude.

## ai-memory operations

The setup follows [upstream's installation guide](https://github.com/akitaonrails/ai-memory/blob/main/INSTALL_FOR_AGENTS.md)
and [Docker/native upgrade instructions](https://github.com/akitaonrails/ai-memory/blob/main/docs/install.md#keeping-ai-memory-up-to-date),
audited against v3.1.2. Keep the CLI, native hook client and running server on the
same release: `ai-memory --version` checks the CLI; `ai-memory status` reports
the server's actual version. A Docker image pull alone does not update a running
container. Review and run the recreation command that `ai-memory upgrade`
provides, preserving the existing data volume. On WSL the bootstrap starts the
`ai-memory` container when it exists but is stopped, as it is after Docker
Desktop quits; it never creates or reconfigures one.

Take an online snapshot before an upgrade:

```bash
mkdir -p ~/.local/state/ai-memory-backups
umask 077
ai-memory backup --to ~/.local/state/ai-memory-backups/pre-upgrade.tar.gz
ai-memory upgrade
ai-memory doctor
ai-memory status
```

Both current servers require bearer auth and remain loopback-only. Tokens stay
in owner-only local files, never in dotfiles, command arguments or harness
configs. A new `init` enables auth; an older install needs `ai-memory auth enable`
and a server restart. `/healthz` answers without a token; `/mcp` returning 401
without one is expected. The bootstrap refreshes integrations with upstream's
installers, then restores the Pi bridge guard to prevent duplicate capture.
Restart agents after applying it.

Zero-LLM capture and summaries, local embeddings, and upstream retention defaults
remain in place. LLM consolidation and review cost tokens and are opt-in; raw
observation pruning and destructive cleanup are not enabled. Pi's compact
routing block lives in `ai/pi/AGENTS.md`; its managed skills come from
`~/.claude/skills`. Claude Code on the Mac keeps its existing built-in memory
until that material has been curated and verified in ai-memory.

For cross-harness session continuity, upstream recommends
[`ai-memory run`](https://github.com/akitaonrails/ai-memory/blob/main/docs/managed-workstreams.md).
Direct launches still have capture and handoffs. The Mac and WSL currently keep
separate stores: shared cross-machine memory requires both clients to use one
authenticated server. Do not run two servers against one data directory or sync
live SQLite files between machines. See [usage](USAGE.md#ai-memory--memory-across-sessions).

## MCP configuration

`claude/mcp-servers.json` declares DeepWiki, Playwright Chromium and
codebase-memory-mcp. Pi receives these servers and the Stark server from
`pi/mcp.json`. Other plugin-provided MCPs remain owned by their plugins.
Pi's built-in codemode exposes MCP tools on demand; no separate codemode
package is needed.

An optional private `ai/work/` overlay adds employer-specific servers and
credential helpers. It is excluded from the public copy. Servers requiring
credentials should use dedicated read-only identities: a server's `--readonly`
flag does not restrict the identity itself.

## ai-jail

The bootstrap skips an already installed ai-jail binary. Updating dotfiles or
re-running the bootstrap does not upgrade it. Install a checksum-verified
upstream release separately, then check `ai-jail --version`.

`ai-jail claude` runs Claude with the project directory writable, network on,
gh + ssh available, and the rest of `$HOME` hidden (see the header of
`ai-jail/<OS>.toml` for the exact list). Accident prevention, not a security
boundary — it is what makes `--dangerously-skip-permissions` tolerable.

- On Linux/WSL and macOS with the local exec-TTY patch, start Pi with
  `ai-jail --exec --terminal-passthrough pi`. This bypasses ai-jail's VT parser
  and preserves Pi's full-screen layout. Stock macOS ai-jail 2.6.4 fails in
  direct mode with `setRawMode EPERM`; `ai-jail pi` is a proxy fallback that can
  change the layout. The bootstrap installs stock releases and does not apply
  the local patch; both builds still report version 2.6.4.
- Both Pi presets hide ai-jail's status bar, map this checkout's `ai/pi`
  directory read-only so extension symlinks resolve, and enable
  `terminal_passthrough` for OSC 52 clipboard access. They set `PI_JAILED=1`
  for Pi's `🔒 jailed` indicator and pass `HERDR_PANE_ID` and
  `PI_CLIPBOARD_OSC52` when set. This exposes terminal clipboard, query and
  parser access to sandboxed processes; filesystem restrictions remain in
  place. `--no-status-bar` alone does not unblock copying. Check with
  `python3 -m unittest discover -s tests -p 'test_pi_jail.py'`
  (the real PTY test requires Linux and bubblewrap).
- Pi shares `~/.pi`, `~/.claude`, `~/.claude.json`, `~/.claude-pessoal` and
  `~/.codex` read-write, including existing logins and token refreshes. The
  native Claude executable under `~/.local/share/claude` and the OpenCode binary
  under `~/.opencode/bin` are mapped read-only. OpenCode state, billion-context
  state and the platform's FastMCP cache are writable. The bootstrap creates
  these state directories before rendering, so fresh installs keep their maps.
  Restart jailed Pi after map changes; `/reload` cannot change mounts.
- **OpenBao and DBHub in the jail (Linux).** ai-jail mounts its own `/etc/hosts`
  with only `localhost ai-sandbox`, so `openbao.local` stops resolving and
  `ai-dbhub` fails. The bootstrap writes `~/.config/ai-jail/hosts` with those
  lines plus the host's `openbao.local` entry, and the template maps it over
  `/etc/hosts`. Mapping the host's own `/etc/hosts` instead leaves `ai-sandbox`
  unresolved and `getfqdn` waits 5 s. Re-run the bootstrap if the OpenBao
  address changes. `~/.dotfiles/openbao` is mapped read-only so the
  `openbao-access` symlink resolves.
- `bao login` replaces `~/.vault-token` by rename, and a running jail keeps
  seeing the old file: after logging in again outside, restart the jailed agent.
- `/run` is a private tmpfs, so the moshi-hook socket
  (`$XDG_RUNTIME_DIR/moshi-hook.sock`) is mapped on its own.
- The worktree key is `no_worktree = false`; ai-jail ignores `worktree = true`,
  and without it `git` fails inside a linked worktree.
- **macOS login:** Claude keeps its OAuth token in the Keychain, which the jail
  cannot reach (ai-jail issue #44). Once: `claude setup-token`, put
  `CLAUDE_CODE_OAUTH_TOKEN=<token>` in `~/.config/ai-jail/claude.env`
  (`chmod 600`), re-run the bootstrap — it adds `env_from_file` to `~/.ai-jail`.
  Linux keeps the token in `~/.claude/.credentials.json`, which the jail mounts.
- **codebase-memory-mcp is shared with the jail.** `CBM_CACHE_DIR` and
  `CBM_RUNTIME_DIR` come from `claude/settings.<OS>.json`. Linux keeps indexes
  in `~/.local/state/codebase-memory-mcp/cache` and sockets in
  `$XDG_RUNTIME_DIR/codebase-memory-mcp` (normally
  `/run/user/$(id -u)/codebase-memory-mcp`). User tmpfiles recreates the socket
  directory at login; `~/.config/ai/env.sh` also creates it for shell launches.
  Keeping sockets on tmpfs avoids stale identity markers after a WSL disk
  device change ([CBM #2931](https://github.com/DeusData/codebase-memory-mcp/issues/2931)).
  On macOS, both remain under `/opt/homebrew/var/codebase-memory-mcp`.
  The jail maps only the CBM runtime directory, never all of `XDG_RUNTIME_DIR`.
  CBM opens every directory from `/` down to its socket; the jail denies
  opening `/private` on macOS and gives Linux a private `/run` and `/tmp`.
  Every client must see the same cache and runtime pair: Claude reads
  `settings.json`, jailed Pi uses its preset's `env_pass`, shells source
  `~/.config/ai/env.sh`, and VS Code reads its `mcp.json`. Launch VS Code
  with `code` from a terminal so its Copilot hooks get the environment too.
  Moving only the runtime does not require re-indexing.
- Browser MCPs (Playwright, Chrome DevTools) start in the jail; driving a real
  browser from there is untested.
- To keep local edits to `~/.ai-jail`, delete its first line; the bootstrap
  then leaves it alone.

## Auto-sync

`sync.sh` follows origin's default branch (`master` in the private repo,
`main` in the public repo). The bootstrap schedules it only in the owner's
private clone. In a public clone, review and apply updates by hand, or opt in
with `DOTFILES_AUTO_SYNC=1 ./ai/bootstrap.sh`.

When enabled, a LaunchAgent (`com.dnl1.dotfiles-sync`) on macOS or a systemd
user timer (`dotfiles-sync.timer`) on Linux checks every 15 minutes. The script
can also run by hand. It has no `--check` or `--dry-run` mode; unknown options
do not prevent it from fetching, merging or running the bootstrap.

Each run fetches the default branch and:

- **Nothing new** → exits silently, writes nothing. Being only *ahead* of origin
  (committed, not pushed yet) counts as nothing new.
- **Behind and clean** → `git merge --ff-only`. If `ai/` changed since the last
  successful bootstrap, it runs `bootstrap.sh` too; otherwise the pull alone is
  enough (symlinked dotfiles take effect at once; files `install-dotfiles.sh`
  copies still need it run by hand). Notifies either way.
- **Another branch, a modified tracked file, or diverged history** → touches
  nothing and notifies once. Untracked files do not block it.
- **Bootstrap failed** → notifies once per commit and retries on every run
  until it passes — even after a commit that reverts `ai/` to the last applied
  content, since the failed run may have left a step half-done.
- **Offline** → logs the fetch error once, no notification.

Auto-sync executes whatever reaches that branch, unattended. Enable it only
for a repository whose updates you trust.

| | macOS | Linux / WSL |
|---|---|---|
| Log | `~/Library/Logs/dotfiles-sync.log` | `~/.local/state/dotfiles-sync/sync.log` |
| Notification | Notification Center (`osascript`) | Windows toast via `powershell.exe` (best effort) |
| Run now | `launchctl kickstart gui/$(id -u)/com.dnl1.dotfiles-sync` | `systemctl --user start dotfiles-sync.service` |
| Pause | `launchctl bootout gui/$(id -u)/com.dnl1.dotfiles-sync` | `systemctl --user disable --now dotfiles-sync.timer` |

- State lives in `~/.local/state/dotfiles-sync/` on both: `applied` is the last
  commit the bootstrap applied (written by `sync.sh --mark-applied` at the end of
  every successful bootstrap, manual or not).
- When `sync.sh` runs the bootstrap it sets `DOTFILES_SYNC=1`, and the bootstrap
  then leaves the scheduler alone — reloading the LaunchAgent would kill the run
  executing it. A change to the schedule itself applies on the next manual run.
- The timer runs only while WSL is up (no linger); `OnStartupSec` catches up when
  it starts. launchd misses the intervals that fall while the Mac sleeps
  (`launchd.plist(5)`), so after waking it catches up within 15 minutes.
- Runs on macOS's `/bin/bash` 3.2 and builds its own `PATH` (Homebrew, nvm's
  default Node, `~/.local/bin`). On WSL that `PATH` deliberately leaves out
  `/mnt/c`, which would otherwise put the Windows `npm` ahead of nvm's.

## Worktree workflow

One bare-repo container per repo, one worktree per ticket, each in its own tmux
window with its own Claude Code session.

```
~/work/app/
├── .bare/              # the repository: objects, refs, stashes, remote
├── .git                # "gitdir: ./.bare"
├── .ai-memory.toml     # workspace + project for every worktree below
├── main/               # worktree; owns the real .env files
├── APP-1234/          # nt / nti
└── pr-1170/            # rv (detached)
```

| Command | What it does |
|---|---|
| `nt BRANCH [base]` | Worktree `<container>/BRANCH` (base `origin/main`), `.env*` symlinked from `main/`, `pnpm install`, codebase-memory index, tmux window `dev/BRANCH`. |
| `nti BRANCH [base]` | Same, with the ticket's ai-memory isolated in workspace `tkt-BRANCH`. |
| `rv N` | Detached worktree `pr-N` at PR #N's head, workspace `reviews`, window `rev/PR-N`. Re-run after a force-push to refresh (refuses a dirty tree). |
| `wtmerge` | In an `nti` worktree, with its session ended: moves its memory to the shared workspace. The shared project already exists, so ai-memory MERGES — only durable pages survive; the ticket's sessions and observations are purged. |
| `wtdone [-f]` | Removes the current worktree (never its branch), its index and its tmux window. Refuses a dirty tree without `-f`, and refuses `main/`. |

Things the helpers handle that are easy to get wrong:

- **A bare clone copies every remote branch as a stale local branch with no
  upstream.** `nt` on such a branch sets the upstream and fast-forwards it.
- **The helpers refuse outside a container** (no `.bare/`) rather than create
  worktrees inside an ordinary checkout.
- Production credentials do not belong in `.env`: `nt`/`rv` link `.env` into
  every worktree and agent session. Use a separate credential store.
- **`codebase-memory-mcp cli list_projects` must be read as `--format json`**:
  the tree view abbreviates shared path prefixes (`@0+suffix`) once several
  worktrees share a parent.
- **The codebase-memory hooks need the permanent daemon** (`daemon start`);
  `cbm-hook-augment.sh` starts it when its socket does not answer, and the first
  session after a restart goes without graph context once. Each Grep/Glob pays
  ~1 s for the graph lookup.
- **`~/.local/bin/install.sh` is codebase-memory-mcp's updater, and it is on
  PATH.** A bare `install.sh` runs it without `--skip-config`. On 2026-10-20 a
  `curl … | sh` line wrapped when pasted, and its second half, `install.sh | sh`,
  wired codebase-memory-mcp into pi, Codex and OpenCode and left a 0-byte
  binary. Re-run `bash ~/.local/bin/install.sh --skip-config`, then this script.

**Converting an existing checkout**, without losing stashes, local-only branches
or uncommitted work (`git clone --bare` loses all three):

```bash
git-to-bare-container ~/work/repos/app ~/work/app   # old path becomes a symlink to main/
printf 'workspace = "default"\nproject = "app"\n' > ~/work/app/.ai-memory.toml
```

It checksums refs, stashes and every worktree's HEAD and status before and after,
and stops on any difference. Close Claude sessions in the repo first. Afterwards:
index `main/`, delete the old path's index, and note that Claude Code's
auto-memory directory follows the `.bare` path
(`~/.claude/projects/-home-<user>-work-app--bare/`).

`gh` stays on the normal `~/.config/gh`; there is no per-directory GitHub account.

## Deliberately not synced

- `~/.claude.json` — OAuth tokens and local state. Never copy it between machines.
- `~/.pi/agent/mcp-auth.json` — Pi MCP OAuth credentials; authenticate locally.
- Permission posture (`permissions`, `skipDangerousModePermissionPrompt`) — decide per machine.
- Secrets. Everything under `~/.config/ai-mcp/` and `~/.config/ai-jail/` is created locally.
- `~/.config/secrets/` (mode 700): tokens kept out of `~/.zshrc` so they do not reach every shell and every agent session — e.g. `github.env`, loaded only with `source` where needed.

## After the first run

- Context7 needs a one-time login: `/mcp` → context7 → authenticate.
- In Pi, use `/login` for OpenAI Codex subscription access. Authenticate MCPs
  separately in each client (`/mcp login <server>` in Pi).
- Start `herdr` in a repository, then run `pi` inside a pane. The bootstrap
  registers herdr's integrations; `herdr integration status` checks them.
- WSL without systemd: set `systemd=true` under `[boot]` in `/etc/wsl.conf`, run `wsl --shutdown`, re-run the script.
- WSL + ai-jail: needs `bubblewrap`. `sudo` asks for a password, so install it as root from Windows: `wsl -d Ubuntu-24.04 -u root -- apt-get install -y bubblewrap`. The WSL kernel has no AppArmor LSM, so the Ubuntu 24.04 userns exception in the ai-jail README is not needed there.
- Updates: `ai-memory upgrade`, `bash ~/.local/bin/install.sh --skip-config` (codebase-memory-mcp), `claude plugin update <plugin>`, `brew upgrade ai-jail rtk uv`. After `ai-memory upgrade`, run `ai/bootstrap.sh`: the upgrade rewrites ai-memory's Claude Code hooks without the pi guard.
