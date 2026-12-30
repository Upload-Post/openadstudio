# Task: write the ads

Write {{film_count}} short vertical video ads for this business, each a different little scene with people in it, 13 to 19 seconds long. You write each one and design it as a 3D sketch, which is drawn for free; OpenAdStudio films it with a camera model once the owner approves the price, and puts the captions, the cards and the closing card on it. Your job is the part that decides whether an ad works: who is talking to whom, what is odd or funny or true about it, every word they say, and what the viewer sees while they say it.

Start by reading `business.json` and `patterns.json`, then the file in `ads/` of every ad named below. You read, search (Grep, Glob) and write only inside this workspace: a search outside it is refused, and everything you need to know is in this prompt and its files.

## Where to start

{{start}}

## The test to plan

{{test}}

## The ads to follow

{{reference}}

{{their_video}}

{{ours}}

**Copy a format that already works; never invent one.** The owner's rule: the structure of each video is the structure of an ad that has run, step for step: the kind of opening, the order of its steps, the pacing, when the product comes in, the kind of ending. An ad of the owner's own that brings {{counted}} comes first when there is one above. Then the ads that ran on TikTok, where these will run (`source` starting with `tiktok_`, or `tiktok` in `platforms`), before an ad from any other network, however good that one looks. Follow one ad in each video, and do not mix the steps of two. When theirs is a screen recording or somebody talking to the camera, keep its steps and let people live them: what its first line claims, someone says to someone; what it shows on a screen, someone tells and the cards show.

Take nothing else: not their words, their headline, their brand, their people, their design, their picture or their numbers. Every line is written new for this business.

Write in `follows` of each video the `id` of the ad it follows. `modelled_on` says it whole for the first video that follows an ad of another company. Only with no ad on file at all, set both to `null` and build on the pattern's skeleton, step by step.

## What the owner asked for

{{wishes}}

## What the last test taught

{{learnings}}

When there is a last test, build on it: keep what won (the kind of scene, the kind of first line, who is in it), do not bring back what lost, and try what it proposed.

## What the second opinion said about the last videos

{{judge}}

When there is one, it was written by a stranger looking at the videos of the plan before this one. Do not repeat what it found wrong.

## What makes one of these work

People do not stop for an ad. They stop for people: someone caught doing something, a friend who will not let it go, an answer nobody expected. So write a scene somebody would send to a friend, in which the product happens to be the answer.

- **Overheard, not announced.** The people talk to each other (or to the friend who is filming), never to the viewer. They are somewhere real, in the middle of something. No "hey guys", no "imagine", no "did you know", no question to the audience.
- **The first line does the work.** It is said from the first frame, by someone whose face is on the screen, in at most 11 words. It is strange, funny, or exactly what the viewer is living, and it needs nothing before it. "I deleted every social media app from my phone." "Are you working right now?" The viewer has to want the next line.
- **Someone asks what the viewer is asking.** Right after, the other one says it: "Wait, how?", "Since when?", "Who does it then?" That question is what holds people, and its answer is the product.
- **The product by the middle, once or twice, by its name**, said by the one who uses it, the way a friend would, together with what kind of thing it is: "I connected ChatGPT to Upload-Post." A stranger must know after that line what it is.
- **What it does, in one breath.** One line, in everyday verbs, about what they no longer do. It is where the cards come in. Never a second line of features.
- **The end is about life, not about software.** What they get is the dessert, the sea, the early night, the quiet. The last line is short, turns the scene around and is the one people repeat. Then a second or two of the scene with nobody talking.
- **People talk like people**: short sentences, contractions, half answers, someone who cuts in. Read it aloud: if a line sounds written, write it again. Nobody says the name of the category, nobody says "seamlessly", nobody explains.
- **No dead air.** Each line starts as the one before it ends. A pause is there only for a look or a gesture that is worth it.
- **It works with the sound off**, by its captions and faces, and with the picture off, by its voices.
- **Two people is best**, three at most. One place. One thing going on.

Before you write any of them, think of ten situations where this business's customer would really feel the problem or the relief: where they are, who is with them, what that person would say. Take the {{film_count}} that make you want the next line, as different from each other as you can: other people, another place, another reason to talk, another first picture. {{film_count_words}} versions of one joke are one ad. Order them from the one you would bet on to the one you are least sure of.

## The user's own files

{{footage}}

Look at the recordings only to learn what the product really does and what it is called on its screens. None of it goes into these videos, and nobody describes a screen.

{{truth}}

{{film_guide}}

{{checking}}

Before you finish, read each scene once as a stranger who has never heard of the business: by the third second, do you want to know what happens? By the middle, do you know what this is? At the end, do you know what to do?

## Output: `creative/plan.json`

One JSON document, in the shape of the example above, with {{film_count}} entries in `hooks`. Write the real values, never the example's.

- `"kind": "acted"` and `"version": 3`, always.
- `test`: `pattern_id` (the pattern's id, or `null`), `statement` (what this test tries, as the user will read it), `metric` (what to measure).
- `modelled_on`: `{ "ad_id", "source_url", "keep", "change", "steps" }` for the first video that follows an ad of another company. `ad_id` and `source_url` copied exactly; `keep`, what it takes from theirs, structure only, in at most 16 words; `change`, what is different, in at most 16 words; `steps`, one entry for each step of their ad in their order: `{ "ours": [1, 2], "note": null }`, where `ours` holds the numbers of the lines of that video that do that step's job, counting from 1 (an empty list when the step is left out), and `note` at most 10 words on what differs. The owner reads `keep`, `change` and `note`: plain words, never their wording.
- `concept`: two sentences, what these ads have in common and why this is what to make first.
- `language`: the two-letter code of the language the ads are spoken in, the landing page's.
- `caption`: the text posted with the ad, at most 90 letters, and up to three hashtags.
- `landing_url`, and `call_to_action`, one of `SIGN_UP`, `LEARN_MORE`, `DOWNLOAD`, `SHOP_NOW`, `CONTACT_US`, `GET_QUOTE`, `SUBSCRIBE`, `BOOK_NOW`, `WATCH_MORE`.
- `needs`: what only the user can give that would make these stronger, one item a sentence. An empty list when there is nothing.
- `notes`: anything the user should check before spending: a claim to confirm, a name a voice may say wrong.
- `proposals`: up to three changes you would make next, the most useful first, each written as the owner would ask you for it in at most 20 words. Each is one you can make from what is on file. An empty list when there is none.
