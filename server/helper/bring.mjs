import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { businessesIn, filmsAtFal, listed, partsOf, whatIsIn } from '../brought.mjs';
import { FAL_MCP, home } from '../config.mjs';
import { FAL_FILES } from '../fal.mjs';
import { SENT, headOf, safeAddress } from '../files.mjs';
import { moveFile } from '../held.mjs';
import { runningPanel } from '../instance.mjs';
import { mp4Facts } from '../media.mjs';
import { UserError } from '../workspace.mjs';
import { Over, bringFile, sendFiles } from './client.mjs';

/**
 * Brings a business of the OpenAdStudio that runs on this computer to theirs on the web (docs/web.md, "Bringing a business"),
 * whole and by itself: the agent only waits. Two OpenAdStudio with one launch and one ledger would each pay and turn ads on, so
 * once it is there its folder here is put aside, never deleted.
 */

/** The folder of the OpenAdStudio of this computer. Read as this starts: afterwards that name says where the work is done. */
const HERE = home();
const MB = 1024 * 1024;
/** What goes at a time: so many files, so many bytes of them, and what fits in a request once it is written as JSON. */
const AT_ONCE = { files: 40, bytes: 50 * MB, text: 900 * 1024 };

const inMb = (bytes) => Math.max(1, Math.round(bytes / 1e6)).toLocaleString('en-US');

/** The one they want: the only one there is, or the one that is named, by its id, its name or its site. */
function chosen(all, wanted) {
  const said = String(wanted ?? '').trim().toLowerCase();
  const found = said ? all.filter(({ id, name, host }) => [id, name.toLowerCase(), host].includes(said)) : all;
  if (found.length === 1) return found[0];
  throw new UserError(`${said ? `The OpenAdStudio of this computer has no business “${said.slice(0, 80)}”.` : `The OpenAdStudio of this computer has ${all.length} businesses, and one is brought at a time.`} Ask them which: ${listed(all.map(({ id, name, host }) => `“${name}”${host && host !== name ? ` (${host})` : ''}, whose id is ${id}`))}. Then run begin again with that id: \`node openadstudio.mjs begin <id>\`.`);
}

/** With it open, whatever it did from now on would stay behind. */
async function mustBeClosed() {
  if (await runningPanel(HERE)) throw new UserError('OpenAdStudio is open on this computer, and what it did meanwhile would be left behind. Tell them, and once they say yes close it: `openadstudio stop` does it. Then run begin again: what went already is not sent again.');
}

/** A list in the groups that go at once: no more than `count` of them, nor of what `size` says of all of them together. */
function groups(list, { count, most, size }) {
  const out = [];
  let sum = 0;
  for (const one of list) {
    if (!out.length || out.at(-1).length >= count || sum + size(one) > most) {
      out.push([]);
      sum = 0;
    }
    out.at(-1).push(one);
    sum += size(one);
  }
  return out;
}

/**
 * Brings from fal the films that are paid for and never got here, into the folder of their business, as the OpenAdStudio of
 * this computer would. Where fal keeps them does not go to the web (brought.mjs asWritten): left behind, one would be paid
 * for twice. When one cannot be brought that is said before anything moves, and nothing does.
 */
async function bringFilms(one, { emit, signal, wanted }) {
  const failed = [];
  for (const { hook, url, file } of filmsAtFal(one)) {
    emit(`Bringing the film of “${hook}”, which is paid for and still at fal.`);
    const part = `${file}.at-fal`;
    try {
      if (!safeAddress(url, { beside: FAL_MCP, hosts: FAL_FILES })) throw new UserError('its address is not one of fal');
      await bringFile({ url }, part, { signal, most: SENT.most, tries: 2 });
      if (!mp4Facts(headOf(part))) throw new UserError('what came is not a film');
      renameSync(part, file);
    } catch (error) {
      signal?.throwIfAborted();
      failed.push(`“${hook}” (${error.reason ?? String(error.message).replace(/\.$/, '')})`);
    } finally {
      rmSync(part, { force: true });
    }
  }
  if (failed.length) throw new UserError(`“${one.name}” was not brought, and nothing of it has left this computer. ${failed.length === 1 ? 'A film of it is' : 'Films of it are'} paid for and still at fal, and could not be brought here first: ${listed(failed)}. Run begin again in a while. If it goes on, tell them: without ${failed.length === 1 ? 'it' : 'them'} the business can go all the same, and on the web ${failed.length === 1 ? 'that scene has' : 'those scenes have'} to be filmed, and paid for, again. Only if they say so: \`node openadstudio.mjs begin ${wanted ? `${wanted} ` : ''}--without-films\`.`);
}

