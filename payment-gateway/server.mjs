#!/usr/bin/env node
// Mock payment service for Cedar Hollow Power & Water -- the Node host. A stub: no card
// data, no money. The dependency that FAILS ON PURPOSE. The logic is in core.mjs (shared
// with the Cloudflare Worker in worker/).
//
//   POST /v1/arrangements   charge the down payment + create the arrangement, atomically
//   GET  /v1/arrangements?account_id=…
//   POST /v1/charges        a bare charge (tests)
//   GET  /v1/charges?idempotency_key=… | ?account_id=…   ·   GET /v1/charges/:id
//   GET  /v1/events?session=…   recent calls, for test evidence
//   GET  /health
//
// Env: PORT (8787; 7860 in the Dockerfile) · GATEWAY_TOKEN (if set, every /v1 call needs
// "Authorization: Bearer <token>") · TIMEOUT_DELAY_MS (45000)

import http from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createCore } from "./core.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

export function createGateway({
  behaviors = JSON.parse(readFileSync(path.join(here, "behaviors.json"), "utf8")),
  token = process.env.GATEWAY_TOKEN || null,
  timeoutDelayMs = Number(process.env.TIMEOUT_DELAY_MS ?? 45_000),
  log = (line) => console.log(line),
} = {}) {
  const core = createCore({ behaviors, token, timeoutDelayMs, log });

  const readBody = (req) =>
    new Promise((resolve, reject) => {
      let raw = "";
      req.on("data", (c) => { raw += c; if (raw.length > 64_000) req.destroy(); });
      req.on("end", () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error("invalid JSON")); } });
      req.on("error", reject);
    });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    let out;
    try {
      const body = req.method === "POST" ? await readBody(req) : {};
      out = await core.handle({ method: req.method, path: url.pathname, query: url.searchParams, headers: req.headers, body });
    } catch (e) {
      out = { status: 400, body: { error: { code: "invalid_request", message: e.message } } };
    }
    if (out.delayMs) await new Promise((r) => setTimeout(r, out.delayMs));
    if (res.destroyed) return;
    res.writeHead(out.status, { "content-type": "application/json" });
    res.end(JSON.stringify(out.body));
  });

  return { server, charges: core.charges, arrangements: core.arrangements };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 8787);
  const { server } = createGateway();
  server.listen(port, () => console.log(`[gateway] listening on :${port}${process.env.GATEWAY_TOKEN ? " (bearer auth on)" : " (no auth: set GATEWAY_TOKEN before exposing it)"}`));
}
