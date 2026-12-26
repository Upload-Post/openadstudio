# How to put it on their site

You do this in the code of the owner's site, on a branch, and they publish it. From then on TikTok hears of each {{one}}, says which ad brought it, and can look for more people like that. If the code of the site is not on this computer, ask the owner where it is.

**Never:**

- publish the site, or the container of a tag manager. That is theirs;
- ask for a token or a password here, or write one in the code;
- put an Upload-Post key in a site: it opens their whole account;
- change or take away another TikTok pixel, or anything else that counts there;
- send an email, a phone or a name of a customer, not even scrambled, unless the owner said yes to exactly that.

## 1. Look first

What is the site made with? For Shopify, WooCommerce, Wix, Webflow or a tag manager, go to the last part.

Look for `ttq.load(` and `analytics.tiktok.com` in its code, and in the page as people get it: a tag manager or an app may put them there.

- `{{pixel_code}}` is there already: leave its code as it is, and go to step 3.
- There is another code: it is of another ad account, or of somebody else. Leave it as it is and put this one beside it. The line of step 4 speaks to this one alone.
- There is none: go on.

## 2. The code of the pixel

In the `<head>` of every page, as high as it can be:

```html
{{base_code}}
```

- It goes in the one file that writes the head of all of them: the layout, the base template or, in an app of a single page, its `index.html`. Once: the pixel notices by itself when the address changes. Leave it as it is, out of whatever bundles or defers the site's scripts.
- A content security policy has to let in this code, which is written in the page, and `https://analytics.tiktok.com` for scripts and for connections. The console of the browser names anything else it stops.
- `ttq.holdConsent()` is there on purpose: nothing is sent until step 3 says so.

## 3. The banner of cookies

In Europe the law asks for a yes before anything is sent, and it goes by who visits the site, not by where the ads are shown ({{market}}).

- **The site has a banner.** Where it takes the answer, call `ttq.grantConsent()` when they accept, and `ttq.revokeConsent()` when they refuse or take it back. On the next pages the code holds again: call `ttq.grantConsent()` as each one opens, if they had accepted.
- **It has none, and people in Europe visit it.** Stop here and tell the owner: they need one, and which one is for them to say.
- **It has none, and nobody in Europe visits it.** Take out the line `ttq.holdConsent();`, and tell the owner that you did and why.
- **Another TikTok pixel is on the page.** These calls speak for that one too. If it is only loaded after a yes, load this one in the same place, without `ttq.holdConsent();`. If it waits for nobody, it will wait from now on: tell the owner before you do it.

## 4. The moment

It is when {{certain}}. {{not_the_press}}

There, in the browser of whoever did it:

```js
{{event_line}};
```

- `{{event}}` is written exactly so. `{{thing}}` is whatever the site calls it.
{{worth}}- `event_id` is the number the site has for that {{thing}}, as text. TikTok counts the same number once. Never a new one each time the page is drawn, and never a name or an email.
- Once for each. People go back to a page of thanks, and load it again: send it when the {{thing}} has just been made, or remember in their browser that it was sent.
- When the page changes right after, the event can be lost on the way. Send it from the page that opens next.
- Nothing of the site may wait for it or need it: somebody who blocks ads may have no `ttq` at all (`window.ttq?.`).

## 5. Which ad it was

The address each ad opens carries `utm_content`, which is the ad, and `ttclid`, which is TikTok's. Keep both when they arrive, for 28 days, and write them down with the {{thing}}. With the first, the owner can count by themselves; the second is for step 6. If their database has to change for it, ask them first. Without this step TikTok counts all the same.

## 6. From their server too

Only if the owner wants it: some browsers block TikTok, and their own server misses nobody. Where it writes the {{thing}} down, and only for people who accepted the cookies:

```
POST https://business-api.tiktok.com/open_api/v1.3/event/track/
Access-Token: <TIKTOK_EVENTS_TOKEN>
Content-Type: application/json

{{server_body}}
```

- With the same `event` and the same `event_id` as the page TikTok counts one, not two.
- It answers 200 even when it says no: `code` 0 is a yes, and `message` says why not. Send it after answering the customer, and never let it stop a {{one}}. Write down what it says when it is a no.
- The owner makes the token in TikTok's Events Manager (the pixel, Settings, Generate Access Token) and keeps it with the secrets of their site as `TIKTOK_EVENTS_TOKEN`. You only write that name.

## 7. Try it

On this computer or on a preview, and never with a real card. With the cookie `pixel_debug=true` the pixel says what it does in the console, in lines with `[TT]`.

1. Before the banner is answered, no event goes to `analytics.tiktok.com`.
2. Accept, and make one {{one}}: one `{{event}}` goes out, with its `event_id`{{and_worth}}.
3. Load that page again: nothing else goes out or, at most, the same `event_id`.
4. With step 6, the server sends the same `event_id`.

TikTok counts the one you make as one more, of no ad. That is also how it comes to know of it: tell the owner.

## 8. Hand it over

Show the owner what changed, in few words: in which files, what is sent and when. They publish it. Once it is on the site that people see:

- `conversion {"action":"installed","where":"<the file>","how":"code","server":false,"pixel":"{{pixel_code}}"}`, with `"server":true` after step 6.
- Some hours later, `conversion {"action":"check"}`: TikTok takes 2 to 4 hours to show what it heard.

## A site that is not in code

They sign in, install and publish. Tell them what to press, or do it in their browser with them there. Then `installed` with `"how":"app"` or `"how":"tag manager"`.

- **Shopify:** TikTok's own app, with this ad account and this pixel. Data sharing at Enhanced sends from the server too. It tells of each payment by itself: with code beside it, each one would count twice.
- **WooCommerce:** TikTok's plugin. Connect it to `{{pixel_code}}` instead of making another pixel, and take out older code of TikTok first, with the owner's word.
- **WordPress without a shop:** that plugin does not do this there. The code of step 2 goes in the head of the theme, or in a plugin of theirs that writes there, and the line of step 4 where the form says that it was sent.
- **Wix:** its TikTok integration tells of payments, accounts and forms by itself.
- **Webflow:** the code of step 2 goes in Site settings, Custom code, Head, which needs a paid plan. A form there opens no page: a small script sends the line of step 4 when Webflow shows that it was sent.
- **A tag manager:** TikTok's Events Manager puts the pixel in the container by itself, and its last step publishes it. Then a tag with the line of step 4, on what says that the {{one}} is done.

If one of them makes a pixel of its own, that is the one to use: put its code in `installed`.
