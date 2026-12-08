import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { setTimeout } from 'node:timers/promises';
import { record } from './config.js';
import { listRuns, loadRun, running, type RunMetadata } from './runs.js';

type Cursor = {
  offset: number;
  decoder: StringDecoder;
  pending: string;
};

const safe = (value: string) => value.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');

function status(metadata: RunMetadata) {
  if (metadata.status !== 'running') return metadata.status;
  return running(metadata) ? 'running' : 'interrupted';
}

function description(event: Record<string, unknown>) {
  const { type, item } = event;
  if (type === 'antz.started' || type === 'antz.resumed') {
    return type === 'antz.started' ? 'Started' : 'Resumed';
  }
  if (type === 'antz.result') {
    const elapsed = typeof event.durationMs === 'number' ? ` in ${event.durationMs} ms` : '';
    return event.status === 'completed' ? `Completed${elapsed}\n${event.response}` : `Failed${elapsed}\n${event.error}`;
  }
  if (type === 'codex.stderr') return String(event.text);
  if (type === 'turn.completed' && record(event.usage)) {
    return `Usage ${JSON.stringify({ ...event.usage, cost: event.cost ?? event.usage.cost })}`;
  }
  if (record(item)) {
    if (item.type === 'command_execution') {
      return [
        `$ ${item.command}`,
        item.aggregated_output,
        typeof item.exit_code === 'number' ? `Exit ${item.exit_code}` : undefined,
      ].filter((line) => line !== undefined && line !== '').join('\n');
    }
    if (typeof item.text === 'string') return `${item.type}\n${item.text}`;
    return `${type} ${JSON.stringify(item)}`;
  }
  return String(type) + (type === 'error' || type === 'turn.failed' ? ` ${JSON.stringify(event.error ?? event.message)}` : '');
}

function heading(text: string) {
  return process.stdout.isTTY && process.env.NO_COLOR === undefined
    ? `\x1b[36m${safe(text)}\x1b[0m\n` : safe(text) + '\n';
}

function tail(path: string, cursor: Cursor, metadata: RunMetadata) {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  try {
    const file = fstatSync(fd);
    if (!file.isFile()) throw new Error('Expected a regular antz event log');
    const buffer = Buffer.alloc(64 * 1024);
    while (cursor.offset < file.size) {
      const size = readSync(fd, buffer, 0, Math.min(buffer.length, file.size - cursor.offset), cursor.offset);
      if (size === 0) break;
      cursor.offset += size;
      const complete = (cursor.pending + cursor.decoder.write(buffer.subarray(0, size))).split('\n');
      cursor.pending = complete.pop()!;
      for (const line of complete) {
        let event: unknown;
        try {
          event = JSON.parse(line);
        } catch {
          continue;
        }
        if (!record(event) || typeof event.type !== 'string') continue;
        const timestamp = typeof event.at === 'string' ? event.at + ' ' : '';
        process.stdout.write(safe(`[${timestamp}${metadata.agent} ${metadata.id}] ${description(event)}\n`));
      }
    }
  } finally {
    closeSync(fd);
  }
}

export async function watchRuns(runs: string, project: string, id?: string) {
  const cursors = new Map<string, Cursor>();
  const ignored = new Map<string, number>();
  if (!id) {
    for (const run of listRuns(runs, project)) {
      if (!running(run.metadata)) ignored.set(run.metadata.id, run.metadata.turn);
    }
    process.stdout.write(heading(`Watching ${project}`));
  }
  const cancel = new AbortController();
  const stop = () => cancel.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    do {
      const selected = id ? loadRun(runs, project, id) : undefined;
      if (id && !selected) {
        if (cursors.has(id)) return;
        throw new Error('Run not found in this workspace');
      }

      const records = selected ? [selected] : listRuns(runs, project);
      const present = new Set(records.map((run) => run.metadata.id));
      for (const tracked of cursors.keys()) {
        if (!present.has(tracked)) cursors.delete(tracked);
      }
      for (const run of records) {
        const { metadata } = run;
        if (ignored.get(metadata.id) === metadata.turn) continue;
        let cursor = cursors.get(metadata.id);
        if (!cursor) {
          const label = `${metadata.agent} | ${metadata.harness} | ${metadata.model} | ${status(metadata)} | ${metadata.id}`;
          process.stdout.write(heading(label));
          cursor = { offset: 0, pending: '', decoder: new StringDecoder('utf8') };
          cursors.set(metadata.id, cursor);
        }
        tail(join(run.dir, 'events.jsonl'), cursor, metadata);
        if (!running(metadata)) {
          const latest = loadRun(runs, project, metadata.id)?.metadata;
          if (latest && (latest.turn !== metadata.turn || running(latest))) continue;
          if (latest) tail(join(run.dir, 'events.jsonl'), cursor, latest);
          if (latest?.status === 'running') process.stdout.write(heading(`${metadata.id} | interrupted`));
          if (id) return;
          ignored.set(metadata.id, metadata.turn);
        }
      }
      for (const ignoredId of ignored.keys()) {
        if (!present.has(ignoredId)) ignored.delete(ignoredId);
      }
      await setTimeout(200, undefined, { signal: cancel.signal });
    } while (!cancel.signal.aborted);
  } catch (error) {
    if (!cancel.signal.aborted) throw error;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}
