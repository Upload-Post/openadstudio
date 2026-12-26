// A stand-in for scripts/voice/ming.py in the tests (test/localvoice.test.mjs): the same commands, JSON in on stdin and JSON lines out, with no
// model. A take is a tone as long as its words would take to say (0.35 s each), its words spread evenly over it in the
// aligner's form; a line with MUMBLE in it comes out a third of a second long, every time. Every call is logged to
// `$OPENADSTUDIO_HOME/voice-calls.jsonl` with whether it ran offline, so a test can tell what was asked. Never used by
// OpenAdStudio itself.

import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const command = process.argv[2];
let raw = '';
for await (const chunk of process.stdin) raw += chunk;
const request = raw.trim() ? JSON.parse(raw) : {};
const say = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
// Something a library would print while it loads: never on stdout in ming.py, here on stdout too, to be ignored.
process.stdout.write('Fetching 12 files: 100%\n');
if (process.env.OPENADSTUDIO_HOME) appendFileSync(join(process.env.OPENADSTUDIO_HOME, 'voice-calls.jsonl'), `${JSON.stringify({ command, offline: process.env.HF_HUB_OFFLINE === '1', request })}\n`);

const hub = () => process.env.HF_HUB_CACHE || join(process.env.HF_HOME || join(homedir(), '.cache', 'huggingface'), 'hub');
const kept = (word) => [...word].filter((char) => /[\p{L}\p{N}']/u.test(char)).join('');

function tone(file, seconds) {
  const made = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=220:sample_rate=44100:duration=${seconds.toFixed(3)}`, '-ac', '1', '-c:a', 'pcm_s16le', file]);
  if (made.status !== 0) throw new Error(String(made.stderr));
}

if (command === 'check') {
  say({ ok: true, mlx_audio: '0.6.10', models: Object.fromEntries((request.models ?? []).map((repo) => [repo, true])) });
} else if (command === 'download') {
  for (const repo of request.models ?? []) {
    say({ downloading: repo });
    const dir = join(hub(), `models--${repo.replace('/', '--')}`);
    mkdirSync(join(dir, 'refs'), { recursive: true });
    writeFileSync(join(dir, 'refs', 'main'), 'abc123');
    mkdirSync(join(dir, 'snapshots', 'abc123'), { recursive: true });
    writeFileSync(join(dir, 'snapshots', 'abc123', 'config.json'), '{}');
    writeFileSync(join(dir, 'snapshots', 'abc123', 'model.safetensors'), 'weights');
    say({ downloaded: repo });
  }
  say({ ok: true });
} else if (command === 'transcribe') {
  say({ ok: true, text: 'This is a sample of the owner talking calmly about their work.', language: ['English'] });
} else if (command === 'say') {
  const items = [];
  for (const item of request.items ?? []) {
    const words = item.text.split(/\s+/).map(kept).filter(Boolean);
    const seconds = /MUMBLE/.test(item.text) ? 0.3 : Math.round((0.35 * words.length + 0.2) * 100) / 100;
    if (seconds < (item.min_seconds ?? 0)) {
      items.push({ ok: false, error: `came out ${seconds} s then ${seconds} s long, for ${item.min_seconds} s at the least` });
      continue;
    }
    tone(item.out, seconds);
    const step = (seconds - 0.2) / words.length;
    items.push({ ok: true, seconds, seed: item.seed, words: words.map((text, index) => ({ text, start: 0.1 + index * step, end: 0.1 + (index + 1) * step - 0.02 })) });
  }
  say({ ok: true, items });
} else {
  say({ ok: false, error: `unknown command ${command}` });
  process.exitCode = 2;
}
