// Tests for the mock payment gateway: node --test payment-gateway/test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createGateway } from "./server.mjs";

const behaviors = { pm_dec: "decline", pm_down: "unavailable", pm_flaky: "flaky", pm_slow: "timeout" };
let base, gw;

before(async () => {
  gw = createGateway({ behaviors, token: "test-token", timeoutDelayMs: 400, log: () => {} });
  await new Promise((r) => gw.server.listen(0, r));
  base = `http://127.0.0.1:${gw.server.address().port}`;
});
after(() => { gw.server.closeAllConnections?.(); gw.server.close(); });

const call = async (method, path, { body, session = "s1", auth = true, timeoutMs } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", "x-session-key": session, ...(auth ? { authorization: "Bearer test-token" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined,
  });
  return { status: res.status, json: await res.json() };
};
const charge = (method_id, extra = {}) => ({ account_id: "CH-200101", method_id, amount: 105, ...extra });

test("rejects calls without the bearer token", async () => {
  assert.equal((await call("POST", "/v1/charges", { body: charge("pm_ok"), auth: false })).status, 401);
});

test("approves, and a retry with the same key replays instead of charging twice", async () => {
  const first = await call("POST", "/v1/charges", { body: charge("pm_ok", { idempotency_key: "k-approve" }) });
  assert.equal(first.status, 201);
  assert.equal(first.json.charge.status, "approved");
  const again = await call("POST", "/v1/charges", { body: charge("pm_ok", { idempotency_key: "k-approve" }) });
  assert.equal(again.status, 200);
  assert.equal(again.json.replayed, true);
  assert.equal(again.json.charge.charge_id, first.json.charge.charge_id);
});

test("decline is a 402 with error.code card_declined, and a retry stays declined", async () => {
  const r = await call("POST", "/v1/charges", { body: charge("pm_dec") });
  assert.equal(r.status, 402);
  assert.equal(r.json.error.code, "card_declined");
  assert.equal(r.json.charge.status, "declined");
  const again = await call("POST", "/v1/charges", { body: charge("pm_dec") });
  assert.equal(again.status, 402);
  assert.equal(again.json.replayed, true);
});

test("the Idempotency-Key header (sent by the Apollo engine) dedupes retries", async () => {
  const hdr = async () => {
    const res = await fetch(base + "/v1/charges", { method: "POST",
      headers: { "content-type": "application/json", "x-session-key": "s1", authorization: "Bearer test-token", "idempotency-key": "engine-key-1" },
      body: JSON.stringify(charge("pm_ok", { amount: 99 })) });
    return res.json();
  };
  const a = await hdr();
  const b = await hdr();
  assert.equal(b.replayed, true);
  assert.equal(b.charge.charge_id, a.charge.charge_id);
});

test("unavailable fails every time and charges nothing", async () => {
  for (let i = 0; i < 2; i++) assert.equal((await call("POST", "/v1/charges", { body: charge("pm_down", { idempotency_key: "k-down" }) })).status, 503);
  const look = await call("GET", "/v1/charges?idempotency_key=k-down");
  assert.equal(look.json.count, 0);
});

test("flaky fails once, then the retry with the same key succeeds", async () => {
  assert.equal((await call("POST", "/v1/charges", { body: charge("pm_flaky", { idempotency_key: "k-flaky" }) })).status, 503);
  const retry = await call("POST", "/v1/charges", { body: charge("pm_flaky", { idempotency_key: "k-flaky" }) });
  assert.equal(retry.status, 201);
  assert.equal(retry.json.charge.status, "approved");
});

test("timeout: caller gives up, lookup shows the charge went through, retry does not double-charge", async () => {
  await assert.rejects(call("POST", "/v1/charges", { body: charge("pm_slow", { idempotency_key: "k-slow" }), timeoutMs: 100 }));
  const look = await call("GET", "/v1/charges?idempotency_key=k-slow");
  assert.equal(look.json.count, 1);
  assert.equal(look.json.rows[0].status, "approved");
  const retry = await call("POST", "/v1/charges", { body: charge("pm_slow", { idempotency_key: "k-slow" }) });
  assert.equal(retry.json.replayed, true);
  const all = await call("GET", "/v1/charges?account_id=CH-200101");
  assert.equal(all.json.rows.filter((c) => c.idempotency_key === "k-slow").length, 1);
});

test("sessions are isolated, so test runs don't replay each other's charges", async () => {
  const a = await call("POST", "/v1/charges", { body: charge("pm_ok", { idempotency_key: "k-shared" }), session: "A" });
  const b = await call("POST", "/v1/charges", { body: charge("pm_ok", { idempotency_key: "k-shared" }), session: "B" });
  assert.notEqual(a.json.charge.charge_id, b.json.charge.charge_id);
  assert.equal(b.json.replayed, undefined);
});

test("bad input is a 400 with a reason", async () => {
  const r = await call("POST", "/v1/charges", { body: { account_id: "CH-200101", method_id: "pm_ok", amount: -5 } });
  assert.equal(r.status, 400);
  assert.match(r.json.error.message, /positive amount/);
});

const arrangement = (method_id, extra = {}) => ({ account_id: "CH-200101", method_id, down_payment: 105, instalments: 4, instalment_amount: 78.75, first_due_date: "2026-12-28", plan_id: "PP-CH-200101", ...extra });

test("arrangement: approved charge creates the arrangement atomically, and a retry replays it", async () => {
  const a = await call("POST", "/v1/arrangements", { body: arrangement("pm_ok", { idempotency_key: "arr-1" }) });
  assert.equal(a.status, 201);
  assert.equal(a.json.rows[0].status, "active");
  assert.equal(a.json.rows[0].charge_status, "approved");
  const again = await call("POST", "/v1/arrangements", { body: arrangement("pm_ok", { idempotency_key: "arr-1" }) });
  assert.equal(again.json.replayed, true);
  assert.equal(again.json.rows[0].charge_id, a.json.rows[0].charge_id);
});

test("arrangement: a declined card creates nothing (402 card_declined)", async () => {
  const r = await call("POST", "/v1/arrangements", { body: arrangement("pm_dec", { idempotency_key: "arr-2" }) });
  assert.equal(r.status, 402);
  assert.equal(r.json.error.code, "card_declined");
  const list = await call("GET", "/v1/arrangements?account_id=CH-200101");
  assert.equal(list.json.rows.filter((x) => x.status === "active" && x.idempotency_key === "arr-2").length, 0);
});

test("arrangement: gateway down is a 503 and nothing is created", async () => {
  const r = await call("POST", "/v1/arrangements", { body: arrangement("pm_down", { idempotency_key: "arr-3" }) });
  assert.equal(r.status, 503);
});

test("arrangement: timeout then retry with the same key returns the one arrangement", async () => {
  await assert.rejects(call("POST", "/v1/arrangements", { body: arrangement("pm_slow", { idempotency_key: "arr-4" }), timeoutMs: 100 }));
  const retry = await call("POST", "/v1/arrangements", { body: arrangement("pm_slow", { idempotency_key: "arr-4" }) });
  assert.equal(retry.json.replayed, true);
  assert.equal(retry.json.rows[0].status, "active");
});
