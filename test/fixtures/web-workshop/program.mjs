// The program of a piece of work, made up: what test/workshop.test.mjs has the workshop start in place of worker.mjs, to
// see it wait, stop, grow and die at the word. `node --test` runs every file under test/, this one too: started by nobody,
// it does nothing.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';

if (process.send && process.env.OPENADSTUDIO_HOME) {
  const say = (message) => process.connected && process.send(message);
  const waiting = new Map();
  const answer = (id, text, more = {}) => say({ id, result: { content: [{ type: 'text', text }], ...more }, over: more.over === true });
  let turns = 0;
  const does = {
    where: ({ id }) => answer(id, JSON.stringify({ dir: process.cwd(), pid: process.pid, env: process.env, uid: process.getuid?.(), files: readdirSync(process.cwd()).sort() })),
    write: ({ id, args }) => (writeFileSync(args.path, args.text), answer(id, 'written')),
    // Whatever is there, a file or a folder; or the reason of the system why it is not to be seen.
    read({ id, args }) {
      try {
        answer(id, statSync(args.path).isDirectory() ? readdirSync(args.path).join(' ') : readFileSync(args.path, 'utf8'));
      } catch (error) {
        answer(id, error.code);
      }
    },
    over: ({ id }) => answer(id, 'handed over', { over: true }),
    // Something that takes a turn, for `ms` once it has it; with `till`, until that file is there; with none said, until it is stopped.
    turn({ id, args }) {
      const turn = (turns += 1);
      waiting.set(id, () => (say({ free: turn }), answer(id, 'stopped')));
      waiting.set(`go ${turn}`, () => {
        writeFileSync('went', String(Date.now()));
        const done = () => (say({ free: turn }), answer(id, `done ${args.name ?? ''}`.trim()));
        const look = () => (existsSync(args.till) ? done() : setTimeout(look, 10));
        if (args.till) look();
        else if (args.ms) setTimeout(done, args.ms);
      });
      say({ turn });
    },
    // Goes on by itself until that file is there, with its turn given to the others, as when it reads somebody's site.
    aside({ id, args }) {
      say({ aside: true });
      answer(id, 'goes on');
      const look = () => (existsSync(args.till) ? say({ aside: false }) : setTimeout(look, 10));
      look();
    },
    // Has something of its own running, as ffmpeg is, and says which.
    child({ id }) {
      const child = spawn('sleep', ['300'], { stdio: 'ignore' });
      answer(id, String(child.pid));
    },
    die: () => process.exit(3),
    broken() {
      throw new Error('the words of somebody’s business');
    },
    // It hears nothing any more.
    deaf({ id }) {
      answer(id, 'deaf');
      process.removeAllListeners('message');
      process.on('message', () => {});
    },
  };
  process.on('message', ({ use, stop, go, leave }) => {
    if (leave) process.exit(0);
    if (go) waiting.get(`go ${go}`)?.();
    if (stop) waiting.get(stop)?.();
    if (use) does[use.name](use);
  });
  if (process.env.NODE_TEST_CONTEXT !== 'never starts') say({ ready: true });
}
