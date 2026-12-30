# Run it on a server

The same OpenAdStudio can run on a server of yours, for you alone or for as many people as you like. Each one opens its address, signs in with their own Upload-Post account and has a place of their own that nobody else sees. Their own AI does the thinking, and what they film is paid with their own fal account.

The server runs no AI and no ffmpeg. It keeps the data and the videos, shows the page, and talks to Upload-Post and fal. The sketches are drawn and the videos cut in one of two places:

- **On each person's computer**, by their own agent: Claude Code, Codex, Cursor, Gemini CLI, OpenClaw, Hermes or Muse Code. A small helper that it starts draws the sketches and brings each film with all it needs, and the agent cuts it into the ad with its own tools. There is nothing else for you to run.
- **In a second container of yours, [the workshop](#the-workshop).** There a program cuts the videos, all in one way, and any AI will do, also one that has no computer, such as ChatGPT, Claude or Grok on the web.

**What you need:**

- A machine that is always on, with **Node.js 22.13 or newer**. Count 80 MB of memory for each person who uses it at the same time.
- An address with **https**, and whatever gives it to you in front of OpenAdStudio: Caddy, nginx, Traefik, Coolify. It has to let videos of up to 200 MB in (in nginx, `client_max_body_size 200m`).
- A **secret**. Make it once, with `openssl rand -base64 32`, and keep a copy somewhere else than on the server. Everybody's sign-ins are locked with it: OpenAdStudio does not start with another one, and if it is lost everybody has to sign in and connect everything again.

## With the videos on the server's disk

```bash
export OPENADSTUDIO_URL=https://ads.example.com    # the address people open
export OPENADSTUDIO_SECRET=...                     # the one you made
export OPENADSTUDIO_DATA=/var/lib/openadstudio          # everything is kept in here: make copies of it
export OPENADSTUDIO_BEHIND_PROXY=1                 # something of yours is in front, and says who is calling
export OPENADSTUDIO_ALLOW=you@example.com          # who may come in, separated by commas; without it, anybody
node bin/openadstudio.mjs serve
```

It listens on `127.0.0.1:4520`, for whatever is in front of it. `OPENADSTUDIO_PORT` and `OPENADSTUDIO_HOST` change that. Somebody taken off `OPENADSTUDIO_ALLOW` is out when it starts again. Write whole emails in it, with no quotes around them: with anything else it does not start, and says why.

With less than 2 GB or 2% of that disk left, nothing new is taken from anybody until there is more. What was paid for still comes, and everybody can go on turning their ads off.

## With the videos in Cloudflare R2

Make a bucket and leave it private: it needs no public address and no CORS rule. Make an R2 API token that can read and write the objects of that bucket alone, and add to what is above:

```bash
export OPENADSTUDIO_STORAGE=r2
export OPENADSTUDIO_R2_ENDPOINT=https://<account id>.r2.cloudflarestorage.com
export OPENADSTUDIO_R2_BUCKET=openadstudio
export OPENADSTUDIO_R2_KEY_ID=...
export OPENADSTUDIO_R2_SECRET=...
```

The films, the videos and the sketches are kept there, and the browser takes them straight from it, by addresses that stop working after an hour or so. The research, the scripts, the chat and the record of what was paid stay in `OPENADSTUDIO_DATA`, so that folder has to be kept too. OpenAdStudio tries the bucket when it starts, and says what is wrong if it cannot use it. Any other storage that speaks S3 works as well, with its region in `OPENADSTUDIO_R2_REGION`.

You can begin with the disk and go to a bucket later: what was on the disk stays there and goes on working. The other way round it does not.

## In a container

There is a `Dockerfile` in this repository. The image has Node 22 and the files of OpenAdStudio, installs nothing else, and runs as a user of its own, not as root.

```bash
docker build -t openadstudio .
docker run -d --name openadstudio --restart unless-stopped --stop-timeout 30 \
  -p 127.0.0.1:4520:4520 -v openadstudio:/data \
  -e OPENADSTUDIO_URL=https://ads.example.com -e OPENADSTUDIO_SECRET=... \
  -e OPENADSTUDIO_BEHIND_PROXY=1 -e OPENADSTUDIO_ALLOW=you@example.com \
  openadstudio
```

- **Everything it keeps is in `/data`.** Without a volume there it goes with the container. A folder of the machine in the place of the volume has to belong to the user the image runs as: `chown 1000:1000 <folder>`.
- **One at a time.** To put a new version, stop the old one first. While it is there, a second one on the same data waits 30 seconds and gives up.
- **It needs up to 30 seconds to close**, and Docker gives 10 unless it is told (`--stop-timeout 30`). A film that is being made is looked for again when it starts, and nothing is paid twice.
- **It needs no privilege of the machine**, so it can be given none. Add these to `docker run`, before the last line:

  ```bash
  --cap-drop ALL --security-opt no-new-privileges --pids-limit 2048 --network openadstudio
  ```

  It runs as a plain user from its first moment, on a port that needs no permission, and starts nothing but Node. The limit counts threads: count a dozen for each person who is in at the same time, so 2048 is for some 150 of them. The network is one of its own (`docker network create openadstudio`), where no other container listens: it has to reach the internet, and nothing else of yours. If what gives you https is a container too, connect that one to it.
- `/healthz` says `ok` while it is well, and the image looks at it by itself every 30 seconds.

## The workshop

It draws the sketches, cuts the drafts and finishes the videos for whoever has no computer to do it on. With it people connect the AI they have (ChatGPT, Claude, Codex, Gemini, Grok, Cursor, OpenClaw, Hermes…) by signing in once, with nothing to install, and a film is finished as soon as it is made, with nobody there.

It is a container apart because it runs ffmpeg and a browser over what those agents write. It keeps no sign-in and no key of anybody, pays nothing and asks no AI.

```bash
docker build -f Dockerfile.workshop -t openadstudio-workshop .
docker network create openadstudio
docker run -d --name openadstudio-workshop --restart unless-stopped --stop-timeout 30 --memory 6g \
  --network openadstudio \
  -e OPENADSTUDIO_URL=https://ads.example.com -e OPENADSTUDIO_WORKSHOP_SECRET=... \
  openadstudio-workshop
```

And the server, in that same network (`--network openadstudio`), is told where it is:

```bash
-e OPENADSTUDIO_WORKSHOP=http://openadstudio-workshop:4530 -e OPENADSTUDIO_WORKSHOP_SECRET=...
```

- **The secret** is another one than the server's: `openssl rand -base64 32`, the same in both.
- **Nobody else has to reach it**: give it no port and no domain. Nor should it reach anything else of yours, because its browser and its ffmpeg open what somebody's agent wrote: put it in a network with the server alone, not in the one of your database. It does have to reach your public address, `OPENADSTUDIO_URL`, because it asks there for the files of each piece of work and sends them back.
- **What it needs**: 2 GB of disk for the image, some more for the work in progress, and one processor core or more for each video made at once. It makes one at a time for each four cores (`OPENADSTUDIO_WORKSHOP_AT_ONCE` says another number) and the rest wait their turn. It begins nothing new with less than 1.5 GB of disk free.
- **It starts as root on purpose.** Each piece of work is done by a user of its own that can see no other's, and only root can start programs as others. Without that it works, and says so in its log.
- **Building it takes some minutes**: it makes its own ffmpeg, with what hears the words of a film. After that it downloads nothing.
- **It keeps nothing**, so it needs no volume and can be stopped at any time. What was being made is begun again.
- Its log says when it starts whether it hears words and draws the cards, and `/healthz` says `ok`.

Without a container: `node bin/openadstudio.mjs workshop`, on a machine with ffmpeg and Chrome. `node bin/openadstudio.mjs --help` lists its settings.

## On Coolify

1. **A new resource** from this repository, with the build pack **Dockerfile** and `/` as the base directory.
2. **Domains**: your address, `https://ads.example.com`. **Ports Exposes**: `4520`. Leave the port mappings empty.
3. **Persistent Storage**: a volume with `/data` as its destination.
4. **Environment Variables**: `OPENADSTUDIO_URL` with that same address, `OPENADSTUDIO_SECRET`, `OPENADSTUDIO_BEHIND_PROXY=1`, `OPENADSTUDIO_ALLOW`, and those of R2 if the videos go there. The build needs none of them: leave them out of it ("Available at Buildtime" off), or the secret stays written in the image.
5. **Advanced**: turn **Consistent Container Names** on. Coolify then stops the old one before it starts the new one, in the place of having the two at once. The page is away for some seconds with each new version, and whoever is working goes on after it.
6. **Health checks**: leave Coolify's own off. The image has one, and Coolify's asks with a program that is not in it.

With the videos on the server's disk, whatever is in front may cut a long upload. Traefik, which Coolify puts there, ends a request after 60 seconds: give it more with `--entrypoints.https.transport.respondingTimeouts.readTimeout=5m` in the settings of the proxy. Cloudflare, if your domain goes through it, takes 100 MB at most on its free plan. With R2 the videos do not go through either of them.

**With [the workshop](#the-workshop)**, a second resource from the same repository, with `/Dockerfile.workshop` as its Dockerfile, no domain, and both in the same network. The name to write in `OPENADSTUDIO_WORKSHOP` is the one of its container, so it needs **Consistent Container Names** too.

[app.openadstudio.com](https://app.openadstudio.com) runs this way. Look at the log of the first start, and at `/healthz`.

## What each person does

They open the address, sign in with Upload-Post, and the page asks which AI they use and gives them its steps, once. They add it as `openadstudio-web`, so whoever has the OpenAdStudio of their own computer in the same Claude Code or Codex keeps both. Then they tell their AI what they want, as in [Run it from Claude Code or Codex](../README.md#run-it-from-claude-code-or-codex), and say yes on the page to whatever costs money. [Which AI you can use](guide.md#which-ai-you-can-use) has all of them.

Whoever lets their AI run the ads can have it come by itself: **Have me come by myself**, on Improve. The server then calls it when there is something to do. It calls only the address each person gives, over https and out to the internet, never into your network.

Whoever used OpenAdStudio on their computer before can bring a business of it whole, with its scenes, its films, its videos and the ads that run: "Bring your business here" on the page, or the same words to their agent. On their computer its folder is put aside, not deleted.

Whoever runs the server can also [put all of them there at once](#put-in-what-somebody-has-on-their-computer).

Without the workshop they need, on their computer, one of those agents, Node.js 20 or newer and an ffmpeg that draws letters and hears words (on a Mac, `brew install ffmpeg-full`). The page says what is missing and how to put it right.

The line of the helper takes it from npm, as `@upload-post/openadstudio`. Until it is there, the line is this one, with a copy of this repository on their computer:

```bash
claude mcp add --scope user openadstudio-helper -e OPENADSTUDIO_URL=https://ads.example.com -- node /path/to/openadstudio/bin/openadstudio.mjs helper
```

On a server there are only filmed scenes: ads cut from your own video, a presenter and your own voice are of the OpenAdStudio that runs on your computer.

They can let others into their ads under Connections, in **People**. With `OPENADSTUDIO_ALLOW`, somebody invited comes in without being on the list, only to those ads.

Whoever wants to leave has **Delete my account** under Connections. It takes away everything there is of them on the server and in the bucket.

## Put in what somebody has on their computer

`openadstudio import` puts every business of the OpenAdStudio of a computer into the account of somebody on the server: the research, the ads that were found, the scenes, the films and the videos, what was paid, the ads that run and their numbers. No key, no sign-in, no choice of Claude or Codex and no log goes with them.

They sign in once at your address first, with the Upload-Post account that has the ad account of those ads. On their computer, with OpenAdStudio closed (`node bin/openadstudio.mjs stop`), pack the businesses and nothing else:

```bash
COPYFILE_DISABLE=1 tar --no-xattrs -C ~/.openadstudio -czf openadstudio.tgz workspaces
```

On the server, unpack it in an empty folder and say whose it is, with the settings the server has:

```bash
mkdir theirs && tar -xzf openadstudio.tgz -C theirs
OPENADSTUDIO_DATA=/var/lib/openadstudio OPENADSTUDIO_SECRET=... node bin/openadstudio.mjs import theirs --email ana@example.com
```

In a container, or on Coolify, all of it is one line, because the settings are there already:

```bash
docker exec -i <container> sh -c 'mkdir /tmp/theirs && tar -xzf - -C /tmp/theirs && node bin/openadstudio.mjs import /tmp/theirs --email ana@example.com; rm -rf /tmp/theirs' < openadstudio.tgz
```

- A folder with a link that leads out of it is not taken. It may come from anybody, and the server has what everybody keeps.
- The server can stay on. That person cannot be in theirs meanwhile: it says so, and you try again some minutes after they leave.
- A business that is there already, with scenes or ads, is not touched, unless you add `--replace`. Then what was there goes away for good.
- If it is cut halfway, do the same again: it goes on from there. Until it is whole nobody sees it.
- What is filmed is not asked to be paid again. What the web version has no use for (voices, faces, recordings) is left out, and it says so.
- Nobody should go on with those businesses on that computer: two OpenAdStudio would each pay, and turn the same ads on.

## To try it on your own computer

```bash
node scripts/try-web.mjs
```

It starts the web version on this computer and says the address to open. With `--workshop` it starts the workshop too, which needs ffmpeg. You come in signed out, as anybody would, and one click signs you in. Upload-Post, TikTok and fal are made up there, so nothing is published and nothing is paid, and it says what else is. With `--with <folder>` it starts from the businesses of an OpenAdStudio data folder, such as a copy of `~/.openadstudio`, which is only read. Ctrl+C ends it, and what was done there goes with it.

With your own accounts instead, so that what you approve is paid:

```bash
OPENADSTUDIO_URL=http://localhost:4700 OPENADSTUDIO_PORT=4700 OPENADSTUDIO_DATA=$HOME/openadstudio-try node bin/openadstudio.mjs serve
```

An address without https is taken only when it is of the same computer. `node bin/openadstudio.mjs --help` lists every setting.
