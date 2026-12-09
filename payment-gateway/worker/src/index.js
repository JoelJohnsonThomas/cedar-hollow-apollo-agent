// Cloudflare Worker host for the mock payment service. All logic is in ../../core.mjs.
// One Durable Object holds the state, saved to its durable storage after every request,
// so idempotent retries, the "fails once" behavior and the event log survive the object
// being evicted from memory between requests.
import { DurableObject } from "cloudflare:workers";
import { createCore } from "../../core.mjs";
import behaviors from "../../behaviors.json";

const toMap = (entries) => new Map(entries ?? []);

export class PaymentState extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ready = ctx.blockConcurrencyWhile(async () => {
      const saved = (await ctx.storage.get("state")) ?? {};
      this.state = {
        charges: toMap(saved.charges),
        arrangements: toMap(saved.arrangements),
        attempts: toMap(saved.attempts),
        events: saved.events ?? [],
      };
      this.core = createCore({
        behaviors,
        token: env.GATEWAY_TOKEN || null,
        timeoutDelayMs: Number(env.TIMEOUT_DELAY_MS ?? 45_000),
        log: (line) => console.log(line),
        state: this.state,
      });
    });
  }

  async save() {
    const s = this.state;
    await this.ctx.storage.put("state", {
      charges: [...s.charges.entries()],
      arrangements: [...s.arrangements.entries()],
      attempts: [...s.attempts.entries()],
      events: s.events,
    });
  }

  async fetch(request) {
    await this.ready;
    const url = new URL(request.url);
    let body = {};
    if (request.method === "POST") {
      try { body = await request.json(); } catch { body = {}; }
    }
    const out = await this.core.handle({
      method: request.method,
      path: url.pathname,
      query: url.searchParams,
      headers: Object.fromEntries(request.headers),
      body,
    });
    if (request.method === "POST") await this.save(); // persisted before any deliberate delay
    if (out.delayMs) await new Promise((r) => setTimeout(r, out.delayMs));
    return new Response(JSON.stringify(out.body), { status: out.status, headers: { "content-type": "application/json" } });
  }
}

export default {
  async fetch(request, env) {
    const stub = env.STATE.get(env.STATE.idFromName("global"));
    return stub.fetch(request);
  },
};
