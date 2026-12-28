# 03 — Domain & Architecture: Sweets Factory + Retail Branches (Egypt)

> Research date: 2026-12-25. Prices/features below are as published/recorded by sources on the dates cited — verify live before quoting a client. Vendor marketing claims (e.g. waste-reduction %) are labelled as claims, not facts. Domain design sections are engineering inference from cited product behaviour + standard OR, labelled as such.

## 1. The business in one loop

Raw/packaging purchase → factory store → batch production (recipe/BOM) → finished lots with expiry → branch requisition → transfer (in-transit) → branch shelf → POS by kg/piece/box + custom cake orders with deposits → end-of-day leftovers (day-old / waste هالك / return) → costing, margin, tomorrow's production plan.

Why sweets ≠ generic retail ERP: (a) recipe yield is variable and weight changes in process (water in, baking loss out) [Shyphan]; (b) shelf life is days, so overproduction = direct loss [Shyphan; Parchika]; (c) sale unit ≠ production unit (batch/tray → kg/piece/mixed box, box tare deducted) [TIJAR]; (d) expensive, price-volatile inputs (ghee, butter, nuts, chocolate) make cost-per-kg move weekly [TIJAR Ramadan; NAMRA].

## 2. Domain model (core entities)

### 2.1 Items & units
- `Item` kinds: `raw` (دقيق، سمن، سكر، مكسرات), `packaging` (علب، أكياس، صواني), `semi` (عجينة، حشو، شربات — sub-recipe output), `finished` (كحك، بسبوسة، جاتوه), `service` (توصيل، كتابة على تورتة).
- Every item: base unit (g / piece / ml), purchase unit + conversion (شيكارة 25كجم، كرتونة علب ×100), sale units (kg, piece, box sizes ¼/½/1kg, tray), tare weight per packaging, shelf-life days, storage (ambient/chilled/frozen), allergen flags, ETA code (GS1/EGS) — required per line for e-invoice/e-receipt [ETA guides].
- **Catch-weight**: finished trays vary; store both pieces and actual kg where sold by weight. Never force one unit.

### 2.2 Recipes / BOM
- `Recipe` versioned (effective-from date; old batches keep old version): output item + **batch size & expected yield** (e.g. صاج = 40 قطعة / 3.2كجم), lines = ingredient + qty in base unit + expected process-loss %, sub-recipes allowed (dough/filling/syrup) [Parchika; Ecosire/Odoo].
- Baker's % optional view (ingredient as % of flour) for scaling [Stream Odoo sweets].
- Cost roll-up: `batch_cost = Σ(qty × ingredient_cost) + packaging + labour_minutes×rate + energy/overhead allocation`; `cost_per_piece = batch_cost / expected_yield_pieces`; `cost_per_kg = batch_cost / expected_yield_kg`. Recompute live at *current* ingredient prices to flag losing items, **and** freeze actual cost on the batch at production time (two different numbers, both needed) [TIJAR; NAMRA].
- Ingredient cost method: weighted-average (متوسط مرجح) default; FIFO optional. Landed cost (نقل/جمارك) allocated on purchase receipt.

### 2.3 Batch production
- `ProductionOrder`: planned batches/qty, recipe version, scheduled date/shift, source (forecast / branch requisitions / cake orders), status draft→approved→materials-issued→in-production→completed→received [Shyphan six-stage].
- On issue: reserve then deduct raw+packaging (FEFO lots), flag shortages *before* starting, manager override logged [TIJAR; Parchika].
- On completion: record **actual yield** (pieces + kg), actual consumption if weighed back, by-products (فتات يعاد استخدامه؟), waste with reason. Variance = actual vs expected yield & consumption [Parchika; Ecosire].
- Output = `Lot`: batch no, production datetime, expiry = production + shelf-life, cost/unit frozen, location. FEFO (first-expiry-first-out) removal everywhere [Ecosire; Parchika].
- Optional stages/WIP (تحضير→فرن→تشطيب→تغليف) only in Full scope [NAMRA]; MVP = single-step with optional stage notes.

### 2.4 Waste هالك & leftovers (first-class, not an adjustment hack)
Reason-coded `WasteEvent`: محروق/مكسور/منتهي/تالف نقل/تذوق/عيّنة, qty, lot, cost impact posted as stock move [Ecosire]. End-of-day branch flow: leftover → (1) stay (if shelf-life allows), (2) convert to «بايت/day-old» item at lower price [TIJAR], (3) return to factory, (4) waste. Produced vs sold vs waste per item per branch per day is *the* control report [TIJAR Ramadan].
- Distinguish: production waste (in-batch), expiry waste, branch unsold, shrinkage/unknown (جرد فرق). Mixing them hides theft and bad forecasting alike.

