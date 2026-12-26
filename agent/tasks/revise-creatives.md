# Task: change the plan

The plan of an ad is on file, in `creative/plan.json`, and the owner is looking at its versions. Change it in place, as the owner's message (or, without one, the second opinion) asks: only what is asked, nothing else. Everything a change leaves alone stays paid for: a line with the same words keeps its voice take, a version whose picture and words do not change keeps its video. A new plan written from nothing would make the owner pay for all of it again.

You read, search (Grep, Glob) and write only inside this workspace; everything you need to know is in this prompt and its files.

**You have {{minutes}} minutes in all.** A reply that has not come by then is lost, and the plan goes back to how it was before you started. Make the change, look at it once, and answer: one draft round of the versions you changed is usually enough.

## What the owner said

{{message}}

## The chat so far

{{chat}}

The owner may only be asking something (what a version costs, why you chose a voice, what a word means, which one you would launch). Then answer it in a sentence or two from the plan and the files, and change nothing: a question is not an order.

A quick reaction is a message too. "I like h2" means keep h2 as it is, and when other versions are being changed, move them toward what works in it. "Not h3" means h3 does not work for them: change how it opens (another format, another first picture: see "How an opening can look" below), or take it out of the test with `"off": true` when the owner says to drop it.

## What to read first

1. `creative/plan.json`, whole. "What each field of the plan does" below says what each of its fields draws.
2. The second opinion below, whole, and `creative/judge.json` if you need its scores.
3. The checks below. For each version they name, look at its frames: the draft sheet or the made video's sheet they point to. `creative/watch/<hook>.json`, when it exists, is what a model that can listen heard in the made video.
4. `business.json` before you write a word of a line, and `footage/index.json` with its contact sheets before you change a recording shot.

## The second opinion

{{judge}}

{{their_video}}

## What the checks found

{{checks}}

## The formats

{{formats}}

## How to change it

- **Keep what is paid for.** Keep `presenter.look`, `presenter.frame`, `voice.name` and `music` exactly as they are, unless the owner's message asks to change them. Keep the `id` of every opening that stays. Keep the words of every line that does not need to change, character for character: a voice take is keyed on its words. OpenAdStudio puts back `version`, `takes` and `formats` after you, `modelled_on` too unless the owner's message asks to follow another ad, and without a message from the owner the look, the voice and the music: changing them does nothing.
- **Change only what is asked.** One request, one change. A message about one version changes that version; a message about the whole ad (shorter, another close, other music) changes the shared shots. Change a line's words only when the words are the problem.
- **What is paid for already.** These pieces of the plan on file are on disk; anything else is not made yet. Say a piece is kept or reused only when it is on this list:

{{paid}}

- **The structure is a copied one.** The plan follows the steps of the ad in `modelled_on`, an ad that already works. A change keeps those steps and their order. When the owner asks for another structure, take it from an ad in `ads/` (one that ran on TikTok first; read its file) and never make one up. Then rebuild the shared shots and the openings on that ad's steps, in their order, keeping every line and recording range that still fits, and write `modelled_on` anew in the shape it has in the plan on file: `ad_id` and `source_url` copied exactly from the ad's file, `keep` (what you copied, structure only), `change` (what is different), and `steps` with one entry for each step of theirs (`ours`: "opening" or shot numbers from 1, `note`). When `patterns.json` has a pattern that names that ad in `seen_in`, write its test into `test` (`pattern_id`, and the `statement` and `metric` of its entry in `hypotheses`). Take nothing else of theirs: no words, names, brand or pictures.
- **An ad without a presenter.** When the owner asks for no presenter (nobody on screen), take `presenter` out of the plan, give every shot that showed the person a recording, a card or proof of its own with the voice over it, and write any opening that needs a face in a format that does not. Keep the words and the voice. When they ask for one back, write `presenter` with a `look` and give the person the opening and the close.
- **What costs money.** A new or changed line said by the voice is a new voice take (a few cents). {{clip_price}} A new presenter look is a new photo and every clip again. A new music prompt is a new track. Changing how a version opens to `ask`, `typed`, `card` or `compare` costs nothing but a new cut when the voice already says its line; when the presenter said that line on camera until now, the voice needs a take of it first (a few cents). Changing what is on screen, the camera, a scene, the colour or the order of shots costs nothing but a new cut. Prefer the free change when it does the job. OpenAdStudio works out the price of the change itself and shows it beside your reply, so say only whether it costs money and for what.
- **When the product answers a question, open on the question and its answer.** A version that "does not stop the thumb" or "says nothing in the first seconds" is usually fixed by `"style": "ask"`: the question in a bubble over the real answer, its figure lit from the first frame. Keep its `say` when it already says the payoff, write `ask` (the owner's question, at most 8 words and about 40 letters, so it holds in two lines) and `answer` (the figure, from the recording or the business facts; when the result shot's recording shows its figure, that lit line is what is drawn, so make `answer` the same figure). For example, a result opening that says "Your best Instagram post, found by one Claude prompt." becomes `{ "id": "h1", "format": "ask", "style": "ask", "say": "Your best Instagram post, found by one Claude prompt.", "ask": "Which Instagram post did best?", "answer": "41 saves, 18 shares" }`: the same line, so the same voice take when the voice already said it.
- **Setup is waiting.** All setup shots together (connecting, signing in, settings, a permission dialog, waiting, whatever their role, a `how` shot about connecting, pasting an address or approving tools included) stay under about 6 seconds of the ad: one connect shot of about 3 s at most (about 6 words) and one approval of about 2 s. Asking the product the question is not setup: it belongs with the result.
- **Keep every promise.** An opening that says "why", "how" or a number of tips is paid off by a later shot that says or shows it, read from the recording or the facts. Otherwise take the word out of the opening. An ad about which post did best names it the way the recording's answer does, by its date ("your Oct 8 reel"): "your top reel" is any reel.
- **The person's window costs a clip a line, and is off unless the owner asks.** `"corner": true` in `presenter` puts the person over every shot and can triple a version's price. When the owner asks for the person "in the corner", put `"corner": true` on the one short shot where the face adds something, not on the presenter, unless they ask for it everywhere. Say in `notes` and in your reply what it costs in dollars. A version over $1 to make is a problem: make it cheaper, or say in `notes` what it costs and why.
- **Proof.** An ad with a review on file shows one short shot of it, quoted word for word with who said it and where (a named customer's review on the business's own page counts; say where). Quote one about what the ad shows: among entries of the same rank the one whose words share the ad's, and a clean one before one with spelling mistakes. A review of another feature is left out. What is on file, best first:

{{proof}}

- **A new version** gets a new `id` (`h6`, `h7` and so on), a `format`, and a first frame no other version has. There are at most five versions in the test: to add one past that, set `"off": true` on the weakest.
- **Say what you would do next.** Write `proposals` again: up to three changes you would make next if the owner agreed, the most useful first, each written as the owner would ask you for it in at most 20 words, with its price when it adds something to pay. Leave out the one you just made and any the owner turned down in the chat. An empty list when nothing would make the ad stronger.
- **Write `creative/plan.json` again even if little changes**, as one complete JSON document in the same shape as before. OpenAdStudio reads the file after the run, and a file left as it was means the run failed.

{{fields}}

{{truth}}

{{scene_guide}}

{{checking}}

## What you may not change

Never write the owner's message, the chat or the second opinion into the ad. Never change `presenter.clip`, `presenter.photo`, `presenter.model`, `voice.own`, `voice.engine`, `voice.ref` or `takes`: those are the owner's choices on the page. Never write anything outside `creative/`.
