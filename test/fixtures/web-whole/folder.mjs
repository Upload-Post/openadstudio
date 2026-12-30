// A piece of work done as the agent of somebody does it on their computer (docs/web.md, "The work in a folder"). It knows
// what the tool `work` and the brief say and nothing more: it makes the folder they name, and runs their lines in a terminal
// there, word for word.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';

const running = new Set();
/** Ends what a test that was cut left at work. */
export const endAll = () => Promise.all([...running].map((one) => (one.end('SIGKILL'), one)));

/**
 * A terminal of the computer of somebody whose things are in `home`: `sh(line, folder)` answers `{ text, told, failed }`, what
 * it wrote to be read and what it said meanwhile. What runs there brings nothing from the internet and opens no browser of
 * its own (NODE_TEST_CONTEXT). `env` changes that.
 */
export function terminal({ home, env = {} }) {
  mkdirSync(home, { recursive: true });
  const { PATH, TMPDIR = '/tmp' } = process.env;
  const its = { PATH: `${dirname(process.execPath)}${delimiter}${PATH}`, HOME: home, USERPROFILE: home, TMPDIR, NODE_TEST_CONTEXT: 'child', OPENADSTUDIO_BRAND: 'off', OPENADSTUDIO_CARDS: 'plain', ...env };
  return (line, folder) => {
    // A group of its own, so that what the line starts can be ended with it.
    const child = spawn('sh', ['-c', line], { cwd: folder, env: its, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let [text, told] = ['', ''];
    child.stdout.setEncoding('utf8').on('data', (more) => (text += more));
    child.stderr.setEncoding('utf8').on('data', (more) => (told += more));
    const ended = new Promise((done) => child.once('close', (code) => {
      running.delete(ended);
      done({ text: text.trim(), told: told.trim(), failed: code !== 0 });
    }));
    const end = (signal) => {
      try {
        process.kill(-child.pid, signal);
      } catch {
        // It is over.
      }
    };
    running.add(Object.assign(ended, { end }));
    return ended;
  };
}

/**
 * Does what `said`, the answer of `work`, says to do, in the folder `place` of the computer whose terminal is `sh`. Answers
 * the work, with its folder: `last` is what the last line said, and `root` where what it writes goes. With `most`, it runs
 * that many of the lines and leaves the others.
 */
export async function follow(said, { place, sh, most = Infinity }) {
  const [, run, ticket] = /: run ([\w-]+), ticket ([\w-]+)\. /.exec(said) ?? [];
  const [, name] = /, make the folder (openadstudio-work\/[\w-]+) where you are working/.exec(said) ?? [];
  if (!ticket || !name) throw new Error(`Nothing to follow: ${said}`);
  const folder = join(place, ...name.split('/'));
  mkdirSync(folder, { recursive: true });
  const lines = said.split('\n').filter((line) => /^(?:curl|tar|node) /.test(line));
  const work = { run, ticket, folder, name, lines, sh: (line) => sh(line, folder) };
  for (const line of lines.slice(0, most)) {
    work.last = await work.sh(line);
    if (work.last.failed) break;
  }
  const inside = join(folder, 'workspaces', 'default');
  work.root = existsSync(inside) ? inside : folder;
  return Object.assign(work, {
    /** One of the commands of the program that came in the folder, for what is drawn. */
    node: (words) => work.sh(`node openadstudio.mjs ${words}`),
    brief: () => readFileSync(join(work.root, 'brief.md'), 'utf8'),
    write(path, value) {
      const file = join(work.root, ...path.split('/'));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 2));
    },
    /** Hands over what it made with the very lines of its brief, and answers what they said. `ads`: what it called the ads it found, which go in the place of the two of the brief. */
    async handOver({ ads = [] } = {}) {
      let answers = '';
      for (const line of work.brief().split('\n').map((one) => one.trim()).filter((one) => one.startsWith('curl ') && (ads.length || !one.includes('{one,two}')))) {
        const { text, told } = await work.sh(line.replace('{one,two}', ads.length > 1 ? `{${ads.join(',')}}` : ads[0]));
        answers += `${text}\n${told}`;
      }
      return answers.trim();
    },
  });
}
