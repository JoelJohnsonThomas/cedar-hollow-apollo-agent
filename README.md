# Cedar Hollow Payment Plans

**A rule-driven customer-service agent for a utility's payment-arrangement desk, built on [AUI's Apollo-1](https://docs.aui.io/introduction).**

Customers who are behind on their power and water bill chat with the agent. It verifies them, says what they owe and what they qualify for, and then:
- sets up an instalment plan and charges the down payment,
- waives one late fee a year for customers with a good payment record, or
- hands urgent cases to a specialist callback.

Every decision follows a written policy, and the agent can say why.

> Cedar Hollow Power & Water is a fictional company. All customers, accounts and payments are synthetic. No real money moves.

```
Customer: Hi, I can't pay my whole bill. Account CH-200105, ZIP 45711.
Agent:    $540.00 is past due on your account. A plan needs a down payment of at least
          $135.00 today, then 2 to 6 monthly payments. The first would be due December 30.
Customer: Minimum down and 3 monthly payments.
Agent:    A down payment of $135.00 is charged today to your payment method on file, then
          3 monthly payments of $135.00, the first due December 30. The down payment is
          charged as soon as you say yes. Shall I go ahead?
Customer: Yes, go ahead.
Agent:    You're all set: the down payment went through and your payment plan is in place.
```

## Highlights
- **Rules as declarations, not prompts.** The agent is an Apollo-1 program of typed YAML: facts, sources, derivations, policies and capabilities. Each of the 8 policy rules is computed once and enforced by its own policy, in the policy's order of checks, with a refusal, a way forward and an explanation for "why?".
- **Nothing leaks before verification.** Account data exists only when the account number **and** the service ZIP match. Every other read is keyed by the verified id.
- **Money needs a yes.** Plans and fee waivers are read back and run only on the customer's confirmation. Changed terms get a new read-back.
- **Atomic payments, never charged twice.** One call to the payment service charges the down payment and creates the plan only if the charge is approved. Retries carry the same `Idempotency-Key`.
- **Failures on purpose.** The payment service declines some test cards, is down for one customer, fails once for another and times out for a third. Each failure path is tested.
- **Tested against an oracle.** An independent plain-code reading of the policy computes the right outcome for every test customer. Fourteen scripted conversations run against the live agent and are checked against the reply text, the database writes and the payment log.

## Architecture

```mermaid
flowchart LR
  C[Customer chat] --> A[Apollo-1 agent<br/>agent/bundle/src]
  A -->|verify, read accounts,<br/>plans, notices, fees| DB[(Mock CIS<br/>Apollo mock DB)]
  A -->|waive fee, file callback| DB
  A -->|create arrangement:<br/>charge + plan, atomic| PS[Payment service<br/>Cloudflare Worker]
  A -->|first due date| CAL[(Business calendar<br/>US holidays, Nager.Date)]
```

| Capability | What it does | Confirmation |
|---|---|---|
| `review-options` | Verifies the customer; states the balance and what they qualify for, or why not | read-only |
| `set-up-plan` | Charges the down payment and creates the instalment plan, atomically | read-back + yes |
| `waive-late-fee` | Waives the unpaid late fee when the record qualifies | read-back + yes |
| `request-callback` | Files a specialist callback with a reason code: the agent's way to a person | light read-back |

The rules are in [`mock/policy/CHPW-BIL-07-payment-arrangements.md`](mock/policy/CHPW-BIL-07-payment-arrangements.md). The design reasoning is in [`docs/design-note.md`](docs/design-note.md), and each construct choice is in [`agent/bundle/build/decisions.yaml`](agent/bundle/build/decisions.yaml).

## Repository layout

| Path | What it is |
|---|---|
| `agent/bundle/src/` | The Apollo-1 program: vocabulary, sources, derivations, policies, 4 capabilities, connections |
| `agent/bundle/build/` | The spec (one card per capability) and the decision log |
| `mock/policy/` | The written policy the agent enforces |
| `mock/db/` | Mock CIS: collection schemas, endpoint specs, seed data, playground personas |
| `mock/scripts/` | Seed and calendar builders, the mock DB loader, the policy oracle, the seed checker |
| `payment-gateway/` | Payment service: one core (`core.mjs`), a Node host and a Cloudflare Worker host, with tests |
| `tests/` | Scenario runner, 14 scripted conversations, transcripts and results |
| `docs/` | Design note, roadmap, notes on building with Apollo-1 |

## Run it

Needs Node 20+ and the Apollo CLI (`npm install -g @aui.io/apollo`).

```bash
# Check the data against the policy (no login needed)
node mock/scripts/check-seed.mjs          # every customer gets its designed verdict on 3 dates; all rules covered
node --test payment-gateway/test.mjs      # payment service: atomic arrangement, decline, outage, timeout, no double charge
node mock/scripts/oracle.mjs CH-200102 --down 150 --n 12   # what the policy says for one customer

# Load the mock CIS into your agent's Apollo mock DB (from inside the agent checkout)
apollo login
node <repo>/mock/scripts/load-mockdb.mjs --provision    # first time; afterwards drop --provision

# Host your own payment service (see payment-gateway/README.md), then play the conversations
GATEWAY_URL=<service url> GATEWAY_TOKEN_FILE=<token file> node tests/run-scenarios.mjs
tests/quick-chat.sh "turn 1" "turn 2" ...    # one quick conversation
```

To change the data, edit `mock/db/customers.mjs`, then run `build-seed.mjs`, `check-seed.mjs` and the loader. `build-calendar.mjs` refreshes the holiday calendar.

## Data

| Source | Real or mocked | Used for |
|---|---|---|
| Mock CIS (Apollo mock DB, 7 collections) | Mocked: synthetic records generated by script | accounts, fees, plans, notices, payment methods, callbacks |
| Payment service (`payment-gateway/`) | Mocked | creating the arrangement and charging the down payment; the deliberate failures |
| US public holidays, [Nager.Date API](https://date.nager.at) | Real public data, snapshotted into `business_calendar` | moving due dates off weekends and federal holidays |
| Policy CHPW-BIL-07 | Mocked | the rules |

API keys and tokens live in the Apollo vault and the service host's secrets, never in this repository.

| Collection | Fields | Rows |
|---|---|---|
| `accounts` | account_id, holder_name, service_zip, account_type, status, past_due_balance, oldest_unpaid_since, next_bill_date, energy_assist, medical_certificate, on_time_bills_12m | 32 |
| `late_fees` | fee_id, account_id, amount, assessed_on, status, waived_on, waived_reason | 9 |
| `payment_plans` | plan_id, account_id, status, created_on, total_amount, down_payment, instalments, instalment_amount, first_due_date, instalments_paid, defaulted_on, down_payment_charge_id, reason_code | 6 |
| `disconnection_notices` | notice_id, account_id, issued_on, scheduled_for, status | 5 |
| `payment_methods` | method_id, account_id, kind, label, last4, is_default | 34 |
| `callbacks` | callback_id, account_id, reason_code, summary, preferred_time, requested_on, status | written by the agent |
| `business_calendar` | date, weekday, is_business_day, holiday_name | 517 |

The 32 customers each exercise one rule or edge case: both balance boundaries ($50.00 and $2,500.00 exactly), disconnection notices at 3, 7 and 21 days plus a cancelled one, lockouts inside and outside 365 days, waivers allowed and blocked, and five payment-failure customers. All dates are relative (`now-150d`), so the time windows hold on any day. Each customer's expected outcome is in [`tests/expected-outcomes.md`](tests/expected-outcomes.md).

## Tests

14 scripted conversations cover the normal path, a change of mind, a wrong ZIP, out-of-policy asks, a caller claiming a manager's approval, lockout, urgent hand-off, plan plus waiver, refused waiver, a declined card, the service being down, a timeout, a business account and an off-topic request. **13 pass on the latest run.** The one failure is a wording check, explained in [`tests/RESULTS.md`](tests/RESULTS.md), and every transcript is in [`tests/transcripts/`](tests/transcripts/).

## How it was built
Built with **Claude Code (Anthropic)** and the Apollo-1 builder skills that ship with the Apollo CLI. Claude Code wrote the program files, mock systems, tests and docs. The product and scope decisions are recorded in [`agent/bundle/build/decisions.yaml`](agent/bundle/build/decisions.yaml). What came up along the way is in [`docs/platform-feedback.md`](docs/platform-feedback.md), and what's next is in [`docs/next-steps.md`](docs/next-steps.md).
