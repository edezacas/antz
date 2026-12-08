# antz

A lightweight CLI for delegating tasks across AI coding harnesses and models.
Use Claude Code to orchestrate and Codex to run selected agents. Agents without
an external route stay in Claude Code when you delegate from there.

## Install

Install from npm with Node.js 22.20 or newer.

```sh
npm install -g @edezacas/antz
antz --version
```

Install the companion skill for Claude Code.

```sh
npx skills add edezacas/antz --skill antz -a claude-code -g
```

## Configure

Sign in to Codex and make sure `codex` and `antz` are on `PATH`. Run `antz config`
from your project. Add an agent using the `name` from its Markdown frontmatter,
then choose Codex and a model. Codex runs are read-only by default. To allow edits,
select `workspace-write` and [authorize it in Codex](https://github.com/edezacas/antz/blob/master/docs/spec.md#codex-workspace-writes).

Use `antz config --global` for personal defaults and `antz config --show` to see
which settings apply in the current project.

If you use ai-factory's implementer or verifier with Codex, install their
required skills in the shared skills directory.

```sh
npx skills add edezacas/ai-factory --skill tdd code-design review-change -a codex -g
```

## Run

Delegate from Claude Code as usual, or pass an agent file and a message directly.

```sh
antz run --agent ./reader.md --prompt "Summarize this repository."
```

Run `antz watch` in another terminal in the same project to follow activity.
The caller receives the final reply as JSON. Use the returned run ID with
`antz resume <run-id> --prompt "Follow-up"` to continue the same session.

Run `antz --help` for the full command list. See the [specification](https://github.com/edezacas/antz/blob/master/docs/spec.md)
and the [release guide](https://github.com/edezacas/antz/blob/master/docs/release.md) for details.
