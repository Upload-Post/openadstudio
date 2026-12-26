// Somebody's site with what the guide says put in it (agent/guides/conversions.md), and the browser of who buys there: the
// least there can be, with TikTok's script as scripts/fake-services.mjs gives it. It asks for whatever its pages ask for with
// the `fetch` there is, which in a test only reaches this computer.
import vm from 'node:vm';

/** What there is to put on a site, taken out of the words of the guide as an agent does: the head, the line, and what the site's server sends. */
export function pieces(text) {
  const block = (name) => new RegExp(`\`\`\`${name}\\n([\\s\\S]*?)\\n\`\`\``).exec(text)[1];
  const [, post, headers, body] = /^POST (\S+)\n([\s\S]*?)\n\n([\s\S]*?)\n```/m.exec(text);
  return { head: block('html'), line: block('js'), post, headers: Object.fromEntries(headers.split('\n').map((one) => one.split(': '))), body: JSON.parse(body) };
}

/** What the site does with its banner: as each page opens, and with each answer. */
export const OPENED = "if (localStorage.getItem('cookies') === 'yes') window.ttq?.grantConsent();";
export const YES = "localStorage.setItem('cookies', 'yes'); window.ttq?.grantConsent();";
export const NO = "localStorage.setItem('cookies', 'no'); window.ttq?.revokeConsent();";
/** The line, once for each order: the page that thanks them may be loaded again. */
export const once = (line) => `if (!localStorage.getItem('sent ' + order.id)) { localStorage.setItem('sent ' + order.id, '1'); ${line} }`;

/** Somebody's browser: its cookies, what it keeps from one page to the next, and the pages of `site` it opens. `blocks`: nothing of TikTok gets to it. */
export function somebody(site = 'https://pots.example', { blocks = false } = {}) {
  const jar = new Map();
  const kept = new Map();
  return {
    jar,
    /** Opens a page with these pieces of code in it, in their order. Answers how to run more there. Both end once all they asked for has come. */
    async open(path, ...code) {
      const going = [];
      const window = {
        location: new URL(path, site),
        history: { pushState: (_state, _title, to) => (window.location = new URL(to, window.location)) },
        navigator: { sendBeacon: (to, body) => going.push(fetch(to, { method: 'POST', body })) },
        localStorage: { getItem: (name) => kept.get(name) ?? null, setItem: (name, value) => kept.set(name, value) },
        addEventListener() {},
        URLSearchParams,
        console: { log() {} },
        document: {
          get cookie() {
            return [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
          },
          set cookie(line) {
            const [, name, value] = /^([^=]+)=([^;]*)/.exec(line);
            if (/max-age=0/.test(line)) jar.delete(name);
            else jar.set(name, value);
          },
          createElement: () => ({}),
          getElementsByTagName: () => [{ parentNode: { insertBefore: ({ src }) => blocks || going.push(fetch(src).then((answer) => answer.text()).then((text) => vm.runInContext(text, window))) } }],
        },
      };
      window.window = window;
      vm.createContext(window);
      const run = async (text) => {
        vm.runInContext(text.replace(/<!--.*?-->|<\/?script>/g, ''), window);
        while (going.length) await Promise.all(going.splice(0));
      };
      for (const text of code) await run(text);
      return { run };
    },
  };
}
