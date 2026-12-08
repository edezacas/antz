import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'antz-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'project');
  const home = join(root, 'home');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  mkdirSync(join(cwd, '.antz'), { recursive: true });
  mkdirSync(join(home, '.config', 'antz'), { recursive: true });
  writeFileSync(join(cwd, 'reader.md'), '---\nname: reader\nskills: [missing]\n---\nRead a file.\n');
  const env = { ...process.env, HOME: home, PATH: bin };
  return {
    cwd, home, bin,
    start(args) {
      const child = spawn(process.execPath, [cli, ...args], { cwd, env });
      t.after(() => child.kill());
      let stdout = '';
      child.stdout.setEncoding('utf8').on('data', (text) => { stdout += text; });
      const done = once(child, 'close');
      return { child, stdout: () => stdout, done };
    },
    config(scope, value) {
      const dir = scope === 'local' ? join(cwd, '.antz') : join(home, '.config', 'antz');
      writeFileSync(join(dir, 'config.json'), JSON.stringify(value));
    },
    configure(input, args = [], directory = cwd) {
      const result = spawnSync(process.execPath, [cli, 'config', ...args], {
        cwd: directory, env, input, encoding: 'utf8', timeout: 5000,
      });
      assert.ifError(result.error);
      return result;
    },
    call(args, directory = cwd, extraEnv = {}) {
      const run = spawnSync(process.execPath, [cli, ...args], {
        cwd: directory, env: { ...env, ...extraEnv },
        encoding: 'utf8', timeout: 5000,
      });
      assert.ifError(run.error);
      assert.equal(run.signal, null);
      assert.equal(run.stderr, '');
      assert.ok(run.stdout, `Missing CLI output (exit ${run.status})`);
      return { status: run.status, body: JSON.parse(run.stdout) };
    },
  };
}

const runArgs = ['run', '--agent', 'reader.md', '--prompt', 'Read'];

test('uses native routing with no Codex and no required skill installed', (t) => {
  const project = fixture(t);
  project.config('global', { agents: { reader: { harness: 'codex', model: 'gpt-6.2-sol' } } });
  project.config('local', { agents: { reader: { harness: 'native' } } });
  assert.deepEqual(project.call(runArgs), { status: 0, body: { status: 'native' } });
});

test('config shows the complete inherited agent entry and the origin of each value', (t) => {
  const project = fixture(t);
  const local = join(project.cwd, '.antz', 'config.json');
  const global = join(project.home, '.config', 'antz', 'config.json');
  project.config('global', {
    retentionDays: 12,
    agents: {
      reader: { harness: 'codex', model: 'global-model', effort: 'high' },
      other: { harness: 'native' },
    },
  });
  project.config('local', {
    retentionDays: 0,
    agents: { reader: { harness: 'codex', model: 'local-model' } },
  });
  const dir = join(project.cwd, 'nested');
  mkdirSync(dir);
  const effective = project.call(['config', '--show'], dir);
  assert.deepEqual(effective, {
    status: 0,
    body: {
      retentionDays: { value: 0, source: local },
      agents: {
        reader: { harness: 'codex', model: 'local-model', source: local },
        other: { harness: 'native', source: global },
      },
    },
  });
  project.config('local', { agents: {} });
  assert.deepEqual(project.call(['config', '--show'], dir).body, {
    retentionDays: { value: 12, source: global },
    agents: {
      reader: { harness: 'codex', model: 'global-model', effort: 'high', source: global },
      other: { harness: 'native', source: global },
    },
  });
});

test('unmapped agents route natively and conflicting prompt options fail', (t) => {
  const project = fixture(t);
  assert.deepEqual(project.call(runArgs), { status: 0, body: { status: 'native' } });
  const result = project.call([...runArgs, '--prompt-file', 'input.txt']);
  assert.equal(result.status, 2);
  assert.equal(result.body.status, 'failed');
  assert.match(result.body.error, /--prompt.*--prompt-file/);
});

