<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/wordmark-dark.svg" />
    <img src="assets/wordmark.svg" width="360" alt="Tandem" />
  </picture>
  <p><strong>Claude and Codex. One local workspace.</strong></p>
  <p>A macOS agent chat app that brings two perspectives together through MCP.</p>
  <p><a href="#quick-start">Quick start</a> · <a href="#how-the-modes-work">Reasoning modes</a> · <a href="#architecture">Architecture</a> · <a href="CONTRIBUTING.md">Contributing</a></p>
</div>

![Tandem desktop app with conversation history, dual-agent chat, and a workspace pane](docs/images/tandem.png)

Ask a question, research a topic, or work on a codebase. Tandem sends your prompt to **Claude Code and Codex**, compares their responses, and returns one cohesive answer. Turn on **Deep reasoning** to add a cross-review and revision before the final response.

The app runs on your Mac, keeps its own chat history locally, and connects to the agents through local **Model Context Protocol (MCP)** adapters. It uses your existing CLI logins; Tandem does not integrate directly with model APIs or ask you to enter API keys.

**Status:** early, source-build release for macOS. Apple Silicon has been tested. Builds are unsigned and not notarized. Model inference still runs with the providers; this is not an offline AI app.

## What you can do

- **Get a unified answer.** Consult both agents independently, then synthesize their conclusions.
- **Plan before building.** Generate a versioned, read-only implementation plan. Revise it, then explicitly choose **Build this plan**.
- **Follow live output.** Watch each agent’s public response text, tool activity and available command output as its CLI emits them. Stages, elapsed time, failures and partial output persist in conversation history.
- **Review each run.** Inspect added, modified and deleted files against the starting workspace, including pre-existing uncommitted edits.
- **Restore selected files.** Undo supported file changes from a run while preserving earlier edits. Files changed afterward are skipped instead of overwritten.
- **Go deeper.** Let Codex critique the drafts and Claude revise the answer before synthesis.
- **Track plan tasks.** Follow pending/running/done task cards, inspect each task’s changes, and see test commands with observed exit codes.
- **Keep the evidence.** Expand completed collaboration stages to inspect each agent's output.
- **Work in a folder.** Browse files, edit text, inspect Git diffs, and let Codex implement requested changes.
- **Run local commands.** Review the exact command in a native confirmation dialog before execution.
- **Search the web.** Enable the agents' native web-search capabilities through their MCP adapters.
- **Create reports.** Preview Markdown responses and export formatted A4 PDFs. Drag the preview divider to resize the pane; its width is remembered.
- **Pick up where you left off.** Search and reopen conversations stored on your Mac.

## Quick start

### Prerequisites

- macOS. The packaged app has been verified on Apple Silicon; Intel builds have not been verified.
- Node.js **22.12+** or a current Node.js 24 release, with npm.
- Installed **Claude Code** and **Codex** CLIs, with accounts that can use them.
- Git for cloning the project and viewing workspace changes.

The adapters use current CLI flags, including Claude Code's `--restricted`, `--output-format stream-json` and `--include-partial-messages` options and Codex's `--ignore-user-config` / `--ignore-rules` options. Codex authentication is reused, but user config and exec-policy rules are not imported into these runs. If an older CLI rejects an option, update that CLI before continuing.

### Install and launch

```sh
git clone https://github.com/AhmedSherifRashwan/Tandem.git
cd Tandem
npm ci
```

Verify the CLIs and sign in if needed:

```sh
claude --version
codex --version

claude auth login
codex login
```

Launch the desktop app:

```sh
npm run desktop
```

1. Choose **Open a workspace** and select a trusted folder.
2. Open **Connections** to check whether both CLIs are detected.
3. Enter a prompt and choose **Normal** or **Deep reasoning**.
4. Choose **Plan** for a read-only proposal. Review it, use **Revise plan** for changes, or choose **Build this plan** to authorize execution.
5. In **Chat**, enable **Allow workspace changes** only when you want direct execution without a saved plan.

The connection badge checks installation, not authentication or available usage. Your first real prompt verifies account access. Normal and Deep modes consume your providers' usual allowances.

### Build a Mac app

```sh
npm run package
```

The app bundle is written to `release/tandem/mac-arm64/Tandem.app` on Apple Silicon, or `release/tandem/mac/Tandem.app` for an Intel build. Packaging reuses the installed Electron distribution. There is no signed installer or notarized download in this initial release.

## Plan → Build → Review → Apply

