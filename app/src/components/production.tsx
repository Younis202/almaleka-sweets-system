"use client";
/** الإنتاج والوصفات — هيكلة ٨٠: حاسبة ووصفات جنب بعض ببراح، مكونات
 *  صفوف هادية في شبكة، والهالك والتشغيلات تحت قد بعض. تسجيل فعلي
 *  بيستهلك خامات FEFO ويدخل منتج بصلاحية، وسبب الهالك إلزامي. */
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
    <Panel className="px-5 sm:px-7 py-6">
      <h2 className="text-[26px] font-bold">الإنتاج والوصفات</h2>
      <p className="mt-2 text-[18px] text-grey leading-relaxed">مفيش وصفات لسه.</p>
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
    <div className="flex-1 min-h-0 overflow-y-auto scroll-thin pe-1 flex flex-col gap-5 pb-2">
    {/* مسؤول المصنع بيفتح على شغلانته (تسجيل التشغيلة) مش على تقرير — الخطة بعده.
        المالك/المدير بيفتحوا على الخطة لأن قرارهم هو الإنتاج نفسه. */}
    <div className={isFactory ? "order-2" : "order-1"}><OpsPlan data={data} /></div>
    {managerOpen && <PinGate manager title="موافقة مدير على هالك/ناتج التشغيلة" action="manager-approve"
      binding={{ entityId: r.id, payloadHash: managerApprovalHash("production.create", {
        recipeId: r.id, branchId: factory.id, batchCount: batches,
        actualQtyMilli, wasteReason: wasteReason || null }) }}
      onClose={() => setManagerOpen(false)}
      onToken={(t) => { setManagerToken(t); setManagerOpen(false); setPinOpen(true); }} />}
    {pinOpen && <PinGate title={`تسجيل ${ar(batches)} تشغيلة ${r.productName}`} action="production" binding={{ entityId: r.id }}
      onClose={() => setPinOpen(false)} onToken={(t) => { setPinOpen(false); submit(t); }} />}

    {/* ===== الحاسبة والوصفات جنب بعض — البطل هو التشغيلة ===== */}
    <div className={`${isFactory ? "order-1" : "order-2"} grid grid-cols-1 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-5 items-start`}>
      <Panel className="px-5 sm:px-7 py-6">
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-4">
          <div className="min-w-0">
            <h2 className="text-[26px] font-bold leading-snug">حاسبة التشغيلة — {r.productName}</h2>
            <p className="mt-1.5 text-[16px] font-semibold text-grey leading-relaxed">
              إنتاج متوقع <b className="text-ink">{qtyLabel(expectedQty, r.sellBy)}</b>
              {!isFactory && <> · إيراد متوقع <b className="text-ink">{egp(revenue)} ج</b></>}
              {" "}· صلاحية <b className="text-ink">{daysLabel(r.shelfLifeDays)}</b>
            </p>
          </div>
          <span className="flex flex-wrap items-center gap-2.5 shrink-0">
            {(() => { const f = data.ops.forecast.find((x) => x.recipeId === r.id);
              return f?.suggestedBatches !== null && f?.suggestedBatches !== undefined && f.suggestedBatches !== batches ? (
              <button onClick={() => { setBatches(Math.max(1, Math.min(24, f.suggestedBatches!))); setActual(null); }}
                className="min-h-[48px] px-4 rounded-full bg-pinksoft text-accent font-bold text-[16px] hover:bg-accent hover:text-onaccent whitespace-nowrap">
                المقترح لبكرة: {ar(f.suggestedBatches)} تشغيلة</button>) : null; })()}
            <button aria-label="قلل التشغيلات" onClick={() => { setBatches((b) => Math.max(1, b - 1)); setActual(null); }}
              className="w-[48px] h-[48px] rounded-full bg-accent text-onaccent grid place-items-center ds-press"><Minus size={20} /></button>
            <b className="text-[28px] w-10 text-center leading-none">{ar(batches)}</b>
            <button aria-label="زوّد التشغيلات" onClick={() => { setBatches((b) => Math.min(24, b + 1)); setActual(null); }}
              className="w-[48px] h-[48px] rounded-full bg-accent text-onaccent grid place-items-center ds-press"><Plus size={20} /></button>
            <span className="text-[16px] font-semibold text-grey">تشغيلة</span>
          </span>
        </div>

        {/* المكونات: صفوف هادية في شبكة أرفع — اسم وكمية، والمخزون والتكلفة سطر واحد */}
        <div className="mt-5 grid grid-cols-1 min-[900px]:grid-cols-2 gap-2.5">
          {r.lines.map((l) => {
            const need = l.qtyMilli * batches;
            const short = l.stockQtyMilli < need;
            return (
              <div key={l.ingredientId} className="flex items-center justify-between gap-4 bg-panel2 rounded-[16px] px-4 py-3 min-w-0">
                <div className="min-w-0">
                  <div className="text-[19px] font-bold leading-snug">{l.name}</div>
                  <div className="mt-0.5 text-[15px] font-semibold text-grey leading-relaxed">
                    المخزون <b className={short ? "text-danger" : "text-ink"}>{short ? `${ingredientQtyLabel(l.stockQtyMilli, l.baseUnit)} — ناقص` : "يكفي"}</b>
                    {" "}· تكلفة <b className="text-ink">{egp(Math.round((need / 1000) * l.costPiastersPerUnit))} ج</b>
                  </div>
                </div>
                <b className="text-[22px] font-bold leading-none shrink-0 whitespace-nowrap">{ingredientQtyLabel(need, l.baseUnit)}</b>
              </div>
            );
          })}
          <div className="flex items-center justify-between gap-4 bg-panel2 rounded-[16px] px-4 py-3 min-w-0 min-[900px]:col-span-2">
            <div className="min-w-0">
              <div className="text-[19px] font-bold leading-snug">عمالة وتغليف ومصروفات</div>
              <div className="mt-0.5 text-[15px] font-semibold text-grey leading-relaxed">
                عمالة <b className="text-ink">{egp(r.labourPiasters * batches)} ج</b>
                {" "}· تغليف <b className="text-ink">{egp(r.packagingPiasters * batches)} ج</b>
                {" "}· مصروفات <b className="text-ink">{egp(r.overheadPiasters * batches)} ج</b>
              </div>
            </div>
            <b className="text-[22px] font-bold leading-none shrink-0 whitespace-nowrap">{egp((r.labourPiasters + r.packagingPiasters + r.overheadPiasters) * batches)} ج</b>
          </div>
        </div>
        <p className="mt-3.5 text-[16px] font-semibold leading-relaxed">
          الهالك: حواف صاج · بات · مكسور · غلطة وزن
          <span className="text-grey font-normal"> — المتوقع {pct(r.expectedWasteBps / 100, 1)}، وسببه إلزامي عند التسجيل.</span>
        </p>

        {/* التكلفة والهامش: ٣ كروت قد بعض، على قد رقمها */}
        <div className="mt-4 grid grid-cols-3 gap-2.5">
          <div className="bg-panel2 rounded-[18px] px-4 sm:px-5 py-4 min-w-0">
            <div className="text-[15px] text-grey font-semibold leading-snug">تكلفة التشغيلة</div>
            <div className="mt-1.5 text-[clamp(19px,2.4vw,28px)] font-bold leading-none">{egp(cost)} <span className="text-[16px] text-grey">ج</span></div>
          </div>
          <div className="bg-panel2 rounded-[18px] px-4 sm:px-5 py-4 min-w-0">
            <div className="text-[15px] text-grey font-semibold leading-snug">تكلفة {unitLabel(r.sellBy)} بعد الهالك</div>
            <div className="mt-1.5 text-[clamp(19px,2.4vw,28px)] font-bold leading-none">{egp(unitAfterWaste)} <span className="text-[16px] text-grey">ج</span></div>
          </div>
          {isFactory ? (
          <div className="bg-accent text-onaccent rounded-[18px] px-4 sm:px-5 py-4 min-w-0">
            <div className="text-[15px] font-semibold text-white/75 leading-snug">تكلفة {unitLabel(r.sellBy)} بالفعلي اللي كتبته</div>
            <div className="mt-1.5 text-[clamp(19px,2.4vw,28px)] font-bold leading-none">{egp(actualQtyMilli > 0 ? Math.round((cost * 1000) / actualQtyMilli) : 0)} <span className="text-[16px] text-white/75">ج</span></div>
          </div>
          ) : (
          <div className="bg-accent text-onaccent rounded-[18px] px-4 sm:px-5 py-4 min-w-0">
            <div className="text-[15px] font-semibold text-white/75 leading-snug">هامش {unitLabel(r.sellBy)} · {pct(margin)}</div>
            <div className="mt-1.5 text-[clamp(19px,2.4vw,28px)] font-bold leading-none">{egp(marginPerUnit)} <span className="text-[16px] text-white/75">ج</span></div>
          </div>
          )}
        </div>

        {/* تسجيل التشغيلة الفعلية */}
        <div className="mt-4 flex flex-col sm:flex-row sm:items-end gap-3.5">
          <label className="block w-full sm:w-[200px] shrink-0">
            <span className="block text-[16px] font-semibold text-grey mb-2">الفعلي بعد التشغيل ({unitLabel(r.sellBy)})</span>
            <input value={actual ?? num(expectedQty / 1000, Number.isInteger(expectedQty / 1000) ? 0 : 1)} onChange={(e) => setActual(e.target.value)} inputMode="decimal"
              placeholder={num(expectedQty / 1000, 1)}
              className="w-full h-[56px] bg-panel2 rounded-[16px] px-4 text-[20px] font-bold outline-none focus:ring-[3px] focus:ring-accentlight/50 placeholder:text-faint" />
          </label>
          <label className="block flex-1 min-w-0">
            <span className="block text-[16px] font-semibold text-grey mb-2">
              {wasteQty > 0 ? `سبب الهالك (${qtyLabel(wasteQty, r.sellBy)}) — إلزامي` : "سبب الهالك لو في فرق"}
            </span>
            <input value={wasteReason} onChange={(e) => setWasteReason(e.target.value)}
              placeholder="حواف صاج، بات، مكسور…"
              className={`w-full h-[56px] bg-panel2 rounded-[16px] px-4 text-[18px] font-medium outline-none focus:ring-[3px] focus:ring-accentlight/50 placeholder:text-faint ${wasteNeedsReason ? "ring-[3px] ring-danger/60" : ""}`} />
          </label>
          <button onClick={() => needsManager ? setManagerOpen(true) : setPinOpen(true)} disabled={pending || (actual !== null && !qtyOk(actual)) || actualQtyMilli <= 0 || shortage.length > 0 || wasteNeedsReason}
            className="h-[56px] px-8 w-full sm:w-auto shrink-0 bg-accent text-onaccent text-[18px] font-bold rounded-[16px] ds-press hover:bg-accentlight active:translate-y-px disabled:hover:bg-accent disabled:opacity-45 disabled:shadow-none whitespace-nowrap">
            {pending ? "بيسجّل…" : shortage.length ? "خامة ناقصة" : wasteNeedsReason ? "اكتب سبب الهالك" : "تسجيل التشغيلة"}
          </button>
        </div>
      </Panel>

      {/* الوصفات: صفوف اختيار هادية، الرقم على الطرف */}
      <Panel className="px-5 sm:px-7 py-6">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-[24px] font-bold">الوصفات وتكلفتها</h2>
          <span className="text-[15px] text-grey font-semibold">{ar(activeRecipes.length)} وصفة</span>
        </div>
        <div className="mt-4 flex flex-col gap-2.5">
          <ShowMore initial={7}>{activeRecipes.map((x) => {
            const c = recipeBatchCost({
              lines: x.lines, labourPiasters: x.labourPiasters,
              packagingPiasters: x.packagingPiasters, overheadPiasters: x.overheadPiasters,
              yieldQtyMilli: x.yieldQtyMilli,
            });
            const m = marginPct(x.pricePiasters, c.unitCost);
            const sel = x.id === r.id;
            return (
              <button key={x.id} aria-pressed={sel} onClick={() => { setSelId(x.id); setActual(null); setWasteReason(""); }}
                className={`w-full text-start flex items-center justify-between gap-4 rounded-[16px] px-4 py-3 ${sel ? "bg-accent text-onaccent ds-press" : "bg-panel2 hover:bg-pinksoft"}`}>
                <span className="min-w-0">
                  <span className="block text-[19px] font-bold leading-snug">{x.productName}</span>
                  <span className={`block mt-0.5 text-[15px] font-semibold leading-relaxed ${sel ? "text-white/75" : "text-grey"}`}>
                    تكلفة {egp(c.unitCost)} ج/{unitLabel(x.sellBy)}{isFactory ? "" : ` · سعر ${egp(x.pricePiasters)} ج`} · {x.batchLabel}
                  </span>
                </span>
                <b className={`text-[24px] font-bold leading-none shrink-0 ${sel ? "" : !isFactory && m < 25 ? "text-danger" : "text-grey"}`}>{isFactory ? pct(x.expectedWasteBps / 100, 1) : pct(m)}</b>
              </button>
            );
          })}</ShowMore>
        </div>
      </Panel>
    </div>

    {/* ===== الهالك والتشغيلات تحت، قد بعض ===== */}
    <div className={`${isFactory ? "order-3" : "order-3"} grid grid-cols-1 lg:grid-cols-2 gap-5 items-start`}>
      <Panel className="px-5 sm:px-7 py-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[24px] font-bold">الهالك حسب الصنف</h2>
          <span className="text-[15px] text-grey font-semibold">الحد {pct(data.wasteLimitBps / 100)}</span>
        </div>
        <div className="mt-4 flex flex-col gap-4">
          {wasteByItem.length === 0 && <p className="text-grey text-[17px] leading-relaxed">لسه مفيش هالك متسجل من تشغيلات.</p>}
          {wasteByItem.map((w) => (
            <div key={w.item}>
              <div className="flex items-baseline justify-between gap-4">
                <span className="text-[18px] font-semibold">{w.item}</span>
                <b className={`text-[18px] ${w.pct > data.wasteLimitBps / 100 ? "text-danger" : ""}`}>{pct(w.pct, 1)} <span className="text-grey font-semibold text-[15px]">· {egp(w.cost)} ج</span></b>
              </div>
              <span className="mt-2 block h-[10px] rounded-full bg-panel2 overflow-hidden">
                <i className={`block h-full rounded-full ${w.pct > data.wasteLimitBps / 100 ? "bg-danger" : "bg-accent"}`}
                  style={{ width: `${Math.min(100, Math.max(4, (w.pct / 8) * 100))}%` }} />
              </span>
            </div>
          ))}
        </div>
      </Panel>

      <Panel className="px-5 sm:px-7 py-6">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-[24px] font-bold">تشغيلات الإنتاج</h2>
          <span className="text-[15px] text-grey font-semibold">المصنع · {ar(data.production.length)} تشغيلة</span>
        </div>
        <div className="mt-4 flex flex-col gap-2.5">
          {data.production.length === 0 && (
            <p className="text-grey text-[17px] leading-relaxed">مفيش تشغيلات لسه — سجّل أول تشغيلة من الحاسبة.</p>
          )}
          <ShowMore initial={6}>{data.production.map((p) => {
            const wp = p.expectedQtyMilli ? (p.wasteQtyMilli / p.expectedQtyMilli) * 100 : 0;
            return (
              <div key={p.id} className="flex items-center justify-between gap-4 bg-panel2 rounded-[16px] px-4 py-3 min-w-0">
                <div className="min-w-0">
                  <div className="text-[19px] font-bold leading-snug">{p.productName}</div>
                  <div className="mt-0.5 text-[15px] font-semibold text-grey leading-relaxed">
                    متوقع <b className="text-ink">{qtyLabel(p.expectedQtyMilli, p.sellBy)}</b>
                    {" "}· فعلي <b className="text-ink">{qtyLabel(p.actualQtyMilli, p.sellBy)}</b>
                    {" "}· هالك <b className={wp > data.wasteLimitBps / 100 ? "text-danger" : "text-ink"}>{pct(wp, 1)}</b>
                    {p.wasteReason ? <> · السبب <b className="text-ink">{p.wasteReason}</b></> : null}
                  </div>
                </div>
                <b className="text-[20px] font-bold leading-none shrink-0 whitespace-nowrap">{egp(p.totalCostPiasters)} <span className="text-[15px] text-grey">ج</span></b>
              </div>
            );
          })}</ShowMore>
        </div>
      </Panel>
    </div>
    </div>
  );
}
