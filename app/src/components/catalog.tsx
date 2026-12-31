"use client";
/** الكتالوج والموردون — إنشاء صنف/وصفة/فرع/مورد ودفع مستحقات،
 *  كلها بأفعال سيرفر متدققة. الأرصدة من مشتريات ودفعات حقيقية. */
import { useEffect, useState } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, parseNum } from "@/lib/format";
import { Panel, PinGate, ShowMore, bigInputSm as bigInput, useIdempotencyKey } from "./shared";
import { bpsOf, intOkOrEmpty, milliOf, moneyOk, moneyOkOrEmpty, pctOkOrEmpty, piastersOf, qtyOk, qtyOkOrEmpty } from "./money-input";
import { managerApprovalHash, roleCap } from "@/lib/domain/core";
import {
  branchCreateAction, productCreateAction, recipeCreateAction,
  supplierCreateAction, supplierPayAction, supplierRefundAction, ingredientCreateAction,
  productUpdateAction, ingredientUpdateAction, supplierUpdateAction, recipeUpdateAction,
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
const primary = "min-h-[60px] px-8 rounded-[16px] bg-accent text-onaccent text-[19px] font-bold ds-press hover:bg-accentlight disabled:hover:bg-accent disabled:opacity-45 disabled:shadow-none whitespace-nowrap";

export default function Catalog({ data, notify }: { data: Snapshot; notify: Notify }) {
  const { pending, run } = useAction(notify);
  const payKey = useIdempotencyKey();
  const createKey = useIdempotencyKey();
  const [gate, setGate] = useState<null | { title: string; action: string; manager?: boolean;
    binding?: { entityId?: string; amountPiasters?: number; payloadHash?: string };
    exec: (token: string) => void }>(null);
  const [tab, setTab] = useState<"product" | "recipe" | "ingredient" | "branch" | "supplier" | "pay" | "edit">("product");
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

  const tabs = [["product", "صنف جديد"], ["recipe", "وصفة جديدة"], ["ingredient", "خامة جديدة"], ["branch", "فرع جديد"], ["supplier", "مورد جديد"], ["pay", "دفع مورد"], ["edit", "تعديل وإيقاف"]] as const;
  const catalogGate = (title: string, exec: (token: string) => void,
    binding?: { entityId?: string; amountPiasters?: number; payloadHash?: string }) =>
    setGate({ title, action: "catalog", binding, exec });

  return (
    <Panel className="min-h-0">
      <div className="px-5 sm:px-7 pt-6 pb-5 shrink-0">
        <h2 className="text-[26px] font-bold leading-snug">الكتالوج والموردون</h2>
        <div className="grid grid-cols-2 min-[640px]:grid-cols-4 xl:grid-cols-7 gap-2.5 mt-5">
          {tabs.map(([k, label]) => (
            <button key={k} onClick={() => setTab(k)} aria-pressed={tab === k}
              className={`min-h-[52px] px-3 rounded-full text-[17px] leading-snug ${tab === k ? "bg-accent text-onaccent font-bold ds-elev-accent" : "bg-panel2 font-semibold hover:text-accent"}`}>
              {label}</button>
          ))}
        </div>
      </div>
      <div className="px-5 sm:px-7 pb-7">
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
            <button disabled={pending || !p.name.trim() || !moneyOk(p.price) || piastersOf(p.price) <= 0 || !intOkOrEmpty(p.shelf) || !qtyOkOrEmpty(p.min)} className={primary}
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
          <div className="flex flex-col gap-5">
            {noRecipe.length === 0 ? (
              <p className="rounded-[20px] bg-panel2 px-7 py-6 text-[18px] text-grey">كل الأصناف عندها وصفات — اعمل صنف جديد الأول وبعدين وصفته.</p>
            ) : (<>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              <F label="الصنف">
                <select aria-label="الصنف" value={r.productId || noRecipe[0].id} onChange={(e) => setR({ ...r, productId: e.target.value })} className={`${bigInput} cursor-pointer`}>
                  {noRecipe.map((x) => <option key={x.id} value={x.id}>{x.name}{data.recipes.some((r) => r.productId === x.id && !r.active) ? " — وصفة متوقفة هتتفعّل" : ""}</option>)}
                </select>
              </F>
              <F label="التشغيلة"><input aria-label="التشغيلة" value={r.label} onChange={(e) => setR({ ...r, label: e.target.value })} className={bigInput} /></F>
              <F label="ناتج التشغيلة"><input aria-label="ناتج التشغيلة" value={r.yieldQty} onChange={(e) => setR({ ...r, yieldQty: e.target.value })} inputMode="decimal" className={`${bigInput} text-[24px] font-bold`} placeholder="٠" /></F>
            </div>
            <details className="rounded-[20px] bg-panel2 px-5 sm:px-6 py-2">
              <summary className="min-h-[52px] flex items-center cursor-pointer list-none text-[18px] font-bold">تكاليف التشغيلة والهالك</summary>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5 pb-5 pt-2">
                <F label="عمالة (ج)"><input aria-label="عمالة (ج)" value={r.labour} onChange={(e) => setR({ ...r, labour: e.target.value })} inputMode="decimal" className={bigInput} placeholder="٠" /></F>
                <F label="تغليف (ج)"><input aria-label="تغليف (ج)" value={r.packaging} onChange={(e) => setR({ ...r, packaging: e.target.value })} inputMode="decimal" className={bigInput} placeholder="٠" /></F>
                <F label="مصروفات (ج)"><input aria-label="مصروفات (ج)" value={r.overhead} onChange={(e) => setR({ ...r, overhead: e.target.value })} inputMode="decimal" className={bigInput} placeholder="٠" /></F>
                <F label="هالك متوقع (٪)"><input aria-label="هالك متوقع (٪)" value={r.waste} onChange={(e) => setR({ ...r, waste: e.target.value })} inputMode="decimal" className={bigInput} /></F>
              </div>
            </details>
            <div>
              <div className="text-[20px] font-bold">المكونات لكل تشغيلة <span className="text-[16px] font-semibold text-grey">· الكمية بوحدة الخامة (كجم/لتر/عدد)</span></div>
              <div className="flex flex-col gap-3.5 mt-4">
                {lines.map((l, i) => (
                  <div key={i} className="grid grid-cols-1 min-[520px]:grid-cols-[minmax(0,1fr)_160px_auto] gap-3.5 items-center">
                    <select aria-label={`مكون ${ar(i + 1)}`} value={l.ingredientId}
                      onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, ingredientId: e.target.value } : x))}
                      className={`${bigInput} cursor-pointer`}>
                      {activeIngredients.map((ing) => <option key={ing.id} value={ing.id}>{ing.name}</option>)}
                    </select>
                    <input aria-label={`كمية مكون ${ar(i + 1)}`} value={l.qty} inputMode="decimal" placeholder="٠"
                      onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))}
                      className={`${bigInput} text-[22px] font-bold`} />
                    <button disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}
                      className="min-h-[52px] px-5 rounded-[14px] bg-panel2 font-bold text-[17px] text-danger disabled:opacity-40">شيل</button>
                  </div>
                ))}
              </div>
              <button onClick={() => setLines([...lines, { ingredientId: activeIngredients[0]?.id ?? "", qty: "" }])}
                className="mt-4 min-h-[52px] px-6 rounded-full bg-panel2 font-bold text-[17px] hover:text-accent">+ مكون</button>
            </div>
            <button disabled={pending || !qtyOk(r.yieldQty) || milliOf(r.yieldQty) <= 0 || !moneyOkOrEmpty(r.labour) || !moneyOkOrEmpty(r.packaging) || !moneyOkOrEmpty(r.overhead) || !pctOkOrEmpty(r.waste) || bpsOf(r.waste) > 10000 || lines.some((l) => !qtyOk(l.qty) || milliOf(l.qty) <= 0)} className={`${primary} self-start`}
              onClick={() => catalogGate("إنشاء وصفة جديدة", (token) =>
                run(() => recipeCreateAction({
                productId: r.productId || noRecipe[0].id, batchLabel: r.label,
                yieldQtyMilli: milliOf(r.yieldQty),
                labourPiasters: piastersOf(r.labour),
                packagingPiasters: piastersOf(r.packaging),
                overheadPiasters: piastersOf(r.overhead),
                expectedWasteBps: bpsOf(r.waste),
                lines: lines.map((l) => ({ ingredientId: l.ingredientId, qtyMilli: milliOf(l.qty) })),
                idempotencyKey: createKey.key, stepUpToken: token,
              }), () => { createKey.rotate(); setR({ ...r, productId: "", yieldQty: "" }); setLines([{ ingredientId: activeIngredients[0]?.id ?? "", qty: "" }]); }),
                { entityId: r.productId || noRecipe[0].id })}>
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
            <button disabled={pending || !ing.name.trim() || !moneyOk(ing.cost) || piastersOf(ing.cost) <= 0 || !qtyOkOrEmpty(ing.min)} className={primary}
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
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-end">
            <F label="اسم الفرع"><input aria-label="اسم الفرع" value={b.name} onChange={(e) => setB({ ...b, name: e.target.value })} className={bigInput} placeholder="مثال: شارع…" /></F>
            <F label="هدف اليوم (ج)"><input aria-label="هدف اليوم (ج)" value={b.target} onChange={(e) => setB({ ...b, target: e.target.value })} inputMode="decimal" className={`${bigInput} text-[24px] font-bold`} placeholder="٠" /></F>
            <button disabled={pending || !b.name.trim() || !moneyOkOrEmpty(b.target)} className={primary}
              onClick={() => catalogGate("إنشاء فرع جديد", (token) =>
                run(() => branchCreateAction({ name: b.name, dailyTargetPiasters: piastersOf(b.target),
                  idempotencyKey: createKey.key, stepUpToken: token }),
                  () => { createKey.rotate(); setB({ name: "", target: "" }); }))}>
              {pending ? "بيعمل…" : "اعمل الفرع"}</button>
          </div>
        )}

        {tab === "supplier" && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-end">
            <F label="اسم المورد"><input aria-label="اسم المورد" value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} className={bigInput} /></F>
            <F label="الموبايل"><input aria-label="الموبايل" value={s.phone} onChange={(e) => setS({ ...s, phone: e.target.value })} className={bigInput} placeholder="٠١٠٠…" /></F>
            <button disabled={pending || !s.name.trim()} className={primary}
              onClick={() => catalogGate("إنشاء مورد جديد", (token) =>
                run(() => supplierCreateAction({ name: s.name, phone: s.phone || undefined,
                  idempotencyKey: createKey.key, stepUpToken: token }),
                  () => { createKey.rotate(); setS({ name: "", phone: "" }); }))}>
              {pending ? "بيعمل…" : "اعمل المورد"}</button>
          </div>
        )}

        {tab === "pay" && (
          <div className="flex flex-col gap-6">
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-stretch">
              <ShowMore initial={6}>{data.ops.supplierBalances.map((x) => (
                <button key={x.supplierId} onClick={() => setPay({ ...pay, supplierId: x.supplierId })}
                  aria-pressed={pay.supplierId === x.supplierId}
                  className={`h-full w-full text-start rounded-[22px] px-6 py-5 ${pay.supplierId === x.supplierId ? "bg-accent text-onaccent ds-press" : "bg-panel2 hover:bg-pinksoft"}`}>
                  <span data-no-i18n className="block text-[20px] font-bold leading-snug">{x.name}</span>
                  <span className={`block mt-2 text-[16px] leading-relaxed ${pay.supplierId === x.supplierId ? "text-white/80" : "text-grey"}`}>
                    مشتريات {egp(x.purchasedPiasters)} ج · اتدفع {egp(x.paidPiasters)} ج</span>
                  <span className="block mt-2.5 text-[27px] font-bold leading-none">{x.duePiasters < 0
                    ? `لينا عنده ${egp(-x.duePiasters)} ج`
                    : `مستحق ${egp(x.duePiasters)} ج`}</span>
                </button>
              ))}</ShowMore>
              {data.ops.supplierBalances.length === 0 && (
                <p className="rounded-[20px] bg-panel2 px-7 py-6 text-[18px] text-grey">مفيش موردين لسه — اعمل مورد من تبويب «مورد جديد».</p>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-5 items-end">
              <F label="المبلغ (ج)"><input aria-label="المبلغ (ج)" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} inputMode="decimal" className={`${bigInput} text-[24px] font-bold`} placeholder="٠" /></F>
              <F label="طريقة الدفع">
                <select aria-label="طريقة الدفع" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })} className={`${bigInput} cursor-pointer`}>
                  <option value="CASH">نقدي</option><option value="BANK">بنك / محفظة</option>
                </select>
              </F>
              <F label="فرع الدرج — للكاش">
                <select aria-label="فرع الدرج" value={pay.branchId} disabled={pay.method !== "CASH" || (!!data.user.branchId && data.user.role !== "OWNER")}
                  onChange={(e) => setPay({ ...pay, branchId: e.target.value })} className={`${bigInput} cursor-pointer disabled:opacity-45`}>
                  {(data.user.branchId && data.user.role !== "OWNER"
                    ? data.branches.filter((b) => b.id === data.user.branchId)
                    : data.branches).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </F>
              <F label="ملحوظة"><input aria-label="ملحوظة" value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} className={bigInput} placeholder="دفعة من حساب…" /></F>
              <button disabled={pending || !moneyOk(pay.amount) || piastersOf(pay.amount) <= 0 || !due || due.duePiasters === 0 || piastersOf(pay.amount) > Math.abs(due.duePiasters) || (pay.method === "CASH" && !pay.branchId)} className={primary}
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
            {due && <p className="text-[17px] text-grey">{due.duePiasters < 0
              ? <>لينا عند <span data-no-i18n>{due.name}</span> دلوقتي {egp(-due.duePiasters)} ج من مرتجع اتدفع تمنه — الاسترداد أكبر من كده بيترفض.</>
              : <>المستحق لـ<span data-no-i18n>{due.name}</span> دلوقتي {egp(due.duePiasters)} ج — الدفع أكبر من المستحق بيترفض.</>}</p>}
          </div>
        )}
        {tab === "edit" && <CatalogEdit data={data} pending={pending} run={run} gate={catalogGate} />}
      </div>
      {gate && <PinGate title={gate.title} action={gate.action} manager={gate.manager}
        binding={gate.binding} onClose={() => setGate(null)}
        onToken={(token) => { const g = gate; setGate(null); g.exec(token); }} />}
    </Panel>
  );
}

