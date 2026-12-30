# OpenAdStudio: notes for whoever changes the code

`README.md` explains the product to the person who uses it, `docs/guide.md` each step of it, `docs/server.md` how to run it for many people and `docs/web.md` how that version is built. This file has the rules that keep a change from costing somebody money twice or showing a video that is not the one they saw. "The owner" is the person whose ads they are.

## What it is

A Node panel with no dependencies (`node bin/openadstudio.mjs`, `http://127.0.0.1:4520`). The owner's own Claude Code or Codex is the brain: it researches, writes the scenes and changes them. The code does the arithmetic, the drawing, the cutting and every step that pays or publishes, and each of those asks the owner first, with the amount. fal films. Upload-Post publishes and runs the ads. Everything on the page can also be done by talking to an agent (`openadstudio mcp`).

There are two kinds of plan, and `script.mjs isActed(plan)` tells them apart: **filmed scenes** (`kind: "acted"`), which every new plan is, and ads **cut from pieces** (a presenter, voice takes, recordings, cards), which old plans are. Nothing may change what the second kind asks fal for.

The same code runs in three ways: the local panel, `openadstudio serve` on a server, and what draws the scenes for that server (`server/helper/`): on the computer of whoever uses it, in the folder of a piece of work, or in the workshop.

## The name

It was called OpenAds before. `bin/openads.mjs`, the `OPENADS_…` settings and a `~/.openads` folder go on working. Some things keep the old name for good, because money or saved work hangs from them: the names fal is asked by (`openads-<key>`), the keys that keep a campaign from being made twice, the `x-openads-…` headers and what the browser keeps. Never rename those.

## Run and test

- Node 20 or newer; `serve` needs 22.13. ffmpeg is needed to make videos and by many tests.
- `node --test`, with a scratch home: `HOME=/tmp/openadstudio-home node --test`. `test/web-whole.test.mjs` makes an ad from end to end with stand-in services in under a minute.
- `node scripts/try-web.mjs` starts the whole web version on this computer with made-up services: nothing is paid or published.
- `node scripts/month.mjs` is a month of ads in a world that is made up whole, with a clock that runs, buyers it says nothing of, and your own Claude Code, or chance, running the ads.
- To try real services, copy the data folder (`~/.openadstudio`) and point `OPENADSTUDIO_HOME` at the copy. Never experiment on the real one.

## Where things are

