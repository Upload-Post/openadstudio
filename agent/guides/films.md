## How a video is written

Each entry of `hooks` is one video: a short scene with people in it, filmed whole in one go by a camera model. OpenAdStudio builds it in three steps, and you write what all three need:

1. **The script**: who is there, where, what they say and when, what they do.
2. **The sketch** (`stage`): the same scene as a small 3D drawing with simple dolls, a set and a camera. It is free, it is the preview the owner watches, and it is the one thing the camera model follows for framing, places, poses and times. It replaces the dolls with people who look real.
3. **The finish**: captions, cards and the closing card, drawn over the film for free, as many times as wanted.

Only the filming is paid, and every second is paid twice (the sketch it reads and the film it makes): {{film_price}}

### The script

- `id`: a short name for the idea, small letters and dashes ("quiet-phone"). {{used_ids}}
- `name`: what the owner calls it, two or three words ("The quiet phone"). `idea`: one sentence, what happens and why it stops a thumb.
- `follows`: the `id` of the ad whose structure this video copies: one on file in `ads/`, or one of the owner's own that ran. `null` only with none of either.
- `seconds`: a whole number. 13 to 19 is the aim; {{film_seconds}} is what can be filmed.
- `people`: everyone who talks or is seen. `id` (one small word, used everywhere else), `name` (how the directions call them: "The barber", "Ana"), `who` (one or two sentences: age, face, hair, skin, clothes with their colours, nothing in the hands unless it is on the stage), `voice` (how it sounds: "a low, dry baritone"). Someone only heard from behind the camera (a friend filming) has `"unseen": true` and is not on the stage. At most three people, and two is best. Adults only.
- `place`, `light`, `ambience`, `filmed`: where it is and what is behind them, the light, the quiet sound under the voices, and what kind of recording it looks like ("a phone propped against a glass, filmed by a friend").
- `accent`: how the country the ad runs in speaks ("British English", "Mexican Spanish"). Left out, English is American; say it always for Spanish and Portuguese, which differ from one country to another. It is the same for everyone in the video; `voice` never names another one.
- `lines`: what is said, in order. `who`, `say` (the exact words, in the language of the ad), `from` and `to` in seconds, `how` (one short direction for the voice and the face), `key` (one to three words of the line set in colour in the captions: at most one line in two).
- `action`: what is done and seen, `from`, `to` and `what`, one simple thing at a time: a look, a hand that goes up, someone who sits back. It has to be on the stage too.

`who`, `voice`, `place`, `light`, `ambience`, `filmed`, `accent`, `how` and `what` are read by the camera model, never by the viewer: write them in English whatever the language of the ad. Everything else is in the language of the ad or of the owner.

**Times.** People say about 4.8 syllables a second, so a line of 8 words takes about 2.2 seconds. The first line starts at 0. Each line starts 0.1 s after the one before ends; a pause is at most 0.7 s, and only when something happens in it (write it in `action`). After the last line leave 1.5 to 2.5 s for the end of the scene.

### The sketch: `stage`

Metres and seconds. `x` goes right, `y` up and `z` towards the viewer; the floor is `y` 0 and the middle of the set is `[0, 0, 0]`. `turn` is in degrees: 0 looks at the viewer, 90 at the right of the picture, -90 at the left, 180 away. Colours are `#RRGGBB`, the same as the clothes and the place in the script.

- `set`: `{ "kind": "room", "wall", "floor", "size": [wide, tall, deep] }`, or `{ "kind": "outside", "sky", "ground" }`, with `"water": true` for the sea or a pool.
- `people` (at most {{stage_people}}): `id` (the one in the script), `at` `[x, 0, z]`, `turn`, `pose` (`stand`, `sit`, `recline`), `seat` (how high they sit, 0.46 when left out), `skin`, `hair` (`short`, `curly`, `long`, `bun`, `bald`), `hair_color`, `beard` (`true`: it has the colour of the hair), `top`, `sleeves` (`short`, `long`), `bottom`, `legs` (`long`, `short`, `skirt` to the knee, `dress` to the ankle), `shoes` (a colour or `"bare"`), `hat` (a colour), `glasses` (`eyes`, `head`), `moves`. Standing, a head is 1.6 m up; sitting, 0.8 m over the seat. Two heads side by side need 0.55 m between them.
- `moves` of a person: `{ "from", "to", "do", ... }`. What a move does stays until another one changes it.
  - `look`, with `target`: someone's `id`, a thing's `id`, `"camera"`, `"down"`, `"away"` or a point `[x, y, z]`. Left out, people look at each other.
  - `reach`, with `hand` (`left`, `right`) and `target`: a point, a thing, or `"face"`, `"glasses"`, `"head"`, `"chest"`, `"hip"`, `"rest"`. An arm reaches 0.56 m from its shoulder and no further. A person's left hand is at the right of the picture when they face the viewer.
  - `take` (`hand`, `thing`) picks a thing up, `show` (`hand`, `thing`, `target`) holds it out to someone or to the camera, `put` (`hand`, `target`: where the thing stands on the set) lets it go, and it stays there.
  - `glasses`, with `target` `eyes`, `head` or `off`. `lean`, with `amount` in metres (0.12 is a lean, 0.3 a lot, less than 0 is back). `turn`, with `amount`: the new `turn`. `walk`, with `target` `[x, 0, z]`. `pose`, with `target`: sit down, stand up. `smile` and `brows`, with `amount` from 0 to 1. `nod`, `shake`.
