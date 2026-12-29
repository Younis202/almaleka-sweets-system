# Deeper all over the system — 2026-12-29

Three adversarial audits (backend/security/accounting, functions/roles/voice/OR/growth, frontend/design/UX), then fixes on two disjoint tracks. Approved design preserved.

## Proven defects found
- Delivery UI status mismatch stranded OUT_FOR_DELIVERY orders; no delivery cancel.
- No create path for employee/advance/ingredient/customer — onboarding from empty install impossible.
- Loyalty credit unspendable; ETA QUEUED retry missing, oldest starved.
- Positive inventory adjustment free stock, no journal; production conversion credited supplier payable.
- Sale without open shift; delivery cash outside drawer; overlapping shifts double-count.
- Returns resurrected expired stock as sellable; step-up optional; discount self-approval.
- Transfer received born-expired stock; conditional transitions missing (Postgres double-post).
- Snapshot leaks: factory revenue, cashier global customers/other shifts, unbound fail-open.
- globals.css unlayered overrode Tailwind: invisible growth hero labels, vanished inputs.
- Density shrank touch width; POS <1024 invoice below fold; EN translated user data.

## Fixed
Backend: delivery cancel with stock/journal reversal; employee/advance/ingredient/customer create; loyalty earn+spend; ETA retry oldest-first + credit note; adjust journal; ingredient waste/expiry; accrued conversion; shift-required cash + delivery cash in drawer + actor-scoped close; return allocation anti-resurrection; mandatory step-up; discount manager binding/no self; expense branch/caps; FEFO transfer expiry; conditional transitions; idempotency payload hash; snapshot fail-closed/leaks/aggregates. Schema migration 2_backend_fixes (twin). dev:demo syncs demo DB schema after pull.
Frontend: @layer base reference, ! workarounds removed; touch width floor; POS sticky total/pay <1024 (390 overflow fixed); data-no-i18n user data; delivery status/cancel + ETA QUEUED retry UI; create forms wired; aria-pressed, PinGate trap, toast, chevrons, favicon/viewport, voice backdrop.

## Verification
Tests 151/151 (21 new), tsc clean, design:check clean, production build green, schema twin ok.
Screenshot sweep deeper3: 58 images AR/EN 1920 + cashier 1440/1024/390, zero ERR, zero overflow/small touch/small text except EN 390 Complete-sale overflow found by eye and fixed after.
Seed verify: 1 expired batch after demo aged through the day (expected ageing, surfaced as expiry).

## Still field / honest
ETA real submission (registration/certificate), fingerprint, online payment, shop mic/devices, first real client, voice growth intents, OR lead-time inputs, Postgres concurrency proven by code+conditional transitions not load test.
