import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, openSync, writeSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const binary = process.env.ANTZ_LIVE_CODEX_BIN;
const scratch = process.env.ANTZ_LIVE_OBSERVATION;
const child = spawn(binary, args, { stdio: ['inherit', 'pipe', 'inherit'] });
const isTurn = args[0] === 'exec';
const fd = isTurn ? openSync(join(scratch, 'events.jsonl'), 'w', 0o600) : undefined;
child.stdout.on('data', (chunk) => {
  if (fd !== undefined) writeSync(fd, chunk);
});
child.stdout.pipe(process.stdout, { end: false });
const [code] = await once(child, 'close');
if (isTurn && code === 0) {
  copyFileSync(args[args.indexOf('--output-last-message') + 1], join(scratch, 'final.txt'));
}
process.exitCode = code ?? 1;
