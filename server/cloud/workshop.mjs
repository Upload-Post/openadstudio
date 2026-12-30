// How the server asks the workshop (server/workshop) for what it does not do itself: drawing, cutting, and keeping the
// files of a piece of work for an agent that has no computer. It is another program, in another container; all that goes
// there is the ticket of one piece of work and what the agent said.

/** A ticket as it was given, out of how an agent says it. */
export const plainTicket = (ticket) => String(ticket ?? '').trim().toLowerCase();
/** Whose work a ticket is, which it says itself (jobs.mjs newTicket), or undefined for what is no ticket. */
export const whoseTicket = (ticket) => /^([0-9a-f]{12})-[0-9a-hjkmnp-tv-z]{20}$/.exec(plainTicket(ticket))?.[1];

/** How long one call may take. The workshop answers in some forty seconds, also that it goes on. */
const CALL_MS = 100_000;
/** How long a film may take to be finished with nobody waiting for it, and how many times it is begun again when what was cutting it stopped. */
const FINISH = { most: 60 * 60_000, tries: 3, pause: 5000 };

const sorry = (said) => ({ content: [{ type: 'text', text: said }], isError: true });
const AWAY = 'What draws and cuts the videos does not answer now. Try again in a minute: nothing you wrote is lost.';

/** `address`: where it listens, inside our own network. `secret`: what only the server and the workshop know. Null with no workshop. */
export function createWorkshopClient({ address, secret, say = () => {}, times = {} } = {}) {
  if (!address) return null;
  const finishing = { ...FINISH, ...times };

  /** One call: `{ content, isError?, over }`, as the workshop answers it. It never throws, unless whoever asked went away. */
  async function call({ ticket, name, args = {} }, signal = null) {
    try {
      const res = await fetch(new URL('/use', address), {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` },
        body: JSON.stringify({ ticket, name, args }),
        redirect: 'error',
        signal: AbortSignal.any([AbortSignal.timeout(CALL_MS), ...(signal ? [signal] : [])]),
      });
      const said = await res.json();
      if (res.ok && Array.isArray(said?.content)) return said;
      say(`the workshop refused a call: ${res.status}`);
    } catch (error) {
      if (signal?.aborted) throw error;
      say(`the workshop does not answer: ${error.cause?.code ?? error.code ?? error.name}`);
    }
    return { ...sorry(AWAY), over: false, away: true };
  }

  return {
    /** One call of an agent, with a ticket that its person's process gave (gateway.mjs inWorkshop): nobody else's gets here. */
    async use({ ticket, name, args }, { signal = null } = {}) {
      const { over: _, away: __, ...said } = await call({ ticket, name, args }, signal);
      return said;
    },
    /** Cuts the films that are ready, or draws what has no sketch, with nobody there: from its ticket until it is over. Never rejects. */
    async finish(ticket) {
      const until = Date.now() + finishing.most;
      let tries = 0;
      let name = 'begin';
      while (Date.now() < until) {
        const said = await call({ ticket, name });
        if (said.over) return true;
        // It goes on by itself, or has to be begun again: what was cutting it stopped, or could not begin.
        if (said.isError) {
          tries += 1;
          if (tries >= finishing.tries) return false;
          await new Promise((done) => setTimeout(done, said.away ? finishing.pause * 6 : finishing.pause));
        }
        name = said.isError ? 'begin' : 'wait';
      }
      return false;
    },
  };
}
