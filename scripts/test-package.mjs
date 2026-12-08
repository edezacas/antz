import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const npm = process.env.npm_execpath;
assert.ok(npm, 'Run this check via npm run test:package');

const scratch = mkdtempSync(join(tmpdir(), 'antz-package-'));
try {
  function runNpm(args, cwd = process.cwd()) {
    return execFileSync(process.execPath, [npm, ...args], { cwd, encoding: 'utf8' });
  }

  let artifact = process.argv[2] && resolve(process.argv[2]);
  if (!artifact) {
    const [packed] = JSON.parse(runNpm(['pack', '--json', '--pack-destination', scratch]));
    artifact = join(scratch, packed.filename);
  }
  const prefix = join(scratch, 'install');
  const cwd = join(scratch, 'project');
  const home = join(scratch, 'home');
  mkdirSync(cwd);
  mkdirSync(home);
  runNpm(['install', '--global', '--prefix', prefix, '--ignore-scripts', '--no-audit', '--no-fund', artifact], cwd);

  const installed = join(prefix, 'lib', 'node_modules', pkg.name);
  const shipped = readdirSync(installed);
  for (const dir of ['src', 'tests', 'agents', 'skills', 'eval']) assert.ok(!shipped.includes(dir));
  const bin = join(prefix, 'bin', 'antz');
  const env = { ...process.env, HOME: home };
  const antz = (...args) => execFileSync(bin, args, { cwd, env, encoding: 'utf8' });
  assert.equal(antz('--version').trim(), pkg.version);
  assert.match(antz('--help'), /antz config/);

  writeFileSync(join(cwd, 'reader.md'), '---\nname: reader\n---\nRead a file.\n');
  const args = ['run', '--agent', 'reader.md', '--prompt', 'Read'];
  assert.deepEqual(JSON.parse(antz(...args)), { status: 'native' });
  execFileSync(bin, ['config', '--local'], {
    cwd, env, input: '1\nreader\n1\n\n', encoding: 'utf8',
  });
  assert.equal(JSON.parse(antz('config', '--show')).agents.reader.harness, 'native');
  assert.deepEqual(JSON.parse(antz(...args)), { status: 'native' });
  console.log(`Verified ${pkg.name}@${pkg.version} from an installed tarball.`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
