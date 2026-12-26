// How the presenter's photograph is made, and the tests behind it (11 and 12 Dec 2026): why four photographs and not
// one, why each is a different person, which image models were tried on the same descriptions and which two stayed.
// A page with no step of its own, opened from the presenter on Create. Its photographs are in web/img/: every person
// in them is generated. What it says the casting does is `creative.mjs castJobs`; change the two together.

import { go, h } from '../core.js';
import { button, openOver, pageHead } from '../parts.js';

const src = (name) => `/img/${name}.jpg`;

/** One photograph, larger on a click. `label` says what it is to someone who cannot see it. */
function shot(name, label, caption = null) {
  return h(
    'figure',
    { class: 'lab-shot' },
    h('button', { type: 'button', 'aria-label': `${label}. See it larger`, onclick: () => openOver(h('img', { class: 'player-pic', src: src(name), alt: label }), label) }, h('img', { src: src(name), alt: label, loading: 'lazy', width: 720, height: 1280 })),
    caption ? h('figcaption', null, caption) : null
  );
}

const shots = (...items) => h('div', { class: 'lab-shots' }, items);
const fact = (name, value) => [h('dt', null, name), h('dd', null, value)];
const mark = (kept, text) => h('span', { class: `lab-mark ${kept ? 'in' : 'out'}` }, text);

/** A model of a test: its photographs beside what it costs, how Claude ordered it blind and what we thought. */
function model({ name, id, price, blind, kept, verdict, notes, photos }) {
  return h(
    'article',
    { class: 'lab-model' },
    h('div', { class: 'lab-model-text' }, h('h3', null, name, ' ', mark(kept, verdict)), h('dl', { class: 'lab-facts' }, fact('On fal', h('code', null, id)), fact('A photo', price), fact('Claude, blind', blind)), h('p', null, notes)),
    shots(...photos)
  );
}

const FIRST = [
  {
    name: 'Nano Banana 2.1',
    id: 'google/nano-banana-2.1',
    price: '$0.067',
    blind: '2nd of 4 for the man, 2nd for the woman',
    kept: true,
    verdict: 'Kept',
    notes: 'Reads as a phone selfie: wide lens, an ordinary room, hands in the picture as asked. The skin is a little smooth.',
    photos: [shot('first-nb21-man', 'The man, by Nano Banana 2.1'), shot('first-nb21-woman', 'The woman, by Nano Banana 2.1')],
  },
  {
    name: 'Nano Banana 3',
    id: 'google/nano-banana-3',
    price: '$0.067',
    blind: 'last for the man, 1st for the woman',
    kept: false,
    verdict: 'Not chosen',
    notes: 'Out four days before the test. A little more skin texture than 2.1 for the same price, and close to it otherwise. We did not prefer it.',
    photos: [shot('first-nb3-man', 'The man, by Nano Banana 3'), shot('first-nb3-woman', 'The woman, by Nano Banana 3')],
  },
  {
    name: 'Seedream 5.5',
    id: 'bytedance/seedream/v5.5/text-to-image',
    price: '$0.03',
    blind: '3rd for the man, last for the woman',
    kept: true,
    verdict: 'Kept',
    notes: 'Soft, natural light and a calm face. The smoothest skin of the four, and it did not follow "mouth closed" or "hands in the picture".',
    photos: [shot('first-seedream-man', 'The man, by Seedream 5.5'), shot('first-seedream-woman', 'The woman, by Seedream 5.5')],
  },
  {
    name: 'GPT Image 2.6',
    id: 'openai/gpt-image-2.6/flare/text-to-image',
    price: '$0.043',
    blind: '1st for the man, 3rd for the woman',
    kept: false,
    verdict: 'Out',
    notes: 'The most detail in skin and hair, and the one that over-acts: raised eyebrows, a held smile, people who look older than asked. To us it looked the most fake.',
    photos: [shot('first-gpt-man', 'The man, by GPT Image 2.6'), shot('first-gpt-woman', 'The woman, by GPT Image 2.6')],
  },
];

