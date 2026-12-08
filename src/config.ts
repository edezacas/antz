import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export type CodexAccess = 'read-only' | 'workspace-write';
export type CodexRoute = { harness: 'codex'; model: string; effort?: string; access?: CodexAccess };
export type AgentRoute = { harness: 'native' } | CodexRoute;
export const codexEfforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];

type Settings = { path: string; values: Record<string, unknown> };

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readSettings(path: string): Settings | undefined {
  let source: string;
  try {
    source = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw new Error(`Cannot read config at ${path}`);
  }
  let values: unknown;
  try {
    values = JSON.parse(source);
  } catch {
    throw new Error(`Invalid JSON at ${path}`);
  }
  if (!record(values) || (values.agents !== undefined && !record(values.agents))) {
    throw new Error(`Expected config and agents objects at ${path}`);
  }
  return { path, values };
}

export function localConfigRoot(cwd: string) {
  for (let dir = cwd; ; dir = dirname(dir)) {
    try {
      lstatSync(localConfigPath(dir));
      return dir;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (dir === dirname(dir)) return;
  }
}

export const localConfigPath = (root: string) => join(root, '.antz', 'config.json');
export const globalConfigPath = () => join(homedir(), '.config', 'antz', 'config.json');

export function readConfig(cwd: string) {
  const localRoot = localConfigRoot(cwd);
  const local = localRoot ? readSettings(localConfigPath(localRoot)) : undefined;
  const global = readSettings(globalConfigPath());
  const sources = [local, global].filter((source) => source !== undefined);
  return { sources, localRoot };
}

export function entries(settings: Settings | undefined): Record<string, unknown> {
  return (settings?.values.agents ?? {}) as Record<string, unknown>;
}

export function agentRoute(sources: Settings[], name: string) {
  for (const settings of sources) {
    const agents = entries(settings);
    if (!Object.hasOwn(agents, name)) continue;
    const value = agents[name];
    let route: AgentRoute;
    if (record(value) && value.harness === 'native' &&
        Object.keys(value).length === 1) {
      route = { harness: 'native' };
    } else if (record(value) && value.harness === 'codex' &&
        typeof value.model === 'string' && value.model.trim() &&
        (value.access === undefined || value.access === 'read-only' || value.access === 'workspace-write') &&
        (value.effort === undefined || (typeof value.effort === 'string' &&
          codexEfforts.includes(value.effort)))) {
      route = { harness: 'codex', model: value.model };
      if (value.effort !== undefined) route.effort = value.effort;
      if (value.access !== undefined) route.access = value.access;
    } else {
      throw new Error(`Invalid or unsupported agent configuration for ${name} at ${settings.path}`);
    }
    return { ...route, source: settings.path };
  }
}

export function showConfig(sources: Settings[]) {
  const names = new Set(sources.flatMap((source) => Object.keys(entries(source))));
  const agents = Object.fromEntries([...names].map((name) => [name, agentRoute(sources, name)]));
  return { agents, retentionDays: retention(sources) };
}

export function retention(sources: Settings[]) {
  const match = sources.find((settings) => Object.hasOwn(settings.values, 'retentionDays'));
  const value = match ? match.values.retentionDays : 7;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Expected a non-negative integer retentionDays at ${match?.path}`);
  }
  return { value, source: match?.path ?? 'default' };
}

export function editSettings(path: string, update: (settings: Settings) => Record<string, unknown> | undefined) {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!lstatSync(dir).isDirectory()) throw new Error(`Expected a regular config directory at ${dir}`);
  const lock = path + '.lock';
  const fd = openSync(lock, 'wx', 0o600);
  let published = false;
  try {
    const file = lstatSync(path, { throwIfNoEntry: false });
    if (file && !file.isFile()) throw new Error(`Expected a regular config file at ${path}`);
    const next = update(readSettings(path) ?? { path, values: {} });
    if (!next) return false;
    writeFileSync(fd, JSON.stringify(next, null, 2) + '\n');
    renameSync(lock, path);
    published = true;
    return true;
  } finally {
    closeSync(fd);
    if (!published) unlinkSync(lock);
  }
}
