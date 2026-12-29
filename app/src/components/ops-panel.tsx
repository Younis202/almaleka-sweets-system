"use client";
/** خطة بكرة — بحوث عمليات حقيقية: توقّع من بيع ٢٨ يوم كامل، تشغيلات
 *  مقترحة بعد المخزون، هالك متعلَّم من التشغيلات، ودقة التوقّع برقمها.
 *  لو البيانات مش كفاية بيقول كده صراحة بدل ما يخترع رقم. */
import type { Snapshot } from "@/lib/types";
import { ar, egp, ingredientQtyLabel, num, pct, qtyLabel } from "@/lib/format";

export function OpsPlan({ data, go, compact = false }: {
  data: Snapshot; go?: (s: string) => void; compact?: boolean;
}) {
  const ops = data.ops;
  const isFactory = data.user.role === "FACTORY";
  const isCashier = data.user.role === "CASHIER";
  const rows = ops.forecast.filter((f) => f.suggestedBatches === null || f.suggestedBatches > 0 || (f.coverDays ?? 99) < 1.5);
  // اللي ليه وصفة وتشغيلات مقترحة الأول — دي خطة إنتاج قبل ما تكون قائمة نقص
  const sorted = [...(rows.length ? rows : ops.forecast)].sort((a, b) =>
    Number((b.suggestedBatches ?? 0) > 0) - Number((a.suggestedBatches ?? 0) > 0) ||
    Number(b.recipeId !== null) - Number(a.recipeId !== null));
  const shown = sorted.slice(0, compact ? 4 : 6);

  return (
    <section className="bg-panel rounded-[32px] shadow-[0_2px_14px_rgb(60_30_35/.06)] px-6 sm:px-9 py-8 min-h-0">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-[28px] font-bold leading-snug">خطة بكرة — {ops.tomorrowLabel}</h2>
          <p className="mt-2.5 text-[17px] leading-relaxed text-[#8A6E66]">
            {ops.ready
              ? `من بيع آخر ${ar(ops.daysOfHistory)} يوم كامل (${ar(ops.activeDays)} يوم بيع) ومخزون دلوقتي${ops.wapePct != null ? ` · خطأ التوقّع الفعلي ${pct(ops.wapePct, 1)}` : ops.mapePct !== null ? ` · خطأ توقّع آخر ${ar(ops.mapeDays)} أيام ${pct(ops.mapePct, 1)}` : ""}${ops.biasPct != null && Math.abs(ops.biasPct) >= 3 ? ` · ${ops.biasPct > 0 ? "بنقلّل التوقّع" : "بنزوّد التوقّع"} ${pct(Math.abs(ops.biasPct), 1)}` : ""}`
              : `لسه بنجمّع بيانات — التوقّع بيشتغل بعد ${ar(7)} أيام بيع كاملة (عندنا ${ar(ops.activeDays)})`}
          </p>
        </div>
        {!isFactory && ops.tomorrowSalesPiasters !== null && (
          <div className="min-w-0 sm:shrink-0 sm:text-end">
            <div className="text-[17px] font-semibold text-[#8A6E66]">{isCashier ? "مبيعات فرعك المتوقعة بكرة" : "مبيعات بكرة المتوقعة"}</div>
            <div className="mt-2 text-[40px] font-bold leading-none text-accent">{egp(ops.tomorrowSalesPiasters)} <span className="text-[19px]">ج</span></div>
            {ops.tomorrowLoPiasters != null && ops.tomorrowHiPiasters != null && (
              <div className="mt-2 text-[16px] font-semibold text-[#8A6E66]">المدى المتوقع {egp(ops.tomorrowLoPiasters)} – {egp(ops.tomorrowHiPiasters)} ج</div>)}
          </div>
        )}
      </div>

      {!ops.ready || shown.length === 0 ? (
        <p className="mt-6 rounded-[22px] bg-panel2 px-7 py-6 text-[18px] leading-relaxed text-grey">
          مفيش خطة متلفقة — أول ما تكمل أيام بيع كافية هتظهر هنا التشغيلات المقترحة والاحتياج لكل فرع.
        </p>
      ) : (
        <div className="mt-6 grid grid-cols-1 lg:grid-cols-2 gap-4">
          {shown.map((f) => (
            <div key={f.productId} className="rounded-[22px] bg-panel2 px-6 sm:px-7 py-6 min-w-0">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-[22px] font-bold leading-snug">{f.productName}</div>
                  {/* القرار الأول بسطر واحد — التحليل كله ورا «ليه؟» عشان عين العامل ما تغرقش */}
                  <p className="mt-2.5 text-[19px] font-semibold leading-relaxed text-[#8A6E66]">
                    متوقع بكرة {qtyLabel(f.forecastQtyMilli, f.sellBy)} · مخزون {qtyLabel(f.stockQtyMilli, f.sellBy)}
                    {f.coverDays !== null ? ` · يكفي ${num(f.coverDays, 1)} يوم` : ""}
                  </p>
                </div>
                {f.suggestedBatches !== null && (
                  <div className="shrink-0 flex sm:block items-baseline gap-3">
                    {f.suggestedBatches > 0 ? <>
                    <div className="text-[38px] font-bold leading-none text-accent">{ar(f.suggestedBatches)}</div>
                    <div className="mt-2 text-[16px] font-semibold text-[#8A6E66]">تشغيلة مقترحة</div></>
                    : <div className="text-[18px] font-bold leading-snug text-grey">مفيش تشغيلة<br />مقترحة</div>}
                  </div>
                )}
              </div>
              <details className="mt-2">
                <summary className="min-h-[44px] inline-flex items-center cursor-pointer text-[17px] font-bold text-accent">ليه؟ شوف التفاصيل</summary>
                <p className="mt-1 text-[17px] leading-relaxed text-[#8A6E66]">
                  {Math.abs(f.trendPct) >= 3 ? `الطلب ${f.trendPct > 0 ? "طالع" : "نازل"} ${pct(Math.abs(f.trendPct))} · ` : ""}
                  {f.forecastLoQtyMilli != null && f.forecastHiQtyMilli != null ? `المدى المتوقع ${qtyLabel(f.forecastLoQtyMilli, f.sellBy)} – ${qtyLabel(f.forecastHiQtyMilli, f.sellBy)} · ` : ""}
                  {f.stockoutPct != null && f.stockoutPct >= 25 ? `خطر النفاد ${pct(f.stockoutPct)} · ` : ""}
                  {f.cappedByShelfLife ? "الإنتاج مقصوص بسقف الصلاحية · " : ""}
                </p>
                {!isCashier && (
                  <p className="mt-2 text-[17px] leading-relaxed text-grey">
                    {f.branchNeed.map((b) => `${b.branchName}: ${qtyLabel(b.forecastQtyMilli, f.sellBy)}${b.needQtyMilli > 0 ? ` (ناقص ${qtyLabel(b.needQtyMilli, f.sellBy)})` : ""}`).join(" · ")}
                  </p>
                )}
                {!isCashier && f.expectedWasteBps !== null && (
                  <p className="mt-2 text-[16px] leading-relaxed text-[#8A6E66]">
                    {f.learnedWasteBps !== null
                      ? `هالك متعلَّم من ${ar(f.wasteRuns)} تشغيلة: ${pct(f.learnedWasteBps / 100, 1)}${f.learnedWasteCiLoBps != null && f.learnedWasteCiHiBps != null ? ` (مدى الثقة ${pct(f.learnedWasteCiLoBps / 100, 1)} – ${pct(f.learnedWasteCiHiBps / 100, 1)})` : ""} (الوصفة كانت ${pct(f.expectedWasteBps / 100, 1)})`
                      : `الهالك لسه بيتعلّم (${ar(f.wasteRuns)} تشغيلة) — بنحسب بمتوقع الوصفة ${pct(f.expectedWasteBps / 100, 1)}`}
                  </p>
                )}
              </details>
            </div>
          ))}
        </div>
      )}

      {(ops.transferSuggestions.length > 0 || ops.expiryRisk.length > 0 || (!isCashier && ops.reorder.length > 0)) && (
        <div className="mt-6 grid grid-cols-1 lg:grid-cols-3 gap-4">
          {ops.transferSuggestions.length > 0 && (
            <div className="rounded-[22px] bg-pinksoft px-6 py-6">
              <div className="text-[20px] font-bold">حوّل بدل ما تنتج</div>
              <div className="mt-3 flex flex-col gap-2.5">
                {ops.transferSuggestions.map((t, i) => (
                  <p key={i} className="text-[17px] leading-relaxed">{t.productName}: {qtyLabel(t.qtyMilli, t.sellBy)} من {t.fromBranchName} لـ{t.toBranchName}</p>
                ))}
              </div>
              {go && <button onClick={() => go("branches")} className="mt-4 min-h-[48px] px-6 rounded-[14px] bg-panel font-bold text-[17px] text-accent hover:bg-accent hover:text-onaccent">افتح التحويلات</button>}
            </div>
          )}
          {ops.expiryRisk.length > 0 && (
            <div className="rounded-[22px] bg-pinksoft px-6 py-6">
              <div className="text-[20px] font-bold">مخزون هيبات قبل ما يتباع</div>
              <div className="mt-3 flex flex-col gap-2.5">
                {ops.expiryRisk.map((r, i) => (
                  <p key={i} className="text-[17px] leading-relaxed">{r.productName} في {r.branchName}: {qtyLabel(r.qtyMilli, r.sellBy)} يكفي {num(r.coverDays, 1)} يوم وصلاحيته {ar(r.shelfLifeDays)} أيام</p>
                ))}
              </div>
              {go && <button onClick={() => go("inventory")} className="mt-4 min-h-[48px] px-6 rounded-[14px] bg-panel font-bold text-[17px] text-accent hover:bg-accent hover:text-onaccent">راجع المخزون</button>}
            </div>
          )}
          {!isCashier && ops.reorder.length > 0 && (
            <div className="rounded-[22px] bg-pinksoft px-6 py-6">
              <div className="text-[20px] font-bold">خامات قربت تخلص</div>
              <div className="mt-3 flex flex-col gap-2.5">
                {ops.reorder.slice(0, 4).map((r) => (
                  <p key={r.ingredientId} className="text-[17px] leading-relaxed">
                    {r.name}: باقي {ingredientQtyLabel(r.stockQtyMilli, r.baseUnit)} يكفي {num(r.coverDays, 1)} يوم — اطلب {ingredientQtyLabel(r.reorderQtyMilli, r.baseUnit)}{isFactory ? "" : ` (${egp(r.costPiasters)} ج)`}
                  </p>
                ))}
              </div>
              {go && <button onClick={() => go("inventory")} className="mt-4 min-h-[48px] px-6 rounded-[14px] bg-panel font-bold text-[17px] text-accent hover:bg-accent hover:text-onaccent">اشتري خامات</button>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
