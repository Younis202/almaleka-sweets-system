# 05 — Enterprise rebuild: measured tokens, architecture, honest state

> 2026-12-25. v2 UI rebuilt from scratch after v1 rejection (invented plum/red
> palette, generic cards). This doc records what was measured from the two
> references, what the code actually is today, and what is planned — labelled
> as such. Nothing planned is claimed as built.

## 1. References measured (not vibes)

### Geopulse (light operations shell)
Source image: `media_library/image/6b11…Frame-2147224277-5__2.png` (1366×768).
- Ground porcelain `#F7F7F7`; modules are **white borderless slabs**, radius
  ≈5px, no outline, effectively no shadow; gutter ≈16–20px.
- Slim icon rail at the page edge: white squares ≈44px, **active = black
  square, white icon**, group vertically centred; no labels.
- Topbar: wordmark at start; then `label: [white select]` filter pairs;
  search + settings as white squares at the far end.
- Page title ≈40px semibold, grey subtitle ≈15px under it.
- KPI slab anatomy: small grey label top-start, **huge number bottom-start**,
  small white icon tile (≈44px, soft shadow) centred at the far end.
- Module title ≈20px semibold; "View all" is the **only** red text.
- Sparkline module: two series side by side, thin line + fill fading to
  transparent, three label/number stats under each.
- Health module: thick open ring + `87/100` + one grey sentence + three
  sub-scores along the bottom.
- Table: grey 14px headers, hairline row separators, thin signal bars.
- Red appears on <2% of pixels: sparkline, ring, View-all, signal bars.

**Translation for Almaleka:** red is Geopulse's brand accent, not ours.
One restrained accent instead: **deep green `#175C36`**, same budget
(sparklines, ring, action text, active tab underline, wordmark dot).
Semantic danger/warning text stays small (dot + tinted word, never a
capsule, never a pastel fill). Black is the active/primary colour
(rail square, POS payment toggle, إتمام البيع button).

### TraceRocket (dark owner reports)
Source image: `media_library/image/ae3c0af9….jpg`.
- Ground `#16181A`; panels `#1C1E20` separated by **hairlines `#26282B`** —
  no floating cards, no shadows, radius ≈0–6px.
- Title ≈28px; centred dark search pill; date-range chip; **white primary
  button** at the far end.
- Stat row: tiny coloured dot + grey label, number under it, columns
  divided by hairlines.
- Area chart: thin green line, translucent fill fading down, faint
  horizontal gridlines only.
- Status bars: tall bars, **muted translucent fill** (slate/green/brown/red
  at ~38% alpha) with a **hatched remainder**, label + count inside.
- Dense table: header strip `#222428`, rows ≈64px, hairline separated,
  thin progress bars, status as small tinted text — no capsules.

**Translation:** تقارير المالك is the only dark screen (owner monitoring,
per research/02 §10). Same data, TraceRocket anatomy; accent lightens to
`#3FA46A` for contrast on near-black.

### Shared rules enforced in code
Arabic RTL (rail at right/start, time runs right→left), IBM Plex Sans
Arabic only, Arabic-Indic digits everywhere (١٢٣, one numeral system),
**no text below 13px** (verified programmatically per screenshot),
no pastel tiles, no capsules/badges, no icon beside a title, label
economy (unit once, colour/sign carries meaning), fixed shell at
1920×1080 — page never scrolls, tables/panels scroll internally
(verified: document is exactly 1920×1080 on all six screens).

## 2. What exists today (honest)

