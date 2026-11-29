# Verification

Verified on this Mac on 2026-11-26:

- TypeScript check and production Vite build: passed.
- 10 backend tests: passed, covering orchestration, single-writer mode, cancellation, provider failures, workspace containment, stale writes, real MCP transport, and CLI adapter fixtures.
- 4 Chrome UI checks: passed, covering the composer, settings, honest browser-preview behavior, and layouts at 1440, 1024 and 390 pixels.
- Production visual inspection: zero failures and zero warnings. Screenshots reviewed; small labels, contrast and empty-state scrolling corrected.
- Live Claude MCP call: passed with the installed, authenticated Claude Code CLI.
- Live Codex MCP call: passed with the installed, ChatGPT-authenticated Codex CLI.
- Live native desktop normal-mode round trip: passed, including both independent answers, synthesis and the rendered final response.
- Native chat persistence and actual PDF generation: passed.
- Packaged Apple Silicon app launch: passed with its bundled MCP server, CLI detection, chat persistence and PDF export.

Tests used isolated temporary histories and workspaces. They did not modify existing user conversations or project files. Live deep-mode discussions, live web-search results and agent-generated code changes were not separately exercised; their orchestration and configuration are covered by deterministic tests. The first release delivers stage-level progress, not token streaming. The app is unsigned and not notarized.

The build is pinned to Electron 40.10.2, the compatible runtime cached on this Mac, and reuses the installed Electron distribution when packaging.

## Tandem rename

The renamed build passes 12 backend tests, including two checks for preserving and importing NexusLink history without overwriting existing Tandem data. The packaged Tandem app passes native startup, name/title checks, MCP connection, CLI discovery, chat persistence, and PDF export checks. The README screenshot was captured from this packaged build with isolated test history. The original NexusLink app bundle is retained; Tandem builds into `release/tandem/`.

## Brand identity and adjustable preview

The paired-T logo is used in the interface and in light/dark README wordmarks. The generated transparent PNG is packaged as the app's `icon.icns`; the editable flat SVG is also included. The identity was reviewed at full and small sizes.

All six browser checks pass, including pointer dragging, keyboard resizing, saved width, reset, collapse/reopen, and viewport changes. CSS enforces the chat's minimum width even before resize observers update. The packaged Mac app also passes logo loading, keyboard resizing/reset, MCP startup, chat persistence and PDF export checks. The README screenshot is captured from the packaged app using isolated test history.

The roadmap is research and a proposal only; no plan mode or additional agent-team execution was enabled in this change.

## Plan mode, progress and change review — 28 November 2026

- 19 backend tests cover Plan permission normalization and MCP rejection of Plan+write, approved-plan version/workspace validation, single-writer execution, cancellation, restart recovery, and file reviews against pre-existing edits. Reviews detect added/deleted/modified files, flag omitted binary/symlink content, exclude ignored files, and leave Git's index unchanged. Partial provider output cannot hide a failed turn.
- Seven browser tests cover the existing layouts/resizing and the separate Plan/Deep controls, clearing write permission on entering Plan, and disabling manual writes.
- The rebuilt Apple Silicon app passed startup, MCP discovery, preview resizing, history and PDF export.
- The packaged native fixture workflow exercises real Electron IPC → MCP → CLI processes with temporary Git files. It verifies plan versioning, explicit Build, replay rejection, progress, actual diffs, review after failures and cancellation, and persisted history on restart. Fixtures do not consume provider quota.
- Live planning completed with Codex and the disclosed single-provider fallback; the test workspace stayed unchanged and the plan persisted across restart. Full live dual-provider validation is blocked by Claude's weekly usage limit (`usage_limit_reached`). A stricter test correctly rejects this as full two-provider success. No live build was performed.

Run review is bounded and Git-based. It does not provide undo, exclusive attribution of concurrent changes, token streaming, or task-level execution tracking. Interrupted runs retain their recorded stages but may lack a final diff; users must inspect the current working tree. Existing source-build signing/notarization limitations remain.