- `things`: `kind`, `at`, `turn`, `size`, `color`, and an `id` when someone uses it or the camera goes to it. Kinds: {{stage_things}}. Each has its real size already; `size` is a number (1.2 is a fifth larger) or `[wide, tall, deep]` in metres. A `rod` has `from`, `to` and `thick`. `box`, `ball`, `cone`, `window`, `phone`, `picture` and `screen` are placed by their middle, everything else by the spot it stands on. `screen` on a phone, a laptop, a screen or a window is the colour it shines in. `"moves": [{ "from", "to", "at", "turn" }]` moves a thing, `"show": [from, to]` has it there only for that time.
- `camera`: one entry for each shot. `at` is when it starts. Without `over` it is a cut; with `over` the camera moves there and takes that many seconds. Point it at someone or something with `on` and `shot` ({{stage_shots}}, from the closest to the widest), and leave `angle` out: the camera then stands where three quarters of their face is seen, on the viewer's side, wherever they look. Give `angle` only when you want another side: 0 is in front of their chest, and the camera goes round them by that many degrees. `height` lifts it in metres (0.15 looks slightly down on a face), `closer` goes in (0.2 is a fifth closer), `aside` moves them off the middle (-0.2 to 0.2). For two people in one shot place it by hand: `"eye": [x, y, z]`, `"look": [x, y, z]`, `"lens": 40`; with that lens, 2.7 m away holds two people at most 1 m apart, and 3.3 m two people 1.3 m apart. Nearer than that, the sides of the picture cut their heads.
- `handheld`: 0 is a tripod, 0.6 a friend filming.

What works, whoever is in it:

- **One person and a friend who films**: the person at `[0, 0, 0]` with `turn` 0 looking at the camera, `close`, one slow move in on the strange line and one out for the end.
- **Two at a table**: `[-0.62, 0, 0]` with `turn` 90 and `[0.62, 0, 0]` with `turn` -90, both `sit`, a `table` of `[0.8, 0.76, 0.8]` between them. Cut to whoever talks, or to who listens when the face is the joke; one shot of both in the middle, from 3.3 m away (`"eye": [0, 1.3, 3.3]`, `"look": [0, 1.0, 0]`, `"lens": 40`).
- **Two side by side** (a sofa, a bench, a car, a counter): 0.6 to 0.8 m apart, turned 15 degrees towards each other. One shot by hand holds both; in it, people who look at each other are seen from the side. To see both faces, have them look at a point between the other one and the camera, as actors do (`z` 1 to 1.5), and give the lines that carry the joke a `close` shot of whoever says them.
- **One behind the other, both facing the viewer** (a barber, a colleague looking over a shoulder): see the example.

A cut every 2.5 to 5 seconds is enough, on the start of a line. Whoever talks is seen talking, except a line that is funnier on the face of who hears it. Mouths stay in the upper 58% of the picture: the captions and the cards go under it, and the shots `face`, `close` and `medium` already leave that room.

### What the camera model does well, and what it does not

It does people talking, faces that react, sitting, leaning, looking up, a hand that lifts a pair of glasses, wind, water, light. Ask for no more than one of these at a time. It does badly: things passed from hand to hand, typing, eating, pouring, running, crowds, a mirror with a reflection in it, letters of any kind. Never ask for a readable screen, a logo, a sign or the product's interface: the product is shown by the cards.

### The finish