### 2.5 Expiry / shelf-life
Per-item shelf-life; per-lot expiry; near-expiry board + alerts (e.g. ≤25% life left), quarantine expired lots so POS cannot sell them, markdown suggestion before expiry [Ecosire; Parchika]. Raw materials too (لبن، بيض، كريمة).

### 2.6 Branch transfers
`Requisition` (branch asks, needed-by) → factory approves/allocates (may cut qty) → `Transfer` dispatch (lot-level, FEFO) → in-transit state → branch receipt (confirm actual qty/condition; shortage/damage claim) → returns transfer for stale/unsold. Internal transfer price = cost (or cost+margin if branches are profit centres — owner decision, affects branch P&L). ASAS/Foodics-class systems track in-transit until receipt [ASAS].

### 2.7 POS: by weight / piece / box
- Weight keypad / scale input, **tare deduction** (box/tray weight) so customer pays net [TIJAR]; piece items; fixed boxes; **mixed box** (مشكّل) split by share or by actual weighed components, deducting each component's stock [TIJAR].
- Barcode (incl. scale labels — defer if no scale integration), held orders, returns/exchanges with reason, discounts with permission + cap, split payment (كاش/فيزا/محفظة/آجل), customer credit.
- Offline-first: sale never blocks on network (see §5).
- ETA e-receipt: B2C receipts transmitted to ETA (within 24h per most guides; obligation by phase decision — check taxpayer status), QR on receipt, GS1/EGS item codes; B2B e-invoice separate system, signed (e-seal/USB token), same-day [HYP; SmartTech; SoftwareDirec]. **Do not promise ETA compliance until the client's obligation phase + codes + seal are confirmed with their accountant.** VAT 14% [SoftwareDirec; SmartTech].

