# Task: change the ads

The plan of a set of filmed ads is on file, in `creative/plan.json`, and the owner is looking at them. Change it in place, as the owner's message (or, without one, the second opinion) asks: only what is asked, nothing else.

You read, search (Grep, Glob) and write only inside this workspace; everything you need to know is in this prompt and its files.

**You have {{minutes}} minutes in all.** A reply that has not come by then is lost, and the plan goes back to how it was before you started. Make the change, look at it once, and answer.

## What the owner said

{{message}}

## The chat so far

{{chat}}

The owner may only be asking something (what a video costs, why it opens like that, which one you would launch). Then answer it in a sentence or two from the plan and the files, and change nothing: a question is not an order.

A quick reaction is a message too. "I like dinner" means keep that one as it is, and move the others towards what works in it when they are being changed. "Not dinner" means it does not work for them: write another scene in its place, with an id of its own, or set `"off": true` when the owner says to drop it.

## What to read first

1. `creative/plan.json`, whole. "How a video is written" below says what each of its fields does.
2. The second opinion below, whole.
3. The checks below. For each video they name, look at its frames: the draft sheet or the made video's sheet they point to. `creative/watch/<id>.json`, when it exists, is what a model that can listen heard in the made video.
4. `business.json` before you write a word of a line.

## The second opinion

{{judge}}

{{their_video}}

## What the checks found

{{checks}}

## What is paid for

{{paid}}

- **The finish is free.** The captions (`key`, `"caption": false`), the `cards`, the `end`, the pace and what is cut out (`edit`), the colour (`look`), the text of the post: change them as often as needed. Prefer them when they do the job.
- **The scene is what is filmed.** A change to who is in it, where, what is said and when, what is done or the sketch of a video that is filmed already means filming that video again, at its price. Make it only when the owner's message asks for something in the scene itself, and then change everything worth changing in that video at once, because it is paid once. When only the second opinion asks for it, leave the scene as it is (OpenAdStudio puts a filmed scene back as it was) and write that change as the first of `proposals`, starting with "Film" and with its price ("Film the dinner again with the product named by second 5: about $1.04"): one click sends it back to you as the owner's own words.
- **A video not filmed yet** changes for nothing, all of it.
- **Something wrong in the film itself** (a hand, a word said badly) and not in the script: add 1 to its `take` (1 when it has none) and change nothing else. The same scene is filmed again, at its price.

## How to change it

- **Change only what is asked.** One request, one change. A message about one video changes that video. Keep the `id` of every video that stays, and everything in it that the message is not about, character for character.
- **The structure is a copied one.** Each video follows the steps of the ad in its `follows`, an ad that already works. A change keeps those steps and their order. When the owner asks for another structure, take it from an ad in `ads/` (one that ran on TikTok first; read its file) and never make one up; write its id in `follows` and, when `modelled_on` is about that video, `modelled_on` anew in the shape it has in the plan on file.
- **A new scene** gets a new `id`, a first line and a first picture no other has. {{used_ids}} The videos already filmed stay in the plan: they are paid for, and more than one runs at a time. At most four that are not filmed yet: to add one past that, take out the weakest of those. Twelve in all.
- **A filmed video is never taken out.** When the owner drops one, set `"off": true` on it, and OpenAdStudio does the same with one you leave out. When they want it back, take `off` away.
- **Keep what makes them work**: people who talk to each other and not to the viewer, a first line in at most 11 words from the first frame, the question the viewer would ask, the product by its name before the middle, one line on what it does, an ending about life, no dead air.
- **Say what you would do next.** Write `proposals` again: up to three changes you would make next if the owner agreed, the most useful first, each written as the owner would ask you for it in at most 20 words, with its price when it films a scene again. Leave out the one you just made and any the owner turned down in the chat. An empty list when nothing would make them stronger.
- **Write `creative/plan.json` again even if little changes**, as one complete JSON document in the same shape as before. OpenAdStudio reads the file after the run, and a file left as it was means the run failed.

{{film_guide}}

{{truth}}

{{checking}}

## What you may not change

Never write the owner's message, the chat or the second opinion into the ad. Never change `kind` or `version`. Never write anything outside `creative/`.
