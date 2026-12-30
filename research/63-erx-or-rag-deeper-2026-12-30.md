# 63 — ERX + OR + RAG deeper trust round (2026-12-30, after كمّل رغم التحذير)

Adversarial, no push, no screenshots. Every defect proven with a number/test before fix. Three parallel fronts (ERX / OR / RAG) + integration fixes in queries.ts.

## ERX (erx.ts 443→584, +12 tests, 36/36)
- Scope fail-closed: missing branchId leaked secret-branch cake/ingredient/held/transfer to branch-admin → []; global signals (payroll/attendance/ETA/net/waste/forecast-thin) reached bound ADMIN as if his branch → bound []; ADMIN branchId:"" treated global (excellence 84) → blocked, 0; duplicate branch name leaked name-matched signals → ambiguous names fail closed.
- Duplicates/future/unknown: duplicate cake impact 200k→100k, duplicate batch masked low-stock, duplicate urgent msg; dedupe-by-id at entry across all lists. REFUNDED/VOID cakes + CANCELLED urgent entered queue → status whitelists. Future-dated msg/delivery/dead-letter/transfer excluded. Invalid dates invisible at excellence 100 → `undated` human action, invalid-expiry stock not cover. Cashier shift accepted other-branch/future/30-day-old → own-branch ≤14h only.
- Impact math: negative items offset real impact (600k−500k) → per-item clamp; deposit −50k claimed 150k remaining → clamp 100k; weak-branch impact was sales achieved → shortfall vs target; waste charged full 9% incl. allowed → excess over limit only; transfer qty-0 shown + cap-2 hid expiry-avoiding → filter+rank; reorder cover 4.6 claimed "5 days" → floor, stockout 150%→100%; ingredient units mixed (kg+pieces) → unit in key; phantom branch fake low-stock skipped.
- Governance: empty pending transfer one-tap approvable → human tier, no execute id. WAPE −50 earned excellence bonus → guarded. Lane-aware brief. erxVerify improved/worsened by impact delta.
- Residual: lane-first can bury huge plan impact; excellence per-role but labelled global, same-root multi-deduct; some impacts declared constants; bound admin loses waste/ETA/payroll (no per-branch source — hiding wrong global chosen); snapshot caps understate.

## OR (ops.ts, +10 tests, 86/86) — residuals of 62 attacked
- batchExpiryRisk 564 vs true ~611 → E[max] deterministic antithetic simulation on correlated increments → 607.
- MAPE 14271% from trivial day → material days only → 0%, WAPE 16.6% kept.
- min-transfer stranding: expiry-surplus exemption + reserve/≤25% overshoot → 4500/4500, stranded 500; μ=0 donor expiryAvoided counted.
- stockoutBeforeArrivalPct: stock 0 + 100k on-order was 0% → on-hand only (declared upper bound) 100%; σ=0 deterministic 0/100.
- New: phantom seasonality from trend (Mon factor 0.935→1.000, median ratio to centered 7d MA); growth-lag bias +8%→+0.36% (shrunk robust correction ±15%, Holt only); level shift 1000→10000 forecast 5940/σ21739→10340/σ2930; expected leftover > qty capped at zero demand; σ=∞→null; service <50% no longer silently floored; learned-waste Kish effective-n (CI 2306→4868bps), unit-dependent cap removed, waste ∞ = full; expiry cap double-counted Co (2 runs→5 at critical fractile), waste 95%→40 runs not 21, 100%→no plan; reorder denominators (2-day ingredient 71/day→1000), damped Holt consumption trend 1773/577, pack breaking expiry cap declared, NaN cover→14, shelfLifeBelowLeadTime flag; guards.
- Residual: simulation error ~1% of σ; queries μ = tomorrow forecast used as daily mean over expiry horizon; SBA weekday σ often null; Ramadan/month seasonality outside 28d; stockout zeros read as zero demand.

## RAG (domain+infra rag.ts, +16 tests proven failing first, 72/72)
- Near-miss identifier fetched wrong customer by phone/code → identifiers literal-only, must appear verbatim.
- Negation ignored: "اللي مش أحمد" answered Ahmed+phone; "مش الكنافة، سعر البسبوسة" gave both → correction understood, exclusion/negated-state explicit unknown.
- Forbidden intent by pronoun/dialect: cashier "تكلفتها/وصفتها" got sale price → refused; owner pronoun now reaches recipe/cost.
- Period total dressed as entity: "هامش الكنافة" with period margin → unknown.
- Same-name events impossible ambiguity → declared sample newest-first, dates in answer text (voice).
- Name shared across kinds: "أحمد" gave salary+phone → ambiguous choice, no numbers.
- List answered with total → declared individual sample or unknown.
- Keyword stuffing ×60 displaced real item → repeat in field adds no weight, phrase bonus title-only.
- Second wall: assignment on margin/salary doc opened it to cashier → messages only; colleague shift open in domain → ownerUserId, fail-closed.
- Citation/staleness: stale note wrong, recorded-content label, bidi/control/bracket spoofing in output cleaned, >240 quote marked "…".
- Aggregation netting: supplier total netted credit against others' debt 400 vs 600 → per-record due, credit/overpay stated separately; cake balance likewise.
- Zero/count honesty: branch zero explicit, ingredient per-branch zeros, stock count = item-branch positions named.
- Period/future: "أول امبارح" answered today/yesterday → explicit unknown periods; future-dated sale in margin window → upper bound.
- Dialect: tatweel الكنااافة, "خلصت ولا لسه", أسعار الأصناف, knafeh/basboussa now answer.
- Residual: local extractive RAG (BM25+synonyms+typo), NOT RAAS/LLM/embeddings; exclusion/comparison-difference/average/cross-entity ranking explicit unknown; lists are declared 3-record samples; corpus caps declared; customer-present is UI flag enforced server-side when sent; mic ar-EG in real noise unmeasured.

## Integration (queries.ts, types.ts)
- Recipe unit cost waste cap 90% removed (95% waste no longer looks profitable); waste ≥100% → no unit cost.
- σ null → fabricated 0 removed from production plan + stockout risk (false certainty); absent σ = honest mean target / no risk number.
- ops.serviceLevel written as 95 now read as 0.95 instead of silently falling to default.
- mapeBasis exposed in snapshot DTO.

## Verification
Full suite 429/429 (25 files, re-run after integration edits), tsc clean, design:check clean, schema twin ok, production build green, qa:e2e 9/9. No push, no screenshots.

## Honest limits
Not RAAS multi-tenant service. Not autonomous ERX: no silent money/stock execution. Mic in real shop noise, real ETA, fingerprint, online payment, devices, real data, deployment, first client = field work. A deeper round finding this many proven defects is itself proof "complete/perfect" must never be claimed from one round.