const SECOND = [
  {
    name: 'Nano Banana 2.1',
    id: 'google/nano-banana-2.1',
    price: '$0.067',
    blind: '1st, 1st and 2nd of 3',
    kept: true,
    verdict: 'Kept',
    notes: 'The most like a phone selfie: wide lens, caught mid-word, moles and stray hairs. It opens the mouth although asked to keep it closed.',
    photos: [shot('second-nb21-man1', 'A narrow-faced man, by Nano Banana 2.1'), shot('second-nb21-woman', 'A round-faced woman, by Nano Banana 2.1'), shot('second-nb21-man2', 'A square-faced man, by Nano Banana 2.1')],
  },
  {
    name: 'Seedream 5.5',
    id: 'bytedance/seedream/v5.5/text-to-image',
    price: '$0.03',
    blind: 'last, last and 1st',
    kept: true,
    verdict: 'Kept',
    notes: 'Softer light and a quieter face. Smoother skin, a background blurred like a render, and it drifts on the colour of the clothes.',
    photos: [shot('second-seedream-man1', 'A narrow-faced man, by Seedream 5.5'), shot('second-seedream-woman', 'A round-faced woman, by Seedream 5.5'), shot('second-seedream-man2', 'A square-faced man, by Seedream 5.5')],
  },
  {
    name: 'FLUX 3.1',
    id: 'blackforestlabs/flux-3.1/text-to-image',
    price: '$0.03 listed (fal gives no estimate)',
    blind: '2nd, 2nd and last',
    kept: false,
    verdict: 'Out',
    notes: 'It marks the skin hardest and overdoes it: shine, redness, stern faces, people ten years older than asked. We liked none of the three.',
    photos: [shot('second-flux-man1', 'A narrow-faced man, by FLUX 3.1'), shot('second-flux-woman', 'A round-faced woman, by FLUX 3.1'), shot('second-flux-man2', 'A square-faced man, by FLUX 3.1')],
  },
];

const section = (title, ...body) => h('section', { class: 'panel lab-sec' }, h('h2', null, title), body);
const link = (label, href) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, label);