**Chat / Plan** controls the workflow; **Normal / Deep reasoning** independently controls the amount of review.

1. Select **Plan**, choose a workspace, and describe the work. Both agents inspect and propose; the final plan requests scope, assumptions, affected files, ordered tasks, dependencies, acceptance checks, and risks.
2. Review the saved plan in chat or the report preview. **Revise plan** starts another planning prompt; the new result becomes a new version and supersedes older versions.
3. Choose **Build this plan**. That click authorizes the latest saved version in its original workspace. Tandem creates a detached Git worktree containing your current files. Codex is the sole writer there, and the approved plan is passed to execution. The composer stays in Plan mode for your next prompt. A consumed, superseded, or wrong-workspace plan cannot be built again; revise it to start a new attempt.
4. Follow the stage list and elapsed time. Expand stages to inspect outputs. Stop cancels pending work; it does not undo existing file changes. A run interrupted by closing the app is marked interrupted on restart and is never automatically replayed.
5. **Isolated changes to apply** opens after a write-enabled run, even if it fails or is stopped. Review the combined changes across retries, then choose **Apply reviewed changes** and confirm. Your original working files stay unchanged until Apply. **Review this run’s changes** still opens the attempt-specific diff and restore controls. Refresh switches back to the original working-tree view.

Plan mode forces `write: false` at orchestration and rejects Plan+write requests at MCP. Claude receives only read/search tools; Codex runs in its read-only CLI sandbox with approval escalation disabled. The desktop also blocks manual file saves and Terminal commands while Plan is selected. Codex can use sandboxed read commands to inspect a project; this is not a promise that no subprocess runs. Provider-managed policies still apply.

Run reviews save a private local checkpoint through MCP and persist the resulting diff with the response. They include tracked and non-ignored untracked files, preserve pre-existing changes, and do not modify Git's index. Reviews also include concurrent external edits; they cannot attribute every change exclusively to an agent. Limits: 4,000 files, 1 MB per text file, 16 MB baseline content, and 1 MB of displayed patches. Ignored files are excluded; binary, symlink, unreadable, and oversized content is flagged as omitted. Isolated builds require a Git repository root with an initial commit and a successful starting snapshot; setup failure never falls back to writing the original workspace. Interrupted runs may lack an attempt-specific end snapshot; resume or refresh the isolated review to inspect current work. Selected-file restore is available for supported text files in new completed checkpoints. There is no automatic restore for older runs, incomplete checkpoints, or unsupported content.

### Isolated worktrees and Apply

All new write-enabled agent runs—including Chat with workspace changes enabled—execute in a detached Git worktree stored under Tandem’s private application data. Plan builds keep a combined worktree plus a separate worktree for each task. Tasks whose dependencies are complete run in waves of up to three concurrent Codex writers. Each new task starts from the latest integrated result; retries reopen that task’s existing worktree. New builds get separate worktrees. The original branch and index are kept unchanged; Git adds normal worktree administration metadata.

The starting files include tracked files and non-ignored untracked files, carrying staged/unstaged text and deletions into isolation. Ignored files (including ignored dependencies, build outputs and `.env` files) are not copied or symlinked. Install dependencies inside the worktree when the approved task requires them. Initial copies support regular files up to 100 MB each and 512 MB total, within the review file-count limit. Repositories containing symlinks or submodules currently fail isolation explicitly.

**Review isolated changes** refreshes the full diff against the start of the isolated build. **Apply reviewed changes** copies all reviewed supported text changes into the original workspace, preserving earlier edits and Git staging. It does not merge branches or create commits. Unsupported changed files, oversized patches, and protected or previously ignored paths block automatic Apply. If a destination file’s content or permissions changed since isolation began, that file is skipped; independent files can still apply. Inspect the per-file results. A changed original HEAD or stale worktree review blocks Apply. Repeated Apply uses durable receipts and does not overwrite later edits to files already applied.

Apply ends resume for that worktree, including partial/conflicting applies; revise the plan to start a new isolated build. Worktrees and reviews survive restart. Deleting a conversation asks before permanently removing its worktrees, including unapplied changes. The editor and manually approved Terminal commands still act on the original workspace. Git worktrees isolate working files, not arbitrary command side effects: they share repository metadata and do not replace provider sandboxing.

### Parallel progress and conflict review

Task cards show pending/running/done, the running count, each task’s worktree path, integration status, observed commands and test results. The planner is asked to declare every dependency and add a final integration-test task where needed. Parallel calls consume provider capacity concurrently; they do not create additional accounts or bypass quota limits.

