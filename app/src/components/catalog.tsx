"use client";
/** الكتالوج والموردون — جدول أصناف وأسعار (سعر/تكلفة وصفة/هامش/حالة)
 *  ببحث وفلتر قسم، والتعديل والإيقاف ورا ⋯. وإنشاء صنف/وصفة/خامة/
 *  فرع/مورد ودفع مستحقات بتابات، كلها بأفعال سيرفر متدققة. */
import { useEffect, useState, type ReactNode } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, parseNum } from "@/lib/format";
import { PinGate, useIdempotencyKey } from "./shared";
import { PageHeader, Section, StatStrip, StatusBadge, DataTable, RowMenu, MenuItem, Tabs } from "./ui";
import { bpsOf, intOkOrEmpty, milliOf, moneyOk, moneyOkOrEmpty, pctOkOrEmpty, piastersOf, qtyOk, qtyOkOrEmpty } from "./money-input";
import { managerApprovalHash, marginPct, recipeBatchCost, roleCap } from "@/lib/domain/core";
import {
  branchCreateAction, productCreateAction, recipeCreateAction,
  supplierCreateAction, supplierPayAction, supplierRefundAction, ingredientCreateAction,
  productUpdateAction, ingredientUpdateAction, supplierUpdateAction, recipeUpdateAction,
} from "@/app/actions";
import { useAction, type Notify } from "./use-action";

function F({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="block text-sm font-semibold text-grey mb-1.5">{label}</span>
      {children}
    </label>
  );
}
const inp = "w-full";
const moneyInp = "w-full text-xl font-bold";
const primary = "btn btn-primary btn-lg";
const SELL_BY: Record<string, string> = { WEIGHT: "بالكيلو", PIECE: "بالقطعة", BOX: "بالعلبة" };

type Tab = "product" | "recipe" | "ingredient" | "branch" | "supplier" | "pay" | "edit";

