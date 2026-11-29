# Contributing to Tandem

Thanks for helping improve Tandem. Small, focused changes are easiest to review.

## Work locally

1. Fork and clone the repository.
2. Install Node.js 22.12+ (Node.js 24 recommended for matching the tested environment) and run `npm ci`.
3. Use `npm run dev` for UI-only work, or `npm run desktop` for native features.
4. Run `npm test` and `npm run build` before opening a pull request.

UI checks use Google Chrome: `npm run test:ui`. Native checks run on macOS: `npm run test:desktop`. Run `npm run test:plan` for the Plan/Build flow with deterministic CLI fixtures; it uses temporary workspaces and needs no provider login. Run `npm run test:parallel` for concurrent task worktrees, conflict choices, dependency verification and Apply. Run `npm run test:tasks` for task state transitions, real fixture test commands and per-task change review. Run `npm run test:stream` for native live-output checks using isolated fixtures. Live tests require authenticated Claude Code and Codex CLIs and consume provider usage; they are optional and never belong in unauthenticated CI.

## Pull requests

Describe the problem, resulting behavior, and checks you ran. For interface changes, include a screenshot. For a bug fix, include reproduction steps or a regression test when it adds meaningful coverage.

Preserve these boundaries:

- Agent and workspace capabilities go through MCP.
- Plan mode stays read-only. Build resolves a saved plan ID and version in the main process, never a renderer-supplied plan body.
- Only the explicit execution phase can give Codex write access, in an isolated worktree. Never fall back to the original workspace on isolation failure.
- Apply must use the reviewed snapshot, preserve the original index and earlier edits, reject stale reviews, and report conflicts without overwriting later edits.
- The renderer remains isolated from Node.js and unrestricted IPC.
- Restore must use saved checkpoint content, reject later file edits, and leave Git staging and unselected files alone. Add regression coverage for any changes to this path.
- Parallel tasks must use distinct worktrees, obey dependency barriers and stop new waves after failure. Conflicts must block Apply until explicitly resolved.
- Provider failures, incomplete work, and missing authentication stay visible to the user.
- Conversation history, credentials, `.env` files, private prompts, and local build artifacts must not be committed.

Useful areas for contributions include configurable team roles, configurable MCP servers, better context management, accessible keyboard navigation, and signing/notarization support. These are potential directions, not promised features.

## Reporting problems

Include your macOS version, Node.js version, CLI versions, steps to reproduce, and relevant redacted error text. Do not include credentials, private workspace contents, or full chat history unless it is safe to publish.

If you discover a security issue, avoid posting sensitive details in a public issue. Check whether the repository offers GitHub's private vulnerability-reporting option before sharing a reproduction.

Contributions are provided under the repository's MIT license.