At a wave boundary, Tandem combines nonconflicting text changes from successful tasks into the combined worktree. Different whole-file versions of the same path require review, even when the changed lines do not overlap. Identical resulting content and permissions can combine automatically. No new dependent tasks start while integration is blocked.

**Review isolated changes** shows **Task conflicts**, with each task’s patch. For every supported conflict, choose **Use task … version** or **Keep existing combined version**, then click **Resolve task conflicts**. This selects a whole-file result; other versions stay in their task worktrees. It changes only the combined worktree. Use **Resume unfinished tasks** to run dependents or regenerate the final response, then review and Apply separately. Refreshing the isolated review recomputes pending conflicts; changed versions invalidate old choices. Unsupported/binary changes need manual reconciliation and cannot be resolved with these controls.

Apply is blocked while task conflicts are pending. If a task failed or was cancelled, its partial changes remain visible in its task review but are excluded from combined Apply; the pane lists tasks not integrated. You can apply completed work explicitly, ending resume for that build. Passing task checks do not prove the selected combined version is correct: use a dependent verification task or inspect/test it before Apply.

### Restore selected files

Open **Review this run’s changes**, select the file checkboxes, and click **Restore selected files**. The confirmation lists the selected operations. Restoring a modified or deleted file brings back its exact pre-run text and ordinary permission bits; restoring a newly added file removes it. For isolated runs this restores only files inside the reviewed worktree, not the original workspace. Failed or cancelled tasks retain task-specific restore controls. After successful integration, restore from the combined run review instead; task snapshots remain historical evidence. The restored content includes the edits present when that attempt began. Staged content stays in the unchanged Git index, and unselected files are untouched.

Before restoring each file, Tandem compares its current content and permissions with the saved end-of-run state. Files changed afterward, recreated deleted files, and symlink replacements are skipped with a conflict message. Other eligible selected files can still restore. There is no force-overwrite option or automatic merge of later edits. Save or discard unsaved editor changes first and pause external writers during restore; this is a per-file operation, not an atomic transaction across the whole workspace.

Restore requires the run's original workspace and is blocked during another workspace operation. It is an explicitly confirmed action, including while the composer is in Plan mode. Files with missing, oversized, binary, invalid UTF-8, symlink, or protected-path snapshots cannot be restored. Files excluded at the start cannot be treated as newly added files and deleted. The history diff remains a record of the run; restored files get a **restored** label.

Checkpoints live in `~/Library/Application Support/Tandem/checkpoints/` with private directory/file permissions. They contain original and ending file contents, survive app restarts, and consume local disk space. Completed checkpoints retain only changed files. Deleting a conversation removes its linked checkpoints. Old runs that predate checkpoint storage cannot be restored. An interrupted run without a completed end-state snapshot remains review-only. File restore cannot undo commands, database changes, network requests, or other external side effects.

### Track plan tasks

New plans include 1–12 ordered tasks, with scope, dependencies and up to eight exact check commands per task. Expand **Planned tasks** before choosing Build to review that scope and those checks. Build runs up to three independent Codex tasks concurrently, one writer per task worktree and one task per invocation. Declared dependencies determine scheduling; tasks wait until the current wave has finished and its successful changes have integrated. Existing plans without task data remain usable as a single legacy task; revise them for a more detailed breakdown.

The **Task progress** panel shows pending, running and done, plus blocked, failed, needs review, cancelled or interrupted when applicable. Each task keeps its summary, observed commands, check results and a **Review task changes** button. Task diffs compare the workspace immediately before and after that task, including concurrent external edits. They are historical comparisons; use the full run review for selected-file restore.

A task becomes done only when the agent reports completion and all specified check commands have observed zero exit codes. No-check tasks explicitly show that completion is agent-reported and still requires review. A failed check or missing/mismatched command evidence produces **needs review**, even if the agent claims success. Test output is bounded, and an exit code is evidence about that command—not independent proof that every acceptance criterion is satisfied.

Check matching accepts exact commands and simple shell wrappers. Compound or differently spelled invocations may remain **not observed**; the command log lets you inspect what actually ran. Commands are executed by Codex within its existing workspace sandbox; Tandem does not automatically run plan commands through the unrestricted Terminal tool. The command log retains up to 100 commands per task.

