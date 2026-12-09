#!/usr/bin/env node
// Writes tests/RESULTS.md from the transcripts of the latest run of each scenario.
// Usage: node tests/make-results.mjs   (add one-sentence notes on failures in notes.json)
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const scenarios = JSON.parse(readFileSync(path.join(here, "scenarios.json"), "utf8"));
const notes = existsSync(path.join(here, "notes.json")) ? JSON.parse(readFileSync(path.join(here, "notes.json"), "utf8")) : {};
const order = (id) => Number(id.slice(1));
const rows = scenarios.sort((a, b) => order(a.id) - order(b.id)).map((s) => {
  const file = path.join(here, "transcripts", `${s.id}.md`);
  if (!existsSync(file)) return `| ${s.id} | ${s.title} | not run | |`;
  const md = readFileSync(file, "utf8");
  const failed = [...md.matchAll(/^- ❌ (.*)$/gm)].map((m) => m[1]);
  const ok = !failed.length && /^- ✅/m.test(md);
  const run = /run (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) UTC/.exec(md)?.[1] ?? "";
  const note = notes[s.id] ?? (failed.length ? `Failed: ${failed.join("; ")}.` : "");
  return `| [${s.id}](transcripts/${s.id}.md) | ${s.title} | ${ok ? "PASS" : "FAIL"} | ${run} | ${note} |`;
});
const pass = rows.filter((r) => r.includes("| PASS |")).length;
writeFileSync(path.join(here, "RESULTS.md"), [
  "# Test results", "",
  `**${pass} of ${rows.length} scripted conversations pass.** Each was played turn by turn against the live agent (\`apollo chat --local\`, Beta runtime) by \`tests/run-scenarios.mjs\`, and checked automatically against the reply text, the rows written to the mock CIS in that conversation, and the payment service's log. Expected figures come from the policy oracle (\`mock/scripts/oracle.mjs\`). Every transcript includes its Apollo thread id, so the full trace can be opened with \`apollo thread timeline <id>\`.`, "",
  "| # | What it proves | Result | Run (UTC) | Notes |", "|---|---|---|---|---|", ...rows, "",
].join("\n"));
console.log(`RESULTS.md: ${pass}/${rows.length} pass`);
