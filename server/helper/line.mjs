import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { shutOff } from './guard.mjs';
import { toolbox } from './index.mjs';
import { throughProxy } from './proxy.mjs';

/**
 * What the program that comes with a piece of work does (cloud/program.mjs): one command, and it ends. An agent runs it in
 * its terminal, reads what it answers and goes on. What each one does is in index.mjs (toolbox), in the folder it is in;
 * which work it is, `work.json` says. How it goes is said apart from the answer, so whoever reads only the answer reads
 * only that.
 */
const COMMANDS = {
  begin: 'begin: brings the files of the work and says where its brief is',
  check: 'check: draws the sketch of every scene and says what is wrong with the plan',
  draft: 'draft [scene…]: makes the free drafts, of all the scenes or of the ones you name',
  upload: 'upload: hands the plan over with its drawings. Then call the tool send of openadstudio-web',
  logo: 'logo <picture>: takes a picture as the logo of the business, for the end of its videos',
  doctor: 'doctor: says what this computer lacks to draw, and how to get it',
};
const HOW = `Say what to do:\n${Object.values(COMMANDS).map((one) => `  node openadstudio.mjs ${one}`).join('\n')}`;

/** What to ask of the toolbox for a command, `[its name, what it takes]`, or a sentence with what is wrong. */
function toolOf([name, ...rest], ticket, cwd) {
  if (!Object.hasOwn(COMMANDS, name ?? '')) return HOW;
  if (name === 'begin') {
    // Which business of this computer to bring, when there are several, and the films that are left behind (bring.mjs).
    const business = rest.filter((one) => !one.startsWith('--')).join(' ');
    return ['begin', { ticket, ...(business ? { business } : {}), ...(rest.includes('--without-films') ? { without_films: true } : {}) }];
  }
  if (name === 'draft') return ['draft', { ticket, ...(rest.length ? { scenes: rest } : {}) }];
  if (name === 'logo') return rest.length ? ['logo', { ticket, path: isAbsolute(rest.join(' ')) ? rest.join(' ') : resolve(cwd, rest.join(' ')) }] : 'Say which picture: node openadstudio.mjs logo <picture>.';
  if (rest.length) return `${name} takes nothing after it.`;
  return [name, name === 'doctor' ? {} : { ticket }];
}

/** What the tools say to do next, as it is done here: `check` and `draft` are commands, and what hands the work over is two things. */
const asCommands = (text) =>
  text
    .replace(/\b(c)all (begin|check|draft)\b/gi, (_, letter, name) => `${letter === 'C' ? 'R' : 'r'}un ${name}`)
    .replace(/\b(c)all send\b/gi, (_, letter) => `${letter === 'C' ? 'R' : 'r'}un upload, and then call send`)
    .replace(/\bcall add_file with it\b/g, 'run logo with its path')
    .replace(/\b(c)all the same tool again\b/gi, (_, letter) => `${letter === 'C' ? 'R' : 'r'}un the same again`);

/** Runs one command of the program that `from`, the address of its file, is of, and answers how it has to end. */
export async function run(args, from, { out = (text) => process.stdout.write(`${text}\n`), told = (text) => process.stderr.write(`${text}\n`), cwd = process.cwd() } = {}) {
  const file = fileURLToPath(from);
  const dir = dirname(file);
  const through = await throughProxy(file, args);
  if (through !== null) return through;
  let work;
  try {
    work = JSON.parse(readFileSync(join(dir, 'work.json'), 'utf8'));
  } catch {
    out(`${existsSync(join(dir, 'work.json')) ? 'work.json cannot be read' : 'There is no work.json here'}, so there is no work to do. Call status of openadstudio-web: it says how to begin.`);
    return 1;
  }
  // ffmpeg reads one as the number of a picture.
  if (dir.includes('%')) {
    out(`Nothing can be drawn in a folder with a % in its path: ${dir}. Move it to another one and run the same again there. Nothing is lost.`);
    return 1;
  }
  const tool = toolOf(args, work.ticket, cwd);
  if (typeof tool === 'string') {
    out(tool);
    return 1;
  }
  process.env.OPENADSTUDIO_URL = work.url;
  shutOff();
  let last = '';
  const box = toolbox({ client: { name: work.agent ?? '' }, dir, told: (text) => text && text !== last && told((last = asCommands(text))) });
  // Somebody who ends it from outside: what was being drawn is let go of, and nothing that was written is lost.
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(name, () => void box.close().finally(() => process.exit(130)));
  const { content, isError } = await box.use(...tool);
  await box.close();
  out(asCommands(content.map((item) => item.text).join('\n')));
  return isError ? 1 : 0;
}
