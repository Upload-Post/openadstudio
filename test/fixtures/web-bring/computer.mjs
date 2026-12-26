// The folder of the OpenAdStudio of somebody's own computer, with a made-up business in it: what test/web-bring.test.mjs has
// their agent bring to the web, and what test/web-import.test.mjs has whoever runs the server put there.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { planOf, put, scene, takePath } from '../web-helper/business.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

const box = (type, data) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + data.length);
  head.write(type, 4);
  return Buffer.concat([head, data]);
};
/** What passes for a film, and for a picture: each with bytes of its own. */
export const film = (mark, bytes = 20_000) => Buffer.concat([box('ftyp', Buffer.from('isom\0\0\0\0isomiso2')), box('mdat', Buffer.alloc(bytes, mark))]);
export const picture = (mark) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(600, mark)]);
export const PAST = '2026-12-20T10:00:00.000Z';
/** The number of the still of an ad of YouTube's, as posters.mjs names it: worked out here too, so that a change of it is seen. */
export const stillOf = (video) => `${sha(`youtube:${video}`).slice(0, 32)}.img`;
export const video = (n) => `ad${String(n).padStart(9, '0')}`;

/** A plan of the kind that is cut from recordings, which the web version does not go on with. */
export const OLDER = { version: 2, concept: 'Cut from recordings.', hooks: [{ id: 'h1', label: 'One', say: 'Look.', shots: [{ id: 's1', say: 'Look at this.', show: 'card' }] }], shots: [], voice: { gender: 'female' } };

/**
 * Writes the folder `home` of an OpenAdStudio with one business in it, and answers `{ home, root }`, `root` being the business.
 * It loads modules of the server: whoever calls this has said where the services are before.
 */
