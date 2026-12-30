<h1 align="center">OpenAdStudio</h1>

<p align="center"><b>Your own AI, making video ads for TikTok, X and Pinterest, and running them.</b><br>
You watch each ad as a free 3D sketch before you pay to film it.</p>

<p align="center"><img src="https://raw.githubusercontent.com/Upload-Post/openadstudio/main/docs/img/sketch-to-film.webp" width="1128" alt="Four of our ads, each playing twice at once: on one side the 3D sketch with dolls, on the other the same second filmed with people. A line sweeps between them."></p>

<p align="center"><a href="#start">Start</a> · <a href="#run-it-from-claude-code-or-codex">Run it by talking</a> · <a href="https://github.com/Upload-Post/openadstudio/blob/main/docs/guide.md">The whole guide</a> · <a href="https://github.com/Upload-Post/openadstudio/blob/main/docs/server.md">Run it on a server</a></p>

- **You see it before you pay.** The whole scene plays first as a sketch: the pace, the camera, the captions, the joke. Your computer draws it for nothing, as many times as you like. Then it is filmed once, shot for shot.
- **It looks like a scene, not like an ad.** Two people, something odd said out loud, and your product as the answer.
- **It is judged by what you want.** Signups, sales or leads, never views. It says which ad to keep and which to turn off.
- **Your accounts, your yes.** Nothing is filmed, published or spent until you say yes to the amount: one by one, or once to a budget that your agent runs your ads in. Open source, with no subscription and no credits to buy.

## Ads like these

<p align="center"><img src="https://raw.githubusercontent.com/Upload-Post/openadstudio/main/docs/img/wall.webp" width="1128" alt="Ten of our ads: a dinner, a canoe, a wedding, a laundrette, a boat in Mallorca, Santa's workshop, a woman with her phone, and three animated ones."></p>

