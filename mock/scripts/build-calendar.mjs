#!/usr/bin/env node
// Builds mock/db/seed/business_calendar.json from REAL data: US public holidays
// from the free Nager.Date API (https://date.nager.at, no key needed).
// One row per calendar day in the covered range, with is_business_day = false on
// weekends and nationwide (global) US public holidays.
//
// Usage: node mock/scripts/build-calendar.mjs [--from 2026-11-01] [--to 2028-03-31]

import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "..", "db", "seed", "business_calendar.json");

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : fallback;
};
const from = arg("--from", "2026-11-01");
const to = arg("--to", "2028-03-31");

const years = [];
for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) years.push(y);

const holidays = new Map(); // "YYYY-MM-DD" -> name
for (const year of years) {
  const url = `https://date.nager.at/api/v3/PublicHolidays/${year}/US`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Nager.Date ${url} -> HTTP ${res.status}`);
  for (const h of await res.json()) {
    if (h.global) holidays.set(h.date, h.name); // skip state-only holidays
  }
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const rows = [];
for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
  const date = d.toISOString().slice(0, 10);
  const weekday = WEEKDAYS[d.getUTCDay()];
  const weekend = weekday === "Saturday" || weekday === "Sunday";
  const holiday = holidays.get(date) ?? null;
  rows.push({ date, weekday, is_business_day: !weekend && !holiday, holiday_name: holiday });
}

await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(rows, null, 2) + "\n");
console.log(`Wrote ${rows.length} days (${[...holidays.keys()].filter((k) => k >= from && k <= to).length} holidays) to ${path.relative(process.cwd(), out)}`);
