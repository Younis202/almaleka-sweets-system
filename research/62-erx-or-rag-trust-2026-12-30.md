# 62 — ERX + OR + RAG trust round (2026-12-30)

Adversarial, no push, no screenshots. Every defect proven before fix.

## ERX (erx.ts +10 tests)
Branch-admin scope leaks (expiry-risk/transfer/reorder/plan/suppliers/dead-letters), cashier urgent MANAGEMENT/FACTORY message leak, missing-branch delivery leak fail-closed; expired-only ingredient no low-stock, factory-zero nag, distinct-item count, no-target weak branch, returns-spike wrong branch, transfer suggestion dedup/donor collapse, ready-cake impact full total when paid, ETA READY stuck invisible, future shift variance, tie-break age, unknown role excellence 100→0, drivers sum clamp, NaN guards.

## OR (ops.ts, queries.ts +8 tests)
Pooled sigma across weekdays (Sat sigma 3356→680), SBA/closed-day horizon lying, waste CI pseudo-replication (±3%→honest 0–3467bps), expiry cap cutting confirmed demand, unbatched stock counted expiring, late-start intermittent ingredient denominator 429→923/day, NaN inputs; cake channel max→additive surplus, economics floor overriding newsvendor (loser produced→0), gross vs net unit cost after waste.
Residual declared: batchExpiryRisk max-of-expectations underestimates ~15%, MAPE inflation display decision, min-transfer stranding, stockoutBeforeArrivalPct assumes arrival.

## RAG/voice (rag.ts domain+infra, voice/executive/rag-client +10 tests)
Secondary-entity bleed (salary/cake+phone/message of another person), superlative ranking invented, attribute-kind mismatch, wrong period (tomorrow/week/month), branch total from wrong scope, bidi spoofing strip; summary-kind blocklists, branch scope in domain wall, message channel scope; voice customer-present shift drawer leak, stock own-branch, absent-stock-as-zero, executive ask race + 20s timeout.
Residual: lexical guards, branch-total needs distinctive name token, voice component fixes not unit-tested.

## Verification
391/391 tests, 25 files; tsc clean; design:check clean. No push.

## Honest limits
Not RAAS multi-tenant service; local extractive RAG, no generative LLM/embeddings. Not autonomous ERX: no silent money/stock execution. Mic in real shop noise unmeasured. Snapshot caps can understate ERX counts.
