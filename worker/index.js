// The Cloudflare version of the relay: a Worker that hands every request to one Durable Object ("main"). The Durable
// Object keeps the relay's data itself (lib/persisted-store.js), so no outside database is needed, and because there
// is exactly one, a PC's check-in and Claude's request always meet in the same place.
//
// Settings (Cloudflare → the Worker → Settings → Variables and Secrets): PRIVATE_NUMBERS (secret, optional),
// PUBLIC_URL (optional, for a custom domain), ALLOWED_REDIRECT_HOSTS, MAX_DEVICES (optional).

import { DurableObject } from 'cloudflare:workers';
import { route, bodyLimitRefusal } from '../lib/router.js';
import { PersistedStore } from '../lib/persisted-store.js';

const SETTINGS = ['PRIVATE_NUMBERS', 'PUBLIC_URL', 'ALLOWED_REDIRECT_HOSTS', 'MAX_DEVICES'];
const HOUR = 3600 * 1000;

function useSettings(env) {
  // Workers AI (speech-to-text for voice notes, text-to-speech for send_voice): see lib/media.js.
  globalThis.__wamAi = env.AI || null;
  // The shared relay code reads its settings from process.env (as on Vercel).
  globalThis.process ??= { env: {} };
  process.env ??= {};
  for (const key of SETTINGS) {
    if (typeof env[key] === 'string') process.env[key] = env[key];
    else delete process.env[key];
  }
}

export class Relay extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    useSettings(env);
    ctx.blockConcurrencyWhile(async () => {
      this.store = new PersistedStore(ctx.storage.sql);
      if (!(await ctx.storage.getAlarm())) await ctx.storage.setAlarm(Date.now() + HOUR);
    });
  }

  async fetch(request) {
    useSettings(this.env);
    return route(request, this.store);
  }

  /** Once an hour: forget old commands, used codes, expired tokens and PCs not seen for 60 days. */
  async alarm() {
    this.store.prune();
    await this.ctx.storage.setAlarm(Date.now() + HOUR);
  }
}

export default {
  async fetch(request, env) {
    // A body that says it is too large is refused here, before it reaches the Durable Object (which reads every body
    // with the same limits as it streams in, for clients that leave Content-Length out).
    const refusal = bodyLimitRefusal(request);
    if (refusal) return refusal;
    return env.RELAY.get(env.RELAY.idFromName('main')).fetch(request);
  },
};
