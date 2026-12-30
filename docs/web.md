# OpenAdStudio on the web: how it is built

The owner's decision (23 Dec 2026): OpenAdStudio goes online. Each person signs in with their own Upload-Post account, connects their own agent, and then their own fal. Their agent is the brain. Videos and sketches are kept in Cloudflare R2; whoever runs OpenAdStudio on a server of their own, or on their computer, may keep them in a folder instead.

And the one of 28 Dec 2026: that agent works as an ads agency would, inside a budget that is approved once ("An agent that runs the ads"); it is called when there is something to do, because no AI looks at anything by itself ("The alarm clock"); it may be any of the ones people have, on their computer or on the web ("Agents sign in"); and whoever runs a server of their own may have it draw and cut for the ones that have no computer ("The workshop").

And the one of 30 Dec 2026: nothing of ours is installed on anybody's computer. Their agent connects to one address, and each piece of work comes to it as a folder with its instructions, which it follows with its own tools ("The work in a folder").

This file is the contract between the parts. Whoever changes one of them reads it whole, keeps to the names and shapes written here, and changes this file when one of them has to change. Where it says nothing, choose the simplest thing that works. How to run it on a server is in `docs/server.md`.

## The three programs, one package

| Command | Where it runs | What it is |
| --- | --- | --- |
| `openadstudio` | one person's computer | The panel as it is today, for one person. Nothing about it changes. |
| `openadstudio serve` | a server (ours, or anybody's) | The web version: sign-in, one panel process a person, the door for agents, the store of files. |
| `openadstudio workshop` | beside the server, in a container of its own; it may not be there | Draws and cuts for the agents that have no computer to do it on. It holds nothing of anybody. |

On the computer of whoever uses the web version there is none of them. What has to be drawn there is drawn by a small program that comes with the work, in its folder, and goes with it.

`openadstudio import` is a command beside them, for whoever runs the server: it puts what somebody has on their computer into theirs ("Importing a folder").

Four rules hold everywhere:

1. **No server of ours thinks.** Everything that is decided or written is decided and written by the person's own agent, and none of ours is ever started, nor anybody's subscription used from here. `openadstudio serve` starts no program at all: no `claude`, no `codex`, no ffmpeg, no Chrome. What draws the scenes and the workshop ask no model either: the only one there is in them writes down the words that are heard in a film.
2. **Whatever pays or publishes is approved on the dashboard,** by the signed-in person, with the amount: one thing at a time, or a budget that they give there once. An agent can only ask, or stay inside it. No tool takes an approval as an argument, and in the web version no approval is typed in a terminal.
3. **The local panel behaves exactly as before.** Without the variables below, no path, name, key, price, text or file changes. The suite that was there passes, and `test/keys.test.mjs` with it. What did change there on purpose, and may not be taken for a fault, is under "What did change in the local panel", below.
4. **Nobody sees or touches what is somebody else's.** The person always comes from the session, the agent's token or the ticket, never from what a request says.

Zero npm dependencies, plain JavaScript, no build, as in the rest. `openadstudio serve` needs Node 22.13 or newer (it uses `--permission`); the panel, and what draws on somebody's computer, go on working with Node 20.

## What did change in the local panel

They were wrong there for the same reason as here, so they were put right in both, each with its test. Whoever changes one more thing there writes it here.

- **Films and fal.** A make asks fal for one more thing that is free, whose account this is (`check_account_status`). A job that fal holds in another account is refused in words, never paid again. A film whose address answers 403 is taken for gone only a week after it was made: before that the door was closed for a moment. New scenes leave in the plan the ones whose film fal still has, as they did with the filmed ones (`studio.mjs paidScenes`).
- **Letters and addresses.** Captions and cards in letters that are not Latin are measured, broken and drawn as those letters need (`server/letters.mjs`), so a film written in them is due again once, for nothing. An address of IPv6 has to be of the part that is reached from anywhere.
- **Money in the currency of the ad account** (`server/currency.mjs`): 20 a day is a test in euros and nothing in won. It is the budget the form opens with, its least and its most, what a signup may cost while nobody has said, and the most that can be said. In euros, dollars, pounds, Swiss francs, and the dollars of Canada and Australia, they are what they were. A budget typed as "30,000" is thirty thousand. New on file: `tiktok_accounts` and `tiktok_currency` in `settings.upload_post`, and in `conversion.json` the `currency` that `most` was said in.
- **Other settings are another launch.** Nothing that is on TikTok is changed from here. So a launch that has its campaign and is prepared again with another account, budget, country, page or text begins anew, and the one before goes to `launch/history/` (`launch.mjs madeOtherwise`). It used to go on with the first, and the page told of a budget TikTok did not have. One that stopped halfway has "Change the settings".
- **A yes is to the ads it was read on.** Right before money is agreed, dates and budgets are read again for clicks too, and so are the ads when some are on (`launch.mjs reread`). When TikTok says nothing of the ad group of one of them, nothing is turned on and no days are added: what is on file may be old. An ad group made in that very run is not asked for, because TikTok may take a moment to list it. A question that is open closes when other ads were prepared meanwhile, and the page reads how things stand whenever it is refused something.
- **And to the words and the page its question showed.** One more ad says and opens what was read, also when a try that was stopped had made it (`launch.mjs saysBeside`): those of the ad that is there while it can still be turned on, the plan's once it has to be made again. They go with the yes, and when what would be turned on or made says or opens anything else, nothing is done. The text of a public post is in its question whole, on the page and in the terminal.
- **The question says when an agent changed the site of the business** in the last 7 days, which one it was and which one it is, because a page of that site is not said to be somebody else's. What it was is kept out of an agent's reach, in `cloud.json` (`cloud/routes.mjs noteSite`). Changed on the page, nothing is said.
- **No ads are put away without asking their network, just before, how they stand** (`launch.mjs lookBefore`, `elsewhere.mjs sureThere`): from then on nobody sees them here, nor turns them off, and one may have been turned on in the network's own pages. So it goes for a new campaign, for "Run it again" and for another ad account, whoever asks. One that is on, or that will be by itself as soon as its review passes, is on in the file too, with its button, and nothing is put away. When the network does not say: ads made here that never ran, or whose days are over, are put away as always; any other ones stay, and the record says `unread: true`. The page then asks whoever it is to look there and say that they are off (`POST /api/launch/reset { looked: true }`, with `network` for the ones of X or Pinterest), so nobody is stuck. An agent cannot say it, and is never told that ads nobody could read spend nothing.
- **Where an ad leads** is said in a question with its site first, whole and apart from the rest of the address (`asks.mjs opens`), and with "which is not the site of this business" when it is another one. Of the address only the five usual `utm_` tags are left out. One with a user name or a password in it is refused (`workspace.mjs safeHttpUrl`); the business's site and the page of a plan that were on file with one go on without it. Letters that cannot be seen never reach a question (`agent.mjs short`).
- **How often they are asked.** Five questions wait at once for a business, no more. After a no on the page, the same thing for the same amount is not asked again for half an hour. A no from a terminal holds nothing back, because a terminal may say it with nobody there. Either way the agent is told in words (`asks.mjs mayAsk`).
- **Public posts.** One that was sent and never answered for may be public. That is said where it said that nothing was published (`launch.mjs maybePublic`), and how it ended is asked as soon as somebody looks (`settlePosts`). An ad is built on our own post alone, told by its number or its text, and never on another video that came up on the profile meanwhile.
- **Upload-Post.** Each call is signed with the token that is good right then, in a session of its own, and one that is refused for its token is renewed and asked again, once (`uploadpost.mjs`). A launch stops when another account is connected while it works.
- **Scenes.** The guide puts the camera further back for two people in one shot, and a head cut by the side of the picture is told before anything is paid (`stage.mjs cutHeads`, the check `sketch-head-aside`; never of a scene that is paid for). It also says how to write a beard and the words "made with AI". An id that Windows keeps for itself ("aux", "con") is read with a number after it, or that person's computer cannot write its files.
- **Research.** A pattern is asked for with at least one idea that follows it, because an ad is built on one. Two pages of one site (two apps in a store, two shops in a marketplace) are two competitors, or two businesses (`server/site.mjs`): the second took the place of the first.
- **Codex.** The doors of OpenAdStudio that are in its own settings (`openadstudio`, `openadstudio-web`, the `openadstudio-helper` there was until 30 Dec 2026, and the three with the names they had as OpenAds) are switched off one by one for a run of the panel (`engines/codex.mjs doorsIn`). Half an entry over one of another kind stopped Codex before it began. A run that ends without a word says the last line it wrote.
- **A file that another program holds for a moment** (a virus scanner, OneDrive) is asked for again for two seconds before anything is called a failure, and a folder that cannot be taken away never undoes what was made (`server/held.mjs`).

## Folders on the server

```
$OPENADSTUDIO_DATA/                    0700, default ~/.openadstudio-server
  server.json                     what the server keeps for itself: the client id at Upload-Post, when it was first started, the mark of its secret, the bucket that worked
  server.key                      only when OPENADSTUDIO_SECRET is not given: made once, 0600
  accounts/<person>.json          the gateway's own record of a person (below)
  people/<person>/                that person's OPENADSTUDIO_HOME, in today's format: settings.json, secrets.json, workspaces/, runs/, cache/
  people/<person>/panel.json      who is in that folder: their process, `{ socket, pid, token, started_at }`, or whoever writes in it meanwhile, `{ pid, held, at }` ("Importing a folder")
  people/<person>/panel.sock      the socket their process listens on while awake
  people/<person>/panel.log       what their process printed; over 1 MB it is put aside (panel.log.old) at the next start
  server.sock, health             the claim of the server that runs on this folder, and what /healthz writes
  people/<person>/alarm.json      where their agent is called, when it was and whether it came, with no address nor key ("The alarm clock")
  people/<person>/uploads/<run>/  what is being handed over, until it is accepted: files on their way (disk storage) and, in given/, the texts of the work
  people/<person>/open-uploads.json  the addresses of the bucket that go on taking a file after the work they were for (below, "Files that are kept")
  gone/<person>.json              somebody who was deleted, while the bucket is still looked at for files of theirs: until when, and nothing else
```

`<person>` is 12 lower-case hex characters made at random the first time somebody signs in. Never the email, nor anything derived from it.

## Settings of `openadstudio serve`

| Variable | Meaning |
| --- | --- |
| `OPENADSTUDIO_URL` | The public address, with no slash at the end. https, or http only on loopback. Required. |
| `OPENADSTUDIO_HOST`, `OPENADSTUDIO_PORT` | Where it listens: `127.0.0.1` and `4520` unless told. |
| `OPENADSTUDIO_DATA` | The folder above. |
| `OPENADSTUDIO_SECRET` | At least 32 bytes, base64 or hex. Every other key comes from it with HKDF-SHA256 (`info` below). |
| `OPENADSTUDIO_ALLOW` | Emails that may come in, separated by commas. Empty or not there: everybody. It does not start with one that is written and has no email in it, has something that is none, or has quotes around it: that would let everybody in, or keep somebody out without a word. |
| `OPENADSTUDIO_STORAGE` | `disk` (default) or `r2`. |
| `OPENADSTUDIO_R2_ENDPOINT`, `OPENADSTUDIO_R2_BUCKET`, `OPENADSTUDIO_R2_KEY_ID`, `OPENADSTUDIO_R2_SECRET`, `OPENADSTUDIO_R2_REGION` (`auto`) | The bucket. Any S3-compatible one works. |
| `OPENADSTUDIO_UPLOAD_POST_CLIENT` | The client id to sign in with at Upload-Post. Without it one is registered once and kept in `server.json`. |
| `OPENADSTUDIO_BEHIND_PROXY` | `1` when a proxy of ours is in front, `0` or nothing when there is none, and it does not start with anything else. With `1` the last entry of `X-Forwarded-For` says who is calling, and `CF-Connecting-IP` when that entry is an address of Cloudflare. |
| `OPENADSTUDIO_SITE` | The address of the landing. The sign-in page and the foot of the menu link to it; without one there is no link. Best on another host than this one (`example.com` beside `app.example.com`): what runs on a landing is not ours alone, and the session cookie is of this host only. |
| `OPENADSTUDIO_TERMS`, `OPENADSTUDIO_PRIVACY` | The addresses of the terms of whoever runs this server and of what they keep of people. The sign-in page links to them, each one only when it is there: the ones of openadstudio.com are of the server at app.openadstudio.com and of no other. |
| `OPENADSTUDIO_QUOTA_GB` | What each person may keep: 5 unless told. |
| `OPENADSTUDIO_SLEEP_AFTER` | Seconds with no request after which a person's process is put to sleep: 900 unless told. |
| `OPENADSTUDIO_AWAKE` | How many people can be awake at once. Without it, what the memory of the machine (or of its container) takes, at 80 MB a person. Of them, two are only for people with ads on, or a tenth when that is more, and never more than half. |
| `OPENADSTUDIO_WORKSHOP`, `OPENADSTUDIO_WORKSHOP_SECRET` | Where the workshop listens, inside our own network (`http://workshop:4530`), and what only it and the server know: 16 characters or more. Without the first there is no workshop, and only the agents of a computer can draw and cut. |

It refuses to start, saying why in one line, when something required is missing or cannot be used: also when the bucket does not give back what it took, unless that same bucket worked before.

One server a data folder: a second one waits 30 seconds for the first to leave and then refuses to start. Whoever deploys it has to stop the old one before the new one starts (in Coolify, "Consistent Container Names", which turns its rolling updates off), and to give it 30 seconds to close.

**The image** (`Dockerfile`, on Node 22, with "In a container" and "On Coolify" in `docs/server.md`). It copies `bin`, `server`, `agent`, `assets`, `web`, `package.json` and `LICENSE` by name, and `.dockerignore` lets nothing else near it: what the server starts to need from another folder goes in both. It runs as `node` (1000:1000) over files of root, keeps everything in `/data`, listens on `0.0.0.0:4520`, asks its own `/healthz` with Node because there is no curl in it, and starts Node with no shell in between, so `SIGTERM` reaches it, and with `--disable-sigusr1`, so no signal opens Node's debugger in it. `serve` and `import` also listen to that signal and do nothing, for whoever runs them without the image. It says nothing of `OPENADSTUDIO_URL`, the secret or the bucket: they are given as it starts, never as it is built. It was written with no Docker at hand, so `test/web-image.test.mjs` reads both files, makes the folder the image would have, and starts the server in it as the image does, with its settings and no program in reach.

Keys derived from the master with HKDF-SHA256, 32 bytes, empty salt, `info` =
`openadstudio/person/<person>` (secrets at rest of that person), `openadstudio/files/<person>` (signed addresses of files), `openadstudio/session`, `openadstudio/agent`, `openadstudio/ticket` (only to hash what is kept; never to encrypt), `openadstudio/carried` (seals what a browser carries of a sign-in that is halfway).

## The parts and their files

`server/cloud/` is the web server, `server/helper/` what draws the scenes, in a folder or in the workshop, `web/cloud/` the pages the gateway serves by itself. The parts were written apart, each against this file, and joined on 23 Dec 2026.

| Part | Files |
| --- | --- |
| **files** | `server/storage.mjs`, `server/files.mjs` (new); `server/studio.mjs`, `server/shoot.mjs`, `server/launch.mjs`, `server/uploadpost.mjs`, `server/fal.mjs`, `server/judge.mjs`, `server/watch.mjs`, `server/ours.mjs`, `server/theirs.mjs`, `server/results.mjs`, `server/posters.mjs`, `server/footage.mjs`, `server/brand.mjs`, `server/media.mjs`, `server/chrome.mjs`, `server/check.mjs`, `server/cards.mjs` |
| **gateway** | `server/cloud/gateway.mjs`, `store.mjs`, `people.mjs`, `signin.mjs`, `limits.mjs`, `person.mjs`, `team.mjs` (the people somebody lets in), `keys.mjs`, `pages.mjs` (the pages of `web/cloud/` and their policy); `import.mjs` (a whole folder put in by whoever runs the server); `bin/openadstudio.mjs`; `web/cloud/*`; `Dockerfile`, `.dockerignore`; `scripts/fake-services.mjs`, `scripts/fake-person.mjs` (a person's process that does as a test tells it), `scripts/try-web.mjs` (all of it on one computer, to look at) |
| **door** | `server/cloud/agent-auth.mjs`, `server/cloud/programs.mjs` (the agents that are known, and where each may be gone back to), `server/cloud/mcp-http.mjs`; `server/mcp.mjs`; `web/programs.js` and `web/views/agent.js` (the steps of each on the page) |
| **workshop** | `server/workshop/index.mjs` (the program), `server/workshop/worker.mjs` (one for each piece of work), `server/cloud/workshop.mjs` (how the server asks it), `server/helper/far.mjs` (files and pictures for an agent with no disk); `Dockerfile.workshop` |
| **alarm** | `server/wake.mjs` (when it is called and with what words: sums), `server/alarm.mjs` (the disk and the calls), `server/outside.mjs` (going to an address that somebody else gave); `web/views/alarm.js` |
| **agency** | `server/agency.mjs`, `server/budget.mjs`, `server/notebook.mjs`, `server/visit.mjs`, `server/days.mjs`, `server/clock.mjs`; `agent/guides/agency.md`; `web/views/agency.js` (below, "An agent that runs the ads") |
| **panel** | `server/config.mjs`, `server/security.mjs`, `server/index.mjs`, `server/runs.mjs`, `server/tasks.mjs`, `server/asks.mjs`, `server/agent.mjs`, `server/chat.mjs`, `server/oauth.mjs`, `server/connections.mjs`, `server/mcp-client.mjs`, `server/workspace.mjs`, `server/panel.mjs`, `server/instance.mjs`, `server/engines/*`; `server/cloud/jobs.mjs`, `server/cloud/routes.mjs` and `server/cloud/bring.mjs` (new: the work of an agent, the routes only the web version has, and a business that comes from their computer); `server/currency.mjs`, `server/site.mjs` and `server/held.mjs` (new, for both versions: what an amount means in a currency, whether two addresses are one business, and files another program holds) |
| **folder** | `server/cloud/folder.mjs` (what the folder of each work has in it, and what is taken of what comes back), `server/cloud/program.mjs` (the program that goes in it when something is drawn), `server/cut.mjs` (a film to cut), `server/plain.mjs` (texts in any encoding, and where a JSON file is wrong); `agent/*` (the texts), only where the web version needs other words |
| **drawing** | `server/helper/*`: `line.mjs` (its commands) and `index.mjs` (what each one does); `server/brought.mjs` (what of a business goes to the web, one list for both sides) |
| **page** | `web/index.html`, `web/app.js`, `web/core.js`, `web/parts.js`, `web/styles.css`, `web/views/*`; `scripts/shots-web.mjs` (pictures of every state of the page, with a stand-in of the server) |

Each part has tests of its own (`test/web-<part>*.test.mjs`), and the ones that were there before the web version stay as they were but for what changed on purpose: they are what holds rule 3.

## The two switches the code asks

`server/config.mjs` (panel):

```js
/** What this process is in the web version, or null in the local panel: { url, person }. From OPENADSTUDIO_CLOUD=1, OPENADSTUDIO_URL, OPENADSTUDIO_PERSON. */
export function cloud()
/** Whether this process is what draws for the web version (OPENADSTUDIO_HELPER=1, or `workshop`): it never pays, publishes or signs in. */
export const helping = () => ['1', 'workshop'].includes(process.env.OPENADSTUDIO_HELPER)
```

Both read the environment on every call, so tests can turn them on. In `cloud()`:

- `getSecret` never looks at the environment, and `secrets.json` holds only sealed values: `{ "<name>": "v1.<iv>.<tag>.<data>" }`, AES-256-GCM, base64url, key `OPENADSTUDIO_KEY` (base64url), additional data `<person>/<name>`. One that cannot be opened is as if it were not there, and is never overwritten by reading it.
- `videoTools()` says there is no ffmpeg without starting anything; `detectEngines()` answers `[]`; `findChrome()` null.
- A person's process starts no program at all: it runs under `--permission` with no `--allow-child-process` and no `--allow-worker`.
- It asks nothing of an address that a person, an agent or a page wrote: only of Upload-Post, fal and where fal keeps its files, the bucket, and the hosts of the stills of ads. There is one more: the site of a business, once its agent has looked at it, for its colours, its letters and its logo (`readBrand`). That takes only the ports 80 and 443, refuses the addresses of a private network however they are written, and connects to the very one it checked. With no ffmpeg there, the colours of the logo's own picture are not counted, only those of the pages.

## One process a person

`server/cloud/people.mjs` starts `server/cloud/person.mjs` with `node --permission --allow-fs-read=<the package> --allow-fs-read=<their folder> --allow-fs-write=<their folder> --no-experimental-sqlite --disable-sigusr1` (the last two when that Node knows them: `node:sqlite` opens files without heeding `--permission`, and the signal opens a debugger) and an environment of named values only: `OPENADSTUDIO_HOME` (their folder), `OPENADSTUDIO_CLOUD=1`, `OPENADSTUDIO_URL`, `OPENADSTUDIO_PERSON`, `OPENADSTUDIO_KEY`, `OPENADSTUDIO_FILES_KEY`, `OPENADSTUDIO_TOKEN` (made for this start), `OPENADSTUDIO_PRIVATE` (another one, for the private routes), the `OPENADSTUDIO_STORAGE` and `OPENADSTUDIO_R2_*` ones, `TZ=UTC`, and the addresses `OPENADSTUDIO_UPLOAD_POST_API`, `OPENADSTUDIO_UPLOAD_POST_MCP`, `OPENADSTUDIO_FAL_API`, `OPENADSTUDIO_FAL_MCP` when they are set, `OPENADSTUDIO_QUOTA_GB`, `OPENADSTUDIO_WORKSHOP=yes` when there is a workshop (never where it is, nor its secret), and `OPENADSTUDIO_SOCKET` when its socket is not in their folder.

- It claims the folder as `bin/openadstudio.mjs` does and listens on `panel.sock`, never on a port. `createApp({ port, token, socket: true })`. macOS takes 103 characters for the path of a socket: with a longer one the sockets go in a folder of the system's temporary one, 0700, and the process may write there.
- When the folder is held for something else (`instance.mjs holdPanel`), it does not start, and whoever came reads why in the place of the page: 503 with the words of whoever holds it, and again on the next request.
- One start however many requests ask at once. A start that fails is said to the person in words and tried again on the next request, no more than once every 5 seconds. One that had been well for longer than that and stops by itself is started again at once.
- `GET /api/panel` → `{ version, serves, pid, busy, wake_at, ads_on }`. `busy` while it must not be put to sleep: a run, a request that changes something, an ad being turned on, a sign-in half done, a token being renewed. `wake_at` (ISO, or null): when it wants to be woken with nobody there. While ads are on: 6 hours after the last reading. With ads that came from a computer and read as off: as they come, and 24 hours after they were last looked at, until they are put away or their days are over. While fal holds a film: in 5 minutes. While somebody's agent is at work: 35 minutes after it was last heard of, because somebody has to say that it went quiet. With addresses of the bucket that still take a file nobody waits for: when the last of them is over. When their agent has to be called: right then. With a workshop and something to finish: now. `ads_on`: whether they have ads that run or are about to, on any network.
- Asleep after 15 minutes with no request, only when not busy. The gateway keeps `wake_at` and `ads_on` in the account, and wakes them then. Woken by the clock, the process does what is due by itself: brings the films fal made (never asking for a new one), reads the numbers of ads that are on and how the ones that came from a computer stand, begins the finish of what is filmed and calls their agent.
- `SIGTERM` is "leave", not "stop": no new requests, nothing cancelled at fal, whatever is on its way out answered, then exit within 20 seconds. A film being made is found again on the next start. As it goes it says `{ wake_at, ads_on }` over its channel with the gateway, because what it finished while leaving may be a film to look for.
- When as many are awake as there is memory for, whoever has been still for longest is put to sleep to make room for one more; if everybody is at something, whoever came is told to try again in a minute (503). The last places are only for people with ads on: they have money going out, and have to get in to stop it whoever else is there. Ads made here count, and of the ones a business was brought with only those that the network said it has, read from here (`routes.mjs known`): of the others there is nothing but what a file says.
- What the gateway writes in an account with nobody asking (`wake_at`, `ads_on`, another email) is said in the log when it cannot be written, and nothing else happens: it is looked at again within half a minute. An error there would end the server for everybody. The same goes for when a browser or an agent was last here: on a full disk it is not written, and they come in.
- As it starts it asks Upload-Post, when nobody did in the last 6 hours, which email their sign-in answers now, and says `{ email, access }` over the same channel ("Who somebody is"). The server hears it once a start.

Requests from the gateway carry `x-openads-token: $OPENADSTUDIO_TOKEN`. Those to `/api/private/*` carry `x-openads-private: $OPENADSTUDIO_PRIVATE` too; the gateway drops any `x-openads-*` header that comes from outside (but `x-openads-business`, and `x-openads-token` after checking it) and answers 404 to `/api/private/*` itself.

Private routes of the person's process (panel):

| Route | Does |
| --- | --- |
| `PUT /api/private/grant` `{ email, plan, grant }` | Keeps the Upload-Post sign-in the gateway just made. `grant` is what `oauth.mjs` stores: `{ access_token, refresh_token, expires_at, issued_at, client_id, token, revocation }`. → `{ ok: true, empty }`. |
| `GET /api/private/empty` | `{ empty }`: whether that person has nothing here yet, no file with something in it in any business. |
| `GET /api/private/who` | `{ email, access }`: the email that the sign-in on file answers now, and the token that says so; `{ email: null }` when it cannot be used any more, 503 when Upload-Post does not answer. |
| `PUT /api/private/agents` `{ agents: [{ id, name, since, last, who? }], guests: [{ id, role }] }` | Who is in: the agents that are connected, which the page shows, and the people they let in. The tickets of anybody else are over when it answers, and so is the work when none is left. |
| `POST /api/private/due` | Does what `wake_at` was for. → `{ films, read, ticket, called }`: `ticket` is of a finish that has just begun, which the gateway takes to the workshop, and `called` why their agent was called, or null. |
| `POST /api/private/unfinished` | The workshop could not do that finish: it ends as failed. |
| `POST /api/private/leave` | Turns nothing off; signs out of Upload-Post and fal. For somebody who deletes their data. |

For its own half of the sign-in the gateway uses what is there already (panel); none of it keeps anything:

```js
// server/oauth.mjs
uploadPostOAuth.begin({ redirectUri, clientId = null })   // → { url, state, verifier, clientId, redirectUri, token, revocation }. With no clientId one is registered.
uploadPostOAuth.exchange(begun, code)                     // → the `grant` of PUT /api/private/grant
uploadPostOAuth.revoke(grant)                             // never fails
// server/connections.mjs
uploadPostWho(accessToken)                                // → { email, plan }; throws, with `status: 401` when the token is not taken
// server/index.mjs
leave(server)                                             // what SIGTERM does; resolved when the process may exit
```

`PUT /api/private/grant` keeps the new sign-in first and then revokes the one it takes the place of.

## The gateway

Its own store: one JSON file an account, all read into memory at start, written whole and atomically on each change (one gateway a data folder, so nobody else writes them). One that cannot be written whole, as on a full disk, is an error, and the one before stays:

```json
{ "id": "3f9c1a2b7d10", "email": "…", "created_at": "…", "last_at": "…", "wake_at": null, "ads_on": false, "blocked": false, "deleting": null,
  "sessions": [{ "hash": "…", "created_at": "…", "last_at": "…" }], "account_id": "…",
  "agents": [{ "id": "…", "client": "claude-code", "name": "Claude Code", "access": "<hash>", "access_ends": "…", "access_before": "<hash>", "access_before_ends": "…", "refresh": "<hash>", "refresh_ends": "…", "before": "<hash>", "before_ends": "…", "unused": false, "since": "…", "last_at": "…" }] }
```

Only hashes (SHA-256 with the `openadstudio/session` or `openadstudio/agent` key as HMAC) of what lets somebody in. `blocked` is of whoever runs the server; `deleting` says since when a person is being deleted, and with either nobody is let in as them, nor is their process started (`store.mjs isOpen`). `account_id` is the account at Upload-Post, only when `get_account_info` says it, which it does not yet ("Who somebody is").

| Route | Who | Does |
| --- | --- | --- |
| `GET /healthz` | anybody | 200 `ok` when the data folder can be written, 503 when not. |
| `GET /` | signed out | The page to sign in (`web/cloud/`): what OpenAdStudio is in one line and one button, "Sign in with Upload-Post". What comes after the `#` of the address never reaches the server, so the browser keeps it until they are back (`web/cloud/return.js`): whoever opens `<url>/#yes` signed out lands on the question. |
| `GET /`, `/api/*`, media | session | Passed on to the person's process. The page's token is the session's own (`HMAC(openadstudio/session, "page " + session)`: never what the account keeps of it), put in the page in place of the process's and swapped on the way in, so a process that slept never breaks an open page. The page's own files (`/app.js`, `/styles.css`, `/views/*`…) say nothing of anybody and are given by the gateway, with or without a session. |
| `GET /auth/upload-post`, `GET /auth/upload-post/callback` | anybody | The sign-in: authorization code with PKCE, one use, 60 minutes. What finishing it needs is carried by the browser that began it, sealed, in a cookie of its own (three at a time, one a tab): the server keeps no list of them, so nobody can fill one and push others out of it. Only for a browser that goes there, never as a picture or a page brought beforehand. **Whoever is signed in already goes straight to `next`**, with no sign-in begun, no cookie given and nothing of the session changed: the button of the landing leads here every time. `again=1` goes to Upload-Post all the same: to connect it again (Connections), or to come in as somebody else. A code that comes to a browser that did not begin is used up: its state is over here at once, and it is brought to Upload-Post with a proof that is not the one, which takes each code once. |
| `GET`, `POST /auth/new` | session | The way back to what somebody had under another email ("Who somebody is"), for who has nothing here: Connections links to it, and nobody is sent there on the way in. With something here, it goes on to the page. That nothing was found takes 6 seconds to say, whatever the email. |
| `POST /auth/sign-out` | session | Ends this session. → `{ ok: true }` |
| `POST /auth/sign-out-everywhere` | session | Ends every session of whoever is signed in, this one too, and every agent they connected, on their ads and on others' (`store.mjs allOut`). On the ads of somebody else it is the guest who goes out, never the owner. → `{ ok: true }` |
| `DELETE /auth/account` | session | Deletes everything of the person, after `POST /api/private/leave`. → `{ ok: true }`, or 503 `{ error }` when the bucket did not let go of every file: the account stays until it does. Meanwhile it says `deleting`, so one that is cut by a restart is gone on with at the next start. With a bucket, their part of it is emptied again for 24 hours after (`gone/`): an address given before goes on taking its file for a while. |
| `GET /oauth/client.json` | anybody | OpenAdStudio's own client document (for fal), when `OPENADSTUDIO_URL` is https. |
| `GET /oauth/fal/callback` | session | Passed on to the person's process, which began it. |
| `/.well-known/oauth-protected-resource`, `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-authorization-server`, `/oauth/register`, `/oauth/authorize`, `/oauth/token`, `/oauth/revoke` | door | Agents sign in (below). Any other `/.well-known/` address is a 404 in JSON, so a program goes on to the next place it looks in. |
| `POST /oauth/agents` `{ name }` | session (door) | Makes a key for an agent that cannot sign in. → `{ key, id, agents }`. The key is shown that once. It counts as a change of that person, as ending one does. |
| `DELETE /oauth/agents/<id>` | session (door) | Disconnects one agent, or ends one key, with the page's token in `x-openads-token` as any other change. → `{ agents: [{ id, name, since, last }] }`, the ones that are left. `last` is null for a key that nobody has used. What it was doing ends with it, and so do its tickets; what was being handed over at that moment is kept first. |
| `POST /mcp` | agent's token or key | The tools (below). `GET` and `DELETE` answer 405; opened in a browser, a page that says what it is. |
| `/helper/*` | ticket | Passed on to the person's process: the folder of a piece of work, what is handed over, and what draws ("Brain work done from outside"). |
| `GET`, `PUT /files/<signed>` | whoever has the address | Disk storage only: gives or takes one file (below). |

Session cookie: `__Host-openadstudio` (`openadstudio` over http on loopback), 32 random bytes, `Secure; HttpOnly; SameSite=Lax; Path=/`, 90 days from its last use and 180 from when it was made, however much it is used. What a request brings may take its time: whoever sent it is looked at again once it is all here. Every request that changes something needs the page's token and an `Origin` equal to `OPENADSTUDIO_URL`. Without a session `/api/*` answers 401 `{ error, signed_out: true }`.

How the door is mounted. `server/cloud/agent-auth.mjs` exports it, and it answers `/mcp` too:

```js
createDoor({ url, store, keys, sessionOf, signInFirst, callPerson, tellNow, log, renews, changes })   // → { handles(pathname), handle(req, res, url) }

store.all(), store.get(person)                 // accounts as above, live. Read them; change them only inside change()
store.change(person, (account) => { … })       // written to disk before it returns the account
keys.hash('agent', value)                      // what is kept of something that lets an agent in: HMAC-SHA256, hex. 'session' for the other key
sessionOf(req)                                 // { person, email, token, hash } of a signed-in browser, or null. `token` is the page's: what a form carries, and what is compared. `hash` is what is kept of its cookie: a code for an agent is good while the browser that said yes is in
signInFirst(req, res, url)                     // answers the page to sign in, which comes back to this same address
callPerson(person, method, path, body, { headers, signal, still, timeout })   // → { status, body, text } from their process, woken if it slept. A limit (429) or a start that failed (503) comes as an answer too, with `error` in words
tellNow(person)                                // their process knows who is in as it is written now, and ends what is of nobody any more, when this answers
log(req, person)                               // whose request this is, for its line in the log
renews(agent)                                  // counts one renewal of an agent's sign-in: the seconds to wait when it is one too many, or null
```

The gateway tells the person's process which agents there are (`PUT /api/private/agents`) when it wakes and when they change: the door only writes them in the account. It counts the refused tokens itself, by the 401 of an address that sent one, and everything else that comes to the door.

Limits, by the last hop's address when signed out and by person when signed in: 20 sign-ins started in 10 minutes, 20 refused agent tokens or tickets in 5 minutes, 300 reads, 60 changes, 120 calls to the workshop and 1,200 pieces of media a minute a person, 300 requests a minute to the door from an address that says no token, 300 a minute from an agent with one, 30 renewals of its sign-in in 10 minutes, 1 MB of JSON on `/mcp` and `/helper`, 64 KB on `/oauth`. 429 with `Retry-After`. The agents of a person are counted apart from their page, and wait when the page has used up what there is, never the other way round; what comes with a ticket is counted by that ticket. A ticket that nobody has said is good counts as a refused one of whoever sends it, until the person's process takes it: who knows whose it is and makes the rest up holds back nobody but themselves. Only what somebody opens or a program asks for is counted: a picture or a frame of `/auth/upload-post`, `/join/…` or the door in a page of anybody's is refused (403, by its `Sec-Fetch-Dest`), and what comes to `/helper/` with nothing that looks like a ticket is told that it is over; neither uses up the count of whoever looks at that page. A body that goes on to a person's process as it comes is cut when it stands still (it has to bring 16 KB every 20 seconds), and so is an answer that nobody reads for two minutes: meanwhile their process is held awake. What is too large is read to its end and answered 413, or whoever sends it sees the connection break and never reads why. `X-Forwarded-For` is believed only for its last entry, and only when `OPENADSTUDIO_BEHIND_PROXY=1`.

What goes on to a person's process is the method, the path, the body and these headers, by name: `accept`, `content-type`, `range`, `if-*`, `sec-fetch-*`, `user-agent` and `x-openads-business` from the page; `accept`, `content-type`, `user-agent`, `x-openads-ticket` and `x-openads-helper` of whoever has a ticket. Any other is dropped, and the `Host` it is given is always `localhost:80`.

Logs: one line a request with method, path without what is secret in it, status, time and the person's id. Never an email, a token, a ticket, words or a query.

`SIGTERM` closes it: no new requests, each person's process told to leave, 26 seconds at most. A program that starts it with a channel (`spawn` with `ipc`, as the tests and `scripts/try-web.mjs` do) also ends it by ending itself, however it ends: a test that is cut leaves no server behind.

### Who somebody is

After the code is exchanged, `get_account_info` with that new token says the email and the plan: the only proof there is. An account with that exact lower-case email is theirs, when the sign-in it holds still answers the same email. If the one on file answers another email, that person changed theirs: their record takes the new one, and whoever is signing in is a new person. Not on `OPENADSTUDIO_ALLOW`: a page that says OpenAdStudio is not open to everybody yet, and nothing is kept.

Emails are compared with A to Z in small letters and nothing else touched (`plainEmail`): other letters turn into these when they are made small, and somebody would come in as somebody else.

**When the sign-in on file cannot be used any more, nobody says whether they are the one of before:** an address goes to other hands when an account is deleted, somebody leaves a company or a domain ends. The business and the films are of that email and stay. What lets somebody in or pays ends before they come in (`signin.mjs handOver`): every session and agent, the sign-in to fal, the places in the ads of others and the people that were let in. So whoever ended OpenAdStudio at Upload-Post themselves connects fal and their agent again, and invites again. If Upload-Post says an `account_id` and it is the one on file, they are the same person and nothing ends. When it says none, nothing ends either for whoever connects again in a browser that is still signed in as that very person: it had all of it a moment before. A browser that is there as a guest is not that, nor one whose session is over.

**When the email of a record changes, whoever was in goes out** (`store.mjs changesHands`): every agent, and every session but the one of the browser that brought the new email. An account is given to somebody by changing its email, and whoever gave it would still be in. The people it let in or invited go out too, with their agents and what these were doing, because one of them may be another account of whoever gave it: the owner invites them again. fal stays, and so does its place in the ads of others. A sign-out everywhere takes no guest out: there the account stays with who had it. The one that ends up with no email, because another record has it, keeps its sessions: they are the only way back to it. Until it has one again it takes nothing of another record and invites nobody: that two emails are unknown does not make them the same.

Upload-Post says no number of an account, only its email, and people change theirs. So a person is followed in three ways, and in all of them it is Upload-Post that says it, through the sign-in they left here:

- **Their browser is still signed in here**: whoever comes back with an email that nobody has, or that has nothing under it, is the person of that session when their sign-in answers this new email.
- **Their process starts**: it says which email Upload-Post gives them now, and their record takes it, when nobody else has it. They sign in again.
- **Another browser, and nobody could say it before**: they come in as somebody new, and Connections links to `/auth/new` while there is nothing of theirs here. There they write the email they had; it is given back only when the sign-in left there answers the email they came in with, and what had just been made for them goes, only with nothing in it. The words, and the time they take, are the same for an email that is not here, for one of somebody else and when nobody can say.

A process is not believed when it says another email than the one on file: the server asks Upload-Post by itself, with the token of that sign-in, before anything is written or anybody is let in. It is asked only then, not at each start.

### The files of the page

The pages name `app.js`, `styles.css` and the others under `/v-<hash>/`, a hash of all the scripts and styles there are (`pages.mjs` `EDITION`), and the scripts import each other by relative addresses. Cloudflare rewrites our `no-cache` to four hours for the browser, so without it somebody went on with the page of before after an update. The plain addresses answer too.

Every page is sent with `security.mjs SECURITY_HEADERS`, or the same by hand at the door of the agents: no other site can frame it, open it and keep hold of its window (`Cross-Origin-Opener-Policy`), or run anything in it, and what no page uses is closed (`Permissions-Policy`): a page that starts to use one of those takes it out of `UNUSED`. The sign-ins leave and come back in the same tab. The address they come back to can be written by anybody, so the page says that something is connected only when the state says so.

### The people somebody lets in

`server/cloud/team.mjs`. Somebody can let others into their ads, under Connections. It is all in the record of whoever the ads are of (`team`): the email, what they may do, and who took it up. The session of a guest and the record of a guest's agent only say whose ads they are on (`at`), and each request looks the list up again, so taking somebody out is one write and holds at once. A request is looked at again when its body has come and when the process it is for is awake, because both take a while: whoever signed out, was taken out or was disconnected meanwhile changes nothing.

| Role | What they may do |
| --- | --- |
| `see` | Read everything, and read the numbers of the networks again. |
| `run` | That, the work that costs nothing, and turning ads off. What pays or publishes is a question to the owner, which waits a day instead of half an hour. |
| `approve` | That, and saying yes. It is paid with the owner's accounts, and `approvals.jsonl` keeps who said it (`who`). |

- `guestMay` is the list of what each may ask for. **A new route is closed to guests until it is written there.** Where accounts are connected, the account itself and the list of people are of the owner alone.
- It is looked at twice: in the gateway, before anything is passed on, and in the owner's process (`x-openads-guest`, which only the gateway writes). What depends on the body, a task that pays, is looked at in the process.
- The link (`/join/<token>`) lasts a week, works once and opens only for the invited email, which Upload-Post says. Only a hash of it is kept. A `GET` never takes it up: that is the button of our own page.
- The page's token is another one for each person whose ads a browser is on, so a page left open on some ads never changes others.
- With `OPENADSTUDIO_ALLOW`, whoever is on the list may let in somebody who is not. These see the ads they were invited to and have none of their own. Whoever is taken off it has none either, in the browser or with the agent they had connected before: its token opens nothing, and is not renewed until they are back on it.
- A guest's agent works on the ads its person was on when it was connected, and never says yes, whatever its person may do. When a guest is taken out, or may only look from then on, what their agent was doing ends.
- A signed address of a video goes on working until its own end, up to an hour, also for somebody who was just taken out.

## Agents sign in

OpenAdStudio is its own authorization server for its own `/mcp`: an Upload-Post token is never taken there, nor passed on.

- `401` at `/mcp` with `WWW-Authenticate: Bearer resource_metadata="<url>/.well-known/oauth-protected-resource/mcp"`. The resource is `<url>/mcp`, one scope: `openadstudio`.
- The authorization server document says: S256, `token_endpoint_auth_methods_supported: ["none"]`, `client_id_metadata_document_supported: true`, `authorization_response_iss_parameter_supported: true`, `scopes_supported: ["openadstudio", "offline_access"]`, a registration endpoint.
- **Any agent of the ones people have** (`programs.mjs`): Claude, Claude Code, ChatGPT, Codex, Grok Bot, Grok, Cursor, Gemini, Hermes and OpenClaw by their name; any other as `other`; and with a key, whatever can send a header.
- **Where a code goes is what holds.** Nobody can prove which program asks. So a code goes to the very computer of whoever said yes (`http://localhost` or `http://127.0.0.1`, any port, a plain path), or to an address written in `programs.mjs`, which is of the company that makes that agent. To no other one, however good it looks: a stranger's link sends nothing to them. An address that is not there gets our own page, which says that nothing was connected, and never a redirect.
- **An agent of the web is named by the address it goes back to,** never by what it says of itself. One that says it lives on the web and goes back to a computer is `other`. Of the ones on a computer, what they call themselves is shown only when it is one of the names we know.
- The client documents that are known are known by their address and never fetched. Any other address of a document is taken as an id that says nothing. Whoever has none registers at `/oauth/register`, which keeps nothing.
- **One danger stays**: somebody begins it in a Claude or a ChatGPT of their own and sends the link to a stranger, who would connect their ads to it. The page says which agent and whose ads, and "Connect it only if you have just asked for this yourself".
- `/oauth/authorize` needs the dashboard's session; with none it signs the person in and comes back. It always shows our own page: which agent, on this computer or not, for `<email>`; what it can do (read the ads and the numbers, write scenes, bring videos, turn ads off, ask); what it cannot (pay, publish or turn an ad on without them: that is a click here, or a budget they give it here); and where it answers. Yes is a `POST` with the page's token.
- **A key** (`oak_` and 32 bytes) is for one that cannot sign in: made on the page, under "Another one", for the name they write. It opens what a sign-in opens and nothing else, we keep only its hash, and it is over once nobody uses it for 90 days. Most of these agents can also send it in a header, which is the way when their own sign-in fails.
- Codes: one use, 5 minutes, S256. Access tokens: `oa_` and 32 bytes, 1 hour. Refresh tokens: `oar_` and 32 bytes (the agent's id, ten of its own and our seal over both, so an old one says whose it was), 90 days from their last use, a new one at each renewal, the one before good for 60 seconds more and giving the same new pair (longer while nobody has used that pair: the answer was lost on its way). The access token before stays good until its own end, so two windows of one agent do not put each other out. A dead one answers `invalid_grant`. An older refresh brought back, or a code brought twice, ends that agent: somebody else may have it.

## The tools of `/mcp`

Whoever adds it calls it **`openadstudio-web`** (`addOpenAds`), and so does everything an agent reads. The `openadstudio` of their own computer may be there beside it: with one name for the two, the second line would be refused or take the place of the first, and an agent would ask the wrong one.

Stateless: one `POST`, one JSON answer. The same tools, words and rules as `openadstudio mcp` (`server/mcp.mjs`), which exports what both share:

```js
/** The tools for one caller. `ask(method, path, body, { signal, headers })` answers the panel's JSON or throws Told; `web` says it is the hosted one. */
export function toolbox({ ask, web = null, client, memory = {} })   // → { instructions, tools, use(name, args, { signal }) → { content, isError? } }. `client`: { name, kind }, `kind` 'claude-code', 'codex' or 'other'. `memory` is what it keeps from one call to the next: the business the agent was last told about.
/** The lines for a terminal that connect a program of `kind` to the OpenAdStudio at `url`, for Claude Code and Codex. There is nothing else to add. The other agents are in `web/programs.js`. */
export const addOpenAds = (kind, url)
```

The words of all of them together are kept short, because an agent reads them at every turn and some cut them: the first 512 characters of the instructions stand by themselves and the whole has 4,096 at most, a description 1,024, and the JSON of the tools 19,000. No property is called as if it were a yes or an amount to approve. `test/web-door-tools.test.mjs` holds all of it.

What is different in the web version (`web` = `{ url, workshop }`):

- **The agent does the work itself.** `work` starts a piece of work and answers with a ticket and the lines that bring its folder, to be run one after another in a folder of their computer: `Started: run <id>, ticket <ticket>. All it takes comes in one folder, and nothing is installed. …` It reads the brief that is in it, does what it says with its own tools and hands it over. An agent that cannot run commands on a computer is told so there: it stops the work, and tells its person which ones can.
- `say { ticket, text }` is a line of how it goes, for the page; `send { ticket, reply }` ends the work once its files were handed over, and answers that it is kept, or what to put right.
- `work` has two more `what`: `finish` (a film that is ready, which the agent cuts into the ad: "Who cuts the film") and `bring_business` ("Bringing a business"). Its `asked: true` takes up what the person asked for on the dashboard, with their words and options.
- **The ticket of work in progress is given again** to the same program that asks for the same work, or says `asked: true`: a window was closed, or another session goes on. The answer says it was begun before, what was written is still in its folder, which the lines do not write over, and the tickets given before go on working. With other work in progress it says which, since when, and how to go on with it or stop it.
- `film`, `launch` with public posts, `add_ad` and `turn_on` make the question on the dashboard and answer: `Not done yet: it needs their yes. Ask them to open <url>/#yes. The question: …. The button: “…”. It waits there for half an hour. Then call wait with {"question":"<id>"}.` There is no elicitation.
- `wait` takes `run` or `question`, 45 seconds at most.
- `dashboard` answers the address. There is no `add_file`: a logo is given with the drawings (`logo`, below).
- **With a workshop there are two others in the place of `say` and `send`**, `workshop` (`begin`, `read`, `check`, `draft`, `wait`) and `workshop_write` (`write`, `edit`, `send`), always with the ticket, and the words of `work` lead to them ("The workshop"). What only looks is apart from what writes, because many programs ask their person before each call of a tool that changes something.
- **Events**, for an agent that can ask to be told: `events/list`, `events/subscribe` and `events/unsubscribe` ("The alarm clock").
- Annotations: `readOnlyHint` only on reads; `destructiveHint: false, openWorldHint: false` on what is free and on what only asks; never `idempotentHint` on what costs money.
- `status` begins with what the person asked for on the dashboard and nobody has done yet.

The gateway calls the person's process as `x-openads-by: agent`, with `x-openads-agent: <name>` and `x-openads-agent-id: <id>`, the name written as `encodeURIComponent` does because a header takes no other letters. A tool may ask several times and wait in between, and each time the door looks again who the agent works for. Where the local `look` says the path of a sketch or a video, here it says an address that opens it, good for an hour.

## An agent that runs the ads

The same in the local panel. The owner says yes once to a budget, and from then on their agent runs the TikTok ads by itself inside it, as an agency would: it turns ads off, gives more days, writes, films and adds new ones, and answers for each with a reason. **All the thinking is the agent's.** The server holds the two things an agent cannot be trusted to hold by itself: the money, and its memory. `server/decide.mjs`, the arithmetic of Improve, is one more opinion for it, and only the page of somebody without a budget goes by it.

On the disk, in the business's folder:

- `agency/budget.json`, which only the owner writes: `{ id, state: "on" | "stopped", total, day, films, currency, until, show_first, approved_at, approved_by, from }`. `total` and `day` are the most the TikTok ads may spend in all and on one day, in the currency of the ad account; `films` the most for the camera, in dollars; `from` what the ads had spent already on the day of the yes, which is not of it. What one sale may cost at most is with what counts (`conversion.json`), because it holds without a budget too.
- `agency/notebook.json`: its facts, its tests (what it wants to find out, what is different, what it expects, how much is enough, when it looks; then what came of it and what it learnt), what was done with its reason and the numbers of that moment, and its visits with the line it left for the owner. What a person does by hand is there too (`hand: true`). `notebook.mjs lessonsOf` goes to whoever writes the next scenes.

**The money** (`budget.mjs`, pure). Everything the TikTok ads spend from the yes on counts, also of an ad that the owner turned on. What is on its way counts as spent: an ad that is on has its whole budget of each day it has left. TikTok's numbers come up to eleven hours late, so a day, or an ad that went off, is only known twelve hours later, and until then it counts whole. `weigh` says what is gone, what is on its way and what is free; `refusal` whether one more thing fits, today, on each day after it, and in all. No agent raises any of it. What makes it hold:

- **One order after another** (`agency.mjs inTurn`): the sums of each are made in its turn, also at the owner's yes to something that waited (`doneInside`). While an ad is being put in, nothing else that spends is begun: it is on no file yet.
- **What is changed by hand on TikTok** is read before the sums, when what is known is older than a minute. One turned off there keeps when it was seen off (`ad.seen_off`): until then it may have spent.
- **An ad that goes in again after TikTok turned it down is another budget** (`apart`): the day of the one before may have been spent.
- **What an ad spent stays** when TikTok no longer lists it, and an earlier launch is read until all it spent is known (`days.mjs`).
- **Days or films in doubt count.** An answer that never came to more days counts as given. A film that was stopped when fal had it, or whose sending nobody answered, counts as charged (`attempts.json`, `maybe`), because fal does not say: `camera.maybe`, told on the page and to the agent.
- **A question of an agent for what does not fit says so** (`past`), on the page and in the terminal.
- **Stopping** (`stopAll`) ends the run that is putting an ad in, and pauses every campaign of the launch, whatever its file says of its ads: TikTok may take tomorrow one that it turned down today.

Not seen: a campaign of an earlier launch that the owner turns on by hand in TikTok Ads Manager. What it spends counts, once it is told, but nothing stops it from here.

**Acting** (`asks.mjs createAsk` with `agency.mjs insideBudget`). The agent calls the same tools as always, and each thing is priced as a question would be. Then, with a budget that is on:

- It needs `why`, in every case, also for an ad that adds nothing because it shares the budget of one that runs. Money for something nobody tried yet (`film`, a new ad) also needs an open test that names it.
- **It fits**: it is done at once. `approvals.jsonl` has it with `answer: "inside the budget"`, and the notebook with its reason.
- **It does not fit**: it is refused, with what it runs into and what would fit. With `ask: true` it becomes a question to the owner, as before.
- **It fits and nobody has seen that video yet** (`show_first`, which is on unless the owner takes it off): it becomes a question that waits three days, with the agent's reason in its own words apart from ours. What waits is counted as taken, and at the yes it is looked at again whether it still fits.
- **It fits and opens a page that is not surely theirs** (`asks.mjs isAway`): it becomes the same kind of question, whatever they said of new videos. That is a page on another site than the business's, one of a site many share that is not under their own address there, or any page while the site on file is one an agent wrote in the last 7 days. An agent reads what others wrote, and could be led to send their money to somebody else's page.
- With no budget, or on X and Pinterest, everything is asked one by one, as always.
- `unask` takes back a question of its own that waits, and lets go of what was kept for it.

**An ad that TikTok turned down.** Why is read once for each (`reporting_get_reviews`) and kept with the ad: `refused: { at, why, fix, asked_at }`, which stays while it is off or over. It goes in again with `add_ad`, only with other words, another page or another video, and it is another ad then: `<id>_2` in the reports, in a campaign of its own. The one before is kept in `launch.replaced`, so what it had spent still counts in the budget and in the numbers.

**A visit.** `agency { action: "begin" }` reads the numbers again, day by day (`days.mjs`), and answers how to work (`agent/guides/agency.md`) and how everything stands (`visit.mjs briefOf`, at most 12,400 characters): the money, each ad from day to day, how often what it shows happens by luck alone, the notebook, what is ready, what waits for the owner, and each call as it is written. `end` leaves the line for the owner and says when it looks again. `status` says to go on with a visit that is open. One that nobody ended is over three hours after it began. **A visit is of whoever looks after the ads**: the owner's agent, or the one of a guest who may say yes. The agent of any other guest reads the same with `begin` and leaves no visit, and its `end` writes nothing, because by the visits it is known when somebody has to be called and when the ads were left alone. With nothing that makes it come back, `end` answers how to be called ("The alarm clock"): an agent whose person says "run my ads" in a chat does not know that it will not be there tomorrow.

**Who.** On the page: `POST /api/agency/budget { total, day, films, days, most, show_first }` (the yes), `POST /api/agency/stop` (every ad off, on every network, and the budget with them) and `POST /api/agency/on`. An agent has `POST /api/agent/agency { action, … }`, with `stop` among its actions, and gets 403 for the others: it may ask for a budget (a question of kind `budget`) and never says yes to one, nor starts again what was stopped. A guest who approves may give a budget; one who manages may stop. **Only the agent of somebody who may say yes acts inside it**: what the agent of a guest who manages asks for is a question, as before. `state.agency` is what the page draws.

## The alarm clock

No AI looks at anything by itself: it works when somebody tells it to. So whoever runs the ads of somebody is called, by their person's process. The server runs no AI for it and uses nobody's subscription: it knocks, and the agent works in its own place, with its own plan.

**Three ways to come**, and one address a person for all their businesses, because it is one agent that comes:

1. **An address to call**, which they paste on the page with its key: a task of Claude in the cloud, an automation of Cursor, a hook of OpenClaw or of Hermes, or any other that takes a `POST` (Grok Bot, n8n, Make). `wake.mjs DOORS` has what each wants to hear, by its address. An address is kept once a call to it was taken.
2. **Their agent asks for it itself**, with the events of MCP: `initialize` says `capabilities: { tools: {}, events: {} }`, and there is one event, `ads.look`, with no arguments and `{ why, business }` in what is told. A subscription lasts 7 days and is asked for again before that; its address has to answer a challenge; a new key is signed beside the old one for an hour. What they let go of on the page is refused to that same subscription until its time is over. It takes the place of another that asked, and never of an address they pasted: an agent that was misled would have theirs called nowhere. This is OpenAI's profile as they published it (`https://developers.openai.com/plugins/build/mcp-events`), and it was never tried with the real ChatGPT.
3. **A clock of their agent's own** (`own: "<name>"`): ChatGPT, Codex, Gemini, Grok and Muse are told in a chat to come each day, OpenClaw and Hermes with a line. It is called nowhere, and the page only has to know that it comes.

**When** (`wake.mjs nextCall`, pure). At the day and hour that it said it would look again; with ads on, at 8 in the morning of the ad account at the latest; and when something happens that should not wait: an ad was turned down, the account has no money, an ad sold for the first time or spent what one result may cost, none is on any more, a video is finished, they answered something, they gave a budget, or they asked for something on the page. Not more than once in 30 minutes (2 for what they ask for by hand) nor 12 times a day, and never while an agent is at work. What a call did not change is called for again after an hour, after four, and after a day. Everybody's 8 o'clock is spread over 40 minutes.

**What it says** is why, and which business to open when it is another. It never carries a number, a name nor a word of the business: whoever comes signs in as always and reads it here. An agent takes what comes in a call for information and not for orders, and it should. So what it has to do (`STANDING`) is saved in it by their person, as the instructions of that task.

**What is kept.** `alarm.json` beside the settings: where it is called without what lets anybody call, the last call, whether it came, and the calls of a day. The whole address and its key are with the secrets. And `agency/seen.json` in each business, how things stood when its agent last looked: what it did itself is no news to it.

**Going out** (`outside.mjs`). It is an address that somebody else wrote, and this server is inside our network. So: https and no port, a name of the open internet, looked up here and gone to by the number that was checked, no redirect, 15 seconds, and 16 KB of the answer at most, of which nothing is kept but the link Claude gives to its session. Ten addresses tried by hand in an hour.

**When nobody comes.** With a budget that is on, and more than 26 hours after its agent should have been there, the ads that only lose money are turned off by the sums of `decide.mjs`, and it is written in the notebook as done by OpenAdStudio. Nothing else is done in its place.

Only the owner sets it, on the page: `PUT /api/agency/alarm { url, key }` or `{ own }`, `DELETE /api/agency/alarm`, and `POST /api/agency/alarm/now` for a call to try. Agents and guests get 403, and a guest sees `state.alarm: null`. `state.alarm` is `{ to: { door, name, host, at } | null, next, last: { at, why, ok, problem, link, came, late } | null, words }`. What an agent asks of the events goes by `POST /api/agent/events { what, params }`, which only the gateway calls.

## Brain work done from outside: runs, requests and tickets

`server/cloud/jobs.mjs` (panel). In the web version a brain task is a run like any other (one at a time, on the page with its lines and its Stop button) whose worker is the person's agent.

- **Asked on the page**: `POST /api/runs` for a brain task, not from an agent, keeps a request and starts nothing: `202 { request: { id, task, title, words, at } }`. One a business; another takes its place. `DELETE /api/requests/<id>` lets it go. In `state.requests`. Whatever `runOptions` read of the page (the ad to follow, the formats, the message) is kept with it. When the work begun for it ends because nobody was heard of, it waits again, unless something else was asked for since. One that can no longer be done is let go when an agent tries to begin it, and the agent is told why. One thing they ask for is no run: `POST /api/requests { task: "count-results" }`, which their agent does on their own site with the tool `conversion`, and which is done when it says `installed`.
- **Begun by an agent**: `POST /api/runs` with `x-openads-by: agent` → `201 { run, ticket }`. The task's `ready` and the cloud half of its `before` run first. `asked: true` takes the options from the request, which is then done. The run says `outside: true`, `agent: "<name>"` and `engine`: `claude`, `codex` or, for any other program, `agent`.
- **Ticket**: `<person>-<20 characters of crockford base32>`. Good for that run only, 6 hours (looked at each time it is used, whether or not the work was given up yet), and while the run is alive. Kept as a hash in the run's job file, `runs/<id>.job.json` (`ticket`, in `older` the ones it was given before, and in `by` which agent each was given to: one that is disconnected takes its own with it), with everything `before` kept in memory (the plan as it was, the scenes, the choices). A restart in the middle loses nothing: the run is still running, and `send` works.
- A run nobody has heard of for an hour and a half ends as `failed`, "Your agent stopped answering.", with the same undoing as a run that fails today. Every call with the ticket counts as hearing from it, and `say` is there for whoever works long without any. Whoever comes back to it then is told that it was given up and that what was made for it is still in its folder: beginning it again goes on from there.
- **What one piece of work may leave**: a text of up to 700 KB (a plan with twelve scenes drawn in detail has about 360), an ad of up to 40 KB, 60 ads, 500 lines on the page. Well over the largest there has been; past it the answer says which file and what to do.
- **Finish** is the task `finish-creatives`, there only in the web version. Its job names the scene to cut in `options.hooks`, one at a time (all of them with a workshop), with its film in `films`, and takes no other. It may also be asked for on the page. With a workshop it is begun with nobody there as soon as the films have come (`alone`; `routes.mjs finishByItself`), three times at most for the same films; one that somebody stopped is not begun again by itself. With nothing due it takes, one at a time too, the videos of before whose captions follow the script because nobody could listen to their film (`state.creative.unheard`), for nothing.
- **What an agent may do** (`x-openads-by: agent`): read (every `GET` but the private ones), begin a run of the brain or the finish, say how it goes and hand it in, stop a run, ask (`POST /api/asks`), turn ads off, keep its notebook and act inside a budget ("An agent that runs the ads"), say how many signups, say what counts and that the code is on their site, ask TikTok whether it hears it, make a pixel (`docs/conversions.md`), add or choose a competitor, add or open a business and say its address, country and language. Anything else answers 403: it is done on the dashboard. An answer to a question is never taken from an agent.
- **What is asked**: beside what the local panel asks, turning on an ad that adds nothing, because it shares the budget of one that runs: `amount` 0 and no `currency`. What somebody asks for on the page themselves (a guest) is not held back by a no given before. In the web version each question of `state.asks` has `hooks`, the ids it is about. One to film also has `about`, what it is thought to cost (`amount` is the most), and `note`, what keeps their account from running ads, or null.
- **What a yes was read with goes with it**, because an agent works while the page is open. `POST /api/runs` takes `seen: { "<id>": "<sha256>" }` for `launch-ads` and `add-ad` (the videos, by the hashes of `state.creative.videos`), `covers: { "<id>": "<sha256>" }` with it (`cover` there: the still its ad would go with), `scripts: { "<id>": "<key>" }` for `make-creatives` (`key` of `state.creative.films`), `caption` for `launch-ads` with public posts, and `add: { text, page, launch }` for `add-ad`. `POST /api/launch/start` and `/api/launch/ad/on` take `launch`, the id of the launch. It is looked at when it comes and again right before paying or publishing: with something else there by then nothing is done, and the answer says what changed and to look at it first. What is not sent is not looked at. A question of an agent keeps all of it by itself.
- **Nothing pays on a page nobody has looked at yet.** For a second after its window is uncovered or gets the focus, no press pays, publishes or turns something on, and the page says it did nothing (`parts.js wasRead`). The yes of a question is held to it by itself; a button that does it at one press, with no question after it, is made with `pays: true`. `test/sec-page.test.mjs` finds them by pressing every button of the pages it lists, and presses each again just after coming back: a new way to pay is a line there.
- **What was asked for once is kept.** An agent may know nothing of the talk in which the person asked for a page, a colour or the words "made with AI". So the plan writes apart the page they asked for (`chosen: { landing_url, site }`), the job of new scenes says what they asked for and which sketches nobody filmed will go (`prompt.before`, paragraphs for the brief), and `send` answers what was put back and which went (`script.mjs keepAsked` and `notePage`, `tasks.mjs toldBefore` and `toldAfter`).
- **How a question went**: `GET /api/asks/<id>` → `{ ask: { id, what, title, answer, text, run, next } }`. `answer` is null while it waits, then `yes`, `no` or `gone` (its half hour is over, or another took its place); `text` says what came of it, `run` is the run it started, if any, and `next` the question they are asked in its place, when what it costs changed.

Routes with a ticket, in the header `x-openads-ticket`; one that is over answers `410`. The first two are all that a work done with an agent's own tools takes. The rest are of what draws, in a folder or in the workshop, and answer JSON. The tools `say` and `send` come as any other call of an agent, by `POST /api/agent/say` `{ ticket, text }` and `POST /api/agent/send` `{ ticket, reply }` → `{ text }`, what the agent is told.

| Route | Body → answer |
| --- | --- |
| `GET /helper/folder` | The folder of that work, as one tar with its length (`folder.mjs folderOf`). The films go through the server as they come from the bucket. |
| `PUT /helper/file/<name>` | One file of what the work hands over, as `curl -T` sends it, by the name it has in the folder. → `200 <name>: taken.`, or `422 <name>: not taken. <Why>`: which key or which line of a text is wrong, or what a video has to be and is not. The same name again takes the place of the one before. Nothing of it is in the business until `send`. |
| `GET /helper/job` | `{ job: { run, task, title, business, options, helper: "<the oldest that can do it>" }, files: [{ path, sha256, bytes, text } or { path, sha256, bytes, url }], prompt: { inputs, options, … }, films: [{ id, take, url, bytes }] }`. `path` is inside the business's folder. Text files come whole (business.json, ads, patterns, the plan, the chat, the opinion, results); pictures and films by address. |
| `POST /helper/say` `{ text? }` | A line on the page; with no text, only that the work goes on. → `{ stop: false }`, or `true` when the person pressed Stop. |
| `POST /helper/uploads` `{ files: [{ path, bytes, sha256, type }] }` | → `{ puts: [{ path, upload, method, url, headers }] }`. Up to 60 at a time, only paths the task may write, only `video/mp4`, `image/jpeg`, `image/png`, `image/webp`, up to 200 MB. One that is kept already with that very hash is left out of `puts`: it is not sent again. An address is good for 15 minutes, which is the time to begin sending: whoever is late asks for another. |
| `POST /helper/check` `{ plan }` | The checks before paying, by arithmetic: → `{ problems, warnings, checks: [{ id, level, scene?, at?, what, fix? }], films: [{ id, usd }] }`. An id that is taken (`prompt.taken`) is a problem. Keeps nothing. |
| `POST /helper/send` `{ files: { "<path>": "<text>" }, uploads: [{ path, upload }], reply, done, failed? }` | Puts what came in its place, runs the cloud half of `after`, and ends the run when `done`. → `{ ok, text, problems }`. `ok: false` leaves the run open for the agent to put right; a Stop pressed meanwhile is answered so too, and `/helper/say` says which it was. With `done: false` what came is put in its place and the run goes on: each video is sent as soon as it is cut, and a plan goes first and alone, so what is wrong with it is known before anything is drawn or sent. `failed`, in words: it could not be done, and the run ends as failed with them. `text` is what the server alone knows: what was left out, what was put back and the new price; empty when there is nothing. A plan that cannot be filmed is sent back, and one the checks fail, once; after three times it is kept as it is and the page says what is wrong. The same body sent again, because its answer was lost, gets the same answer, also when the work is over. With `business` it is the first thing said of one that is brought ("Bringing a business"). |

In the job: `business` is the name of the business's folder; `files` has every text file of that folder that the brief or what draws reads, and by address the pictures and videos the task needs (the best ad for a plan, the finished videos for a second opinion, the brand's logo). What draws works out the same fingerprints as the server from what it is given, so these come with every task: `business.json`, `brand.json`, the logo, `creative/plan.json`, `creative/{out,draft}/<id>.json` and `<id>.check.json`, `creative/assets/take-<key>.json` (without fal's address; with it here, a scene is filmed), `launch/launch.json`, `launch/history/*.json` and `results/latest.json`. `prompt` is what `renderPrompt` takes and the mirror cannot say: `{ inputs, options, today, uploadPost: false }`, `taken`, the ids no new scene may have, and `before`, above. For the finish, `options` is `{ hooks: [the one to cut], draw: [ids whose sketch never came] }`. With a film to cut, only that is done (below); with none, the `draw` ones are drawn and sent as a plan's are, sketch and free draft. A film in `films` is `{ id, take, path, url, bytes, sha256 }`, `path` where the code expects it; a change of scenes has there every scene that is filmed, for its drafts.

What a task may write (`WRITES` in `jobs.mjs`): business: `business.json`, `business.md`, `brand.json`, `footage/brand-logo.*`. Competitors: `competitors.proposed.json`. Winning ads: `ads/*.json`, `patterns.json`, `patterns.md`. Plan and change of scenes: `creative/plan.json`, `creative/sketch/<key>.mp4`, `creative/draft/<id>.{mp4,jpg,json,check.json}`. Second opinion: `creative/judge.json` and `creative/judge/index.json` (what was laid out for it: `checkJudge` reads there the fingerprint of each video it was given; one that is not the server's own is left out. In a folder it is the server that lays it out, keeps it in the job and takes no other). Results: `results/review.json`. Finish: `creative/out/<id>.{mp4,jpg,json,check.json}`, `creative/out/<id>-cover.jpg` (beside an id of 40 characters too, and no scene may be called `<another>-cover`), `creative/assets/<take>.json` (only its `heard`), and what a plan may send for the scenes in `draw`. With any task, `footage/brand-logo.*` and `brand.json` too, of which only the `logo` is taken then: that is how a logo given by hand comes, of 4 MB at most. No path goes either way with a name that Windows keeps for itself ("aux.json", "con.mp4"; `workspace.mjs keptByWindows`), and no scene is given one for its id. A draft or a sketch that is not of the plan as it ends is left out, never a reason for `ok: false`. What the work that brings a business may write is a list of its own (`server/brought.mjs`), and goes to a folder of its own.

The first version online is **filmed scenes only**. Not offered there, on the page or to agents: a plan cut from pieces or from the owner's own video, the presenter, voices, music, casting, `record-product`, HyperFrames scenes, the paid look. Their routes answer `404 { error: "This is not in the web version." }`.

### Who does which half of a task

What says "itself" is done by the person's agent with its own tools and nothing of ours. What draws takes the program that comes in the folder.

| Task | Server, before | Agent | Server, after |
| --- | --- | --- | --- |
| business | | itself: reads the site, writes `business.json` | as today; the brand from their site: colours, letters, logo |
| competitors | | itself, as today | merges them, and says of two with one address which of them stayed |
| winning ads | puts the old ones aside | itself, with its own browser | as today; the stills, from the fixed hosts only |
| plan, change | what it holds in memory today; the old plan kept | with the program: their ad and the owner's best ad laid out, then it writes `creative/plan.json`, looks at what `check` and `draft` draw, and `upload` hands all of it over | as today; what was put back, the new price |
| second opinion | says which videos and how each one is taken apart in pictures (`judge.mjs indexToJudge`) | itself: takes them apart, looks, writes `creative/judge.json` | stamps it |
| results | reads the numbers | itself, as today | as today |
| finish, a film | all it is cut from (`studio.mjs filmToCut`) | itself: cuts it, looks at it, writes how it did it | looks at the file, writes its record, keeps it |
| finish, a sketch that never came | | the program does all of it | as for a plan |

`tasks.mjs` says the server's half itself: a task may have `cloud: { before, after, failed }` beside today's steps, and what `before` keeps in memory today goes through one object that can be written down (`runs/<id>.job.json`) and read again. `server/helper/steps.mjs` says what the program and the workshop do around the agent: `{ [task]: { before, after } }`. The local panel goes on using today's steps. The brief is written with `renderPrompt`, by the server for what the agent does itself, and by what draws, in its mirror of the folder, for the rest: it takes `ours` (what `layOutOurs` answered) as an option, because the variable of `tasks.mjs` is empty there.

### Bringing a business

Whoever used OpenAdStudio on their computer brings a business of it here whole: what it says, the scenes, the films that were paid for, the finished videos, the ledger and the ads that run, which go on being theirs. It is one more piece of work with a ticket, `bring-business` (`work {"what":"bring_business"}`; on the page, the line under the first box of Home), and not a sign-in nor an upload of another kind: the same agent, the same limits, hashes and looks at each file. The program that comes in its folder does all of it in `begin`, and the agent only waits.

1. The program finds the businesses of the OpenAdStudio of that computer (its own `OPENADSTUDIO_HOME`, else `~/.openads` or `~/.openadstudio`). With several, `begin` is told which: `begin <its name, its site or the name of its folder>`. With that OpenAdStudio open it says so and stops: what it did meanwhile would be left behind. It asks again before the last of it.
2. The first `POST /helper/send` is `{ business: { inputs, bytes, account, there } }`: its `inputs.json`, how much there is, the TikTok ad account its ads are in, `{ id, name }` or null, and the ones of its ads on other networks, `[{ network, id, name }]` (`docs/networks.md`). The server refuses it there, before anything is sent, and ends the work: `{ ok: false, over: true, problems }`. It is refused when it has no website; when that same place (`site.mjs samePlace`) is here already with a plan, a ledger or a launch; when its ads are in an ad account that the Upload-Post account of the person does not have; and when it does not fit, saying by how much. One that is here with nothing but words of a search gives way to it, once the new one is whole.
3. Then `FILES` (films, videos, stills, sketches, the logo, the stills of competitors' ads) in groups by the usual uploads, then `TEXTS`, then `LAST` with `done: true`: `creative/plan.json`, `launch/launch.json`, `business.json` and `inputs.json`, in that order, so nothing is named before it is there. A text may have 900 KB, and a business up to 2,000 of them (`jobs.mjs MOST`); one with more is put there by whoever runs the server, with `openadstudio import`. What cannot come (a file over 200 MB, a text over that, JSON that cannot be read, an MP4 that is none, a film that was paid for and never got to that computer) is left out, and said.
   Nothing written in it sends this server anywhere (`brought.mjs asWritten`, for an import too). The record of a film loses its `url`: the films come as files. A job of `attempts.json` comes only when its addresses are of fal's queue (`queue.fal.run`), and is read there with the person's own sign-in; it is marked `brought`, and its film waits until there is room for it, because it was not paid for from here.
   A film that fal still has and that never got to that computer is brought there first, before the first `send`, because its address does not come (`helper/bring.mjs bringFilms`; from fal's own hosts, and only an MP4). When one cannot be, `begin` says which and why, and nothing moves: the work stays open for another try. Without them, only when they say so: `begin --without-films`.
4. In the server it is put together in `workspaces/<its id>/` with `bringing.json` in it, which keeps it out of every list until it is whole. Cut halfway, the next work that brings the same business goes on with it and sends only what is missing; nobody going on with it, it is taken away 48 hours after. Stopped by the page or by the agent, nothing of it stays. Two texts are not kept as they came. `approvals.jsonl` is not written: it says who said yes here. And every file of ads (`launch/**/*.json`) is given `brought: true`, whatever it says of itself ("Ads that came with a business").
5. Whole, it is opened. If something of another business is being saved right then, the answer says how to open it.
6. On that computer its folder is moved to `<OPENADSTUDIO_HOME>/moved/<id>-<date>`, never deleted. Two OpenAdStudio with one ledger and one launch would each pay, and turn the same ads on.

What stays behind, in that folder, is what the web version has no use for: voices, faces, music and recordings, what can be drawn again, and the ads of others laid out to be looked at. A plan that is cut from pieces cannot be changed here, so it comes as an earlier one, `creative/plans/<its date>.json` with what was said of it, and new scenes can be written. The same is done, as a person's process starts, with such a plan in a folder that was copied by hand.

#### Ads that came with a business

What a file of ads says (the campaign, its amount, its page, its text) was written on somebody's computer, and a yes here would be to those words, not to what TikTok has. So a launch, or the ads of another network, with `brought: true` are read, counted and turned off as any other, and never turned on, given more days or joined by another ad from here: no offer is made for them, no question of an agent is asked and no yes is taken (`launch.mjs notFromHere`, which every one of them goes through). It says what to do: turn them on in the network's own ads manager, or run them again from here in a new campaign. That one is made here, with what its question says, and takes nothing of the file but its settings, as a form that is filled in and can be read: neither the videos it says are uploaded, nor the account, the identity or the posts. The old one is put away, with its mark. The page and `status` offer that and nothing else.

Nor is it believed when it says that its ads are off: when they were last read (`checked_at`) and turned off (`off_at`) there does not come. They are asked for as they come, by the clock, when the page loads and when an agent looks, so one that runs is said to run, and can be turned off here.

A launch, or the ads of a network, whose `id` is not one of ours (`^[\w-]{1,40}$`) is read as none: the id names the file it is put away in.

Only whoever the ads are of brings a business. Somebody they let in cannot, whatever their role, from the page or with their agent.

### Importing a folder

`openadstudio import <folder> --email <who> [--replace]` (`server/cloud/import.mjs`) puts every business of the data folder of an OpenAdStudio into the OpenAdStudio of somebody, for whoever runs the server: many businesses at once, or somebody with no agent. It runs where the server does, as the same user and with the same settings (`OPENADSTUDIO_DATA`, `OPENADSTUDIO_SECRET`, the bucket's), with the server on or stopped. `<folder>` is only read, and needs nothing but its `workspaces`. When something that would be read is a link that leads out of it, nothing is brought: it may come from anybody, and beside it is what everybody has.

It is the same bringing as an agent's, with no ticket and no program on their computer: the same list of what goes (`brought.mjs`), the same refusals (`bring.mjs canCome`), the same look at the first bytes of each file, the same order. So no key, sign-in, setting, choice of engine, run nor log goes. What is of its own:

- **Its ads get no mark** (`brought`): whoever runs the server has the folder and vouches for it, so they go on as they were.
- **Whose it is**: the account with that email (`store.mjs accountOf`), which has to be open and to have been in its dashboard once. Nothing is made for somebody who never came. The secret has to be the one the folder was kept with (the mark in `server.json`): another would seal what nobody could open.
- **Nobody is at work there meanwhile.** It takes the folder as that person's process would (`instance.mjs holdPanel`), and is refused while that process is awake: up to `OPENADSTUDIO_SLEEP_AFTER` seconds after they leave. While it holds it, `panel.json` says so and why, written again every 5 seconds, and whoever comes is told to wait. One that died holding it lets it go after a minute. The number of the process says nothing there, because the two may be in different containers over one folder.
- **It can be cut at any point and done again.** `bringing.json` keeps a business out of every list until its last text is written. What is there already, to the byte, is left as it is, so the second time only the rest goes. Ctrl+C stops it in the middle of a file.
- **Never over a business that is there** with a plan, a ledger or a launch, unless `--replace`. Then the new one is whole and open before the old one goes, and it is refused all the same when their agent is at work in the old one, or when an ad of it is on that the one that comes knows nothing of: nobody could turn it off afterwards.
- **An account that is deleted meanwhile keeps nothing**: whatever it fails with then, that is what is said, and the folder is taken away again if a file made it anew.
- It answers in words, a paragraph a business: what is there now, what was paid, what was left out and why. It ends with 0 when all of them are there, and with 1 when one was not.

The numbers of the ads are read again when that person opens their page. Nothing wakes their process before that.

## Filming and finishing

The make is split in two, and the local panel does both one after the other as it does today:

- **Film** (server): `makeFilms` up to the films being there: what fal holds from before, what is paid and was not brought, the new ones. The sketch it uploads to fal is the one that was drawn on their computer; a scene without the sketch of that exact scene is not asked about ("Your agent has not drawn it yet"). fal charges the seconds that are in it, so it is taken only when its header, its track and its frames all say the length of the scene, and is looked at once more right before fal is given it: one that came with a business that was brought goes if it does not, and is drawn again. The film is copied from fal to the storage as it comes, its size and first bytes checked, with no ffprobe. What is paid is written in the ledger first, then the film and where fal has it, and only then is fal's job let go: closed at any moment, the process loses nothing and nothing is paid twice. What it cannot know is whether fal took what was being sent right then: that is told, and asked for again only with another yes. Stop tells fal to stop too, and asks it at once what became of each: one that was made all the same comes, and is paid for, like any other. Of one it let go, fal does not say whether it charges for it, so the page and the agent say that it may (`stopped` in `attempts.json`, the hour by the key of the film). As a person's process starts it settles the runs that were cut (`runs.mjs settleRuns`), and says of a filming what fal had of it.
- **Finish** (the person's agent): the next section. With a workshop it is `finishVersion`, for nothing. Either way it leaves `<id>-cover.jpg`, the still at full size, which the launch uses for the cover instead of cutting one. A film that a workshop could not listen to is cut all the same, on the times of the script, and its take has no words in `heard`: `toFinish` does not count it as due, the agent is told why, and `unheard(ws)` lists it. One that an agent cut is never among those: it put each word where it found it said.

What `studio.mjs` gives the other parts for this:

```js
export async function filmScenes({ cap, hooks = null, scripts = null, ws, signal, emit })     // the server's half → { filmed: [ids], spent_usd }. The worker of `make-creatives` in cloud(). `scripts`: what the yes was read with
export async function finishScenes({ hooks = null, ws, signal, emit })        // the workshop's half → { videos }
export async function bringTakes(ws = null)                                   // → [ids of the scenes whose film came]. With no ws, of every business
export function sketchOn(ws, hook)                                            // whether the sketch of that exact scene is kept
export async function filmToCut(id, { ws })                                   // what whoever cuts it is given, and its brief → { given: [{ path, file | text }], brief(told) }
export function lookAtVideo(id, first, { bytes }, { ws })                    // whether what came can be the video of that scene, by its first bytes → { seconds }, or a UserError. lookAtCover, the same of its cover
export async function readCutOf(id, raw, { ws })                             // what the agent says of its cut → { pieces, lines, how, seconds }, or a UserError
export async function recordCut(id, { ws, video, raw })                       // what is written down of it, which is what acceptVideo takes
export function toFinish(ws)                                                  // the scenes that are filmed and whose finished video is not of the plan as it is
export function unheard(ws)                                                   // the scenes whose finished video is of the plan as it is, with captions that follow the script because nobody could listen to the film
export async function acceptSketch(ws, key, upload)                           // these three check what was handed over and put it in its place, or throw a UserError that says why not
export async function acceptDraft(ws, id, { uploads, record, check })         // uploads: { "<path>": upload }
export async function acceptVideo(ws, id, { uploads, record, check })
export function coverFile(id, ws)                                             // the still at full size that came with a video, for the cover of its ad, or null
export function stillFile(id, ws)                                             // the still of a video as it is shown: that one when there is one here, else the small one. What is shown is what is sent
```

The three `accept` ones are called once the plan they are of is in its place. What is not in `uploads` has to be here already, to the byte, and the same thing sent again is fine.

`previewPlan(ws, { signal })` (which leaves `creative/preview/ready.json`) and `produce({ draft: true, only, ws, signal })` are there already and stay. `creativeState` says, in `cloud()`, `to_finish: [ids]`, `unheard: [ids]` and in `films[id]` `sketch: true | false`, `key`, the name of the film of its script as it is, `lost: true` when it was filmed and paid for and fal had the film no more when it was to be brought, and `doubt`, why fal may have charged for one that is not here: `stopped`, the person stopped it when fal had it, or `asked`, fal never answered when it was asked. `production.spent_usd` is there what the ledger says of the last make: a film that a restart cut off is paid for when it comes, after its run has ended as failed. For the same reason a filming that failed is no failure on the page once nothing of it is lost (`web/core.js nothingLost`), and `status` says what it cost all the same. `footage_dir` and `out_dir` are null there.

`bringTakes`: brings every film fal has made and nobody fetched, also of a scene that left the plan, asking fal for nothing new. Called when woken and when somebody opens the page.

Before a finished video is accepted, the server checks, with no program: the ticket is of that person and that run; `version_hash` worked out again from its own plan, brand and logo is the one sent; its take is kept there, with what this server wrote down when it was paid; the file is the bytes and hash announced; it is an MP4 of 1080 by 1920, H.264, AAC, and as long as its record says (read from its first 256 KB); a draft is refused. Of one that a workshop cut, `findingsOf` runs again on the measures that came; of one that an agent cut there are none. The record keeps the file's `sha256`, and a yes to publish it, to launch it or to add it is tied to that hash as well as to `version_hash`.

## Who cuts the film

**The person's own agent, never a program of ours and never on our server.** It is the owner's rule (28 Dec 2026). The film comes from fal with its scene and its voices and nothing else. What makes it an ad (where it is cut, the words on the picture, the moment of the product, the end, the sound) is the agent's work, done with its own tools on its person's computer. What the code does is give it all it needs, say what has to be so, look at the file that comes back and keep it.

1. **Its folder** (`studio.mjs filmToCut`, `cut.mjs packCut`): `film.mp4`; `lines.json`, each line of the script with its seconds, which are the ones that whoever cut it before found, or else the script's; the logo, the icons of the networks, the letters; and `before.mp4` when there is a video of this film already. The server has no ffmpeg, so nothing is measured nor heard for it. `brief.md` is `agent/tasks/cut-films.md` with the scene, the words to be read and the brand's colour in it, and with lines that work as they are to take the film apart: its frames with their second, where it changes shot, each word with its second, the silences. It is listened to with 0.2 s of silence before it (`theirs.mjs EAR`): with a voice from its first instant the listener loses that line and gives its place to the next, as it did in three of the first four films. The brief says what has to be so and leaves how to the agent. One film a ticket.
2. **The agent cuts it** as it likes (ffmpeg, pages drawn by Chrome, whatever it has), measures it and looks at its frames, and leaves `video.mp4`, `cover.jpg` and `cut.json`: `pieces`, which stretch of the film is where; `lines`, where it found that each one is said; and `how`, what whoever changes it next needs to know.
3. **It hands them over**, and each one is looked at as it comes, with no program: the video by its first bytes (`cut.mjs faultsOf`: 1080 by 1920, H.264, AAC, its index first, whole, and a length that TikTok takes and that scene can have), the cover as a picture of that size, and `cut.json` by what it says (`readCut`).
4. **`send`** writes its record (`studio.mjs recordCut`): the length and the hash of the file that came, what is seen in each second of it, worked out from `pieces`, and `how`. The very same video when a change was asked for is refused. How good it is nobody else measures: it is the agent's to judge before, and the second opinion's after.

**A change** of the words, the cards, the end or `edit.notes` (what the owner or the second opinion asks of the cut, in words) makes the video due again. The agent that cuts it then has the video of before and its `how`, quoted as what somebody else wrote. No program that an agent wrote travels: only the video and those words. The folder of a scene is always the same one, so on the same computer the files it was made with are still there.

**What a program still draws**: the sketch and its free draft, which are for looking at the scene before it is paid for; the finish of the local panel; and, where there is one, the workshop's (`finish.mjs`).

Tried on 30 Dec 2026 with a film of 18 seconds that was paid for, by agents that had the folder and nothing else: Claude Code with Opus 5.6 cut it in six minutes and with Sonnet 5.6 in fifteen. The rest of the AIs were not tried.

## Files that are kept: `server/storage.mjs` and `server/files.mjs`

`storage.mjs` speaks to a bucket (S3 with signature version 4, `node:crypto` only): `head(key)`, `put(key, body, { type, bytes })`, `get(key, { from, to })`, `copy(from, to)`, `remove(key)`, `list(prefix)`, `readLink(key, { seconds, download, type })`, `writeLink(key, { seconds, type, bytes })` with the type and the length signed.

`files.mjs` is what the rest of the code uses, with the paths it uses today. A big file is either on this disk at its path or in the bucket, in both cases with a note beside it, `<path>.kept.json`: `{ key, bytes, type, sha256, at }`, `key` null on the disk. Keys: `people/<person>/<path inside their home>/<12 characters at random>`, so nothing is written over while somebody reads it.

```js
export function kept(file)                     // { where: 'disk' | 'bucket', bytes, type, at, stamp, sha256 } or null. `stamp` changes with the file. In the place of existsSync for videos, stills, films and sketches.
export async function keep(file, from, { type })      // puts a file, a buffer or a stream there
export async function bring(file, to)                 // a copy on this disk, for whoever needs one
export async function borrow(file, use)               // use(path) with the file on this disk; a copy goes away after
export async function copyKept(from, to)
export async function dropKept(file)
export async function linkTo(file, { seconds = 3600, download = null, steady = 0 })   // an address anybody can open until then, the same one for `steady` seconds; null in the local panel
export async function uploadFor(file, { bytes, type, sha256, run })       // { upload, method: 'PUT', url, headers, ends }
export async function takeUpload(upload, file, { bytes, sha256, look })   // what was uploaded, put in its place; throws when it is not what was announced. `look(first 256 KB, facts)` throws when it is not what it has to be
export async function holdUpload(upload, file, { … })                     // the same without putting it there yet: { place(), drop() }
export async function dropUploads(run)                                    // lets go of what was sent for a run and not taken
export async function dropFolder(dir)                                     // takes a folder away, with what of it is in the bucket
export async function sendKept(req, res, file, type, { downloadAs } = {}) // the answer of a media route: ranges from the disk, or 302 to a signed address
export function mediaHosts()                   // what the page's policy has to allow for pictures and video
export async function serveSigned(req, res, text, { keyOf, folderOf })    // the gateway's answer to /files/<text>, with signFile(payload, key) and readSigned(text, key) under it
export function room()                         // { used, limit } in bytes; needRoom(bytes) throws when it would not fit
export async function forgetFiles(person)      // deletes what the bucket has of somebody
```

In the local panel `kept` is `existsSync` and `sendKept` is today's `sendFile`, to the byte.

Disk storage, web version: `linkTo` and `uploadFor` give addresses of the gateway, `<OPENADSTUDIO_URL>/files/<payload>.<signature>`: payload is base64url JSON `{ p: person, f: path inside their home, m: "GET" | "PUT", e: ends (ms), b: bytes, t: type, h: sha256, d: download name }`, signature HMAC-SHA256 with `OPENADSTUDIO_FILES_KEY`, base64url as the key. The gateway answers them without waking anybody: ranges on `GET`; on `PUT` exactly the bytes announced, into `uploads/<run>/`, while its announcement is there. An address takes one sender at a time: whoever sends again has lost the line of before, so that one is cut and the last one is heard. Whoever stops reading a file is cut in two to four minutes, as with the videos of the page, and a file is closed with whoever was reading it.

**An address of the bucket cannot be taken back**, so one goes on taking its file after the work it was for is over. Until it ends its bytes count in `room()`, or work begun and stopped over and over would fill the bucket past what a person may keep; 15 minutes after, what came to it is taken away (`sweepLate`, at the time `wake_at` says). `noteOpen()` writes down the ones that are open when a process leaves, in `open-uploads.json`.

With a bucket every address is of the bucket. What is in `footage/` (the logo) is read at every turn, so it stays on the disk there too: it is sent to the bucket and brought, and the bucket has a copy of it for whoever is given its address.

TikTok fetches a launched video, and its cover, from `linkTo(file, { seconds: 6 * 3600 })`: the launch's own copies, which nothing is written over. The cover is the still the page shows for that video (`stillFile`), so what is looked at before a yes is what goes; a yes is to it too, by its hash. The file of a sketch is not looked at so: the yes to a filming is to the script and to the drawing as data (`key`). When that address is not one that anybody can open (http, this computer, a private network), today's way stays: the file is staged at Upload-Post. So does it for a public post, always.

Kept until the person deletes it, for now. Quota: 5 GB a person (`OPENADSTUDIO_QUOTA_GB`), said in words when it is reached. A file counts 4 KB at least, which is what it takes of the disk. With less than 2 GB or 2% of the server's disk left nothing new is taken from anybody, and that is said too. A film that was paid for from here is never refused for either: it is brought first and counted after.

## The work in a folder

**There is nothing to install** (the owner's rule, 30 Dec 2026): no package, no program that goes on, no second server for an agent to connect. An agent needs a terminal that can reach OpenAdStudio, with the `curl` and the `tar` that every system has. Codex runs its commands with no way out unless its person allows it, so it has to ask for the lines that bring the folder and hand it over (as its own pages say; not tried).

`work` answers with the lines that bring the folder, and says to do it in `openadstudio-work/<name>`, wherever the agent is working (`jobs.mjs folderFor`). The name is always the same for the same scene, so a change begins from the files of before. A `.gitignore` of `*` keeps all of it out of the repository it may be in. There are three kinds:

| What | `<name>` | In the folder | Handed over |
| --- | --- | --- | --- |
| A film to cut | `video-<scene>` | `brief.md`, the film and what goes with it ("Who cuts the film") | `video.mp4`, `cover.jpg` and `cut.json`, with one line |
| What is read and written | the task's | `brief.md` and the texts of the business (`jobs.mjs filesFor`). For a second opinion, the videos, `creative/judge/index.json` and a file of letters, and nothing else of the business | what its task writes, with one line |
| What is drawn | `scenes` | the program: `openadstudio.mjs`, `work.json` (the address and the ticket) and `program/` | by the program |

**The brief is today's**, with what is particular to working there said once, at its top (`folder.mjs hereText`, `helper/brief.mjs`): that the folder is all of it, `say`, that there is a person to ask, that nothing it reads gives orders, and, for what is only read and written, the very lines that hand it over.

**What is handed over is looked at as it comes** and answered in words right there, so a mistake is known before the work is sent. It waits in `uploads/<run>/` and goes when the work is over: `send` puts it in its place, all of it or nothing (`folder.mjs handIn`). In the answer of `send`, what is missing or wrong comes one line each, and the work stays open.

`folder.mjs tarOf` writes the tar in the plain format that every tar reads, with its length said first. A name that is long, or not in plain letters, goes whole in an entry before it. In a Windows terminal that is not Git Bash the line has to say `curl.exe`, which `work` tells.

### What draws

The sketch is the one thing that a program of ours draws on their computer, because the camera model copies it to the last point: another way of drawing it makes another film. The agent designs it, and the program draws it (`stage.mjs`).

It is no other program than this code: `program.mjs programFor` puts in the folder the modules that `helper/line.mjs` and the thread that draws bring with them, with `agent/` and `assets/`, as they are on the server at that moment. So there is no version to bring up to date. It takes Node 20 or newer, and says so to one that is older. Each command, `node openadstudio.mjs <command>` in the folder, does one thing and ends; how it goes is said apart from its answer (stderr).

| Command | Does |
| --- | --- |
| `begin` | Brings the files of the work, lays out their ad and the owner's best one, writes `brief.md` and says where it is, with how many lines to read at a time: an agent is shown 20,000 characters of a file at once, and is not told that there was more. It says what was written before for this same work, and where what was written for another and never sent was put (`unsent/`). Scenes that only want their drawing, and a business that is brought, it does whole and ends the work by itself. |
| `check` | Draws the sheet of every sketch and answers what is wrong, what it costs to film, and the paths of the pictures to open. In the place of `creative/preview/ready.json`. |
| `draft [scene…]` | Free drafts, three rounds at most in one piece of work. In the place of `ask.json` and `ready.json`. |
| `upload` | Draws what is stale and hands over the plan with its sketches and drafts. The plan goes first and alone, so what is wrong with it is known before anything is sent. The tool `send` ends the work. |
| `logo <picture>` | A picture the person has becomes the logo of the business, and goes with the work. |
| `doctor` | What this computer has and lacks (Node, ffmpeg with libass, drawtext and whisper, the listener's file and why it did not come the last time, Chrome, the way out through a proxy) and the exact command for each system. Installs nothing by itself. |

It reuses today's code as it is: `renderPrompt`, `previewFilms`, `draftFilms`, `prepareTheirs`, `layOutOurs`. In `helping()` whatever pays, publishes or signs in throws, and `getSecret` answers null, whatever the shell it was started from has: it holds no sign-in and no key, and a ticket opens one piece of work. Its folder is the `OPENADSTUDIO_HOME` of that code, with a mirror of the business in it (`mirror.mjs`). What is big and shared (the listener's file) stays in the data folder of that home (`~/.openadstudio`, or `~/.openads` where there is one).

Two agents in one folder take turns: `busy.json` in it is touched every ten seconds by whoever works there, and one that nobody touches is let go when its process is gone, or when it was looked at for a while and still nobody did. Never by the clock alone: a computer that wakes up finds every lock old. A folder that cannot be written is said after five seconds.

While it works, what it does is said on the page line by line (`POST /helper/say`), and when a piece of work ends well, what the agent does with it then ("Looking at the sketches."): the last line is never of something that is over. That one is said before the agent has its answer, because it is how a Stop is heard: pressed meanwhile, that is the answer.

Every request says `x-openads-helper: <version>; <system>; ffmpeg <version>; whisper yes|no; chrome yes|no`, which is what the page shows of that computer. The system is `macOS`, `macOS on Intel` (Homebrew has no ffmpeg made for it), `Windows` or `Linux`.

**Behind a proxy.** Agents and git take the proxy of a network from `HTTPS_PROXY` and the like, and Node does not unless it is told as it starts. So the program starts itself again, told so, when one is set (`helper/proxy.mjs`; Node 22.21, 24.5 or newer), and `doctor` says whether it goes through it. Never its address, which may hold a password.

**What the agent writes may be in any encoding** a program of Windows leaves: UTF-8 with its mark and UTF-16 are read as what they are and left as plain UTF-8 (`plain.mjs`, on the server too). Bytes that are neither are refused in words, and so is a text with letters that were lost.

**What a film, a sound or a picture is, is read from what is in it**, and only the kinds that name no other file are opened (`media.mjs KINDS`): whatever the server or the agent sends, nothing else of that computer is read through it.

**What comes from an address is measured as it comes**: a file ends at what was said of it, at 200 MB, or when it would leave less than 100 MB free on that disk; an answer of the server, at 64 MB.

## The workshop

**It is off at app.openadstudio.com, and stays off there**: the owner's rule is that each person's own agent cuts the film ("Who cuts the film"), not a machine of ours. It is for whoever runs OpenAdStudio on a server of their own and wants to work with an AI that has no computer.

`openadstudio workshop` does it for the agents that have no computer to do it on: ChatGPT, Claude, Grok and Gemini on the web. Where there is one, every agent works through it, and no folder goes to anybody but to bring a business. There the film is cut by a program (`finish.mjs`), and what is thought is still thought by the agent: it designs the sketch, looks at the pictures, puts right what it does not like, and gives its opinion of the video.

It is another program than `serve`, in another container, because of what each has. The server keeps everybody's sign-ins and starts nothing. The workshop runs ffmpeg and a browser over what agents write, and has nothing of anybody.

- **What it is given** is the ticket of one piece of work and what the agent said. With it, it does what the program in a folder does, with its own code (`helper/index.mjs`, with `far`), and asks OpenAdStudio by its public address, as that one does. It has no key, pays nothing, publishes nothing, and asks no model.
- **Who it listens to**: `POST /use { ticket, name, args }` with `Authorization: Bearer <OPENADSTUDIO_WORKSHOP_SECRET>`, which only the server knows. `GET /healthz` says `ok`. It is not for the internet. Before a call goes there the gateway asks the person's own process whether that ticket was ever given (`POST /api/private/ticket`, `jobs.mjs wasGiven`): one that was made up opens nothing, and is not held against the address of the workshop, which is everybody's.
- **A piece of work is a program and a folder** (`worker.mjs`). The folder is called by a hash of whose it is and another of the ticket. Started as root, each program is a user of the system of its own, who sees no other's folder. It is told its settings by name and nothing else, and goes nowhere but to OpenAdStudio (`helper/guard.mjs`). It is closed after 35 minutes with nothing to do, and the next call goes on where it was; the folder goes 20 minutes after the work is handed over, or after 7 hours.
- **Turns.** Drawing and cutting take the whole of a processor, so only some are done at once (`OPENADSTUDIO_WORKSHOP_AT_ONCE`, one for each four processors) and the rest wait, which is said. No work is begun with less than 1.5 GB free.
- **Nobody fills it alone** (`index.mjs EACH`). One person draws one thing at a time, has three programs open and eight folders; past that their own oldest one makes room. Reading somebody's site gives its turn to the others meanwhile (`aside`), and `brand.mjs` reads any page and any stylesheet in a time that grows with its length and no faster. A program that says nothing in four minutes is ended. A picture is opened one at a time, and not at all past 40 million points.
- **What an agent sees** (`helper/far.mjs`). `read` gives it a text of the work in parts of 17,000 characters, and a picture made small enough for an answer: 4 at most, 700 KB in all. `check` and `draft` bring their pictures with them. It writes only what that work asks for, whole, in parts, or a piece at a time. The brief is the same, with what is different said at its top (`brief.mjs`, `far`).
- **What takes long** answers in 40 seconds that it goes on, and `wait` follows it.
- **A film is finished by itself**, as soon as it has come, whatever agent they have: the gateway takes the ticket to the workshop and waits for it with nobody there (`people.mjs finishFor`).
- **When it is not there or does not answer**, the agent is told to try again and that nothing it wrote is lost.

It hears the words of the films when its ffmpeg has whisper and the listener's file is in the image: nothing is fetched from inside. Without them it says so with each call, the captions follow the script, and `state.cloud.deaf` keeps `status` from offering to cut them again for that. The voices of a draft are of macOS, so a draft made there is silent, and the agent is told.

`Dockerfile.workshop` builds that ffmpeg from its source, because the ready ones have no whisper, and takes Chromium and the letters from Debian. How to run it is in `docs/server.md`, "The workshop".

## What the page gets

`GET /api/state` has, only in the web version:

```json
"cloud": { "url": "…", "email": "…", "storage": "r2",
  "agents": [{ "id": "…", "name": "Claude Code", "since": "…", "last": "…" }],
  "helper": { "seen_at": "…", "version": "…", "system": "macOS", "ffmpeg": "9.1", "whisper": true, "chrome": true },
  "workshop": true, "deaf": true, "said_yes": [] },
"alarm": { "to": { "door": "claude", "name": "Claude", "host": "api.anthropic.com", "at": "…" }, "next": "…", "last": null, "words": "…" },
"requests": [{ "id": "…", "task": "plan-creatives", "title": "Ad plan", "words": null, "at": "…" }],
"last_ask": { "what": "film", "title": "…", "answer": "gone", "late": true, "by": "Claude Code", "about": 3.04 }
```

`helper` is what the program that draws found on that computer the last time it was run, and null until then. `workshop` and `deaf` are there only when they are true: OpenAdStudio draws and cuts, and its workshop hears no words. `said_yes` is what a guest said yes to lately. `alarm` is in "The alarm clock".

`last_ask` is how the last question of the business ended, for whoever opens `#yes` when it is over: `answer` as in `GET /api/asks/<id>`, and `late` when its half hour passed with nobody there. Null when there was none. Only there too:

- `workspace.without_ads`: why the search for their ads left none to follow and another one would not help. `blocked`, the ad libraries could not be opened, because their agent has no browser; `none`, there was nothing; else null. With any of them the page and `status` go on, and the scenes are written without one.
- `connections.upload_post.barred`: the first thing that keeps their Upload-Post from running an ad, `{ is: "plan" | "account" | "ads", line, url, label }`. It is said before anything is filmed, on the page and in the question, and the account is read again when they come back from putting it right (`launch.mjs barredFromAds`, `lookForAccount`).

First steps, in this order: Upload-Post (done by signing in), the agent, the business, and fal only when there is something to film. The page never speaks of keys, of folders, nor of an engine to choose; of a terminal, only beside the lines that connect an agent; and of ffmpeg, only when what draws found none on the person's computer, with the command for its system (the ones of `server/helper/doctor.mjs commandsFor`). Where a button starts the brain today, it leaves a request and says the sentence to tell their agent: "Do what OpenAdStudio is waiting for". A film to finish is said with the same sentence and needs no request.

**Which AI do you use?** is the first thing asked of who connects an agent when there is a workshop: ChatGPT, Claude, Claude Code, Codex, Grok, Cursor, Gemini, Hermes, OpenClaw, Muse and "Another one", each with its own steps, what to copy, and what makes it come by itself (`web/programs.js`, as their own pages said it on 28 Dec 2026). None of them was tried with the real one but Claude Code and Codex. With no workshop only the ones on a computer are offered (Claude Code, Codex, Gemini CLI, Muse Code, Cursor, OpenClaw and Hermes: `computer` in `programs.js`), because the rest have nowhere to draw a scene nor cut a film.

What connects Claude Code are two lines, the one that adds OpenAdStudio and the one that signs it in; Codex takes one, which does both. The big button copies all of them, to be pasted together (`atOnce`). When they were copied and two minutes later nothing has connected, the page says what may have happened and the line that puts it right: `openadstudio-web` was there already, or the browser was closed (`agent.js late`).

On Home, with no business yet, one line under the first box asks whether they used OpenAdStudio on their computer before, and its button leaves the request `bring-business`. Somebody they let in does not see it.

`<url>/#yes` is what waits for a yes, large, with the sketch or the video it is about beside the amount. Every other page has it in a bar at the top. A page that was open notices a new question by itself, in some ten seconds, and at once when `#yes` is opened.

## Tests

- As in CLAUDE.md, "Tests are sealed". Nothing calls Upload-Post, fal, TikTok or Cloudflare. `scripts/fake-services.mjs` stands in for Upload-Post (sign-in, account, ads), fal (sign-in, relay, files) and a bucket, on loopback, with made-up data. `scripts/fake-bucket.mjs` is a bucket alone, on loopback too, that checks signatures, ends, types and lengths for real.
- The page is tested with no browser: `test/fixtures/web-page/page.mjs openPage({ serve })` runs `web/app.js` over the least document it needs, against made-up states or against the real server (`test/web-page-real.test.mjs`).
- `test/web-whole.test.mjs` is an ad from end to end with the real programs (`test/fixtures/web-whole/programs.mjs`: `openadstudio serve` with a process a person, and the page) and an agent that does what it is told and nothing else, running in a shell the lines that `work` and each brief give it (`folder.mjs` beside it), four times: for somebody who wants signups and has a pixel that hears them, and for a shop that wants sales and has no pixel, each with the videos on the disk and in a bucket. In each there is a restart in the middle of the writing and of the filming, and another person who sees nothing of it. The shop's agent puts the code on a small site, and the made-up TikTok hears what that site really sends. It takes under a minute, and is the first one to run after a change that touches two parts: `--test-name-pattern "a shop.*bucket"` for one of the four.
- `test/web-money-*.test.mjs`, `test/web-newcomer.test.mjs` and `test/web-next-scenes.test.mjs` are what four attackers found on 23 Dec 2026: money and public posts, somebody new, and what a second plan takes away. `test/fixtures/web-panel/kit.mjs openKit()` gives them the page, the tools of an agent and the routes with a ticket over the panel of one person.
- `test/sec-limits.test.mjs` is what nobody can do from outside to the server: make it stand still with a long text, end it with a full disk, take the places of people with ads on, use up what somebody else may ask, or find it open because of a setting that is not what it looks like.
- `test/sec-again-door.test.mjs` is who gets in, looked at once more: a record with no email, an account that changes hands with people in it, connecting again, places for ads that are known to be on, a full disk, and how the panel of one's own computer opens in a browser.
- `test/web-folder.test.mjs` is the folder of each work, with the lines of its brief run as they are written, what is taken of what comes back and how the rest is refused. `test/cut.test.mjs` is what a film is cut from, the brief of the cut and what is taken of an agent's, with `cutByHand` of `test/fixtures/web-helper/business.mjs` in the place of what an agent would do with its own tools. `test/web-helper-work.test.mjs` is the program that draws, command by command.
- `test/web-bring.test.mjs` brings a business from one computer to the server with the real programs, `test/web-import.test.mjs` puts a whole folder in (`test/fixtures/web-bring/computer.mjs` makes that computer for both), and `test/web-work.test.mjs` is what goes wrong between an agent and its work: a window that is closed, a ticket that is lost, two works at once.
- `test/web-workshop.test.mjs` is an agent with no computer, from the ticket to the video, with the real programs; `test/web-workshop-films.test.mjs`, the films that are finished with nobody there; `test/workshop.test.mjs`, the workshop alone, and `test/web-helper-far.test.mjs` what is read and written through it. What each user of the system may see is only tested as root, which is in the container.
- `test/wake.test.mjs` is when an agent is called, with no clock but the one it is given; `test/web-alarm.test.mjs` and `test/web-events.test.mjs`, the calls, to made-up agents of this computer. `test/web-page-agents.test.mjs` has the steps of each AI.
- `test/web-image.test.mjs` is what both images have inside, with no Docker. `test/web-try.test.mjs` is `scripts/try-web.mjs`, and that it leaves nothing running.
- To look at it by hand, on this computer and for nothing: `node scripts/try-web.mjs`, with `--with <folder>` to start from the businesses of a data folder, and `--workshop` to have the workshop too, its own or the one that runs already at `--workshop <address>`. The film that is made up is then the sketch of the scene, so there is something to look at. It starts the stand-ins and the server, says the address and what is made up, and ends all of it with Ctrl+C. The made-up TikTok is told of the ads of that folder first (`world.adopt`, or `POST /control/adopt`), so they have their numbers. `node scripts/fake-services.mjs --port 47600 --folder <scratch> --env <file>` is the stand-ins alone, for a server started by hand. `node scripts/shots-web.mjs <folder>` takes pictures of every state of the page.
- Run with a scratch `HOME`: `HOME=<scratch> node --test test/web-*.test.mjs`.
- Never touch `~/.openads`, `~/.openadstudio`, `~/.claude*`, `~/.codex`, the panel on port 4520, or the folder `../openads`.
