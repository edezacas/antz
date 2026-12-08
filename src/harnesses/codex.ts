import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { Run } from '../runs.js';
import { codexEfforts, record, type CodexAccess, type CodexRoute } from '../config.js';
import { insideProject } from '../workspace.js';

const policy = [
  '-c', 'approval_policy="never"',
  '-c', 'shell_environment_policy.set.ANTZ_CHILD="1"',
  '--disable', 'multi_agent',
  '--disable', 'multi_agent_v2',
];

export function checkAgentAccess(fields: Record<string, unknown>, access: CodexAccess = 'read-only') {
  for (const key of ['disallowedTools', 'permissionMode', 'mcpServers', 'hooks', 'isolation']) {
    if (fields[key] !== undefined) throw new Error(`Codex cannot enforce agent field ${key}`);
  }
  if (fields.tools === undefined) return;
  const allowed = ['Bash', 'Read', 'Grep', 'Glob'];
  if (access === 'workspace-write') allowed.push('Edit', 'Write');
  const tools = typeof fields.tools === 'string'
    ? fields.tools.split(',').map((tool) => tool.trim()) : fields.tools;
  if (!Array.isArray(tools) || !tools.includes('Bash') ||
      tools.some((tool) => !allowed.includes(tool))) {
    throw new Error(`Codex ${access} runs require tools compatible with that workspace policy`);
  }
}

export function findCodex(): string | undefined {
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    const candidate = resolve(directory, 'codex');
    try {
      const file = statSync(candidate);
      if (file.isFile() && (file.mode & 0o111)) return candidate;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR' && code !== 'EACCES') throw error;
    }
  }
}