## Selected-file restore — 28 November 2026

22 backend tests and seven browser checks pass. Restore regressions cover pre-existing staged, unstaged and untracked work; modified, deleted and newly added files; preserved permission bits; unchanged Git index and unselected files; later-edit conflicts; recreated files; symlink parents; ignored files newly exposed by ignore changes; binary/invalid UTF-8 exclusions; workspace/path validation; durable checkpoints; and repeat restores that leave subsequent edits untouched.

The rebuilt Apple Silicon app passes startup, MCP discovery, history, preview resizing and PDF export. Its native Plan/Build fixture test now restarts the app and MCP process before selecting a file for restore. It verifies cancellation of the confirmation, successful restoration to the exact pre-run text, the disabled restored checkbox, conflict feedback after later user edits, and removal of linked checkpoints when deleting the test conversation. All tests use temporary workspaces and history. No live model calls are needed for this filesystem feature.

Restore is per-file, with current-content and permission checks. It does not merge later edits or undo external side effects. Concurrent external writers should be paused. Old runs and interrupted runs without a complete checkpoint cannot be restored automatically.

## Live per-agent output — 28 November 2026

28 backend tests and seven browser checks pass. Streaming coverage includes concurrent MCP progress before final results, per-call routing, split UTF-8 and trailing-line framing, Claude delta/full-message reconciliation, Codex cumulative item updates, bounded output, final-batch flushing, cancellation, late-callback rejection, hidden-reasoning filtering, and avoiding raw CLI payloads in error messages.

The rebuilt Apple Silicon app passes native streaming checks with isolated CLI fixtures: both providers show response text and tool activity before completion; command output can be scrolled independently and followed again; stopped/failed runs retain partial output; and that output survives restart. Packaged Plan/Build, selected-file restore, history, MCP discovery, preview resizing, and PDF checks also pass.

A live Codex read-only check delivered three MCP progress updates with public text and tool activity, and left its temporary file unchanged. Claude accepted the streaming invocation but returned its account's weekly usage-limit error; successful live Claude streaming could not be verified. Its successful streaming path is covered with representative CLI event fixtures. Live checks are opt-in (`node scripts/live-stream-check.mjs codex` or `claude`) and consume provider usage.

Streaming reflects the provider CLI's event cadence. It does not expose private reasoning or manufacture token-level events. Display history is bounded and labelled when shortened; a crash may lose the last unsaved progress batch.

## Task-level tracking — 28 November 2026

35 backend tests and seven browser checks pass. New coverage validates bounded plan task data and dependencies, legacy-plan fallback, sequential execution, per-task diffs, exact check-command matching, observed exit codes, missing/failed check evidence, blocked tasks, cancellation, and interrupted-run recovery. Final MCP results include observed command evidence so completion does not depend on progress-notification timing. An agent's success claim alone cannot mark a task with unobserved or failing specified checks done.

The native task fixture uses actual local Node test scripts in a temporary Git workspace. It verifies pending → running → done transitions, passing command output, separate file diffs for two tasks, a deliberately failing check that stops the next task, cancelled tasks, and task history after restart. Provider responses are deterministic CLI fixtures; this is not a live-model benchmark. The fixture preserves earlier workspace edits. The rebuilt Apple Silicon app passes this task workflow, the Plan/Build and selected-file restore workflow, live-output fixture checks, and startup/history/PDF checks.

New plan builds use one Codex writer invocation per task. Task diffs are historical comparisons without task-specific restore controls; selected-file restore remains available from the full run review. No-check completion is labelled agent-reported. Automatic resume and parallel task execution remain future work.

## Explicit task resume and retry — 28 November 2026

