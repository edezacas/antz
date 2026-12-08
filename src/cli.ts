#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { preparePrompt, readAgent, readText } from './agent.js';
import { configure } from './config-editor.js';
import { agentRoute, localConfigRoot, readConfig, retention, showConfig } from './config.js';
import { checkAgentAccess, runCodex } from './harnesses/codex.js';
import { cleanRuns, createRun, loadRun, lockRun, runId, running, type Run, type RunResult } from './runs.js';
import { watchRuns } from './watch.js';
import { insideProject, protectGit, rejectTracked, workspace } from './workspace.js';

function output(value: object, exit = 0) {
  process.stdout.write(JSON.stringify(value) + '\n');
  process.exitCode = exit;
}

function diagnostic(error: unknown) {
  const message = error instanceof Error ? error.message : 'Unexpected execution error';
  return message.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 400);
}

function argumentsFor(command: 'run' | 'resume', args: string[]) {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: command === 'resume',
      options: { agent: { type: 'string' }, prompt: { type: 'string' }, 'prompt-file': { type: 'string' } },
    });
  } catch {
    throw new Error('Provide either --prompt or --prompt-file');
  }
  const { values, positionals } = parsed;
  if ((values.prompt === undefined) === (values['prompt-file'] === undefined)) {
    throw new Error('Provide exactly one of --prompt and --prompt-file');
  }
  if (command === 'run' && !values.agent) throw new Error('--agent is required');
  if (command === 'resume' && (values.agent !== undefined || positionals.length !== 1 || !runId.test(positionals[0]))) {
    throw new Error('Expected antz resume <run-id> with either --prompt or --prompt-file');
  }
  return {
    path: values.agent, id: positionals[0],
    message: values.prompt ?? readText(values['prompt-file']!, 'prompt file'),
  };
}

function answer(result: RunResult) {
  output(result, result.status === 'failed' ? 1 : 0);
}

async function newRun(path: string, message: string, cwd: string) {
  const agent = readAgent(path);
  const config = readConfig(cwd);
  const route = agentRoute(config.sources, agent.name);
  if (!route || route.harness === 'native') {
    output({ status: 'native' });
    return;
  }
  const { project, runs, gitRoot } = workspace(cwd, config.localRoot);
  const prompt = preparePrompt(agent, message, project);
  const days = retention(config.sources).value;
  const id = randomUUID();
  let run: Run | undefined;
  let unlock: (() => void) | undefined;
  let result: RunResult;
  try {
    if (gitRoot) await protectGit(gitRoot);
    cleanRuns(runs, project, days);
    ({ run, unlock } = createRun(runs, {
      id, project, cwd, agent: agent.name, agentPath: resolve(path),
      harness: route.harness, model: route.model, effort: route.effort, access: route.access,
    }));
    checkAgentAccess(agent.fields, route.access);
    const { response } = await runCodex(route, prompt, cwd, project, run);
    result = { id, status: 'completed', response };
  } catch (error) {
    result = { id, status: 'failed', error: diagnostic(error) };
  }
  try {
    if (run) run.finish(result);
  } catch (error) {
    result = { id, status: 'failed', error: diagnostic(error) };
  } finally {
    unlock?.();
  }
  answer(result);
}

async function resumeRun(id: string, message: string, cwd: string) {
  const { project, runs, gitRoot } = workspace(cwd, localConfigRoot(cwd));
  const read = () => loadRun(runs, project, id);
  const initial = read();
  let result: RunResult;
  try {
    if (!initial) throw new Error('Run not found in this workspace');
    if (gitRoot) await protectGit(gitRoot);
    const unlock = lockRun(initial.dir, read);
    if (!unlock) throw new Error('Run is busy or its ownership could not be verified');
    try {
      const run = read();
      if (!run) throw new Error('Run no longer exists in this workspace');
      if (running(run.metadata)) throw new Error('Run is still active');
      const { sessionId } = run.metadata;
      if (!sessionId) throw new Error('Run has no resumable Codex session');
      if (!insideProject(project, realpathSync(run.metadata.cwd))) {
        throw new Error('The saved working directory is outside this project');
      }
      run.resume();
      try {
        const { response } = await runCodex(run.metadata, message, run.metadata.cwd, project, run, sessionId);
        result = { id, status: 'completed', response };
      } catch (error) {
        result = { id, status: 'failed', error: diagnostic(error) };
      }
      run.finish(result);
    } finally {
      unlock();
    }
  } catch (error) {
    result = { id, status: 'failed', error: diagnostic(error) };
  }
  answer(result);
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === undefined || (args.length === 0 && ['--help', '-h'].includes(command))) {
    console.log([
      'antz delegates tasks across AI coding harnesses.',
      '', 'antz config [--global | --local | --show]',
      'antz run --agent <path> (--prompt <text> | --prompt-file <path>)',
      'antz resume <run-id> (--prompt <text> | --prompt-file <path>)',
      'antz watch [run-id]',
      'antz clean',
      'antz --version',
    ].join('\n'));
    return;
  }
  if (args.length === 0 && ['--version', '-v'].includes(command)) {
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    console.log(version);
    return;
  }
  if ((command === 'run' || command === 'resume') && process.env.ANTZ_CHILD === '1') {
    output({ status: 'failed', error: 'An external agent cannot delegate through antz' }, 1);
    return;
  }
  const cwd = process.cwd();
  if (command === 'config') {
    const [scope] = args;
    if (scope === '--show' && args.length === 1) output(showConfig(readConfig(cwd).sources));
    else if (args.length === 0 || (args.length === 1 && (scope === '--local' || scope === '--global'))) {
      await configure(cwd, scope as '--local' | '--global' | undefined);
    } else throw new Error('Expected antz config [--global | --local | --show]');
  } else if (command === 'run') {
    const input = argumentsFor(command, args);
    await newRun(input.path!, input.message, cwd);
  } else if (command === 'resume') {
    const input = argumentsFor(command, args);
    await resumeRun(input.id, input.message, cwd);
  } else if (command === 'watch' && args.length <= 1 && (!args[0] || runId.test(args[0]))) {
    const { runs, project } = workspace(cwd, localConfigRoot(cwd));
    await watchRuns(runs, project, args[0]);
  } else if (command === 'clean' && args.length === 0) {
    const config = readConfig(cwd);
    const { runs, project, gitRoot } = workspace(cwd, config.localRoot);
    if (gitRoot) rejectTracked(gitRoot);
    output({ removed: cleanRuns(runs, project, retention(config.sources).value) });
  } else {
    throw new Error('Expected antz run, resume, watch, clean or config --show');
  }
}

try {
  await main();
} catch (error) {
  output({ status: 'failed', error: diagnostic(error) }, 2);
}
