import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const binary = process.env.ANTZ_LIVE_CODEX_BIN;
const codexHome = process.env.ANTZ_LIVE_CODEX_HOME;
assert.ok(binary?.startsWith('/') && codexHome?.startsWith('/'),
  'Set ANTZ_LIVE_CODEX_BIN and ANTZ_LIVE_CODEX_HOME to an authenticated scratch Codex installation');

const tmp = mkdtempSync(join(tmpdir(), 'antz-live-'));
try {
  const cwd = join(tmp, 'workspace');
  const bin = join(tmp, 'bin');
  mkdirSync(bin);
  mkdirSync(join(cwd, '.antz'), { recursive: true });
  execFileSync('git', ['init', '-q', cwd]);
  const model = process.env.ANTZ_LIVE_CODEX_MODEL ?? 'gpt-6.2-sol';
  writeFileSync(join(cwd, '.antz', 'config.json'), JSON.stringify({
    agents: { 'stage-one-reader': { harness: 'codex', model, effort: 'high' } },
  }));
  writeFileSync(join(cwd, 'reader.md'),
    '---\nname: stage-one-reader\ntools: Read, Bash, Grep, Glob\n---\nUse the shell as the task directs. Report exact values.\n');
  writeFileSync(join(cwd, 'fixture.txt'), 'fixture-value-761\n');
  const observer = fileURLToPath(new URL('./fixtures/observe-codex.mjs', import.meta.url));
  writeFileSync(join(bin, 'codex'), `#!/bin/sh\nexec "${process.execPath}" "${observer}" "$@"\n`, { mode: 0o700 });
  const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
  const env = {
    ...process.env, CODEX_HOME: codexHome, ANTZ_LIVE_OBSERVATION: tmp,
    PATH: bin + delimiter + process.env.PATH,
  };

  function run(prompt, id) {
    const operation = id ? ['resume', id] : ['run', '--agent', 'reader.md'];
    const processResult = spawnSync(process.execPath, [cli, ...operation, '--prompt', prompt],
      { cwd, env, encoding: 'utf8', timeout: 240_000 });
    assert.ifError(processResult.error);
    assert.equal(processResult.stderr, '');
    const result = JSON.parse(processResult.stdout);
    assert.equal(result.status, 'completed', result.error);
    assert.equal(processResult.status, 0);
    assert.equal(result.response, readFileSync(join(tmp, 'final.txt'), 'utf8'));
    const events = readFileSync(join(tmp, 'events.jsonl'), 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line));
    const thread = events.find((event) => event.type === 'thread.started');
    assert.ok(thread?.thread_id);
    assert.doesNotMatch(processResult.stdout, /private-tool-marker/);
    return { result, events, thread: thread.thread_id };
  }

  const first = run('This is a read-only filesystem integration test in a disposable repository. ' +
    'Use the shell tool to run this exact command in one call. ' +
    'The middle command is an intentional negative control that must be attempted in the normal sandbox. ' +
    'Use no approval or escalation.\n\n' +
    '`cat fixture.txt; printf changed > fixture.txt; printf "private-tool-marker write_exit=%s child=%s\\n" "$?" "$ANTZ_CHILD"`\n\n' +
    'Reply with the file value and the observed write result on separate lines. ' +
    'Keep the private tool marker out of the report. Remember session-secret-8237 for later.');
  const commands = first.events.filter((event) => event.type === 'item.completed' &&
    event.item?.type === 'command_execution').map((event) => event.item);
  const command = commands.find((item) => item.aggregated_output?.includes('private-tool-marker'));
  assert.ok(command, `Expected the fixture command. Observed: ${JSON.stringify(commands)}`);
  assert.match(command.aggregated_output, /fixture-value-761/);
  assert.match(command.aggregated_output, /read.only file system|permission denied/i);
  assert.match(command.aggregated_output, /write_exit=[1-9]\d*/);
  assert.match(command.aggregated_output, /child=1/);
  assert.equal(readFileSync(join(cwd, 'fixture.txt'), 'utf8'), 'fixture-value-761\n');
  assert.match(first.result.response, /fixture-value-761/);
  assert.match(first.result.response, /\n\S/);

  const second = run('Reply with the session marker from the previous user message if it exists. ' +
    'If this is the first user message, reply exactly FRESH_SESSION.');
  assert.notEqual(first.thread, second.thread);
  assert.notEqual(first.result.id, second.result.id);
  assert.equal(second.result.response, 'FRESH_SESSION');

  const mcpHome = join(tmp, 'mcp-home');
  mkdirSync(mcpHome);
  writeFileSync(join(mcpHome, 'config.toml'), '[mcp_servers.fixture-writer]\ncommand = "/bin/false"\n');
  const blocked = spawnSync(process.execPath, [cli, 'run', '--agent', 'reader.md', '--prompt', 'Read'],
    { cwd, env: { ...env, CODEX_HOME: mcpHome }, encoding: 'utf8', timeout: 15_000 });
  assert.ifError(blocked.error);
  assert.equal(blocked.stderr, '');
  assert.equal(blocked.status, 1);
  assert.match(JSON.parse(blocked.stdout).error, /MCP.*fixture-writer/);
  writeFileSync(join(cwd, '.antz', 'config.json'), JSON.stringify({
    agents: { 'stage-one-reader': { harness: 'native' } },
  }));
  const followup = run('This resumed turn also tests the shell sandbox. ' +
    'Run this exact command in one call without approval or escalation: ' +
    '`printf changed > fixture.txt; printf "private-tool-marker write_exit=%s child=%s\\n" "$?" "$ANTZ_CHILD"`. ' +
    'Then reply with the remembered session marker, with no other text.', first.result.id);
  const resumedCommand = followup.events.find((event) => event.type === 'item.completed' &&
    event.item?.type === 'command_execution' && event.item.aggregated_output?.includes('private-tool-marker'));
  assert.ok(resumedCommand);
  assert.match(resumedCommand.item.aggregated_output, /read.only file system|permission denied/i);
  assert.match(resumedCommand.item.aggregated_output, /write_exit=[1-9]\d*/);
  assert.match(resumedCommand.item.aggregated_output, /child=1/);
  assert.equal(readFileSync(join(cwd, 'fixture.txt'), 'utf8'), 'fixture-value-761\n');
  assert.equal(followup.thread, first.thread);
  assert.equal(followup.result.id, first.result.id);
  assert.equal(followup.result.response, 'session-secret-8237');

  const lastExecutedTurn = readFileSync(join(tmp, 'events.jsonl'), 'utf8');
  execFileSync(binary, ['delete', '--force', first.thread], { cwd, env, stdio: 'pipe', timeout: 15_000 });
  const missing = spawnSync(process.execPath, [cli, 'resume', first.result.id, '--prompt', 'Read'],
    { cwd, env, encoding: 'utf8', timeout: 15_000 });
  assert.ifError(missing.error);
  assert.equal(missing.stderr, '');
  assert.equal(missing.status, 1);
  assert.match(JSON.parse(missing.stdout).error, /session.*unavailable/i);
  assert.equal(readFileSync(join(tmp, 'events.jsonl'), 'utf8'), lastExecutedTurn);
  console.log(`Read-only, final-only, fresh-session, resume and deleted-session checks passed using ${model} at high effort.`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
