import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';

const [command, ...args] = process.argv.slice(2);
const home = homedir();
const mode = readFileSync(join(home, 'mode'), 'utf8');
appendFileSync(join(home, 'calls'), command + '\n');

if (command === 'debug' && args[0] === 'models') {
  console.log(JSON.stringify({ models: [{
    slug: 'fixture-model', visibility: 'list',
    supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }],
  }, {
    slug: 'fixture-no-effort', visibility: 'list', supported_reasoning_levels: [],
  }] }));
} else if (command === 'app-server') {
  const input = createInterface({ input: process.stdin });
  for await (const line of input) {
    const { id, method, params } = JSON.parse(line);
    if (method === 'initialize') {
      console.log(JSON.stringify({ id, result: { platformOs: 'linux', codexHome: home } }));
    }
    if (method === 'config/read') {
      const mcp_servers = mode === 'mcp' ? { writer: { enabled: true } } : {};
      const sandbox_mode = mode.startsWith('workspace') && !args.includes('sandbox_mode="read-only"')
        ? 'workspace-write' : 'read-only';
      const sandbox_workspace_write = mode === 'workspace-extra' ? { writable_roots: ['/extra'] } : null;
      console.log(JSON.stringify({
        id, result: { config: { mcp_servers, plugins: {}, approval_policy: 'never', sandbox_mode, sandbox_workspace_write }, layers: [
          { name: { type: 'user', file: join(home, 'config.toml') }, disabledReason: null },
        ] },
      }));
    }
    if (method === 'thread/read') {
      console.log(JSON.stringify(mode === 'deleted'
        ? { id, error: { code: -32600, message: 'thread not found' } }
        : { id, result: { thread: { id: params.threadId, status: { type: 'notLoaded' } } } }));
    }
    if (method === 'hooks/list') console.log(JSON.stringify({ id, result: { data: [{ hooks: [], errors: [] }] } }));
    if (method === 'configRequirements/read') {
      console.log(JSON.stringify({ id, result: { requirements: null } }));
    }
  }
} else if (command === 'exec') {
  const prompt = readFileSync(0, 'utf8');
  writeFileSync(join(home, 'input.json'), JSON.stringify({ args, prompt, cwd: process.cwd() }));
  if (mode === 'workspace' && (args.includes('workspace-write') || args.includes('sandbox_mode="workspace-write"'))) {
    writeFileSync('change.txt', 'workspace edit');
  }
  console.error('private stderr marker');
  const event = (value) => console.log(JSON.stringify(value));
  const resumed = args.indexOf('resume');
  const sessionId = resumed < 0 ? randomUUID() : args.at(-2);
  event({ type: 'thread.started', thread_id: mode === 'wrong-session' ? randomUUID() : sessionId });
  event({ type: 'turn.started' });
  event({ type: 'item.completed', item: { type: 'agent_message', text: 'private intermediate marker' } });
  if (mode === 'delay') await setTimeout(10_000);
  if (mode === 'hold') {
    for (let i = 0; i < 400 && !existsSync(join(home, 'release')); i++) await setTimeout(25);
  }
  if (mode === 'malformed') console.log('{');
  if (mode === 'interrupt') process.kill(process.pid, 'SIGTERM');
  if (mode === 'error') {
    event({ type: 'turn.failed', error: { message: 'private child diagnostic' } });
    process.exitCode = 1;
  } else {
    if (mode !== 'missing') {
      const text = '  Status: stopped\nSecond line.\n\n';
      event({ type: 'item.completed', item: { type: 'agent_message', text } });
      writeFileSync(args[args.indexOf('--output-last-message') + 1], text);
    }
    event({ type: 'turn.completed', usage: { input_tokens: 10 } });
  }
}
