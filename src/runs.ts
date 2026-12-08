import { randomUUID } from 'node:crypto';
import { closeSync, constants, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readlinkSync, readSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { record, type CodexRoute } from './config.js';
import { insideProject } from './workspace.js';

export type RunResult = { id: string } & (
  { status: 'completed'; response: string } | { status: 'failed'; error: string }
);

export type RunMetadata = CodexRoute & {
  id: string;
  project: string;
  cwd: string;
  agent: string;
  agentPath: string;
  sessionId?: string;
  status: 'running' | RunResult['status'];
  turn: number;
  ownerPid?: number;
  harnessPid?: number;
  createdAt: string;
  turnStartedAt: string;
  lastActivityAt: string;
};

function atomicJSON(path: string, value: object) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(temporary, path);
  } catch (error) {
    unlinkIfPresent(temporary);
    throw error;
  }
}

function append(path: string, text: string) {
  const fd = openSync(path, constants.O_CREAT | constants.O_APPEND | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
  try {
    writeFileSync(fd, text);
  } finally {
    closeSync(fd);
  }
}

function directory(path: string) {
  if (!lstatSync(path).isDirectory()) throw new Error(`Expected a regular directory at ${path}`);
}

export class Run {
  constructor(readonly dir: string, readonly metadata: RunMetadata) {}

  save() {
    this.metadata.lastActivityAt = new Date().toISOString();
    atomicJSON(join(this.dir, 'metadata.json'), this.metadata);
  }

  event(event: object) {
    const line = JSON.stringify({ ...event, at: new Date().toISOString(), turn: this.metadata.turn });
    append(join(this.dir, 'events.jsonl'), line + '\n');
  }

  resume() {
    const path = join(this.dir, 'events.jsonl');
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const length = lstatSync(path).size;
      const byte = Buffer.alloc(1);
      if (length && readSync(fd, byte, 0, 1, length - 1) && byte[0] !== 10) {
        append(path, '\n');
      }
    } finally {
      closeSync(fd);
    }
    this.metadata.turn++;
    this.metadata.status = 'running';
    this.metadata.turnStartedAt = new Date().toISOString();
    this.metadata.ownerPid = process.pid;
    delete this.metadata.harnessPid;
    this.save();
    unlinkIfPresent(join(this.dir, 'result.json'));
    this.event({ type: 'antz.resumed' });
  }

  finish(result: RunResult) {
    atomicJSON(join(this.dir, 'result.json'), result);
    const durationMs = Math.max(0, Date.now() - Date.parse(this.metadata.turnStartedAt));
    this.event({ type: 'antz.result', durationMs, ...result });
    this.metadata.status = result.status;
    delete this.metadata.ownerPid;
    delete this.metadata.harnessPid;
    this.save();
  }
}

export function createRun(runs: string, input: Omit<RunMetadata, 'status' | 'turn' | 'ownerPid' | 'createdAt' | 'turnStartedAt' | 'lastActivityAt'>) {
  mkdirSync(dirname(runs), { recursive: true, mode: 0o700 });
  directory(dirname(runs));
  mkdirSync(runs, { recursive: true, mode: 0o700 });
  directory(runs);
  const dir = join(runs, input.id);
  mkdirSync(dir, { mode: 0o700 });
  const now = new Date().toISOString();
  const run = new Run(dir, {
    ...input, status: 'running', turn: 1, ownerPid: process.pid,
    createdAt: now, turnStartedAt: now, lastActivityAt: now,
  });
  const unlock = lockRun(dir, () => undefined);
  if (!unlock) throw new Error('Cannot claim a new run directory');
  try {
    run.save();
    run.event({ type: 'antz.started' });
    return { run, unlock };
  } catch (error) {
    unlock();
    throw error;
  }
}

export const runId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

function unlinkIfPresent(path: string) {
  try {
    unlinkSync(path);
  } catch (error) {
    if (!missing(error)) throw error;
  }
}

function pid(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2 ** 31 - 1;
}