function external(t, mode = 'ok') {
  const project = fixture(t);
  const executable = join(project.bin, 'codex');
  const harness = fileURLToPath(new URL('./fixtures/codex.mjs', import.meta.url));
  writeFileSync(executable, `#!/bin/sh\nexec "${process.execPath}" "${harness}" "$@"\n`, { mode: 0o700 });
  writeFileSync(join(project.home, 'mode'), mode);
  writeFileSync(join(project.cwd, 'reader.md'),
    '---\nname: reader\ntools: Read, Bash, Grep, Glob\nskills: [rules, alias, shared]\n---\nRead a file.\n');
  project.config('local', { agents: { reader: { harness: 'codex', model: 'gpt-6.2-sol', effort: 'high' } } });

  const projectSkills = join(project.cwd, '.agents', 'skills');
  const homeSkills = join(project.home, '.agents', 'skills');
  const assets = join(project.cwd, 'skill assets');
  mkdirSync(assets);
  mkdirSync(projectSkills, { recursive: true });
  symlinkSync(assets, join(projectSkills, 'rules'), 'dir');
  symlinkSync(assets, join(projectSkills, 'alias'), 'dir');
  writeFileSync(join(assets, 'SKILL.md'), '---\nname: rules\n---\nUse the [local marker](reference.txt).\n');
  writeFileSync(join(assets, 'reference.txt'), 'local resource');
  for (const [name, content] of [['rules', 'shadowed marker'], ['shared', 'user skill marker']]) {
    const dir = join(homeSkills, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\n---\n${content}\n`);
  }
  return { ...project, assets };
}

test('launches Codex with the selected model, skills and literal message through either prompt option', (t) => {
  const project = external(t);
  const prompt = '  --flags $(literal) \x60quotes\x60 ñ\nSecond line.\n' + 'a'.repeat(140_000);
  writeFileSync(join(project.cwd, 'message.txt'), prompt);
  const first = project.call(['run', '--agent', 'reader.md', '--prompt-file', 'message.txt']);
  assert.equal(first.status, 0);
  assert.deepEqual(first.body, {
    id: first.body.id, status: 'completed', response: '  Status: stopped\nSecond line.\n\n',
  });
  assert.ok(first.body.id);
  const capture = () => JSON.parse(readFileSync(join(project.home, 'input.json'), 'utf8'));
  const input = capture();
  assert.ok(input.prompt.endsWith(prompt));
  assert.equal(input.cwd, project.cwd);
  assert.equal(input.args[input.args.indexOf('--model') + 1], 'gpt-6.2-sol');
  assert.ok(input.args.includes('model_reasoning_effort="high"'));
  assert.ok(input.prompt.includes(project.assets));
  assert.equal(input.prompt.match(/local marker/g).length, 1);
  assert.match(input.prompt, /user skill marker/);
  assert.doesNotMatch(input.prompt, /shadowed marker/);
  const inline = prompt.slice(0, 40);
  const second = project.call(['run', '--agent', 'reader.md', '--prompt', inline]);
  assert.equal(second.status, 0);
  assert.notEqual(first.body.id, second.body.id);
  assert.ok(capture().prompt.endsWith(inline));
});

test('reports the missing skill and both roots before starting Codex', (t) => {
  const project = fixture(t);
  project.config('local', { agents: { reader: { harness: 'codex', model: 'example' } } });
  const result = project.call(runArgs);
  assert.equal(result.status, 2);
  assert.match(result.body.error, /missing/);
  for (const root of [project.cwd, project.home]) {
    assert.ok(result.body.error.includes(join(root, '.agents', 'skills', 'missing', 'SKILL.md')));
  }
});

test('rejects enabled MCP and command policies before starting a turn', (t) => {
  const project = external(t, 'mcp');
  const mcp = project.call(runArgs);
  assert.equal(mcp.status, 1);
  assert.match(mcp.body.error, /MCP.*writer/);
  writeFileSync(join(project.home, 'mode'), 'ok');
  mkdirSync(join(project.home, 'rules'));
  writeFileSync(join(project.home, 'rules', 'default.rules'), 'prefix_rule(pattern=["bash"], decision="allow")\n');
  const policy = project.call(runArgs);
  assert.equal(policy.status, 1);
  assert.match(policy.body.error, /policy.*default\.rules/i);
  assert.doesNotMatch(readFileSync(join(project.home, 'calls'), 'utf8'), /exec/);
});

for (const mode of ['malformed', 'missing', 'interrupt', 'error']) {
  test(`returns a bounded execution failure when Codex is ${mode}`, (t) => {
    const project = external(t, mode);
    const result = project.call(runArgs);
    assert.equal(result.status, 1);
    assert.equal(result.body.status, 'failed');
    assert.ok(result.body.id);
    assert.ok(result.body.error.length < 500);
    assert.doesNotMatch(result.body.error, /private|Status: stopped/);
  });
}

test('rejects agent access declarations outside the read-only Codex subset before spawn', (t) => {
  const project = external(t);
  for (const fields of ['tools: Read, Bash, Edit', 'tools: Read', 'disallowedTools: Bash']) {
    writeFileSync(join(project.cwd, 'reader.md'), `---\nname: reader\n${fields}\n---\nRead a file.\n`);
    const result = project.call(runArgs);
    assert.equal(result.status, 1);
    assert.match(result.body.error, /Codex.*(?:tools|disallowedTools)/);
  }
  assert.throws(() => readFileSync(join(project.home, 'calls')), { code: 'ENOENT' });
});

test('persists run records at the worktree root and excludes them through Git', (t) => {
  const project = external(t);
  const gitBin = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  symlinkSync(gitBin, join(project.bin, 'git'));
  const original = join(project.home, 'source-worktree');
  const git = (cwd, ...args) => execFileSync(gitBin, ['-C', cwd, ...args], { encoding: 'utf8' });
  mkdirSync(original);
  git(original, 'init', '-q');
  git(original, '-c', 'user.email=fixture@example.invalid', '-c', 'user.name=Fixture',
    'commit', '-qm', 'Fixture', '--allow-empty');
  const worktree = join(project.home, 'linked-worktree');
  git(original, 'worktree', 'add', '-qb', 'worker', worktree);
  const sub = join(worktree, 'sub');
  mkdirSync(sub);
  mkdirSync(join(worktree, '.antz'));
  writeFileSync(join(worktree, '.antz', 'config.json'),
    JSON.stringify({ agents: { fixture: { harness: 'codex', model: 'test-model', effort: 'low' } } }));
  writeFileSync(join(sub, 'fixture.md'), '---\nname: fixture\n---\nRead a file.\n');
  const args = ['run', '--agent', 'fixture.md', '--prompt', 'Read'];
  const first = project.call(args, sub);
  assert.equal(first.status, 0, first.body.error);
  const dir = join(worktree, '.antz', 'runs', first.body.id);
  const metadata = JSON.parse(readFileSync(join(dir, 'metadata.json'), 'utf8'));
  assert.equal(metadata.id, first.body.id);
  assert.equal(metadata.cwd, sub);
  assert.equal(metadata.agentPath, join(sub, 'fixture.md'));
  assert.equal(metadata.harness, 'codex');
  assert.equal(metadata.model, 'test-model');
  assert.equal(metadata.effort, 'low');
  assert.equal(metadata.status, 'completed');
  assert.ok(metadata.sessionId);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8')), first.body);
  const events = readFileSync(join(dir, 'events.jsonl'), 'utf8');
  assert.match(events, /private intermediate marker/);
  assert.match(events, /private stderr marker/);
  assert.equal(git(worktree, 'status', '--short', '--untracked-files=all'), '?? sub/fixture.md\n');
  assert.equal(project.call(args, sub).status, 0);
  const exclude = git(worktree, 'rev-parse', '--path-format=absolute', '--git-path', 'info/exclude').trim();
  assert.equal(readFileSync(exclude, 'utf8').match(/^\/\.antz\/$/gm)?.length, 1);
  git(worktree, 'add', '-f', '.antz/config.json');
  const blocked = project.call(args, sub);
  assert.equal(blocked.status, 1);
  assert.match(blocked.body.error, /tracked.*\.antz/i);
  assert.match(git(worktree, 'status', '--short'), /^A  \.antz\/config\.json/m);
});

test('resumes the original Codex session with stored settings and a fresh result', (t) => {
  const project = external(t);
  const original = project.call(runArgs);
  assert.equal(original.status, 0, original.body.error);
  const id = original.body.id;
  const dir = join(project.cwd, '.antz', 'runs', id);
  const metadata = () => JSON.parse(readFileSync(join(dir, 'metadata.json'), 'utf8'));
  const sessionId = metadata().sessionId;
  project.config('local', { agents: { reader: { harness: 'native' } } });
  const sub = join(project.cwd, 'other');
  mkdirSync(sub);
  writeFileSync(join(sub, 'resume.txt'), 'Correction ñ\n');
  const result = project.call(['resume', id, '--prompt-file', 'resume.txt'], sub);
  assert.equal(result.status, 0, result.body.error);
  assert.equal(result.body.id, id);
  assert.equal(metadata().sessionId, sessionId);
  assert.equal(metadata().turn, 2);
  const input = JSON.parse(readFileSync(join(project.home, 'input.json'), 'utf8'));
  assert.ok(input.args.includes('resume'));
  assert.ok(input.args.includes(sessionId));
  assert.equal(input.args[input.args.indexOf('--model') + 1], 'gpt-6.2-sol');
  assert.ok(input.args.includes('model_reasoning_effort="high"'));
  assert.equal(input.cwd, project.cwd);
  assert.equal(input.prompt, 'Correction ñ\n');
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8')), result.body);

  writeFileSync(join(project.home, 'mode'), 'deleted');
  const failed = project.call(['resume', id, '--prompt', 'Read']);
  assert.equal(failed.status, 1);
  assert.match(failed.body.error, /session.*unavailable/i);
  assert.equal(metadata().sessionId, sessionId);
  assert.equal(metadata().status, 'failed');
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8')), failed.body);
  const calls = readFileSync(join(project.home, 'calls'), 'utf8');
  assert.equal(calls.match(/^exec$/gm).length, 2);

  writeFileSync(join(project.home, 'mode'), 'wrong-session');
  const wrong = project.call(['resume', id, '--prompt', 'Read']);
  assert.equal(wrong.status, 1);
  assert.equal(metadata().sessionId, sessionId);
});

async function waitFor(check) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await setTimeout(25);
  }
  assert.fail('Timed out waiting for subprocess activity');
}

function expire(dir) {
  const path = join(dir, 'metadata.json');
  const metadata = JSON.parse(readFileSync(path, 'utf8'));
  const old = new Date(Date.now() - 3 * 86_400_000);
  writeFileSync(path, JSON.stringify({ ...metadata, lastActivityAt: old.toISOString() }));
  utimesSync(join(dir, 'events.jsonl'), old, old);
}

test('watch follows new and existing runs, waits for complete lines and leaves the child running', async (t) => {
  const project = external(t, 'hold');
  const watch = project.start(['watch']);
  await waitFor(() => watch.stdout().includes('Watching'));
  const active = project.start(runArgs);
  const runs = join(project.cwd, '.antz', 'runs');
  await waitFor(() => watch.stdout().includes('private intermediate marker'));
  const [id] = readdirSync(runs);
  assert.match(watch.stdout(), /reader.*codex.*gpt-6\.2-sol/i);
  const target = project.start(['watch', id]);
  await waitFor(() => target.stdout().includes('private intermediate marker'));
  const log = join(runs, id, 'events.jsonl');
  appendFileSync(log, '{"type":"codex.stderr","text":"partial-');
  await setTimeout(300);
  assert.doesNotMatch(target.stdout(), /partial-/);
  appendFileSync(log, 'line"}\n');
  await waitFor(() => target.stdout().includes('partial-line'));
  watch.child.kill('SIGINT');
  await watch.done;
  assert.equal(active.child.exitCode, null);
  writeFileSync(join(project.home, 'release'), '');
  assert.equal((await active.done)[0], 0);
  assert.equal((await target.done)[0], 0);
  assert.match(target.stdout(), /Status: stopped\nSecond line\./);
  assert.match(target.stdout(), /Completed in \d+ ms/);
  assert.doesNotMatch(active.stdout(), /private intermediate marker/);
  const replay = project.start(['watch', id]);
  assert.equal((await replay.done)[0], 0);
  assert.match(replay.stdout(), /Status: stopped\nSecond line\./);
});

test('rejects concurrent resumes and preserves a live run during cleanup', async (t) => {
  const project = external(t);
  const original = project.call(runArgs);
  const id = original.body.id;
  const dir = join(project.cwd, '.antz', 'runs', id);
  const logs = join(dir, 'events.jsonl');
  project.config('local', { retentionDays: 1 });
  writeFileSync(join(project.home, 'mode'), 'hold');
  const resume = ['resume', id, '--prompt', 'Read'];
  const first = project.start(resume);
  await waitFor(() => readFileSync(logs, 'utf8').split('private intermediate marker').length > 2);
  assert.equal(project.call(resume).status, 1);
  expire(dir);
  const cleaned = project.call(['clean']);
  assert.deepEqual(cleaned, { status: 0, body: { removed: 0 } });
  assert.ok(existsSync(dir));
  writeFileSync(join(project.home, 'release'), '');
  assert.equal((await first.done)[0], 0);
});

test('applies local retention, cleans expired runs on launch and preserves unrelated files', (t) => {
  const project = external(t);
  const route = { agents: { reader: { harness: 'codex', model: 'test-model' } } };
  project.config('global', { retentionDays: 1 });
  project.config('local', { ...route, retentionDays: 0 });
  const a = project.call(runArgs);
  const runs = join(project.cwd, '.antz', 'runs');
  const dir = join(runs, a.body.id);
  expire(dir);
  const unrelated = join(runs, 'my-notes.txt');
  writeFileSync(unrelated, 'keep');
  assert.deepEqual(project.call(['clean']), { status: 0, body: { removed: 0 } });
  assert.ok(existsSync(dir));
  project.config('local', route);
  const b = project.call(runArgs);
  assert.equal(b.status, 0);
  assert.ok(!existsSync(dir));
  const later = join(runs, b.body.id);
  expire(later);
  assert.deepEqual(project.call(['clean']), { status: 0, body: { removed: 1 } });
  assert.ok(!existsSync(later));
  assert.equal(readFileSync(unrelated, 'utf8'), 'keep');
});

test('keeps an orphaned run while the harness process remains alive', async (t) => {
  const project = external(t, 'hold');
  const caller = project.start(runArgs);
  const runs = join(project.cwd, '.antz', 'runs');
  let id;
  await waitFor(() => {
    if (!existsSync(runs)) return false;
    [id] = readdirSync(runs);
    const log = id && join(runs, id, 'events.jsonl');
    return log && existsSync(log) && readFileSync(log, 'utf8').includes('private intermediate marker');
  });
  const dir = join(runs, id);
  const metadata = JSON.parse(readFileSync(join(dir, 'metadata.json'), 'utf8'));
  assert.ok(metadata.harnessPid);
  t.after(() => {
    try { process.kill(metadata.harnessPid, 'SIGTERM'); } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  });
  caller.child.kill('SIGKILL');
  assert.equal((await caller.done)[1], 'SIGKILL');
  project.config('local', { retentionDays: 1 });
  expire(dir);
  assert.deepEqual(project.call(['clean']), { status: 0, body: { removed: 0 } });
  assert.equal(project.call(['resume', id, '--prompt', 'Read']).status, 1);
  assert.ok(existsSync(dir));
});

test('scopes executions outside a configured project by original directory', (t) => {
  const project = external(t);
  unlinkSync(join(project.cwd, '.antz', 'config.json'));
  project.config('global', { retentionDays: 1, agents: { reader: { harness: 'codex', model: 'test-model' } } });
  writeFileSync(join(project.cwd, 'reader.md'), '---\nname: reader\n---\nRead a file.\n');
  const elsewhere = join(project.home, 'elsewhere');
  mkdirSync(elsewhere);
  const original = project.call(runArgs);
  assert.equal(original.status, 0, original.body.error);
  const dir = join(project.home, '.local', 'state', 'antz', 'runs', original.body.id);
  expire(dir);
  assert.deepEqual(project.call(['clean'], elsewhere), { status: 0, body: { removed: 0 } });
  assert.equal(project.call(['resume', original.body.id, '--prompt', 'Read'], elsewhere).status, 1);
  assert.deepEqual(project.call(['clean']), { status: 0, body: { removed: 1 } });
});

test('rejects launch and resume inside an external agent even when routing would be native', (t) => {
  const project = fixture(t);
  const marker = { ANTZ_CHILD: '1' };
  const id = '7aa1a59b-f63f-45d7-9be7-437c266c6874';
  for (const args of [runArgs, ['resume', id, '--prompt', 'Read']]) {
    const attempt = project.call(args, project.cwd, marker);
    assert.equal(attempt.status, 1);
    assert.equal(attempt.body.status, 'failed');
    assert.match(attempt.body.error, /external agent.*delegat/i);
  }
  assert.equal(project.call(['config', '--show'], project.cwd, marker).status, 0);
});

test('allows workspace edits only with opt-in in both antz and native Codex', (t) => {
  const project = external(t, 'workspace');
  const route = { harness: 'codex', model: 'gpt-6.2-sol', effort: 'high' };
  const path = join(project.cwd, 'change.txt');
  writeFileSync(join(project.cwd, 'reader.md'),
    '---\nname: reader\ntools: Read, Edit, Write, Bash, Grep, Glob\n---\nEdit a file.\n');
  project.config('local', { agents: { reader: route } });
  assert.equal(project.call(runArgs).status, 1);
  assert.ok(!existsSync(path));

  project.config('local', { agents: { reader: { ...route, access: 'workspace-write' } } });
  writeFileSync(join(project.home, 'mode'), 'ok');
  const denied = project.call(runArgs);
  assert.equal(denied.status, 1);
  assert.match(denied.body.error, /Codex.*workspace-write/);
  assert.ok(!existsSync(path));

  writeFileSync(join(project.home, 'mode'), 'workspace-extra');
  const extra = project.call(runArgs);
  assert.equal(extra.status, 1);
  assert.match(extra.body.error, /additional writable roots/);

  writeFileSync(join(project.home, 'mode'), 'workspace');
  const enabled = project.call(runArgs);
  assert.equal(enabled.status, 0, enabled.body.error);
  assert.equal(readFileSync(path, 'utf8'), 'workspace edit');
  const metadata = JSON.parse(readFileSync(join(project.cwd, '.antz', 'runs', enabled.body.id, 'metadata.json'), 'utf8'));
  assert.equal(metadata.access, 'workspace-write');

  project.config('local', { agents: { reader: { harness: 'native' } } });
  unlinkSync(path);
  const resumed = project.call(['resume', enabled.body.id, '--prompt', 'Edit again']);
  assert.equal(resumed.status, 0, resumed.body.error);
  assert.equal(readFileSync(path, 'utf8'), 'workspace edit');
  writeFileSync(join(project.home, 'mode'), 'ok');
  const disabled = project.call(['resume', enabled.body.id, '--prompt', 'Edit again']);
  assert.equal(disabled.status, 1);
  assert.match(disabled.body.error, /Codex.*workspace-write/);
});

test('rejects unknown access levels and workspaces outside the saved project', (t) => {
  const project = external(t, 'workspace');
  const id = project.call(runArgs).body.id;
  const path = join(project.cwd, '.antz', 'runs', id, 'metadata.json');
  const metadata = JSON.parse(readFileSync(path, 'utf8'));
  writeFileSync(path, JSON.stringify({ ...metadata, cwd: project.home }));
  assert.equal(project.call(['resume', id, '--prompt', 'Read']).status, 1);
  project.config('local', { agents: { reader: { harness: 'codex', model: 'model', access: 'full' } } });
  assert.equal(project.call(runArgs).status, 2);
});

test('reports the installed version and documents the commands without a project', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const version = spawnSync(process.execPath, [cli, '--version'], { encoding: 'utf8' });
  assert.equal(version.status, 0);
  assert.equal(version.stdout.trim(), pkg.version);
  const help = spawnSync(process.execPath, [cli, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /config.*--global.*--local.*--show/);
  assert.match(help.stdout, /resume.*--prompt/);
});

test('config edits global and local routes, distinguishes native from inherit and changes retention', (t) => {
  const project = fixture(t);
  const global = project.configure('1\nreader\n2\ncustom-model\nhigh\n2\n3\n10\n\n', ['--global']);
  assert.equal(global.status, 0, global.stdout + global.stderr);
  assert.match(global.stdout, /Codex.*not found/i);
  const scope = join(project.cwd, 'separate');
  mkdirSync(scope);
  project.config('local', { retentionDays: 2 });
  const local = project.configure('1\nreader\n1\n3\n0\n\n', ['--local'], scope);
  assert.equal(local.status, 0, local.stdout + local.stderr);
  assert.match(local.stdout, /custom-model/);
  const effective = project.call(['config', '--show'], scope).body;
  assert.equal(effective.agents.reader.harness, 'native');
  assert.equal(effective.retentionDays.value, 0);
  const dropped = project.configure('2\nreader\n\n', ['--local'], scope);
  assert.equal(dropped.status, 0, dropped.stdout + dropped.stderr);
  assert.deepEqual(project.call(['config', '--show'], scope).body.agents.reader, {
    harness: 'codex', model: 'custom-model', effort: 'high', access: 'workspace-write',
    source: join(project.home, '.config', 'antz', 'config.json'),
  });
  assert.equal(project.call(['config', '--show']).body.retentionDays.value, 2);
});

test('config uses the native model catalog and reports preflight conflicts without launching a turn', (t) => {
  const project = external(t, 'mcp');
  const result = project.configure('1\nreader\n2\n1\nhigh\n1\n\n');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /fixture-model/);
  assert.match(result.stdout, /MCP.*writer/);
  assert.match(result.stdout, /CODEX_HOME/);
  const saved = project.call(['config', '--show']).body.agents.reader;
  assert.equal(saved.model, 'fixture-model');
  assert.equal(saved.effort, 'high');
  assert.equal(saved.access, 'read-only');
  const updated = project.configure('1\nreader\n2\n2\n2\n\n');
  assert.equal(updated.status, 0, updated.stdout + updated.stderr);
  const noEffort = project.call(['config', '--show']).body.agents.reader;
  assert.equal(noEffort.model, 'fixture-no-effort');
  assert.equal(noEffort.effort, undefined);
  assert.equal(noEffort.access, 'workspace-write');
  assert.doesNotMatch(readFileSync(join(project.home, 'calls'), 'utf8'), /exec/);
});

test('config excludes a nested local config and protects tracked configs', (t) => {
  const project = fixture(t);
  const gitBin = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  symlinkSync(gitBin, join(project.bin, 'git'));
  const git = (...args) => execFileSync(gitBin, ['-C', project.cwd, ...args], { encoding: 'utf8' });
  git('init', '-q');
  const nested = join(project.cwd, 'nested [scope]');
  mkdirSync(join(nested, '.antz'), { recursive: true });
  const path = join(nested, '.antz', 'config.json');
  writeFileSync(path, '{}');
  const result = project.configure('1\nreader\n1\n\n', [], nested);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const configPath = 'nested [scope]/.antz/config.json';
  assert.equal(git('check-ignore', '--', configPath).trim(), configPath);
  git('--literal-pathspecs', 'add', '-f', '--', configPath);
  const denied = project.configure('3\n0\n\n', [], nested);
  assert.equal(denied.status, 2);
  assert.match(denied.stdout, /Tracked files/);
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).retentionDays, undefined);
});
