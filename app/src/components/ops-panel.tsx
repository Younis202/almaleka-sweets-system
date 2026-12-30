"use client";
/** خطة بكرة — بحوث عمليات حقيقية. القرار برقم كبير، والحقائق بلاطات
 *  (عنوان + رقم) وصفوف، مش فقرات نمل. التفاصيل ورا «ليه؟» صفوف برضه. */
import type { Snapshot } from "@/lib/types";
import { ar, egp, ingredientQtyLabel, num, pct, qtyLabel } from "@/lib/format";

function Fact({ label, value, danger = false }: { label: string; value: string; danger?: boolean }) {
  return <div className={`fact${danger ? " danger" : ""}`}><span>{label}</span><b>{value}</b></div>;
}
function Row({ label, value, danger = false, noI18n = false }: { label: string; value: string; danger?: boolean; noI18n?: boolean }) {
  return (
    <div className="minirow">
      <span data-no-i18n={noI18n || undefined} className="text-[17px] font-semibold text-grey min-w-0">{label}</span>
      <b className={`text-[19px] leading-snug min-w-0 text-end ${danger ? "text-danger" : ""}`}>{value}</b>
    </div>
  );
}

export function OpsPlan({ data, go, compact = false }: {
  data: Snapshot; go?: (s: string) => void; compact?: boolean;
}) {
  const ops = data.ops;
  const isFactory = data.user.role === "FACTORY";
  const isCashier = data.user.role === "CASHIER";
  const rows = ops.forecast.filter((f) => f.suggestedBatches === null || f.suggestedBatches > 0 || (f.coverDays ?? 99) < 1.5);
  const sorted = [...(rows.length ? rows : ops.forecast)].sort((a, b) =>
    Number((b.suggestedBatches ?? 0) > 0) - Number((a.suggestedBatches ?? 0) > 0) ||
    Number(b.recipeId !== null) - Number(a.recipeId !== null));
  const shown = sorted.slice(0, compact ? 4 : 6);
  const errPct = ops.wapePct; // مقياس خطأ واحد: WAPE — MAPE بيختفي مع أيام الصفر

  return (
    <section className="bg-panel rounded-[32px] ds-elev-panel px-6 sm:px-9 py-8 min-h-0">
      <div className="flex flex-wrap items-start justify-between gap-5">
        <div className="min-w-0 flex-1 basis-[320px]">
          <h2 className="text-[28px] font-bold leading-snug">خطة بكرة — {ops.tomorrowLabel}</h2>
          {ops.ready ? (
            <div className="facts on-panel mt-4" style={{gridTemplateColumns:"repeat(auto-fit,minmax(min(150px,100%),1fr))"}}>
              <Fact label="أيام بيع" value={ar(ops.activeDays)} />
              {errPct != null && <Fact label="خطأ التوقّع" value={pct(errPct, 1)} />}
              {ops.biasPct != null && Math.abs(ops.biasPct) >= 3 &&
                <Fact label={ops.biasPct > 0 ? "بنقلّل التوقّع" : "بنزوّد التوقّع"} value={pct(Math.abs(ops.biasPct), 1)} />}
            </div>
          ) : (
            <div className="facts on-panel mt-4 max-w-[420px]">
              <Fact label="أيام بيع عندنا" value={ar(ops.activeDays)} />
              <Fact label="التوقّع بيشتغل بعد" value={`${ar(7)} أيام`} />
            </div>
          )}
        </div>
        {!isFactory && ops.tomorrowSalesPiasters !== null && (
          <div className="min-w-0 sm:shrink-0 sm:text-end">
            <div className="text-[17px] font-semibold text-grey">{isCashier ? "مبيعات فرعك المتوقعة بكرة" : "مبيعات بكرة المتوقعة"}</div>
            <div className="mt-2 text-[40px] font-bold leading-none text-accent">{egp(ops.tomorrowSalesPiasters)} <span className="text-[19px]">ج</span></div>
            {ops.tomorrowLoPiasters != null && ops.tomorrowHiPiasters != null && (
              <div className="mt-3 text-[17px] font-semibold text-grey">المدى المتوقع <b className="text-ink">{egp(ops.tomorrowLoPiasters)} – {egp(ops.tomorrowHiPiasters)} ج</b></div>)}
          </div>
        )}
      </div>

      {!ops.ready || shown.length === 0 ? (
        <p className="mt-6 rounded-[22px] bg-panel2 px-7 py-6 text-[19px] font-semibold leading-relaxed">
          {!ops.ready
            ? "مفيش خطة متلفقة — أول ما تكمل أيام بيع كافية هتظهر هنا التشغيلات المقترحة."
            : ops.forecast.length === 0
              ? "البيانات كافية بس مفيش صنف ليه توقّع أو احتياج دلوقتي — المخزون فوق الحد ومفيش خطر انتهاء باين."
              : "مفيش تشغيلات مقترحة لبكرة — المخزون الحالي يكفي التوقّع."}
        </p>
      ) : (
        <div className="mt-6 grid grid-cols-1 lg:grid-cols-2 gap-4">
          {shown.map((f) => (
            <div key={f.productId} className="rounded-[22px] bg-panel2 px-6 sm:px-7 py-6 min-w-0">
              <div className="flex flex-col items-start gap-3 min-[560px]:flex-row min-[560px]:justify-between min-[560px]:gap-4">
                <div data-no-i18n className="text-[24px] font-bold leading-snug min-w-0">{f.productName}</div>
                {f.suggestedBatches !== null && (f.suggestedBatches > 0 ? (
                  <div className="shrink-0 text-start min-[560px]:text-end">
                    <div className="text-[40px] font-bold leading-none text-accent">{ar(f.suggestedBatches)}</div>
                    <div className="mt-2 text-[16px] font-semibold text-grey">تشغيلة مقترحة</div>
                  </div>
                ) : <div className="shrink-0 text-[18px] font-bold text-grey">مفيش تشغيلة مقترحة</div>)}
              </div>
              <div className="facts mt-4">
                <Fact label="متوقع بكرة" value={qtyLabel(f.forecastQtyMilli, f.sellBy)} />
                <Fact label="مخزون" value={qtyLabel(f.stockQtyMilli, f.sellBy)} />
                {f.coverDays !== null && <Fact label="يكفي" value={`${num(f.coverDays, 1)} يوم`} danger={f.coverDays < 1} />}
              </div>
              <details className="mt-3">
                <summary className="min-h-[48px] inline-flex items-center cursor-pointer rounded-[14px] bg-panel px-5 text-[17px] font-bold text-accent ds-press-soft">ليه؟ شوف التفاصيل</summary>
                <div className="mt-3 flex flex-col gap-2.5">
                  {Math.abs(f.trendPct) >= 3 && <Row label="الطلب" value={`${f.trendPct > 0 ? "طالع" : "نازل"} ${pct(Math.abs(f.trendPct))}`} />}
                  {f.forecastLoQtyMilli != null && f.forecastHiQtyMilli != null &&
                    <Row label="المدى المتوقع" value={`${qtyLabel(f.forecastLoQtyMilli, f.sellBy)} – ${qtyLabel(f.forecastHiQtyMilli, f.sellBy)}`} />}
                  {f.stockoutPct != null && f.stockoutPct >= 25 && <Row label="خطر النفاد" value={pct(f.stockoutPct)} danger />}
                  {f.cappedByShelfLife && <Row label="الإنتاج" value="مقصوص بسقف الصلاحية" />}
                  {!isCashier && f.branchNeed.map((b) => (
                    <Row key={b.branchName} label={b.branchName} noI18n
                      value={b.needQtyMilli > 0 ? `${qtyLabel(b.forecastQtyMilli, f.sellBy)} · ناقص ${qtyLabel(b.needQtyMilli, f.sellBy)}` : qtyLabel(b.forecastQtyMilli, f.sellBy)}
                      danger={b.needQtyMilli > 0} />
                  ))}
                  {!isCashier && f.expectedWasteBps !== null && (f.learnedWasteBps !== null ? <>
                    <Row label={`هالك متعلَّم من ${ar(f.wasteRuns)} تشغيلة`} value={pct(f.learnedWasteBps / 100, 1)} />
                    {f.learnedWasteCiLoBps != null && f.learnedWasteCiHiBps != null &&
                      <Row label="مدى الثقة" value={`${pct(f.learnedWasteCiLoBps / 100, 1)} – ${pct(f.learnedWasteCiHiBps / 100, 1)}`} />}
                    <Row label="الوصفة كانت" value={pct(f.expectedWasteBps / 100, 1)} />
                  </> : <Row label={`الهالك لسه بيتعلّم (${ar(f.wasteRuns)} تشغيلة)`} value={pct(f.expectedWasteBps / 100, 1)} />)}
                </div>
              </details>
            </div>
          ))}
        </div>
      )}

      {(sorted.length > shown.length || data.meta.truncated.forecast) && (
        <p className="mt-4 text-[17px] font-semibold text-grey">
          ولسه {ar(Math.max(0, sorted.length - shown.length))} صنف في الخطة{data.meta.truncated.forecast ? "، والقائمة مسقوفة عند أعلى احتياج" : ""}.
        </p>
      )}

      {(ops.transferSuggestions.length > 0 || ops.expiryRisk.length > 0 || (!isCashier && ops.reorder.length > 0)) && (
        <div className="mt-6 grid grid-cols-1 lg:grid-cols-3 gap-4">
          {ops.transferSuggestions.length > 0 && (
            <div className="rounded-[22px] bg-pinksoft px-6 py-6">
              <div className="text-[22px] font-bold">حوّل بدل ما تنتج</div>
              <div className="mt-4 flex flex-col gap-2.5">
                {ops.transferSuggestions.map((t, i) => (
                  <div key={i} className="minirow">
                    <span className="min-w-0"><b data-no-i18n className="block text-[19px] leading-snug">{t.productName}</b>
                      <span data-no-i18n className="block mt-1.5 text-[16px] font-semibold text-grey">{t.fromBranchName} ← {t.toBranchName}</span></span>
                    <b className="text-[22px] shrink-0">{qtyLabel(t.qtyMilli, t.sellBy)}</b>
                  </div>
                ))}
              </div>
              {data.meta.truncated.transferSuggestions && <p className="mt-3 text-[16px] font-semibold text-grey">ولسه تحويلات مقترحة غيرها.</p>}
              {go && <button onClick={() => go("branches")} className="mt-4 min-h-[52px] px-6 rounded-[14px] bg-panel font-bold text-[18px] text-accent hover:bg-accent hover:text-onaccent">افتح التحويلات</button>}
            </div>
          )}
          {ops.expiryRisk.length > 0 && (
            <div className="rounded-[22px] bg-pinksoft px-6 py-6">
              <div className="text-[22px] font-bold">مخزون هيبات قبل ما يتباع</div>
              <div className="mt-4 flex flex-col gap-2.5">
                {ops.expiryRisk.map((r, i) => (
                  <div key={i} className="minirow">
                    <span className="min-w-0"><b data-no-i18n className="block text-[19px] leading-snug">{r.productName}</b>
                      <span className="block mt-1.5 text-[16px] font-semibold text-grey"><span data-no-i18n>{r.branchName}</span> · يكفي {num(r.coverDays, 1)} يوم{r.expectedExpiredQtyMilli ? ` · متوقع ينتهي ${qtyLabel(r.expectedExpiredQtyMilli, r.sellBy)}` : ""}</span></span>
                    <b className="text-[22px] shrink-0">{qtyLabel(r.qtyMilli, r.sellBy)}</b>
                  </div>
                ))}
              </div>
              {data.meta.truncated.expiryRisk && <p className="mt-3 text-[16px] font-semibold text-grey">ولسه أصناف بخطر انتهاء غيرها.</p>}
              {go && <button onClick={() => go("inventory")} className="mt-4 min-h-[52px] px-6 rounded-[14px] bg-panel font-bold text-[18px] text-accent hover:bg-accent hover:text-onaccent">راجع المخزون</button>}
            </div>
          )}
          {!isCashier && ops.reorder.length > 0 && (
            <div className="rounded-[22px] bg-pinksoft px-6 py-6">
              <div className="text-[22px] font-bold">خامات قربت تخلص</div>
              <div className="mt-4 flex flex-col gap-2.5">
                {ops.reorder.slice(0, 4).map((r) => (
                  <div key={r.ingredientId} className="minirow">
                    <span className="min-w-0"><b data-no-i18n className="block text-[19px] leading-snug">{r.name}</b>
                      <span className="block mt-1.5 text-[16px] font-semibold text-grey">باقي {ingredientQtyLabel(r.stockQtyMilli, r.baseUnit)} · يكفي {num(r.coverDays, 1)} يوم{r.reorderPointQtyMilli != null ? ` · نقطة الطلب ${ingredientQtyLabel(r.reorderPointQtyMilli, r.baseUnit)}` : ""}{isFactory ? "" : ` · ${egp(r.costPiasters)} ج`}</span></span>
                    <span className="shrink-0 text-end"><span className="block text-[16px] font-semibold text-grey">اطلب</span>
                      <b className="text-[22px]">{ingredientQtyLabel(r.reorderQtyMilli, r.baseUnit)}</b></span>
                  </div>
                ))}
              </div>
              {(ops.reorder.length > 4 || data.meta.truncated.reorder) && <p className="mt-3 text-[16px] font-semibold text-grey">ولسه خامات قربت تخلص غيرها.</p>}
              {go && <button onClick={() => go("inventory")} className="mt-4 min-h-[52px] px-6 rounded-[14px] bg-panel font-bold text-[18px] text-accent hover:bg-accent hover:text-onaccent">اشتري خامات</button>}
            </div>
          )}
        </div>
      )}
      {(shown.length <= 2 || (ops.transferSuggestions.length === 0 && ops.expiryRisk.length === 0 &&
        (isCashier || ops.reorder.length === 0))) && (
        <div className="facts on-panel mt-6">
          <Fact label="أصناف ليها توقّع" value={ar(ops.forecast.length)} />
          <Fact label="تشغيلات مقترحة" value={ar(ops.forecast.reduce((a, f) => a + (f.suggestedBatches ?? 0), 0))} />
          <Fact label="تحويلات مقترحة" value={ar(ops.transferSuggestions.length)} />
          <Fact label="خطر انتهاء" value={ar(ops.expiryRisk.length)} danger={ops.expiryRisk.length > 0} />
          {!isCashier && <Fact label="خامات قربت تخلص" value={ar(ops.reorder.length)} danger={ops.reorder.length > 0} />}
        </div>
      )}
    </section>
  );
}