- Plans, with no disk and no network: `server/script.mjs` (filmed scenes), `server/creative.mjs` (cut from pieces), `server/stage.mjs` (the 3D sketch), `server/finish.mjs` (captions, cards and sound over a film), `server/decide.mjs` (which ad to keep and which to turn off), `server/check.mjs` (what a plan may not say or do).
- Disk, fal and ffmpeg: `server/studio.mjs`, `server/shoot.mjs`, `server/fal.mjs`, `server/files.mjs`.
- Ads: `server/launch.mjs` and `server/results.mjs` (TikTok), `server/elsewhere.mjs`, `server/x-ads.mjs`, `server/pinterest-ads.mjs`, all through `server/uploadpost.mjs`.
- Agents: `server/mcp.mjs`, `server/agent.mjs`, `server/asks.mjs` (the owner's yes). What the brain is told: `agent/`.
- An agent that runs the ads by itself: `server/budget.mjs` (what may still be spent), `server/notebook.mjs` (its memory) and `server/visit.mjs` (what it is told) have no disk and no network; `server/days.mjs` (numbers by day) and `server/agency.mjs` have. How it is told to work: `agent/guides/agency.md`.
- The web version: `server/cloud/` (sign-in, one process a person, the door for agents), `server/cloud/folder.mjs` (each piece of work as a folder with its instructions, for an agent that has nothing of ours), `server/helper/` (the program that comes in that folder when scenes have to be drawn) and `server/workshop/` (off at app.openadstudio.com: a program that draws and cuts on the machine of whoever runs a server of their own).
- The cut of a film by the person's agent: `server/cut.mjs` (what it is given, what is taken of it), told in `agent/tasks/cut-films.md`.
- What calls somebody's agent when there is something to do: `server/wake.mjs` (when, and with what words: sums), `server/alarm.mjs` (the disk and the calls), `server/outside.mjs` (the way out to an address that somebody else wrote).
- The AIs people have, and the steps of each: `web/programs.js`. Where each may be gone back to when it signs in: `server/cloud/programs.mjs`.
- The page: `web/`, plain JavaScript with no build.

## Rules that matter

- **Pieces are named by their input.** A film, a voice or a picture is stored under a hash of what fal was asked (`takeKey`, `jobKey`). Change that input, the order of its keys or a default, and everybody pays again for what they have. `test/keys.test.mjs` and `test/script.test.mjs` pin them: if one fails, fix the code and not the fixture. A new field is written only when it is there.
- **When the cut draws the same plan differently, bump the `v` of `versionKey` or `filmKey`.** Every video is then due once, for nothing. Do not bump it for a new field.
- **The ledger only grows.** Every payment goes through `recordPaid` at the moment it is paid.
- **A job that may have been paid is never asked twice.** It is read from where it was left (`attempts.json`). An answer that could not be read is not a refusal.
- **Drafts never pay.** `produce({ draft: true })` must not open fal.
- **Nothing is paid, published or turned on without the owner's yes to the exact amount.** The price is worked out again right before acting, and another amount is another question. Everything made on an ad network starts paused. Turning an ad off asks nothing.
- **The yes never passes through the agent.** The panel words and prices the question (`asks.mjs`). A new action that costs money needs the same.
- **A budget is a yes to amounts, and no agent goes past it.** Inside one the agent acts without asking (`agency.mjs insideBudget`), and it is priced and checked as a question would be. What is on its way counts as spent, and what TikTok or fal has not told yet counts whole. Only the owner gives one, raises it, or starts again what was stopped. `node scripts/month.mjs --who chance` tries to get past it for a month: run it after any change to `budget.mjs`, `days.mjs` or `launch.mjs`.
- **What to do with the ads is the agent's to decide, and ours only to carry out.** With a budget, `decide.mjs` is one more opinion. A new rule of ours about when an ad is good is told to the agent (`agent/guides/agency.md`), never done in its place.
- **What the brain writes is untrusted**, and so is what a page, a competitor's ad or an agent says. It is coerced when it is read. A plan may only claim what is in `business.json` or in the owner's own recordings.
- **The brain designs the sketch from its script, and the code only draws it.** What a scene needs and no kind of ours shows (foils in somebody's hair, a belt with its knot) it makes out of plain shapes: `made`, `wears` and `poses` in `stage.mjs`, told in `agent/guides/films.md`. It is data and never code, so anybody's agent may write it, and `stageNotes` tells it what of it is not drawn. A scene there was is drawn to the last point as before: it may be paid for.
- **On the web a film is cut by the person's own agent**, with its own tools and on its person's computer: never by a program of ours, and never on our server. The owner's rule. We give it the film, what is heard in it and what has to be so; how it is cut and drawn is its own. What we do with its video is measure it, say what we see and keep it (`docs/web.md`, "Who cuts the film"). `finish.mjs` draws the free draft of a sketch, and the finish of the local panel.
- **ffmpeg and ffprobe open only the kinds of file taken here** (`media.mjs KINDS`), by what is in them: none that names other files. They are started by `media.mjs` alone, and each file goes after an `-i`, which is where it is held to that.
- **The local panel gives its page, and with it the token, to a browser that `openadstudio` opened** and to nobody else on that computer (`security.mjs createDoor`). Its address goes to the browser through a file (`instance.mjs openBrowser`), never as an argument, which every user of the computer can read. Agents go by `panel.json`.
- **Characters are not customers.** They never claim what they earned with the product, nor carry a customer's name or words (`agent/guides/truth-films.md`).
- **A finished film is never deleted**, and what runs as an ad keeps its own copy of its video.
- **An ad that ran goes again as it ran, and only by its name.** A campaign goes on looking for what it was made to look for, so the best ad needs a new one to look for sales. `launch.mjs ranBefore` gives the ones whose copy is kept, apart from the videos of the plan (`launchState().ran`), with the words, the page and the audiences left out they had. `fileToGive` says which file a name means.
- **A competitor's ad is a structure to learn from.** Never its words, pictures, music, people or brand.
- **One panel per data folder, one business open at a time.** Never write `'default'` as a workspace.
- **When the page gets a step or a state, `server/agent.mjs` gets it too**, or an agent stops where the page goes on.
- **An ad that TikTok turned down goes in again as another ad.** Why is kept with it (`ad.refused`), only other words, another page or another video make it go in again, and what it had spent still counts (`launch.replaced`, `launch.mjs everyAd`).
- **We never run anybody's AI, nor use their subscription from here.** We knock, and it works in its own place. What it has to do is saved in it by its person (`wake.mjs STANDING`): a call only says why, and never carries what is in a business.
- **Raise `SERVES` in `server/index.mjs` and `NEEDS` in `web/core.js` together** when the page starts to need something the server did not give before.
- **The page is simple.** Few, plain words, and one thing to do now.

## The web version

`docs/web.md` is the contract: read it before you change any of that, and change it with the code.

- `config.mjs cloud()` and `helping()` tell the three ways apart. Without their variables nothing of the local panel changes.
- The server runs no model and starts no program. Each person's process runs with Node's `--permission` over their own folder. Where somebody has a workshop on a server of their own, it is another container and holds no sign-in: never bring the two together.
- An address that a person or an agent wrote is only gone to through `outside.mjs`.
- Who asks comes from the session, the agent's token or the ticket, never from what a request says.
- A big file is asked for with `files.mjs kept(file)`, not `existsSync`: it may be in a bucket.
- Ads that came with a business (`brought`) are read and turned off, never turned on nor given money: whatever does goes through `launch.mjs notFromHere`.
- What the page shows of a video is what its ad takes, the cover too (`studio.mjs stillFile`), and a yes is to those very files.
- A route that an agent may call has to be let in (`routes.mjs AGENTS`), a file that a task writes too (`jobs.mjs WRITES`).
- **Nothing is installed on anybody's computer.** What an agent has to do there is told in the brief of its folder, with lines that work as they are, and it does it with its own tools. The one program of ours that goes there draws the sketch (`cloud/program.mjs`), as plain files of this copy, so it is always of now. Think twice before you make it do anything else.
- A workshop may have been left behind: when a job changes in a way that it does not know, raise `jobs.mjs LEAST_HELPER`.

## Tests are sealed

A test that touches the disk sets `OPENADSTUDIO_HOME` to a new temporary folder before it imports any server module, deletes `FAL_KEY` and `UPLOAD_POST_API_KEY`, and replaces `fetch` with one that throws. No test reaches the network, fal or a real data folder. Every name, account and number in a test is made up.
