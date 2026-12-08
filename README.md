# antz

A lightweight CLI for delegating tasks across AI coding harnesses and models.

The orchestrator supplies a Markdown agent definition and a message. antz resolves
the route and returns either the external session's final reply or a native route
for the orchestrator to handle.

## Run from a checkout

Use Node.js 22.20 or newer. Install dependencies and build with `npm ci` and
`npm run build`. Place a configured Codex CLI on PATH for external runs.

Set the route in the project's `.antz/config.json` or in
`~/.config/antz/config.json`. Use a model available to your Codex account.
When the calling workflow checks Git before the first antz run, use global
configuration or exclude the local file first. In a worktree,
`git rev-parse --git-path info/exclude` identifies where to add `/.antz/`.

```json
{
  "agents": {
    "reader": { "harness": "codex", "model": "gpt-6.2-sol", "effort": "high" },
    "writer": { "harness": "codex", "model": "gpt-6.2-sol", "effort": "high", "access": "workspace-write" }
  }
}
```

Give the agent Markdown file a YAML `name: reader` in its frontmatter. Put its
instructions in the body and list any required skills in `skills`. Run these
commands from the workspace. Required skills must be available in the
project's `.agents/skills/` or `~/.agents/skills/`. In the example,
`$antz_checkout` is the absolute path to this repository and `$run_id` is the
ID returned by `run`.

```sh
node "$antz_checkout/dist/cli.js" config --show
node "$antz_checkout/dist/cli.js" run --agent ./reader.md --prompt-file ./task.txt
node "$antz_checkout/dist/cli.js" resume "$run_id" --prompt "Check the second fixture."
node "$antz_checkout/dist/cli.js" watch
node "$antz_checkout/dist/cli.js" watch "$run_id"
node "$antz_checkout/dist/cli.js" clean
```

Codex runs default to read-only workspace access. An agent with
`"access": "workspace-write"` also needs native Codex configuration with
`sandbox_mode = "workspace-write"` or the built-in `:workspace` profile.
Resumptions use the stored access and check current native settings. Active
MCP servers, plugins, hooks and command policy files can block a turn when
antz cannot verify its restrictions. The diagnostic identifies the blocking
configuration.

Run `watch` from a separate terminal in the same project. With a run ID it
replays the recorded activity and follows the current turn to completion.
Without an ID it follows active runs and new turns. Git projects keep logs in
`.antz/runs/` at the worktree root and antz verifies the local Git exclusion.
Outside Git, runs use the configured directory or
`~/.local/state/antz/runs/`, scoped to the launch directory. Processes running
as your account can deliberately read these files.

New external runs and `clean` remove expired inactive records. Set
`retentionDays` in config to change the default of seven days since last
activity. Use zero for indefinite retention.

Use `npm test` for the process fixtures. The live test accepts an
absolute `ANTZ_LIVE_CODEX_BIN` and an authenticated, disposable
`ANTZ_LIVE_CODEX_HOME` through the environment.

## Install the companion skill

Put the built `antz` executable on PATH, then install the skill from the checkout.
Select your orchestrator with the skill installer's agent option. This command
installs it for Claude Code.

```sh
npx skills add "$antz_checkout" --skill antz -a claude-code
```

The skill is discoverable before subagent launch or resume. It routes using the
agent definition and antz configuration. Run the Opus activation cases with
`npm run test:claude`. Set `ANTZ_LIVE_CLAUDE_PLUGIN` to the installed ai-factory
plugin directory to include its workflows.

Run `npm run test:claude -- develop` with that plugin path and the live Codex
environment to test a complete development stage using real Opus and Codex.
Use a disposable Codex profile with native workspace writes enabled for this
test.

See the [specification and implementation plan](docs/spec.md) for command
contracts and later stages. The [research notes](docs/research.md) record the CLI
probes and compatibility findings. The annotated `legacy` tag preserves the
original workflow and installation instructions.