/** تعديل وإيقاف الكتالوج: صنف/خامة/مورد/وصفة — كل حفظ بتأكيد رقم
 *  مربوط بالكيان، والإيقاف ما بيمسحش تاريخ ولا أرصدة. */
function CatalogEdit({ data, pending, run, gate }: {
  data: Snapshot; pending: boolean;
  run: (fn: () => Promise<import("@/app/actions").ActionResult>, onOk?: () => void) => void;
  gate: (title: string, exec: (token: string) => void,
    binding?: { entityId?: string; amountPiasters?: number; payloadHash?: string }) => void;
}) {
  const [kind, setKind] = useState<"product" | "ingredient" | "supplier" | "recipe">("product");
  const [id, setId] = useState("");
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
      min: String(product.minStockQtyMilli / 1000) });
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
  const kinds = [["product", "صنف"], ["ingredient", "خامة"], ["supplier", "مورد"], ["recipe", "وصفة"]] as const;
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
        minStockQtyMilli: milliOf(form.min), stepUpToken: token }));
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
        lines: recipe.lines.map((l) => ({ ingredientId: l.ingredientId,
          qtyMilli: milliOf(form[`line:${l.ingredientId}`]) })),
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
      inputMode={numeric ? "decimal" : undefined} className={bigInput} /></F>
  );
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 min-[640px]:grid-cols-4 gap-2.5">
        {kinds.map(([k, label]) => (
          <button key={k} onClick={() => { setKind(k); setId(""); }} aria-pressed={kind === k}
            className={`min-h-[52px] px-3 rounded-full text-[17px] ${kind === k ? "bg-accent text-onaccent font-bold ds-elev-accent" : "bg-panel2 font-semibold hover:text-accent"}`}>
            {label}</button>
        ))}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 items-end">
        <F label="اختار">
          <select aria-label="اختار من الكتالوج" value={currentId ?? ""}
            onChange={(e) => setId(e.target.value)} className={`${bigInput} cursor-pointer`}>
            {(kind === "product" ? data.products.map((x) => [x.id, `${x.name}${x.active ? "" : " (موقوف)"}`] as const)
              : kind === "ingredient" ? data.ingredients.map((x) => [x.id, `${x.name}${x.active ? "" : " (موقوفة)"}`] as const)
              : kind === "supplier" ? data.suppliers.map((x) => [x.id, `${x.name}${x.active ? "" : " (موقوف)"}`] as const)
              : data.recipes.map((x) => [x.id, `${x.productName} — ${x.batchLabel}${x.active ? "" : " (موقوفة)"}`] as const))
              .map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
        </F>
        {kind === "product" && <>{field("اسم الصنف", "name")}{field("القسم", "category")}
          {field("السعر (ج)", "price", true)}{field("صلاحية (أيام)", "shelf", true)}
          {field("حد أدنى للمخزون", "min", true)}</>}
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
                inputMode="decimal" className={bigInput} /></F>
          ))}</>}
      </div>
      <p className="text-[17px] text-grey">الحالة <b className="text-ink">{active ? "نشط" : "موقوف"}</b>
        {kind === "recipe" && recipe && <> · نسخة الوصفة <b className="text-ink">{ar(recipe.version)}</b></>}
        {" "}· الإيقاف ما بيمسحش التاريخ</p>
      <div className="flex flex-wrap gap-3">
        <button disabled={pending || !currentId || formBad} onClick={save} className={primary}>احفظ التعديل</button>
        <button disabled={pending || !currentId} onClick={toggleActive}
          className="min-h-[60px] px-8 rounded-[16px] bg-panel2 text-danger text-[19px] font-bold disabled:opacity-45">
          {active ? "إيقاف" : "تفعيل"}</button>
      </div>
    </div>
  );
}