| Layer | State |
|---|---|
| Next.js 16.5 / React 19.2 / TypeScript strict / Tailwind 4 | **Built**, `next build` passes, static `/` |
| Six screens: حالة اليوم، الكاشير، الإنتاج والوصفات، الفروع والتحويلات، طلبات التورت، تقارير المالك | **Built** as client components (`src/app/page.tsx`, `src/components/{shared,pos,production,branches,cakes}.tsx`) |
| Interactivity | **Real client state**: POS cart (weight ¼كجم steps / piece / box, quick tender, change, complete→invoice++), batch-scaling calculator (BOM × batches → cost, yield, cost/kg, margin), recipe select drives calculator, transfer approve/receive, cake status advance + deposit/balance, branch/day topbar filters scope today/cakes/POS, owner table filter + report export (txt download), rail-label toggle, global search jump |
| Data | **بيانات تجريبية** in `src/lib/data.ts` — branch names/product families from research/01, every number simulated and labelled in UI |
| Backend / DB / auth | **Does not exist yet.** No API, no persistence; refresh resets state |

## 3. Planned enterprise architecture (not built)

From research/03 §5 (option A) — central cloud + offline POS:

- **Core**: Next.js (App Router, RSC for reports, client POS), TypeScript
  strict end-to-end, Zod-validated inputs at every boundary.
- **Data**: Postgres (central) + Prisma; money as integer piastres,
  weights as integer grams — no floats in any ledger. Append-only
  `StockMove` / sales / waste ledgers; balances are projections.
- **Offline POS**: per-till SQLite (WAL, `synchronous=FULL`), outbox table,
  client UUIDs + branch/terminal-scoped invoice numbers
  (`INV-B1-T02-00184`), idempotent upload, master data (items/prices/
  recipes) versioned server→branch. Sale never blocks on network.
- **Domain modules** (research/03 §2): items/units/tare/catch-weight,
  versioned recipes/BOM with frozen batch cost + live repricing,
  production orders with actual yield + FEFO lots/expiry, reason-coded
  waste/day-old, requisition→transfer→in-transit→receipt, POS by
  kg/piece/box/mixed-box, cake orders with deposit-as-liability,
  suppliers/purchases, shifts with blind cash count.
- **RBAC + audit**: owner / factory manager / production / branch manager
  / cashier / accountant; discount, waste, void, override all
  reason-coded and audit-logged by user (the three leak doors).
- **Accounting boundary**: MVP = operational core + clean daily postings
  export to the accountant's system; full double-entry GL only if the
  owner drops the external workflow (research/03 §2.11).
- **ETA**: data model ETA-ready (GS1/EGS codes, QR payload); e-receipt/
  e-invoice submission **only after** the client's obligation phase, codes
  and seal are confirmed with their accountant — never promised before.
- **OR layer**: par levels + weekday factors first; newsvendor daily
  production quantities and MRP explosion once 8–12 weeks of real daily
  sales history exist (research/03 §4).
- **Quality gates**: component states documented (focus/disabled/empty/
  error), contrast checked in CI, screenshot QA at 1920×1080 per screen
  before any "done" claim — the gate v1 skipped.

## 4. Known gaps in this slice
- Icon-only rail is faithful to Geopulse but hard for new staff; mitigated
  by tooltips + a settings toggle that shows Arabic labels (default off).
- Health score (٨٧) and owner-month figures are simulated composites, not
  yet derived from ledgers — labelled بيانات تجريبية in the UI.
- No scale/printer/drawer integration, no barcode, no held invoices.
- Single viewport target (1920×1080 counter/office); tablet POS layout
  is a later density pass, not claimed here.

## v3 (2026-12-25, Younis verdict: owner screen 10/10, light five generic)
Owner-screen anatomy applied to all five light screens: one 28px title in
topbar + centred search + control row (date/branch/day chips), joined
hairline panels on grey ground (no floating cards, no KPI icon tiles),
dot-stat rows, hatched status bars, dense tables with header strips.
Killed: 40px title + subtitle on every screen, health-score ring and its
explanatory sentence, duplicate sparkline stat blocks, ant text.
Value preserved/added: all interactions verified by Playwright smoke
(POS add → total ٦٥٥→٧٨٥, batch calc, transfer approve, cake advance);
POS gained shift summary (invoices/sales/expected cash), production gained
cost-driver bars (where batch money goes), today gained vs-yesterday delta
in the stat row. Screenshots qa/v3-01..06, doc exactly 1920×1080, no text <13px.
