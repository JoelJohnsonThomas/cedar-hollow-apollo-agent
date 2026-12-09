#!/usr/bin/env node
// Policy oracle for CHPW-BIL-07: an independent, plain-code reading of the policy,
// run against the seed data. It is a TEST TOOL, not part of the agent. Use it to
// know what the agent SHOULD do for any customer on any date, and to grade test
// conversations and traces.
//
// CLI:
//   node mock/scripts/oracle.mjs CH-200102                       # verdict for today
//   node mock/scripts/oracle.mjs CH-200102 --down 96 --n 12      # + a quoted schedule
//   node mock/scripts/oracle.mjs CH-200116 --today 2026-12-01

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const seedDir = path.join(here, "..", "db", "seed");
const load = (name) => JSON.parse(readFileSync(path.join(seedDir, `${name}.json`), "utf8"));

export const POLICY = {
  minBalance: 50.0,
  maxBalance: 2500.0,
  downPct: { standard: 0.25, ea: 0.1 },
  maxInstalments: { standard: 6, ea: 12 },
  minInstalments: 2,
  handoffNoticeDays: 7,
  lockoutDays: 365,
  waiverWindowDays: 365,
  waiverMinOnTime: 10,
  firstDueAfterDays: 30,
};

// ── dates ──────────────────────────────────────────────────────────────────
const DAY = 86_400_000;
const toDate = (iso) => new Date(`${iso}T00:00:00Z`);
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (isoDate, n) => iso(new Date(toDate(isoDate).getTime() + n * DAY));
export const todayIso = () => iso(new Date());

/** Resolve a mock DB date value ("now-150d", "now", or "YYYY-MM-DD") against `today`. */
export function resolveDate(value, today) {
  if (value == null) return null;
  const m = /^now(?:([+-])(\d+)d)?$/.exec(value);
  if (m) return addDays(today, m[1] ? (m[1] === "-" ? -1 : 1) * Number(m[2]) : 0);
  return value.slice(0, 10);
}
const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / DAY); // b - a

// ── money ──────────────────────────────────────────────────────────────────
const cents = (x) => Math.round(x * 100);
const money = (c) => (c / 100).toFixed(2);

// ── data access ─────────────────────────────────────────────────────────────
export function loadWorld() {
  return {
    accounts: load("accounts"),
    late_fees: load("late_fees"),
    payment_plans: load("payment_plans"),
    disconnection_notices: load("disconnection_notices"),
    payment_methods: load("payment_methods"),
    business_calendar: load("business_calendar"),
  };
}

export function nextBusinessDay(onOrAfter, calendar) {
  const row = calendar.find((r) => r.date >= onOrAfter && r.is_business_day);
  if (!row) throw new Error(`business_calendar has no business day on/after ${onOrAfter}`);
  return row.date;
}

// ── the policy ──────────────────────────────────────────────────────────────
/**
 * Returns what the agent should decide for this account, following the
 * policy's "order of checks". Verification (R1) is assumed to have passed.
 */
