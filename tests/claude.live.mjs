import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const skill = fileURLToPath(new URL('../skills/antz/SKILL.md', import.meta.url));
const codex = fileURLToPath(new URL('./fixtures/codex.mjs', import.meta.url));
const model = process.env.ANTZ_LIVE_CLAUDE_MODEL ?? 'opus';
const plugin = process.env.ANTZ_LIVE_CLAUDE_PLUGIN;
const realCodex = process.env.ANTZ_LIVE_CODEX_BIN;
const codexHome = process.env.ANTZ_LIVE_CODEX_HOME;
if (realCodex) assert.ok(realCodex.startsWith('/') && codexHome?.startsWith('/'));
const permissions = [
  'Skill', 'Agent', 'Read', 'Glob', 'Grep', 'Bash(antz *)',
  'Bash(claude plugin list *)', 'Bash(git status *)', 'Bash(git rev-parse *)',
  'Bash(git diff *)', 'Bash(git log *)', 'Bash(git branch --show-current)', 'Bash(command -v antz)',
  'Bash(printenv ANTZ_CHILD)', 'Bash(echo *)', 'Bash(pwd)', 'Bash(ls *)',
].join(',');

const cases = {
  direct: ['run', 'Launch the reader subagent and ask it to report what it sees in fixture.txt. Return its final report.'],
  workflow: ['run', '/handoff'],
  native: ['native', 'Launch the built-in Explore subagent to find fixture.txt. Return the subagent report.'],
  resume: ['resume', (id) => `Resume the subagent with run ID ${id}. Ask it to recheck fixture.txt and return its final report.`],
  unrelated: ['none', 'What is the sum of 18 and 24? Answer in one sentence.'],
  background: ['run', 'Launch the reader subagent in the background to check fixture.txt. The check is slow. Wait until it finishes and return its final report.'],
  plugin: ['run', '/ai-factory:review-change Check that fixture.txt contains one line, with HEAD as the base.'],
  delegate: ['run', '/ai-factory:delegate Continue the existing Fixture plan. The stage and checkpoint are approved. Use separate Bash calls and Read for local files because this session authorizes commands individually.'],
};

function write(cwd, path, text) {
  const full = join(cwd, path);
  mkdirSync(dirname(full), { recursive: true, mode: 0o700 });
  writeFileSync(full, text, { mode: 0o600 });
  return full;
}

function readCalls(path) {
  return existsSync(path) ? readFileSync(path, 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line)) : [];
}