- `cards`: what the product does, on the picture while a line names it. `title` (the product, at most 24 letters) and two to four `items`: `on` (the word of a line that names it, copied: the card comes in as it is said, so give each one a word of its own), `title` (one word when it can be, at most 10 letters: with a longer one the cards stop standing side by side and become a plain list), `line` (one or two short words, “sent”, “Post views”). The first card is read as one sentence, so its `line` starts in lower case: “Video posted”. Each network is a card of its own. OpenAdStudio animates them by what they are about: a video or a post opens into the icons of the networks it went to, a card with a network's name is that network's icon, replies are a bubble, stats a line that climbs, DMs a paper plane, a booking a calendar, a payment a card. `networks`, on the first card when it is of a video or a post (no other card opens into icons), says which: any of `tiktok`, `instagram`, `youtube`, `linkedin`, `x`, `facebook`, `threads`, `pinterest`, `bluesky`, `reddit`, `telegram`, `discord`, and only ones the business really posts to; left out, the ones it names in `business.json`. They take the place of the captions, so use them on one line, the one that says what the product does. The last of them needs a second to be read: say two or three words more after its word (they are written too: “No scrolling.”), or leave 0.6 s before the next line. Leave `cards` out when nothing is worth a card.
- `end`: the closing card, two seconds. `title` and `second`, two short lines that answer each other (at most 16 letters each: "Less scrolling." "More living."), `button` (what to do, at most 22 letters: "Start free") and `url` (the address people type). The logo and the colour are the business's own: OpenAdStudio puts them there.
- `"caption": false` on a line leaves it without captions. `edit` is for changes the owner or the second opinion asks for: `pause` (the longest silence kept between two lines, 0.3 s when left out; a pause the script itself asks for, 0.5 s or more between two lines, stays whatever it says), `tail` (how long the last picture stays, 1.6 s), `end` (how long the closing card stays, 2 s; 1.5 to 4), `cuts` (`[[from, to]]`, stretches left out of the video, a pause of the script among them), `"zoom": false`. OpenAdStudio already takes the dead air out.
- **`cuts` are in seconds of the film as it was shot**, not of the finished video: with a silence gone, the two are not the same. The checks of a made video say which second of the film each stretch of it is; a second you read anywhere else (the second opinion, a check, a frame sheet) is of the finished video, so turn it into the film's first.
- `look`, at the top of the plan and not inside a video: `{ "field": "#RRGGBB" }` is the colour of the cards and the closing card, only when somebody asks for another one. Left out, it is the business's own. A grey is not taken.
- `disclose`, beside it: `true` writes “made with AI” on the picture from start to end, only when the owner asks for it.

### One whole video, as an example

It is for a business that does not exist, a booking page for barbers called Slotly. Copy its shape and its care. Never its words, its people, its place or its joke.

