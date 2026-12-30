# Deeper — growth decision button + all-system — 2026-12-30

Younis approved continuing despite warning. Three adversarial tracks: backend/security/accounting, frontend/UX/voice/OR/growth, deploy/backup/Windows.

## Growth decision button root
- Payroll screen net (queries.ts) diverged from pay-out net (services.ts): rest-day work counted 1x not 1.5x, rest-day leave counted paid. Decision button amount disagreed with row/pay action. Unified via netOf.
- Decision button set payConfirm for a row possibly off-screen with no scroll/focus; added scrollToRow (also loyalty redeem).

## Other proven fixes
- Deploy: ALMALEKA_PIN_PEPPER required in both compose files; restore passphrase available to app service; fileURLToPath in backup/start-prod (Windows spaces/Arabic paths); env-check Windows main guard; pg credentials via env not argv; restore flag validation; dev-demo checks demo/users before db push; seed guard tightened.
- Frontend/backend tracks fixed further proven defects in their scopes (see git diff); approved design/density/nav/POS preserved.

## Verification
- Tests 219/219 (17 files), tsc clean, design:check clean, production build green.
- Screenshot sweep qa-out/sweep-deeper54: 180 PNGs AR/EN roles/widths, findings 0. Growth AR 1440 judged by eye: decision board/button intact.
- Field still: ETA real submission, fingerprint, online payment, shop mic/devices, first real client. Repo still Public.
