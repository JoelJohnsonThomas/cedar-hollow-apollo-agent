# Notes on building with Apollo-1

From building "Cedar Hollow Payment Plans" on CLI 0.1.119, Beta runtime (engine 0.11.19), on 2026-11-27. Each item says what happened and what would have helped.

## Broken or contradictory
1. **Two writes in one capability: the validator, the advisor and the runtime disagree.**
   - **The validator** refused `changes: [charge, record-plan]` when the second write's body used a value the first write returns. It suggested fusing the two writes or splitting them into two capabilities.
   - **`apollo advise`** recommended keeping both writes in one capability and putting the charge id in the second write's body, which is exactly what the validator refuses.
   - **The runtime**, once the dependency was removed, wrote only the first source on the customer's "yes". The second write produced no trace row at all, not even a refusal (thread `01a21e29-…`).

   A documented rule for how multiple `changes` execute (order, and stopping on failure) would have saved hours.
2. **`default_from` didn't fill in a value.** A conversation fact with `default_from: method.id`, and later `default_from` pointing at a derived fact, was never seeded when the account had exactly one payment method. The policy's `ask:` fired first and asked anyway. A derivation with `coalesce` worked.
3. **The runtime key isn't saved to the vault.** `apollo mockdb provision --wire` saves the *management* key to the vault but not the *runtime* key the wired connection needs (`MOCKDB_TOKEN`). The first `apollo chat --local` then fails with `unresolved-secret`. The only documented fix is `rotate runtime` and storing the new key by hand, while the agent instructions say never to read the local key cache. Provision could save both keys.

4. **The reply writer can contradict the trace.** In one run (S1) the reply said "I couldn't verify it with the ZIP provided" on the very turn the trace shows `verify-account` found the account and `account.id` landed. In other runs, after a plan landed, the reply re-voiced an earlier offer ("a specialist can call you about finishing your plan") although nothing had failed. Both are words with no backing decision. The `ship` stage didn't strike them.

## Confusing or missing
- **No reference for `connections.yaml` in the web docs.** The only HTTP connection template is the comment block that `mockdb wire` writes. Whether an arbitrary external HTTPS service is allowed isn't stated anywhere.
- **Mock DB write specs are undocumented.** I found `values` / `set` with `{param}` / `{value}`, `orderBy` with `dir`, `limit`, and the `gte` filter by trial and error. They all worked, but only the read spec is in the guide.
- **No way to make a mock DB endpoint fail on purpose.** Testing failure handling needs a dependency that fails on purpose, so I had to build and host a separate stub. A per-endpoint error or delay setting would make failure testing native.
- **Hosting a stub is hard now.** Hugging Face Docker Spaces need a paid plan, and Cloudflare quick tunnels expired about every hour during testing, so the stub ended up as a Cloudflare Worker. A small built-in "mock HTTP service" in the platform would remove this.
- **Where the trace is.** `apollo chat --trace --json` puts the trace under `data.message.trace_info`, not `data.trace`. `apollo thread timeline` was the most useful debugging tool I found; it could be mentioned in the quickstart.
- **`unit:` on a number fact** only accepts `minute_of_day`, but the vocabulary page describes it as "what its figures count" in general.

## What worked well
- **Validator messages are excellent.** Nearly every error named the exact fix, for example `internal-column-is-identity`, `speakable-derived-identifier` and `refusal-claims-an-action`.
- **The trace explains every decision with live values.** One example: "terms.down_payment >= terms.min_down held, because Down payment today = 105; minimum = 105". That's exactly what an auditor needs.
- **Relative date tokens and per-session copy-on-write** in the mock DB: time-window rules stay testable, and test conversations never pollute each other.
- **The skills in the checkout** (`.claude/skills/apollo-*`) are thorough. The building and wiring skills plus the reference pages were enough to write a valid program without guessing keys.
