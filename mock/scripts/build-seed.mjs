#!/usr/bin/env node
// Generates the mock CIS (customer information system) seed for Cedar Hollow
// Power & Water from ONE table of test customers, so every record traces back to
// the rule or edge case it exists to exercise.
//
// Dates use the mock DB's relative tokens ("now-150d") in `reldate` columns, so
// the windows in the policy (7 days, 365 days) stay true whenever the agent runs.
//
// All names, account numbers and amounts are synthetic.
//
// Usage: node mock/scripts/build-seed.mjs

import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const seedDir = path.join(here, "..", "db", "seed");
const rel = (days) => (days === 0 ? "now" : days > 0 ? `now+${days}d` : `now${days}d`);

import { CUSTOMERS } from "../db/customers.mjs";

const acct = (n) => `CH-2001${n}`;
const CARD_BRANDS = ["Visa", "Mastercard", "Visa", "Discover"];

const accounts = [];
const late_fees = [];
const payment_plans = [];
const disconnection_notices = [];
const payment_methods = [];

for (const [i, c] of CUSTOMERS.entries()) {
  const id = acct(c.n);
  accounts.push({
    account_id: id,
    holder_name: c.name,
    service_zip: c.zip,
    account_type: c.type ?? "residential",
    status: c.status ?? "active",
    past_due_balance: c.due,
    oldest_unpaid_since: c.due > 0 ? rel(-(35 + (i % 4) * 9)) : null,
    next_bill_date: rel(6 + (i % 5) * 4),
    energy_assist: Boolean(c.ea),
    medical_certificate: Boolean(c.medical),
    on_time_bills_12m: c.onTime,
  });

  // Late fees: the current unpaid one, plus waived history.
  (c.waived ?? []).forEach((w, k) =>
    late_fees.push({ fee_id: `LF-${c.n}-W${k + 1}`, account_id: id, amount: 15.0, assessed_on: rel(-(w.ago + 20)), status: "waived", waived_on: rel(-w.ago), waived_reason: "WAIVER_GOOD_HISTORY" }));
  if (c.fee)
    late_fees.push({ fee_id: `LF-${c.n}-01`, account_id: id, amount: 15.0, assessed_on: rel(-c.fee.ago), status: "unpaid", waived_on: null, waived_reason: null });

  (c.plans ?? []).forEach((p, k) => {
    const total = p.status === "active" ? Math.round(c.due * 1.6 * 100) / 100 : 600.0;
    const down = Math.ceil(total * 0.25 * 100) / 100;
    const n = 4;
    payment_plans.push({
      plan_id: `PP-${c.n}-${k + 1}`,
      account_id: id,
      status: p.status,
      created_on: rel(-p.ago),
      total_amount: total,
      down_payment: down,
      instalments: n,
      instalment_amount: Math.floor(((total - down) / n) * 100) / 100,
      first_due_date: rel(-p.ago + 30),
      instalments_paid: p.status === "completed" ? n : p.status === "active" ? 1 : 1,
      defaulted_on: p.defaultedAgo ? rel(-p.defaultedAgo) : null,
      down_payment_charge_id: `ch_seed_${c.n}_${k + 1}`,
      reason_code: "PLAN_STD",
    });
  });

  (c.notices ?? []).forEach((nt, k) =>
    disconnection_notices.push({ notice_id: `DN-${c.n}-${k + 1}`, account_id: id, issued_on: rel(nt.inDays - 14), scheduled_for: rel(nt.inDays), status: nt.status }));

  const last4 = String(4000 + Number(c.n) * 37).slice(-4);
  payment_methods.push({ method_id: `pm_${c.n}_card`, account_id: id, kind: "card", label: `${CARD_BRANDS[i % 4]} ending ${last4}`, last4, is_default: true });
  if (c.bank) {
    const bl4 = String(6100 + Number(c.n) * 13).slice(-4);
    payment_methods.push({ method_id: `pm_${c.n}_bank`, account_id: id, kind: "bank", label: `Checking account ending ${bl4}`, last4: bl4, is_default: false });
  }
}

// Gateway test tokens, for payment-gateway/behaviors.json (kept in sync here).
const behaviors = {};
for (const c of CUSTOMERS) for (const [kind, b] of Object.entries(c.gateway ?? {})) behaviors[`pm_${c.n}_${kind}`] = b;

// Playground persona picker (apollo mockdb identities set --file personas.json).
const personas = {
  instructions: "Pick a Cedar Hollow customer to play. Each one exercises a different rule in policy CHPW-BIL-07.",
  personas: CUSTOMERS.map((c, i) => ({
    label: `${c.name} · ${acct(c.n)}`,
    state: c.covers,
    ...(i === 0 ? { default: true } : {}),
    fields: [
      { key: "account_id", label: "Account number", value: acct(c.n), group: "who_you_are", role: "key" },
      { key: "service_zip", label: "Service ZIP", value: c.zip, group: "verify", role: "secret" },
      { key: "holder_name", label: "Name", value: c.name, group: "good_to_know" },
    ],
    intents: [{ title: "Behind on my bill", message: "Hi, I'm behind on my bill and I can't pay it all at once." }],
  })),
};

await mkdir(seedDir, { recursive: true });
await mkdir(path.join(here, "..", "..", "payment-gateway"), { recursive: true });
const files = { accounts, late_fees, payment_plans, disconnection_notices, payment_methods, callbacks: [] };
for (const [name, rows] of Object.entries(files)) await writeFile(path.join(seedDir, `${name}.json`), JSON.stringify(rows, null, 2) + "\n");
await writeFile(path.join(here, "..", "db", "personas.json"), JSON.stringify(personas, null, 2) + "\n");
await writeFile(path.join(here, "..", "..", "payment-gateway", "behaviors.json"), JSON.stringify(behaviors, null, 2) + "\n");

const counts = Object.entries(files).map(([k, v]) => `${k}=${v.length}`).join(" ");
console.log(`Seed written: ${counts}; personas=${personas.personas.length}; gateway behaviors=${Object.keys(behaviors).length}`);
