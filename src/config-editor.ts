import { createInterface } from 'node:readline';
import {
  agentRoute, codexEfforts, editSettings, entries, globalConfigPath, localConfigPath,
  localConfigRoot, readSettings, record, retention, type AgentRoute, type CodexRoute,
} from './config.js';
import { checkCodexSetup, codexModels, findCodex } from './harnesses/codex.js';
import { insideProject, protectGit, workspace } from './workspace.js';

type Ask = (prompt: string) => Promise<string | undefined>;

async function choose<T extends string>(ask: Ask, prompt: string, choices: readonly T[], fallback?: T) {
  while (true) {
    const value = await ask(prompt);
    if (value === undefined) return;
    if (value === '' && fallback !== undefined) return fallback;
    const selected = choices.find((choice, index) => choice === value || String(index + 1) === value);
    if (selected !== undefined) return selected;
    console.log(`Choose ${choices.join(', ')}.`);
  }
}

function showEntries(title: string, path: string, settings: ReturnType<typeof readSettings>) {
  console.log(`${title} config at ${path}`);
  const agents = Object.entries(entries(settings)).sort(([first], [second]) => first.localeCompare(second));
  if (!agents.length) console.log('  No agents configured.');
  for (const [name, value] of agents) {
    const fields = record(value) ? [value.harness, value.model, value.effort, value.access] : [];
    console.log(`  ${name}  ${fields.filter((field) => typeof field === 'string').join(' / ') || 'invalid entry'}`);
  }
  if (settings?.values.retentionDays !== undefined) {
    console.log(`  Retention  ${String(settings.values.retentionDays)} days`);
  }
}

async function editRoute(ask: Ask, cwd: string, previous: AgentRoute | undefined) {
  const binary = findCodex();
  if (!binary) console.log('Codex executable not found on PATH. You can still save a route.');
  const current = previous?.harness === 'codex' ? previous : undefined;
  const harness = await choose(ask, `Harness (1 native, 2 codex) [${previous?.harness ?? 'native'}] `,
    ['native', 'codex'], previous?.harness ?? 'native');
  if (harness === undefined) return;
  if (harness === 'native') return { route: { harness } satisfies AgentRoute };

  const catalog = binary ? codexModels(binary, cwd) : [];
  for (const [index, model] of catalog.entries()) console.log(`  ${index + 1}  ${model.id}`);
  if (!catalog.length) console.log('Enter a model ID manually.');
  let model: string | undefined;
  while (!model) {
    const input = await ask(`Model number or ID${current ? ` [${current.model}]` : ''} `);
    if (input === undefined) return;
    model = catalog.find((_, index) => String(index + 1) === input)?.id ??
      (input || current?.model);
  }
  const known = catalog.find((candidate) => candidate.id === model);
  const supported = known?.efforts ?? codexEfforts;
  const previousEffort = current?.model === model ? current?.effort : undefined;
  const effortDefault = previousEffort && supported.includes(previousEffort) ? previousEffort : 'default';
  const effort = supported.length
    ? await choose(ask, `Effort (${supported.join(', ')}, default) [${effortDefault}] `,
      [...supported, 'default'], effortDefault)
    : 'default';
  if (effort === undefined) return;
  const accessDefault = current?.access ?? 'read-only';
  const access = await choose(ask, `Access (1 read-only, 2 workspace-write) [${accessDefault}] `,
    ['read-only', 'workspace-write'], accessDefault);
  if (access === undefined) return;
  const route: CodexRoute = { harness, model, access };
  if (effort !== 'default') route.effort = effort;
  return { route, binary };
}

export async function configure(cwd: string, scope?: '--global' | '--local') {
  const active = localConfigRoot(cwd);
  const current = workspace(cwd, active);
  const forcedLocal = current.gitRoot
    ? active && insideProject(current.gitRoot, active) ? active : current.gitRoot
    : cwd;
  const local = scope === '--local' ? forcedLocal : active ?? current.gitRoot;
  const localPath = local && localConfigPath(local);
  const global = globalConfigPath();
  const path = scope === '--global' || !localPath ? global : localPath;
  const localTarget = local && path === localPath ? local : undefined;
  const input = createInterface({ input: process.stdin, output: process.stdout });
  const reader = input[Symbol.asyncIterator]();
  let closed = false;
  input.once('close', () => { closed = true; });
  const ask: Ask = async (prompt) => {
    if (!closed) {
      input.setPrompt(prompt);
      input.prompt();
    }
    const line = await reader.next();
    return line.done ? undefined : line.value.trim();
  };

  async function save(update: Parameters<typeof editSettings>[1]) {
    if (localTarget) {
      const target = workspace(localTarget);
      if (target.gitRoot) await protectGit(target.gitRoot, localTarget);
    }
    if (editSettings(path, update)) console.log(`Saved ${path}`);
    else console.log('No local override to remove.');
  }

  try {
    console.log(`Editing ${path}`);
    showEntries('Global', global, readSettings(global));
    if (localPath) showEntries('Local', localPath, readSettings(localPath));
    while (true) {
      const globalSettings = readSettings(global);
      const localSettings = localPath ? readSettings(localPath) : undefined;
      const selected = path === global ? globalSettings : localSettings;
      const scopes = [selected, ...(path !== global ? [globalSettings] : [])]
        .filter((settings) => settings !== undefined);
      console.log('1 Add or update an agent\n2 Remove an entry to inherit\n3 Set retention');
      const action = await ask('Choose an action (Enter to finish) ');
      if (!action) return;
      if (action === '3') {
        const currentDays = retention(scopes).value;
        const value = await ask(`Retention days (0 keeps runs indefinitely) [${currentDays}] `);
        if (value === undefined) return;
        const days = value ? Number(value) : currentDays;
        if ((value && !/^\d+$/.test(value)) || !Number.isSafeInteger(days)) {
          console.log('Enter a non-negative integer.');
          continue;
        }
        await save((settings) => ({ ...settings.values, retentionDays: days }));
      } else if (action === '1' || action === '2') {
        const name = await ask('Agent name from its Markdown frontmatter ');
        if (name === undefined) return;
        if (!name) continue;
        if (action === '2') {
          if (!Object.hasOwn(entries(selected), name)) {
            console.log('No entry to remove in this scope.');
            continue;
          }
          await save((settings) => {
            const agents = { ...entries(settings) };
            if (!Object.hasOwn(agents, name)) return;
            delete agents[name];
            return { ...settings.values, agents };
          });
          continue;
        }
        let previous: AgentRoute | undefined;
        try {
          previous = agentRoute(scopes, name);
        } catch {
          console.log('The current entry is invalid. Choose replacement values.');
        }
        const selection = await editRoute(ask, cwd, previous);
        if (!selection) return;
        const { route, binary } = selection;
        if (route.harness === 'codex' && binary) {
          try {
            await checkCodexSetup(binary, cwd, current.project, route.access ?? 'read-only');
            console.log('Codex permission checks passed for this directory.');
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Preflight unavailable';
            console.log(`Codex setup needs attention. ${message.slice(0, 400)}`);
            console.log('To use a separate Codex home, configure and sign in there with Codex, then set CODEX_HOME in your orchestrator environment.');
          }
        }
        await save((settings) => ({
          ...settings.values, agents: { ...entries(settings), [name]: route },
        }));
      } else {
        console.log('Choose 1, 2 or 3.');
      }
    }
  } finally {
    input.close();
  }
}
