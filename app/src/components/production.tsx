"use client";
/** الإنتاج والوصفات — حاسبة تشغيلة بصفوف مكونات كبيرة على المخطط،
 *  تسجيل فعلي بيستهلك خامات FEFO ويدخل منتج بصلاحية، وسبب الهالك إلزامي. */
import { useMemo, useState } from "react";
import { Minus, Plus } from "lucide-react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, ingredientQtyLabel, num, parseNum, pct, qtyLabel, unitLabel } from "@/lib/format";
import { Panel, PinGate, daysLabel, useIdempotencyKey , ShowMore } from "./shared";
import { milliOf, qtyOk } from "./money-input";
import { productionAction } from "@/app/actions";
import { useAction, type Notify } from "./use-action";
import { managerApprovalHash, marginPct, recipeBatchCost } from "@/lib/domain/core";
import { OpsPlan } from "./ops-panel";

export default function Production({ data, notify }: { data: Snapshot; notify: Notify }) {
  const factory = data.branches.find((b) => b.kind === "FACTORY")!;
  const isFactory = data.user.role === "FACTORY"; // التكلفة للمصنع، والهامش والإيراد للإدارة
  const activeRecipes = data.recipes.filter((x) => x.active);
  const [selId, setSelId] = useState(activeRecipes[0]?.id ?? "");
  const [batches, setBatches] = useState(4);
  const [actual, setActual] = useState<string | null>(null);
  const [wasteReason, setWasteReason] = useState("");
  const [pinOpen, setPinOpen] = useState(false);
  const [managerOpen, setManagerOpen] = useState(false);
  const [managerToken, setManagerToken] = useState<string | undefined>(undefined);
  const { pending, run } = useAction(notify);
  const r = activeRecipes.find((x) => x.id === selId) ?? activeRecipes[0];

  const wasteByItem = useMemo(() => {
    const map = new Map<string, { expected: number; waste: number; cost: number }>();
    for (const p of data.production) {
      const cur = map.get(p.productName) ?? { expected: 0, waste: 0, cost: 0 };
      cur.expected += p.expectedQtyMilli; cur.waste += p.wasteQtyMilli;
      cur.cost += Math.round(p.totalCostPiasters * (p.expectedQtyMilli ? p.wasteQtyMilli / p.expectedQtyMilli : 0));
      map.set(p.productName, cur);
    }
    return [...map.entries()]
      .map(([item, v]) => ({ item, pct: v.expected ? (v.waste / v.expected) * 100 : 0, cost: v.cost }))
      .sort((a, b) => b.pct - a.pct).slice(0, 4);
  }, [data.production]);

  const prodKey = useIdempotencyKey();
  if (!r) return (
    <Panel className="flex-1">
      <div className="px-5 sm:px-8 pt-7 pb-4"><h2 className="text-[26px] font-bold">الإنتاج والوصفات</h2></div>
      <p className="px-8 text-[18px] text-grey leading-relaxed">مفيش وصفات لسه.</p>
    </Panel>
  );

  const per = recipeBatchCost({
    lines: r.lines, labourPiasters: r.labourPiasters,
    packagingPiasters: r.packagingPiasters, overheadPiasters: r.overheadPiasters,
    yieldQtyMilli: r.yieldQtyMilli,
  });
  const cost = per.total * batches;
  const expectedQty = r.yieldQtyMilli * batches;
  const revenue = Math.round((expectedQty / 1000) * r.pricePiasters);
  const margin = marginPct(r.pricePiasters, per.unitCost);
  /* تكلفة الوحدة بعد الهالك المتوقع، وهامش الوحدة بالجنيه */
  const wasteFrac = Math.min(0.9, r.expectedWasteBps / 10000);
  const unitAfterWaste = Math.round(per.unitCost / (1 - wasteFrac));
  const marginPerUnit = r.pricePiasters - unitAfterWaste;
  const actualQtyMilli = actual === null ? expectedQty : milliOf(actual);
  const wasteQty = Math.max(0, expectedQty - actualQtyMilli);
  const shortage = r.lines.filter((l) => l.stockQtyMilli < l.qtyMilli * batches);
  const wasteNeedsReason = wasteQty > 0 && !wasteReason.trim();

  // هالك فوق المسموح أو ناتج فوق المتوقع بكتير: موافقة مدير الأول
  // (نفس حساب الخادم) وبعدها رقمك — من غيرها التسجيل كان بيترفض دايمًا.
  const wastePct = expectedQty > 0 ? (wasteQty / expectedQty) * 100 : 0;
  const gainPct = expectedQty > 0 ? ((actualQtyMilli - expectedQty) / expectedQty) * 100 : 0;
  const allowedWastePct = Math.max(r.expectedWasteBps, data.wasteLimitBps) / 100 + 5;
  const needsManager = data.user.role !== "OWNER"
    && (wastePct > allowedWastePct || gainPct > 10);
  const submit = (stepUpToken: string) => {
    const mt = managerToken; setManagerToken(undefined);
    return run(
    () => productionAction({
      recipeId: r.id, branchId: factory.id, batchCount: batches,
      actualQtyMilli, wasteReason: wasteReason || undefined, stepUpToken,
      managerToken: mt, idempotencyKey: prodKey.key,
    }),
    () => { setActual(null); setWasteReason(""); prodKey.rotate(); },
    );
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto scroll-thin pe-1 flex flex-col">
    {/* مسؤول المصنع بيفتح على شغلانته (تسجيل التشغيلة) مش على تقرير — الخطة بعده.
        المالك/المدير بيفتحوا على الخطة لأن قرارهم هو الإنتاج نفسه. */}
    <div className={isFactory ? "order-2 mt-5" : "order-1"}><OpsPlan data={data} /></div>
    {managerOpen && <PinGate manager title="موافقة مدير على هالك/ناتج التشغيلة" action="manager-approve"
      binding={{ entityId: r.id, payloadHash: managerApprovalHash("production.create", {
        recipeId: r.id, branchId: factory.id, batchCount: batches,
        actualQtyMilli, wasteReason: wasteReason || null }) }}
      onClose={() => setManagerOpen(false)}
      onToken={(t) => { setManagerToken(t); setManagerOpen(false); setPinOpen(true); }} />}
    {pinOpen && <PinGate title={`تسجيل ${ar(batches)} تشغيلة ${r.productName}`} action="production" binding={{ entityId: r.id }}
      onClose={() => setPinOpen(false)} onToken={(t) => { setPinOpen(false); submit(t); }} />}
    <div className={`${isFactory ? "order-1" : "order-2 mt-5"} grid grid-cols-1 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-5 `}>
      {/* ===== حاسبة التشغيلة ===== */}
      <Panel>
        <div className="flex flex-wrap items-start justify-between gap-4 px-5 sm:px-8 pt-7 pb-5 shrink-0">
          <div className="min-w-0">
            <h2 className="text-[28px] font-bold leading-snug">حاسبة التشغيلة — {r.productName}</h2>
            <div className="facts on-panel mt-4">
              <div className="fact"><span>تشغيلات</span><b>{ar(batches)}</b></div>
              <div className="fact"><span>إنتاج متوقع</span><b>{qtyLabel(expectedQty, r.sellBy)}</b></div>
              {!isFactory && <div className="fact"><span>إيراد متوقع</span><b>{egp(revenue)} ج</b></div>}
              <div className="fact"><span>صلاحية</span><b>{daysLabel(r.shelfLifeDays)}</b></div>
            </div>
          </div>
          <span className="flex flex-wrap items-center gap-3 shrink-0 pt-1 max-w-full">
            {(() => { const f = data.ops.forecast.find((x) => x.recipeId === r.id);
              return f?.suggestedBatches !== null && f?.suggestedBatches !== undefined && f.suggestedBatches !== batches ? (
              <button onClick={() => { setBatches(Math.max(1, Math.min(24, f.suggestedBatches!))); setActual(null); }}
                className="min-h-[52px] px-5 rounded-full bg-pinksoft text-accent font-bold text-[17px] hover:bg-accent hover:text-onaccent whitespace-nowrap">
                المقترح لبكرة: {ar(f.suggestedBatches)} تشغيلة</button>) : null; })()}
            <button aria-label="قلل التشغيلات" onClick={() => { setBatches((b) => Math.max(1, b - 1)); setActual(null); }}
              className="w-[52px] h-[52px] rounded-full bg-accent text-onaccent grid place-items-center ds-press"><Minus size={22} /></button>
            <b className="text-[30px] w-12 text-center leading-none">{ar(batches)}</b>
            <button aria-label="زوّد التشغيلات" onClick={() => { setBatches((b) => Math.min(24, b + 1)); setActual(null); }}
              className="w-[52px] h-[52px] rounded-full bg-accent text-onaccent grid place-items-center ds-press"><Plus size={22} /></button>
          </span>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-5 sm:px-8 space-y-3.5">
          {r.lines.map((l) => {
            const need = l.qtyMilli * batches;
            const short = l.stockQtyMilli < need;
            return (
              <div key={l.ingredientId} className="flex flex-col items-stretch gap-3 min-[560px]:flex-row min-[560px]:items-center min-[560px]:justify-between min-[560px]:gap-4 bg-panel2 rounded-[22px] px-5 sm:px-7 py-5">
                <div className="min-w-0">
                  <div className="text-[24px] font-bold leading-snug">{l.name}</div>
                  <div className="facts mt-3">
                    <div className="fact"><span>المخزون</span><b className={short ? "text-danger" : ""}>{short ? `${ingredientQtyLabel(l.stockQtyMilli, l.baseUnit)} — ناقص` : "يكفي"}</b></div>
                    <div className="fact"><span>تكلفة</span><b>{egp(Math.round((need / 1000) * l.costPiastersPerUnit))} ج</b></div>
                  </div>
                </div>
                <b className="text-[26px] sm:text-[34px] font-bold leading-none text-grey shrink-0 whitespace-nowrap">{ingredientQtyLabel(need, l.baseUnit)}</b>
              </div>
            );
          })}
          <div className="flex flex-col items-stretch gap-3 min-[560px]:flex-row min-[560px]:items-center min-[560px]:justify-between min-[560px]:gap-4 bg-panel2 rounded-[22px] px-5 sm:px-7 py-5">
            <div className="min-w-0">
              <div className="text-[24px] font-bold leading-snug">عمالة وتغليف ومصروفات</div>
              <div className="facts mt-3">
                <div className="fact"><span>عمالة</span><b>{egp(r.labourPiasters * batches)} ج</b></div>
                <div className="fact"><span>تغليف</span><b>{egp(r.packagingPiasters * batches)} ج</b></div>
                <div className="fact"><span>مصروفات</span><b>{egp(r.overheadPiasters * batches)} ج</b></div>
              </div>
            </div>
            <b className="text-[26px] sm:text-[34px] font-bold leading-none text-grey shrink-0 whitespace-nowrap">{egp((r.labourPiasters + r.packagingPiasters + r.overheadPiasters) * batches)} ج</b>
          </div>
          <p className="pt-2 pb-1 text-[18px] font-semibold leading-relaxed">
            الهالك: حواف صاج · بات · مكسور · غلطة وزن
            <span className="text-grey font-normal"> — المتوقع {pct(r.expectedWasteBps / 100, 1)}، وسببه إلزامي عند التسجيل.</span>
          </p>
        </div>

        {/* بلاطات: تكلفة التشغيلة / الوحدة بعد الهالك / الهامش */}
        <div className="shrink-0 grid grid-cols-2 min-[560px]:grid-cols-3 gap-2.5 sm:gap-4 px-5 sm:px-8 pt-5">
          <div className="bg-panel2 rounded-[22px] px-4 sm:px-7 py-4 sm:py-6 min-w-0">
            <div className="text-[17px] text-grey font-semibold">تكلفة التشغيلة</div>
            <div className="mt-2 sm:mt-3 text-[clamp(20px,5vw,40px)] font-bold leading-none">{egp(cost)} <span className="text-[19px] text-grey">ج</span></div>
          </div>
          <div className="bg-panel2 rounded-[22px] px-4 sm:px-7 py-4 sm:py-6 min-w-0">
            <div className="text-[17px] text-grey font-semibold">تكلفة {unitLabel(r.sellBy)} بعد الهالك</div>
            <div className="mt-2 sm:mt-3 text-[clamp(20px,5vw,40px)] font-bold leading-none">{egp(unitAfterWaste)} <span className="text-[19px] text-grey">ج</span></div>
          </div>
          {isFactory ? (
          <div className="bg-accent text-onaccent rounded-[22px] px-4 sm:px-7 py-4 sm:py-6 min-w-0 col-span-2 min-[560px]:col-span-1">
            <div className="text-[17px] font-semibold text-white/75">تكلفة {unitLabel(r.sellBy)} بالفعلي اللي كتبته</div>
            <div className="mt-2 sm:mt-3 text-[clamp(20px,5vw,40px)] font-bold leading-none">{egp(actualQtyMilli > 0 ? Math.round((cost * 1000) / actualQtyMilli) : 0)} <span className="text-[19px] text-white/75">ج</span></div>
          </div>
          ) : (
          <div className="bg-accent text-onaccent rounded-[22px] px-4 sm:px-7 py-4 sm:py-6 min-w-0 col-span-2 min-[560px]:col-span-1">
            <div className="text-[17px] font-semibold text-white/75">هامش {unitLabel(r.sellBy)} · {pct(margin)}</div>
            <div className="mt-2 sm:mt-3 text-[clamp(20px,5vw,40px)] font-bold leading-none">{egp(marginPerUnit)} <span className="text-[19px] text-white/75">ج</span></div>
          </div>
          )}
        </div>

        {/* تسجيل التشغيلة الفعلية */}
        <div className="shrink-0 flex flex-col sm:flex-row sm:items-end gap-4 px-5 sm:px-8 pt-5 pb-7">
          <label className="block w-full sm:w-[220px] shrink-0">
            <span className="block text-[17px] font-semibold text-grey mb-3">الفعلي بعد التشغيل ({unitLabel(r.sellBy)})</span>
            <input value={actual ?? num(expectedQty / 1000, Number.isInteger(expectedQty / 1000) ? 0 : 1)} onChange={(e) => setActual(e.target.value)} inputMode="decimal"
              placeholder={num(expectedQty / 1000, 1)}
              className="w-full h-[60px] bg-panel2 rounded-[16px] px-5 text-[20px] font-bold outline-none focus:ring-[3px] focus:ring-accentlight/50 placeholder:text-faint" />
          </label>
          <label className="block flex-1 min-w-0">
            <span className="block text-[17px] font-semibold text-grey mb-3">
              {wasteQty > 0 ? `سبب الهالك (${qtyLabel(wasteQty, r.sellBy)}) — إلزامي` : "سبب الهالك لو في فرق"}
            </span>
            <input value={wasteReason} onChange={(e) => setWasteReason(e.target.value)}
              placeholder="حواف صاج، بات، مكسور…"
              className={`w-full h-[60px] bg-panel2 rounded-[16px] px-5 text-[18px] font-medium outline-none focus:ring-[3px] focus:ring-accentlight/50 placeholder:text-faint ${wasteNeedsReason ? "ring-[3px] ring-danger/60" : ""}`} />
          </label>
          <button onClick={() => needsManager ? setManagerOpen(true) : setPinOpen(true)} disabled={pending || (actual !== null && !qtyOk(actual)) || actualQtyMilli <= 0 || shortage.length > 0 || wasteNeedsReason}
            className="h-[60px] px-9 w-full sm:w-auto shrink-0 bg-accent text-onaccent text-[19px] font-bold rounded-[16px] ds-press hover:bg-accentlight active:translate-y-px disabled:hover:bg-accent disabled:opacity-45 disabled:shadow-none whitespace-nowrap">
            {pending ? "بيسجّل…" : shortage.length ? "خامة ناقصة" : wasteNeedsReason ? "اكتب سبب الهالك" : "تسجيل التشغيلة"}
          </button>
        </div>
      </Panel>

      {/* ===== الوصفات + الهالك + التشغيلات ===== */}
      <div className="min-h-0 flex flex-col gap-5">
        <Panel className="flex-[1.15] min-h-0">
          <div className="px-5 sm:px-8 pt-7 pb-4 shrink-0">
            <h2 className="text-[26px] font-bold">الوصفات وتكلفتها</h2>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-5 sm:px-8 pb-7 space-y-3.5">
            <ShowMore initial={8}>{activeRecipes.map((x) => {
              const c = recipeBatchCost({
                lines: x.lines, labourPiasters: x.labourPiasters,
                packagingPiasters: x.packagingPiasters, overheadPiasters: x.overheadPiasters,
                yieldQtyMilli: x.yieldQtyMilli,
              });
              const m = marginPct(x.pricePiasters, c.unitCost);
              const sel = x.id === r.id;
              return (
                <button key={x.id} aria-pressed={sel} onClick={() => { setSelId(x.id); setActual(null); setWasteReason(""); }}
                  className={`w-full text-start flex items-center justify-between gap-5 rounded-[22px] px-7 py-5 ${sel ? "bg-accent text-onaccent ds-press" : "bg-panel2 hover:bg-pinksoft"}`}>
                  <span className="min-w-0">
                    <span className="block text-[22px] font-bold leading-snug">{x.productName}</span>
                    <span className={`block mt-2 text-[16px] leading-relaxed ${sel ? "text-white/75" : "text-grey"}`}>
                      تكلفة {egp(c.unitCost)} ج/{unitLabel(x.sellBy)}{isFactory ? "" : ` · سعر ${egp(x.pricePiasters)} ج`} · {x.batchLabel}
                    </span>
                  </span>
                  <b className={`text-[32px] font-bold leading-none shrink-0 ${sel ? "" : !isFactory && m < 25 ? "text-danger" : "text-grey"}`}>{isFactory ? pct(x.expectedWasteBps / 100, 1) : pct(m)}</b>
                </button>
              );
            })}</ShowMore>
          </div>
        </Panel>

        <Panel className="shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 sm:px-8 pt-6 pb-2">
            <h2 className="text-[24px] font-bold">الهالك حسب الصنف</h2>
            <span className="text-[16px] text-grey font-semibold">الحد {pct(data.wasteLimitBps / 100)}</span>
          </div>
          <div className="px-5 sm:px-8 pb-6 space-y-4">
            {wasteByItem.length === 0 && <p className="text-grey text-[17px] leading-relaxed pt-2">لسه مفيش هالك متسجل من تشغيلات.</p>}
            <ShowMore initial={8}>{wasteByItem.map((w) => (
              <div key={w.item}>
                <div className="flex items-baseline justify-between gap-4">
                  <span className="text-[19px] font-semibold">{w.item}</span>
                  <b className={`text-[19px] ${w.pct > data.wasteLimitBps / 100 ? "text-danger" : ""}`}>{pct(w.pct, 1)} <span className="text-grey font-semibold text-[16px]">· {egp(w.cost)} ج</span></b>
                </div>
                <span className="mt-2.5 block h-[14px] rounded-full bg-panel2 overflow-hidden">
                  <i className={`block h-full rounded-full ${w.pct > data.wasteLimitBps / 100 ? "bg-danger" : "bg-accent"}`}
                    style={{ width: `${Math.min(100, Math.max(4, (w.pct / 8) * 100))}%` }} />
                </span>
              </div>
            ))}</ShowMore>
          </div>
        </Panel>

        <Panel className="flex-1 min-h-0">
          <div className="flex items-center justify-between gap-4 px-5 sm:px-8 pt-6 pb-4 shrink-0">
            <h2 className="text-[24px] font-bold">تشغيلات الإنتاج</h2>
            <span className="text-[16px] text-grey font-semibold">المصنع · {ar(data.production.length)} تشغيلة</span>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-5 sm:px-8 pb-7 space-y-3.5">
            {data.production.length === 0 && (
              <p className="text-grey text-[17px] leading-relaxed">مفيش تشغيلات لسه — سجّل أول تشغيلة من الحاسبة.</p>
            )}
            <ShowMore initial={10}>{data.production.map((p) => {
              const wp = p.expectedQtyMilli ? (p.wasteQtyMilli / p.expectedQtyMilli) * 100 : 0;
              return (
                <div key={p.id} className="flex flex-col items-stretch gap-3 min-[560px]:flex-row min-[560px]:items-center min-[560px]:justify-between min-[560px]:gap-4 bg-panel2 rounded-[22px] px-5 sm:px-7 py-5">
                  <div className="min-w-0">
                    <div className="text-[20px] font-bold leading-snug">{p.productName}</div>
                    <div className="facts mt-3">
                      <div className="fact"><span>متوقع</span><b>{qtyLabel(p.expectedQtyMilli, p.sellBy)}</b></div>
                      <div className="fact"><span>فعلي</span><b>{qtyLabel(p.actualQtyMilli, p.sellBy)}</b></div>
                      <div className="fact"><span>هالك</span><b className={wp > data.wasteLimitBps / 100 ? "text-danger" : ""}>{pct(wp, 1)}</b></div>
                      {p.wasteReason ? <div className="fact"><span>السبب</span><b>{p.wasteReason}</b></div> : null}
                    </div>
                  </div>
                  <b className="text-[24px] font-bold leading-none shrink-0 whitespace-nowrap">{egp(p.totalCostPiasters)} <span className="text-[16px] text-grey">ج</span></b>
                </div>
              );
            })}</ShowMore>
          </div>
        </Panel>
      </div>
    </div>
    </div>
  );
}
