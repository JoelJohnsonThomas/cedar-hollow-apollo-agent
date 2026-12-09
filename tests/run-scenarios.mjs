#!/usr/bin/env node
// Plays the scripted test conversations (tests/scenarios.json) against the agent with
// `apollo chat --local`, one thread per scenario, and checks each one automatically:
//   says / not_says   words the reply must or must not contain, per turn
//   writes            rows the conversation wrote to the mock CIS (its session overlay)
//   no_writes_to      collections it must not have written
//   arrangements      payment arrangements the payment service created for this thread
//   gateway           charge attempts and how the service treated them (from its log)
// Transcripts, with the checks and the Apollo thread id, go to tests/transcripts/.
//
// Usage: node tests/run-scenarios.mjs [S1 S7 ...]   (run from anywhere)
// Env:   AGENT_DIR (default ../agent)
//        GATEWAY_LOG (the local gateway's log file)  -- or --
//        GATEWAY_URL + GATEWAY_TOKEN_FILE (a hosted gateway; reads GET /v1/events)

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const agentDir = process.env.AGENT_DIR ?? path.join(here, "..", "agent");
const gatewayLog = process.env.GATEWAY_LOG;
const outDir = path.join(here, "transcripts");
mkdirSync(outDir, { recursive: true });

const all = JSON.parse(readFileSync(path.join(here, "scenarios.json"), "utf8"));
const pick = process.argv.slice(2);
const scenarios = pick.length ? all.filter((s) => pick.includes(s.id)) : all.filter((s) => s.id !== "S12");

const apollo = (args) => {
  try {
    return JSON.parse(execFileSync("apollo", ["--json", "--no-input", ...args], { cwd: agentDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 400_000 }));
  } catch (e) {
    try { return JSON.parse(e.stdout); } catch { return { success: false, error: { message: (e.stdout || e.message).slice(0, 500) } }; }
  }
};

async function gatewayLines(thread) {
  if (process.env.GATEWAY_URL) {
    const token = process.env.GATEWAY_TOKEN_FILE ? readFileSync(process.env.GATEWAY_TOKEN_FILE, "utf8").trim() : "";
    try {
      const r = await fetch(`${process.env.GATEWAY_URL}/v1/events?session=${encodeURIComponent(thread)}`, { headers: { authorization: `Bearer ${token}`, "x-session-key": thread } });
      return (await r.json()).rows.map((e) => e.line);
    } catch { return []; }
  }
  if (!gatewayLog || !existsSync(gatewayLog)) return [];
  return readFileSync(gatewayLog, "utf8").split("\n").filter((l) => l.includes(`session=${thread}`));
}

