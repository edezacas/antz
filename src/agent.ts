import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { record } from './config.js';

export function readText(path: string, label: string) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    throw new Error(`Cannot read ${label} at ${path}`);
  }
}

export function readAgent(path: string) {
  const input = readText(path, 'agent definition');
  const definition = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)([\s\S]*)/m.exec(input);
  if (!definition || definition.index !== 0) {
    throw new Error('Expected YAML frontmatter at the start of the agent definition');
  }
  let fields: unknown;
  try {
    fields = parse(definition[1], { maxAliasCount: 0 });
  } catch {
    throw new Error('Invalid YAML in the agent definition');
  }
  if (!record(fields) || typeof fields.name !== 'string' || fields.name.trim() === '') {
    throw new Error('Expected a name in the agent definition');
  }
  return { name: fields.name, fields, body: definition[2] };
}

export function preparePrompt(agent: ReturnType<typeof readAgent>, message: string, project: string) {
  const names = agent.fields.skills === undefined ? [] : agent.fields.skills;
  if (!Array.isArray(names) || names.some((name) => typeof name !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name))) {
    throw new Error('Expected skills to be a list of shared skill directory names');
  }
  const context = ['Agent instructions\n\n' + agent.body];
  const loaded = new Set<string>();
  for (const name of names) {
    const paths = [project, homedir()].map((root) => join(root, '.agents', 'skills', name, 'SKILL.md'));
    let found = false;
    for (const path of paths) {
      let file: string;
      try {
        file = realpathSync(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw new Error(`Cannot resolve skill ${name} at ${path}`);
      }
      found = true;
      if (!loaded.has(file)) {
        const base = dirname(file);
        const document = readText(file, 'skill');
        const body = document.replace(/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '');
        context.push(`Required skill ${name}\nResolve its relative resources from ${JSON.stringify(base)}.\n\n` +
          body.replaceAll('${CLAUDE_SKILL_DIR}', () => base));
        loaded.add(file);
      }
      break;
    }
    if (!found) throw new Error(`Missing required skill ${name}. Looked in ${paths.join(' and ')}`);
  }
  return [...context, 'Task message\n\n' + message].join('\n\n');
}
