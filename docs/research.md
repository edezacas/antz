# Cross-harness delegation research

Design review, 2026-12-08. The annotated `legacy` tag preserves the pi extension, its experiments and the original workflow. The useful precedent is its separation of visible activity from the reply delivered to the caller.

## The caller and its inputs

The reference checkout of ai-factory was at `19d03ff`. Its delegate skill gives an implementer a task file, resumes a failed stage with specific feedback, and runs its own gate and Git scope checks. Review-change gives a verifier the criteria and base. The verifier itself preloads review-change, which tells the reviewer to perform the review when it is already the verifier. These are concrete integration cases. The CLI should know none of their names. A literal report beginning with `Status: stopped` is a successful transport result. The caller decides what to do next. [Reference workflow and agent definitions](https://github.com/edezacas/ai-factory/tree/19d03ff)

* **Agent path.** On Claude Code 2.1.339, `claude plugin list --json` returned an enabled plugin, its version and its installation path. Joining its declared manifest entries to that directory located both installed agent files. This is a path the calling skill can derive for a known, qualified plugin agent. Test that same lookup inside the actual orchestrator session, including competing definitions and session-only plugins. An unqualified name alone does not establish which definition Claude selected. The plugin root variable is substituted inside the owning component's Markdown and is unavailable as a general Bash environment variable. Built-ins and inline agents can lack a Markdown file entirely. When the caller knows the agent name but cannot identify its Markdown file unambiguously, the skill consults `antz config --show` for that name. An explicit native setting or an absent entry selects the orchestrator's native mechanism. An external mapping requires the exact definition path before launch. The same rule covers a missing file and multiple plausible files. Keep agent discovery out of the CLI. [Plugin manifest](https://code.claude.com/docs/en/plugins/manifest-reference) · [Claude subagents](https://code.claude.com/docs/en/sub-agents)
* **Required skill paths.** In two clean temporary projects, `npx skills@1.10.1 add <ai-factory-checkout> --skill tdd -a claude-code -y` wrote only `.claude/skills/tdd`. Selecting `-a codex` wrote `.agents/skills/tdd`. This machine's Claude plugin has all three required skills under its manifest's engineering skill directory and none of them in the global shared skills directory. Agreed for external runs: resolve each required skill from the project’s `.agents/skills/` first, then `~/.agents/skills/`. Users can install the skill there or link an existing copy, including one supplied by a plugin. If a required skill is missing, report its name and the searched paths before launching the harness. [Skills installer](https://github.com/vercel-labs/skills)
* **Context.** Parse YAML frontmatter with one maintained YAML parser, validate consumed fields and keep the Markdown body. Resolve only declared skills for an external launch, follow symlinks, deduplicate canonical skill files in declaration order, and include each body and its actual resource directory. Test a relative asset and script and a denied resource path. Claude substitutions such as `${CLAUDE_SKILL_DIR}` require explicit support where used. Do not execute dynamic shell directives while importing a definition. Classify unsupported required semantics before spawn. Native dispatch lets the orchestrator load its own agent and skills. Contextual skills, project instructions, MCP configuration and authentication belong to the selected harness. An independent session can still read files available to its account. [OpenCode skill lookup](https://opencode.ai/docs/skills/) · [Codex skills](https://developers.openai.com/codex/skills/)

## Harness findings

| Behavior | Codex 0.174.0 | OpenCode 2.4.6 |
| --- | --- | --- |
| Local evidence | Checked exec, exec resume and model discovery. The native catalog returned `gpt-6.2-sol`. | Checked run, models and session export help. The installed Arch binary's catalog included `nan/glm5.3` and `opencode-go/glm-5.3`. |
| Fresh input | `codex exec --json -o <fresh-file> -` accepts multiline stdin. Use an argv array and an explicit working directory. Probe developer instructions without overwriting existing instructions or putting long inputs in argv. | `opencode run --format json` supports a selected agent and file attachments. Probe long input delivery and literal leading slash, at-sign and flag-like messages. A v2 agent's system field replaces the provider base prompt. Test an additive instruction path before introducing a generated native agent. |
| Model settings | `-m` selects the model and the config override for reasoning effort is available. Query `codex debug models` when supported, allow manual entry. | The installed CLI accepts `provider/model#variant`. Query `opencode models` and preserve supported variants. The public npm latest tag for `opencode-ai` returned 1.19.6, a different CLI generation. Target and record the actual binary. |
| Output | Documented JSONL includes thread ID, turn success/failure, item events and token usage. A fresh last-message file supplies an independent final-output channel. Verify trailing newlines against the final event, tool use followed by an answer, and truncated streams. | JSONL is documented. An unavailable provider produced an error event and exit 1. Pin final-text extraction to a completed assistant turn using a real trace containing intermediate text and tools. Inspect the native session record if the stream cannot establish which text is final. |
| Resume | `codex exec resume <uuid> -` supports stdin, model, JSON and final-message output. Verify the returned thread ID and fail if missing or mismatched. | **An unknown ID can start a new session.** In empty temporary state, running with a supplied ID and an unavailable provider returned a provider error, then `session list` showed that very ID. An existence check followed by `run --session` still races deletion. Investigate the existing-session prompt operation, which documents a missing-session error, or ACP session load. Require a deletion test before shipping resume. |
| Permissions and observation | The shell sandbox has a read-only mode. Test the effective policy, including shell commands and MCP writes. Record available tool and usage events. | v2 distinguishes shell, edit, subagent, skill and MCP permissions. The native server owns tool execution. Test rejection of approval requests and cancellation of the remote turn when the CLI client dies. Display tokens and cost only when attributable to this turn. |

The model identifiers above came from catalogs. Account entitlement, inference, final-report fidelity, contextual skill activation, MCP access and successful session recovery still need live turn tests. A user-configured read-only shell does not constrain a separate MCP server. An allowlist including Bash can still permit writes even on the agent's original harness. An explicit workspace read-only requirement needs a verified effective restriction over all enabled write paths. If a target cannot enforce a required restriction, fail before running and identify it. Never add write permission to make a task or test pass. [Codex automation](https://developers.openai.com/codex/noninteractive/) · [Codex configuration](https://developers.openai.com/codex/config-reference/) · [OpenCode CLI](https://opencode.ai/docs/cli/commands/) · [OpenCode agents](https://opencode.ai/docs/agents/) · [OpenCode permissions](https://opencode.ai/docs/permissions/) · [OpenCode session API](https://opencode.ai/docs/build/api/)

## Proposed execution and storage

Start with TypeScript, Node's argument parser, child processes, filesystem and test runner. Suggested files are `src/cli.ts` for commands and JSON output, `src/config.ts` for effective values and paths, `src/agent.ts` for definition and required skills, `src/run.ts` for the process lifecycle, and `src/harnesses/codex.ts` for Codex arguments and events. Add `src/harnesses/opencode.ts` once its contract is demonstrated. Extract storage and watch modules when those operations arrive. Place observable CLI tests in `tests/` and the distributable instructions in `skills/antz/SKILL.md`. A foreground process and a directory per run suffice. Introduce the common adapter contract when the second adapter exposes what actually varies.

* **Config and scope.** Read the nearest ancestor config, then global config. Resolve each named agent as one unit. Track retention's origin separately, defaulting to seven days. Local `native` overrides an external parent, and removing the local entry restores inheritance. For storage, prefer the working Git root even when the effective config comes from above it, then the nearest configured directory outside Git. Otherwise use a per-user state directory such as `~/.local/state/antz/runs`, recording and filtering by original cwd. Keep global config at `~/.config/antz/config.json`. Expose the origins in `config --show` and defer editing UI until the execution contract works.
* **Git.** A scratch linked worktree resolved `git rev-parse --path-format=absolute --git-path info/exclude` to the common Git directory. Adding the anchored workspace-relative directory pattern hid a new config from status. Force-adding it made it appear in `git ls-files` despite the exclusion. Check tracked paths and effective ignore rules before writing, append the required rule at most once, and fail with the path if protection is ineffective. Test nested scope, negated rules and simultaneous first runs. Never untrack the user's files. This also covers the untracked-file check in ai-factory's scope script.
* **Return channel.** Exactly one JSON object on stdout. Proposed exits are 0 for completed or native, 1 for execution failure, 2 for invalid invocation or configuration. Both error classes produce failed JSON for run/resume. Bound and sanitize diagnostic text. Stream both child pipes to private run storage and extract the report without trimming or summarizing. Test a tool result that looks like a final report, zero exit with no reply, long Unicode input, and literal whitespace.
* **Recovery.** Create the run directory exclusively. Persist cwd, definition reference, effective model, effort, harness and native session ID. Append events per turn, atomically replace metadata/result, and ensure a resume cannot reuse the previous turn's result. Lock per run across resume and clean. Record owner identity and last activity, distinguish a dead owner from a live native turn, and never retry automatically. On ambiguous liveness preserve the record and block concurrent work. Clean only owned, validated run directories after expiry, never follow run-directory symlinks. Zero retention disables expiry.
* **Watch and long runs.** Tail append-only events from a second process. Follow existing active runs and new arrivals, preserve partial JSONL lines between reads, and close a single-run watch after its terminal event. Treat tool output as untrusted terminal text. Private logs are visible to same-user processes that deliberately read them. In Claude use the native background Bash task and retrieve its final command output. Exercise background completion, disabled background tasks, cancellation and parent exit. A killed client may leave a native service turn active. [Claude background commands](https://code.claude.com/docs/en/interactive-mode#background-bash-commands)
* **Recursion.** Mark external child execution and have the CLI reject nested dispatch before launching another process. Verify whether the marker reaches tools executed by a shared or private harness server. The child instructions and harness-native child-tool restrictions must also cover native delegation. Exercise review-change's self-review branch. A process marker alone cannot enforce a security boundary.

## Initial validation sequence

The [implementation plan](spec.md) records the current order. The first
complete development cycle now uses Claude Code and Codex.

1. **One real Codex round trip.** Begin with failing CLI tests for native routing and one configured external agent. Use a disposable Git repo, manually written configuration, both prompt forms and an executable fixture. Capture a real Codex turn with a benign tool call, verify a final multiline report byte for byte, preserve stderr isolation and observe the session ID. Compare two fresh sessions with distinct input markers. Include a missing required skill and a denied operation. Keep the wizard and second adapter for later.
2. **Resume, persistence and observation.** Resume the exact ID after changing config. Race two resumes, kill the caller at persistence boundaries, test stale ownership, expiry and watch from a second terminal. Repeat real session recovery and verify a deleted session fails. Test the private run directory against Git status and the unchanged scope checker.
3. **Claude activation before expanding the CLI.** Install a candidate skill in a scratch instance. Run Opus cases with the ordinary plugin enabled: direct delegation, delegation from delegate, resume after a failed gate, explicit review, native-only agent and an unrelated request. Repeat without naming antz. Score tool traces for route **before** dispatch, the final-only response, no duplicate spawn and no nested delegation. Separate missed activation from unresolved file paths. Keep ai-factory unchanged. A description influences model choice and cannot guarantee interception. [ai-factory activation evidence](https://github.com/edezacas/ai-factory/blob/19d03ff/docs/measurements.md)
4. **OpenCode v2.** Exercise the installed GLM provider with tools, intermediate text, literal final output, explicit resume and session deletion. Test permission denial, MCP effects, cancellation and native service ownership. Use controlled child processes and sanitized captured traces in normal CI. Reserve inference for explicit integration runs.
5. **Distribution and acceptance.** Add config editing, retention controls and model selection. Test `npm pack`, install the tarball into a temporary npm prefix, check its bin and file list, and install the skill from the checkout into a fresh client. The public registry returned 404 for `@edezacas/antz` and 200 for unscoped `antz`. No local executable named `antz` was on PATH. Publishing rights and global-bin collisions on another system need a release-time check. The unqualified GitHub skill command targets the remote default branch, currently the legacy workflow. Test the intended release ref before advertising installation. End with a real Opus delegate stage, a GLM implementation, observable activity, a resumed correction, unchanged gate/scope checks and a Codex verification. [npm registry](https://registry.npmjs.org/antz) · [Skills CLI](https://github.com/vercel-labs/skills)

The owner selected read-only workspace access for the first Codex iteration. An enabled MCP tool whose write access prevents that guarantee must cause a pre-launch failure. The [specification and staged acceptance plan](spec.md) incorporates the agreed scope. Session event boundaries, permission enforcement and skill activation still need the listed tests.

## Stage 1 results

Codex 0.174.0 on Linux completed the live checks with `gpt-6.2-sol` and high effort
in a disposable Git repository. The native tool event included the fixture value,
the filesystem's rejected write and the failing write exit code. The fixture
remained unchanged. The decoded report matched Codex's final-message file,
including its Markdown formatting, and the caller streams excluded intermediate
tool output. A second run had a different native session ID and did not know the
first request's marker. A configuration with an enabled MCP server failed before
a turn. Run the same checks with `npm run test:live` and the scratch settings in
the README.

The adapter passes a stricter native sandbox and uses the app server to inspect
effective configuration before launching `codex exec`. It rejects active MCP
servers and plugins because the CLI cannot establish their write capabilities.
It also rejects active hooks, command policy files, managed requirements whose
command rules are not exposed by the RPC, and unsupported permission profiles.
Command prefix grants can otherwise run outside the ordinary sandbox. This
check assumes the Codex configuration stays stable between inspection and launch.
The host's usual Codex profile reports an enabled Postman MCP server. The live
round trip used an authenticated scratch profile, followed by a scratch profile
with an incompatible MCP server. [Codex permission profiles](https://learn.chatgpt.com/docs/permissions) · [Codex exec policy](https://github.com/openai/codex/blob/main/codex-rs/core/src/exec_policy.rs)

## Stage 2 results

The Codex 0.174.0 live test resumed the original session with `gpt-6.2-sol` at
high effort after antz config changed to native. The resumed turn recalled a
marker from the initial prompt. The shell still rejected a write with the
scratch Codex profile's default set to `:workspace`. After the test deleted
its native session, antz failed before launching another turn. The adapter
reads the specific thread before dispatch and rejects any different session ID
reported by exec. A direct `codex exec resume` probe against a missing UUID in
0.174.0 also returned exit 1 and emitted no turn or thread events.
[Codex thread lookup](https://learn.chatgpt.com/docs/app-server#read-a-stored-thread-without-resuming)

Process tests cover linked worktree exclusion, tracked-file refusal, inherited
retention, concurrent resume and cleanup, live log following, and orphaned
harness processes. The store uses a per-run lock and preserves records when it
cannot establish that the launcher and harness are both gone. This includes
cases where the operating system still reports a recycled or unreaped PID.

## Stage 3 results

The skills installer copied the checkout's skill to `.claude/skills/antz/` in a
scratch project. Claude Code 2.1.339 used `claude-opus-5-5` for the activation
trials. The parent prompts omitted the name of the antz skill. Seven cases
passed with a controlled Codex process. Direct launch, launch requested by
another skill, and resume selected antz before dispatch. The built-in Explore
launch consulted effective config and made one native call. An unrelated
arithmetic request used neither antz nor a subagent. The background case let
Claude's Bash task finish and retrieved its final JSON. The installed
`ai-factory:review-change` case resolved the plugin's verifier Markdown and
launched it through antz.

The installed `ai-factory:delegate` case resumed a prepared fixture plan.
Opus loaded antz, resolved the plugin's implementer Markdown and called
`antz run` once. The read-only adapter rejected the implementer's write
tools, Claude received that error, and the fixture stayed intact. The first
trial activated antz and stopped at a denied compound Bash call. The rerun
used individually authorized read commands to reach the dispatch.

In the first trials, Claude loaded the skill but batched the executable with
shell probes. The session's permission policy rejected the combined calls.
The revised skill asks for a standalone antz call, which the allowed command
rule accepted. The initial version therefore had activation evidence and
failed dispatch evidence. The association depends on Claude's skill selection
and tool permissions. [Claude skills](https://code.claude.com/docs/en/skills)
· [Claude background commands](https://code.claude.com/docs/en/interactive-mode#background-bash-commands)

A separate live case ran Opus through antz and Codex 0.174.0 on `gpt-6.2-sol`.
The original report reached Claude. The Codex live tests observed
`ANTZ_CHILD=1` in the shell on launch and resume. CLI process tests confirmed
that marked children cannot launch or resume through antz. Codex also runs
with its native subagent features disabled. The marker guards cooperative
child execution.

Run the cases with `npm run test:claude`. The plugin cases use
`ANTZ_LIVE_CLAUDE_PLUGIN` and the real-Codex variant uses the same
`ANTZ_LIVE_CODEX_BIN` and `ANTZ_LIVE_CODEX_HOME` inputs as the Codex live test.

## Codex workspace writes

The writable route checks both the agent's antz access and the native Codex
sandbox before a model turn. It also checks native access again when resuming.
This keeps read-only runs read-only in a write-capable user profile. The
adapter rejects additional native writable roots and still rejects enabled tools
or policies whose workspace restrictions it cannot inspect. The sandbox
provides workspace-level permissions. The calling workflow's scope checker
enforces the stage's file list. [Codex workspace sandbox](https://learn.chatgpt.com/docs/permissions)

In the live fixture, Claude Code 2.1.339 used Opus 5.5 and the installed
ai-factory 0.13.0 plugin. `delegate` routed the implementer to Codex 0.174.0
with GPT-6.2 Sol and high effort. The trace showed the regression test fail
before the source change and pass afterward. The existing gate and scope
scripts passed, and Claude committed stage `801b894` and stopped at the
checkpoint. After resuming the same Claude conversation, the verifier ran
in a fresh, read-only Codex session and returned `pass`. The branch was clean.

The earlier fixture left whitespace semantics ambiguous and asked the verifier
to infer test ordering from a single commit. The revised fixture defines
`String.prototype.trim` behavior and checks test ordering directly in the
implementer's trace. The final evidence combines the recorded stage and the
review completed from its checkpoint.
