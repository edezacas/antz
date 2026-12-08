# antz specification and implementation plan

antz supports Codex runs, native routing, run records, explicit resume, watch,
cleanup and interactive configuration. The companion skill is installable from
GitHub. The [release guide](release.md) covers packaging and installed-CLI checks.
The [live Claude Code and Codex trial](research.md#codex-workspace-writes)
completed an implementation stage and its read-only verification.

## First iteration

A caller gives antz a Markdown agent definition and one message. The caller owns the task, its acceptance criteria and any follow-up. For a fresh external run, antz passes the agent body, required skills and message to one new harness session in the caller's working directory. The harness can load its normal project instructions and contextual skills. The orchestrator's conversation, other runs and their reports are never assembled into this input.

```sh
antz run --agent ./agents/reader.md --prompt "Read the version from the fixture."
antz run --agent ./agents/reader.md --prompt-file ./message.txt
antz config --show
```

1. **Resolve the route.** Require exactly one prompt option. Read UTF-8 prompt files literally. Parse YAML frontmatter, require a name and use it as the configuration key. Read the closest ancestor `.antz/config.json` and the global `~/.config/antz/config.json`. A local agent entry replaces the entire global entry. An absent effective entry or explicit `native` returns the native result immediately. Missing Codex or missing external skills cannot prevent native dispatch. Invalid applicable configuration yields an error. `config` edits routing and retention interactively. `config --show` exposes the effective agent entries and retention value with their origins.
2. **Prepare the external input.** Use the configured Codex model and optional effort. Pass the Markdown behavior and the message with distinguishable boundaries. Resolve required skills against the project root's `.agents/skills/`, then the user's `~/.agents/skills/`. Use the Git worktree root when present, otherwise the nearest configured directory or the working directory. Preload each resolved skill once in declaration order, provide its actual base directory for relative resources and follow valid symlinks. A missing skill fails before launch and names the searched paths. Leave selection of contextual skills to Codex.
3. **Enforce read-only execution.** Read-only workspace access applies to every external run in this iteration. Apply Codex's native restrictions without weakening existing policy. Keep the permission to read, execute a permitted read-only shell command and use compatible authorized tools. Check the effective tool configuration before starting a model turn. If an enabled MCP tool or other execution path can write to the workspace and the effective policy cannot prevent it, or a required restriction cannot be established, return a bounded error identifying the conflict. A missing Edit or Write entry, an MCP description or a prompt instruction is insufficient evidence. Probe native policy inspection first. If it cannot establish the restriction, fail closed and record the affected configuration. Do not silently disable user-configured integrations, edit user settings or infer the task's needs from prose.
4. **Execute and collect.** Launch the Codex executable with separate argv entries and a pipe for long or multiline input. Keep both child output streams out of caller stdout and stderr. Capture the native session ID and turn events. Require successful process termination, a successful terminal turn and an identifiable final reply from that turn. Preserve the reply, including whitespace. Fail on missing evidence, nonzero exit, terminal failure or cancellation. Use a fresh final-output destination each time. Do not retry a turn or fall back to native after an external error.
5. **Return.** Emit one JSON object. The decoded response is the agent's literal report. The following table defines process status for run and, once available, resume.

| Outcome | stdout example | Exit |
| --- | --- | --- |
| Native route | `{"status":"native"}` | 0 |
| Completed turn | `{"id":"<run-id>","status":"completed","response":"Status: stopped"}` | 0 |
| Execution or permission failure | `{"id":"<run-id>","status":"failed","error":"<diagnostic>"}` | 1 |
| Invalid invocation, definition or configuration | `{"status":"failed","error":"<diagnostic>"}` | 2 |

Include the antz ID once allocated. The ID is independent of the harness session ID. Credentials, prompts and transcripts do not belong in diagnostics. A transport success makes no claim about the delegated work.

## Incremental delivery and acceptance

Implement one behavior at a time. Start with a failing observable test, make it pass and refactor. Use TypeScript, Node's test runner and native process/filesystem APIs. Keep harness-specific arguments, events and permission checks together. Use a YAML parser for Claude-compatible frontmatter. Add a shared adapter abstraction when integrating the second harness reveals what is common. Ordinary tests run against disposable repos and executable fixtures on PATH. Live compatibility checks record the actual harness version, model, observed result and unverified assumptions.

| Stage | Deliverable | Acceptance evidence |
| --- | --- | --- |
| 1a. Route and prepare | The commands above, manually configured, one supported external harness | A subprocess test shows local native overrides global Codex, removing the local entry restores the whole global entry, and an unavailable executable is never invoked on native. Both prompt forms preserve multiline and shell-like text. Verify local skill precedence, a symlink with a relative asset, deduplication and missing-skill failure before spawn. |
| 1b. Read-only Codex round trip | One foreground process, unique run ID, captured session ID, final-only JSON | With the real CLI in a disposable repo, read a known value through a tool and return it in a multiline reply. Compare the decoded response with the native final reply. Check both caller streams for an intermediate marker. A second fresh run has a different native session ID and receives no prior message. Observe an actual denied shell write and confirm the fixture is unchanged. For an incompatible MCP configuration, verify failure before inference. Use executable fixtures for malformed events, interruption and exit zero without a final reply. |
| 2. Run records, resume, watch and clean | Store metadata, append-only JSONL activity and final result in `.antz/runs/<id>/`. Resume accepts the same two exclusive prompt options and a run ID. `watch [id]` and `clean` operate on the project store. | Resume continues the original native session with its stored cwd, definition reference, harness, model and effort after config changes. Missing native session fails. Race two resumes and cleanup. Kill the owner mid-turn and preserve uncertain or active runs. A separate watcher sees activity before completion and new runs after startup. Closing it leaves the run alive. Test interrupted JSONL writes, historical replay and literal final reports. |
| 3. Companion skill | Small installable skill covering external and native launch, resume and errors. A known agent without a definite Markdown path uses effective config to decide whether it can run natively. An external mapping requires the path. | With the plugin installed in Claude Code, repeat Opus trials for direct launch, delegation from another skill, resume and a task requiring no delegation. Read traces to verify antz is consulted before dispatch, the correct path is used, a native agent runs once and an external child never recursively delegates. Exercise long-running Bash completion from the parent. Record misses before proposing any integration change. |
| 4. Claude Code and Codex development cycle | Add per-agent opt-in to Codex workspace writes and finish a development stage with the unchanged ai-factory plugin. | Opus invokes delegate, the skill routes the implementer to Codex, and the implementer adds a regression test and changes the allowed source. The delegate gate and scope checker pass and the orchestrator commits at the checkpoint. Resume the same Claude conversation and invoke a fresh Codex verifier with read-only access. Verify the parent transcript includes the final responses from antz. |
| 5. Configuration and distribution | Interactive config, package and skill installation. | From a scratch npm prefix, install the packed CLI and execute its bin. Inspect package contents and install the skill into a fresh client. Keep native routing and harness-specific model selection available. |
| Later. Additional harnesses | Evaluate OpenCode, Pi and agy as separate adapters. | Verify each installed CLI's launch, session, permissions and event contract with real turns. Confirm a deleted native session returns a failure and measure cancellation against any native service involved. |

### Stage 1 work order

1. Start with a failing CLI test for native routing when Codex is unavailable. Add the npm entry point and the minimum YAML and configuration loading needed to make it pass. Cover config precedence, per-agent inheritance and `config --show`.
2. Add subprocess tests for both prompt options and mandatory skill resolution. Exercise a symlinked skill with a relative asset and verify that a missing skill fails before the harness is invoked.
3. Check how Codex exposes effective sandbox and MCP settings before a model turn. Test rejection of a configuration whose workspace write access cannot be ruled out. Wire the fresh-session command and add fixture tests for literal final output, malformed or incomplete events, nonzero exits and interruption.
4. Run the real Codex checks in a disposable Git repository. Compare the returned report with the native final reply, verify that both caller streams exclude intermediate output, confirm two distinct native session IDs and record the denied write and the unchanged fixture. Record which checks passed and which remain unverified.

Use private temporary files for stage 1 capture. Durable history and the watcher arrive in stage 2. A failed live check remains a failed or unverified acceptance criterion even when deterministic tests pass.

### Codex workspace writes

Codex agent entries may set `access` to `workspace-write`. Read-only is the
default, including for stored runs created before this field existed. An
explicit write request requires the effective native Codex config to already
select workspace write through `sandbox_mode` or the built-in `:workspace`
profile. antz checks this before starting a turn and fails preflight for
unsupported access, additional writable roots or other policy it cannot
verify. Reopening a run keeps the stored access and checks the current native
policy again. Codex enforces its workspace sandbox. The calling workflow
enforces limits on which files belong to a task.

## Contracts for subsequent stages

* **Store and Git.** Keep runs at the active worktree root even when config is inherited from above it. Outside Git, use the configured directory if present, otherwise the user state directory, grouping runs by original working directory. Before writing inside a repo, use Git's effective local exclude path and verify the exclusion. Detect tracked `.antz/` files before writing. Leave the index and shared ignore rules alone.
* **Lifecycle.** Use exclusive creation for IDs, per-run mutual exclusion and atomic replacement for metadata and results. Persist last activity, ownership and state across interruptions. Keep the latest result and append all turns to the event log. Manual and automatic cleanup use the effective retention in days since last activity, default seven, with zero meaning indefinite. Automatic cleanup runs when starting a new external execution. Delete only expired, inactive antz records. Record available timings, tool events, usage and costs without estimating missing metrics. The viewer is read-only. Same-user processes can deliberately read local logs.
* **Config editing.** Default to the nearest configured directory, then Git root, then global scope. Support forced global and local editing, including explicit local creation outside Git. Show both scopes. Add, replace or remove entries by name. Distinguish inherit from explicit native. Detect executables on PATH, query native model catalogs where available, allow manual identifiers and collect effort when supported.
* **Distribution.** Ship the `antz` executable via npm (proposed package `@edezacas/antz`) and `skills/antz/SKILL.md` via the skills installer. Keep ai-factory external to both. Publishing and changing the remote default branch are separate release decisions.

The [research record](research.md) contains the installed versions, reproducible incompatibilities and upstream references.
