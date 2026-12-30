// A text that somebody else's program saved, read as it was meant: on their computer (helper/steps.mjs) and as it is handed
// over to the server (cloud/folder.mjs). Pure.
import { UserError } from './workspace.mjs';

/**
 * What a text file says, from its bytes: UTF-8, with no mark at its start. The PowerShell that comes with Windows writes one,
 * or writes in UTF-16, which says of itself what it is; or in the letters of that computer, which says nothing, and read as
 * ours each accent of it would be lost without a word.
 */
export function textFrom(bytes, path) {
  const wide = [[0xff, 0xfe, 'utf-16le'], [0xfe, 0xff, 'utf-16be']].find(([one, two]) => bytes[0] === one && bytes[1] === two)?.[2];
  let text;
  try {
    text = new TextDecoder(wide ?? 'utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new UserError(`${path} is not saved as UTF-8, and its accents would be lost. Save it as UTF-8 and do the same again.`);
  }
  if (/\0/.test(text)) throw new UserError(`${path} is not saved as UTF-8. Save it as UTF-8 and do the same again.`);
  // Written where a letter was lost. The page of somebody else can hold it, and an ad is kept as it is.
  if (text.includes('\ufffd') && !path.startsWith('ads/')) throw new UserError(`Some letters of ${path} were lost: they read as “\ufffd”. Write them again, save it as UTF-8 and do the same again.`);
  return text;
}

/** Where in `text` the parser stopped, or null: it says the position, or quotes ten characters to each side of it, or that the text ended. A short text it quotes whole, and says no place. */
function placeOf(text, said) {
  const position = / at position (\d+)/.exec(said)?.[1];
  if (position !== undefined) return Number(position);
  if (/end of JSON input/.test(said)) return text.trimEnd().length;
  const [, cut, quoted] = /, (\.\.\.)?"([\s\S]*)"(?:\.\.\.)? is not valid JSON$/.exec(said) ?? [];
  const from = quoted ? text.indexOf(quoted) : -1;
  return from < 0 || quoted === text || text.indexOf(quoted, from + 1) >= 0 ? null : from + (cut ? 10 : 0);
}

/** A mistake in a JSON file, from what the parser says of it: its line, what is wrong and what is there. */
export function whereWrong(text, error) {
  const said = String(error.message);
  const why = said.replace(/(?:(?: in JSON)? at position |, (?:\.\.\.)?"[\s\S]*"(?:\.\.\.)? is not valid JSON)[\s\S]*$/, '').slice(0, 160);
  const at = placeOf(text, said);
  if (at === null) return why;
  return `line ${text.slice(0, at).split('\n').length}: ${why}, near ${JSON.stringify(text.slice(Math.max(0, at - 30), at + 30))}`;
}
