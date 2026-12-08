#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { preparePrompt, readAgent, readText } from './agent.js';
import { agentRoute, readConfig, showConfig } from './config.js';
import { checkAgentAccess, runCodex } from './harnesses/codex.js';

function output(value: object, exit = 0) {
  process.stdout.write(JSON.stringify(value) + '\n');
  process.exitCode = exit;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'config' && args.length === 1 && args[0] === '--show') {
    output(showConfig(readConfig(process.cwd()).sources));
    return;
  }
  if (command !== 'run') throw new Error('Expected antz run or antz config --show');

  let values;
  try {
    ({ values } = parseArgs({
      args,
      options: { agent: { type: 'string' }, prompt: { type: 'string' }, 'prompt-file': { type: 'string' } },
    }));
  } catch {
    throw new Error('Usage: antz run --agent <path> with either --prompt or --prompt-file');
  }
  if (!values.agent) throw new Error('--agent is required');
  if ((values.prompt === undefined) === (values['prompt-file'] === undefined)) {
    throw new Error('Provide exactly one of --prompt and --prompt-file');
  }
  const agent = readAgent(values.agent);
  const cwd = process.cwd();
  const config = readConfig(cwd);
  const route = agentRoute(config.sources, agent.name);
  const message = values.prompt ?? readText(values['prompt-file']!, 'prompt file');
  if (!route || route.harness === 'native') {
    output({ status: 'native' });
    return;
  }
  let project = config.localRoot ?? cwd;
  try {
    project = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8',
    }).replace(/\r?\n$/, '');
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & { status?: number };
    if (failure.code !== 'ENOENT' && failure.status !== 128) throw new Error('Cannot detect the Git worktree');
  }
  const prompt = preparePrompt(agent, message, project);
  const id = randomUUID();
  try {
    checkAgentAccess(agent.fields);
    const { response } = await runCodex(route, prompt, cwd, project);
    output({ id, status: 'completed', response });
  } catch (error) {
    output({ id, status: 'failed', error: diagnostic(error) }, 1);
  }
}

function diagnostic(error: unknown) {
  const message = error instanceof Error ? error.message : 'Unexpected execution error';
  return message.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 400);
}

try {
  await main();
} catch (error) {
  output({ status: 'failed', error: diagnostic(error) }, 2);
}