```json
{
  "kind": "acted",
  "version": 3,
  "generated_at": "{{today}}T12:00:00Z",
  "test": { "pattern_id": null, "statement": "A customer notices the phone never rings and asks why", "metric": "{{Wanted}} and what each one costs" },
  "modelled_on": null,
  "concept": "A man in a barber's chair notices that the phone never rings. The barber answers without looking up.",
  "language": "en",
  "hooks": [
    {
      "id": "quiet-phone",
      "name": "The quiet phone",
      "idea": "A customer is bothered by a phone that never rings. The barber has stopped answering it for good.",
      "follows": null,
      "seconds": 15,
      "people": [
        { "id": "client", "name": "The customer", "who": "Black man aged 45, round face, short greying hair, clean shaven, curious eyes, a plain black barber's cape over his shoulders.", "voice": "a warm, nosy baritone" },
        { "id": "barber", "name": "The barber", "who": "Woman aged 32, light olive skin, dark hair tied up in a bun, rolled sleeves, plain rust-red shirt, calm and dry.", "voice": "a low, unhurried alto" }
      ],
      "place": "A small neighbourhood barber shop on a weekday morning, seen from where the mirror hangs. Behind them a wooden shelf with bottles, a tall window onto a quiet street, one framed picture.",
      "light": "Soft daylight from the window on the left, one warm lamp.",
      "ambience": "a faint street and the snip of scissors",
      "filmed": "It looks like a phone left standing against the mirror, a real moment nobody staged.",
      "lines": [
        { "who": "client", "say": "Your phone hasn't rung once.", "from": 0, "to": 1.6, "how": "suspicious, looking around for it", "key": "hasn't rung once" },
        { "who": "barber", "say": "It doesn't need to anymore.", "from": 1.7, "to": 3.1, "how": "flat, still cutting" },
        { "who": "client", "say": "So who books the haircuts?", "from": 3.2, "to": 4.7, "how": "honestly confused" },
        { "who": "barber", "say": "They do. On Slotly.", "from": 4.8, "to": 6.3, "how": "as if it were obvious", "key": "Slotly" },
        { "who": "barber", "say": "They pick an hour, and I pick up the scissors.", "from": 6.5, "to": 8.9, "how": "quick and light" },
        { "who": "client", "say": "And what do you do with all that quiet?", "from": 9, "to": 10.9, "how": "leaning into it, delighted" },
        { "who": "barber", "say": "I had plans for it.", "from": 11.6, "to": 12.8, "how": "deadpan, looking straight at him in the mirror", "key": "plans" }
      ],
      "action": [
        { "from": 0, "to": 11, "what": "The barber keeps trimming at the side of his head with small, sure movements." },
        { "from": 10.9, "to": 11.6, "what": "Her hands stop in the air. She looks up at him in the mirror." },
        { "from": 12.8, "to": 15, "what": "He understands, presses his lips together and looks straight ahead in silence. She goes back to cutting with a tiny smile." }
      ],
      "stage": {
        "set": { "kind": "room", "wall": "#DCD3C4", "floor": "#6B5646", "size": [4.6, 2.8, 4.4] },
        "people": [
          {
            "id": "client", "at": [-0.12, 0, 0.35], "turn": 0, "pose": "sit", "seat": 0.5,
            "skin": "#7A4E36", "hair": "short", "hair_color": "#55504C", "top": "#1D2027", "sleeves": "long", "bottom": "#1D2027",
            "moves": [
              { "from": 0, "to": 0, "do": "look", "target": "camera" },
              { "from": 0.4, "to": 0.9, "do": "look", "target": "away" },
              { "from": 1.6, "to": 2.1, "do": "look", "target": "camera" },
              { "from": 3, "to": 3.5, "do": "brows", "amount": 1 },
              { "from": 8.9, "to": 9.5, "do": "smile", "amount": 1 },
              { "from": 12.8, "to": 13.4, "do": "smile", "amount": 0 }
            ]
          },
          {
            "id": "barber", "at": [0.2, 0, -0.18], "turn": -8, "pose": "stand",
            "skin": "#DDAE86", "hair": "bun", "hair_color": "#2B1D18", "top": "#A8492F", "sleeves": "short", "bottom": "#2A2D35",
            "moves": [
              { "from": 0, "to": 0, "do": "look", "target": "client" },
              { "from": 0, "to": 0, "do": "reach", "hand": "left", "target": [0.1, 1.38, 0.3] },
              { "from": 0, "to": 0, "do": "reach", "hand": "right", "target": [-0.22, 1.47, 0.24] },
              { "from": 4.7, "to": 5.1, "do": "look", "target": "camera" },
              { "from": 6.3, "to": 6.8, "do": "look", "target": "client" },
              { "from": 10.9, "to": 11.4, "do": "look", "target": "camera" },
              { "from": 13.4, "to": 13.9, "do": "look", "target": "client" },
              { "from": 13.4, "to": 14.2, "do": "smile", "amount": 0.7 }
            ]
          }
        ],
        "things": [
          { "id": "chair", "kind": "chair", "at": [-0.12, 0, 0.32], "size": [0.6, 1, 0.56], "color": "#5B1F22" },
          { "kind": "shelf", "at": [1.25, 0, -1.95], "size": [1.1, 1.9, 0.3] },
          { "kind": "window", "at": [-1.1, 1.65, -2.17], "size": [1.3, 1.5, 0.06], "screen": "#DCEBF5", "color": "#F6F1E6" },
          { "kind": "lamp", "at": [2, 0, -1.4], "size": 1.1 },
          { "kind": "picture", "at": [0.2, 1.9, -2.17], "size": [0.5, 0.6, 0.03], "color": "#40645A" }
        ],
        "camera": [
          { "at": 0, "eye": [0.05, 1.5, 2.25], "look": [0.05, 1.3, 0], "lens": 40 },
          { "at": 4.8, "on": "barber", "shot": "close", "angle": 4 },
          { "at": 9, "on": "client", "shot": "close", "angle": 6 },
          { "at": 11, "eye": [0.05, 1.5, 2.25], "look": [0.05, 1.3, 0], "lens": 40 },
          { "at": 13, "over": 1.8, "eye": [0.02, 1.46, 1.75], "look": [0.02, 1.32, 0], "lens": 40 }
        ],
        "handheld": 0.3
      },
      "cards": { "title": "Slotly", "items": [
        { "on": "pick an hour", "title": "They pick an hour", "line": "On your own page" },
        { "on": "pick up", "title": "You just cut", "line": "No calls to take" }
      ] },
      "end": { "title": "Fewer calls.", "second": "More haircuts.", "button": "Start free", "url": "slotly.example" }
    }
  ],
  "caption": "The phone stopped ringing. The chair is still full. Slotly takes the bookings.",
  "landing_url": "https://slotly.example/",
  "call_to_action": "SIGN_UP",
  "needs": [],
  "notes": [],
  "proposals": []
}
```