/** Puts the folder of a business that is on the web now out of the way of the OpenAdStudio of this computer. Answers where it is. */
function putAside({ id, dir }) {
  const to = join(HERE, 'moved', `${id}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`);
  mkdirSync(join(HERE, 'moved'), { recursive: true, mode: 0o700 });
  moveFile(dir, to);
  return to;
}

export async function bringBusiness({ client, emit, signal }, { business: wanted = null, withoutFilms = false } = {}) {
  const all = businessesIn(HERE);
  if (!all.length) {
    // Nothing the agent does here changes that, so the work ends: left open, their page would say for half an hour that it goes on.
    const why = `There is no OpenAdStudio with a business on this computer: ${HERE} has none.`;
    await client.send({ failed: why, done: true }, { signal });
    throw new Over(`${why} If it is on another computer, their agent there can bring it. If they keep it in another folder, call work of openadstudio-web again and run begin with OPENADSTUDIO_HOME set to it. Else call status of openadstudio-web and begin with the address of their website.`);
  }
  const one = chosen(all, wanted);
  await mustBeClosed();
  if (!withoutFilms) await bringFilms(one, { emit, signal, wanted });
  const parts = partsOf(one, { most: SENT.most, text: AT_ONCE.text });
  const texts = Object.entries(parts.texts);
  const bytes = parts.files.reduce((sum, file) => sum + file.bytes, 0);

  const opened = await client.send({ business: { inputs: one.inputs, bytes: bytes + texts.reduce((sum, [, text]) => sum + Buffer.byteLength(text), 0), account: parts.account, there: parts.there } }, { signal });
  if (!opened.ok) throw new Over(`“${one.name}” was not brought. ${opened.problems.join(' ')} Tell them, and call status of openadstudio-web.`);

  const { left } = parts;
  let gone = 0;
  for (const some of groups(parts.files, { count: AT_ONCE.files, most: AT_ONCE.bytes, size: (file) => file.bytes })) {
    emit(`Bringing “${one.name}”: ${gone ? `${inMb(gone)} of ` : ''}${inMb(bytes)} MB.`);
    const uploads = await sendFiles(client, some, { signal });
    const kept = uploads.length ? await client.send({ uploads }, { signal }) : { ok: true };
    if (!kept.ok) left.push(...kept.problems);
    gone += some.reduce((sum, file) => sum + file.bytes, 0);
  }
  for (const some of groups(texts, { count: 200, most: AT_ONCE.text, size: ([path, text]) => Buffer.byteLength(JSON.stringify([path, text])) })) {
    const kept = await client.send({ files: Object.fromEntries(some) }, { signal });
    if (!kept.ok) throw new UserError(`OpenAdStudio did not take what is written of it: ${kept.problems.join(' ')}`);
  }
  // It may have been opened since: what it wrote is not in what was read.
  await mustBeClosed();
  const has = listed(whatIsIn(parts));
  const reply = `“${one.name}” came from the OpenAdStudio of their computer${has ? `, with ${has}` : ''}.`;
  const taken = await client.send({ files: parts.last, reply, done: true }, { signal }).catch((error) => {
    // It was heard and it ended the work: only its answer was lost.
    if (error instanceof Over && error.unheard) return { ok: true, text: `“${one.name}” is there now.` };
    throw error;
  });
  if (!taken.ok) throw new UserError(`OpenAdStudio did not take the last of it: ${taken.problems.join(' ')}`);

  let aside;
  try {
    aside = `On this computer its folder was put aside, not deleted: ${putAside(one)}. The OpenAdStudio of this computer does not have it any more, because two at once would each pay and turn on the same ads.`;
  } catch (error) {
    aside = `Its folder on this computer could not be put aside (${error.code ?? error.message}): ${one.dir}. Tell them not to use that business in the OpenAdStudio of this computer any more, because two at once would each pay and turn on the same ads.`;
  }
  return [
    `${taken.text}${has ? ` It came with ${has}.` : ''}`,
    parts.older ? 'Its plan was one that is cut from recordings, and the web version writes scenes with people instead. That plan is kept with it, and new scenes can be written.' : '',
    left.length ? `Not brought:\n${left.slice(0, 20).map((line) => `- ${line}`).join('\n')}` : '',
    aside,
    'Tell them, and call status of openadstudio-web: it says what comes next.',
  ].filter(Boolean).join('\n\n');
}
