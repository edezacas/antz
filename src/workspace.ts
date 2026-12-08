import { spawnSync } from 'node:child_process';
import { closeSync, fchmodSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { setTimeout } from 'node:timers/promises';

function git(cwd: string, ...args: string[]) {
  return spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
}

function pathOutput(output: string) {
  return output.replace(/\r?\n$/, '');
}

export function insideProject(project: string, path: string) {
  const location = relative(project, path);
  return location !== '..' && !location.startsWith('..' + sep) && !isAbsolute(location);
}

export function workspace(cwd: string, localRoot?: string) {
  const root = git(cwd, 'rev-parse', '--show-toplevel');
  if (root.status === 0) {
    const project = pathOutput(root.stdout);
    return { project, runs: join(project, '.antz', 'runs'), gitRoot: project };
  }
  if ((root.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') {
    for (let dir = cwd; ; dir = dirname(dir)) {
      if (lstatSync(join(dir, '.git'), { throwIfNoEntry: false })) {
        throw new Error('Git is required on PATH to protect the worktree run store');
      }
      if (dir === dirname(dir)) break;
    }
  } else if (!/not a git repository|must be run in a work tree/i.test(root.stderr ?? '')) {
    throw new Error('Cannot detect the Git worktree');
  }
  if (localRoot) return { project: localRoot, runs: join(localRoot, '.antz', 'runs') };
  return { project: cwd, runs: join(homedir(), '.local', 'state', 'antz', 'runs') };
}

export function rejectTracked(root: string, path = '.antz') {
  const tracked = git(root, '--literal-pathspecs', 'ls-files', '-z', '--', path);
  if (tracked.status !== 0) throw new Error('Cannot inspect tracked .antz files');
  if (tracked.stdout) throw new Error('Tracked files under .antz/ prevent use of the antz run store');
}

export async function protectGit(root: string, configRoot = root) {
  if (!insideProject(root, configRoot)) throw new Error('Configuration directory is outside this Git worktree');
  const directory = relative(root, join(configRoot, '.antz')).split(sep).join('/');
  if (/[\r\n]/.test(directory)) throw new Error('Git exclusion cannot represent a directory with a line break');
  const rule = '/' + directory.replace(/[\\[*?\]]/g, '\\$&') + '/';
  rejectTracked(root, directory);
  const ignore = () => {
    const check = git(root, 'check-ignore', '--quiet', '--no-index', '--', directory + '/');
    if (check.status !== 0 && check.status !== 1) throw new Error('Cannot verify Git exclusion for .antz/');
    return check.status === 0;
  };
  if (ignore()) return;

  const path = git(root, 'rev-parse', '--path-format=absolute', '--git-path', 'info/exclude');
  if (path.status !== 0) throw new Error('Cannot resolve Git local exclusions');
  const exclude = pathOutput(path.stdout);
  const lock = exclude + '.lock';
  mkdirSync(dirname(exclude), { recursive: true });
  for (let attempt = 0; ; attempt++) {
    let fd: number;
    try {
      fd = openSync(lock, 'wx', 0o644);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || attempt >= 40) throw error;
      await setTimeout(50);
      continue;
    }
    let transferred = false;
    try {
      if (ignore()) return;
      const existingFile = lstatSync(exclude, { throwIfNoEntry: false });
      if (existingFile && !existingFile.isFile()) {
        throw new Error('Git local exclude must be a regular file');
      }
      const existing = existingFile ? readFileSync(exclude, 'utf8') : '';
      if (!existing.split(/\r?\n/).includes(rule)) {
        const separator = !existing || existing.endsWith('\n') ? '' : '\n';
        writeFileSync(fd, existing + separator + rule + '\n');
        if (existingFile) fchmodSync(fd, existingFile.mode & 0o777);
        renameSync(lock, exclude);
        transferred = true;
      }
    } finally {
      closeSync(fd);
      if (!transferred) unlinkSync(lock);
    }
    break;
  }
  if (!ignore()) throw new Error('Git local exclusion for .antz/ is ineffective');
}