function alive(value: number | undefined) {
  if (value === undefined) return false;
  try {
    process.kill(value, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

export function running(metadata: RunMetadata) {
  return metadata.status === 'running' && (alive(metadata.ownerPid) || alive(metadata.harnessPid));
}

export function loadRun(runs: string, project: string, id: string) {
  if (!runId.test(id)) return;
  const dir = join(runs, id);
  const path = join(dir, 'metadata.json');
  try {
    directory(dirname(runs));
    directory(runs);
    directory(dir);
    if (!lstatSync(path).isFile()) return;
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!record(value) || value.id !== id || value.project !== project || value.harness !== 'codex' ||
        typeof value.agent !== 'string' || typeof value.agentPath !== 'string' || !isAbsolute(value.agentPath) ||
        typeof value.cwd !== 'string' || !isAbsolute(value.cwd) || !insideProject(project, value.cwd) ||
        typeof value.model !== 'string' ||
        (value.access !== undefined && value.access !== 'read-only' && value.access !== 'workspace-write') ||
        (value.effort !== undefined && (typeof value.effort !== 'string' || !/^[a-z]+$/.test(value.effort))) ||
        (value.sessionId !== undefined && (typeof value.sessionId !== 'string' || !runId.test(value.sessionId))) ||
        (value.ownerPid !== undefined && !pid(value.ownerPid)) ||
        (value.harnessPid !== undefined && !pid(value.harnessPid)) ||
        typeof value.turn !== 'number' || !Number.isSafeInteger(value.turn) || value.turn <= 0 ||
        typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt)) ||
        typeof value.turnStartedAt !== 'string' || !Number.isFinite(Date.parse(value.turnStartedAt)) ||
        typeof value.lastActivityAt !== 'string' || !Number.isFinite(Date.parse(value.lastActivityAt)) ||
        !['running', 'completed', 'failed'].includes(String(value.status))) return;
    return new Run(dir, value as RunMetadata);
  } catch (error) {
    if (missing(error) || error instanceof SyntaxError) return;
    throw error;
  }
}

export function lockRun(dir: string, current: () => Run | undefined) {
  const lock = join(dir, '.lock');
  const owner = `${process.pid}-${randomUUID()}`;
  function claim() {
    try {
      symlinkSync(owner, lock);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST' || missing(error)) return false;
      throw error;
    }
  }
  if (!claim()) {
    let previous: string;
    try {
      previous = readlinkSync(lock);
    } catch (error) {
      if (missing(error) || (error as NodeJS.ErrnoException).code === 'EINVAL') return;
      throw error;
    }
    const match = /^(\d+)-([a-f0-9-]+)$/.exec(previous);
    if (!match || !runId.test(match[2]) || !pid(Number(match[1])) || alive(Number(match[1]))) return;

    // Serialize recovery of this particular dead owner's lock before touching the lock path.
    const recovery = join(dir, `.recover-${previous}`);
    let fd: number;
    try {
      fd = openSync(recovery, 'wx', 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST' || missing(error)) return;
      throw error;
    }
    try {
      const run = current();
      if (!run || running(run.metadata) || readlinkSync(lock) !== previous) return;
      unlinkSync(lock);
      if (!claim()) return;
    } catch (error) {
      if (missing(error)) return;
      throw error;
    } finally {
      closeSync(fd);
      unlinkIfPresent(recovery);
    }
  }
  return () => {
    try {
      if (readlinkSync(lock) === owner) unlinkSync(lock);
    } catch (error) {
      if (!missing(error)) throw error;
    }
  };
}

export function listRuns(runs: string, project: string) {
  try {
    directory(dirname(runs));
    directory(runs);
    return readdirSync(runs, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && runId.test(entry.name))
      .map((entry) => loadRun(runs, project, entry.name))
      .filter((run) => run !== undefined);
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

function expired(run: Run, cutoff: number) {
  try {
    const log = lstatSync(join(run.dir, 'events.jsonl'));
    return log.isFile() && Math.max(log.mtimeMs, Date.parse(run.metadata.lastActivityAt)) < cutoff;
  } catch (error) {
    if (missing(error)) return false;
    throw error;
  }
}

function ownedFiles(run: Run) {
  return readdirSync(run.dir, { withFileTypes: true }).every((entry) => {
    if (entry.name === '.lock') return entry.isSymbolicLink();
    if (!entry.isFile()) return false;
    if (['metadata.json', 'events.jsonl', 'result.json'].includes(entry.name)) return true;
    const match = /^(metadata|result)\.json\.(.+)\.tmp$/.exec(entry.name);
    return match !== null && runId.test(match[2]);
  });
}

export function cleanRuns(runs: string, project: string, days: number) {
  if (days === 0) return 0;
  let removed = 0;
  const cutoff = Date.now() - days * 86_400_000;
  for (const candidate of listRuns(runs, project)) {
    if (running(candidate.metadata) || !expired(candidate, cutoff)) continue;
    const current = () => loadRun(runs, project, candidate.metadata.id);
    const unlock = lockRun(candidate.dir, current);
    if (!unlock) continue;
    try {
      const run = current();
      if (!run || running(run.metadata) || !expired(run, cutoff) || !ownedFiles(run)) continue;
      const removedPath = join(runs, `.clean-${randomUUID()}`);
      renameSync(run.dir, removedPath);
      rmSync(removedPath, { recursive: true, force: true });
      removed++;
    } finally {
      unlock();
    }
  }
  return removed;
}
