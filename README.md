# antz

A lightweight CLI for delegating tasks across AI coding harnesses and models.

The orchestrator supplies a Markdown agent definition and a message. The planned CLI
resolves the agent's configuration, starts a fresh session in the selected harness,
and returns its final reply. A user can follow the activity from another terminal.
An orchestrator can explicitly resume a session or use its native subagent mechanism
when the agent is configured for native execution.

The CLI and its companion skill are in design on the `next` branch. The original
workflow and installation instructions are available at the annotated `legacy` tag.

The [specification and implementation plan](docs/spec.md) defines the first
read-only Codex iteration and its acceptance tests. The [research notes](docs/research.md)
record the CLI probes and compatibility findings behind it.
