# antz

A lightweight CLI for delegating tasks across AI coding harnesses and models.

The orchestrator supplies a Markdown agent definition and a message. antz resolves
the route and returns either the external session's final reply or a native route
for the orchestrator to handle.

## Install from a checkout

Use Node.js 22.20 or newer. From the antz checkout, build and install the npm
package. The command should be on PATH in the terminal you use as the orchestrator.

```sh
npm ci
antz_package=$(npm pack --silent) && npm install -g "./$antz_package"
antz --version
```

## Configure a workspace

Put Codex on PATH and sign in with Codex. Run `antz config` from your workspace
and add the names declared in your agents' Markdown files. Choose a harness,
model, effort and access. The editor displays the native catalog when available
and accepts an exact model ID. It checks local Codex permissions before saving
and shows any conditions you need to address before running.

Use `antz config --global` for personal defaults, `antz config --local` for
an explicit project override, and `antz config --show` to see effective values
and their sources. Select native to override an inherited external route.
Remove the local entry to inherit the global route again.

The editor uses `.antz/config.json` or `~/.config/antz/config.json` and
verifies Git's local exclude before saving inside a worktree. If you edit JSON
by hand and your workflow requires a clean tree from the start, add
`/.antz/` to the path returned by `git rev-parse --git-path info/exclude`.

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
`$run_id` is the ID returned by `run`.

```sh
antz run --agent ./reader.md --prompt-file ./task.txt
antz resume "$run_id" --prompt "Check the second fixture."
antz watch
antz watch "$run_id"
antz clean
```

Codex runs default to read-only workspace access. An agent with
`"access": "workspace-write"` also needs native Codex configuration with
`sandbox_mode = "workspace-write"` or the built-in `:workspace` profile.
Resumptions use the stored access and check current native settings. Active
MCP servers, plugins, hooks and command policy files can block a turn when
antz cannot verify its restrictions. The diagnostic identifies the blocking
configuration. If your main Codex home has incompatible settings, you can configure
and sign in to a separate Codex home and start your orchestrator with that
`CODEX_HOME`.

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

Install the skill into the orchestrator that launches and resumes agents. This
command installs it for Claude Code.

```sh
npx skills add edezacas/antz --skill antz -a claude-code -g
```

With the ai-factory plugin, install its required skills in the shared Codex
location if you use its implementer and verifier externally.

```sh
npx skills add edezacas/ai-factory --skill tdd code-design review-change -a codex -g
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
probes and compatibility findings. The [release procedure](docs/release.md)
covers package checks and publication. The annotated `legacy` tag preserves the
original workflow and installation instructions.