If a task fails, its already-running peers finish and successful peer changes are integrated; no new wave starts. Dependents and remaining tasks stay pending. Stopping a run retains completed tasks and marks the active task cancelled. Restarting after an interrupted run marks only the active task interrupted; it never replays writes. Task history survives restart. Choose **Retry unfinished tasks** after a failure or **Resume unfinished tasks** after cancellation/interruption. Tandem skips completed tasks, retries unfinished tasks whose dependencies are complete, then continues in dependency order. Each retry collects fresh command/test evidence and instructs the writer to inspect partial work before editing. Completed-task checks are historical evidence, not rerun checks.

Each attempt stays in chat history with its own changes and restore checkpoint. Retries reuse each unfinished task’s own worktree; completed independent peers are not rerun, even if an earlier-listed task failed. Older runs created before isolation cannot resume; revise their plan to start an isolated build. A resumed run’s full review covers only that attempt; restoring it preserves edits from previous attempts. Only the latest attempt of the latest plan can resume, in its original workspace. Restoring files from any attempt disables resume for that plan: revise it to account for the restored state. External edits are not automatically reconciled; review them before resuming. Completed tasks are skipped, but a retry is a new CLI invocation, not an exactly-once continuation of commands or external side effects. If all tasks finished and synthesis failed, resume retries the response without executing tasks again. Resume is explicit. Task results reflect tests in individual worktrees; include a final dependent verification task to test the combined result, especially after conflict resolution.

## How the modes work

| Mode | Workflow | Typical model calls |
| --- | --- | ---: |
| Normal | Claude + Codex independently → unified response | 3 |
| Deep reasoning | Independent answers → Codex cross-review → Claude revision → unified response | 5 |
| Chat with workspace changes enabled | Adds one Codex execution pass before final synthesis | +1 |
| Build an approved plan | Executes each task separately before synthesis | +N tasks |

Independent answers run concurrently. The remaining phases run in order. Synthesis uses Claude when its initial response succeeds, otherwise the available Codex response.

**Separate writers:** consultation, cross-review, revision, and synthesis are read-only. Only Codex task execution receives `workspace-write`. Up to three plan tasks can write concurrently, each in its own worktree; no two tasks write into the same working directory. Chat execution remains one writer. Write permission resets when the app restarts.

**Visible collaboration:** stages contain the agents' task outputs, critiques, and conclusions—not hidden chain of thought. Response text and selected tool activity stream through MCP progress notifications, separately for each agent and stage. Completed responses replace provisional text; failed or stopped stages retain their last received partial output.

**Failure handling:** if one initial agent fails, the final response discloses that both agents did not cross-check it. If both fail, the app shows an error. A later review or execution failure is shown with completed stage outputs retained. Stopping a task cancels pending calls; changes already made on disk remain available for review.

### Live output

Running stages open automatically and display **Live response** plus tool activity. Claude streams public text deltas; Codex sends the item updates exposed by `codex exec --json`. Codex may buffer an answer or command output until an item finishes—Tandem does not invent token updates. Command activity includes the command, available output and exit code. Read/search activity shows the tool or query; file-change activity lists paths. The final unified response streams in its own stage too.

Output follows the latest text inside each output pane. Scroll up to pause following, then choose **Follow latest output** to resume. Completed stages can be expanded in conversation history. Cancellation and failures preserve already-received partial text, clearly labelled as incomplete. Private thinking/reasoning event fields, raw initialization metadata, and arbitrary tool arguments are not displayed.

The local adapters normalize provider events and send standard MCP `notifications/progress`, tied to each tool call's progress token. No additional model API or non-MCP channel is introduced. UI updates are batched at roughly 100 ms; in-progress history is saved at most once per second, then finalized when the run ends. A crash can lose the last unsaved batch.

Live history is bounded: up to 120,000 response characters, the latest 30 activities, and the last 12,000 output characters per activity; the UI shows the most recent 24,000 response characters. Truncation is labelled. The existing overall CLI output limit remains. Tool events are activity reports, not proof that the task succeeded—review the final response and file diff.

