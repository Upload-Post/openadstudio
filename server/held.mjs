// Files another program holds for a moment. On Windows whoever looks at a file (a virus scanner, OneDrive, the picture of
// it in a folder) keeps it from being moved or taken away meanwhile, and lets go an instant later. What was made is whole by
// then, so it is asked again before anything is called a failure. Node does that by itself only for a removal, when it is
// told to, and never for a move or a copy: here the three are done alike.

import { copyFileSync, renameSync, rmSync } from 'node:fs';

const HELD = ['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'];
/** Asked again after 50 ms, then 100, 150…: under two seconds in all, and nothing else runs meanwhile. */
const HOLD = { times: 8, step: 50 };
const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function patiently(act) {
  for (let count = 1; ; count += 1) {
    try {
      return act();
    } catch (error) {
      if (!HELD.includes(error.code) || count > HOLD.times) throw error;
      wait(HOLD.step * count);
    }
  }
}

/** Gives a file or a folder its name, over the one that has it. */
export const moveFile = (from, to) => patiently(() => renameSync(from, to));

/** Copies a file over the one that has that name: a video cut again while something still looks at the one before. */
export const copyOver = (from, to) => patiently(() => copyFileSync(from, to));

/** Takes away a file, or a folder with all in it, that has to be gone for what comes next. Nothing there is as good. */
export const removeAll = (path) => patiently(() => rmSync(path, { recursive: true, force: true }));

/** The same for what was only needed on the way: one that cannot be taken away now is left, and never undoes the work that is done. */
export function discard(path) {
  try {
    removeAll(path);
  } catch {
    // whoever writes there next takes it away
  }
}
