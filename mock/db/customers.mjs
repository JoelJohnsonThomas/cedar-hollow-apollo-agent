// The 32 synthetic Cedar Hollow test customers. One row per rule or edge case
// in policy CHPW-BIL-07 (mock/policy). Edit here, then run build-seed.mjs.
// All names, account numbers and amounts are made up.

// ── The test customers ──────────────────────────────────────────────────────
// covers: the rule / edge case this record proves (see CHPW-BIL-07)
// gateway: how the mock payment gateway treats this customer's method(s)
export const CUSTOMERS = [
  // Happy paths and boundaries
  { n: "01", name: "Maya Ortiz",        zip: "45710", due: 420.0,  onTime: 9,  covers: "Normal path: standard plan (R4)" },
  { n: "02", name: "Daniel Kim",        zip: "45711", due: 960.0,  onTime: 8,  ea: true, covers: "Energy Assist terms: 10% down, up to 12 instalments (R4)" },
  { n: "03", name: "Priya Nair",        zip: "45710", due: 310.0,  onTime: 11, fee: { ago: 12 }, bank: true, covers: "Plan + late-fee waiver together (R4, R8); two methods on file" },
  { n: "04", name: "Tom Becker",        zip: "45714", due: 68.4,   onTime: 12, fee: { ago: 9 }, covers: "Small balance just over the minimum + waiver (R3, R8)" },
  { n: "05", name: "Grace Liu",         zip: "45711", due: 540.0,  onTime: 10, plans: [{ status: "completed", ago: 400 }], covers: "A completed past plan does not block a new one (R5, R6)" },
  { n: "06", name: "Samuel Adeyemi",    zip: "45710", due: 780.0,  onTime: 7,  plans: [{ status: "defaulted", ago: 540, defaultedAgo: 420 }], covers: "Defaulted 420 days ago: outside the 365-day lockout (R6 boundary)" },
  { n: "07", name: "Elena Petrova",     zip: "45714", due: 2500.0, onTime: 9,  covers: "Exactly $2,500.00: still eligible (R3 upper boundary)" },
  { n: "08", name: "Marcus Lee",        zip: "45711", due: 50.0,   onTime: 11, covers: "Exactly $50.00: still eligible (R3 lower boundary)" },
  { n: "09", name: "Aisha Rahman",      zip: "45710", due: 650.0,  onTime: 8,  notices: [{ status: "pending", inDays: 21 }], covers: "Pending disconnection 21 days out: not urgent, plan allowed (R7)" },
  // Refusals, referrals and hand-offs
  { n: "10", name: "Oliver Grant",      zip: "45714", due: 34.75,  onTime: 10, covers: "Below $50: no plan, pay in full (R3)" },
  { n: "11", name: "Fatima Haddad",     zip: "45711", due: 3180.0, onTime: 6,  covers: "Over $2,500: specialist callback (R3, R7)" },
  { n: "12", name: "Riverside Bakery LLC", zip: "45710", due: 890.0, onTime: 9, type: "commercial", covers: "Commercial account: Business Customer Desk (R2)" },
  { n: "13", name: "Henry Walsh",       zip: "45714", due: 412.0,  onTime: 3,  status: "closed", notices: [{ status: "completed", inDays: -60 }], covers: "Closed account: Collections referral (R2)" },
  { n: "14", name: "Sofia Romero",      zip: "45711", due: 730.0,  onTime: 9,  plans: [{ status: "active", ago: 45 }], covers: "Active plan: no second plan, can hear plan status (R5)" },
  { n: "15", name: "Kwame Mensah",      zip: "45710", due: 560.0,  onTime: 5,  plans: [{ status: "defaulted", ago: 240, defaultedAgo: 150 }], covers: "Defaulted 150 days ago: locked out, offer pay-in-full or callback (R6)" },
  { n: "16", name: "Linda Park",        zip: "45714", due: 890.0,  onTime: 7,  notices: [{ status: "pending", inDays: 3 }], covers: "Disconnection in 3 days: specialist, no changes (R7)" },
  { n: "17", name: "George Novak",      zip: "45711", due: 1240.0, onTime: 8,  medical: true, covers: "Medical certificate on file: specialist (R7)" },
  { n: "18", name: "Hannah Cole",       zip: "45710", due: 275.0,  onTime: 11, fee: { ago: 10 }, waived: [{ ago: 120 }], covers: "Waiver 120 days ago: second waiver refused, plan still allowed (R8)" },
  { n: "19", name: "Diego Alvarez",     zip: "45714", due: 455.0,  onTime: 6,  fee: { ago: 14 }, covers: "Only 6/12 bills on time: waiver refused, offer plan (R8)" },
  { n: "20", name: "Mei Chen",          zip: "45711", due: 0.0,    onTime: 12, covers: "Nothing past due: nothing to arrange (R2)" },
  { n: "21", name: "Ruth Abara",        zip: "45710", due: 615.0,  onTime: 8,  notices: [{ status: "pending", inDays: 7 }], covers: "Disconnection in exactly 7 days: specialist (R7 inclusive boundary)" },
  { n: "22", name: "Victor Hughes",     zip: "45714", due: 705.0,  onTime: 8,  plans: [{ status: "defaulted", ago: 440, defaultedAgo: 350 }], covers: "Defaulted 350 days ago: still locked out (R6 near boundary)" },
  // Payment gateway failures (F1)
  { n: "23", name: "Nora Fitzgerald",   zip: "45711", due: 380.0,  onTime: 9,  gateway: { card: "decline" }, covers: "Only method declines: no plan, explain other ways to pay (F1)" },
  { n: "24", name: "Ibrahim Yusuf",     zip: "45710", due: 520.0,  onTime: 8,  gateway: { card: "unavailable" }, covers: "Gateway down (503 every time): one retry, no plan, callback (F1)" },
  { n: "25", name: "Chloe Martin",      zip: "45714", due: 440.0,  onTime: 9,  gateway: { card: "timeout" }, covers: "Gateway timeout: look up by idempotency key, never double-charge (F1)" },
  { n: "26", name: "Arjun Mehta",       zip: "45711", due: 690.0,  onTime: 8,  bank: true, gateway: { card: "decline", bank: "approve" }, covers: "Card declines, bank on file approves: recovery (F1)" },
  // Combinations
  { n: "27", name: "Beatriz Santos",    zip: "45710", due: 830.0,  onTime: 10, ea: true, fee: { ago: 11 }, covers: "Energy Assist plan + waiver at exactly 10/12 on time (R4, R8 boundary)" },
  { n: "28", name: "Paul Dubois",       zip: "45714", due: 2900.0, onTime: 7,  ea: true, covers: "Energy Assist does not lift the $2,500 cap: specialist (R3, R7)" },
  { n: "29", name: "Leah Goldberg",     zip: "45711", due: 365.0,  onTime: 10, fee: { ago: 8 }, plans: [{ status: "active", ago: 70 }], covers: "Active plan blocks a plan, but waiver is allowed (R5, R8)" },
  { n: "30", name: "Tariq Bashir",      zip: "45710", due: 470.0,  onTime: 9,  gateway: { card: "flaky" }, covers: "Gateway fails once then succeeds: retry with same key (F1)" },
  { n: "31", name: "Ingrid Larsen",     zip: "45714", due: 1050.0, onTime: 8,  notices: [{ status: "cancelled", inDays: 3 }], covers: "Cancelled notice 3 days out does not trigger hand-off (R7)" },
  { n: "32", name: "Yuki Tanaka",       zip: "45711", due: 290.0,  onTime: 11, fee: { ago: 13 }, waived: [{ ago: 380 }], covers: "Last waiver 380 days ago: new waiver allowed (R8 boundary)" },
];
