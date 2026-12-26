// A business that does not exist, as Create leaves it: researched, with two scenes filmed, finished and looked at, and no
// ad yet. The videos are a few bytes: TikTok's stand-in takes any, and nothing here plays them.
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';

import { AD, PATTERNS } from '../web-panel/drive.mjs';

/** A shop that sells bowls, and a booking page for barbers: what their sites ask for, and what the scenes are about. */
export const SHOP = { url: 'https://potluck.kitchen/', name: 'Potluck', one_liner: 'Bowls made by hand, one at a time.', main_cta: 'Shop now', scenes: [['cracked-bowl', 'The cracked bowl', 'Who broke my favourite bowl?'], ['sunday-table', 'The Sunday table', 'Nobody touches the food until I say so.']] };
export const BOOKINGS = { url: 'https://slotly.example/', name: 'Slotly', one_liner: 'A booking page for barbers.', main_cta: 'Start free', scenes: [['quiet-phone', 'The quiet phone', 'My phone has been quiet all day.'], ['garage', 'The garage', 'Who is minding the shop?']] };

/**
 * What a panel in this process finds instead of the programs of whoever runs the tests: a browser that opens nothing, and a
 * Claude Code that is signed in and does no work. Answers the folder they are in, to go first in PATH.
 */
export function programsIn(dir) {
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const claude = '#!/bin/sh\ncase "$1" in\n  --version) echo "2.1.341 (Claude Code)";;\n  --help) echo "Usage: claude -p --output-format --verbose";;\n  auth) echo \'{"loggedIn":true,"authMethod":"claude.ai"}\';;\n  *) exit 1;;\nesac\n';
  for (const [name, does] of Object.entries({ open: '#!/bin/sh\n', 'xdg-open': '#!/bin/sh\n', claude })) {
    writeFileSync(join(bin, name), does);
    chmodSync(join(bin, name), 0o755);
  }
  return bin;
}

/** A port of this computer that nobody has: the panel is told its own before it starts. */
export async function freePort() {
  const place = http.createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => place.once('listening', resolve));
  const { port } = place.address();
  await new Promise((resolve) => place.close(resolve));
  return port;
}

/**
 * Puts one of them in the business that is open in the data folder `home`. What it needs of the server is loaded here,
 * because whoever drives the web version loads nothing of it before the addresses of the stand-ins are said.
 */
export async function businessOf(home, { url, name, one_liner, main_cta, scenes }) {
  const [{ planOf, put, scene }, studio, script, { workspaceDir }] = await Promise.all([import('../web-helper/business.mjs'), import('../../../server/studio.mjs'), import('../../../server/script.mjs'), import('../../../server/workspace.mjs')]);
  const before = process.env.OPENADSTUDIO_HOME;
  process.env.OPENADSTUDIO_HOME = home;
  try {
    const root = workspaceDir('default');
    mkdirSync(root, { recursive: true });
    put(root, 'inputs.json', { url, market: 'United States', language: 'English' });
    put(root, 'business.json', { name, one_liner, offer: { what: one_liner, main_cta } });
    put(root, 'competitors.json', { version: 1, competitors: [{ id: 'kayak', name: 'Kayak', url: 'https://kayak.example', type: 'direct', why: 'It runs ads.', status: 'confirmed', origin: 'agent' }] });
    put(root, `ads/${AD.id}.json`, AD);
    put(root, 'patterns.json', PATTERNS);
    const first = scene('x').lines;
    const hooks = scenes.map(([id, called, say]) => scene(id, { name: called, lines: [{ ...first[0], say }, ...first.slice(1)] }));
    put(root, 'creative/plan.json', { ...planOf(...hooks), landing_url: url });
    const { plan } = studio.readPlan();
    for (const hook of plan.hooks) {
      put(root, `creative/out/${hook.id}.mp4`, Buffer.alloc(4096, hook.id));
      put(root, `creative/out/${hook.id}.jpg`, Buffer.alloc(2048, hook.id));
      put(root, `creative/out/${hook.id}.json`, { kind: 'acted', hook: hook.id, say: hook.say, show: hook.show, seconds: 6, bytes: 4096, plan_hash: studio.planHash(plan), version_hash: studio.versionHash(plan, hook.id), take: script.takeKey(plan, hook), made_at: new Date().toISOString() });
    }
    const looked = (id) => ({ hook: id, version_hash: studio.versionHash(plan, id), scores: { stop: 8, acting: 7, clear: 8, ending: 8 }, keeps_watching: true, understands: 'Yes.', gives_it_away: null, problems: [], fix: '' });
    const ids = plan.hooks.map((hook) => hook.id);
    put(root, 'creative/judge.json', { kind: 'acted', version: 3, generated_at: new Date().toISOString(), versions: ids.map(looked), pairs: [], ranking: ids, best: ids[0], read: { checks: [], watch: [] }, must_fix: [], for_the_planner: [], to_record: [] });
    return root;
  } finally {
    process.env.OPENADSTUDIO_HOME = before;
  }
}
