"use client";
/** خطة بكرة — تعيش كاملة في الإنتاج بس: جدول أصناف + مخاطر في Section
 *  واحدة بتابات. في حالة اليوم (variant="today") وcompact بتبقى ملخص
 *  أرقام ولينكات، من غير تكرار الجدول. */
import { useState } from "react";
import { X } from "lucide-react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, formatLocale, ingredientQtyLabel, num, pct, qtyLabel } from "@/lib/format";

/* يكفي قد إيه بكلام بني آدم: «٠،٠ يوم» ما بتقولش حاجة. */
const coverLabel = (d: number): string =>
  formatLocale() === "en" ? (d < 1 ? "under a day" : `${num(d, 1)} days`)
  : d < 0.05 ? "خلص" : d < 1 ? "أقل من يوم" : d < 1.05 ? "يوم واحد" : `${num(d, 1)} يوم`;
import { DataTable, Empty, MenuItem, RowMenu, Section, StatStrip, StatusBadge, Tabs } from "./ui";
import { useAction, type Notify } from "./use-action";
import { PinGate, useIdempotencyKey } from "./shared";

/* أكشنات حلقة القرار متوصلة مباشرة (تكامل ٩٨): اعتماد الخطة وطلب
   الشراء من actions.ts بنفس ActionResult بتاع useAction. */
import { approveDecisionPlanAction, createPurchaseOrderAction } from "@/app/actions";

/** طلب شراء من سطور نقص/إعادة طلب — مورد يختاره المستخدم، والفرع المصنع. */
function PurchaseOrderButton({ data, lines, label, notify }: {
  data: Snapshot; label: string; notify?: Notify;
  lines: { ingredientId: string; qtyMilli: number }[];
}) {
  const [supplierId, setSupplierId] = useState(
    data.suppliers.find((x) => x.active)?.id ?? "");
  const [msg, setMsg] = useState<string | null>(null);
  const [gate, setGate] = useState(false);
  const { pending, run } = useAction(notify ?? ((m) => setMsg(m)));
  const key = useIdempotencyKey();
  const factory = data.branches.find((b) => b.kind === "FACTORY");
  if (!lines.length) return null;
  if (!data.suppliers.some((x) => x.active))
    return <p className="text-sm text-grey mt-3">مفيش مورد نشط — اعمل مورد الأول عشان طلب الشراء يتعمل.</p>;
  return (
    <div className="flex flex-wrap items-center gap-2 mt-3">
      <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}
        aria-label="مورد طلب الشراء" className="min-h-11">
        {data.suppliers.filter((x) => x.active).map((x) => (
          <option key={x.id} value={x.id}>{x.name}</option>))}
      </select>
      <button disabled={pending || !supplierId} className="btn btn-primary btn-sm"
        title={!supplierId ? "اختار مورد الأول" : undefined}
        onClick={() => setGate(true)}>
        {pending ? "بيعمل…" : label}
      </button>
      {gate && <PinGate title={label} action="purchase"
        binding={{ entityId: supplierId }} onClose={() => setGate(false)}
        onToken={(tok) => { setGate(false); run(() => createPurchaseOrderAction({
          supplierId, branchId: factory?.id ?? data.user.branchId ?? "",
          lines, idempotencyKey: key.key, stepUpToken: tok,
        }), () => key.rotate()); }} />}
      {msg && <span className="text-sm text-grey">{msg}</span>}
    </div>
  );
}

type Forecast = Snapshot["ops"]["forecast"][number];