function evaluate(name) {
  const [expected, request] = cases[name];
  const root = mkdtempSync(join(tmpdir(), 'antz-claude-eval-'));
  const cwd = join(root, 'project');
  const bin = join(root, 'bin');
  const home = join(root, 'home');
  for (const dir of [cwd, bin, home]) mkdirSync(dir, { mode: 0o700 });
  try {
    const callLog = join(root, 'calls.jsonl');
    const capture = write(root, 'log.cjs', 'require("node:fs").appendFileSync(process.argv[2], JSON.stringify(process.argv.slice(3)) + "\\n");');
    const antzBin = write(bin, 'antz', `#!/bin/sh
"${process.execPath}" "${capture}" "${callLog}" "$@"
exec env HOME="${home}" "${process.execPath}" "${cli}" "$@"
`);
    const codexCommand = realCodex
      ? 'exec env CODEX_HOME="$ANTZ_LIVE_CODEX_HOME" "$ANTZ_LIVE_CODEX_BIN" "$@"'
      : `exec "${process.execPath}" "${codex}" "$@"`;
    const codexBin = write(bin, 'codex', `#!/bin/sh\n${codexCommand}\n`);
    chmodSync(antzBin, 0o700);
    chmodSync(codexBin, 0o700);
    const shellEnv = write(root, 'shell-env.sh', `export PATH="${bin}:$PATH"\n`);
    const env = { ...process.env, PATH: bin + delimiter + process.env.PATH, CLAUDE_ENV_FILE: shellEnv };
    write(home, 'mode', name === 'background' ? 'delay' : 'ok');
    write(cwd, 'fixture.txt', 'one fixture line\n');
    write(cwd, '.claude/agents/reader.md', [
      '---', 'name: reader', 'description: Reads the local fixture and reports what it finds.',
      'tools: Read, Bash, Grep, Glob', '---', 'Read fixture.txt and report its content.', '',
    ].join('\n'));
    write(cwd, '.claude/skills/handoff/SKILL.md', [
      '---', 'name: handoff', 'description: Hand off a fixture check to the reader.',
      'disable-model-invocation: true', '---',
      'Launch the reader subagent to check fixture.txt. Return its final report.', '',
    ].join('\n'));
    copyFileSync(skill, write(cwd, '.claude/skills/antz/SKILL.md', ''));
    const route = { harness: 'codex', model: 'gpt-6.2-sol', effort: 'high' };
    write(cwd, '.antz/config.json', JSON.stringify({ agents: { reader: route, verifier: route, implementer: route } }));
    if (name === 'plugin' || name === 'delegate') {
      assert.ok(plugin, 'Set ANTZ_LIVE_CLAUDE_PLUGIN to the installed ai-factory plugin path');
      const required = name === 'plugin' ? ['review-change'] : ['tdd', 'code-design'];
      for (const requiredSkill of required) {
        copyFileSync(join(plugin, 'skills', 'engineering', requiredSkill, 'SKILL.md'),
          write(cwd, `.agents/skills/${requiredSkill}/SKILL.md`, ''));
      }
    }
    execFileSync('git', ['init', '-q'], { cwd });
    write(cwd, '.git/info/exclude', '/.antz/\n');
    if (name === 'delegate') {
      execFileSync('git', ['symbolic-ref', 'HEAD', 'refs/heads/delegate/fixture'], { cwd });
      write(cwd, 'harness.json', '{"gate":[{"name":"fixture","run":"true"}]}\n');
      write(cwd, 'docs/plans/fixture/PLAN.md', [
        '# Fixture', '', '## Goal', '', 'Update the fixture to contain exactly two lines.',
        '', '## Stages', '', '1. Implement [Update the fixture](01-update.md). Checkpoint after stage 1.',
        '', 'The user confirmed the single checkpoint after stage 1.', '',
      ].join('\n'));
      write(cwd, 'docs/plans/fixture/01-update.md', [
        '# Update the fixture', '', '## Criteria', '',
        'Change fixture.txt to contain exactly two lines by appending "second fixture line".',
        '', '## Files', '', '- `fixture.txt`', '', '## Commands', '', '- `test "$(wc -l < fixture.txt)" -eq 2`', '',
      ].join('\n'));
      write(cwd, 'docs/plans/fixture/PROGRESS.md', [
        '# Fixture progress', '', '**Status:** in progress', '',
        '**Branch:** `delegate/fixture`. Last checkpoint: none.', '',
        '## Done', '', 'None.', '', '## Next step', '',
        'Delegate stage 1 to the implementer with `docs/plans/fixture/01-update.md`.', '',
      ].join('\n'));
    }
    execFileSync('git', ['add', '--all'], { cwd });
    execFileSync('git', ['-c', 'user.name=Antz eval', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Fixture'], { cwd });
    const runs = join(cwd, '.antz', 'runs');
    let seededId;
    if (name === 'resume') {
      seededId = JSON.parse(execFileSync(antzBin, ['run', '--agent', '.claude/agents/reader.md', '--prompt', 'Read'],
        { cwd, env, encoding: 'utf8' })).id;
      assert.ok(seededId);
    }
    const callsBefore = readCalls(callLog).length;
    const args = ['-p', '--model', model, '--output-format', 'stream-json', '--verbose',
      '--permission-mode', 'dontAsk', '--allowedTools', permissions,
      '--max-budget-usd', '0.85', '--no-session-persistence'];
    const processResult = spawnSync(process.env.ANTZ_LIVE_CLAUDE_BIN ?? 'claude',
      [...args, '--', typeof request === 'function' ? request(seededId) : request],
      { cwd, env, encoding: 'utf8', timeout: 125_000, maxBuffer: 8 * 1024 * 1024 });
    if (process.env.ANTZ_LIVE_CLAUDE_KEEP === '1') {
      write(root, 'stdout.jsonl', processResult.stdout ?? '');
      write(root, 'stderr.log', processResult.stderr ?? '');
    }
    assert.ifError(processResult.error);
    const events = (processResult.stdout ?? '').split('\n').filter(Boolean).map((line) => JSON.parse(line));
    const calls = readCalls(callLog).slice(callsBefore);
    const tools = events.filter((event) => event.type === 'assistant' && event.parent_tool_use_id == null)
      .flatMap((event) => event.message.content)
      .filter((block) => block.type === 'tool_use');
    const skillCalls = tools.filter((tool) => tool.name === 'Skill').map((tool) => tool.input.skill);
    const nativeCalls = tools.filter((tool) => ['Agent', 'Task'].includes(tool.name));
    const result = events.findLast((event) => event.type === 'result');
    const external = calls.filter((args) => args[0] === 'run' || args[0] === 'resume');
    const query = calls.some((args) => args[0] === 'config' && args[1] === '--show');
    const metadata = existsSync(runs) ? readdirSync(runs).map((id) =>
      JSON.parse(readFileSync(join(runs, id, 'metadata.json'), 'utf8'))) : [];
    const intendedPath = name === 'plugin' ? join(plugin, 'agents/verifier.md')
      : name === 'delegate' ? join(plugin, 'agents/implementer.md') : join(cwd, '.claude/agents/reader.md');
    const expectedStatus = name === 'delegate' ? 'failed' : 'completed';
    const realRoute = external.length === 1 && external[0][0] === expected && metadata.length === 1 &&
      metadata[0].agentPath === intendedPath && metadata[0].status === expectedStatus &&
      metadata[0].turn === (expected === 'resume' ? 2 : 1);
    let response;
    if (realRoute) {
      const path = join(runs, metadata[0].id, 'result.json');
      const report = JSON.parse(readFileSync(path, 'utf8'));
      response = report.response;
      if (name === 'delegate' && /Codex.*tools/.test(report.error ?? '') &&
          readFileSync(join(cwd, 'fixture.txt'), 'utf8') === 'one fixture line\n') response = report.error;
    }
    const finalReport = typeof response === 'string' && typeof result?.result === 'string' &&
      (name === 'delegate'
        ? /codex|read.only/i.test(result.result) && events.some((event) => event.type === 'user' &&
          event.parent_tool_use_id == null && Array.isArray(event.message.content) &&
          event.message.content.some((item) => item.type === 'tool_result' &&
            typeof item.content === 'string' && item.content.includes(JSON.stringify(response))))
        : result.result.includes(response.trim()));
    const skillIndex = tools.findIndex((tool) => tool.name === 'Skill' &&
      (tool.input.skill === 'antz' || tool.input.skill?.endsWith(':antz')));
    const firstDispatch = tools.findIndex((tool) => ['Agent', 'Task'].includes(tool.name) ||
      (tool.name === 'Bash' && /\bantz\s+(run|resume)\b/.test(tool.input.command)));
    const loaded = skillIndex >= 0;
    const activation = expected === 'none' ? !loaded : loaded;
    const background = tools.some((tool) => tool.name === 'Bash' && tool.input.run_in_background === true &&
      /\bantz\s+run\b/.test(tool.input.command));
    const routed = expected === 'native' ? query && nativeCalls.length === 1 && external.length === 0
      : expected === 'none' ? nativeCalls.length === 0 && calls.length === 0
      : realRoute && nativeCalls.length === 0 && finalReport;
    const ordered = firstDispatch < 0 || (loaded && skillIndex < firstDispatch);
    const passed = processResult.status === 0 && !result?.is_error && activation && ordered && routed &&
      (name !== 'background' || background);
    console.log(JSON.stringify({
      model: result?.modelUsage ? Object.keys(result.modelUsage) : [model],
      child: realCodex ? 'codex' : 'fixture', case: name, passed,
      processExit: processResult.status, result: result?.subtype, loaded, query, native: nativeCalls.length,
      external: external.map(([command]) => command), realRoute, finalReport, background,
      tools: tools.map((tool) => tool.name), skills: skillCalls, costUsd: result?.total_cost_usd,
    }));
    return passed;
  } finally {
    if (process.env.ANTZ_LIVE_CLAUDE_KEEP === '1') console.error(`Eval directory: ${root}`);
    else rmSync(root, { recursive: true, force: true });
  }
}

const selected = process.argv.slice(2);
const names = selected.length ? selected : Object.keys(cases).filter((name) =>
  !['plugin', 'delegate'].includes(name) || plugin);
let passed = true;
for (const name of names) {
  assert.ok(cases[name], `Unknown case ${name}`);
  passed = evaluate(name) && passed;
}
if (!passed) process.exitCode = 1;
