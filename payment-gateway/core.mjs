// Core logic of the mock payment service, shared by the Node server (server.mjs) and the
// Cloudflare Worker (worker/). Pure: takes a request description, returns
// { status, body, delayMs }. Keeps its state in the Maps it is given.
//
// Per-method behaviors (behaviors.json): approve (default), decline (402 card_declined),
// unavailable (503), flaky (503 on the first attempt per key, then approved),
// timeout (recorded as approved, but answered only after timeoutDelayMs).
// Idempotency: Idempotency-Key header > body.idempotency_key > the call's own fields;
// a repeat returns the first result. State is scoped per X-Session-Key (one conversation).

export function createCore({ behaviors = {}, token = null, timeoutDelayMs = 45_000, log = () => {}, state = {} } = {}) {
  const charges = state.charges ?? new Map();
  const arrangements = state.arrangements ?? new Map();
  const attempts = state.attempts ?? new Map();
  const events = state.events ?? []; // recent calls, for test evidence (GET /v1/events)
  const rid = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join("");
  const err = (status, code, message, extra = {}) => ({ status, body: { error: { code, message }, ...extra } });
  const record = (line, session) => {
    log(line);
    events.push({ at: new Date().toISOString(), session, line });
    if (events.length > 500) events.splice(0, events.length - 500);
  };

  async function handle({ method, path, query = new URLSearchParams(), headers = {}, body = {} }) {
    const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    const session = String(h["x-session-key"] ?? "default");
    if (path === "/health") return { status: 200, body: { ok: true } };
    if (path.startsWith("/v1/") && token && h.authorization !== `Bearer ${token}`) return err(401, "unauthorized", "Missing or wrong bearer token.");

    if (method === "POST" && path === "/v1/arrangements") {
      const down = Number(body.down_payment), n = Number(body.instalments);
      if (!body.account_id || !body.method_id || !(down > 0) || !(n >= 1))
        return err(400, "invalid_request", "account_id, method_id, a positive down_payment and instalments are required.");
      const downCents = Math.round(down * 100);
      const idem = String(h["idempotency-key"] || body.idempotency_key || `${body.account_id}:${body.method_id}:${downCents}:${n}`);
      const key = `${session}|arr|${idem}`;
      const behavior = behaviors[body.method_id] ?? "approve";
      const attempt = (attempts.get(key) ?? 0) + 1;
      attempts.set(key, attempt);
      record(`[gateway] POST arrangement session=${session} account=${body.account_id} method=${body.method_id} down=${down.toFixed(2)} x${n} behavior=${behavior} attempt=${attempt} key=${idem.slice(0, 16)}`, session);

      const declinedMsg = "The card issuer declined the down payment. Nothing was charged and no arrangement was made.";
      const existing = arrangements.get(key);
      if (existing?.charge_status === "declined") return err(402, "card_declined", declinedMsg, { replayed: true });
      if (existing) return { status: 200, body: { replayed: true, rows: [existing] } };
      if (behavior === "unavailable" || (behavior === "flaky" && attempt === 1))
        return err(503, "gateway_unavailable", "Payment processor unavailable. Nothing was charged. Safe to retry with the same idempotency key.");

      const declinedNow = behavior === "decline";
      const arrangement = {
        arrangement_id: String(body.plan_id || `PP-${rid(4)}`),
        account_id: body.account_id,
        status: declinedNow ? "not_created" : "active",
        down_payment: (downCents / 100).toFixed(2),
        instalments: n,
        instalment_amount: body.instalment_amount != null ? Number(body.instalment_amount).toFixed(2) : null,
        first_due_date: body.first_due_date ?? null,
        reason_code: body.reason_code ?? null,
        method_id: body.method_id,
        charge_id: `ch_${rid(6)}`,
        charge_status: declinedNow ? "declined" : "approved",
        idempotency_key: idem,
        created_at: new Date().toISOString(),
      };
      arrangements.set(key, arrangement);
      if (declinedNow) return err(402, "card_declined", declinedMsg);
      if (behavior === "timeout") return { status: 201, body: { rows: [arrangement] }, delayMs: timeoutDelayMs };
      return { status: 201, body: { rows: [arrangement] } };
    }

    if (method === "GET" && path === "/v1/arrangements") {
      const account = query.get("account_id");
      const rows = [...arrangements.entries()].filter(([k, a]) => k.startsWith(`${session}|`) && (!account || a.account_id === account)).map(([, a]) => a);
      return { status: 200, body: { rows, count: rows.length } };
    }

    if (method === "GET" && path === "/v1/events") {
      const s = query.get("session");
      const rows = events.filter((e) => !s || e.session === s);
      return { status: 200, body: { rows, count: rows.length } };
    }

    if (method === "POST" && path === "/v1/charges") {
      const amount = Number(body.amount);
      if (!body.account_id || !body.method_id || !(amount > 0)) return err(400, "invalid_request", "account_id, method_id and a positive amount are required.");
      const amountCents = Math.round(amount * 100);
      const idem = String(h["idempotency-key"] || body.idempotency_key || `${body.account_id}:${body.method_id}:${amountCents}`);
      const key = `${session}|${idem}`;
      const behavior = behaviors[body.method_id] ?? "approve";
      const n = (attempts.get(key) ?? 0) + 1;
      attempts.set(key, n);
      record(`[gateway] POST charge session=${session} method=${body.method_id} amount=${amount.toFixed(2)} behavior=${behavior} attempt=${n}`, session);
      const declined = (charge, replayed) => err(402, "card_declined", "The card issuer declined this charge. Nothing was charged.", { ...(replayed ? { replayed: true } : {}), charge });
      const existing = charges.get(key);
      if (existing?.status === "declined") return declined(existing, true);
      if (existing) return { status: 200, body: { replayed: true, charge: existing, rows: [existing] } };
      if (behavior === "unavailable" || (behavior === "flaky" && n === 1))
        return err(503, "gateway_unavailable", "Payment processor unavailable. Nothing was charged. Safe to retry with the same idempotency key.");
      const charge = {
        charge_id: `ch_${rid(6)}`, idempotency_key: idem, account_id: body.account_id, method_id: body.method_id,
        amount: (amountCents / 100).toFixed(2), currency: body.currency ?? "USD", description: body.description ?? null,
        status: behavior === "decline" ? "declined" : "approved", decline_code: behavior === "decline" ? "insufficient_funds" : null,
        created_at: new Date().toISOString(),
      };
      charges.set(key, charge);
      if (charge.status === "declined") return declined(charge, false);
      if (behavior === "timeout") return { status: 201, body: { charge, rows: [charge] }, delayMs: timeoutDelayMs };
      return { status: 201, body: { charge, rows: [charge] } };
    }

    if (method === "GET" && path === "/v1/charges") {
      const idem = query.get("idempotency_key"), account = query.get("account_id");
      if (!idem && !account) return err(400, "invalid_request", "Pass idempotency_key or account_id.");
      const rows = [...charges.entries()].filter(([k, c]) => k.startsWith(`${session}|`) && (idem ? c.idempotency_key === idem : c.account_id === account)).map(([, c]) => c);
      return { status: 200, body: { rows, count: rows.length } };
    }

    const m = /^\/v1\/charges\/([\w-]+)$/.exec(path);
    if (method === "GET" && m) {
      const hit = [...charges.entries()].find(([k, c]) => k.startsWith(`${session}|`) && c.charge_id === m[1]);
      return hit ? { status: 200, body: { charge: hit[1], rows: [hit[1]] } } : err(404, "not_found", "No such charge.", { rows: [] });
    }
    return err(404, "not_found", "No such route.");
  }

  return { handle, charges, arrangements, events };
}
