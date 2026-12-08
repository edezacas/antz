---
name: antz
description: You MUST use this before launching or resuming any subagent, including built-in agents and delegations requested by another skill or workflow. Use antz to choose between native delegation and an external coding harness.
---

# Delegate with antz

If `ANTZ_CHILD=1`, do the assigned work yourself and return your report. Skip all delegation tools.

## Start

Use the task's working directory and send only the task message. Run each
`antz` command as its own shell call so the harness can authorize it.
With an exact
Markdown agent path, call `antz run --agent <path> --prompt <text>`. For multiline
or long messages, write the literal text to a temporary file and use
`--prompt-file <path>` in place of `--prompt`.

If the path is unknown, check the exact agent name in `antz config --show`.
An absent entry or `harness: native` means use the native subagent tool.
An external entry requires the exact Markdown file. In Claude Code, project and
personal definitions can be under `.claude/agents/` and `~/.claude/agents/`. For a
known plugin agent, use `claude plugin list --json` for the enabled plugin's
install path and check its manifest and agent frontmatter. If the
definition is still missing or ambiguous, report that you need its exact path.

Read the CLI JSON. For `native`, use the original subagent and task with your
harness's native tool. For `completed`, keep the run ID for follow-ups and use
`response` as the agent's final report. For `failed` or a missing CLI, report the
error. An external failure requires an explicit decision before another launch.

## Resume

For an antz run ID, call `antz resume <run-id> --prompt <text>` or
`antz resume <run-id> --prompt-file <path>`. For a native ID, use the native
resume mechanism.

For a long command, use your harness's background command mechanism when
available. Wait for its completion and read the command's final JSON once.