37 backend tests and seven browser checks pass. Resume authorization validates the saved latest plan/attempt, original workspace, task order, and whether selected-file restore invalidated completed work. Orchestration tests verify that completed tasks are not executed again, failed tasks collect fresh evidence, previous attempts remain unchanged, and a synthesis-only retry makes no writer calls.

The native task fixture now retries a failing second task after restart, verifies the first task's file is unchanged, retains the failed attempt and its results, and rejects resuming the superseded attempt. It also seeds the durable running state left by an interrupted task, restarts the app, and explicitly resumes it. The rebuilt Apple Silicon app passes this recovery workflow and the Plan/Build and selected-file restore regression workflow. Providers are deterministic CLI fixtures and check commands are real local Node scripts; this does not validate live model behavior.

Resume creates a new run/checkpoint for the remaining work. Completed-task tests are retained historical evidence, not rerun checks. Partial edits stay on disk, and retries are new CLI calls instructed to inspect them; external side effects are not guaranteed exactly-once. Restored builds require a revised plan. There is no automatic restart replay or parallel task execution.


## Isolated Git worktrees and reviewed Apply — 28 November 2026

42 backend tests and seven browser checks pass. Real Git tests cover copying staged, unstaged, deleted and untracked starting files; excluding ignored files; retaining unchanged binary/large assets; preserving the original branch and index; Apply after restart; repeated Apply receipts; later-edit and symlink-parent conflicts; independent file application; stale review and changed-HEAD rejection; unsupported binary/ignored-path rejection; and worktree cleanup. Isolation setup failures have no direct-write fallback.

The native fixture workflows now verify that builds leave original working files unchanged, cancelling Apply leaves them unchanged, confirmed Apply transfers the reviewed text changes, retries reuse the same worktree without replaying completed tasks, and selected-file restore acts only within isolation. Temporary histories and repositories keep user data separate. CLI responses are fixtures; local Node check commands are real. The rebuilt Apple Silicon app passes the worktree task workflow, Plan/Build/restore/cleanup workflow, and streaming regression workflow. No live model write execution is claimed.

New write-enabled Chat runs and plan builds use one detached worktree per build chain. Reviews for Apply cover the whole chain; run/task reviews remain historical attempt-specific views. Dependencies and ignored configuration are not copied. Applying is per-file with explicit conflicts, not an atomic merge. Worktrees share Git metadata and do not sandbox arbitrary external side effects. Binary or oversized changes require manual handling; symlinks/submodules currently prevent automatic isolation. Older direct-workspace runs must be replanned instead of resumed.


## Parallel task worktrees and conflict review — 29 November 2026

50 backend tests and seven browser checks pass. Scheduler tests prove three independent writers overlap in distinct roots, dependent work waits, failure retains successful peers, cancellation starts no new wave, retries skip completed independent peers, and process waits are scoped to each task workspace. Real Git tests cover nonconflicting integration, dependent snapshots, persisted overlapping-file conflicts, blocked Apply/forks, stale resolution rejection, explicit version selection, and recursive task-worktree cleanup.

The native parallel fixture launches two concurrent task CLI processes, proves both start before either finishes, preserves original files, restarts with a pending conflict, selects a whole-file version, resumes without repeating completed writers, executes a real local verification command in the dependent task, and applies the combined changes with the original index unchanged. Existing task retry/cancellation/restart and Plan/Build/restore/cleanup fixtures also pass. The rebuilt Apple Silicon app passes parallel conflict/resume/Apply, Plan/Build/restore/cleanup, and streaming workflows. Provider responses are fixtures; no live provider concurrency or quota behavior is claimed.

Scheduling uses waves of up to three writers. One failed task stops future waves while its running peers finish. Only successful task changes integrate; unfinished partial changes stay in their own worktrees. Conflict resolution selects whole-file versions, not a line-level merge. Task checks are local to each task worktree; combined verification requires a dependent check task or manual testing. Unsupported changes require manual handling. The original workspace still changes only through confirmed Apply.
