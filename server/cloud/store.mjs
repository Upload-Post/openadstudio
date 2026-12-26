// The server's own record of each person: their email, the browsers and the agents that are signed in, when to wake them.
// Nothing of their business is here: that is in their folder, and only their process opens it.
//
// One file a person, all read when the server starts and written whole at each change. That holds only while one server
// writes them, so the folder is claimed first.
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeSync } from 'node:fs';
import net from 'node:net';
import { join, relative } from 'node:path';

import { readJson } from '../config.mjs';

export const PERSON = /^[0-9a-f]{12}$/;

/**
 * An email as it is kept and compared: A to Z in small letters, and nothing else touched. Other letters turn into these when
 * they are made small (the Kelvin sign into a k), so somebody with one of them would come in as somebody else.
 */
export const plainEmail = (email) => String(email ?? '').replace(/[A-Z]/g, (letter) => letter.toLowerCase());

/** Whether somebody may come in, as far as their record says: whoever runs the server did not block them, and they are not being deleted. */
export const isOpen = (account) => Boolean(account) && !account.blocked && !account.deleting;

/** Written beside it and put in its place, so that nobody ever reads half of it and a power cut leaves the one before. */
export function writeWhole(file, value) {
  const part = `${file}.${process.pid}.tmp`;
  const handle = openSync(part, 'w', 0o600);
  try {
    writeSync(handle, `${JSON.stringify(value, null, 2)}\n`);
    fsyncSync(handle);
  } finally {
    closeSync(handle);
  }
  renameSync(part, file);
}

/**
 * The account of an email in a data folder, or null. It only reads: a command beside the server (`openadstudio import`) may
 * look, and the server is the only one that changes them.
 */
export function accountOf(data, email) {
  const dir = join(data, 'accounts');
  const names = existsSync(dir) ? readdirSync(dir).filter((name) => PERSON.test(name.replace(/\.json$/, '')) && name.endsWith('.json')) : [];
  return names.map((name) => readJson(join(dir, name))).find((account) => account?.email === plainEmail(email)) ?? null;
}

/**
 * The accounts of a data folder. Throws, naming the file, when one cannot be read: starting without it would lose that
 * person. `changed(account, before)` is told of every change once it is written.
 */
export function openStore(data, { now = () => new Date(), changed = () => {} } = {}) {
  const dir = join(data, 'accounts');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const accounts = new Map();
  /** Whose browser each session is, by its hash: asked on every request. */
  const bySession = new Map();
  const fileOf = (id) => join(dir, `${id}.json`);

  function remember(account) {
    for (const { hash } of account.sessions) bySession.set(hash, account.id);
  }
  function forget(account) {
    for (const { hash } of account.sessions) bySession.delete(hash);
  }

  for (const name of readdirSync(dir)) {
    if (name.endsWith('.tmp')) rmSync(join(dir, name), { force: true });
    if (!name.endsWith('.json')) continue;
    const id = name.slice(0, -5);
    let account = null;
    try {
      account = JSON.parse(readFileSync(fileOf(id), 'utf8'));
    } catch {
      // Said below, with whatever else is wrong with it.
    }
    if (!PERSON.test(id) || account?.id !== id) throw new Error(`${fileOf(id)} cannot be read. Put it back from a copy, or move it away: whoever it is of signs in as somebody new.`);
    accounts.set(id, { ...account, sessions: account.sessions ?? [], agents: account.agents ?? [] });
    remember(accounts.get(id));
  }

  const store = {
    /** Every account, live: read them, and change them only inside `change`. */
    all: () => [...accounts.values()],
    get: (id) => accounts.get(id) ?? null,
    byEmail: (email) => store.all().find((account) => account.email === email) ?? null,
    bySession: (hash) => accounts.get(bySession.get(hash)) ?? null,

    /** A new person, with an id made at random: an email changes hands, and an id never does. */
    create({ email }) {
      let id;
      do id = randomBytes(6).toString('hex');
      while (accounts.has(id));
      const at = now().toISOString();
      const account = { id, email, created_at: at, last_at: at, wake_at: null, blocked: false, deleting: null, sessions: [], agents: [] };
      writeWhole(fileOf(id), account);
      accounts.set(id, account);
      return account;
    },

    /** Changes one: `edit` is given a copy to change, and nobody sees it before it is on the disk. Answers the account, or null when there is none. */
    change(id, edit) {
      const account = accounts.get(id);
      if (!account) return null;
      const before = { ...account };
      const next = structuredClone(account);
      edit(next);
      writeWhole(fileOf(id), next);
      forget(account);
      for (const name of Object.keys(account)) delete account[name];
      Object.assign(account, next);
      remember(account);
      changed(account, before);
      return account;
    },

    remove(id) {
      const account = accounts.get(id);
      if (!account) return;
      rmSync(fileOf(id), { force: true });
      accounts.delete(id);
      forget(account);
    },
  };
  return store;
}

// ---------------------------------------------------------------- one server a folder

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const TWO = (data) => `Another OpenAdStudio server is working on ${data}. Stop it first: two at once would write over each other.`;

/** Who answers at the socket of a folder: the id that server made for itself, or null when nobody listens there. */
function whoHolds(path) {
  return new Promise((resolve) => {
    let said = '';
    const socket = net.connect(path);
    const done = (id) => (socket.destroy(), resolve(id));
    // Whoever listens and does not say who it is, is there all the same.
    socket.setTimeout(3000, () => done('somebody'));
    socket.on('data', (chunk) => (said += chunk)).on('end', () => done(said || 'somebody')).on('error', () => done(null));
  });
}

/**
 * Claims a data folder for this server, for as long as it lives, and answers how to let go of it. Two servers on one
 * folder would each write the same accounts, and each start a process of the same person: the second one is refused, after
 * giving the first `patience` to leave (one that is being replaced takes some seconds).
 *
 * It is a socket and not a file with a process number in it: when each server is in a container of its own over one same
 * folder, neither sees the processes of the other, and both see who answers at the socket.
 */
export async function claimFolder(data, { patience = 30_000 } = {}) {
  // By the short way there: a socket's path may be 103 characters long on macOS.
  const file = join(data, 'server.sock');
  const path = [relative(process.cwd(), file), file].sort((a, b) => a.length - b.length)[0];
  const me = randomBytes(9).toString('hex');
  const until = Date.now() + patience;
  while (await whoHolds(path)) {
    if (Date.now() >= until) throw new Error(TWO(data));
    await sleep(500);
  }
  rmSync(file, { force: true });
  const server = net.createServer((socket) => socket.on('error', () => {}).end(me));
  await new Promise((resolve, reject) => server.once('error', reject).listen(path, resolve)).catch((error) => {
    throw new Error(error.code === 'EADDRINUSE' ? TWO(data) : `The folder ${data} cannot be used: ${error.message}`);
  });
  server.unref();
  // Two that started at the very same moment: the one whose socket was taken away by the other leaves. It does not close
  // its own, because closing takes away whatever is at that path, which is the other's by now.
  await sleep(150);
  if ((await whoHolds(path)) !== me) throw new Error(TWO(data));
  return () => new Promise((resolve) => server.close(resolve));
}