export async function onTheirComputer(home, { id = 'default', site = 'https://slotly.example/', plan = planOf(scene('quiet-phone'), { ...scene('late-lunch'), name: 'The late lunch', place: 'A park bench at noon.' }), account = null, others = 100, called = 'Slotly' } = {}) {
  const root = join(home, 'workspaces', id);
  put(home, 'settings.json', { engine: 'codex', workspace: id });
  put(home, 'secrets.json', { fal_key: 'a-key-of-theirs' });
  put(root, 'inputs.json', { url: site, notes: 'Barbers who work alone.', market: 'United States', language: 'English' });
  put(root, 'business.json', { name: called, one_liner: 'A booking page for barbers.', product: 'A page where people book.', audience: 'Barbers.', offer: 'Free to start.', benefits: ['A quiet phone.'], url: site });
  put(root, 'business.md', `# ${called}\n`);
  put(root, 'competitors.json', { version: 1, competitors: [{ id: 'kayak', name: 'Kayak', url: 'https://kayak.example', type: 'direct', status: 'kept', why: 'It runs ads.' }], gaps: [] });
  put(root, 'patterns.json', { patterns: [{ id: 'quiet-phone', statement: 'A phone that never rings makes people ask how.', evidence: 'Seen in three ads.', seen_in: ['kayak-000'] }], hypotheses: [{ pattern_id: 'quiet-phone', statement: 'A quiet phone sells it.' }] });
  for (let n = 0; n < others; n += 1) {
    const one = String(n).padStart(3, '0');
    put(root, `ads/kayak-${one}.json`, { id: `kayak-${one}`, competitor_id: 'kayak', advertiser: 'Kayak', source: 'youtube', source_url: `https://www.youtube.com/shorts/${video(n)}`, platforms: ['tiktok'], hook: `Look at this, ${one}.` });
    put(home, `cache/posters/${stillOf(video(n))}`, picture(n));
  }
  put(home, `cache/posters/${'a'.repeat(32)}.img`, picture(7));
  // What stays: whatever only the ads cut from pieces need, what is drawn again, and the ads of others laid out.
  for (const path of ['creative/theirs/kayak-000.mp4', 'creative/scenes/one/index.html', 'creative/assets/voice-0a1b2c3d.mp3', 'creative/preview/quiet-phone.jpg', 'creative/draft/ask.json', 'footage/recording.mp4', 'footage/index.json', 'creative/faces.json']) put(root, path, 'stays here');
  if (!plan) return { home, root };
  put(root, 'creative/plan.json', plan);
  put(root, 'creative/chat.json', { messages: [{ role: 'you', text: 'Make it shorter.', at: PAST }], rounds: 0 });
  if (plan.kind !== 'acted') {
    put(root, 'creative/out/h1.mp4', film(8));
    put(root, 'creative/out/h1.json', { hook: 'h1', seconds: 9, bytes: 9, sha256: sha(film(8)), made_at: PAST });
    return { home, root };
  }

  const take = takePath(plan, 'quiet-phone');
  put(root, take, film(1, 400_000));
  put(root, take.replace('.mp4', '.json'), { hook: 'quiet-phone', made_at: PAST, endpoint: 'meta/muse-video-2/video-to-video', seconds: 6, usd: 0.96, prompt: 'A small kitchen.' });
  put(root, 'creative/ledger.json', { version: 1, entries: [{ at: PAST, kind: 'make', usd: 0.96, versions: ['quiet-phone'], key: 'one' }] });
  for (const [path, data] of [['out/quiet-phone.mp4', film(2, 300_000)], ['out/quiet-phone.jpg', picture(2)], ['out/quiet-phone-cover.jpg', picture(3)], ['draft/late-lunch.mp4', film(4)], ['draft/late-lunch.jpg', picture(4)]]) put(root, `creative/${path}`, data);
  put(root, 'launch/videos/first-try.mp4', film(5));
  put(root, 'launch/videos/first-try.jpg', picture(5));
  if (account) {
    put(root, 'launch/launch.json', {
      version: 1, id: 'abcd12', created_at: PAST, plan_hash: 'another', name: 'Quiet', settings: { mode: 'ad', goal: 'clicks', profile: 'slotly', advertiser_id: account, countries: ['US'], daily_budget: 20, days: 3, landing_url: site, hooks: ['first-try'] },
      account: { id: account, name: 'Slotly ads', currency: 'EUR' }, posts: {}, creatives: {}, campaign: { id: 'c-1', name: 'OpenAdStudio · Quiet' }, adgroup: { id: 'g-1', name: 'US', ends_at: '2026-12-22T10:00:00.000Z' },
      ads: { 'first-try': { id: 'a-1', name: 'first-try', url: site, state: 'paused', label: 'The first try', say: 'Nobody calls me.', own_video: true, off: true } }, status: 'live', step: 'Paused', error: null, live_since: PAST, videos: { 'first-try': 'first-try' }, updated_at: PAST, checked_at: PAST,
    });
    put(root, 'results/latest.json', { fetched_at: PAST, rows: [] });
  }
  // The record of a finished video says which scene it is of, by everything that changes how it is drawn.
  const before = process.env.OPENADSTUDIO_HOME;
  process.env.OPENADSTUDIO_HOME = home;
  const { normalizePlan } = await import('../../../server/creative.mjs');
  const { versionHash } = await import('../../../server/studio.mjs');
  const { takeKey } = await import('../../../server/script.mjs');
  const read = normalizePlan(plan, []).plan;
  put(root, 'creative/out/quiet-phone.json', { hook: 'quiet-phone', say: 'x', show: 'x', seconds: 6, bytes: film(2, 300_000).length, sha256: sha(film(2, 300_000)), made_at: PAST, version_hash: versionHash(read, 'quiet-phone', { ws: id }), kind: 'acted', take: takeKey(read, read.hooks[0]) });
  put(root, 'creative/out/quiet-phone.check.json', { hook: 'quiet-phone', findings: [] });
  process.env.OPENADSTUDIO_HOME = before;
  return { home, root };
}

/** Everything under a folder, by its path, with its hash. */
export const holds = (root) => Object.fromEntries(readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => [join(entry.parentPath, entry.name).slice(root.length + 1), sha(readFileSync(join(entry.parentPath, entry.name)))]).sort());
