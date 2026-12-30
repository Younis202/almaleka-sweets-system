# 67 — Devtunnel origin الحقيقي + hydration (2026-12-30)

Younis pulled 5fc0d99, restarted, tablet still died: `x-forwarded-host tssh9vgs-3123.eun1.devtunnels.ms does not match origin localhost:3123`.

Root cause: round 66 allowed the tunnel host, but Next compares the **Origin host** against `allowedOrigins`. VS Code devtunnel rewrites Origin to `localhost:3123` while x-forwarded-host stays the tunnel host — so the allowed entry never matched. Fix: dev-only `localhost:3123` + `127.0.0.1:3123` in allowedOrigins (production unchanged).

Verified live with real headers: Origin localhost + x-forwarded-host tunnel → CSRF passed (400 dummy action, not 500 Invalid); evil origin → 500 rejected.

Hydration: FullscreenButton could return null on client (standalone detection), shifting siblings vs server HTML. Removed conditional disappearance; button always renders, still toggles fullscreen in standalone.

Regression test `devtunnel-hydration.test.ts` (2). Tests 431/431, design:check + tsc clean.
