#!/usr/bin/env node
// Loads the Cedar Hollow mock CIS into the agent's Apollo mock DB. Safe to re-run:
// it creates missing collections, re-seeds every collection, creates or updates
// every endpoint, and sets the playground personas.
//
// Run it from inside the agent checkout (or pass --agent <id>), after `apollo login`:
//   node <path>/mock/scripts/load-mockdb.mjs [--agent <id>] [--provision] [--dry-run]
//
//   --provision  first run only: create the mock DB and write bundle/src/connections.yaml
//   --dry-run    print the apollo commands without running them

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dbDir = path.join(here, "..", "db");
const argv = process.argv.slice(2);
const dryRun = argv.includes("--dry-run");
const agentIdx = argv.indexOf("--agent");
const agentArgs = agentIdx > -1 ? ["--agent", argv[agentIdx + 1]] : [];

const schema = JSON.parse(readFileSync(path.join(dbDir, "schema.json"), "utf8"));
const { endpoints } = JSON.parse(readFileSync(path.join(dbDir, "endpoints.json"), "utf8"));

function apollo(args, { allowFail = false } = {}) {
  const full = ["--json", "--no-input", "mockdb", ...args, ...agentArgs];
  if (dryRun) { console.log("apollo " + full.map((a) => (/[\s{"]/.test(a) ? `'${a}'` : a)).join(" ")); return { success: true, data: {} }; }
  try {
    const out = execFileSync("apollo", full, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    try { return JSON.parse(out); } catch { return { success: true, raw: out }; }
  } catch (e) {
    const detail = (e.stdout || "") + (e.stderr || "");
    if (allowFail) return { success: false, detail };
    console.error(`\n✗ apollo ${["mockdb", ...args].slice(0, 4).join(" ")} failed:\n${detail.trim()}`);
    process.exit(1);
  }
}
const names = (res, key) => JSON.stringify(res?.data ?? res ?? {}).match(new RegExp(`"${key}":"([^"]+)"`, "g"))?.map((m) => m.split(":")[1].replaceAll('"', "")) ?? [];

if (argv.includes("--provision")) { console.log("• provisioning mock DB and wiring connections.yaml"); apollo(["provision", "--wire"]); }

console.log("• collections");
const existing = new Set(dryRun ? [] : names(apollo(["collections", "list"]), "name"));
for (const c of schema.collections) {
  if (existing.has(c.name)) { console.log(`  = ${c.name}`); continue; }
  apollo(["collections", "create", "--name", c.name, "--schema", JSON.stringify({ columns: c.columns })]);
  console.log(`  + ${c.name}`);
}

console.log("• seed (parents upserted first, then each child collection replaced)");
const ordered = [...schema.collections.filter((c) => c.seedMode === "upsert"), ...schema.collections.filter((c) => c.seedMode !== "upsert")];
for (const c of ordered) {
  const file = path.join(dbDir, "seed", `${c.name}.json`);
  const rows = JSON.parse(readFileSync(file, "utf8"));
  if (!rows.length) { if (!dryRun) apollo(["collections", "truncate", "--name", c.name], { allowFail: true }); console.log(`  ∅ ${c.name} (empty, written by the agent)`); continue; }
  apollo(["seed", "--collection", c.name, "--file", file, "--mode", c.seedMode]);
  console.log(`  ✓ ${c.name}: ${rows.length} rows (${c.seedMode})`);
}

console.log("• endpoints");
const haveEndpoints = new Set(dryRun ? [] : names(apollo(["endpoint", "list"]), "slug"));
for (const e of endpoints) {
  const common = ["--spec", JSON.stringify(e.spec), "--param-schema", JSON.stringify(e.paramSchema), "--description", e.description];
  if (haveEndpoints.has(e.slug)) apollo(["endpoint", "update", e.slug, ...common]);
  else apollo(["endpoint", "create", "--slug", e.slug, ...common]);
  console.log(`  ✓ ${e.slug} (${e.spec.kind})`);
}

console.log("• playground personas");
apollo(["identities", "set", "--file", path.join(dbDir, "personas.json")]);
console.log("  ✓ 32 personas");

console.log("\nDone. Smoke test:\n  apollo mockdb execute --slug verify-account --body '{\"account_id\":\"CH-200101\",\"service_zip\":\"45710\"}'");
