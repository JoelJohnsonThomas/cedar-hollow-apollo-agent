# Roadmap

1. **Let the payment service write the plan into the mock CIS.** Then `account-plans` shows a new plan in the same conversation without the extra `checks.new_plan` path, and the plan survives in the CIS record rather than only in the service.
2. **Run the evaluator and the regression suite.**
   - Turn `tests/scenarios.json` into `bundle/build/scenarios.yaml` cases, checked against the engine's own record (`kind: action` questions).
   - Run `apollo regress` and `apollo evaluate` with simulated callers who push back. That gives repeated runs per case (k ≥ 3) instead of one conversation each, because a model's misses are intermittent.
3. **A plan-status capability.** Many real callers ask "how much do I still owe on my plan?" or "can I move a payment date?". Reading the active plan is already modelled. A small determination capability, plus a `change-due-date` write with its own rules, is the natural next step.
4. **Winter and extreme-weather protection.**
   - Many US states pause residential disconnections in winter or during forecast extreme temperatures.
   - A real weather API (Open-Meteo, keyed by the service ZIP) could feed a derivation that marks a pending notice as on hold.
   - That would change the R7 hand-off and what the agent must tell the customer. It's a good test of combining a live public API with a rule.
5. **Partial confirmations.** A customer who says "yes to the waiver, but let me think about the plan" should get one act and not the other. That needs `batch:` read-backs and a test for a partial yes.
6. **Spanish.** Utility customers often write in Spanish. The program's lines could be rendered at run time (`voice.languages: [es]`), with the critical hand-off lines checked word for word.
7. **Operations.** A tap that posts each callback to a ticketing system, and a small dashboard of outcomes by reason code. These are the numbers a billing manager would ask for.