/* ===== قرار بكرة الموحّد: القيود المشتركة فوق خطة كل صنف ===== */
const SCENARIO_LABEL: Record<string, string> = {
  balanced: "متوازن", margin: "هامش", "service-cash": "خدمة وسيولة", owner: "أوزان المالك",
};
function DecisionSection({ data, go, notify }: {
  data: Snapshot; go?: (s: string) => void; notify?: Notify;
}) {
  const decision = data.ops.decision;
  const isFactory = data.user.role === "FACTORY";
  const [scenarioId, setScenarioId] = useState("balanced");
  const [all, setAll] = useState(false);
  const [approveMsg, setApproveMsg] = useState<string | null>(null);
  const { pending: approvePending, run: runApprove } =
    useAction(notify ?? ((m) => setApproveMsg(m)));
  const approveKey = useIdempotencyKey();
  const [approveGate, setApproveGate] = useState(false);
  if (!decision || !decision.scenarios.length) return null;
  const sc = decision.scenarios.find((x) => x.id === scenarioId)
    ?? decision.scenarios[0];
  const rows = sc.items.filter((r) =>
    r.desiredBatches > 0 || r.allocatedBatches > 0 || r.committedBatches > 0);
  if (!rows.length && !sc.conflicts.length) return null;
  const shown = all ? rows : rows.slice(0, 8);
  const shortfall = sc.ingredients.filter((g) => g.purchaseShortfallQtyMilli > 0);
  const cutLabel = (r: typeof rows[number]): { text: string; danger: boolean } => {
    if (!r.cutReason) return { text: "كامل", danger: false };
    if (r.cutReason.kind === "ingredient")
      return { text: `خامة خلصت: ${r.cutReason.ingredientName ?? ""}`, danger: true };
    if (r.cutReason.kind === "capacity") return { text: "طاقة المصنع خلصت", danger: true };
    if (r.cutReason.kind === "cash") return { text: "حد السيولة خلص", danger: true };
    if (r.cutReason.kind === "resource")
      return { text: `مورد خلص: ${r.cutReason.resourceName ?? ""}`, danger: true };
    return { text: "قيمتها سالبة", danger: false };
  };
  const bindingLabel = (b: typeof sc.bindingConstraints[number]) =>
    b.kind === "ingredient" ? b.ingredientName ?? ""
    : b.kind === "resource" ? b.resourceName ?? "مورد"
    : b.kind === "capacity" ? "طاقة المصنع" : "حد السيولة";
  return (
    <Section title="قرار بكرة الموحّد"
      actions={(
        <span className="flex flex-wrap items-center gap-2">
          {decision.planStatus === "EXECUTED"
            ? <StatusBadge tone="success">الخطة اتنفذت</StatusBadge>
            : decision.planStatus === "APPROVED"
              ? <StatusBadge tone="info">معتمد{decision.approvedScenarioId
                  ? ` — ${SCENARIO_LABEL[decision.approvedScenarioId] ?? decision.approvedScenarioId}` : ""}</StatusBadge>
              : <button disabled={approvePending} title={(approvePending) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-primary btn-sm"
                  onClick={() => setApproveGate(true)}>
                  {approvePending ? "بيعتمد…" : "اعتمد قرار بكرة"}</button>}
          {approveGate && <PinGate title="اعتماد قرار بكرة" action="decision-approve"
            binding={{ entityId: sc.id }} onClose={() => setApproveGate(false)}
            onToken={(tok) => { setApproveGate(false); runApprove(() =>
              approveDecisionPlanAction(sc.id, { idempotencyKey: approveKey.key, stepUpToken: tok }),
              () => approveKey.rotate()); }} />}
          {go && shortfall.length ? (
            <button onClick={() => go("inventory")} className="btn btn-ghost btn-sm">اشتري خامات</button>
          ) : null}
        </span>
      )}>
      <Tabs<string> value={sc.id}
        options={decision.scenarios.map((x) => ({
          value: x.id, label: SCENARIO_LABEL[x.id] ?? x.id,
          count: x.totals.allocatedBatches }))}
        onChange={(v) => { setScenarioId(v); setAll(false); }} />
      {approveMsg && <p className="text-sm text-grey mt-2">{approveMsg}</p>}
      <div className="mt-4">
        <StatStrip items={[
          { label: "تشغيلات مخصصة", value: ar(sc.totals.allocatedBatches),
            sub: `مرغوب ${ar(sc.totals.desiredBatches)}` },
          ...(sc.totals.expectedProfitPiasters !== null
            ? [{ label: "ربح إضافي متوقع",
                 value: `${egp(sc.totals.expectedProfitPiasters)} ج`,
                 sub: "بعد قيمة الفائض",
                 tone: sc.totals.expectedProfitPiasters < 0 ? "danger" as const : undefined }]
            : []),
          { label: "نقد خارج", value: `${egp(sc.totals.cashOutPiasters)} ج`,
            sub: "تكلفة المخصص" },
          { label: "قيود ملزمة", value: ar(sc.bindingConstraints.length),
            sub: sc.bindingConstraints.length ? "قصّت الخطة" : "مفيش قيد قصّ",
            tone: sc.bindingConstraints.length ? "warn" as const : undefined },
        ]} />
      </div>
      {(!decision.capacitySet || !decision.cashLimitSet) && (
        <p className="mt-3 flex flex-wrap gap-2">
          {!decision.capacitySet && (
            <StatusBadge tone="warn">الطاقة مش مضبوطة — غير مقيدة</StatusBadge>)}
          {!decision.cashLimitSet && (
            <StatusBadge tone="warn">حد السيولة مش مضبوط — غير مقيد</StatusBadge>)}
        </p>
      )}
      {sc.conflicts.length > 0 && (
        <p className="mt-3 flex flex-wrap gap-2">
          {sc.conflicts.map((c, i) => (
            <StatusBadge key={i} tone="danger">
              تعارض ملتزم: {c.kind === "ingredient" ? c.ingredientName
                : c.kind === "resource" ? c.resourceName
                : c.kind === "capacity" ? "طاقة المصنع" : "حد السيولة"}
            </StatusBadge>))}
        </p>
      )}
      {(sc.resources?.length ?? 0) > 0 && (
        <p className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">موارد</span>
          {sc.resources!.map((r) => (
            <StatusBadge key={r.id} tone={r.unconstrained ? "warn" : "muted"}>
              <span data-no-i18n>{r.name}</span>
              {r.unconstrained ? " — غير مقيد معلن"
                : ` — ${ar(r.utilizationPct ?? 0)}٪ من سعته`}
            </StatusBadge>))}
        </p>
      )}
      {!decision.ownerWeightsSet && (
        <p className="mt-3"><StatusBadge tone="warn">
          أوزان المالك مش مضبوطة — مفيش سيناريو رابع
        </StatusBadge></p>
      )}
      {(decision.calendarEvents?.length ?? 0) > 0 && (
        <p className="mt-3 flex flex-wrap gap-2">
          {decision.calendarEvents!.slice(0, 3).map((e) => (
            <StatusBadge key={e.id} tone={e.measured ? "info" : "warn"}>
              <span data-no-i18n>{e.name}</span> {ar(e.dateKey)}
              {e.measured ? ` ×${ar((e.factorBps ?? 10000) / 10000)}` : " — غير مقاس، σ أوسع"}
            </StatusBadge>))}
        </p>
      )}
      {decision.backtest && (
        <p className="mt-3 text-sm font-semibold">
          {decision.backtest.enough
            ? <>ندم الخطة: {egp(decision.backtest.regretPiasters ?? 0)} ج
                (فعلي {egp(decision.backtest.actualProfitPiasters ?? 0)} ·
                أوراكل {egp(decision.backtest.oracleProfitPiasters ?? 0)} ·
                مرغوب {egp(decision.backtest.desiredProfitPiasters ?? 0)} ·
                صفر {egp(decision.backtest.zeroProfitPiasters ?? 0)}) —
                عينة {ar(decision.backtest.sampleLines)} سطر،
                مستبعد نفاد {ar(decision.backtest.censoredExcluded)}</>
            : <>الندم لسه عينته صغيرة: {ar(decision.backtest.sampleLines)} من
                {ar(decision.backtest.minLines)} سطر على الأقل</>}
        </p>
      )}
      {decision.overrides && decision.overrides.total > 0 && (
        <p className="mt-2 text-sm text-grey">
          تجاوزات مسجلة {ar(decision.overrides.total)} — تقرير تعلّم بس،
          مفيش تعديل تلقائي
          {decision.overrides.avgDelta !== null
            ? ` · متوسط انحراف ${ar(decision.overrides.avgDelta)}` : ""}
        </p>
      )}
      {sc.bindingConstraints.length > 0 && (
        <p className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">قيود ملزمة</span>
          {sc.bindingConstraints.map((b, i) => (
            <StatusBadge key={i} tone="warn">
              <span data-no-i18n>{bindingLabel(b)}</span>
              {b.shadowPricePiastersPerUnit != null && (
                <> · سعر ظل تقريبي {egp(b.shadowPricePiastersPerUnit)} ج/
                  {b.kind === "capacity" ? "تشغيلة" : b.kind === "cash" ? "جنيه سيولة" : "وحدة"}</>)}
            </StatusBadge>))}
        </p>
      )}
      <div className="mt-4 table-scroll -mx-4 px-4">
        <table className="data-table table-fit w-full">
          <thead><tr><th>الصنف</th><th>مرغوب</th><th>مخصص</th><th>نقص متوقع</th><th>فائض متوقع</th><th>سبب القص</th></tr></thead>
          <tbody>
          {shown.map((r) => {
            const cut = cutLabel(r);
            return (
              <tr key={r.productId}>
                <td>
                  <b data-no-i18n>{r.productName}</b>
                  {r.committedBatches > 0 && (
                    <> <StatusBadge tone="info">ملتزم {ar(r.committedBatches)}</StatusBadge></>)}
                </td>
                <td>{ar(r.desiredBatches)}</td>
                <td><b className="text-lg">{ar(r.allocatedBatches)}</b></td>
                <td>{r.expectedShortageQtyMilli > 0
                  ? <b className="text-danger">{qtyLabel(r.expectedShortageQtyMilli, r.sellBy)}</b> : "—"}</td>
                <td>{r.expectedLeftoverQtyMilli > 0
                  ? qtyLabel(r.expectedLeftoverQtyMilli, r.sellBy) : "—"}</td>
                <td>{cut.danger
                  ? <StatusBadge tone="danger">{cut.text}</StatusBadge>
                  : <span className="text-grey">{cut.text}</span>}</td>
              </tr>
            );
          })}
          </tbody>
        </table>
        {rows.length > 8 && (
          <button onClick={() => setAll((v) => !v)} className="btn btn-quiet btn-sm mt-3">
            {all ? "اقفل الباقي" : `شوف باقي القرار — ${ar(rows.length - 8)} صنف`}
          </button>
        )}
      </div>
      {shortfall.length > 0 && (
        <div className="mt-5">
          <h3 className="mb-3">نقص خامات للمرغوب</h3>
          <div className="table-scroll -mx-4 px-4">
          <table className="data-table table-fit w-full">
            <thead><tr><th>الخامة</th><th>في المخزون</th><th>هيتستخدم</th>
              <th>ناقص للمرغوب</th>{!isFactory && <th>تكلفة الناقص</th>}</tr></thead>
            <tbody>
            {shortfall.map((g) => (
              <tr key={g.ingredientId}>
                <td><b data-no-i18n>{g.name}</b></td>
                <td>{ingredientQtyLabel(g.stockQtyMilli, g.baseUnit)}</td>
                <td>{ingredientQtyLabel(g.usedQtyMilli, g.baseUnit)}</td>
                <td><b>{ingredientQtyLabel(g.purchaseShortfallQtyMilli, g.baseUnit)}</b></td>
                {!isFactory && <td>{egp(g.purchaseShortfallCostPiasters)} ج</td>}
              </tr>
            ))}
            </tbody>
          </table>
          </div>
          <PurchaseOrderButton data={data} notify={notify}
            label="اعمل طلب شراء بنقص المخصص"
            lines={shortfall.filter((g) => g.allocatedShortfallQtyMilli > 0)
              .map((g) => ({ ingredientId: g.ingredientId,
                qtyMilli: g.allocatedShortfallQtyMilli }))} />
        </div>
      )}
    </Section>
  );
}

export function OpsPlan({ data, go, compact = false, variant, notify }: {
  data: Snapshot; go?: (s: string) => void; compact?: boolean; variant?: "today";
  notify?: Notify;
}) {
  const [allPlan, setAllPlan] = useState(false);
  const [allRisk, setAllRisk] = useState(false);
  const [whyId, setWhyId] = useState<string | null>(null);
  const [riskTab, setRiskTab] = useState<"transfer" | "expiry" | "reorder">("transfer");
  const ops = data.ops;
  const isFactory = data.user.role === "FACTORY";
  const isCashier = data.user.role === "CASHIER";
  const rows = ops.forecast.filter((f) => f.suggestedBatches === null || f.suggestedBatches > 0 || (f.coverDays ?? 99) < 1.5);
  const sorted = [...(rows.length ? rows : ops.forecast)].sort((a, b) =>
    Number((b.suggestedBatches ?? 0) > 0) - Number((a.suggestedBatches ?? 0) > 0) ||
    Number(b.recipeId !== null) - Number(a.recipeId !== null));
  const errPct = ops.wapePct; // مقياس خطأ واحد: WAPE — MAPE بيختفي مع أيام الصفر
  const totalBatches = ops.forecast.reduce((a, f) => a + (f.suggestedBatches ?? 0), 0);
  const showReorder = !isCashier || variant === "today";
  const riskCount = ops.transferSuggestions.length + ops.expiryRisk.length
    + (showReorder ? ops.reorder.length : 0);

  const whyRows = (f: Forecast): [string, string, boolean][] => {
    const out: [string, string, boolean][] = [];
    if (Math.abs(f.trendPct) >= 3)
      out.push(["الطلب", `${f.trendPct > 0 ? "طالع" : "نازل"} ${pct(Math.abs(f.trendPct))}`, false]);
    if (f.forecastLoQtyMilli != null && f.forecastHiQtyMilli != null)
      out.push(["المدى المتوقع", `${qtyLabel(f.forecastLoQtyMilli, f.sellBy)} – ${qtyLabel(f.forecastHiQtyMilli, f.sellBy)}`, false]);
    if (f.stockoutPct != null && f.stockoutPct >= 25)
      out.push([f.worstBranchStockout
        ? `خطر النفاد — أسوأ فرع ${f.worstBranchStockout.branchName}` : "خطر النفاد",
        pct(f.stockoutPct), true]);
    if (f.cappedByShelfLife) out.push(["الإنتاج", "مقصوص بسقف الصلاحية", false]);
    if (!isCashier || variant === "today") {
      for (const b of f.branchNeed)
        out.push([b.branchName,
          b.needQtyMilli > 0 ? `${qtyLabel(b.forecastQtyMilli, f.sellBy)} · ناقص ${qtyLabel(b.needQtyMilli, f.sellBy)}` : qtyLabel(b.forecastQtyMilli, f.sellBy),
          b.needQtyMilli > 0]);
      if (f.expectedWasteBps !== null) {
        if (f.learnedWasteBps !== null) {
          out.push([`هالك متعلَّم من ${ar(f.wasteRuns)} تشغيلة`, pct(f.learnedWasteBps / 100, 1), false]);
          if (f.learnedWasteCiLoBps != null && f.learnedWasteCiHiBps != null)
            out.push(["مدى الثقة", `${pct(f.learnedWasteCiLoBps / 100, 1)} – ${pct(f.learnedWasteCiHiBps / 100, 1)}`, false]);
          out.push(["الوصفة كانت", pct(f.expectedWasteBps / 100, 1), false]);
        } else out.push([`الهالك لسه بيتعلّم (${ar(f.wasteRuns)} تشغيلة)`, pct(f.expectedWasteBps / 100, 1), false]);
      }
    }
    return out;
  };

  /* ===== ملخص حالة اليوم: أرقام ولينكات، والتفاصيل في الإنتاج ===== */
  if (variant === "today" || compact) {
    return (
      <Section title={`خطة بكرة — ${ops.tomorrowLabel}`}
        actions={go ? (
          <>
            <button onClick={() => go("production")} className="btn btn-ghost btn-sm">خطة الإنتاج</button>
            {ops.transferSuggestions.length > 0 && (
              <button onClick={() => go("branches")} className="btn btn-ghost btn-sm">التحويلات</button>)}
            {(ops.expiryRisk.length > 0 || (showReorder && ops.reorder.length > 0)) && (
              <button onClick={() => go("inventory")} className="btn btn-ghost btn-sm">المخزون</button>)}
          </>
        ) : undefined}>
        {ops.ready ? (
          <StatStrip items={[
            ...(!isFactory && ops.tomorrowSalesPiasters !== null
              ? [{ label: isCashier ? "مبيعات فرعك المتوقعة بكرة" : "مبيعات بكرة المتوقعة",
                   value: `${egp(ops.tomorrowSalesPiasters)} ج`, sub: "من أيام بيع فاتت" }] : []),
            { label: "تشغيلات مقترحة", value: ar(totalBatches), sub: "لخطة بكرة" },
            { label: "تحويلات مقترحة", value: ar(ops.transferSuggestions.length), sub: ops.transferSuggestions.length ? "بدل إنتاج جديد" : "مفيش تحويلات" },
            { label: "خطر انتهاء", value: ar(ops.expiryRisk.length), sub: ops.expiryRisk.length ? "هينتهي قبل ما يتباع" : "مفيش خطر",
              tone: ops.expiryRisk.length ? "danger" as const : undefined },
            ...(showReorder ? [{ label: "خامات قربت تخلص", value: ar(ops.reorder.length), sub: "اطلب قبل ما تقف",
              tone: ops.reorder.length ? "warn" as const : undefined }] : []),
          ]} />
        ) : (
          <StatStrip items={[
            { label: "أيام بيع عندنا", value: ar(ops.activeDays), sub: "بيانات حقيقية متسجلة" },
            { label: "التوقّع بيشتغل بعد", value: `${ar(7)} أيام`, sub: "من أول بيع متسجل" },
          ]} />
        )}
        {ops.ready && ops.tomorrowLoPiasters != null && ops.tomorrowHiPiasters != null && !isFactory && (
          <p className="text-sm text-grey mt-3">
            المدى المتوقع <b className="text-ink">{egp(ops.tomorrowLoPiasters)} – {egp(ops.tomorrowHiPiasters)} ج</b>
            {errPct != null && <> · خطأ التوقّع <b className="text-ink">{pct(errPct, 1)}</b></>}
          </p>
        )}
      </Section>
    );
  }

  /* ===== الخطة الكاملة (الإنتاج) ===== */
  const planShown = allPlan ? sorted : sorted.slice(0, 6);
  const riskTabs = [
    ...(ops.transferSuggestions.length
      ? [{ value: "transfer" as const, label: "حوّل بدل ما تنتج", count: ops.transferSuggestions.length }] : []),
    ...(ops.expiryRisk.length
      ? [{ value: "expiry" as const, label: "هينتهي قبل ما يتباع", count: ops.expiryRisk.length }] : []),
    ...(showReorder && ops.reorder.length
      ? [{ value: "reorder" as const, label: "خامات قربت تخلص", count: ops.reorder.length }] : []),
  ];
  const activeTab = riskTabs.some((t) => t.value === riskTab) ? riskTab : riskTabs[0]?.value;
  const riskGo = activeTab === "transfer"
    ? go && <button onClick={() => go("branches")} className="btn btn-ghost btn-sm">التحويلات</button>
    : go && <button onClick={() => go("inventory")} className="btn btn-ghost btn-sm">
        {activeTab === "reorder" ? "اشتري خامات" : "المخزون"}</button>;
  const expiryShown = allRisk ? ops.expiryRisk : ops.expiryRisk.slice(0, 5);
  const reorderShown = allRisk ? ops.reorder : ops.reorder.slice(0, 5);
  const riskTruncated = activeTab === "transfer" ? data.meta.truncated.transferSuggestions
    : activeTab === "expiry" ? data.meta.truncated.expiryRisk : data.meta.truncated.reorder;
  const riskHidden = activeTab === "expiry" ? ops.expiryRisk.length - expiryShown.length
    : activeTab === "reorder" ? ops.reorder.length - reorderShown.length : 0;

  return (
    <div className="flex flex-col gap-3">
      <Section title={`خطة بكرة — ${ops.tomorrowLabel}`}
        actions={<StatusBadge>{ar(ops.activeDays)} يوم بيع</StatusBadge>}>
        {ops.ready ? (
          <div className="mb-5">
            <StatStrip items={[
              ...(!isFactory && ops.tomorrowSalesPiasters !== null
                ? [{ label: isCashier ? "مبيعات فرعك المتوقعة بكرة" : "مبيعات بكرة المتوقعة",
                     value: `${egp(ops.tomorrowSalesPiasters)} ج`, sub: "من أيام بيع فاتت" }] : []),
              ...(ops.tomorrowLoPiasters != null && ops.tomorrowHiPiasters != null && !isFactory
                ? [{ label: "المدى المتوقع",
                     value: `${egp(ops.tomorrowLoPiasters)} – ${egp(ops.tomorrowHiPiasters)} ج`, sub: "بين أقل وأعلى احتمال" }] : []),
              { label: "خطأ التوقّع", value: errPct != null ? pct(errPct, 1) : "—", sub: "من آخر توقعات اتقاست" },
              ...(ops.biasPct != null && Math.abs(ops.biasPct) >= 3
                ? [{ label: ops.biasPct > 0 ? "بنقلّل التوقّع" : "بنزوّد التوقّع",
                     value: pct(Math.abs(ops.biasPct), 1), sub: "انحراف ثابت بنصلّحه" }] : []),
              { label: "تشغيلات مقترحة", value: ar(totalBatches), sub: "لخطة بكرة" },
            ]} />
          </div>
        ) : (
          <div className="facts mb-5 max-w-[520px]">
            <div className="fact"><span>أيام بيع عندنا</span><b>{ar(ops.activeDays)}</b></div>
            <div className="fact"><span>التوقّع بيشتغل بعد</span><b>{ar(7)} أيام</b></div>
          </div>
        )}

        {!ops.ready || sorted.length === 0 ? (
          <Empty>
            {!ops.ready
              ? "مفيش خطة متلفقة — أول ما تكمل أيام بيع كافية هتظهر هنا التشغيلات المقترحة."
              : ops.forecast.length === 0
                ? "البيانات كافية بس مفيش صنف ليه توقّع أو احتياج دلوقتي — المخزون فوق الحد ومفيش خطر انتهاء باين."
                : "مفيش تشغيلات مقترحة لبكرة — المخزون الحالي يكفي التوقّع."}
          </Empty>
        ) : (
          <>
            <DataTable head={["الصنف", "متوقع بكرة", "مخزون", "يكفي", "تشغيلات", ""]}>
              {planShown.map((f) => (
                <tr key={f.productId}>
                  <td><b data-no-i18n>{f.productName}</b></td>
                  <td>{f.forecastQtyMilli > 0 ? qtyLabel(f.forecastQtyMilli, f.sellBy) : "—"}</td>
                  <td>{qtyLabel(f.stockQtyMilli, f.sellBy)}</td>
                  <td>{f.coverDays !== null ? (
                    <span className="flex items-center gap-2.5">
                      <span className="status-bar !h-[12px] w-24 shrink-0" aria-hidden>
                        <i style={{ width: `${Math.min(100, (f.coverDays / 2) * 100)}%` }} />
                      </span>
                      <StatusBadge tone={f.coverDays < 1 ? "danger" : f.coverDays < 1.5 ? "warn" : "success"}>
                        {coverLabel(f.coverDays)}</StatusBadge>
                    </span>) : "—"}</td>
                  <td>{f.suggestedBatches !== null && f.suggestedBatches > 0
                    ? <b className="text-lg">{ar(f.suggestedBatches)}</b>
                    : <span className="text-grey">مفيش</span>}</td>
                  <td className="text-end">
                    <RowMenu label={`تفاصيل ${f.productName}`}>
                      <MenuItem onClick={() => setWhyId(f.productId)}>ليه؟ شوف التفاصيل</MenuItem>
                    </RowMenu>
                  </td>
                </tr>
              ))}
            </DataTable>
            {sorted.length > 6 && (
              <button onClick={() => setAllPlan((v) => !v)} className="btn btn-quiet btn-sm mt-3">
                {allPlan ? "اقفل الباقي" : `شوف باقي الخطة — ${ar(sorted.length - 6)} صنف`}
              </button>
            )}
            {data.meta.truncated.forecast && (
              <p className="mt-2"><span className="badge badge-warn">في أصناف تانية في الخطة مش ظاهرة هنا</span></p>
            )}
          </>
        )}
      </Section>

      {!isCashier && <DecisionSection data={data} go={go} notify={notify} />}

      {riskCount > 0 && activeTab && (
        <Section title="محتاج تصرف" actions={riskGo || undefined}>
          <Tabs<"transfer" | "expiry" | "reorder"> value={activeTab} options={riskTabs}
            onChange={(v) => { setRiskTab(v); setAllRisk(false); }} />
          <div className="mt-4">
            {activeTab === "transfer" && (
              <DataTable head={["الصنف", "من", "إلى", "الكمية", "الحالة"]}>
                {ops.transferSuggestions.map((t, i) => (
                  <tr key={i}>
                    <td><b data-no-i18n>{t.productName}</b></td>
                    <td data-no-i18n>{t.fromBranchName}</td>
                    <td data-no-i18n>{t.toBranchName}</td>
                    <td><b>{qtyLabel(t.qtyMilli, t.sellBy)}</b></td>
                    <td><StatusBadge tone="info">حوّل بدل ما تنتج</StatusBadge></td>
                  </tr>
                ))}
              </DataTable>
            )}
            {activeTab === "expiry" && (
              <DataTable head={["الصنف", "الفرع", "المخزون", "يكفي", "متوقع ينتهي", "الحالة"]}>
                {expiryShown.map((r, i) => (
                  <tr key={i}>
                    <td><b data-no-i18n>{r.productName}</b></td>
                    <td data-no-i18n>{r.branchName}</td>
                    <td>{qtyLabel(r.qtyMilli, r.sellBy)}</td>
                    <td>{coverLabel(r.coverDays)}</td>
                    <td>{r.expectedExpiredQtyMilli ? qtyLabel(r.expectedExpiredQtyMilli, r.sellBy) : "—"}</td>
                    <td><StatusBadge tone="danger">هينتهي قبل ما يتباع</StatusBadge></td>
                  </tr>
                ))}
              </DataTable>
            )}
            {activeTab === "reorder" && (<>
              <DataTable head={["الخامة", "باقي", "يكفي", "نقطة الطلب", ...(isFactory ? [] : ["التكلفة"]), "اطلب"]}>
                {reorderShown.map((r) => (
                  <tr key={r.ingredientId}>
                    <td><b data-no-i18n>{r.name}</b></td>
                    <td>{ingredientQtyLabel(r.stockQtyMilli, r.baseUnit)}</td>
                    <td><StatusBadge tone={r.coverDays < 1 ? "danger" : "warn"}>
                      {coverLabel(r.coverDays)}</StatusBadge></td>
                    <td>{r.reorderPointQtyMilli != null
                      ? ingredientQtyLabel(r.reorderPointQtyMilli, r.baseUnit) : "—"}</td>
                    {!isFactory && <td>{egp(r.costPiasters)} ج</td>}
                    <td><b>{ingredientQtyLabel(r.reorderQtyMilli, r.baseUnit)}</b></td>
                  </tr>
                ))}
              </DataTable>
              <PurchaseOrderButton data={data} notify={notify}
                label="اعمل طلب شراء بإعادة الطلب"
                lines={ops.reorder.map((r) => ({ ingredientId: r.ingredientId,
                  qtyMilli: r.reorderQtyMilli }))} />
            </>)}
          </div>
          {riskHidden > 0 && (
            <button onClick={() => setAllRisk(true)} className="btn btn-quiet btn-sm mt-3">
              شوف الباقي — {ar(riskHidden)}
            </button>
          )}
          {riskTruncated && (
            <p className="mt-2"><span className="badge badge-warn">في أصناف تانية مش ظاهرة هنا</span></p>
          )}
        </Section>
      )}

      {whyId && (() => {
        const f = sorted.find((x) => x.productId === whyId);
        if (!f) return null;
        const detail = whyRows(f);
        return (
          <div className="fixed inset-0 z-[90] bg-black/45 grid place-items-center px-4 py-6 overflow-y-auto"
            role="dialog" aria-modal="true" aria-label={`ليه ${f.productName}`}
            onClick={() => setWhyId(null)}
            onKeyDown={(e) => { if (e.key === "Escape") setWhyId(null); }}>
            <div className="card ds-elev-modal w-full max-w-[640px] p-6 sheet-in"
              onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between gap-4 mb-4">
                <h2 data-no-i18n>{f.productName} — ليه؟</h2>
                <button autoFocus onClick={() => setWhyId(null)} aria-label="إغلاق"
                  className="btn btn-quiet btn-sm !px-2"><X size={20} /></button>
              </div>
              <div className="table-scroll"><table className="table-fit"><tbody>
                <tr>
                  <td className="text-grey">متوقع بكرة</td>
                  <td><b>{qtyLabel(f.forecastQtyMilli, f.sellBy)}</b></td>
                </tr>
                <tr>
                  <td className="text-grey">مخزون</td>
                  <td><b>{qtyLabel(f.stockQtyMilli, f.sellBy)}</b></td>
                </tr>
                {f.coverDays !== null && (
                  <tr>
                    <td className="text-grey">يكفي</td>
                    <td><b className={f.coverDays < 1 ? "text-danger" : ""}>{coverLabel(f.coverDays)}</b></td>
                  </tr>
                )}
                {f.suggestedBatches !== null && (
                  <tr>
                    <td className="text-grey">تشغيلات مقترحة</td>
                    <td><b>{f.suggestedBatches > 0 ? ar(f.suggestedBatches) : "مفيش"}</b></td>
                  </tr>
                )}
                {detail.map(([label, value, danger]) => (
                  <tr key={label}>
                    <td className="text-grey" data-no-i18n>{label}</td>
                    <td><b className={danger ? "text-danger" : ""}>{value}</b></td>
                  </tr>
                ))}
              </tbody></table></div>
              <button onClick={() => setWhyId(null)} className="btn btn-primary btn-lg w-full mt-5">تمام</button>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