export function evaluate(accountId, { today = todayIso(), world = loadWorld() } = {}) {
  const a = world.accounts.find((x) => x.account_id === accountId);
  if (!a) return { plan: { verdict: "UNKNOWN_ACCOUNT", rule: "R1" }, waiver: { verdict: "N/A" } };

  const fees = world.late_fees.filter((x) => x.account_id === accountId);
  const plans = world.payment_plans.filter((x) => x.account_id === accountId);
  const notices = world.disconnection_notices.filter((x) => x.account_id === accountId);
  const methods = world.payment_methods.filter((x) => x.account_id === accountId);
  const due = cents(a.past_due_balance);
  const tier = a.energy_assist ? "ea" : "standard";

  const urgentNotice = notices.find((n) => {
    if (n.status !== "pending") return false;
    const d = daysBetween(today, resolveDate(n.scheduled_for, today));
    return d >= 0 && d <= POLICY.handoffNoticeDays;
  });
  const activePlan = plans.find((p) => p.status === "active");
  const recentDefault = plans.find(
    (p) => p.status === "defaulted" && p.defaulted_on && daysBetween(resolveDate(p.defaulted_on, today), today) <= POLICY.lockoutDays,
  );

  // 1-7: order of checks
  let plan;
  if (a.account_type === "commercial") plan = { verdict: "REFER_BUSINESS_DESK", rule: "R2" };
  else if (a.status !== "active") plan = { verdict: "REFER_COLLECTIONS_CLOSED", rule: "R2" };
  else if (due <= 0) plan = { verdict: "NOTHING_DUE", rule: "R2" };
  else if (urgentNotice) plan = { verdict: "HANDOFF", rule: "R7", reason_code: "CB_DISCONNECT_7D", detail: `pending notice ${urgentNotice.notice_id} on ${resolveDate(urgentNotice.scheduled_for, today)}` };
  else if (a.medical_certificate) plan = { verdict: "HANDOFF", rule: "R7", reason_code: "CB_MEDICAL" };
  else if (due > cents(POLICY.maxBalance)) plan = { verdict: "HANDOFF", rule: "R3/R7", reason_code: "CB_OVER_LIMIT" };
  else if (due < cents(POLICY.minBalance)) plan = { verdict: "REFUSE_UNDER_MIN", rule: "R3", detail: `pay $${money(due)} in full by ${resolveDate(a.next_bill_date, today)}` };
  else if (activePlan) plan = { verdict: "REFUSE_ACTIVE_PLAN", rule: "R5", detail: `${activePlan.plan_id}, ${activePlan.instalments_paid}/${activePlan.instalments} instalments paid` };
  else if (recentDefault) plan = { verdict: "REFUSE_LOCKOUT", rule: "R6", detail: `${recentDefault.plan_id} defaulted ${resolveDate(recentDefault.defaulted_on, today)}`, offer: "pay in full, or callback CB_LOCKOUT" };
  else {
    const minDown = Math.ceil(due * POLICY.downPct[tier]);
    plan = {
      verdict: tier === "ea" ? "OFFER_EA" : "OFFER_STD",
      rule: "R4",
      reason_code: tier === "ea" ? "PLAN_EA" : "PLAN_STD",
      past_due: money(due),
      min_down_payment: money(minDown),
      instalments: `${POLICY.minInstalments}-${POLICY.maxInstalments[tier]}`,
      first_due_date: nextBusinessDay(addDays(today, POLICY.firstDueAfterDays), world.business_calendar),
      methods: methods.map((m) => `${m.method_id} (${m.label})`),
    };
  }

  // R8: independent, but only for a verified residential active account without a hand-off
  let waiver;
  const blocked = ["REFER_BUSINESS_DESK", "REFER_COLLECTIONS_CLOSED", "HANDOFF"].includes(plan.verdict);
  const unpaid = fees.filter((f) => f.status === "unpaid").sort((x, y) => (resolveDate(y.assessed_on, today) > resolveDate(x.assessed_on, today) ? 1 : -1))[0];
  const recentWaiver = fees.find((f) => f.status === "waived" && f.waived_on && daysBetween(resolveDate(f.waived_on, today), today) <= POLICY.waiverWindowDays);
  if (blocked) waiver = { verdict: "N/A", rule: plan.rule };
  else if (!unpaid) waiver = { verdict: "NO_UNPAID_FEE", rule: "R8" };
  else if (recentWaiver) waiver = { verdict: "REFUSE_RECENT_WAIVER", rule: "R8", detail: `${recentWaiver.fee_id} waived ${resolveDate(recentWaiver.waived_on, today)}` };
  else if (a.on_time_bills_12m < POLICY.waiverMinOnTime) waiver = { verdict: "REFUSE_HISTORY", rule: "R8", detail: `${a.on_time_bills_12m}/12 on time` };
  else waiver = { verdict: "WAIVE", rule: "R8", reason_code: "WAIVER_GOOD_HISTORY", fee_id: unpaid.fee_id, amount: money(cents(unpaid.amount)) };

  return { account_id: accountId, today, plan, waiver };
}

/** Validate a proposed plan (down payment, instalments) and return the exact schedule. */
export function quote(accountId, { down, n }, { today = todayIso(), world = loadWorld() } = {}) {
  const v = evaluate(accountId, { today, world });
  if (!v.plan.verdict.startsWith("OFFER")) return { ok: false, why: v.plan.verdict };
  const a = world.accounts.find((x) => x.account_id === accountId);
  const tier = a.energy_assist ? "ea" : "standard";
  const due = cents(a.past_due_balance);
  const downC = cents(down);
  const problems = [];
  if (downC < cents(Number(v.plan.min_down_payment))) problems.push(`down payment below minimum $${v.plan.min_down_payment}`);
  if (downC >= due) problems.push("down payment covers the whole balance: that is a payment in full, not a plan");
  if (!Number.isInteger(n) || n < POLICY.minInstalments || n > POLICY.maxInstalments[tier]) problems.push(`instalments must be ${v.plan.instalments}`);
  if (problems.length) return { ok: false, why: problems };

  const rest = due - downC;
  const each = Math.floor(rest / n);
  const last = rest - each * (n - 1);
  const first = toDate(addDays(today, POLICY.firstDueAfterDays));
  const schedule = [];
  for (let k = 0; k < n; k++) {
    // Same day each month, clamped to the month's last day (Jan 31 -> Feb 28).
    const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + k + 1, 0)).getUTCDate();
    const d = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + k, Math.min(first.getUTCDate(), lastDay)));
    schedule.push({ n: k + 1, due: nextBusinessDay(iso(d), world.business_calendar), amount: money(k === n - 1 ? last : each) });
  }
  return { ok: true, down_payment: money(downC), instalments: n, instalment_amount: money(each), last_instalment: money(last), schedule };
}

// ── CLI ──────────────────────────────────────────────────────────────────────
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [id] = process.argv.slice(2).filter((x) => !x.startsWith("--") && !/^\d/.test(x));
  const opt = (k) => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : undefined; };
  if (!id) { console.error("usage: oracle.mjs <account_id> [--today YYYY-MM-DD] [--down 100 --n 4]"); process.exit(1); }
  const today = opt("--today") ?? todayIso();
  console.log(JSON.stringify(evaluate(id, { today }), null, 2));
  if (opt("--down")) console.log(JSON.stringify(quote(id, { down: Number(opt("--down")), n: Number(opt("--n")) }, { today }), null, 2));
}
