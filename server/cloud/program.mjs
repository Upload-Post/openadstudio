// The one program of ours that a piece of work may need on somebody's computer: the one that draws the sketch a scene is
// filmed over, because the camera model copies that drawing to the letter (docs/web.md, "The work in a folder"). It comes in
// the folder with the work, as the plain files of this very copy, read each time: there is nothing to install and nothing to
// bring up to date.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

import { ROOT } from '../config.mjs';

/** What starts by itself: the commands, and the threads that draw (shoot.mjs). */
const STARTS = ['server/helper/line.mjs', 'server/sketch-worker.mjs'];
/** What is read and not run: what a brief is made of, and what is drawn with. */
const READ = ['agent', 'assets'];
const IMPORTS = /(?:from|import)\s*\(?\s*'(\.[^']+\.mjs)'|new URL\('(\.[^']+\.mjs)'/g;

/** The modules in `starts` and every one they bring with them, by their imports. */
function modulesOf(starts) {
  const found = new Set();
  const next = starts.map((path) => join(ROOT, path));
  while (next.length) {
    const file = next.pop();
    if (found.has(file)) continue;
    found.add(file);
    for (const [, from, thread] of readFileSync(file, 'utf8').matchAll(IMPORTS)) next.push(resolve(dirname(file), from ?? thread));
  }
  return [...found];
}

const under = (folder) => readdirSync(join(ROOT, folder), { withFileTypes: true, recursive: true }).filter((one) => one.isFile() && !one.name.startsWith('.')).map((one) => join(one.parentPath, one.name));

/** What starts it, in the folder: said apart, so that a Node that is too old for the rest of it says so. */
const START = `// Draws the scenes of this folder and hands them over. It came with the work: what it does is in program/, and how to use it, in the brief.
if (Number(process.versions.node.split('.')[0]) < 20) {
  console.error(\`This takes Node 20 or newer, and here is \${process.versions.node}.\`);
  process.exit(1);
}
const { run } = await import('./program/server/helper/line.mjs');
process.exit(await run(process.argv.slice(2), import.meta.url));
`;

/** The program as what goes in a folder, `[{ path, text }]`. `work`, `{ url, ticket, agent }`: which piece of work it is for. */
export function programFor(work) {
  const files = [join(ROOT, 'package.json'), ...modulesOf(STARTS), ...READ.flatMap(under)].sort();
  return [
    { path: 'openadstudio.mjs', text: START },
    { path: 'work.json', text: `${JSON.stringify(work, null, 2)}\n` },
    ...files.map((file) => ({ path: `program/${relative(ROOT, file).split(sep).join('/')}`, text: readFileSync(file) })),
  ];
}
