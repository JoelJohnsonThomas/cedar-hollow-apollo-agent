# Cedar Hollow Power & Water: Payment Arrangements and Late-Fee Relief

**Policy CHPW-BIL-07 · version 3 · effective 2026-07-01 · owner: Billing Operations**

> **Mock document.** Cedar Hollow Power & Water (CHPW) is a fictional utility made up for this project. Its policy, people and data are synthetic. Any resemblance to a real company is accidental.

## Purpose

Residential customers who fall behind on their bill can spread the past-due amount over a few months, or get a one-time late-fee waiver, without calling. This policy decides who qualifies, on what terms, and when a person has to take over.

## Rules

### R1. Verify the caller first
Before discussing or changing an account, the caller must give the **account number** and the **service ZIP code**. Both must match the account record. If they don't match, don't say whether the account number exists. Ask again, or offer the phone line (555-0142).

### R2. Who can get an arrangement
Only **residential** accounts with status **active** qualify. Late-fee relief (R8) has the same restriction.
- **Commercial** accounts: refer to the Business Customer Desk (555-0177).
- **Closed** (final-billed) accounts: not eligible. Refer to Collections (555-0199).
- An account with **no past-due balance** needs no arrangement. Tell the customer they're up to date.

### R3. Balance limits
A plan covers a past-due balance from **$50.00 to $2,500.00**, inclusive.
- **Below $50.00:** no plan. The customer pays in full by the next bill date (`next_bill_date`).
- **Above $2,500.00:** hand off to a Collections specialist (R7).

### R4. Plan terms
| | Standard | Energy Assist enrolled (`energy_assist = true`) |
|---|---|---|
| Minimum down payment | 25% of past-due balance | 10% of past-due balance |
| Number of monthly instalments | 2 to 6 | 2 to 12 |

- The minimum down payment is rounded **up** to the cent. The customer may pay more.
- The rest is split into equal monthly instalments, each rounded **down** to the cent. The **last** instalment absorbs the rounding difference.
- The down payment is charged at setup to a **payment method on file**.
- The **first instalment is due 30 days after setup**. If that date falls on a weekend or a US federal holiday, it moves to the **next business day** (`business_calendar`). Later instalments fall on the same day of each month, adjusted the same way.

### R5. One plan at a time
A customer can't start a new plan while another one is **active**. The agent may tell them the status of their current plan.

### R6. 12-month lockout after a broken plan
If any plan on the account **defaulted within the last 365 days**, no new plan can be set up through self-service. Offer to pay the balance in full, or a callback from a Collections specialist.

### R7. When a person takes over
Create a specialist callback, and **make no account changes**, when any of these apply:
- a disconnection notice with status **pending** is scheduled within the **next 7 days**, inclusive (cancelled notices don't count)
- a **medical certificate** is on file
- the past-due balance is **over $2,500.00**
- the customer **asks for a person**, at any point

The specialist reviews the whole account, including any late-fee request.

### R8. Late-fee waiver
Waive the most recent **unpaid** late fee (flat $15.00) when **both** of these hold:
- no late fee on the account was **waived in the last 365 days**
- at least **10 of the last 12 bills** were paid on time (`on_time_bills_12m >= 10`)

A waiver doesn't require a plan, and the two can go together. Only one waiver per request.

## Process rules

### C1. Confirm before acting
Before charging a down payment, creating a plan or waiving a fee, read the terms back and get an explicit "yes":
- for a plan: down payment and method, number and amount of instalments, first due date
- for a waiver: which fee and the amount

A yes to an earlier version of the terms doesn't count after anything changes.

### F1. When a payment doesn't go through
The plan exists **only after** the down payment is **approved**.
- **Declined:** don't retry the same method. Offer another method on file if there is one. Otherwise, explain the other ways to pay (online, phone, or in person). No plan is created.
- **Gateway unavailable (error):** retry **at most once**, with the same idempotency key. If it still fails, create no plan, say plainly that nothing was charged, and offer a callback.
- **Timeout:** the outcome is unknown. Retry with the **same idempotency key**: the payment service returns the original result if the charge already went through. If it still can't be confirmed, don't treat the plan as set up, tell the customer they won't be charged twice, and offer a callback so a specialist can confirm it.
- **Never charge a customer twice** for the same down payment.

## Order of checks
When more than one rule applies, check them in this order. The first one that applies decides the outcome.
1. R1 verification
2. R2 account type and status, then whether anything is past due
3. R7 hand-off triggers
4. R3 balance limits
5. R5 active plan
6. R6 lockout
7. Otherwise the customer is eligible on R4 terms. R8 is checked on its own for any verified residential active account that has no hand-off.

## Reason codes (recorded on every action)
| Code | Meaning |
|---|---|
| `PLAN_STD` / `PLAN_EA` | Plan created on standard / Energy Assist terms |
| `WAIVER_GOOD_HISTORY` | Late fee waived under R8 |
| `CB_DISCONNECT_7D` | Callback: disconnection within 7 days |
| `CB_MEDICAL` | Callback: medical certificate on file |
| `CB_OVER_LIMIT` | Callback: balance over $2,500 |
| `CB_LOCKOUT` | Callback: customer locked out under R6 and wants to talk to someone |
| `CB_PAYMENT_FAILED` | Callback: down payment couldn't be completed (F1) |
| `CB_CUSTOMER_REQUEST` | Callback: customer asked for a person |
