"use client";
/** الكتالوج والموردون — إنشاء صنف/وصفة/فرع/مورد ودفع مستحقات،
 *  كلها بأفعال سيرفر متدققة. الأرصدة من مشتريات ودفعات حقيقية. */
import { useState } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, parseNum } from "@/lib/format";
import { Panel, bigInputSm as bigInput } from "./shared";
import {
  branchCreateAction, productCreateAction, recipeCreateAction,
  supplierCreateAction, supplierPayAction, ingredientCreateAction,
} from "@/app/actions";
import { useAction, type Notify } from "./use-action";

function F({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="block text-[17px] font-semibold text-grey mb-2.5">{label}</span>
      {children}
    </label>
  );
}
const primary = "min-h-[60px] px-8 rounded-[16px] bg-accent text-onaccent text-[19px] font-bold ds-press hover:bg-accentlight disabled:opacity-45 disabled:shadow-none whitespace-nowrap";

export default function Catalog({ data, notify }: { data: Snapshot; notify: Notify }) {
  const { pending, run } = useAction(notify);
  const [tab, setTab] = useState<"product" | "recipe" | "ingredient" | "branch" | "supplier" | "pay">("product");
  const [p, setP] = useState({ name: "", category: data.categories[0] ?? "شرقي", sellBy: "WEIGHT", price: "", shelf: "3", min: "" });
  const noRecipe = data.products.filter((x) => !data.recipes.some((r) => r.productId === x.id));
  const [r, setR] = useState({ productId: "", label: "صاج ٤٠×٦٠", yieldQty: "", labour: "", packaging: "", overhead: "", waste: "3" });
  const [lines, setLines] = useState<{ ingredientId: string; qty: string }[]>([{ ingredientId: data.ingredients[0]?.id ?? "", qty: "" }]);
  const [b, setB] = useState({ name: "", target: "" });
  const [s, setS] = useState({ name: "", phone: "" });
  const [pay, setPay] = useState({ supplierId: data.suppliers[0]?.id ?? "", amount: "", method: "CASH", note: "" });
  const [ing, setIng] = useState({ name: "", baseUnit: "KG", cost: "", min: "" });
  const due = data.ops.supplierBalances.find((x) => x.supplierId === pay.supplierId);

  const tabs = [["product", "صنف جديد"], ["recipe", "وصفة جديدة"], ["ingredient", "خامة جديدة"], ["branch", "فرع جديد"], ["supplier", "مورد جديد"], ["pay", "دفع مورد"]] as const;

  return (
    <Panel className="min-h-0">
      <div className="px-6 sm:px-8 pt-7 pb-5 shrink-0">
        <h2 className="text-[28px] font-bold leading-snug">الكتالوج والموردون</h2>
        <div className="flex flex-wrap gap-3 mt-5">
          {tabs.map(([k, label]) => (
            <button key={k} onClick={() => setTab(k)} aria-pressed={tab === k}
              className={`min-h-[52px] px-6 rounded-full text-[18px] ${tab === k ? "bg-accent text-onaccent font-bold ds-elev-accent" : "bg-panel2 font-semibold hover:text-accent"}`}>
              {label}</button>
          ))}
        </div>
      </div>
      <div className="px-6 sm:px-8 pb-8">
        {tab === "product" && (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 items-end">
            <F label="اسم الصنف"><input aria-label="اسم الصنف" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} className={bigInput} placeholder="مثال: أم علي" /></F>
            <F label="القسم">
              <input aria-label="القسم" value={p.category} onChange={(e) => setP({ ...p, category: e.target.value })} className={bigInput} list="almaleka-cats" />
              <datalist id="almaleka-cats">{data.categories.map((c) => <option key={c} value={c} />)}</datalist>
            </F>
            <F label="بيتباع إزاي">
              <select aria-label="بيتباع إزاي" value={p.sellBy} onChange={(e) => setP({ ...p, sellBy: e.target.value })} className={`${bigInput} cursor-pointer`}>
                <option value="WEIGHT">بالكيلو</option><option value="PIECE">بالقطعة</option><option value="BOX">بالعلبة</option>
              </select>
            </F>
            <F label="السعر (ج)"><input aria-label="السعر (ج)" value={p.price} onChange={(e) => setP({ ...p, price: e.target.value })} inputMode="decimal" className={`${bigInput} text-[24px] font-bold`} placeholder="٠" /></F>
            <F label="صلاحية (أيام)"><input aria-label="صلاحية (أيام)" value={p.shelf} onChange={(e) => setP({ ...p, shelf: e.target.value })} inputMode="numeric" className={bigInput} /></F>
            <F label="حد أدنى للمخزون"><input aria-label="حد أدنى للمخزون" value={p.min} onChange={(e) => setP({ ...p, min: e.target.value })} inputMode="decimal" className={bigInput} placeholder="٠" /></F>
            <button disabled={pending || !p.name.trim() || !p.price} className={primary}
              onClick={() => run(() => productCreateAction({ name: p.name, category: p.category, sellBy: p.sellBy,
                pricePiasters: Math.round(parseNum(p.price) * 100), shelfLifeDays: Math.round(parseNum(p.shelf)),
                minStockQtyMilli: Math.round(parseNum(p.min) * 1000) }),
                () => setP({ ...p, name: "", price: "", min: "" }))}>
              {pending ? "بيعمل…" : "اعمل الصنف"}</button>
          </div>
        )}

        {tab === "recipe" && (
          <div className="flex flex-col gap-5">
            {noRecipe.length === 0 ? (
              <p className="rounded-[20px] bg-panel2 px-7 py-6 text-[18px] text-grey">كل الأصناف عندها وصفات — اعمل صنف جديد الأول وبعدين وصفته.</p>
            ) : (<>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              <F label="الصنف">
                <select aria-label="الصنف" value={r.productId || noRecipe[0].id} onChange={(e) => setR({ ...r, productId: e.target.value })} className={`${bigInput} cursor-pointer`}>
                  {noRecipe.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </F>
              <F label="التشغيلة"><input aria-label="التشغيلة" value={r.label} onChange={(e) => setR({ ...r, label: e.target.value })} className={bigInput} /></F>
              <F label="ناتج التشغيلة"><input aria-label="ناتج التشغيلة" value={r.yieldQty} onChange={(e) => setR({ ...r, yieldQty: e.target.value })} inputMode="decimal" className={`${bigInput} text-[24px] font-bold`} placeholder="٠" /></F>
              <F label="عمالة (ج)"><input aria-label="عمالة (ج)" value={r.labour} onChange={(e) => setR({ ...r, labour: e.target.value })} inputMode="decimal" className={bigInput} placeholder="٠" /></F>
              <F label="تغليف (ج)"><input aria-label="تغليف (ج)" value={r.packaging} onChange={(e) => setR({ ...r, packaging: e.target.value })} inputMode="decimal" className={bigInput} placeholder="٠" /></F>
              <F label="مصروفات (ج)"><input aria-label="مصروفات (ج)" value={r.overhead} onChange={(e) => setR({ ...r, overhead: e.target.value })} inputMode="decimal" className={bigInput} placeholder="٠" /></F>
              <F label="هالك متوقع (٪)"><input aria-label="هالك متوقع (٪)" value={r.waste} onChange={(e) => setR({ ...r, waste: e.target.value })} inputMode="decimal" className={bigInput} /></F>
            </div>
            <div>
              <div className="text-[20px] font-bold">المكونات لكل تشغيلة</div>
              <p className="mt-2 text-[17px] text-grey">الكمية بوحدة الخامة (كجم/لتر/عدد)</p>
              <div className="flex flex-col gap-3.5 mt-4">
                {lines.map((l, i) => (
                  <div key={i} className="grid grid-cols-[1fr_180px_auto] gap-3.5 items-center">
                    <select aria-label={`مكون ${ar(i + 1)}`} value={l.ingredientId}
                      onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, ingredientId: e.target.value } : x))}
                      className={`${bigInput} cursor-pointer`}>
                      {data.ingredients.map((ing) => <option key={ing.id} value={ing.id}>{ing.name}</option>)}
                    </select>
                    <input aria-label={`كمية مكون ${ar(i + 1)}`} value={l.qty} inputMode="decimal" placeholder="٠"
                      onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))}
                      className={`${bigInput} text-[22px] font-bold`} />
                    <button disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}
                      className="min-h-[52px] px-5 rounded-[14px] bg-panel2 font-bold text-[17px] text-danger disabled:opacity-40">شيل</button>
                  </div>
                ))}
              </div>
              <button onClick={() => setLines([...lines, { ingredientId: data.ingredients[0]?.id ?? "", qty: "" }])}
                className="mt-4 min-h-[52px] px-6 rounded-full bg-panel2 font-bold text-[17px] hover:text-accent">+ مكون</button>
            </div>
            <button disabled={pending || !r.yieldQty || lines.some((l) => !l.qty)} className={`${primary} self-start`}
              onClick={() => run(() => recipeCreateAction({
                productId: r.productId || noRecipe[0].id, batchLabel: r.label,
                yieldQtyMilli: Math.round(parseNum(r.yieldQty) * 1000),
                labourPiasters: Math.round(parseNum(r.labour) * 100),
                packagingPiasters: Math.round(parseNum(r.packaging) * 100),
                overheadPiasters: Math.round(parseNum(r.overhead) * 100),
                expectedWasteBps: Math.round(parseNum(r.waste) * 100),
                lines: lines.map((l) => ({ ingredientId: l.ingredientId, qtyMilli: Math.round(parseNum(l.qty) * 1000) })),
              }), () => { setR({ ...r, productId: "", yieldQty: "" }); setLines([{ ingredientId: data.ingredients[0]?.id ?? "", qty: "" }]); })}>
              {pending ? "بيعمل…" : "اعمل الوصفة"}</button>
            </>)}
          </div>
        )}

        {tab === "ingredient" && (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 items-end">
            <F label="اسم الخامة"><input aria-label="اسم الخامة" value={ing.name} onChange={(e) => setIng({ ...ing, name: e.target.value })} className={bigInput} placeholder="مثال: سمن بلدي" /></F>
            <F label="وحدة الخامة">
              <select aria-label="وحدة الخامة" value={ing.baseUnit} onChange={(e) => setIng({ ...ing, baseUnit: e.target.value })} className={`${bigInput} cursor-pointer`}>
                <option value="KG">بالكيلو</option><option value="LITER">باللتر</option><option value="PIECE">بالقطعة</option>
              </select>
            </F>
            <F label="تكلفة الوحدة (ج)"><input aria-label="تكلفة الوحدة (ج)" value={ing.cost} onChange={(e) => setIng({ ...ing, cost: e.target.value })} inputMode="decimal" className={`${bigInput} text-[24px] font-bold`} placeholder="٠" /></F>
            <F label="حد أدنى للمخزون"><input aria-label="حد أدنى لمخزون الخامة" value={ing.min} onChange={(e) => setIng({ ...ing, min: e.target.value })} inputMode="decimal" className={bigInput} placeholder="٠" /></F>
            <button disabled={pending || !ing.name.trim() || parseNum(ing.cost) <= 0} className={primary}
              onClick={() => run(() => ingredientCreateAction({ name: ing.name.trim(), baseUnit: ing.baseUnit,
                costPiastersPerUnit: Math.round(parseNum(ing.cost) * 100),
                minStockQtyMilli: Math.round(parseNum(ing.min) * 1000) }),
                () => setIng({ name: "", baseUnit: "KG", cost: "", min: "" }))}>
              {pending ? "بيعمل…" : "اعمل الخامة"}</button>
          </div>
        )}

        {tab === "branch" && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-end">
            <F label="اسم الفرع"><input aria-label="اسم الفرع" value={b.name} onChange={(e) => setB({ ...b, name: e.target.value })} className={bigInput} placeholder="مثال: شارع…" /></F>
            <F label="هدف اليوم (ج)"><input aria-label="هدف اليوم (ج)" value={b.target} onChange={(e) => setB({ ...b, target: e.target.value })} inputMode="decimal" className={`${bigInput} text-[24px] font-bold`} placeholder="٠" /></F>
            <button disabled={pending || !b.name.trim()} className={primary}
              onClick={() => run(() => branchCreateAction({ name: b.name, dailyTargetPiasters: Math.round(parseNum(b.target) * 100) }),
                () => setB({ name: "", target: "" }))}>
              {pending ? "بيعمل…" : "اعمل الفرع"}</button>
          </div>
        )}

        {tab === "supplier" && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-end">
            <F label="اسم المورد"><input aria-label="اسم المورد" value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} className={bigInput} /></F>
            <F label="الموبايل"><input aria-label="الموبايل" value={s.phone} onChange={(e) => setS({ ...s, phone: e.target.value })} className={bigInput} placeholder="٠١٠٠…" /></F>
            <button disabled={pending || !s.name.trim()} className={primary}
              onClick={() => run(() => supplierCreateAction({ name: s.name, phone: s.phone || undefined }),
                () => setS({ name: "", phone: "" }))}>
              {pending ? "بيعمل…" : "اعمل المورد"}</button>
          </div>
        )}

        {tab === "pay" && (
          <div className="flex flex-col gap-6">
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {data.ops.supplierBalances.map((x) => (
                <button key={x.supplierId} onClick={() => setPay({ ...pay, supplierId: x.supplierId })}
                  aria-pressed={pay.supplierId === x.supplierId}
                  className={`text-start rounded-[22px] px-6 py-6 ${pay.supplierId === x.supplierId ? "bg-accent text-onaccent ds-press" : "bg-panel2 hover:bg-pinksoft"}`}>
                  <span className="block text-[20px] font-bold leading-snug">{x.name}</span>
                  <span className={`block mt-2.5 text-[17px] leading-relaxed ${pay.supplierId === x.supplierId ? "text-white/80" : "text-grey"}`}>
                    مشتريات {egp(x.purchasedPiasters)} ج · اتدفع {egp(x.paidPiasters)} ج</span>
                  <span className="block mt-3 text-[30px] font-bold leading-none">مستحق {egp(x.duePiasters)} ج</span>
                </button>
              ))}
              {data.ops.supplierBalances.length === 0 && (
                <p className="rounded-[20px] bg-panel2 px-7 py-6 text-[18px] text-grey">مفيش موردين لسه — اعمل مورد من تبويب «مورد جديد».</p>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5 items-end">
              <F label="المبلغ (ج)"><input aria-label="المبلغ (ج)" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} inputMode="decimal" className={`${bigInput} text-[24px] font-bold`} placeholder="٠" /></F>
              <F label="طريقة الدفع">
                <select aria-label="طريقة الدفع" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })} className={`${bigInput} cursor-pointer`}>
                  <option value="CASH">نقدي</option><option value="BANK">بنك / محفظة</option>
                </select>
              </F>
              <F label="ملحوظة"><input aria-label="ملحوظة" value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} className={bigInput} placeholder="دفعة من حساب…" /></F>
              <button disabled={pending || !pay.amount || !due || due.duePiasters <= 0} className={primary}
                onClick={() => run(() => supplierPayAction({ supplierId: pay.supplierId,
                  amountPiasters: Math.round(parseNum(pay.amount) * 100), method: pay.method, note: pay.note || undefined }),
                  () => setPay({ ...pay, amount: "", note: "" }))}>
                {pending ? "بيدفع…" : "سجّل الدفع"}</button>
            </div>
            {due && <p className="text-[17px] text-grey">المستحق لـ{due.name} دلوقتي {egp(due.duePiasters)} ج — الدفع أكبر من المستحق بيترفض.</p>}
          </div>
        )}
      </div>
    </Panel>
  );
}
