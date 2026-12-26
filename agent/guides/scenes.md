## Scenes you compose

OpenAdStudio draws every shot from the plan's fields, the same way for every ad. A shot may instead be drawn by a scene you write: a page of HTML that HyperFrames turns into video. {{scenes}}

**When.** Write a scene to make a version look like its own ad, not by default. One or two per plan is usual: an opening that no built-in style draws the way the idea needs, a proof card, a closing card, a figure that deserves its own moment. Leave the rest to the built-in drawing, which is already in the house look. A scene never replaces the person: a shot that is the presenter's clip (`"kind": "presenter"`) takes none.

**Where it lives.** A scene is a folder `creative/scenes/<id>/` (the id is small letters, digits and dashes, at most 40) holding `index.html`, an optional `scene.json`, and any picture of its own. A shot or an opening uses it with `"scene": "<id>"`. Two versions may share a scene.

**The page.** One root, sized to the canvas, timed by OpenAdStudio:

```html
<div id="root" data-composition-id="main" data-start="0" data-duration="3" data-width="1080" data-height="1920">
  <div id="line" class="clip" data-start="0" data-duration="3"></div>
</div>
<script src="gsap.min.js"></script>
<script>
  const v = window.__hyperframes.getVariables();
  const tl = gsap.timeline({ paused: true });
  // ... tl.fromTo(...) built from v ...
  window.__timelines['main'] = tl;
</script>
```

- The root's `data-duration` is set to the shot's length for you, and anything that lasted to the root's end lasts to the new end. Time things from `v.seconds` and from the words' times, never from a fixed length.
- Animate with GSAP's `fromTo` on the one paused timeline, registered as `window.__timelines['main']`. Never `play()` it.
- Fonts: declare `@font-face` for `assets/fonts/Montserrat-ExtraBold.ttf` and `assets/fonts/Montserrat-SemiBold.ttf` (given) and use only those. Any other font is refused.
- Nothing from outside the folder: no `http`, no `//`, no file outside it, no `fetch`, no sound file (sounds go in `scene.json`). A scene that refers to the internet or to a file outside its folder is refused before it is drawn.

**What it is given.** `window.__hyperframes.getVariables()` answers: `seconds`, `fps` (24), `width` and `height` (1080 by 1920), `shot`, `opening` (true for an opening), `kind`, `person` (`full`, `corner`, `split` or null), the colours `field`, `ink` and `white`, `say`, `show`, `key`, `key_words`, `words` (each `{ text, start, end, key }` on the shot's clock), `name` and `address` of the business, `logo` (a file in the folder, or empty), `figure` and `unit` (the number of the line on screen and its word), the proof's `quote`, `by`, `source`, `stars`, `label`, the card's `title` and `line`, an opening's `kicker`, `ask`, `answer`, `before`, `product`, the recording's `band` (`{ file, top, width, height, seconds, from, arrives, mark }`, or null), `room`, `safe` (the clear area) and `notice` (the box of the AI line). Files put in the folder before it is drawn: `gsap.min.js`, the two fonts, `assets/logo.<ext>` when there is a logo, and `assets/band.mp4` on a shot that shows a recording: the recording already framed by the camera, with its highlighter, from `band.top` down (play it with `<video src="assets/band.mp4" muted playsinline class="clip" ...>`).

Everything about the variables is on this page: OpenAdStudio fills them in before the page is drawn, so the page declares nothing for them (no `data-composition-variables`, no schema, no default values) and only reads `getVariables()`, or binds an element with `data-var-text="say"`. HyperFrames' check notes that such a binding "is not declared in data-composition-variables" and "will keep the authored fallback": that note does not apply here, as OpenAdStudio gives every variable when it draws, and the binding shows the value. HyperFrames' own documentation is not in the workspace, and you can read and search only inside the workspace: do not look for it.

Show these values; never type a number, a name or a quote into the page. A scene that shows a number or a quote that is not in its variables is not used.

**`scene.json`** (all optional): `{ "room": { "x": 120, "y": 760, "w": 300, "h": 300, "shape": "round" }, "band": { "x": 0, "y": 640, "w": 1080, "h": 1280 }, "events": [{ "at": 0.4, "kind": "pop" }], "surface": "field" }`. `room` is where OpenAdStudio lays the person's clip, in canvas pixels, and is required on a shot where the person is seen (`person` is not null); keep your text out of it. `band` is where you show the recording, from y 400 down. `events` are the sounds you want, on the shot's clock: `whoosh` (a move), `tick` (a mark lands), `pop` (a word or a figure appears), `key` (typing), `rise` (a count). `surface` is what lies under the AI line: `field`, `ink` or `picture`.

**What it is held to**, on its frames, before it is used. A scene that fails any of these is not used: that shot is drawn the built-in way and the reason is written beside the draft.

- Everything that must be read inside x 120 to 960 and y 269 to 1480 (the app's caption and buttons are outside it), the whole line and not only where it starts: a centred line is as wide as its words, and a word that does not fit runs past the edge. Backgrounds may fill the canvas. The simplest way to keep to it is one box for all the text, at the look's margin (x 136 to 944) and under the AI line (which takes y 276 to about 350):

  ```css
  .text { position: absolute; left: 136px; top: 360px; width: 808px; height: 1120px; box-sizing: border-box; padding: 0; overflow-wrap: break-word; }
  ```

  Padding goes inside that width, never outside it. A finding that says "outside the part of the screen the app leaves clear" gives where the line was and how far past which edge: move it by that many pixels or make it narrower.
- The field (or the recording's `band`) runs down to y 1480, as the look's card does; the dark part starts there. A frame that leaves more than a tenth of the clear area (y 269 to 1480) black, or more than 60 % of it bare, for more than 1 s is refused: a card on the top half with black under it reads as unfinished. Fill the field with the words large, or show the `band` under them.
- Nothing written where the AI line is (`notice`, at the top left of the clear area), nor over the person's `room`.
- Letters at least 30 px tall. The look: ink `#111111` type on the field colour, ExtraBold for what is read, SemiBold for small print.
- Below y 1480 the app writes its white caption: keep that part dark.
- Words on the first frame of an opening: frame 0 carries the promise. Nothing else stray on it: a bar or a line that grows starts from nothing (`scaleX: 0`, or hidden until it starts), never as a dot or a sliver.
- Moving all the time: nothing still for more than 2 s, or for more than 1 s in the first 3 s of the ad.
- The words said: at least 40 % of the words of three letters or more of `words` appear on screen (OpenAdStudio draws no captions over a scene).
- No TikTok logo or interface, no fake buttons ("tap", "swipe", play icons).
- Its own words follow the rules the plan's lines follow, in any language: no ranking or absolute words, no promised result, no counted claim the business facts do not hold, no "swipe up", no competitor run down, nothing six words in a row from a competitor's ad.
- Where OpenAdStudio's ffmpeg cannot read text back, words written by code (`textContent`, `innerHTML`, a canvas, CSS `content`) cannot be checked, so a scene that writes them is not used: bind an element to a variable with `data-var-text="say"` instead.
- HyperFrames' own check (lint, layout, contrast) passes.
