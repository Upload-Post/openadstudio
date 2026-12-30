// Every key of the web version comes out of one secret of the server, so there is one thing to keep safe and to keep a
// copy of, away from the data. A person's process is given its own two keys and never the secret.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { closeSync, fsyncSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const LEAST = 32;

/** The bytes of a secret written in hex or in base64 (either alphabet), or null when it is neither or too short. */
export function secretBytes(text) {
  const said = String(text ?? '').trim();
  const bytes = /^(?:[0-9a-f]{2})+$/i.test(said) ? Buffer.from(said, 'hex') : /^[A-Za-z0-9+/_-]+={0,2}$/.test(said) ? Buffer.from(said, 'base64') : null;
  return bytes && bytes.length >= LEAST ? bytes : null;
}

/**
 * The server's secret: the one it is given (OPENADSTUDIO_SECRET), or the one kept in `file`, made there the first time. Throws
 * in one line when it cannot be used: with another one, nothing that was kept could be opened.
 */
export function serverSecret({ given, file }) {
  if (String(given ?? '').trim()) {
    const bytes = secretBytes(given);
    if (!bytes) throw new Error('OPENADSTUDIO_SECRET has to be at least 32 bytes, in base64 or hex. This makes one: openssl rand -base64 32');
    return bytes;
  }
  try {
    const handle = openSync(file, 'wx', 0o600);
    try {
      writeFileSync(handle, `${randomBytes(LEAST).toString('base64')}\n`);
      fsyncSync(handle);
    } catch (error) {
      // Half a key left there would be taken for one that was lost.
      rmSync(file, { force: true });
      throw error;
    } finally {
      closeSync(handle);
    }
  } catch (error) {
    if (error.code !== 'EEXIST') throw new Error(`The server's key could not be made in ${file}: ${error.message}`);
  }
  const bytes = secretBytes(readFileSync(file, 'utf8'));
  if (!bytes) throw new Error(`${file} does not hold the server's key any more. Put it back from a copy: without it nobody's sign-in can be opened.`);
  return bytes;
}

/**
 * The keys that come from it (HKDF-SHA256, one `info` each): `person(id)` seals that person's sign-ins, `files(id)` signs
 * the addresses of their files. `hash(kind, value)` is what is kept of whatever lets somebody in, a 'session', an 'agent'
 * token or the 'ticket' of a piece of work: never the thing itself. `seal(value)` is for what somebody's browser carries for this
 * server, which can neither read it nor change it, and `unseal(text)` gives it back, or null for one that is not ours.
 * `mark` tells one secret from another without saying anything of it.
 */
export function serverKeys(secret) {
  const key = (info) => Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), info, 32));
  const doors = { session: key('openadstudio/session'), agent: key('openadstudio/agent'), ticket: key('openadstudio/ticket') };
  const carried = key('openadstudio/carried');
  return {
    person: (id) => key(`openadstudio/person/${id}`),
    files: (id) => key(`openadstudio/files/${id}`),
    hash: (kind, value) => createHmac('sha256', doors[kind]).update(String(value)).digest('hex'),
    seal(value) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', carried, iv);
      const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
    },
    unseal(text) {
      const bytes = Buffer.from(String(text ?? ''), 'base64url');
      if (bytes.length < 29) return null;
      try {
        const open = createDecipheriv('aes-256-gcm', carried, bytes.subarray(0, 12), { authTagLength: 16 });
        open.setAuthTag(bytes.subarray(12, 28));
        return JSON.parse(Buffer.concat([open.update(bytes.subarray(28)), open.final()]).toString('utf8'));
      } catch {
        return null;
      }
    },
    mark: createHmac('sha256', key('openadstudio/mark')).update('openadstudio').digest('hex').slice(0, 16),
  };
}
