"use client";
/** الإنتاج والوصفات — خطة بكرة تعيش هنا بس (OpsPlan)، وحاسبة تشغيلة
 *  بجدول مكونات، ووصفات وهالك وتشغيلات جداول هادية. التسجيل الفعلي
 *  بيستهلك خامات FEFO ويدخل منتج بصلاحية، وسبب الهالك إلزامي. */
import { useMemo, useState } from "react";
import { Minus, Plus } from "lucide-react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, ingredientQtyLabel, num, pct, qtyLabel, unitLabel } from "@/lib/format";
import { PinGate, daysLabel, useIdempotencyKey } from "./shared";
import { milliOf, qtyOk } from "./money-input";
import { productionAction } from "@/app/actions";
import { useAction, type Notify } from "./use-action";
import { managerApprovalHash, marginPct, recipeBatchCost } from "@/lib/domain/core";
import { OpsPlan } from "./ops-panel";
import { DataTable, Empty, PageHeader, Section, StatStrip, StatusBadge } from "./ui";

export default function Production({ data, notify, go }: { data: Snapshot; notify: Notify; go?: (s: string) => void }) {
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
  const [allRecipes, setAllRecipes] = useState(false);
  const [allRuns, setAllRuns] = useState(false);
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
    <div className="flex-1 min-h-0 overflow-y-auto scroll-thin pe-1 pb-2">
      <PageHeader title="الإنتاج والوصفات" />
      <Section><Empty>مفيش وصفات لسه.</Empty></Section>
    </div>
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
  const forecast = data.ops.forecast.find((x) => x.recipeId === r.id);
  const recipesShown = allRecipes ? activeRecipes : activeRecipes.slice(0, 8);
  const runsShown = allRuns ? data.production : data.production.slice(0, 6);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto scroll-thin pe-1 flex flex-col gap-3 pb-2">
    <PageHeader title="الإنتاج والوصفات" />
    {/* مسؤول المصنع بيفتح على شغلانته (تسجيل التشغيلة) مش على تقرير — الخطة بعده.
        المالك/المدير بيفتحوا على الخطة لأن قرارهم هو الإنتاج نفسه. */}
    <div className={isFactory ? "order-2" : "order-1"}><OpsPlan data={data} go={go} notify={notify} /></div>
    {managerOpen && <PinGate manager title="موافقة مدير على هالك/ناتج التشغيلة" action="manager-approve"
      binding={{ entityId: r.id, payloadHash: managerApprovalHash("production.create", {
        recipeId: r.id, branchId: factory.id, batchCount: batches,
        actualQtyMilli, wasteReason: wasteReason || null }) }}
      onClose={() => setManagerOpen(false)}
      onToken={(t) => { setManagerToken(t); setManagerOpen(false); setPinOpen(true); }} />}
    {pinOpen && <PinGate title={`تسجيل ${ar(batches)} تشغيلة ${r.productName}`} action="production" binding={{ entityId: r.id }}
      onClose={() => setPinOpen(false)} onToken={(t) => { setPinOpen(false); submit(t); }} />}

    {/* ===== الحاسبة والوصفات جنب بعض — البطل هو التشغيلة ===== */}
    <div className={`${isFactory ? "order-1" : "order-2"} grid grid-cols-1 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)] gap-3 items-start`}>
      <Section title={`حاسبة التشغيلة — ${r.productName}`}
        actions={(
          <span className="flex flex-wrap items-center gap-2">
            {forecast?.suggestedBatches != null && forecast.suggestedBatches !== batches && (
              <button onClick={() => { setBatches(Math.max(1, Math.min(24, forecast.suggestedBatches!))); setActual(null); }}
                className="btn btn-ghost btn-sm">
                المقترح لبكرة: {ar(forecast.suggestedBatches)} تشغيلة</button>)}
            <button aria-label="قلل التشغيلات" onClick={() => { setBatches((b) => Math.max(1, b - 1)); setActual(null); }}
              className="btn btn-ghost !px-2.5"><Minus size={18} /></button>
            <b className="text-xl w-8 text-center">{ar(batches)}</b>
            <button aria-label="زوّد التشغيلات" onClick={() => { setBatches((b) => Math.min(24, b + 1)); setActual(null); }}
              className="btn btn-ghost !px-2.5"><Plus size={18} /></button>
            <span className="text-sm text-grey">تشغيلة</span>
          </span>
        )}>
        <StatStrip items={[
          { label: "إنتاج متوقع", value: qtyLabel(expectedQty, r.sellBy), sub: `${ar(batches)} تشغيلة` },
          ...(!isFactory ? [{ label: "إيراد متوقع", value: `${egp(revenue)} ج`, sub: "لو اتباع كله" }] : []),
          { label: "صلاحية", value: daysLabel(r.shelfLifeDays), sub: "من يوم الإنتاج" },
          { label: "هالك متوقع", value: pct(r.expectedWasteBps / 100, 1), sub: "من الوصفة" },
        ]} />

        <div className="mt-5">
          <DataTable head={["المكون", "محتاج", "المخزون", "التكلفة"]}>
            {r.lines.map((l) => {
              const need = l.qtyMilli * batches;
              const short = l.stockQtyMilli < need;
              return (
                <tr key={l.ingredientId}>
                  <td><b>{l.name}</b></td>
                  <td><b>{ingredientQtyLabel(need, l.baseUnit)}</b></td>
                  <td>{short
                    ? <StatusBadge tone="danger">{ingredientQtyLabel(l.stockQtyMilli, l.baseUnit)} — ناقص</StatusBadge>
                    : <StatusBadge tone="success">يكفي</StatusBadge>}</td>
                  <td>{egp(Math.round((need / 1000) * l.costPiastersPerUnit))} ج</td>
                </tr>
              );
            })}
            {([["عمالة", r.labourPiasters], ["تغليف", r.packagingPiasters],
               ["مصروفات", r.overheadPiasters]] as const).map(([label, v]) => (
              <tr key={label}>
                <td className="text-grey">{label}</td>
                <td className="text-grey">—</td>
                <td className="text-grey">—</td>
                <td>{egp(v * batches)} ج</td>
              </tr>
            ))}
          </DataTable>
        </div>

        <div className="mt-5">
          <StatStrip items={[
            { label: "تكلفة التشغيلة", value: `${egp(cost)} ج`, sub: "خامات وعمالة وتغليف" },
            { label: `تكلفة ${unitLabel(r.sellBy)} بعد الهالك`, value: `${egp(unitAfterWaste)} ج`, sub: "على اللي بيتباع فعلًا" },
            isFactory
              ? { label: `تكلفة ${unitLabel(r.sellBy)} بالفعلي اللي كتبته`,
                  value: `${egp(actualQtyMilli > 0 ? Math.round((cost * 1000) / actualQtyMilli) : 0)} ج`,
                  sub: "من الكمية الفعلية" }
              : { label: `هامش ${unitLabel(r.sellBy)} · ${pct(margin)}`,
                  value: `${egp(marginPerUnit)} ج`, sub: "قبل مصروفات المحل",
                  tone: margin < 25 ? "danger" as const : undefined },
          ]} />
        </div>

        {/* تسجيل التشغيلة الفعلية */}
        <div className="mt-5 flex flex-col sm:flex-row sm:items-end gap-3">
          <label className="block w-full sm:w-[200px] shrink-0">
            <span className="block text-sm font-semibold text-grey mb-1.5">الفعلي بعد التشغيل ({unitLabel(r.sellBy)})</span>
            <input value={actual ?? num(expectedQty / 1000, Number.isInteger(expectedQty / 1000) ? 0 : 1)} onChange={(e) => setActual(e.target.value)} inputMode="decimal"
              placeholder={num(expectedQty / 1000, 1)}
              className="w-full !min-h-[48px] text-lg font-bold" />
          </label>
          <label className="block flex-1 min-w-0">
            <span className="block text-sm font-semibold text-grey mb-1.5">
              {wasteQty > 0 ? `سبب الهالك (${qtyLabel(wasteQty, r.sellBy)}) — إلزامي` : "سبب الهالك لو في فرق"}
            </span>
            <input value={wasteReason} onChange={(e) => setWasteReason(e.target.value)}
              placeholder="حواف صاج، بات، مكسور، غلطة وزن…"
              className={`w-full !min-h-[48px] ${wasteNeedsReason ? "!border-danger" : ""}`} />
          </label>
          <button onClick={() => needsManager ? setManagerOpen(true) : setPinOpen(true)} disabled={pending || (actual !== null && !qtyOk(actual)) || actualQtyMilli <= 0 || shortage.length > 0 || wasteNeedsReason} title={(pending || (actual !== null && !qtyOk(actual)) || actualQtyMilli <= 0 || shortage.length > 0 || wasteNeedsReason) ? "كمّل البيانات المطلوبة الأول" : undefined}
            className="btn btn-primary btn-lg w-full sm:w-auto shrink-0">
            {pending ? "بيسجّل…" : shortage.length ? "خامة ناقصة" : wasteNeedsReason ? "اكتب سبب الهالك" : "تسجيل التشغيلة"}
          </button>
        </div>
      </Section>

      {/* الوصفات: جدول اختيار هادي */}
      <Section title="الوصفات وتكلفتها" className="lg:sticky lg:top-4"
        actions={<StatusBadge>{ar(activeRecipes.length)} وصفة</StatusBadge>}>
        <DataTable head={["الوصفة", "تكلفة الوحدة", ...(isFactory ? [] : ["السعر"]),
          isFactory ? "هالك متوقع" : "الهامش", ""]}>
          {recipesShown.map((x) => {
            const c = recipeBatchCost({
              lines: x.lines, labourPiasters: x.labourPiasters,
              packagingPiasters: x.packagingPiasters, overheadPiasters: x.overheadPiasters,
              yieldQtyMilli: x.yieldQtyMilli,
            });
            const m = marginPct(x.pricePiasters, c.unitCost);
            const sel = x.id === r.id;
            return (
              <tr key={x.id} onClick={() => { setSelId(x.id); setActual(null); setWasteReason(""); }}
                className={`cursor-pointer ${sel ? "bg-panel2" : ""}`} aria-selected={sel}>
                <td>
                  <b>{x.productName}</b>
                  <span className="block text-sm text-grey">{x.batchLabel}</span>
                </td>
                <td>{egp(c.unitCost)} ج/{unitLabel(x.sellBy)}</td>
                {!isFactory && <td>{egp(x.pricePiasters)} ج</td>}
                <td>{isFactory
                  ? pct(x.expectedWasteBps / 100, 1)
                  : <StatusBadge tone={m < 25 ? "danger" : "success"}>{pct(m)}</StatusBadge>}</td>
                <td className="text-end">{sel
                  ? <StatusBadge tone="accent">مختارة</StatusBadge>
                  : <span className="text-sm text-grey">اختار</span>}</td>
              </tr>
            );
          })}
        </DataTable>
        {activeRecipes.length > 8 && (
          <button onClick={() => setAllRecipes((v) => !v)} className="btn btn-quiet btn-sm mt-3">
            {allRecipes ? "اقفل الباقي" : `شوف الباقي — ${ar(activeRecipes.length - 8)} وصفة`}
          </button>
        )}
      </Section>
    </div>

    {/* ===== الهالك والتشغيلات تحت، قد بعض ===== */}
    <div className="order-3 grid grid-cols-1 lg:grid-cols-2 gap-3 items-stretch">
      <Section title="الهالك حسب الصنف"
        actions={<StatusBadge>الحد {pct(data.wasteLimitBps / 100)}</StatusBadge>}>
        {wasteByItem.length === 0 ? <Empty>لسه مفيش هالك متسجل من تشغيلات.</Empty> : (
          <DataTable head={["الصنف", "الهالك", "تكلفة الهالك", "الحالة"]}>
            {wasteByItem.map((w) => {
              const over = w.pct > data.wasteLimitBps / 100;
              return (
                <tr key={w.item}>
                  <td><b>{w.item}</b></td>
                  <td>
                    <span className="flex items-center gap-2.5">
                      <span className="status-bar !h-[14px] w-20 shrink-0" aria-hidden>
                        <i style={{ width: `${Math.min(100, w.pct * 4)}%` }} />
                      </span>
                      <b className={over ? "text-danger" : ""}>{pct(w.pct, 1)}</b>
                    </span>
                  </td>
                  <td>{egp(w.cost)} ج</td>
                  <td><StatusBadge tone={over ? "danger" : "success"}>
                    {over ? "فوق الحد" : "ضمن الحد"}</StatusBadge></td>
                </tr>
              );
            })}
          </DataTable>
        )}
      </Section>

      <Section title="تشغيلات الإنتاج"
        actions={<StatusBadge>المصنع · {ar(data.production.length)} تشغيلة</StatusBadge>}>
        {data.production.length === 0 ? (
          <Empty>مفيش تشغيلات لسه — سجّل أول تشغيلة من الحاسبة.</Empty>
        ) : (
          <>
            <DataTable head={["الصنف", "متوقع", "فعلي", "هالك", "السبب", "التكلفة"]}>
              {runsShown.map((p) => {
                const wp = p.expectedQtyMilli ? (p.wasteQtyMilli / p.expectedQtyMilli) * 100 : 0;
                const over = wp > data.wasteLimitBps / 100;
                return (
                  <tr key={p.id}>
                    <td><b>{p.productName}</b></td>
                    <td>{qtyLabel(p.expectedQtyMilli, p.sellBy)}</td>
                    <td>{qtyLabel(p.actualQtyMilli, p.sellBy)}</td>
                    <td><StatusBadge tone={over ? "danger" : "success"}>{pct(wp, 1)}</StatusBadge></td>
                    <td>{p.wasteReason ?? "—"}</td>
                    <td><b>{egp(p.totalCostPiasters)} ج</b></td>
                  </tr>
                );
              })}
            </DataTable>
            {data.production.length > 6 && (
              <button onClick={() => setAllRuns((v) => !v)} className="btn btn-quiet btn-sm mt-3">
                {allRuns ? "اقفل الباقي" : `شوف الباقي — ${ar(data.production.length - 6)} تشغيلة`}
              </button>
            )}
          </>
        )}
      </Section>
    </div>
    </div>
  );
}
