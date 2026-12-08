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

```json
{
  "agents": {
    "reader": { "harness": "codex", "model": "gpt-6.2-sol", "effort": "high" }
  }
}
```

Give the agent Markdown file a YAML `name: reader` in its frontmatter. Put its
instructions in the body and list any required skills in `skills`. Run these
commands from the workspace. In the example, `$antz_checkout` is the absolute path
to this repository.

```sh
node "$antz_checkout/dist/cli.js" config --show
node "$antz_checkout/dist/cli.js" run --agent ./reader.md --prompt-file ./task.txt
```

This iteration supports fresh, read-only Codex sessions. Use a Codex configuration
whose permissions antz can verify. Active MCP servers, plugins, hooks and command
policy files can block external runs. The diagnostic identifies the blocking
configuration. Use `npm test` for the process fixtures. The live test accepts an
absolute `ANTZ_LIVE_CODEX_BIN` and an authenticated, disposable
`ANTZ_LIVE_CODEX_HOME` through the environment.

See the [specification and implementation plan](docs/spec.md) for command
contracts and later stages. The [research notes](docs/research.md) record the CLI
probes and compatibility findings. The annotated `legacy` tag preserves the
original workflow and installation instructions.
