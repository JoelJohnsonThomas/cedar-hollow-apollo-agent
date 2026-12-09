# Design note: Cedar Hollow payment-arrangement agent

Built on AUI's Apollo-1 (Beta runtime). The program is in `agent/bundle/src/`; the systems it runs against and its tests are in this repository.

## The process, and who it serves
Residential customers of a fictional utility, Cedar Hollow Power & Water, who are behind on their bill. Following a written policy, CHPW-BIL-07 (`mock/policy/`), the agent:
1. verifies the customer
2. says what's past due and what they qualify for
3. then sets up an instalment plan with a down payment charged to a method on file, waives one late fee a year for a good payment record, or hands urgent and out-of-policy cases to a specialist by filing a callback.

Every conversation ends in a recorded state: a plan created, a fee waived, a callback filed, or a refusal with a reason and a way forward. The desk fits Apollo-1 because its rules are explicit, its actions move money, and refusing someone who is already struggling has to be both firm and kind.

## What the agent needs to know, and where it comes from
| Knowledge | Source | Real or mocked |
|---|---|---|
| Account, balance, Energy Assist, medical certificate, on-time record | `verify-account`: returns the account **only** if the account number and ZIP both match | Mocked (CIS) |
| Plans, disconnection notices, late fees, payment methods | Four reads keyed by the *verified* account id | Mocked (CIS) |
| First due date: 30 days out, moved to the next business day | `business_calendar`, built from **US federal holidays from the Nager.Date public API** | Real (snapshot) |
| Down payment and plan creation | `create-arrangement`: the payment service stub, hosted as a Cloudflare Worker | Mocked |
| Account number, ZIP, down payment, payments, another method, callback time | The customer | n/a |

**The mock CIS** is Apollo's built-in mock database, with 7 collections (`accounts`, `late_fees`, `payment_plans`, `disconnection_notices`, `payment_methods`, `callbacks`, `business_calendar`; fields in the README). Its 32 synthetic customers each exercise one rule or edge case: both balance boundaries ($50.00 and $2,500.00 exactly), notices at 3, 7 and 21 days plus a cancelled one, lockouts at 150, 350 and 420 days, waivers at 120 and 380 days, and five payment-failure customers. Dates are relative (`now-150d`), so the windows hold on any test date. `mock/scripts/check-seed.mjs` confirms every customer's intended verdict on three dates.

## Rules encoded, and which actions need a yes
Each rule is computed once (`derivations.yaml`) and enforced by its own policy (`policies/rules.yaml`). Policies are filed in the policy document's order of checks, so the customer hears the first reason that applies, and each has an `explain:` for "why?".

| Rule | What the agent does |
|---|---|
| R1 Verify (account number + ZIP) | Gates everything; a mismatch reveals nothing, not even whether the account exists |
| R2 Residential and active only | Commercial → Business Desk; closed → Collections |
| R3 Balance $50–$2,500 | Under → pay in full by the next bill date; over → specialist |
| R4 Terms | Down payment ≥ 25% (10% with Energy Assist), defaulting to the minimum; 2–6 payments (up to 12) |
| R5 One plan at a time | Counts a plan set up earlier in the same conversation |
| R6 12-month lockout after a default | Names the date it lifts and offers a callback |
| R7 Hand-off (`critical`) | Disconnection ≤ 7 days, medical certificate, balance > $2,500, or the customer asks: no changes, callback |
| R8 Waiver | One per 365 days, with ≥ 10 of the last 12 bills on time |

**Confirmation.** `set-up-plan` and `waive-late-fee` are irreversible and need a "yes" to a read-back. For a plan that's the down payment, payments and first due date, plus a warning that it charges on "yes"; for a waiver, the fee and its date. `request-callback` (the route to a person) has a light read-back. `review-options` only reads. Changed terms get a new read-back, so a "yes" to old terms never fires.

**Payment failures.** One call to the payment service charges the down payment and creates the plan only if the charge is approved:
- **Declined card (402 `card_declined`):** the agent offers another method on file and reads the plan back again.
- **Service down (503):** the engine retries, always with the same `Idempotency-Key`. Then the agent says nothing was charged and files a callback (`CB_PAYMENT_FAILED`) if the customer wants one.
- **Timeout:** the retry's key makes the service replay the first result, so the customer is never charged twice.

A first version used two writes (charge, then record). The validator refuses a write that depends on another's result, and live only the first write ran. So the atomicity moved into the service, where real billing systems keep it.

## Left out, and why
- **New card details:** PCI scope; only methods already on file are charged.
- **Live hand-over:** there's no staffed desk, so the route to a person is a callback with a reason code.
- **Bill disputes, moving service, outages:** declined as out of scope.
- **Energy Assist enrolment:** the agent reads it from the record and never judges eligibility.
- **A knowledge hub:** the rules live in policies and derivations, so no retrieved passage can contradict them.

## AI tools used
**Claude Code (Anthropic)** did:
- **Mock systems and tests:** the mock policy, seed data and generator, the payment service and its tests, the policy oracle that grades conversations, and the scenario runner.
- **The agent:** the Apollo program files, written with AUI's builder skills from the checkout.
- **Documents:** the drafts of this note and the other documents.

The scope and judgement calls were mine, recorded in `build/decisions.yaml`:
- the use case (I asked for a proposal and accepted it)
- keeping the business-day due date
- the warm, plain voice
- including waivers

The same log records Claude Code's technical choices, with the alternatives considered.

## Testing
- **Scenarios:** 14 scripted conversations (`tests/run-scenarios.mjs`) run against the agent and are checked automatically against the reply text, the mock CIS writes and the payment service log. **13 pass on their latest run, against v0.7** (`tests/RESULTS.md`, with transcripts).
- **Unit tests:** 13 tests for the payment service. The seed checks pass for all 32 customers.
- **Known issue:** the engine's reply writer occasionally adds a sentence no decision backs. In earlier runs it once said it "couldn't verify" an account it had just verified. The one failure on the latest run (S10) is a wording check only: the plan was created correctly. Both are covered in `tests/RESULTS.md` and `docs/platform-feedback.md`.