export function codexModels(binary: string, cwd: string) {
  const result = spawnSync(binary, ['debug', 'models'], {
    cwd, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.status !== 0 || result.error) return [];
  try {
    const catalog: unknown = JSON.parse(result.stdout);
    if (!record(catalog) || !Array.isArray(catalog.models)) return [];
    return catalog.models.flatMap((model: unknown) => {
      if (!record(model) || typeof model.slug !== 'string' || !model.slug.trim() ||
          (model.visibility !== undefined && model.visibility !== 'list')) return [];
      const efforts = Array.isArray(model.supported_reasoning_levels)
        ? model.supported_reasoning_levels.flatMap((level: unknown) =>
          record(level) && typeof level.effort === 'string' && codexEfforts.includes(level.effort) ? [level.effort] : [])
        : undefined;
      return [{ id: model.slug, efforts }];
    });
  } catch {
    return [];
  }
}

const configured = (value: unknown) =>
  value !== null && value !== undefined &&
  (typeof value !== 'object' || Object.keys(value).length > 0);

function checkSettings(initial: Record<string, unknown>, settings: Record<string, unknown>,
                       managed: Record<string, unknown>, hooks: Record<string, unknown>,
                       project: string, access: CodexAccess) {
  const config = settings.config;
  if (!record(config) || !Array.isArray(settings.layers) || !record(config.mcp_servers) ||
      !record(config.plugins) || typeof initial.codexHome !== 'string' ||
      !isAbsolute(initial.codexHome) || !Array.isArray(hooks.data) ||
      (managed.requirements !== null && !record(managed.requirements))) {
    throw new Error('Codex did not report its effective permissions and configuration');
  }

  for (const [name, server] of Object.entries(config.mcp_servers)) {
    if (!record(server) || server.enabled !== false) {
      throw new Error(`Cannot verify workspace restrictions with Codex MCP server ${name}`);
    }
  }
  for (const [name, plugin] of Object.entries(config.plugins)) {
    if (!record(plugin) || plugin.enabled !== false) {
      throw new Error(`Cannot verify workspace restrictions with Codex plugin ${name}`);
    }
  }
  for (const entry of hooks.data) {
    if (!record(entry) || !Array.isArray(entry.hooks) || !Array.isArray(entry.errors)) {
      throw new Error('Codex did not report its effective hooks');
    }
    if (entry.errors.length || entry.hooks.some((hook) => !record(hook) || hook.enabled !== false)) {
      throw new Error('Cannot verify workspace restrictions with the configured Codex hooks');
    }
  }
  // The requirements RPC does not expose managed exec-policy rules.
  if (managed.requirements !== null) {
    throw new Error('Cannot verify workspace restrictions with managed Codex requirements');
  }
  if (config.default_permissions != null && ![':read-only', ':workspace'].includes(String(config.default_permissions))) {
    throw new Error('Cannot verify Codex workspace restrictions with a custom permission profile');
  }
  for (const key of ['notify', 'orchestrator', 'browser_use', 'computer_use', 'experimental_thread_store_endpoint']) {
    if (configured(config[key])) {
      throw new Error(`Cannot verify workspace restrictions with Codex setting ${key}`);
    }
  }

  const folders = new Set([initial.codexHome]);
  for (const layer of settings.layers) {
    if (!record(layer) || !record(layer.name)) throw new Error('Unexpected Codex configuration layer');
    if (layer.disabledReason != null || layer.name.type === 'sessionFlags') continue;
    if (typeof layer.name.dotCodexFolder === 'string') folders.add(layer.name.dotCodexFolder);
    else if (typeof layer.name.file === 'string') folders.add(dirname(layer.name.file));
    else throw new Error(`Cannot verify command policies for Codex layer ${String(layer.name.type)}`);
  }

  for (const folder of folders) {
    const directory = join(folder, 'rules');
    let files: string[];
    try {
      files = readdirSync(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw new Error(`Cannot inspect Codex command policies in ${directory}`);
    }
    const rule = files.find((file) => file.endsWith('.rules'));
    if (rule) throw new Error(`Cannot verify workspace restrictions with Codex policy ${join(directory, rule)}`);
  }

  for (const location of [initial.codexHome, config.log_dir, config.sqlite_home]) {
    if (typeof location !== 'string') continue;
    if (insideProject(project, resolve(location))) {
      throw new Error('Codex state must be stored outside the workspace');
    }
  }
  if (config.approval_policy !== 'never') {
    throw new Error('Codex did not accept the requested noninteractive policy');
  }
  if (access === 'workspace-write') {
    const nativeWrite = config.default_permissions === ':workspace'
      ? config.sandbox_mode == null || config.sandbox_mode === access
      : config.default_permissions == null && config.sandbox_mode === access;
    if (!nativeWrite) {
      throw new Error('Codex must already authorize workspace-write in its native settings');
    }
    if (record(config.sandbox_workspace_write) && configured(config.sandbox_workspace_write.writable_roots)) {
      throw new Error('Codex workspace-write with additional writable roots cannot be used by antz');
    }
  } else if (config.sandbox_mode !== 'read-only') {
    throw new Error('Codex did not accept the requested read-only sandbox and noninteractive policy');
  }
}

async function preflight(binary: string, cwd: string, project: string, access: CodexAccess,
                         signal: AbortSignal, session?: string) {
  const args = ['app-server', '--stdio', ...policy];
  // Inspect the native mode before supplying any write-capable sandbox flags.
  if (access === 'read-only') args.push('-c', 'sandbox_mode="read-only"');
  const child = spawn(binary, args, {
    cwd, signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const closed = once(child, 'close');
  // A spawn error can arrive while the JSONL reader is still waiting for EOF.
  void closed.catch(() => {});
  child.stdin!.on('error', () => {});
  const send = (method: string, params: object, id?: number) =>
    child.stdin.write(JSON.stringify({ method, params, id }) + '\n');

  const reader = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const results = new Map<number, Record<string, unknown>>();
  const expected = session ? [1, 2, 3, 4, 5] : [1, 2, 3, 4];
  let missingSession = false;
  try {
    send('initialize', { clientInfo: { name: 'antz', version: '0.1.0' } }, 1);
    for await (const line of reader) {
      const response: unknown = JSON.parse(line);
      if (!record(response) || typeof response.id !== 'number' || !expected.includes(response.id)) continue;
      if (!record(response.result)) {
        missingSession = response.id === 5;
        break;
      }
      results.set(response.id, response.result);
      if (response.id === 1) {
        send('initialized', {});
        send('config/read', { cwd, includeLayers: true }, 2);
        send('configRequirements/read', {}, 3);
        send('hooks/list', { cwds: [cwd] }, 4);
        if (session) send('thread/read', { threadId: session }, 5);
      }
      if (expected.every((id) => results.has(id))) break;
    }
    if (results.size !== expected.length && !missingSession) throw new Error();
  } catch {
    throw new Error(signal.aborted ? 'Codex execution interrupted' : 'Could not verify effective Codex configuration');
  } finally {
    child.stdin.end();
    reader.close();
    child.kill();
    await closed.catch(() => {});
  }
  if (session) {
    const thread = results.get(5)?.thread;
    if (missingSession || !record(thread) || thread.id !== session) {
      throw new Error('The original Codex session is unavailable');
    }
    if (!record(thread.status) || !['idle', 'notLoaded'].includes(String(thread.status.type))) {
      throw new Error('The original Codex session is active or its state cannot be verified');
    }
  }
  checkSettings(results.get(1)!, results.get(2)!, results.get(3)!, results.get(4)!, project, access);
}

export async function checkCodexSetup(binary: string, cwd: string, project: string, access: CodexAccess) {
  await preflight(binary, cwd, project, access, AbortSignal.timeout(10_000));
}

export async function runCodex(route: CodexRoute,
                               prompt: string, cwd: string, project: string, run: Run, session?: string) {
  const binary = findCodex();
  if (!binary) throw new Error('Codex executable not found on PATH');
  const cancellation = new AbortController();
  const interrupt = () => cancellation.abort();
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  try {
    await preflight(binary, cwd, project, route.access ?? 'read-only', cancellation.signal, session);
    const dir = mkdtempSync(join(tmpdir(), 'antz-'));
    try {
      return await execute(binary, route, prompt, cwd, dir, cancellation.signal, run, session);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}

async function execute(binary: string, route: CodexRoute,
                       prompt: string, cwd: string, dir: string, signal: AbortSignal, run: Run, session?: string) {
  const finalFile = join(dir, 'final.txt');
  const access = route.access ?? 'read-only';
  const invocation = session ? ['exec', 'resume'] : ['exec', '--sandbox', access];
  const args = [...invocation, ...policy, '-c', `sandbox_mode="${access}"`, '--skip-git-repo-check',
    '--model', route.model, '--json', '--output-last-message', finalFile];
  if (route.effort !== undefined) args.push('-c', `model_reasoning_effort="${route.effort}"`);
  if (session) args.push(session);
  const child = spawn(binary, [...args, '-'], { cwd, signal, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.on('error', () => {});
  let spawnError: NodeJS.ErrnoException | undefined;
  child.on('error', (error) => { spawnError = error; });
  const closed = new Promise<[number | null, NodeJS.Signals | null]>((done) => {
    child.once('close', (code, term) => done([code, term]));
  });
  const stdout = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const stderr = createInterface({ input: child.stderr, crlfDelay: Infinity });
  const forwardStderr = async () => {
    for await (const text of stderr) run.event({ type: 'codex.stderr', text });
  };
  try {
    if (child.pid !== undefined) {
      run.metadata.harnessPid = child.pid;
      run.save();
    }
    const captured = Promise.allSettled([
      parseTurn(stdout, run, session).catch((error: unknown) => {
        child.stdout.resume();
        if (error instanceof SessionMismatch) child.kill();
        throw error;
      }),
      forwardStderr(),
    ]);
    child.stdin.end(prompt, 'utf8');
    const [exit, killed] = await closed;
    const [parsed, stderrResult] = await captured;
    if (parsed.status === 'rejected' && parsed.reason instanceof SessionMismatch) throw parsed.reason;
    if (signal.aborted || killed) throw new Error('Codex execution interrupted');
    if (spawnError) throw new Error(`Could not launch Codex (${spawnError.code ?? 'spawn error'})`);
    if (exit !== 0) throw new Error(`Codex exited with status ${exit}`);
    if (stderrResult.status === 'rejected') throw stderrResult.reason;
    if (parsed.status === 'rejected') throw parsed.reason;
    const result = parsed.value;
    if (!existsSync(finalFile) || readFileSync(finalFile, 'utf8') !== result.response) {
      throw new Error('Codex did not produce a matching final reply');
    }
    return result;
  } finally {
    child.stdin.destroy();
    stdout.close();
    stderr.close();
    child.kill();
    await closed;
  }
}

class SessionMismatch extends Error {}

async function parseTurn(lines: AsyncIterable<string>, run: Run, expected?: string) {
  let sessionId: string | undefined;
  let state: 'initial' | 'started' | 'completed' = 'initial';
  let response: string | undefined;
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      const event: unknown = JSON.parse(line);
      if (!record(event) || typeof event.type !== 'string') throw new Error();
      run.event(event);
      if (event.type === 'thread.started') {
        if (sessionId || state !== 'initial' || typeof event.thread_id !== 'string' || !event.thread_id) throw new Error();
        if (expected && event.thread_id !== expected) {
          throw new SessionMismatch('Codex opened a different session instead of resuming the original');
        }
        sessionId = event.thread_id;
        run.metadata.sessionId = sessionId;
        run.save();
      } else if (event.type === 'turn.started') {
        if (!sessionId || state !== 'initial') throw new Error();
        state = 'started';
      } else if (event.type === 'turn.failed') {
        throw new Error('Codex turn failed');
      } else if (event.type === 'turn.completed') {
        if (state !== 'started') throw new Error();
        state = 'completed';
      } else if (event.type === 'item.completed' && record(event.item) && event.item.type === 'agent_message') {
        if (state !== 'started' || typeof event.item.text !== 'string') throw new Error();
        response = event.item.text;
      }
    }
  } catch (error) {
    if (error instanceof SessionMismatch || (error instanceof Error && error.message === 'Codex turn failed')) throw error;
    throw new Error('Malformed Codex event stream');
  }
  if (!sessionId || state !== 'completed' || !response) throw new Error('Codex did not complete a turn with a final reply');
  return { sessionId, response };
}