### 2.8 Custom cake / occasion orders
`CustomOrder`: customer+phone, pickup branch/date/time, size/flavour/filling, **exact text on cake**, photo reference, price, **deposit عربون** (liability, not revenue, until pickup), balance due; status received→in-production→ready (stock held)→picked-up/cancelled; cancellation policy for deposit (refund/credit/kept — system records policy, doesn't set it) [TIJAR]. Feeds tomorrow's production list: orders due − shelf stock = batches to make, with cake texts printed for kitchen [TIJAR].
- Deposit accounting: cash in → customer-deposits liability; pickup invoice deducts deposit; forfeit → other income. Getting this wrong corrupts daily cash vs sales.

### 2.9 Inventory (3 families, one ledger)
Append-only `StockMove` ledger (item, lot, location, qty ±, cost, reason, ref doc) — balances are projections, never edited directly. Locations: factory raw store, packaging store, production WIP, finished store, each branch, in-transit, quarantine/waste. Cycle counts + full stocktake with variance approval; negative-stock policy per location (block at factory, warn-and-log at POS offline).
Reorder points for raw/packaging from lead time × usage; purchase requisition → PO → receipt (lot/expiry) → supplier invoice → payment; supplier price history per item (أسعار السمن/المكسرات هي الربح).

### 2.10 Suppliers, shifts, cash
- Suppliers: balances, due dates, price lists, quality/rejection notes on receipt.
- Shifts: open with float, blind cash count at close (cashier doesn't see expected), variance report, X/Z reports, cash drops to safe, expenses from drawer with approval, drawer per cashier not per till where possible.
- Roles/permissions: owner, factory manager, production, branch manager, cashier, accountant; price/discount/waste/override approvals logged (audit trail). Waste + discount + void are the three theft/leak doors — all reason-coded and reported by user.

### 2.11 Accounting boundary (decide early!)
Options: (A) full double-entry GL in-system (chart of accounts, journals auto-posted from every doc, branch cost centres, P&L/balance sheet) — Daftra/Qoyod/Odoo territory; (B) operational system + daily summary export/API to accountant's system. **Recommendation: MVP = (B)-ready operational core with clean daily postings export; Full = (A) only if owner fires the external accountant workflow.** Building GL badly is worse than exporting well. (Inference.)

## 3. Costing per piece/kg — worked logic
`cost_kg = (Σ ingredient_qty_kg × avg_cost_kg + packaging + direct labour + allocated overhead) / actual_yield_kg`
Report three margins: standard (recipe at today's prices), actual batch, and sold margin after waste allocation (`effective_cost_per_sold_kg = batch_cost / kg_actually_sold`) — the third is the truth owners feel. Price-change simulation: «السمن +10% → أنهي أصناف تخسر؟» [TIJAR].

## 4. OR / planning layer
1. **Daily production quantity (newsvendor)**: perishable, produced before demand known. Optimal service level = `Cu/(Cu+Co)` where Cu = lost margin per unit short, Co = cost − salvage (day-old price) per unit over [Newsvendor primer]. High-margin kahk → deliberately over-produce; zero-salvage fresh gateaux → under-produce vs mean. Needs 8–12 weeks daily sales history per item/branch to estimate demand distribution [OptDir]. MVP: rule-based par levels + weekday factors; Full: newsvendor quantile per item×branch×weekday.
2. **Forecast**: baseline × weekday × season. Ramadan/Eid/Mawlid/wedding peaks: Egypt confectionery peak-month uplift cited 20–40% (market-report claim, not this client's data) [IndexBox]; plan raw purchases (ghee/nuts/flour, boxes) and shifts from same-season-last-year + pre-orders [NAMRA]. Ramadan shifts demand to evening/iftar & كنافة/قطايف mix; Eid al-Fitr = كحك/بسكويت/بيتي فور by kg + gift boxes [TIJAR Ramadan].
3. **MRP explosion**: production plan + cake orders → raw/packaging requirements − stock − on-order = purchase list with shortage flags [Parchika].
4. **Branch allocation**: scarce batch → allocate by expected margin × sell-through, not first-come; inter-branch transfer suggestion before waste (move near-expiry to high-traffic branch / markdown).
5. **Waste control loop**: waste % by item/branch/reason/user; alert thresholds; markdown timing (price cut when remaining life × expected demand < stock).
6. Later: oven/shift capacity scheduling, delivery route planning, price/promo elasticity. **Not MVP.**

## 5. Multi-branch architecture options

| Option | Shape | Pros | Cons | Verdict |
|---|---|---|---|---|
| A. Cloud central + offline POS | Central Postgres/API; each branch till local SQLite (WAL), outbox sync, UUID ids, idempotent upload, append-only sales/stock moves | Owner sees all branches live; POS survives internet cut; standard pattern [PowerSync; Voxire; Encipherer] | Hosting cost, sync engineering, ETA submission queue | **Recommended** |
| B. Factory local server + VPN/sync | Server at factory, branches sync to it | No cloud bill, data on premises (gold-shop-style preference) | Factory power/internet = single point of failure; remote owner access harder; backups on owner | Viable if owner refuses cloud; price the risk |
| C. Pure cloud, no offline | Browser POS only | Cheapest to build | Internet cut = no sales. Unacceptable at Eid peak | Reject |
| D. Per-branch standalone + nightly merge | TIJAR-offline style per shop [TIJAR: one shop, no branch sync] | Simple, robust locally | No live branch stock/transfers; owner blind | Only single-shop |

Sync rules (A): master data (items/prices/recipes) server→branch, versioned; transactions branch→server append-only with client UUID + branch/terminal-scoped human numbering (`INV-B1-T02-00184`) to avoid collisions [Encipherer]; stock balances never synced as numbers — only moves, server projects; conflicts: sales/waste/transfers are facts (no conflict), master-data edits last-writer-wins with version check, price effective-dating prevents retroactive change. Money in integer piastres; weights in grams (integers) — no floats in ledger.

Stack inference: TypeScript end-to-end (or .NET) + Postgres central + SQLite branch + PWA/desktop POS shell; thermal printer + cash drawer + scale via local bridge. Arabic RTL first, Arabic-Indic numerals configurable.

## 6. Competitor comparison (verifiable published data only)

| System | Fit for factory+branches sweets | Published price (source date) | Gaps/notes |
|---|---|---|---|
| **Qoyod قيود** | Saudi accounting-first; manufacturing orders only on Advanced; POS add-on; inventory from Pro [FortuneCode Dec 2026; Tecfy Sep 2026] | Basic SAR 1,200/yr (1 user/1 loc), Pro 1,800 (3/3), Advanced 3,300 list / 2,211 discounted (5/5), ex-VAT; +POS SAR 600/user/yr, +user 240, +location 480 [Qoyod reviews Nov 2026] | Built for Saudi ZATCA, not Egypt ETA; recipe/yield/waste depth not evidenced; per-user/location caps compound |
| **Daftra دفترة** | Arabic cloud ERP; manufacturing **Premium only**; offline POS Premium only; lot/expiry tracking listed; ETA+ZATCA stated [Daftra plans; Dopave Oct 2026] | Egypt: Basic EGP 5,874/yr, Advanced 11,731/yr, Premium 23,520/yr; extra user EGP 294/mo (annual), extra branch ~EGP 980/mo [FoundationCX Dec 2026, from Daftra page] | Invoice/client caps on lower tiers; sweets-specific POS-by-weight/mixed-box/cake-deposit not evidenced — must demo-test |
| **Odoo** | Deepest manufacturing: multi-level BOM, work orders, by-products/scrap, lots/expiry/FEFO, FIFO/AVCO, multi-warehouse, POS [Odoo reviews Nov–Dec 2026] | Standard ~$24.90/user/mo yr-1 ($31.10 after), Custom ~$49 ($61 after), yearly billing; Community free [ManufacturingParadise Dec 2026] | Per-user cost × cashiers; implementation partner needed (6–16 wks cited for Mfg+Inv+Acct [TechUltra]); sweets UX (weight/mixed box/deposit) needs customisation; Egypt ETA via localisation/partner — verify |
| **Foodics** | Restaurant-chain POS (iPad), recipes/central kitchen/stock transfers claimed; inventory costing from Basic; accounting separate product [MB ALFA Dec 2026; BestSoftwares] | KSA: Starter SAR 2,749/yr, Basic 4,999, Advanced 8,499 per branch ex-VAT; Egypt Basic ~EGP 2,849/mo, Advanced ~EGP 3,734/mo billed annually (third-party record 27 Oct 2026) [Moving POS] | Restaurant-shaped, not factory production/yield/waste; ETA e-receipt not stated on site [MB ALFA]; hardware lock-in |
| **TIJAR Offline (bakery)** | Closest sweets semantics: recipe cost/piece+kg, batch production, waste/day-old, kg+piece+box, cake orders+deposit, tomorrow list [TIJAR] | From EGP 2,000 one-time (offer to 28 Dec 2026) [TIJAR] | **One shop, no branch sync**, no scale-label reading [TIJAR] — proves demand & semantics, not the multi-branch answer |
| **ASAS أساس / NAMRA** | ASAS: POS+inventory+accounting+manufacturing, in-transit transfers; NAMRA: sweets-factory ERP claims (BOM, WIP stages, ETA) [ASAS; NAMRA] | ASAS EGP 10k–25k/yr tiers [ASAS]; NAMRA price not published in source | NAMRA waste 9%→3.4% is vendor claim, unverified |

**Positioning conclusion (inference):** nobody above cleanly covers *Egyptian sweets factory + multi-branch + weight/box POS + cake deposits + yield/waste + ETA* in one Arabic product at SME price. That gap is the product. Qoyod/Daftra = accounting-led; Foodics = restaurant POS; Odoo = powerful but implementation-heavy; TIJAR = right semantics, single shop.

## 7. Scope: MVP vs Full

### MVP (sellable, one factory + N branches)
Items/units/tare, recipes+versions+cost/piece/kg, batch production with actual yield + lots/expiry/FEFO, waste/day-old, requisitions/transfers/in-transit/returns, POS kg/piece/box/mixed-box offline+sync, cake orders+deposits+tomorrow list, raw/packaging/finished inventory + stocktake, suppliers/purchases/payments, shifts/blind close, roles/audit, core reports (sales, produced-vs-sold-vs-waste, margin, branch P&L-lite, near-expiry, supplier balances), daily accounting export, ETA-ready data model (codes, QR payload) with submission **only if** client obligation confirmed.
*Excludes:* full GL, HR/payroll, oven scheduling, routes, loyalty/online store, scale-label integration, forecasting beyond par/weekday.

### Full
Double-entry GL + cost centres + financials, ETA e-invoice+e-receipt live, WIP stages + quality checks (HACCP logs), newsvendor production planning + seasonal forecast + MRP purchasing, markdown/allocation engine, HR/shifts scheduling, delivery/online orders, loyalty, scale/printer/label hardware depth, owner mobile dashboard/alerts.

## 8. Honest time estimate (1 senior dev, full-time, AI-assisted; add ~30–50% if part-time or requirements churn)

| Phase | MVP | Full (incremental) |
|---|---|---|
| Discovery at factory/branches, data templates (recipes, items, opening stock) | 1–2 wks (client-dependent) | — |
| Core: items/recipes/costing/inventory ledger/lots | 2–3 wks | — |
| Production + waste + transfers | 2 wks | +WIP/quality 2–3 wks |
| POS offline + sync + shifts/cash | 3–4 wks (hardest; do not compress) | +hardware/labels 1–2 wks |
| Cake orders/deposits, suppliers/purchases | 1–2 wks | — |
| Reports, roles, audit, export | 1–2 wks | +GL/financials 4–6 wks |
| OR planning (par→newsvendor/forecast/MRP) | par only, incl. above | 3–5 wks + needs sales history |
| ETA integration (if obliged) | data-ready only | 2–4 wks + seal/codes/client admin |
| Pilot: 1 branch + factory, training, fixes, rollout | 2–3 wks | 2 wks |
| **Total elapsed** | **~10–14 weeks to piloted MVP** (8 wks only if scope cut: no mixed-box, no deposits accounting depth, online-only POS — not recommended) | **+12–20 wks → ~6–9 months total to Full** |

With 2 devs: MVP ~7–9 wks elapsed (sync/POS still serial-critical). Biggest risks: recipe/yield data quality from client, opening-stock accuracy, ETA obligation surprise, hardware (scales/printers) variance, Eid/Ramadan go-live timing — **never go live in season; pilot in quiet weeks** [TIJAR Ramadan prep].

## 9. Open questions for owner (blockers to final quote)
Branch count + tills/branch? Factory also sells retail? Current system/paper? Recipe weights written or in chef's head? Sale mix kg vs piece vs box? Cake-order volume/deposit policy? ETA phase + VAT status + accountant's system? Internet reliability per branch? Scales/printers owned? Who counts stock, how often?

## Sources
- TIJAR bakery + Ramadan: https://www.tijar.app/en/offline/bakery · https://www.tijar.app/en/blog/bakery-ramadan-kahk-season-prep
- Ecosire Odoo bakery: https://ecosire.com/apps/odoo/bakery-food-production
- Shyphan bakery ERP: https://www.shyphan.com/industries/bakery-erp-software.html
- Parchika production: https://www.parchika.com/features/production-management
- NAMRA sweets ERP: https://www.getnamra.com/en/blog/namra-erp-sweets-confectionery-factories
- Stream Odoo sweets: https://odoo.stream.sa/en/industries/industrial-bakery-sweets
- Qoyod/Daftra/Wafeq comparison: https://www.fortunecode.org/guides/daftra-qoyod-alternatives
- Daftra plans: https://www.daftra.com/en/plans · Egypt pricing records: https://foundationcx.com/insights/erpnext-vs-daftra/ · https://www.dopave.net/blog/daftra-vs-dopave
- Qoyod pricing records: https://officesoftwaremarketplace.com/qoyod-review.html · https://tecfy.co/en/resources/odoo-vs-qoyod-vs-daftra
- Odoo pricing/features: https://manufacturingparadise.com/odoo-vs-netsuite/ · https://batchsheetguide.com/reviews/odoo/ · https://www.techultrasolutions.com/compare/odoo-vs-katana
- Foodics: https://bestsoftwares.com/foodics/ · https://pos.movingsystems.tech/en/pricing · https://www.mbalfa.com/blog/best-erp-restaurants-retail-egypt-gcc
- ASAS: https://asasapp.com/
- Egypt ETA: https://hyperp.co/resources/blog/egypt-e-receipt-e-invoice/ · https://smarttechstudio.ae/en/blog/eta-e-invoice-e-receipt-integration-egypt · https://softwaredirec.com/egypt
- Offline POS sync: https://docs.powersync.com/resources/architecture-guides/offline-first-pos · https://voxire.com/blog/offline-first-pos-go-sqlite-sync/ · https://encipherer.com/blog/offline-first-sync-engine-system-design/
- Newsvendor: https://interactiveprimer.com/concepts/applied-mathematics/operations-research/inventory/the-newsvendor-problem · https://optdir.com/en/problems/011-newsvendor-perishable-inventory-daily-order/
- Egypt confectionery seasonality (claim): https://www.indexbox.io/store/egypt-chocolate-confectionery-not-containing-fillings-market-analysis-forecast-size-trends-and-insights/