All of them are ads of our own, for [Upload-Post](https://www.upload-post.com), and were made with AI. Filming The Canoe cost $1.36, Who's Megan? $1.36 and Wedding Vows $1.28.

## Clicks lie

| Our own TikTok test | Clicks | Signups | Each signup |
| --- | ---: | ---: | ---: |
| The Canoe | **300** | 2 | €10.00 |
| Dinner | 138 | **29** | **€3.02** |

The Canoe had twice the clicks. Dinner brought the people. OpenAdStudio reads what each ad spent and brought, and says what to do with it:

<p align="center"><img src="https://raw.githubusercontent.com/Upload-Post/openadstudio/main/docs/img/improve.webp" width="964" alt="The Improve page: Dinner is your ad, nothing to change now. One line for each ad, with what a day brings, its clicks, its signups, what each one costs and what it spent."></p>

<sub>Read on 23 December 2026.</sub>

## How it works

| | | Who does it | What it costs |
| --- | --- | --- | --- |
| **1. Research** | Your business, your competitors, and the ads that keep running | Your Claude Code or Codex | Your own plan |
| **2. Write** | Three scenes, each built like an ad that already works | Your Claude Code or Codex | Your own plan |
| **3. Sketch** | The scene in 3D, designed from its script, with captions and a voice | Your Claude Code or Codex designs it, your computer draws it | Free |
| **4. Film** | The same scene with people who look and sound real | [fal](https://fal.ai), with your account | About $1.50 to $3 for 18 seconds |
| **5. Finish** | Captions on each word, your product, your logo | Your computer. On a server, your own AI edits it on yours | Free, as often as you like |
| **6. Launch** | Your ad on TikTok, X and Pinterest, each with its own budget | [Upload-Post](https://www.upload-post.com), with your account | The budget you say yes to |
| **7. Improve** | Which to keep, which to turn off, and what to try next | Your Claude Code or Codex, inside a budget you gave it. Without one, OpenAdStudio does the sums and you decide | Free |

It has no AI model of its own: on your computer it works with your Claude Code or Codex, and [on a server](#run-it-on-a-server) with [the AI you have](https://github.com/Upload-Post/openadstudio/blob/main/docs/guide.md#which-ai-you-can-use). [The guide](https://github.com/Upload-Post/openadstudio/blob/main/docs/guide.md) tells each step in full.

## Start

```bash
git clone https://github.com/Upload-Post/openadstudio.git
cd openadstudio
node bin/openadstudio.mjs
```

The panel opens in your browser, at `http://127.0.0.1:4520`. It listens on the loopback address only, needs a token created on every start, and gives its page to no browser it did not open itself: in another one, run the command again.

```bash
node bin/openadstudio.mjs --no-open   # start without opening a browser: it prints the address, good for one browser
node bin/openadstudio.mjs doctor      # which brains are installed and signed in
node bin/openadstudio.mjs stop        # stop the one that is running
```

`OPENADSTUDIO_PORT` changes the port. Only one OpenAdStudio runs on your data at a time: starting it again opens the one that is running. Under **Connections**, sign in to Upload-Post and fal (OAuth in the browser, or an API key; `UPLOAD_POST_API_KEY` and `FAL_KEY` also work from the environment).

### What you need

- **Node.js 20 or newer.** There are no npm dependencies.
- **Claude Code**, installed and signed in (run `claude` once).
- **ffmpeg** with ffprobe, to make anything on the Create page (`brew install ffmpeg`, `winget install ffmpeg`, or your package manager). Research works without it. One built with `whisper` (ffmpeg 8 or newer, as Homebrew's) also hears what is said in the film, so the captions come in with each word: the first time you make a video OpenAdStudio downloads the free model that listens (148 MB, once). Without it the captions follow the times of the script.
- **Google Chrome**, optional, to draw the animation that shows your product in a video. OpenAdStudio opens one of its own that you never see, signed in nowhere. Without it that moment is drawn plainer.
- **HyperFrames 0.9.65**, optional, only for ads cut from your own video, to draw the graphics Claude writes for some shots: `npm i -g hyperframes@0.9.65`, then `npx hyperframes browser ensure` once. HyperFrames needs **Node 22 or newer**. Without it (or with another version) every shot is drawn the built-in way, and the page says so.

## Run it from Claude Code or Codex

Everything OpenAdStudio does can be done by talking to your own Claude Code or Codex. The page is then optional: open it when you want to look at the data.

In this folder it is ready: open `claude` or `codex` here and ask. The first time, each one asks whether you trust this project's `openadstudio` server. To have it in any folder:

```bash
claude mcp add --scope user openadstudio -- node /path/to/openadstudio/bin/openadstudio.mjs mcp
codex mcp add openadstudio -- node /path/to/openadstudio/bin/openadstudio.mjs mcp
```

Then say what you want, in your own words: "How are my ads doing?", "Turn off the ones that lose money", "Write three new scenes", "Film the one in the bakery", "Give the best one three more days", "Put Dinner on Pinterest too".

- **It starts OpenAdStudio by itself** when it is not running, and works on the same data as the page. You can use both at once.
- **What costs nothing is done at once**: research, writing, changing a scene, the second opinion, reading the results, preparing ads that stay paused, and turning ads off.
- **What costs money is asked to you**, by OpenAdStudio itself and with the most it can cost: filming, turning ads on, adding one, more days. So is publishing on your profile. You type the amount to say yes. If you are not there nothing is done, and the question waits on the page for half an hour. Each one, with your answer, is written in `approvals.jsonl`.
- **Or you let it run your ads.** Say "Run my ads". The first time it asks you for a budget: the most in all, the most on one day, and what a sale is worth to you. Inside it your agent works as an agency would: it writes down what it wants to find out, turns off what does not sell, gives the money to what does, writes and films the next one, and leaves you a line each time. It cannot go past the budget, you see each new video before anybody else does, and one button stops everything. [How it works](https://github.com/Upload-Post/openadstudio/blob/main/docs/guide.md#let-your-agent-run-your-ads).
- **Signing in** to fal and Upload-Post is done on the page, and so are the audiences. Your agent can put TikTok's pixel on your site: [what you want from your ads](https://github.com/Upload-Post/openadstudio/blob/main/docs/guide.md#what-you-want-from-your-ads).
- **It stays on** when you close the terminal, so your page and your ads go on being read. `node bin/openadstudio.mjs stop` stops it.

The question protects you from an agent that uses these tools. An agent you let run any command on your computer can do whatever you can, so do not leave one alone with that permission and your ad account connected.

## Run it on a server

The same OpenAdStudio can run on a server of yours, for you or for as many people as you like. Each one signs in with their own Upload-Post account and brings their own AI and their own fal account: Claude, ChatGPT, Codex, Gemini, Grok, Cursor, OpenClaw, Hermes, or any other that takes an MCP server. It can be called by itself when there is something to do in your ads. The videos are kept on its disk or in Cloudflare R2. [How to do it](https://github.com/Upload-Post/openadstudio/blob/main/docs/server.md), with Docker or Coolify.

## Tests

```bash
node --test
```

The tests that cut video use ffmpeg and are skipped without it; the HyperFrames render test runs only where the pinned version is installed. No test reaches the network or fal, and each one that writes uses its own temporary data folder.

## Not affiliated

OpenAdStudio is an independent open-source project by the team behind [Upload-Post](https://www.upload-post.com). It is not affiliated with or endorsed by Anthropic, OpenAI, fal, TikTok, X, Pinterest or Meta. Using Claude Code or Codex through OpenAdStudio is subject to your own account terms with their providers, and the ads you publish are subject to each platform's advertising policies, including the disclosure of AI-generated content.

## License

Copyright (c) 2026 Upload-Post. [GNU AGPL 3.0](https://github.com/Upload-Post/openadstudio/blob/main/LICENSE): use it for your ads, change it and run it on your own server for free. If you change it and let other people use it, over a network too, give them your source code under the same licence. What you make with it is yours. The font and the icons that come with it are listed in [assets/NOTICE.md](https://github.com/Upload-Post/openadstudio/blob/main/assets/NOTICE.md).