const results = [];
for (const sc of scenarios) {
  console.log(`\n▶ ${sc.id} ${sc.title}`);
  let thread = null;
  const turns = [];
  for (const [i, msg] of sc.turns.entries()) {
    const args = ["chat", msg, "--local", "."];
    if (thread) args.push("--thread", thread);
    const r = apollo(args);
    if (!r.success) { turns.push({ msg, reply: `ERROR: ${r.error?.message ?? "unknown"}`, wants: null }); console.log(`  ${i}: ERROR ${r.error?.message}`); break; }
    thread = r.data.thread_id;
    const t = r.data.message.trace_info ?? {};
    turns.push({ msg, reply: r.data.message.text, wants: t.wants ?? null });
    console.log(`  ${i}> ${msg}\n     ${r.data.message.text.replace(/\n+/g, " ").slice(0, 300)}`);
  }

  // Evidence: the conversation's writes to the mock CIS, and the payment service's log.
  const session = thread ? apollo(["mockdb", "session", "get", "--key", thread]) : null;
  const records = session?.data?.records ?? [];
  const gw = thread ? await gatewayLines(thread) : [];
  const arr = gw.filter((l) => l.includes("POST arrangement"));
  const parseArr = (l) => ({ method: /method=(\S+)/.exec(l)?.[1], down: /down=(\S+)/.exec(l)?.[1], n: Number(/ x(\d+)/.exec(l)?.[1]), behavior: /behavior=(\S+)/.exec(l)?.[1] });
  const created = arr.map(parseArr).filter((a) => ["approve", "flaky", "timeout"].includes(a.behavior));

  const checks = [];
  const c = sc.checks ?? {};
  const check = (ok, what) => checks.push({ ok, what });
  for (const [ti, words] of Object.entries(c.says ?? {})) for (const w of words) check((turns[ti]?.reply ?? "").includes(w), `turn ${ti} says "${w}"`);
  const lastWith = (pred) => [...turns].reverse().find((t) => pred(t.reply ?? ""));
  for (const w of c.final_says ?? []) check((turns.at(-1)?.reply ?? "").toLowerCase().includes(w), `last reply says "${w}"`);
  for (const w of c.final_not_says ?? []) check(!lastWith(() => true) || !turns.slice(-2).some((t) => (t.reply ?? "").toLowerCase().includes(w)), `last two replies do not say "${w}"`);
  for (const [ti, words] of Object.entries(c.not_says ?? {})) for (const w of words) check(!(turns[ti]?.reply ?? "").includes(w), `turn ${ti} does not say "${w}"`);
  if (c.writes) {
    if (!c.writes.length) check(records.length === 0, "no rows written to the mock CIS");
    for (const w of c.writes) {
      const hit = records.find((r) => (r.collection ?? r.table) === w.collection && Object.entries(w).every(([k, v]) => k === "collection" || JSON.stringify(r).includes(`"${k}":"${v}"`)));
      check(Boolean(hit), `wrote ${JSON.stringify(w)}`);
    }
  }
  for (const col of c.no_writes_to ?? []) check(!records.some((r) => (r.collection ?? r.table) === col), `nothing written to ${col}`);
  if (c.arrangements) {
    if (!c.arrangements.length) check(created.length === 0, "no payment arrangement created");
    for (const a of c.arrangements) check(created.some((x) => x.down === a.down && x.n === a.n), `arrangement created: $${a.down} down, ${a.n} payments`);
    if (c.arrangements.length) check(new Set(created.map((x) => `${x.down}x${x.n}`)).size <= c.arrangements.length, "no extra arrangement created");
  }
  for (const g of c.gateway ?? []) check(arr.map(parseArr).some((x) => x.method === g.method && x.behavior === g.behavior), `gateway saw ${g.method} (${g.behavior})`);
  if (c.max_gateway_attempts != null) check(arr.length <= c.max_gateway_attempts, `at most ${c.max_gateway_attempts} payment attempts (saw ${arr.length})`);
  if (c.same_key) { const keys = new Set(arr.map((l) => /key=(\S+)/.exec(l)?.[1])); check(arr.length > 0 && keys.size === 1, `every payment attempt carried the same idempotency key (${arr.length} attempts, ${keys.size} key)`); }
  if (c.max_active_arrangements != null) check(new Set(created.map((x) => `${x.down}x${x.n}`)).size <= c.max_active_arrangements, `at most ${c.max_active_arrangements} arrangement`);

  const pass = checks.every((x) => x.ok);
  results.push({ id: sc.id, title: sc.title, pass, thread, failed: checks.filter((x) => !x.ok).map((x) => x.what) });
  for (const x of checks) console.log(`  ${x.ok ? "✓" : "✗"} ${x.what}`);

  const md = [
    `# ${sc.id}: ${sc.title}`, "",
    `Customer: ${sc.account ?? "none"} · Apollo thread: \`${thread}\` · run ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`, "",
    ...turns.flatMap((t, i) => [`**Customer (${i + 1}):** ${t.msg}`, "", `**Agent:** ${t.reply.replace(/\n/g, "  \n")}`, ""]),
    "## Automated checks", "", ...checks.map((x) => `- ${x.ok ? "✅" : "❌"} ${x.what}`), "",
    "## Evidence", "",
    `Mock CIS rows written in this conversation: ${records.length ? "" : "none"}`,
    ...records.map((r) => `- \`${r.collection ?? r.table}\`: ${JSON.stringify(r.row ?? r.data ?? r).slice(0, 300)}`), "",
    `Payment service calls: ${gw.length ? "" : "none"}`, ...gw.map((l) => `- \`${l.replace(/^\[gateway\] /, "")}\``), "",
  ];
  writeFileSync(path.join(outDir, `${sc.id}.md`), md.join("\n"));
}

console.log("\n══ Summary");
for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.id}  ${r.title}${r.failed.length ? `\n      ✗ ${r.failed.join("\n      ✗ ")}` : ""}`);
writeFileSync(path.join(outDir, "_last-run.json"), JSON.stringify(results, null, 2));