export default function Catalog({ data, notify }: { data: Snapshot; notify: Notify }) {
  const { pending, run } = useAction(notify);
  const payKey = useIdempotencyKey();
  const createKey = useIdempotencyKey();
  const [gate, setGate] = useState<null | { title: string; action: string; manager?: boolean;
    binding?: { entityId?: string; amountPiasters?: number; payloadHash?: string };
    exec: (token: string) => void }>(null);
  const [tab, setTab] = useState<Tab>("product");
  const [query, setQuery] = useState("");
  const [catFilter, setCatFilter] = useState("الكل");
  const [visible, setVisible] = useState(10);
  const [payVisible, setPayVisible] = useState(6);
  const [editTarget, setEditTarget] = useState<{ kind: "product" | "ingredient" | "supplier" | "recipe"; id: string; nonce: number } | null>(null);
  const [p, setP] = useState({ name: "", category: data.categories[0] ?? "شرقي", sellBy: "WEIGHT", price: "", shelf: "3", min: "" });
  const noRecipe = data.products.filter((x) => x.active && !data.recipes.some((r) => r.productId === x.id && r.active));
  const [r, setR] = useState({ productId: "", label: "صاج ٤٠×٦٠", yieldQty: "", labour: "", packaging: "", overhead: "", waste: "3" });
  const activeIngredients = data.ingredients.filter((x) => x.active);
  const [lines, setLines] = useState<{ ingredientId: string; qty: string }[]>([{ ingredientId: activeIngredients[0]?.id ?? "", qty: "" }]);
  const [b, setB] = useState({ name: "", target: "" });
  const [s, setS] = useState({ name: "", phone: "" });
  const [pay, setPay] = useState({ supplierId: data.suppliers.find((x) => x.active)?.id ?? "", amount: "", method: "CASH", note: "",
    branchId: data.user.branchId ?? data.branches.find((b) => b.kind === "SHOP")?.id ?? data.branches[0]?.id ?? "" });
  const [ing, setIng] = useState({ name: "", baseUnit: "KG", cost: "", min: "" });
  const due = data.ops.supplierBalances.find((x) => x.supplierId === pay.supplierId);

  const catalogGate = (title: string, exec: (token: string) => void,
    binding?: { entityId?: string; amountPiasters?: number; payloadHash?: string }) =>
    setGate({ title, action: "catalog", binding, exec });

  const unitCostOf = (productId: string) => {
    const recipe = data.recipes.find((x) => x.productId === productId && x.active);
    return recipe ? recipeBatchCost(recipe).unitCost : null;
  };
  const items = data.products
    .filter((x) => (catFilter === "الكل" || x.category === catFilter)
      && x.name.includes(query.trim()))
    .sort((a, b2) => Number(b2.active) - Number(a.active) || a.name.localeCompare(b2.name, "ar"));
  const totalDue = data.ops.supplierBalances.reduce((a, x) => a + Math.max(0, x.duePiasters), 0);

  const goEdit = (kind: "product" | "ingredient" | "supplier" | "recipe", id: string) => {
    setEditTarget({ kind, id, nonce: Date.now() });
    setTab("edit");
  };

  return (
    <div className="flex flex-col gap-3 pb-2">
      <PageHeader title="الكتالوج والموردون" />
      <StatStrip items={[
        { label: "أصناف نشطة", value: ar(data.products.filter((x) => x.active).length),
          sub: `${ar(new Set(data.products.filter((x) => x.active).map((x) => x.category)).size)} قسم` },
        { label: "أصناف من غير وصفة", value: ar(noRecipe.length),
          sub: noRecipe.length ? "تكلفتها مش محسوبة" : "كله ليه وصفة", tone: noRecipe.length ? "warn" : undefined },
        { label: "موردين", value: ar(data.suppliers.filter((x) => x.active).length),
          sub: `${ar(data.ops.supplierBalances.filter((x) => x.duePiasters > 0).length)} ليهم مستحق` },
        { label: "مستحق للموردين", value: `${egp(totalDue)} ج`, sub: totalDue ? "لسه ما اتدفعش" : "مفيش مستحق" },
      ]} />

      <Section title="الأصناف والأسعار"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <input value={query} onChange={(e) => { setQuery(e.target.value); setVisible(10); }}
              placeholder="دوّر على صنف…" aria-label="دوّر على صنف" className="w-44" />
            <select value={catFilter} aria-label="القسم"
              onChange={(e) => { setCatFilter(e.target.value); setVisible(10); }}>
              <option value="الكل">كل الأقسام</option>
              {data.categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        }>
        <DataTable head={["الصنف", "القسم", "السعر", "التكلفة", "الهامش", "الحالة", ""]}
          empty={items.length === 0 ? "مفيش أصناف مطابقة للبحث أو القسم ده." : undefined}>
          {items.slice(0, visible).map((x) => {
            const cost = unitCostOf(x.id);
            const margin = cost != null ? marginPct(x.pricePiasters, cost) : null;
            return (
              <tr key={x.id}>
                <td className="font-bold">{x.name}</td>
                <td className="whitespace-nowrap">{x.category}</td>
                <td className="whitespace-nowrap font-bold">
                  {egp(x.pricePiasters)} ج
                  <div className="text-sm text-grey font-semibold">{SELL_BY[x.sellBy] ?? x.sellBy}</div>
                </td>
                <td className="whitespace-nowrap">
                  {cost != null ? `${egp(cost)} ج` : <span className="text-warn font-semibold">من غير وصفة</span>}
                </td>
                <td className={`whitespace-nowrap font-bold ${margin != null && margin < 0 ? "text-danger" : ""}`}>
                  {margin != null ? `${ar(Math.round(margin))}٪` : "—"}
                </td>
                <td><StatusBadge tone={x.active ? "success" : "muted"}>{x.active ? "نشط" : "موقوف"}</StatusBadge></td>
                <td>
                  <div className="flex justify-end">
                    <RowMenu>
                      <MenuItem onClick={() => goEdit("product", x.id)}>تعديل</MenuItem>
                      <MenuItem danger={x.active} onClick={() =>
                        catalogGate(x.active ? "إيقاف من الكتالوج" : "تفعيل في الكتالوج",
                          (token) => run(() => productUpdateAction(x.id, { active: !x.active, stepUpToken: token })),
                          { entityId: x.id })}>
                        {x.active ? "إيقاف" : "تفعيل"}
                      </MenuItem>
                    </RowMenu>
                  </div>
                </td>
              </tr>
            );
          })}
        </DataTable>
        {items.length > visible && (
          <button className="btn btn-ghost w-full mt-3" onClick={() => setVisible((v) => v + 20)}>
            شوف الباقي — لسه {ar(items.length - visible)}
          </button>
        )}
      </Section>

      <Section title="إضافة ودفع وتعديل">
        <Tabs<Tab> value={tab} onChange={setTab} options={[
          { value: "product", label: "صنف جديد" },
          { value: "recipe", label: "وصفة جديدة" },
          { value: "ingredient", label: "خامة جديدة" },
          { value: "branch", label: "فرع جديد" },
          { value: "supplier", label: "مورد جديد" },
          { value: "pay", label: "دفع مورد" },
          { value: "edit", label: "تعديل وإيقاف" },
        ]} />
        <div className="mt-4">
          {tab === "product" && (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-end">
              <F label="اسم الصنف"><input aria-label="اسم الصنف" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} className={inp} placeholder="مثال: أم علي" /></F>
              <F label="القسم">
                <input aria-label="القسم" value={p.category} onChange={(e) => setP({ ...p, category: e.target.value })} className={inp} list="almaleka-cats" />
                <datalist id="almaleka-cats">{data.categories.map((c) => <option key={c} value={c} />)}</datalist>
              </F>
              <F label="بيتباع إزاي">
                <select aria-label="بيتباع إزاي" value={p.sellBy} onChange={(e) => setP({ ...p, sellBy: e.target.value })} className={inp}>
                  <option value="WEIGHT">بالكيلو</option><option value="PIECE">بالقطعة</option><option value="BOX">بالعلبة</option>
                </select>
              </F>
              <F label="السعر (ج)"><input aria-label="السعر (ج)" value={p.price} onChange={(e) => setP({ ...p, price: e.target.value })} inputMode="decimal" className={moneyInp} placeholder="٠" /></F>
              <F label="صلاحية (أيام)"><input aria-label="صلاحية (أيام)" value={p.shelf} onChange={(e) => setP({ ...p, shelf: e.target.value })} inputMode="numeric" className={inp} placeholder="٠" /></F>
              <F label="حد أدنى للمخزون"><input aria-label="حد أدنى للمخزون" value={p.min} onChange={(e) => setP({ ...p, min: e.target.value })} inputMode="decimal" className={inp} placeholder="٠" /></F>
              <button disabled={pending || !p.name.trim() || !moneyOk(p.price) || piastersOf(p.price) <= 0 || !intOkOrEmpty(p.shelf) || !qtyOkOrEmpty(p.min)} title={(pending || !p.name.trim() || !moneyOk(p.price) || piastersOf(p.price) <= 0 || !intOkOrEmpty(p.shelf) || !qtyOkOrEmpty(p.min)) ? "كمّل البيانات المطلوبة الأول" : undefined} className={primary}
                onClick={() => catalogGate("إنشاء صنف جديد", (token) =>
                  run(() => productCreateAction({ name: p.name, category: p.category, sellBy: p.sellBy,
                    pricePiasters: piastersOf(p.price), shelfLifeDays: parseNum(p.shelf),
                    minStockQtyMilli: milliOf(p.min),
                    idempotencyKey: createKey.key, stepUpToken: token }),
                    () => { createKey.rotate(); setP({ ...p, name: "", price: "", min: "" }); }))}>
                {pending ? "بيعمل…" : "اعمل الصنف"}</button>
            </div>
          )}

          {tab === "recipe" && (
            <div className="flex flex-col gap-3">
              {noRecipe.length === 0 ? (
                <p className="text-grey py-4 text-center">كل الأصناف عندها وصفات — اعمل صنف جديد الأول وبعدين وصفته.</p>
              ) : (<>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  <F label="الصنف">
                    <select aria-label="الصنف" value={r.productId || noRecipe[0].id} onChange={(e) => setR({ ...r, productId: e.target.value })} className={inp}>
                      {noRecipe.map((x) => <option key={x.id} value={x.id}>{x.name}{data.recipes.some((r2) => r2.productId === x.id && !r2.active) ? " — وصفة متوقفة هتتفعّل" : ""}</option>)}
                    </select>
                  </F>
                  <F label="التشغيلة"><input aria-label="التشغيلة" value={r.label} onChange={(e) => setR({ ...r, label: e.target.value })} className={inp} /></F>
                  <F label="ناتج التشغيلة"><input aria-label="ناتج التشغيلة" value={r.yieldQty} onChange={(e) => setR({ ...r, yieldQty: e.target.value })} inputMode="decimal" className={moneyInp} placeholder="٠" /></F>
                </div>
                <details>
                  <summary className="btn btn-ghost btn-sm">تكاليف التشغيلة والهالك</summary>
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 pt-4">
                    <F label="عمالة (ج)"><input aria-label="عمالة (ج)" value={r.labour} onChange={(e) => setR({ ...r, labour: e.target.value })} inputMode="decimal" className={inp} placeholder="٠" /></F>
                    <F label="تغليف (ج)"><input aria-label="تغليف (ج)" value={r.packaging} onChange={(e) => setR({ ...r, packaging: e.target.value })} inputMode="decimal" className={inp} placeholder="٠" /></F>
                    <F label="مصروفات (ج)"><input aria-label="مصروفات (ج)" value={r.overhead} onChange={(e) => setR({ ...r, overhead: e.target.value })} inputMode="decimal" className={inp} placeholder="٠" /></F>
                    <F label="هالك متوقع (٪)"><input aria-label="هالك متوقع (٪)" value={r.waste} onChange={(e) => setR({ ...r, waste: e.target.value })} inputMode="decimal" className={inp} placeholder="٠" /></F>
                  </div>
                </details>
                <div>
                  <h3>المكونات لكل تشغيلة <span className="text-sm font-semibold text-grey">· الكمية بوحدة الخامة (كجم/لتر/عدد)</span></h3>
                  <div className="flex flex-col gap-3 mt-3">
                    {lines.map((l, i) => (
                      <div key={i} className="grid grid-cols-1 min-[520px]:grid-cols-[minmax(0,1fr)_160px_auto] gap-3 items-center">
                        <select aria-label={`مكون ${ar(i + 1)}`} value={l.ingredientId}
                          onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, ingredientId: e.target.value } : x))}
                          className={inp}>
                          {activeIngredients.map((ing2) => <option key={ing2.id} value={ing2.id}>{ing2.name}</option>)}
                          {data.products.filter((x) => x.active).map((x) => (
                            <option key={`comp:${x.id}`} value={`comp:${x.id}`}>مكوّن: {x.name}</option>))}
                        </select>
                        <input aria-label={`كمية مكون ${ar(i + 1)}`} value={l.qty} inputMode="decimal" placeholder="٠"
                          onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))}
                          className={moneyInp} />
                        <button disabled={lines.length === 1} title={(lines.length === 1) ? "كمّل البيانات المطلوبة الأول" : undefined} onClick={() => setLines(lines.filter((_, j) => j !== i))}
                          className="btn btn-danger">شيل</button>
                      </div>
                    ))}
                  </div>
                  <button onClick={() => setLines([...lines, { ingredientId: activeIngredients[0]?.id ?? "", qty: "" }])}
                    className="btn btn-ghost mt-3">+ مكون</button>
                </div>
                <button disabled={pending || !qtyOk(r.yieldQty) || milliOf(r.yieldQty) <= 0 || !moneyOkOrEmpty(r.labour) || !moneyOkOrEmpty(r.packaging) || !moneyOkOrEmpty(r.overhead) || !pctOkOrEmpty(r.waste) || bpsOf(r.waste) > 10000 || lines.some((l) => !qtyOk(l.qty) || milliOf(l.qty) <= 0)} title={(pending || !qtyOk(r.yieldQty) || milliOf(r.yieldQty) <= 0 || !moneyOkOrEmpty(r.labour) || !moneyOkOrEmpty(r.packaging) || !moneyOkOrEmpty(r.overhead) || !pctOkOrEmpty(r.waste) || bpsOf(r.waste) > 10000 || lines.some((l) => !qtyOk(l.qty) || milliOf(l.qty) <= 0)) ? "كمّل البيانات المطلوبة الأول" : undefined} className={`${primary} self-start`}
                  onClick={() => catalogGate("إنشاء وصفة جديدة", (token) =>
                    run(() => recipeCreateAction({
                      productId: r.productId || noRecipe[0].id, batchLabel: r.label,
                      yieldQtyMilli: milliOf(r.yieldQty),
                      labourPiasters: piastersOf(r.labour),
                      packagingPiasters: piastersOf(r.packaging),
                      overheadPiasters: piastersOf(r.overhead),
                      expectedWasteBps: bpsOf(r.waste),
                      lines: lines.map((l) => l.ingredientId.startsWith("comp:")
                        ? { componentProductId: l.ingredientId.slice(5), qtyMilli: milliOf(l.qty) }
                        : { ingredientId: l.ingredientId, qtyMilli: milliOf(l.qty) }),
                      idempotencyKey: createKey.key, stepUpToken: token,
                    }), () => { createKey.rotate(); setR({ ...r, productId: "", yieldQty: "" }); setLines([{ ingredientId: activeIngredients[0]?.id ?? "", qty: "" }]); }),
                    { entityId: r.productId || noRecipe[0].id })}>
                  {pending ? "بيعمل…" : "اعمل الوصفة"}</button>
              </>)}
            </div>
          )}

          {tab === "ingredient" && (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-end">
              <F label="اسم الخامة"><input aria-label="اسم الخامة" value={ing.name} onChange={(e) => setIng({ ...ing, name: e.target.value })} className={inp} placeholder="مثال: سمن بلدي" /></F>
              <F label="وحدة الخامة">
                <select aria-label="وحدة الخامة" value={ing.baseUnit} onChange={(e) => setIng({ ...ing, baseUnit: e.target.value })} className={inp}>
                  <option value="KG">بالكيلو</option><option value="LITER">باللتر</option><option value="PIECE">بالقطعة</option>
                </select>
              </F>
              <F label="تكلفة الوحدة (ج)"><input aria-label="تكلفة الوحدة (ج)" value={ing.cost} onChange={(e) => setIng({ ...ing, cost: e.target.value })} inputMode="decimal" className={moneyInp} placeholder="٠" /></F>
              <F label="حد أدنى للمخزون"><input aria-label="حد أدنى لمخزون الخامة" value={ing.min} onChange={(e) => setIng({ ...ing, min: e.target.value })} inputMode="decimal" className={inp} placeholder="٠" /></F>
              <button disabled={pending || !ing.name.trim() || !moneyOk(ing.cost) || piastersOf(ing.cost) <= 0 || !qtyOkOrEmpty(ing.min)} title={(pending || !ing.name.trim() || !moneyOk(ing.cost) || piastersOf(ing.cost) <= 0 || !qtyOkOrEmpty(ing.min)) ? "كمّل البيانات المطلوبة الأول" : undefined} className={primary}
                onClick={() => catalogGate("إنشاء خامة جديدة", (token) =>
                  run(() => ingredientCreateAction({ name: ing.name.trim(), baseUnit: ing.baseUnit,
                    costPiastersPerUnit: piastersOf(ing.cost),
                    minStockQtyMilli: milliOf(ing.min),
                    idempotencyKey: createKey.key, stepUpToken: token }),
                    () => { createKey.rotate(); setIng({ name: "", baseUnit: "KG", cost: "", min: "" }); }))}>
                {pending ? "بيعمل…" : "اعمل الخامة"}</button>
            </div>
          )}

          {tab === "branch" && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
              <F label="اسم الفرع"><input aria-label="اسم الفرع" value={b.name} onChange={(e) => setB({ ...b, name: e.target.value })} className={inp} placeholder="مثال: شارع…" /></F>
              <F label="هدف اليوم (ج)"><input aria-label="هدف اليوم (ج)" value={b.target} onChange={(e) => setB({ ...b, target: e.target.value })} inputMode="decimal" className={moneyInp} placeholder="٠" /></F>
              <button disabled={pending || !b.name.trim() || !moneyOkOrEmpty(b.target)} title={(pending || !b.name.trim() || !moneyOkOrEmpty(b.target)) ? "كمّل البيانات المطلوبة الأول" : undefined} className={primary}
                onClick={() => catalogGate("إنشاء فرع جديد", (token) =>
                  run(() => branchCreateAction({ name: b.name, dailyTargetPiasters: piastersOf(b.target),
                    idempotencyKey: createKey.key, stepUpToken: token }),
                    () => { createKey.rotate(); setB({ name: "", target: "" }); }))}>
                {pending ? "بيعمل…" : "اعمل الفرع"}</button>
            </div>
          )}

          {tab === "supplier" && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
              <F label="اسم المورد"><input aria-label="اسم المورد" value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} className={inp} /></F>
              <F label="الموبايل"><input aria-label="الموبايل" value={s.phone} onChange={(e) => setS({ ...s, phone: e.target.value })} className={inp} placeholder="٠١٠٠…" inputMode="tel" /></F>
              <button disabled={pending || !s.name.trim()} title={(pending || !s.name.trim()) ? "كمّل البيانات المطلوبة الأول" : undefined} className={primary}
                onClick={() => catalogGate("إنشاء مورد جديد", (token) =>
                  run(() => supplierCreateAction({ name: s.name, phone: s.phone || undefined,
                    idempotencyKey: createKey.key, stepUpToken: token }),
                    () => { createKey.rotate(); setS({ name: "", phone: "" }); }))}>
                {pending ? "بيعمل…" : "اعمل المورد"}</button>
            </div>
          )}

          {tab === "pay" && (
            <div className="flex flex-col gap-3">
              <div>
                <DataTable head={["المورد", "مشتريات", "اتدفع", "المستحق", ""]}
                  empty={data.ops.supplierBalances.length === 0 ? "مفيش موردين لسه — اعمل مورد من تبويب «مورد جديد»." : undefined}>
                  {data.ops.supplierBalances.slice(0, payVisible).map((x) => (
                    <tr key={x.supplierId}>
                      <td className="font-bold" data-no-i18n>{x.name}</td>
                      <td className="whitespace-nowrap">{egp(x.purchasedPiasters)} ج</td>
                      <td className="whitespace-nowrap">{egp(x.paidPiasters)} ج</td>
                      <td className="whitespace-nowrap font-bold">
                        {x.duePiasters < 0 ? `لينا عنده ${egp(-x.duePiasters)} ج للاسترداد`
                          : (x.advancePiasters ?? 0) > 0 ? `مقدمة ${egp(x.advancePiasters ?? 0)} ج على طلب`
                          : `${egp(x.duePiasters)} ج`}
                      </td>
                      <td>
                        <div className="flex justify-end">
                          <button onClick={() => setPay({ ...pay, supplierId: x.supplierId })}
                            aria-pressed={pay.supplierId === x.supplierId}
                            className={`btn btn-sm ${pay.supplierId === x.supplierId ? "btn-primary" : "btn-ghost"}`}>
                            {pay.supplierId === x.supplierId ? "مختار" : "اختار"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </DataTable>
                {data.ops.supplierBalances.length > payVisible && (
                  <button className="btn btn-ghost w-full mt-3" onClick={() => setPayVisible((v) => v + 20)}>
                    شوف الباقي — لسه {ar(data.ops.supplierBalances.length - payVisible)}
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4 items-end">
                <F label="المبلغ (ج)"><input aria-label="المبلغ (ج)" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} inputMode="decimal" className={moneyInp} placeholder="٠" /></F>
                <F label="طريقة الدفع">
                  <select aria-label="طريقة الدفع" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })} className={inp}>
                    <option value="CASH">نقدي</option><option value="BANK">بنك / محفظة</option>
                  </select>
                </F>
                <F label="فرع الدرج — للكاش">
                  <select aria-label="فرع الدرج" value={pay.branchId} disabled={pay.method !== "CASH" || (!!data.user.branchId && data.user.role !== "OWNER")} title={(pay.method !== "CASH" || (!!data.user.branchId && data.user.role !== "OWNER")) ? "كمّل البيانات المطلوبة الأول" : undefined}
                    onChange={(e) => setPay({ ...pay, branchId: e.target.value })} className={inp}>
                    {(data.user.branchId && data.user.role !== "OWNER"
                      ? data.branches.filter((b2) => b2.id === data.user.branchId)
                      : data.branches).map((b2) => <option key={b2.id} value={b2.id}>{b2.name}</option>)}
                  </select>
                </F>
                <F label="ملحوظة"><input aria-label="ملحوظة" value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} className={inp} placeholder="دفعة من حساب…" /></F>
                <button disabled={pending || !moneyOk(pay.amount) || piastersOf(pay.amount) <= 0 || !due || due.duePiasters === 0 || piastersOf(pay.amount) > Math.abs(due.duePiasters) || (pay.method === "CASH" && !pay.branchId)} title={(pending || !moneyOk(pay.amount) || piastersOf(pay.amount) <= 0 || !due || due.duePiasters === 0 || piastersOf(pay.amount) > Math.abs(due.duePiasters) || (pay.method === "CASH" && !pay.branchId)) ? "كمّل البيانات المطلوبة الأول" : undefined} className={primary}
                  onClick={() => {
                    const amountPiasters = piastersOf(pay.amount);
                    const branchId = pay.method === "CASH" ? pay.branchId || undefined : undefined;
                    const binding = { entityId: pay.supplierId, amountPiasters };
                    const refund = (due?.duePiasters ?? 0) < 0;
                    const managerBinding = { ...binding,
                      payloadHash: managerApprovalHash(refund ? "supplier.refund" : "supplier.pay", {
                        supplierId: pay.supplierId, amountPiasters,
                        method: pay.method, note: pay.note || null,
                        branchId: branchId ?? null }) };
                    const exec = (stepToken: string, managerToken?: string) =>
                      run(() => (refund ? supplierRefundAction : supplierPayAction)({
                        supplierId: pay.supplierId, amountPiasters,
                        method: pay.method, note: pay.note || undefined, branchId,
                        idempotencyKey: payKey.key, stepUpToken: stepToken, managerToken }),
                        () => { payKey.rotate(); setPay({ ...pay, amount: "", note: "" }); });
                    const stepGate = (managerToken?: string) => setGate({
                      title: refund ? "استرداد من مورد" : "دفع مستحق مورد",
                      action: "supplier-pay", binding,
                      exec: (token) => exec(token, managerToken) });
                    if (amountPiasters > roleCap(data.user.role, "purchaseTotalPiasters"))
                      setGate({ title: refund ? "موافقة مدير على استرداد المورد" : "موافقة مدير على دفع المورد",
                        action: "manager-approve",
                        manager: true, binding: managerBinding, exec: (mt) => stepGate(mt) });
                    else stepGate();
                  }}>
                  {pending ? "بيسجّل…" : (due?.duePiasters ?? 0) < 0 ? "سجّل الاسترداد" : "سجّل الدفع"}</button>
              </div>
              {due && <p className="text-sm text-grey">{due.duePiasters < 0
                ? <>لينا عند <span data-no-i18n>{due.name}</span> دلوقتي {egp(-due.duePiasters)} ج من مرتجع اتدفع تمنه — الاسترداد أكبر من كده بيترفض.</>
                : (due.advancePiasters ?? 0) > 0
                  ? <>دفعنا لـ<span data-no-i18n>{due.name}</span> مقدمة {egp(due.advancePiasters ?? 0)} ج على طلب لسه ما استلمش — دي مش رصيد للاسترداد، هتتخصم لما الطلب يوصل.</>
                  : <>المستحق لـ<span data-no-i18n>{due.name}</span> دلوقتي {egp(due.duePiasters)} ج — الدفع أكبر من المستحق بيترفض.</>}</p>}
            </div>
          )}

          {tab === "edit" && (
            <CatalogEdit key={editTarget?.nonce ?? "edit"} data={data} pending={pending} run={run} gate={catalogGate}
              initialKind={editTarget?.kind} initialId={editTarget?.id} />
          )}
        </div>
      </Section>

      {gate && <PinGate title={gate.title} action={gate.action} manager={gate.manager}
        binding={gate.binding} onClose={() => setGate(null)}
        onToken={(token) => { const g = gate; setGate(null); g.exec(token); }} />}
    </div>
  );
}