export function casting() {
  return h(
    'div',
    { class: 'lab' },
    pageHead({
      eyebrow: 'Your ad · The presenter',
      title: 'How the presenter’s photo is made',
      lede: 'A viewer judges the presenter in the first second, and every clip is filmed from one photo. This is what OpenAdStudio does so that photo looks like a person filmed on a phone, and the tests behind it. Every person on this page is generated.',
      actions: button('Back to Create', () => go('create'), { tone: 'sm' }),
    }),
    section(
      'What happens when you press “See the presenter”',
      h(
        'ol',
        { class: 'lab-steps' },
        h('li', null, h('strong', null, 'Four photos are made'), ', about $0.20 in all. A photo is the cheapest piece of an ad.'),
        h('li', null, h('strong', null, 'Two image models'), ' make two each: Nano Banana 2.1 and Seedream 5.5.'),
        h('li', null, h('strong', null, 'Two men and two women'), ', each a different person who fits your description: the same clothes, the same room.'),
        h('li', null, h('strong', null, 'Claude keeps one'), ': it looks at the four, whole and close on the face, and keeps the one that looks least generated. Its reason is shown beside the photo.'),
        h('li', null, h('strong', null, 'The other three stay'), ' on the Create page, and choosing one costs nothing. When the person kept is a woman and the voice was a man’s, or the other way round, the voice changes to the closest one that fits.')
      ),
      h('p', { class: 'fine' }, 'With your own voice the four are as you described them, men or women: your voice is never changed. “Other faces” makes four people not seen yet.')
    ),
    section(
      'Why four different people',
      h('p', null, 'The first casting asked the same description four times. It gave the same man four times: asking again changes the pose and the room, not the person.'),
      shots(shot('same-1', 'The first of four photos of the same description'), shot('same-2', 'The second: the same man'), shot('same-3', 'The third: the same man'), shot('same-4', 'The fourth: the same man')),
      h('p', { class: 'fine' }, 'One description asked four times of Nano Banana 2.1.'),
      h('p', null, 'So each candidate now gets a sentence of its own about the face, the build and the skin: “a long, narrow face with a prominent nose…”, “a round, full face…”. The same model then gives different people, and they look less generated: moles, stray hairs, uneven skin.'),
      shots(shot('second-nb21-man1', 'A narrow-faced man'), shot('second-nb21-woman', 'A round-faced woman'), shot('second-nb21-man2', 'A square-faced man')),
      h('p', { class: 'fine' }, 'The same model and the same description, with a sentence of its own for each person.')
    ),
    section(
      'First test: four models, the same two people',
      h('p', null, 'One description of a man and the same told of a woman, asked of four models in the same words, upright and about 2K. Then Claude ordered the photos of each person without knowing which model made which. Eight photos, $0.41.'),
      FIRST.map(model),
      h('p', null, 'Claude’s blind order and our eye did not agree: it put GPT Image first for the man, and we found it the most fake. Our eye decided. The two we liked for both people were Nano Banana 2.1 and Seedream 5.5.')
    ),
    section(
      'What the rankings say',
      h('p', null, 'The blind-vote arenas put GPT Image first, overall and for portraits; Nano Banana 3 was seventh four days after it came out. Those votes are for the picture people like best, and that rewards polish and expression: the very thing that reads as fake in an ad meant to look filmed on a phone. Comparisons on blogs name FLUX for skin texture and Seedream for the smoothest skin. None of them asks which person looks least generated, so they did not decide.'),
      h('p', { class: 'fine' }, link('LMArena, text to image', 'https://lmarena.ai/leaderboard/text-to-image'), ' · ', link('Artificial Analysis, text to image', 'https://artificialanalysis.ai/image/leaderboard/text-to-image'))
    ),
    section(
      'Second test: three models, three different people',
      h('p', null, 'The two we liked and FLUX 3.1, which the comparisons name for skin. Three people asked as the casting now asks them, each with a sentence of its own. Nine photos, about $0.40.'),
      SECOND.map(model)
    ),
    section(
      'What we decided',
      h(
        'ul',
        { class: 'lab-list' },
        h('li', null, 'Every casting is four photos: two by Nano Banana 2.1 and two by Seedream 5.5.'),
        h('li', null, 'Men and women, all different people, and Claude keeps the one that looks least generated.'),
        h('li', null, 'GPT Image 2.6, FLUX 3.1 and Nano Banana 3 are not used for the presenter.'),
        h('li', null, 'The model mattered less than we thought. What made the photos stop looking alike, and look more real, was describing a different person each time.')
      )
    ),
    section(
      'Test another model yourself',
      h('p', null, 'Models and prices change. A test like these costs a few cents a photo on your fal account, outside the bill of your ad.'),
      h(
        'ol',
        { class: 'lab-steps' },
        h('li', null, 'Work on a copy of your OpenAdStudio folder, never on the real one.'),
        h('li', null, 'Ask fal first what the model is called, what it takes and what a photo costs. Those questions are free.'),
        h('li', null, 'Ask every model the same descriptions, in the same words, at the same shape and size.'),
        h('li', null, 'Lay the photos side by side and look at them yourself, whole and close on the face. Then let Claude order them without knowing which model made which.'),
        h('li', null, 'Trust your eye over a ranking: the question is who looks filmed on a phone, not which picture is the prettiest.')
      )
    ),
    h('p', { class: 'fine lab-foot' }, 'Tested on 11 and 12 December 2026 with one description, a man in his early thirties in a home office. Prices are fal’s on those days.')
  );
}
