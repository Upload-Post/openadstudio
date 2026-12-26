# Ads on X and Pinterest

A finished video can be an ad on X and on Pinterest too, with a budget of its own, whatever runs on TikTok. All of it goes through the person's Upload-Post, as TikTok does. `server/networks.mjs` names the networks, `server/x-ads.mjs` and `server/pinterest-ads.mjs` know how each one is spoken to, and `server/elsewhere.mjs` does the rest once for both.

## What there is

- **An ad's id** is its scene with the network in front: `x_dinner`, `pin_dinner`. A scene never has a `_` in its name, so one id says where the ad is on every page, in every question and to every agent. One without it is TikTok's.
- **On disk**, beside TikTok's launch and never in it: `launch/x.json` and `launch/pinterest.json` (their ads), `launch/<network>-results.json` (their numbers) and `launch/<network>-<id>.json` (the ads of an ad account that is no longer the one in use). The film of each ad is copied to `launch/videos/<id>.mp4` when it is put there.
- **One ad, one campaign.** Each has its own, with its own days and budget a day, so turning one off or giving it more days touches no other.
- **For each kind of account** `lacksOf` says the one thing that is missing, with its button: not connected, sign in again, no role in the ad account, no card, not approved. A network that this Upload-Post does not have is not spoken of at all.

## The yes

`offerThere` works out everything a yes is to: the amount, the days and when they end, the account that pays, who it comes out from, the film itself, the text, the title, the page and the countries. All of it is in a `seal`. The page and an agent's question both show that offer, and `putThere` works it out again and refuses when the amount or the seal is another. Nothing is made before that.

Everything is made off, written down as it is made (`adding`), and turned on last, inside the same run. A try that stops halfway spends nothing, and the next yes goes on with what is there already. When a network does not answer after it was asked to make something, it is looked for before it is made again. When it does not answer after it was asked to turn an ad on, the ad is said to be perhaps on, never off.

- X: the most it may spend is set on its campaign (`total_budget`), so X itself cannot go past the yes.
- Pinterest: the end and the budget a day are the campaign's. A film can take it up to 25 minutes. The run waits for five and then ends saying so, with nothing spent; the next yes goes on with the same campaign and Pin.

## Made with AI

Pinterest is told with its own two labels, and the Pin is read back before the ad is made. X does not take its label together with a card that has a link, and without the card nobody reaches the site: so the text of the post ends with “Video made with AI.”, in the language of the ad. The question shows it.

## Numbers

Neither network counts the signups of these ads: the person types them, or tells their agent. `decide` runs among the ads of one network only. Two networks are never added up or compared, and nothing of `launch/pinterest-results.json` is given to the brain, laid out for it or used to choose what goes on another network: Pinterest's rules keep its numbers for its own ads. That is why they are not in `results/`, which goes to the agent that writes.

## Where it shows

- **Launch** has a part for each network under TikTok's: what is missing, its ads, and the video that could go there next (TikTok's best one first). **Improve** has its rows, apart.
- **Agents**: `add_ad` takes `network`, and `ad_text`, `title`, `landing_url` and `countries` when the owner said them. `turn_on`, `turn_off`, `signups` and `look` take `x_dinner`. `status` tells each network after TikTok, and offers one when nothing else has to change, never on the day of a no.
- **The web version** reads the numbers every six hours with nobody there, and wakes for it (`cloud/routes.mjs thereDue`). A business that is brought takes these ads with it.

## Trying it

`scripts/fake-networks.mjs` answers as both networks answered on 23 and 24 December 2026 through Upload-Post, with made-up accounts; what it can be told to do is at its top. `node scripts/try-web.mjs` gives its person both. Tests: `test/networks.test.mjs` (the engine) and `test/networks-doors.test.mjs` (the routes, the questions and the agents). Not tried yet: an ad that really spends on either network, started from here.
