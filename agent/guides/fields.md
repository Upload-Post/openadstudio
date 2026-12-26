## What each field of the plan does

This is the shape of `creative/plan.json`, field by field. OpenAdStudio draws exactly what these fields say: a field it does not know is ignored, and one it cannot build falls back to the plain drawing, with a note in the preview.

### How an opening can look

Each entry of `hooks` is one version. `say` is its line, `show` the words on screen when the opening shows words, `format` the format it is in (below). Its look:

- **Result** (`"lead": "b1"`, with a presenter): the result large over the recording of that shot, its number counting up, then the presenter saying the line. For a number the product shows. Without a presenter, `"over": "b1"` says the line over that recording instead (a **screen** opening).
- **Ask** (`"style": "ask"`): the question and its answer together from the first frame. At the top, the question in a chat bubble, already whole; under it, the real answer: the result shot's recording on the line that answers, its figure already lit, or, when no recording shows it, `answer` on a card with its figure large. For a product that answers a question: the default then. `ask` is the question in the owner's words (at most 8 words and about 40 letters, so it holds in two lines; 48 at most), `answer` the figure and what it counts (at most 28, from the recording or the business facts, never made up; when the result shot's recording shows its figure, that lit line is drawn instead, so make them the same figure), `kicker` an optional small line above (at most 28). The result shot uses its recording here only when its `show` has the figure. When it comes right after, it goes on from the opening, its figure still lit, so let its line say what the figure means or what comes next. `say` is the payoff, not the question again: what the viewer gets ("Your best post, found by one prompt."). Said by the voice: no clip of the person.
- **Typed** (`"style": "typed"`): the question whole in a chat box from the first frame (typed in half a second), then the answer pops up large. For a question people really type. `ask` is what is typed (at most 70 characters), `answer` what pops (at most 28: the figure, usually the `show` of the result shot), `kicker` a small line above (at most 28, like "Ask Claude:"). Said by the voice: no clip of the person.
- **Card** (`"style": "card"`): words alone, large, slammed in one by one as the voice says them. For the problem in the viewer's own words. `show` is the words (at most 5), `kicker` an optional small line above, `key` the words of `show` set in the box. Make `say` start with the words of `show`, in the same order: a card shows each word as it is said, so a line that says other words first leaves the card standing on one word. Said by the voice.
- **Compare** (`"style": "compare"`): "the old way", one to three short lines of what the viewer does today, each struck out as it is said, then "with" and your product's name. `before` holds those lines (at most 32 characters each, no brand, no figure); `say` is the new way. The recording of the result rises under it only when the result shot is not the first shot after the openings; otherwise the opening ends on the product's name and the result shot follows at once.
- **Split** (`"style": "split"`, needs a presenter): the person on top, the recording below, at the same time. For a person and proof together. `with` names the shot whose recording is shown (the result shot when left out). A split draws no `show`: the line said is its caption, and the figure of the recording it shows is marked. Put the number in the line, or open another way.
- **Face** (nothing set, with a presenter): the presenter says the line to the camera, full screen. For the owner's own face, or a line that needs a person to say it.
- **A review first** (format `review`): a card whose `show` is three to five words copied in a row, exactly, from the `quote` of the plan's proof shot, in quotation marks (`"\"Super easy to set up\""`), with `kicker` naming who said it and where ("Truong N., on G2", at most 28). The proof shot with the whole quote, its author and its source comes later in the same ad. OpenAdStudio checks that the words are in the quote and that the kicker names its author or its source.
- `scene` (any opening or shot): a scene you composed draws it instead (see "Scenes you compose").
- `"off": true` keeps a version in the plan without making it.

### The camera of a recording shot

A shot (`beats`) with `"visual": { "kind": "footage", "file": ..., "from": ..., "to": ... }` shows one range of one recording, in seconds. The recording fills a band across the lower part of the screen, under the words. The camera moves through it: it opens on a wide view, moves in to a close one as the line goes on, and drifts so nothing stands still. You tell it where to look, in fractions of the recording (`x` and `y` the top-left corner, `w` and `h` the size):

- `focus` is what must be read: the sentence of the answer, the number, the field being typed in. Start it just left of where the text starts. Keep it to the few lines that matter, not the whole window: OpenAdStudio frames text at 42 px, so a small focus fills the band and a whole page leaves most of it dim and empty.
- `wide` is the view it opens on: the context that proves it is real (the question asked, the name of the tool at work, the step that says the product was used). Left out, it is worked out from `focus`.
- `then` is a second thing to read, with `on`, a word of the line: the camera arrives there as that word is said.
- `mark` is the figure (or button, or line) to highlight, with `on`, the word that names it: a highlighter draws itself over it on that word, snapped to its ink.
- `key` (on any line) is the phrase of the line set in a box in the captions, up to 30 characters, words of the line in their order. Left out, the first figure of the line is boxed. One key phrase a line.

A recording never plays slower than it was recorded, and at most twice as fast. Choose a range about as long as the line (a line of 10 words is about 4 seconds) in a stretch where something happens: a range shorter than its line holds its last frame while the camera goes on moving, which is fine when that frame is the result. Played more than 1.15 times as fast, the video says so on screen. End the range on the result, not on a loading state.

Letters must reach 30 px on the phone screen, 42 when the shot is about reading them. The view the camera stops on is spread across the readable part of the screen, 808 px wide, so the letters come out at about `letters` x 808 / (`w` x the recording's width), where `letters` is the recording's own letter height (`screen.letters` in `footage/index.json`). A recording 1920 wide with letters of 30 px reads at 42 px with a `w` of 0.3, and at 30 px with a `w` of 0.42. The preview prints the real figure for every view: trust it. When the text cannot reach 30 px even close up, say in `needs` what to record again (zoomed in, at phone width).

### Words, and how many

- Openings: at most 9 words each, sayable in three seconds; `show` at most 5 words.
- Shots: four to six, the close included, each with one line of at most 16 words, one idea a shot. A recording shot lasts at most 8 seconds. `show` on a shot is its label, at most 4 words; on a result shot, the result itself with its number ("1,922 views, 41 saves"), which is retyped large and counts up.
- The whole ad is 15 to 30 seconds (20 to 26 is the aim): 40 to 60 words in all, opening included. A viewer follows about 2.5 words a second.
- Every shot has a `role`, the one job it does: `result`, `how` (what the viewer does to get it), `setup`, `proof` or `offer` (the close).

### A shot of proof

`"visual": { "kind": "proof", ... }`, said in at most 8 words, so it is over in three seconds.

- A review: `quote` copied word for word from `business.json` (at most 160 characters; pick a passage that fits rather than shortening it into other words), `by` who said it, as published (the entry's `author`), `source` where and when it was published (at most 70: "G2 review, Mar 2026"; on the business's own page, that page: "upload-post.com/reviews, Jul 2025"). `stars` (1 to 5) only when that source shows a rating.
- A figure: `figure` as its source states it (at most 16: "100,000+"), `label` what it counts (at most 48), `source` where it was counted.

### The close

The last shot: `"visual": { "kind": "card", "title": "the business name", "line": "the offer, at most 7 words", "url": "example.com", "logo": "a logo image from the footage, or null" }`. Its line says the next step and the offer in at most 9 words, with an offer `business.json` documents (a free plan, a trial, a price) and where to go: "Start free at example.com". Said by the presenter (`"close": true` in `presenter`), the card's `line` is not shown, so the offer has to be in the words said.

### The person

- `presenter.look`: two or three sentences describing one person and the room. `presenter.frame`: `"waist"` for a generated presenter seen waist up with both hands in frame. `presenter.close`: the close is said to the camera. `presenter.corner`: the person stays on screen in a round window over every shot (a clip for every line, the dearest choice), drawn only when the owner chose it. `"corner": true` on one recording or picture shot: the window over that shot alone (one clip).
- `motion` (on an opening the person says, and on the close): how the person moves, in at most 400 characters. Tie each gesture to an exact word, keep gestures upward and sideways, never counting on fingers, and give one camera move: "Talking straight to the phone camera. On 'your posts', lean toward the lens and raise the right index finger. The camera holds a medium shot, then slowly pushes in on 'did best'."
- `voice.name`: the voice of every line. `voice.engine` and `voice.ref` (the owner's voice made on their Mac) and `voice.own` are set by the owner on the page alone: never write or change them. `music.prompt`: one sentence for the music model. `look.field`: the colour of the ad.