Provider format reference: [Codex event types](https://github.com/openai/codex/blob/main/sdk/typescript/src/events.ts) and [item types](https://github.com/openai/codex/blob/main/sdk/typescript/src/items.ts). Claude streaming flags are checked against the installed CLI's help.

## Your workspace

| Pane | Behavior |
| --- | --- |
| Files | Browse and edit existing text files up to 1 MB. Saves reject changes made against an out-of-date file. |
| Changes | View tracked Git changes against `HEAD`, plus status entries for untracked files. Repositories without a commit use the unstaged diff. |
| Report | Preview an assistant response as Markdown and export it as a PDF. |
| Terminal | Review and run a command in the selected folder, then inspect its output and exit code. |

The file tools resolve paths and reject traversal or symlinks outside the selected workspace. The editor also protects `.git`, `.aws`, and `.ssh` subdirectories from direct saves.

Explicit Terminal commands run with your Mac user permissions after confirmation. The selected folder is their working directory, **not an operating-system sandbox**. Codex's agent execution pass uses the CLI's workspace sandbox; it does not use a sandbox-bypass flag.

Resize the workspace/preview pane by dragging its left divider. Double-click it to reset; focus it and use **Left/Right arrows** to adjust, **Shift** for larger steps, **Home/End** for the limits, or **Enter** to reset. The chat retains a minimum usable width. On phone-sized windows, the pane fills the screen.

Keyboard shortcuts: **⌘N** for a new conversation, **Enter** to send, and **Shift+Enter** for a newline.

## Architecture

```mermaid
flowchart TD
    UI[React chat and workspace UI] -->|Restricted Electron IPC| Main[Electron main process]
    Main --> Flow[Deterministic dual-agent workflow]
    Flow --> Client[MCP SDK client]
    Main --> Client
    Client -->|JSON-RPC over stdio| Server[Local MCP server]
    Server --> Claude[Claude Code CLI]
    Server --> Codex[Codex CLI]
    Server --> Files[Workspace files, Git and commands]
    Claude --> Anthropic[Claude provider]
    Codex --> OpenAI[Codex provider]
    Main --> Local[Local history, OS dialogs and PDF printing]
```

### What “MCP-only” means here

All agent and workspace-tool calls cross the local MCP boundary. The adapters then invoke the installed CLIs, which handle their own authenticated provider requests and built-in tools.

Window controls, history persistence, file-picker dialogs, and PDF printing are desktop infrastructure handled by Electron. There are no direct model API integrations in Tandem.

This project does not connect to the ChatGPT or Claude desktop applications, import their chat histories, or depend on an official general-purpose model-chat MCP server. It is an independent project, not affiliated with OpenAI or Anthropic.

### MCP tools

| Tool | Purpose |
| --- | --- |
| `agent_status` | Detect the installed CLI versions. |
| `agent_generate` | Invoke Claude or Codex with a prompt and workspace context. |
| `workspace_list` | List a directory within the workspace. |
| `workspace_read` | Read a bounded text file. |
| `workspace_write` | Save an existing file with a stale-content check and return a diff. |
| `workspace_diff` | Read Git changes and working-tree status. |
| `workspace_review` | Save a bounded checkpoint, compare files after execution, and discard linked checkpoints when deleting history. |
| `workspace_restore` | Restore selected checkpoint files after current-state checks. The desktop supplies explicit confirmation. |
| `workspace_isolation` | Create/reopen detached worktrees, review cumulative changes, apply reviewed text changes with conflict checks, and clean up. |
| `workspace_command` | Execute a local command. The desktop client supplies the confirmation step. |

The server uses trusted local stdio; it is not designed to be exposed as a network service. A different MCP client must implement its own user-approval policy for command execution.

### Project map

```text
electron/
  main.cjs          Desktop lifecycle, IPC, history, MCP client, PDF export
  preload.cjs       Narrow API exposed to the isolated renderer
  orchestrator.mjs  Normal/deep workflows and the single-writer pass
mcp/
  server.mjs        MCP tools and CLI adapters
  core.mjs          Process lifecycle, output parsing, path containment
src/                React interface and styles
scripts/            Desktop checks, live-agent checks, icon generation
tests/              Backend, transport, adapter and browser tests
docs/               Design notes, screenshot and verification record
```

Built with Electron, React, TypeScript, Vite, the official MCP SDK, React Markdown, and Lucide. The chat UI is custom React; it does not use the `@assistant-ui/react` package.

## Upgrading from NexusLink

Tandem is the new name for NexusLink. On first launch, Tandem copies existing NexusLink history into its own data folder if no Tandem history exists. The original files are preserved, and existing Tandem history is never overwritten. Close the old app before switching so that the copied history includes your latest conversations.

The older `NEXUS_CLAUDE_BIN` and `NEXUS_CODEX_BIN` overrides remain supported; `TANDEM_*` values take precedence.

## Privacy and configuration

- **Local history:** conversations and completed stage outputs are stored in `~/Library/Application Support/Tandem/history.json`.
- **Provider traffic:** prompts and relevant workspace context are sent through the CLIs to their providers. Provider terms, retention settings, and account limits still apply.
- **Credentials:** the adapters rely on the CLIs' existing authentication. Tandem does not add an API-key settings screen or copy credentials into chat history.
- **App services:** Tandem adds no hosted backend, analytics, or telemetry. The CLIs and providers retain their own behavior and settings.
- **Reports:** raw HTML is not executed, and remote report images are not loaded.

Common executable locations are discovered automatically, including Homebrew, `~/.local/bin`, and NVM installations. Override executable paths when launching from Terminal if needed:

```sh
TANDEM_CLAUDE_BIN=/absolute/path/to/claude \
TANDEM_CODEX_BIN=/absolute/path/to/codex \
npm run desktop
```

## Development and tests

| Command | Purpose |
| --- | --- |
| `npm run dev` | Browser-only UI preview. Native actions require the desktop app. |
| `npm run build` | TypeScript validation and production renderer build. |
| `npm test` | Backend, orchestration, filesystem and real MCP-transport tests. No model accounts required. |
| `npm run test:ui` | Browser interaction/layout checks. Requires Google Chrome. |
| `npm run test:desktop` | Native launch, MCP startup, temporary chat history and PDF checks. |
| `npm run test:parallel` | Native concurrent writers, persistent conflict review, dependent verification, resume and Apply with fixtures. |
| `npm run test:tasks` | Native task lifecycle, real local test exits, per-task diffs, isolated worktrees, review/apply, retry without replaying completed tasks, cancellation and interrupted recovery with fixtures. |
| `npm run test:stream` | Native streaming checks with isolated CLI fixtures, concurrent providers, cancellation, failure and restart. |
| `npm run test:plan` | Native Plan/Build workflow with isolated CLI fixtures, actual file changes, failure, cancellation, restart, selected restore and later-edit conflicts. |
| `npm run test:agents` | Live MCP requests to both providers; consumes account usage. |
| `npm run package` | Build an unsigned macOS app bundle. |

For a full live desktop chat test:

```sh
npm run build
node scripts/desktop-smoke.mjs --live
```

Native smoke tests use temporary histories and workspaces. CI runs the build and backend tests without provider credentials. The initial verification included 10 backend checks, 4 browser checks, live connections to both agents, a unified desktop response, and PDF export. See [the verification record](docs/verification.md) for the exact scope.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| A CLI is not detected | Run its `--version` command in Terminal. Check the executable path or use the override variables above. |
| A CLI is installed but prompts fail | Check `claude auth status` or `codex login status`, authenticate if needed, and confirm available account usage. Expand the failed stage for details. |
| Folder access is unavailable in the browser | Start `npm run desktop`; `npm run dev` is only the UI preview. |
| An agent cannot complete a write | Enable workspace changes. Operations outside Codex's sandbox or requiring additional approvals will fail rather than silently escalate. |
| Changes cannot be loaded | Select a Git repository. The file editor can still work in a folder without Git. |
| A file save is rejected | The file changed on disk after it was opened. Reload it before saving. |
| A conversation exceeds the model context | Start a new conversation with a concise summary and the relevant files. |

## Current limitations

- Streaming follows each CLI’s event cadence. Codex can buffer text or tool output until an item completes; there is no fabricated token stream.
- Context is replayed from the most recent 20 messages; native provider sessions are not resumed. Large messages can still exceed context limits.
- Custom remote MCP servers are not configurable yet.
- The editor handles existing text files. Agents can create files during the write-enabled execution pass.
- Reports export to PDF; arbitrary PDF attachments are not parsed.
- Deep-mode orchestration is covered by deterministic tests; live deep discussions, web-search results, and agent-written code changes were not separately exercised in the initial verification.
- Public distribution still needs signing, notarization, and further release hardening. Windows and Linux are not supported by this version.

## Roadmap

Plan mode, task-level tracking, explicit resume/retry, live per-agent output, per-run change review, selected-file restore, isolated Git worktrees with Apply, and dependency-aware parallel task execution with conflict review are implemented. [Read the remaining roadmap](docs/roadmap.md): role-based teams, more flexible team roles and improved context management. Those remaining items are proposals.

See [the brand assets and usage notes](docs/brand.md) for the Tandem logo and Mac icon.

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for local setup, checks, and areas where contributions would help. Please keep the MCP-only connector boundary and single-writer behavior intact.

## License

[MIT](LICENSE). Third-party dependencies retain their own licenses. Claude, ChatGPT, and Codex are names of their respective providers.