/** تعديل وإيقاف الكتالوج: صنف/خامة/مورد/وصفة — كل حفظ بتأكيد رقم
 *  مربوط بالكيان، والإيقاف ما بيمسحش تاريخ ولا أرصدة. */
function CatalogEdit({ data, pending, run, gate, initialKind, initialId }: {
  data: Snapshot; pending: boolean;
  run: (fn: () => Promise<import("@/app/actions").ActionResult>, onOk?: () => void) => void;
  gate: (title: string, exec: (token: string) => void,
    binding?: { entityId?: string; amountPiasters?: number; payloadHash?: string }) => void;
  initialKind?: "product" | "ingredient" | "supplier" | "recipe";
  initialId?: string;
}) {
  const [kind, setKind] = useState<"product" | "ingredient" | "supplier" | "recipe">(initialKind ?? "product");
  const [id, setId] = useState(initialId ?? "");
  const product = data.products.find((x) => x.id === id) ?? data.products[0];
  const ingredient = data.ingredients.find((x) => x.id === id) ?? data.ingredients[0];
  const supplier = data.suppliers.find((x) => x.id === id) ?? data.suppliers[0];
  const recipe = data.recipes.find((x) => x.id === id) ?? data.recipes[0];
  const [form, setForm] = useState<Record<string, string>>({});
  const currentId = kind === "product" ? product?.id : kind === "ingredient" ? ingredient?.id
    : kind === "supplier" ? supplier?.id : recipe?.id;
  useEffect(() => {
    if (kind === "product" && product) setForm({ name: product.name, category: product.category,
      price: String(product.pricePiasters / 100), shelf: String(product.shelfLifeDays),
      min: String(product.minStockQtyMilli / 1000),
      tare: String(product.tareGrams ?? 0) });
    else if (kind === "ingredient" && ingredient) setForm({ name: ingredient.name,
      cost: String(ingredient.costPiastersPerUnit / 100), min: String(ingredient.minStockQtyMilli / 1000) });
    else if (kind === "supplier" && supplier) setForm({ name: supplier.name, phone: supplier.phone ?? "" });
    else if (kind === "recipe" && recipe) setForm({ label: recipe.batchLabel,
      yieldQty: String(recipe.yieldQtyMilli / 1000), labour: String(recipe.labourPiasters / 100),
      packaging: String(recipe.packagingPiasters / 100), overhead: String(recipe.overheadPiasters / 100),
      waste: String(recipe.expectedWasteBps / 100),
      ...Object.fromEntries(recipe.lines.map((l) => [`line:${l.ingredientId}`, String(l.qtyMilli / 1000)])) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, currentId]);
  const active = kind === "product" ? product?.active : kind === "ingredient" ? ingredient?.active
    : kind === "supplier" ? supplier?.active : recipe?.active;
  const formBad = kind === "product"
    ? !form.name?.trim() || !moneyOk(form.price ?? "") || piastersOf(form.price ?? "") <= 0
      || !intOkOrEmpty(form.shelf ?? "") || !qtyOkOrEmpty(form.min ?? "")
    : kind === "ingredient"
    ? !form.name?.trim() || !moneyOk(form.cost ?? "") || piastersOf(form.cost ?? "") <= 0
      || !qtyOkOrEmpty(form.min ?? "")
    : kind === "recipe"
    ? !qtyOk(form.yieldQty ?? "") || milliOf(form.yieldQty ?? "") <= 0
      || !moneyOkOrEmpty(form.labour ?? "") || !moneyOkOrEmpty(form.packaging ?? "")
      || !moneyOkOrEmpty(form.overhead ?? "") || !pctOkOrEmpty(form.waste ?? "")
      || bpsOf(form.waste ?? "") > 10000
      || (recipe?.lines.some((l) => !qtyOk(form[`line:${l.ingredientId}`] ?? "")
        || milliOf(form[`line:${l.ingredientId}`] ?? "") <= 0) ?? false)
    : !form.name?.trim();
  const save = () => {
    if (!currentId) return;
    gate("حفظ تعديل الكتالوج", (token) => {
      if (kind === "product") run(() => productUpdateAction(currentId, {
        name: form.name, category: form.category,
        pricePiasters: piastersOf(form.price),
        shelfLifeDays: parseNum(form.shelf),
        minStockQtyMilli: milliOf(form.min),
        tareGrams: Math.round(parseNum(form.tare ?? "0")), stepUpToken: token }));
      else if (kind === "ingredient") run(() => ingredientUpdateAction(currentId, {
        name: form.name, costPiastersPerUnit: piastersOf(form.cost),
        minStockQtyMilli: milliOf(form.min), stepUpToken: token }));
      else if (kind === "supplier") run(() => supplierUpdateAction(currentId, {
        name: form.name, phone: form.phone, stepUpToken: token }));
      else if (recipe) run(() => recipeUpdateAction(currentId, {
        batchLabel: form.label, yieldQtyMilli: milliOf(form.yieldQty),
        labourPiasters: piastersOf(form.labour),
        packagingPiasters: piastersOf(form.packaging),
        overheadPiasters: piastersOf(form.overhead),
        expectedWasteBps: bpsOf(form.waste),
        lines: recipe.lines.map((l) => l.componentProductId
          ? { componentProductId: l.componentProductId,
              qtyMilli: milliOf(form[`line:${l.ingredientId}`]) }
          : { ingredientId: l.ingredientId,
              qtyMilli: milliOf(form[`line:${l.ingredientId}`]) }),
        stepUpToken: token }));
    }, { entityId: currentId });
  };
  const toggleActive = () => {
    if (!currentId || active === undefined) return;
    gate(active ? "إيقاف من الكتالوج" : "تفعيل في الكتالوج", (token) => {
      if (kind === "product") run(() => productUpdateAction(currentId, { active: !active, stepUpToken: token }));
      else if (kind === "ingredient") run(() => ingredientUpdateAction(currentId, { active: !active, stepUpToken: token }));
      else if (kind === "supplier") run(() => supplierUpdateAction(currentId, { active: !active, stepUpToken: token }));
      else run(() => recipeUpdateAction(currentId, { active: !active, stepUpToken: token }));
    }, { entityId: currentId });
  };
  const field = (label: string, key: string, numeric = false) => (
    <F label={label}><input aria-label={label} value={form[key] ?? ""}
      onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      inputMode={numeric ? "decimal" : undefined} className={inp} placeholder={numeric ? "٠" : undefined} /></F>
  );
  return (
    <div className="flex flex-col gap-3">
      <Tabs<"product" | "ingredient" | "supplier" | "recipe"> value={kind} onChange={(k) => { setKind(k); setId(""); }} options={[
        { value: "product", label: "صنف" },
        { value: "ingredient", label: "خامة" },
        { value: "supplier", label: "مورد" },
        { value: "recipe", label: "وصفة" },
      ]} />
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-end">
        <F label="اختار">
          <select aria-label="اختار من الكتالوج" value={currentId ?? ""}
            onChange={(e) => setId(e.target.value)} className={inp}>
            {(kind === "product" ? data.products.map((x) => [x.id, `${x.name}${x.active ? "" : " (موقوف)"}`] as const)
              : kind === "ingredient" ? data.ingredients.map((x) => [x.id, `${x.name}${x.active ? "" : " (موقوفة)"}`] as const)
              : kind === "supplier" ? data.suppliers.map((x) => [x.id, `${x.name}${x.active ? "" : " (موقوف)"}`] as const)
              : data.recipes.map((x) => [x.id, `${x.productName} — ${x.batchLabel}${x.active ? "" : " (موقوفة)"}`] as const))
              .map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
        </F>
        {kind === "product" && <>{field("اسم الصنف", "name")}{field("القسم", "category")}
          {field("السعر (ج)", "price", true)}{field("صلاحية (أيام)", "shelf", true)}
          {field("حد أدنى للمخزون", "min", true)}
          {field("تارة العلبة (جرام)", "tare", true)}</>}
        {kind === "ingredient" && <>{field("اسم الخامة", "name")}
          {field("تكلفة الوحدة (ج)", "cost", true)}{field("حد أدنى للمخزون", "min", true)}</>}
        {kind === "supplier" && <>{field("اسم المورد", "name")}{field("الموبايل", "phone")}</>}
        {kind === "recipe" && <>{field("التشغيلة", "label")}{field("ناتج التشغيلة", "yieldQty", true)}
          {field("عمالة (ج)", "labour", true)}{field("تغليف (ج)", "packaging", true)}
          {field("مصروفات (ج)", "overhead", true)}{field("هالك متوقع (٪)", "waste", true)}
          {recipe?.lines.map((l) => (
            <F key={l.ingredientId} label={l.name}>
              <input aria-label={`كمية ${l.name}`} value={form[`line:${l.ingredientId}`] ?? ""}
                onChange={(e) => setForm({ ...form, [`line:${l.ingredientId}`]: e.target.value })}
                inputMode="decimal" className={inp} placeholder="٠" /></F>
          ))}</>}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge tone={active ? "success" : "muted"}>{active ? "نشط" : "موقوف"}</StatusBadge>
        {kind === "recipe" && recipe && <span className="text-sm text-grey">نسخة الوصفة <b className="text-ink">{ar(recipe.version)}</b></span>}
        <span className="text-sm text-grey">الإيقاف ما بيمسحش التاريخ</span>
      </div>
      <div className="flex flex-wrap gap-3">
        <button disabled={pending || !currentId || formBad} title={(pending || !currentId || formBad) ? "كمّل البيانات المطلوبة الأول" : undefined} onClick={save} className={primary}>احفظ التعديل</button>
        <button disabled={pending || !currentId} title={(pending || !currentId) ? "كمّل البيانات المطلوبة الأول" : undefined} onClick={toggleActive}
          className={`btn btn-lg ${active ? "btn-danger" : "btn-ghost"}`}>
          {active ? "إيقاف" : "تفعيل"}</button>
      </div>
    </div>
  );
}
