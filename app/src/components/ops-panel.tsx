"use client";
/** خطة بكرة — تعيش كاملة في الإنتاج بس: جدول أصناف + مخاطر في Section
 *  واحدة بتابات. في حالة اليوم (variant="today") وcompact بتبقى ملخص
 *  أرقام ولينكات، من غير تكرار الجدول. */
import { useState } from "react";
import { X } from "lucide-react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, ingredientQtyLabel, num, pct, qtyLabel } from "@/lib/format";
import { DataTable, Empty, MenuItem, RowMenu, Section, StatStrip, StatusBadge, Tabs } from "./ui";

type Forecast = Snapshot["ops"]["forecast"][number];

export function OpsPlan({ data, go, compact = false, variant }: {
  data: Snapshot; go?: (s: string) => void; compact?: boolean; variant?: "today";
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
      out.push(["خطر النفاد", pct(f.stockoutPct), true]);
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
                   value: `${egp(ops.tomorrowSalesPiasters)} ج` }] : []),
            { label: "تشغيلات مقترحة", value: ar(totalBatches) },
            { label: "تحويلات مقترحة", value: ar(ops.transferSuggestions.length) },
            { label: "خطر انتهاء", value: ar(ops.expiryRisk.length),
              tone: ops.expiryRisk.length ? "danger" as const : undefined },
            ...(showReorder ? [{ label: "خامات قربت تخلص", value: ar(ops.reorder.length),
              tone: ops.reorder.length ? "warn" as const : undefined }] : []),
          ]} />
        ) : (
          <StatStrip items={[
            { label: "أيام بيع عندنا", value: ar(ops.activeDays) },
            { label: "التوقّع بيشتغل بعد", value: `${ar(7)} أيام` },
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
                     value: `${egp(ops.tomorrowSalesPiasters)} ج` }] : []),
              ...(ops.tomorrowLoPiasters != null && ops.tomorrowHiPiasters != null && !isFactory
                ? [{ label: "المدى المتوقع",
                     value: `${egp(ops.tomorrowLoPiasters)} – ${egp(ops.tomorrowHiPiasters)} ج` }] : []),
              { label: "خطأ التوقّع", value: errPct != null ? pct(errPct, 1) : "—" },
              ...(ops.biasPct != null && Math.abs(ops.biasPct) >= 3
                ? [{ label: ops.biasPct > 0 ? "بنقلّل التوقّع" : "بنزوّد التوقّع",
                     value: pct(Math.abs(ops.biasPct), 1) }] : []),
              { label: "تشغيلات مقترحة", value: ar(totalBatches) },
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
                  <td>{f.coverDays !== null
                    ? <StatusBadge tone={f.coverDays < 1 ? "danger" : f.coverDays < 1.5 ? "warn" : "success"}>
                        {num(f.coverDays, 1)} يوم</StatusBadge>
                    : "—"}</td>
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
              <p className="text-sm text-grey mt-2">ولسه أصناف في الخطة غير اللي ظاهرين هنا.</p>
            )}
          </>
        )}
      </Section>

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
                    <td>{num(r.coverDays, 1)} يوم</td>
                    <td>{r.expectedExpiredQtyMilli ? qtyLabel(r.expectedExpiredQtyMilli, r.sellBy) : "—"}</td>
                    <td><StatusBadge tone="danger">هينتهي قبل ما يتباع</StatusBadge></td>
                  </tr>
                ))}
              </DataTable>
            )}
            {activeTab === "reorder" && (
              <DataTable head={["الخامة", "باقي", "يكفي", "نقطة الطلب", ...(isFactory ? [] : ["التكلفة"]), "اطلب"]}>
                {reorderShown.map((r) => (
                  <tr key={r.ingredientId}>
                    <td><b data-no-i18n>{r.name}</b></td>
                    <td>{ingredientQtyLabel(r.stockQtyMilli, r.baseUnit)}</td>
                    <td><StatusBadge tone={r.coverDays < 1 ? "danger" : "warn"}>
                      {num(r.coverDays, 1)} يوم</StatusBadge></td>
                    <td>{r.reorderPointQtyMilli != null
                      ? ingredientQtyLabel(r.reorderPointQtyMilli, r.baseUnit) : "—"}</td>
                    {!isFactory && <td>{egp(r.costPiasters)} ج</td>}
                    <td><b>{ingredientQtyLabel(r.reorderQtyMilli, r.baseUnit)}</b></td>
                  </tr>
                ))}
              </DataTable>
            )}
          </div>
          {riskHidden > 0 && (
            <button onClick={() => setAllRisk(true)} className="btn btn-quiet btn-sm mt-3">
              شوف الباقي — {ar(riskHidden)}
            </button>
          )}
          {riskTruncated && (
            <p className="text-sm text-grey mt-2">ولسه أصناف غير اللي ظاهرين هنا.</p>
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
              <div className="table-scroll"><table><tbody>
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
                    <td><b className={f.coverDays < 1 ? "text-danger" : ""}>{num(f.coverDays, 1)} يوم</b></td>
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
