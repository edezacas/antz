import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  return {
    cwd, home, bin,
    config(scope, value) {
      const dir = scope === 'local' ? join(cwd, '.antz') : join(home, '.config', 'antz');
      writeFileSync(join(dir, 'config.json'), JSON.stringify(value));
    },
    call(args, directory = cwd) {
      const run = spawnSync(process.execPath, [cli, ...args], {
        cwd: directory, env: { ...process.env, HOME: home, PATH: bin },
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
