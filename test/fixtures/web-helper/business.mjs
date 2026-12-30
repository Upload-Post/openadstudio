import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { normalizeActed, takeKey } from '../../../server/script.mjs';

// A business that does not exist, with scenes of six seconds, the shortest that can be filmed, and a made-up film of one.

/** A small scene: she talks, somebody asks, and the product comes in when she names it. */
export const scene = (id, change = {}) => ({
  id,
  name: 'The quiet phone',
  idea: 'Nobody calls the barber any more, and she likes it.',
  seconds: 6,
  people: [
    { id: 'ana', name: 'Ana', who: 'Woman aged 34, short dark hair, plain green shirt.', voice: 'a warm alto' },
    { id: 'friend', name: 'Her friend', who: 'Man aged 35.', voice: 'a curious tenor', unseen: true },
  ],
  place: 'A small kitchen in the morning.',
  light: 'Soft daylight from a window.',
  lines: [
    { who: 'ana', say: 'My phone has been quiet all day.', from: 0, to: 1.7, how: 'pleased', key: 'quiet' },
    { who: 'friend', say: 'So who books people in?', from: 1.8, to: 3 },
    { who: 'ana', say: 'They do, on Slotly.', from: 3.1, to: 4.4 },
  ],
  action: [{ from: 4.4, to: 6, what: 'She smiles and looks out of the window.' }],
  stage: {
    set: { kind: 'room', wall: '#DCD3C4', floor: '#6B5646', size: [4, 2.8, 4] },
    people: [{ id: 'ana', at: [0, 0, 0], turn: 0, pose: 'stand', skin: '#DDAE86', hair: 'short', top: '#2F6B4A', bottom: '#2A2D35', moves: [{ from: 0, to: 0, do: 'look', target: 'camera' }] }],
    things: [],
    camera: [{ at: 0, on: 'ana', shot: 'close', angle: 0 }],
  },
  cards: { title: 'Slotly', items: [{ on: 'Slotly', title: 'They book', line: 'From your link' }] },
  end: { title: 'Fewer calls.', second: 'More haircuts.', button: 'Start free', url: 'slotly.example' },
  ...change,
});

export const planOf = (...hooks) => ({ kind: 'acted', version: 3, test: { pattern_id: null, statement: 'A phone that never rings', metric: 'Signups' }, modelled_on: null, concept: 'A phone that never rings.', language: 'en', hooks, caption: 'The phone stopped ringing.', landing_url: 'https://slotly.example/', call_to_action: 'SIGN_UP', needs: [], notes: [] });

export const put = (root, path, value) => {
  const file = join(root, ...path.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Buffer.isBuffer(value) || typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};

/** The folder of the business as OpenAdStudio has it, with a plan when there is one. */
export function businessIn(root, { plan = null } = {}) {
  put(root, 'inputs.json', { url: 'https://slotly.example/', country: 'US', language: 'en' });
  put(root, 'business.json', { name: 'Slotly', one_liner: 'A booking page for barbers.', url: 'https://slotly.example/' });
  put(root, 'patterns.json', { patterns: [{ id: 'quiet-phone', statement: 'A phone that never rings makes people ask how.', evidence: 'Seen in three ads.', seen_in: [] }], tests: [] });
  if (plan) put(root, 'creative/plan.json', plan);
  return root;
}

/** Where the film of a scene is kept, by what it was asked with. */
export const takePath = (plan, id) => {
  const read = normalizeActed(plan).plan;
  return `creative/assets/take-${takeKey(read, read.hooks.find((hook) => hook.id === id))}.mp4`;
};

/** Makes the film of a scene as fal would: a moving picture with a voice when the script says, 720x1280. Leaves its record as OpenAdStudio keeps it. */
export async function filmed(root, plan, id, { ffmpeg }) {
  const path = takePath(plan, id);
  const file = join(root, ...path.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=72x128:r=24:d=6', '-f', 'lavfi', '-i', 'sine=f=220:r=48000:d=6', '-vf', 'scale=720:1280:flags=bilinear', '-af', "volume='if(between(t,0,1.7)+between(t,1.8,3)+between(t,3.1,4.4),1,0.05)':eval=frame", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-y', file]);
  put(root, path.replace(/\.mp4$/, '.json'), { hook: id, made_at: '2026-12-23T04:00:00.000Z', endpoint: 'meta/muse-video-2/video-to-video', seconds: 6, usd: 0.96, prompt: 'A small kitchen in the morning.' });
  return path;
}

/**
 * What an agent leaves of a film it cut by itself, in the folder of the scene: the film from `from` to `to`, made larger, and two seconds
 * of an end after it. `change`: what is other in how it writes the video down; `size`, `indexed`: in the video itself.
 */
export async function cutByHand(dir, { ffmpeg, from = 0, to = 6, end = 2, how = 'Words at y 1400, 72 px, white on a dark plate. The end is two seconds of indigo.', change = {}, size = '1080:1920', indexed = true }) {
  const long = to - from;
  await ffmpeg([
    '-i', join(dir, 'film.mp4'), '-f', 'lavfi', '-i', `gradients=s=${size.replace(':', 'x')}:r=24:d=${end}:c0=0x4F46E5:c1=0x1E1B4B:speed=0.2`, '-f', 'lavfi', '-i', `anoisesrc=r=48000:a=0.02:d=${end}`,
    '-filter_complex', `[0:v]trim=${from}:${to},setpts=PTS-STARTPTS,scale=${size}:flags=lanczos,setsar=1,format=yuv420p[a];[1:v]setsar=1,format=yuv420p[b];[0:a]atrim=${from}:${to},asetpts=PTS-STARTPTS[c];[a][c][b][2:a]concat=n=2:v=1:a=1[v][s];[s]loudnorm=I=-14:TP=-1.5,aresample=48000[l]`,
    '-map', '[v]', '-map', '[l]', '-r', '24', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', ...(indexed ? ['-movflags', '+faststart'] : []), '-y', join(dir, 'video.mp4'),
  ]);
  await ffmpeg(['-ss', '1', '-i', join(dir, 'video.mp4'), '-frames:v', '1', '-update', '1', '-y', join(dir, 'cover.jpg')]);
  writeFileSync(join(dir, 'cut.json'), JSON.stringify({ pieces: [{ at: 0, from, to }], how, ...change }));
  return long + end;
}
