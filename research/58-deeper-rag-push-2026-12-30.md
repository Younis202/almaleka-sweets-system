# 58 — Deeper all-system + RAG integrated (2026-12-30)

Younis: «كمّل رغم التحذير» — deeper all over the system, RAG/RAAS integrated, real valuable sellable product.

## Audits (3 adversarial, read-only first)
Backend/security/accounting, RAG/voice/OR/i18n, frontend/UX/deploy. Each found new proven defect classes beyond rounds 52–57.

## Backend fixes
- RETURNED delivery cannot be cancelled (double prepaid refund closed).
- Offline sale cash attributed to shift open at clientCreatedAt if still open, else branch cash movement (no false variance, no vanishing).
- Cash-out floor: drawer never negative, excess from branch safe; cash ops without branch rejected (journal = drawer ledger).
- DRAWING owner/manager only; cashier DEPOSIT only.
- Manager PIN approval bound to payload hash (kind + all fields), wired in every UI caller, pure-JS SHA-256 identical browser/server.
- Payroll hiredAt guard (attendance/advance/pay before hire rejected), salary change blocked after current-period pay/advance. Remaining: no effective-dated salary history table.
- Branch isolation: null-branch employee, factory global ingredients, delivery customer other branch.
- Dead-letter retry preserves customer/held; idempotency hashes cover full payload; ETA receipt/invoice conversion correct.

## RAG fixes
- Bound admin: no global audit/supplier balances, branch-scoped waste/shortages/stock.
- Customer-present: branch narrowing every role, refusal not spoken.
- 2-token entity guard, duplicate ambiguity all kinds, aggregate docs + sample/truncation disclosure.
- Inventory by id, expired excluded from sellable remaining, future nearest expiry.
- Supplier/payroll/delivery/cake numbers consistent with screens; bps exact 2 decimals.
- OR: null forecast ≠ zero, reorder deducts on-order, negative demand kept, pending transfers counted.
- Stored-text escaping, citation record dates, English omissions, voice numbers (one hundred=100, digit+word once, production actual words), assigned MANAGEMENT messages visible to assignee only.

## Frontend/deploy fixes
- 360px P0: alert rows stack, POS tabs nowrap-scroll, gate no overlap, settings facts, discount overflow, 100dvh.
- Search deep-links to entity; touch density wired; status not disabled button; aria-controls; export revoke deferred.
- Voice stale-state clear + customer-toggle async guard; executive RAG routing/translation.
- POS offline queue race + manager-discount retry same idempotency key.
- qa-sweep detects stacking/overlap/squeeze; backup retry + stale tmp + marker retention; restore refuses locked DB.

## Honest limits
Extractive local RAG (no external LLM/embeddings, no general knowledge), Web Speech needs internet, mic accuracy in shop noise unmeasured, no wake word. Field: real ETA sending, fingerprint, online payment, devices, first real client. Not 10/10 before those.
