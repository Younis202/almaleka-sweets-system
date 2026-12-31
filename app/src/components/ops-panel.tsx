"use client";
/** خطة بكرة — بحوث عمليات حقيقية. القرار برقم كبير، والحقائق بلاطات
 *  (عنوان + رقم) وصفوف، مش فقرات نمل. التفاصيل ورا «ليه؟» صفوف برضه. */
import { useState } from "react";
import { X } from "lucide-react";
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

export function OpsPlan({ data, go, compact = false, variant }: {
  data: Snapshot; go?: (s: string) => void; compact?: boolean; variant?: "today";
}) {
  const [allPlan, setAllPlan] = useState(false);
  const [allExpiry, setAllExpiry] = useState(false);
  const [allReorder, setAllReorder] = useState(false);
  const [whyId, setWhyId] = useState<string | null>(null);
  const ops = data.ops;
  const isFactory = data.user.role === "FACTORY";
  const isCashier = data.user.role === "CASHIER";
  const rows = ops.forecast.filter((f) => f.suggestedBatches === null || f.suggestedBatches > 0 || (f.coverDays ?? 99) < 1.5);
  const sorted = [...(rows.length ? rows : ops.forecast)].sort((a, b) =>
    Number((b.suggestedBatches ?? 0) > 0) - Number((a.suggestedBatches ?? 0) > 0) ||
    Number(b.recipeId !== null) - Number(a.recipeId !== null));
  const shown = sorted.slice(0, compact ? 4 : 6);
  const errPct = ops.wapePct; // مقياس خطأ واحد: WAPE — MAPE بيختفي مع أيام الصفر

  /* حالة اليوم مالك ٧٤: جدول أولويات + مخاطر صفوف — اسم ورقم وفعل بس */
  if (variant === "today") {
    const planRows = allPlan ? sorted : sorted.slice(0, 4);
    const expiryRows = allExpiry ? ops.expiryRisk : ops.expiryRisk.slice(0, 3);
    const reorderRows = allReorder ? ops.reorder : ops.reorder.slice(0, 3);
    const whyTiles = (f: typeof sorted[number]) => {
      const tiles: [string, string, boolean][] = [];
      if (Math.abs(f.trendPct) >= 3)
        tiles.push(["الطلب", `${f.trendPct > 0 ? "طالع" : "نازل"} ${pct(Math.abs(f.trendPct))}`, false]);
      if (f.forecastLoQtyMilli != null && f.forecastHiQtyMilli != null)
        tiles.push(["المدى المتوقع", `${qtyLabel(f.forecastLoQtyMilli, f.sellBy)} – ${qtyLabel(f.forecastHiQtyMilli, f.sellBy)}`, false]);
      if (f.stockoutPct != null && f.stockoutPct >= 25)
        tiles.push(["خطر النفاد", pct(f.stockoutPct), true]);
      if (f.cappedByShelfLife) tiles.push(["الإنتاج", "مقصوص بسقف الصلاحية", false]);
      for (const b of f.branchNeed)
        tiles.push([b.branchName,
          b.needQtyMilli > 0 ? `${qtyLabel(b.forecastQtyMilli, f.sellBy)} · ناقص ${qtyLabel(b.needQtyMilli, f.sellBy)}` : qtyLabel(b.forecastQtyMilli, f.sellBy),
          b.needQtyMilli > 0]);
      if (f.expectedWasteBps !== null) {
        if (f.learnedWasteBps !== null) {
          tiles.push([`هالك متعلَّم من ${ar(f.wasteRuns)} تشغيلة`, pct(f.learnedWasteBps / 100, 1), false]);
          if (f.learnedWasteCiLoBps != null && f.learnedWasteCiHiBps != null)
            tiles.push(["مدى الثقة", `${pct(f.learnedWasteCiLoBps / 100, 1)} – ${pct(f.learnedWasteCiHiBps / 100, 1)}`, false]);
          tiles.push(["الوصفة كانت", pct(f.expectedWasteBps / 100, 1), false]);
        } else tiles.push([`الهالك لسه بيتعلّم (${ar(f.wasteRuns)} تشغيلة)`, pct(f.expectedWasteBps / 100, 1), false]);
      }
      return tiles;
    };
    return (
      <>
        <section className="bg-panel ds-elev-panel rounded-[32px] px-5 sm:px-9 py-7 sm:py-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[28px] sm:text-[32px] font-bold">خطة بكرة — {ops.tomorrowLabel}</h2>
            <span className="min-h-[48px] px-5 rounded-full bg-panel2 inline-flex items-center text-[17px] font-bold">
              {ar(ops.activeDays)} يوم بيع
            </span>
          </div>
          {ops.ready ? (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-6">
              <span className="block min-w-0 col-span-2 lg:col-span-1 rounded-[22px] bg-brand text-white px-6 py-6">
                <span className="block text-[17px] font-semibold text-white/80">مبيعات بكرة المتوقعة</span>
                <span className="block text-[36px] sm:text-[40px] font-bold mt-3 leading-none">
                  {ops.tomorrowSalesPiasters !== null ? <>{egp(ops.tomorrowSalesPiasters)} <span className="text-[19px]">ج</span></> : "—"}
                </span>
                {ops.tomorrowLoPiasters != null && ops.tomorrowHiPiasters != null && (
                  <span className="block mt-3 text-[16px] font-semibold text-white/80">
                    المدى المتوقع {egp(ops.tomorrowLoPiasters)} – {egp(ops.tomorrowHiPiasters)} ج
                  </span>)}
              </span>
              {[[ "خطأ التوقّع", errPct != null ? pct(errPct, 1) : "—" ],
                [ "انحراف التوقّع", ops.biasPct != null ? `${ops.biasPct <= 0 ? "+" : "−"}${pct(Math.abs(ops.biasPct), 1)}` : "—" ],
                [ "أصناف في الخطة", ar(sorted.length) ]].map(([l, v]) => (
                <span key={l} className="block min-w-0 rounded-[22px] bg-panel2 px-6 py-6">
                  <span className="block text-[17px] font-semibold text-accent">{l}</span>
                  <span className="block text-[36px] sm:text-[40px] font-bold mt-3 leading-none">{v}</span>
                </span>))}
            </div>
          ) : (
            <div className="facts on-panel mt-6 max-w-[520px]">
              <Fact label="أيام بيع عندنا" value={ar(ops.activeDays)} />
              <Fact label="التوقّع بيشتغل بعد" value={`${ar(7)} أيام`} />
            </div>
          )}

          {ops.ready && shown.length > 0 && (
            <div className="mt-7">
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
                {planRows.map((f, i) => (
                  <div key={f.productId} className="rounded-[22px] bg-panel2 px-5 sm:px-7 py-6">
                    <div className="flex items-center gap-4">
                      <span className="w-[56px] h-[56px] rounded-[16px] bg-brand text-white grid place-items-center text-[24px] font-bold shrink-0">{ar(i + 1)}</span>
                      <b data-no-i18n className="flex-1 text-[24px] sm:text-[26px] leading-snug min-w-0">{f.productName}</b>
                      {f.suggestedBatches !== null && f.suggestedBatches > 0 && (
                        <span className="shrink-0 text-end">
                          <span className="block text-[36px] font-bold leading-none text-accent">{ar(f.suggestedBatches)}</span>
                          <span className="block mt-1.5 text-[16px] font-semibold text-grey">تشغيلة مقترحة</span>
                        </span>)}
                    </div>
                    <div className="grid grid-cols-3 gap-3.5 mt-5">
                      {[[ "متوقع بكرة", f.forecastQtyMilli > 0 ? qtyLabel(f.forecastQtyMilli, f.sellBy) : "—", false ],
                        [ "المخزون", qtyLabel(f.stockQtyMilli, f.sellBy), false ],
                        [ "يكفي", f.coverDays !== null ? `${num(f.coverDays, 1)} يوم` : "—", f.coverDays !== null && f.coverDays < 1 ]].map(([l, v, danger]) => (
                        <span key={l as string} className="block min-w-0 rounded-[18px] bg-panel px-4 sm:px-5 py-4">
                          <span className="block text-[16px] font-semibold text-accent">{l}</span>
                          <span className={`block text-[21px] sm:text-[24px] font-bold mt-2 leading-snug ${danger ? "text-danger" : ""}`}>{v}</span>
                        </span>))}
                    </div>
                    <button onClick={() => setWhyId(f.productId)}
                      aria-haspopup="dialog"
                      className="mt-4 min-h-[52px] px-6 rounded-[14px] bg-panel text-[17px] font-bold text-accent ds-elev-card hover:text-ink">
                      ليه؟ شوف التفاصيل
                    </button>
                  </div>
                ))}
              </div>
              {sorted.length > 4 && !allPlan && (
                <button onClick={() => setAllPlan(true)}
                  className="mt-5 w-full min-h-[56px] rounded-[16px] bg-panel text-[18px] font-bold text-accent ds-elev-card hover:text-ink">
                  باقي الخطة — {ar(sorted.length - 4)} أصناف
                </button>
              )}
              {data.meta.truncated.forecast && (
                <p className="mt-3 text-[16px] font-semibold text-grey">القائمة مسقوفة عند أعلى احتياج.</p>
              )}
            </div>
          )}
          {ops.ready && shown.length === 0 && (
            <div className="facts on-panel mt-6">
              <Fact label="أصناف ليها توقّع" value={ar(ops.forecast.length)} />
              <Fact label="تشغيلات مقترحة" value={ar(ops.forecast.reduce((a, f) => a + (f.suggestedBatches ?? 0), 0))} />
            </div>
          )}
        </section>

        {(ops.transferSuggestions.length > 0 || ops.expiryRisk.length > 0 || ops.reorder.length > 0) && (<>
            {ops.transferSuggestions.length > 0 && (
              <section className="bg-pinksoft rounded-[32px] px-5 sm:px-8 py-7 flex flex-col mt-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-[26px] font-bold">حوّل بدل ما تنتج</h2>
                  {go && <button onClick={() => go("branches")} className="min-h-[48px] px-5 rounded-[14px] bg-panel2 text-[17px] font-bold text-accent hover:text-ink shrink-0">التحويلات</button>}
                </div>
                <div className="flex flex-col gap-3 mt-5">
                  {ops.transferSuggestions.map((t, i) => (
                    <div key={i} className="flex items-center justify-between gap-4 rounded-[18px] bg-panel px-5 py-4">
                      <span className="min-w-0">
                        <b data-no-i18n className="block text-[20px] leading-snug">{t.productName}</b>
                        <span data-no-i18n className="block mt-1 text-[16px] font-semibold text-grey">{t.fromBranchName} ← {t.toBranchName}</span>
                      </span>
                      <b className="text-[22px] shrink-0">{qtyLabel(t.qtyMilli, t.sellBy)}</b>
                    </div>
                  ))}
                </div>
                {data.meta.truncated.transferSuggestions &&
                  <p className="mt-3 text-[16px] font-semibold text-grey">ولسه تحويلات مقترحة غيرها.</p>}
                {go && <button onClick={() => go("branches")} className="mt-4 w-full min-h-[56px] rounded-[16px] bg-panel text-[18px] font-bold text-accent ds-elev-card hover:text-ink">افتح التحويلات</button>}
              </section>
            )}
          {(ops.expiryRisk.length > 0 || ops.reorder.length > 0) && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-6 items-start">
            {ops.expiryRisk.length > 0 && (
              <section className="bg-pinksoft rounded-[32px] px-5 sm:px-8 py-7 flex flex-col">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-[26px] font-bold">هينتهي قبل ما يتباع</h2>
                  {go && <button onClick={() => go("inventory")} className="min-h-[48px] px-5 rounded-[14px] bg-panel2 text-[17px] font-bold text-accent hover:text-ink shrink-0">المخزون</button>}
                </div>
                <div className="flex flex-col gap-3 mt-5">
                  {expiryRows.map((r, i) => (
                    <div key={i} className="rounded-[18px] bg-panel px-5 py-4">
                      <b data-no-i18n className="block text-[21px] leading-snug">{r.productName}</b>
                      <div className="grid grid-cols-2 gap-2.5 mt-3.5">
                        {[[ "الفرع", r.branchName, true ],
                          [ "الكمية", qtyLabel(r.qtyMilli, r.sellBy), false ],
                          [ "يكفي", `${num(r.coverDays, 1)} يوم`, false ],
                          ...(r.expectedExpiredQtyMilli ? [[ "متوقع ينتهي", qtyLabel(r.expectedExpiredQtyMilli, r.sellBy), false ]] : [])
                        ].map(([l, v, noI18n]) => (
                          <span key={l as string} className="block min-w-0 rounded-[14px] bg-panel2 px-4 py-3">
                            <span className="block text-[15px] font-semibold text-accent">{l}</span>
                            <b data-no-i18n={noI18n ? true : undefined} className="block text-[19px] font-bold mt-1 leading-snug">{v}</b>
                          </span>))}
                      </div>
                    </div>
                  ))}
                </div>
                {ops.expiryRisk.length > 3 && !allExpiry && (
                  <button onClick={() => setAllExpiry(true)}
                    className="mt-4 w-full min-h-[56px] rounded-[16px] bg-panel text-[18px] font-bold text-accent ds-elev-card hover:text-ink">
                    باقي الأصناف ←
                  </button>
                )}
                {data.meta.truncated.expiryRisk &&
                  <p className="mt-3 text-[16px] font-semibold text-grey">ولسه أصناف بخطر انتهاء غيرها.</p>}
              </section>
            )}
            {ops.reorder.length > 0 && (
              <section className="bg-pinksoft rounded-[32px] px-5 sm:px-8 py-7 flex flex-col">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-[26px] font-bold">خامات قربت تخلص</h2>
                  {go && <button onClick={() => go("inventory")} className="min-h-[48px] px-5 rounded-[14px] bg-panel2 text-[17px] font-bold text-accent hover:text-ink shrink-0">اشتري خامات</button>}
                </div>
                <div className="flex flex-col gap-3 mt-5">
                  {reorderRows.map((r) => (
                    <div key={r.ingredientId} className="rounded-[18px] bg-panel px-5 py-4">
                      <div className="flex items-baseline justify-between gap-4">
                        <b data-no-i18n className="text-[21px] leading-snug min-w-0">{r.name}</b>
                        <span className="shrink-0 rounded-full bg-brand text-white px-4 py-1.5 text-[17px] font-bold">اطلب {ingredientQtyLabel(r.reorderQtyMilli, r.baseUnit)}</span>
                      </div>
                      <div className={`grid gap-2.5 mt-3.5 ${r.reorderPointQtyMilli != null ? "grid-cols-2" : "grid-cols-3"}`}>
                        {[[ "باقي", ingredientQtyLabel(r.stockQtyMilli, r.baseUnit) ],
                          [ "يكفي", `${num(r.coverDays, 1)} يوم` ],
                          ...(r.reorderPointQtyMilli != null ? [[ "نقطة الطلب", ingredientQtyLabel(r.reorderPointQtyMilli, r.baseUnit) ]] : []),
                          [ "التكلفة", `${egp(r.costPiasters)} ج` ]
                        ].map(([l, v]) => (
                          <span key={l} className="block min-w-0 rounded-[14px] bg-panel2 px-4 py-3">
                            <span className="block text-[15px] font-semibold text-accent">{l}</span>
                            <b className="block text-[19px] font-bold mt-1 leading-snug">{v}</b>
                          </span>))}
                      </div>
                    </div>
                  ))}
                </div>
                {ops.reorder.length > 3 && !allReorder && (
                  <button onClick={() => setAllReorder(true)}
                    className="mt-4 w-full min-h-[56px] rounded-[16px] bg-panel text-[18px] font-bold text-accent ds-elev-card hover:text-ink">
                    باقي الخامات ←
                  </button>
                )}
                {data.meta.truncated.reorder &&
                  <p className="mt-3 text-[16px] font-semibold text-grey">ولسه خامات قربت تخلص غيرها.</p>}
              </section>
            )}
          </div>
          )}
        </>)}
        {whyId && (() => {
          const f = sorted.find((x) => x.productId === whyId);
          if (!f) return null;
          const rank = sorted.indexOf(f) + 1;
          return (
            <div className="fixed inset-0 z-[90] bg-black/45 grid place-items-center px-4 py-6 overflow-y-auto" role="dialog" aria-modal="true"
              aria-label={`ليه ${f.productName}`} onClick={() => setWhyId(null)}
              onKeyDown={(e) => { if (e.key === "Escape") setWhyId(null); }}>
              <div className="w-full max-w-[860px] rounded-[28px] bg-panel px-6 sm:px-9 py-8 ds-elev-modal" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center gap-4">
                  <span className="w-[56px] h-[56px] rounded-[16px] bg-brand text-white grid place-items-center text-[24px] font-bold shrink-0">{ar(rank)}</span>
                  <b data-no-i18n className="flex-1 text-[26px] sm:text-[30px] leading-snug min-w-0">{f.productName}</b>
                  <button autoFocus onClick={() => setWhyId(null)} aria-label="إغلاق"
                    className="w-[52px] h-[52px] rounded-[16px] grid place-items-center bg-panel2 text-grey hover:text-ink shrink-0"><X size={26} /></button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 mt-7">
                  {whyTiles(f).map(([l, v, danger]) => (
                    <span key={l} className="block min-w-0 rounded-[18px] bg-panel2 px-5 py-5">
                      <span data-no-i18n className="block text-[16px] font-semibold text-accent">{l}</span>
                      <span className={`block text-[22px] font-bold mt-2 leading-snug ${danger ? "text-danger" : ""}`}>{v}</span>
                    </span>))}
                </div>
                <button onClick={() => setWhyId(null)}
                  className="mt-7 w-full min-h-[60px] rounded-[16px] bg-accent text-onaccent text-[19px] font-bold ds-press hover:bg-accentlight">تمام</button>
              </div>
            </div>
          );
        })()}
      </>
    );
  }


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
