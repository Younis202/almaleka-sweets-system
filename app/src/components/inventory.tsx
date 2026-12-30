"use client";
/** المخزون والصلاحية — مخطط ١٠: تشغيلات الأقرب انتهاءً الأول صفوف كبيرة
 *  (الأقرب مارون، الكمية على الطرف)، شراء خامات، وهالك وتسوية بسبب. */
import { useMemo, useState } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, parseNum, qtyLabel } from "@/lib/format";
import { Panel, PinGate, bigInput, daysLabel, useIdempotencyKey } from "./shared";
import { milliOf, moneyOk, piastersOf, qtyOk, qtyOkOrEmpty } from "./money-input";
import { adjustAction, expenseAction, purchaseAction, purchaseCancelAction,
  purchaseReturnAction, wasteAction } from "@/app/actions";
import { managerApprovalHash, roleCap } from "@/lib/domain/core";
import { useAction, type Notify } from "./use-action";

const expiryLabel = (iso: string | null) => {
  if (!iso) return { text: "من غير تاريخ انتهاء", level: "ok" as const };
  const hours = (new Date(iso).getTime() - Date.now()) / 3600_000;
  if (hours <= 0) return { text: "انتهت خلاص", level: "danger" as const };
  if (hours <= 12) return { text: "تنتهي الليلة", level: "danger" as const };
  if (hours <= 36) return { text: "تنتهي بكرة", level: "warning" as const };
  return { text: `تنتهي بعد ${daysLabel(Math.ceil(hours / 24))}`, level: "ok" as const };
};

function BigField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="block text-[17px] text-grey mb-2">{label}</span>
      {children}
    </label>
  );
}

export default function Inventory({ data, notify }: { data: Snapshot; notify: Notify }) {
  const shops = data.branches.filter((b) => b.kind === "SHOP");
  const factory = data.branches.find((b) => b.kind === "FACTORY")!;
  const isFactory = data.user.role === "FACTORY";
  const isCashier = data.user.role === "CASHIER";
  const myBranch = data.branches.find((b) => b.id === data.user.branchId);
  // المصنع يفتح على خاماته، والهالك والتسوية على فرعه هو بس.
  const [branchFilter, setBranchFilter] = useState(isFactory ? factory.id : isCashier && data.user.branchId ? data.user.branchId : "all");
  const [kind, setKind] = useState<"products" | "ingredients">(isFactory ? "ingredients" : "products");
  const [form, setForm] = useState<"waste" | "adjust" | null>(null);
  const [branchId, setBranchId] = useState(data.user.branchId ?? shops[0]?.id ?? "");
  const [productId, setProductId] = useState(data.products.find((p) => p.active)?.id ?? "");
  const [qty, setQty] = useState("");
  const [buyQty, setBuyQty] = useState("");
  const [reason, setReason] = useState("");
  const [supplierId, setSupplierId] = useState(data.suppliers.find((x) => x.active)?.id ?? "");
  const [ingredientId, setIngredientId] = useState(data.ingredients.find((x) => x.active)?.id ?? "");
  const [unitCost, setUnitCost] = useState("");
  const [expCategory, setExpCategory] = useState("نقل");
  const [expAmount, setExpAmount] = useState("");
  const [expNote, setExpNote] = useState("");
  const { pending, run, refresh } = useAction(notify);
  const buyKey = useIdempotencyKey();
  const wasteKey = useIdempotencyKey();
  const expKey = useIdempotencyKey();
  const [gate, setGate] = useState<null | { title: string; action: string; manager?: boolean;
    binding?: { entityId?: string; amountPiasters?: number; payloadHash?: string };
    exec: (token: string) => void }>(null);
  const [wasteBusy, setWasteBusy] = useState(false);
  const returnKey = useIdempotencyKey();
  const [purchaseId, setPurchaseId] = useState("");
  const [returnQty, setReturnQty] = useState<Record<string, string>>({});
  const [returnReason, setReturnReason] = useState("");
  const purchase = data.purchases.find((x) => x.id === purchaseId) ?? data.purchases[0];

  /* FEFO: الأقرب انتهاءً الأول، واللي من غير تاريخ في الآخر */
  const rows = useMemo(() => data.inventory
    .filter((i) =>
      (branchFilter === "all" || i.branchId === branchFilter) &&
      (kind === "ingredients" ? i.isIngredient : !i.isIngredient))
    .sort((a, b) =>
      (a.expiresAt ? new Date(a.expiresAt).getTime() : Infinity) -
      (b.expiresAt ? new Date(b.expiresAt).getTime() : Infinity)),
  [data.inventory, branchFilter, kind]);
  const expiring = data.inventory.filter((i) => i.expiresAt && new Date(i.expiresAt).getTime() < Date.now() + 86400_000);
  const belowMin = isCashier && data.user.branchId
    ? data.products.filter((p) => p.active && (p.stockByBranch[data.user.branchId!] ?? 0) < p.minStockQtyMilli).length
    : data.products.filter((p) => p.active).reduce((a, p) =>
      a + shops.filter((b) => (p.stockByBranch[b.id] ?? 0) < p.minStockQtyMilli).length, 0);
  const stockValue = data.inventory.reduce((a, i) => a + Math.round((i.qtyMilli / 1000) * i.unitCostPiasters), 0);
  const totals = new Map<string, number>();
  for (const i of data.inventory) {
    if (i.productId) totals.set(`${i.productId}:${i.branchId}`, (totals.get(`${i.productId}:${i.branchId}`) ?? 0) + i.qtyMilli);
  }
  const ingredients = data.ingredients.filter((x) => x.active);
  const product = data.products.find((p) => p.id === productId);
  const ingredient = ingredients.find((l) => l.id === ingredientId) ?? ingredients[0];
  const buyTotal = Math.round((milliOf(buyQty) * piastersOf(unitCost)) / 1000);

  const submitWasteAdjust = () => {
    const binding = { entityId: productId };
    if (form === "waste") {
      setGate({ title: "تسجيل الهالك", action: "waste-record", binding,
        exec: (tok) => void doWaste(tok) });
      return;
    }
    setGate({ title: "تنفيذ تسوية الجرد", action: "adjust", binding,
      exec: (tok) => void doAdjust(tok) });
  };
  // برقمك السري دايمًا؛ ولو القيمة فوق حدك الخادم بيرد، فبنفتح بوابة
  // المدير وبعدها رقمك تاني (التوكن الأول اتستهلك) ونعيد بنفس المفتاح.
  const doWaste = async (stepUpToken: string, managerToken?: string) => {
    const qtyMilli = milliOf(qty);
    setWasteBusy(true);
    const r = await wasteAction({ branchId, productId, qtyMilli, reason, stepUpToken, managerToken, idempotencyKey: wasteKey.key });
    setWasteBusy(false);
    if (r.ok) {
      notify(r.message ?? "اتسجل الهالك");
      setForm(null); setQty(""); setReason(""); wasteKey.rotate(); refresh();
    } else if (!managerToken && r.error.includes("فوق حد"))
      setGate({ title: "موافقة مدير على الهالك", action: "manager-approve", manager: true,
        binding: { entityId: productId, payloadHash: managerApprovalHash("inventory.waste", {
          branchId, productId, ingredientId: null, qtyMilli, reason }) },
        exec: (mt) => setGate({ title: "تسجيل الهالك", action: "waste-record",
          binding: { entityId: productId }, exec: (tok) => void doWaste(tok, mt) }) });
    else notify(r.error, true);
  };
  const doAdjust = async (stepUpToken: string, managerToken?: string) => {
    const sign = /^\s*[-−]/.test(qty) ? -1 : 1;
    const qtyMilli = sign * milliOf(qty.replace(/^\s*[-−]/, ""));
    setWasteBusy(true);
    const r = await adjustAction({ branchId, productId, deltaQtyMilli: qtyMilli, reason,
      stepUpToken, managerToken, idempotencyKey: wasteKey.key });
    setWasteBusy(false);
    if (r.ok) {
      notify(r.message ?? "اتعملت التسوية");
      setForm(null); setQty(""); setReason(""); wasteKey.rotate(); refresh();
    } else if (!managerToken && r.error.includes("فوق حد"))
      setGate({ title: "موافقة مدير على التسوية", action: "manager-approve", manager: true,
        binding: { entityId: productId, payloadHash: managerApprovalHash("inventory.adjust", {
          branchId, productId, ingredientId: null, deltaQtyMilli: qtyMilli, reason,
          unitCostPiasters: null, expiresAt: null }) },
        exec: (mt) => setGate({ title: "تنفيذ تسوية الجرد", action: "adjust",
          binding: { entityId: productId }, exec: (tok) => void doAdjust(tok, mt) }) });
    else notify(r.error, true);
  };
  const moneyGate = (title: string, action: string,
    binding: { entityId?: string; amountPiasters?: number; payloadHash?: string }, capKey: string,
    exec: (stepToken: string, managerToken?: string) => void) => {
    const { payloadHash: _ph, ...stepBinding } = binding;
    const stepGate = (managerToken?: string) => setGate({ title, action, binding: stepBinding,
      exec: (tok) => exec(tok, managerToken) });
    if ((binding.amountPiasters ?? 0) > roleCap(data.user.role, capKey as never))
      setGate({ title: `موافقة مدير — ${title}`, action: "manager-approve", manager: true,
        binding, exec: (mt) => stepGate(mt) });
    else stepGate();
  };

  return (
    <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-5">
      <Panel className="min-h-0">
        <div className="px-5 sm:px-8 pt-7 pb-5 shrink-0">
          <h2 className="text-[28px] font-bold leading-snug">التشغيلات — الأقرب انتهاءً الأول</h2>
          <div className="flex flex-wrap items-center gap-3 mt-5">
            {(isCashier ? [["products", "منتجات فرعك"]] as const : [["products", "منتجات"], ["ingredients", "خامات المصنع"]] as const).map(([k, label]) => (
              <button key={k} onClick={() => setKind(k)} aria-pressed={kind === k}
                className={`h-[52px] px-6 rounded-full text-[18px] ${kind === k ? "bg-accent text-onaccent font-bold ds-elev-accent" : "bg-panel2 text-grey font-medium hover:text-ink"}`}>
                {label}
              </button>
            ))}
            {isCashier ? (
              <span className="h-[52px] bg-panel2 rounded-full px-6 text-[18px] font-semibold inline-flex items-center">{myBranch?.name}</span>
            ) : (
            <select value={branchFilter} onChange={(e) => setBranchFilter(e.target.value)}
              className="h-[52px] bg-panel2 rounded-full px-6 text-[18px] font-medium outline-none cursor-pointer">
              <option value="all">كل الفروع والمصنع</option>
              {data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>)}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-5 sm:px-8 flex flex-col gap-4">
          {rows.slice(0, 60).map((i, idx) => {
            const exp = expiryLabel(i.expiresAt);
            const low = i.productId ? (totals.get(`${i.productId}:${i.branchId}`) ?? 0) < i.minStockQtyMilli : i.qtyMilli < i.minStockQtyMilli;
            const hero = idx === 0;
            const status = exp.text === "انتهت خلاص" ? "اعزلها وما تتباعش — سجّلها هالك"
              : exp.level === "danger" ? "بيّع أو حوّل دلوقتي"
              : exp.level === "warning" ? "قربت تنتهي" : low ? "تحت الحد الأدنى" : "سليم";
            return (
              <div key={i.id}
                className={`flex flex-col items-stretch gap-4 min-[560px]:flex-row min-[560px]:items-center min-[560px]:gap-5 rounded-[22px] px-5 min-[560px]:px-7 py-6 shrink-0 ${hero ? "bg-pinksoft ring-2 ring-accent/35" : "bg-panel2"}`}>
                <div className="flex-1 min-w-0">
                  <div className="text-[23px] font-bold leading-snug">{i.itemName}{i.isIngredient ? " (خامة)" : ""}</div>
                  <div className="facts compact in-row mt-4" style={{gridTemplateColumns:"repeat(auto-fit,minmax(min(145px,46%),1fr))"}}>
                    <div className="fact"><span>المكان</span><b>{i.branchName}</b></div>
                    <div className={`fact${exp.level === "danger" ? " danger" : ""}`}><span>الصلاحية</span><b>{exp.text}</b></div>
                    <div className="fact"><span>الحالة</span><b>{status}</b></div>
                    {!isCashier && <div className="fact"><span>قيمة التشغيلة</span><b>{egp(Math.round((i.qtyMilli / 1000) * i.unitCostPiasters))} ج</b></div>}
                    {!isCashier && <div className="fact"><span>تكلفة الوحدة</span><b>{egp(i.unitCostPiasters)} ج</b></div>}
                    {i.minStockQtyMilli > 0 && <div className="fact"><span>الحد الأدنى</span><b>{qtyLabel(i.minStockQtyMilli, i.isIngredient ? "WEIGHT" : i.sellBy)}</b></div>}
                  </div>
                </div>
                <div className="text-[30px] font-bold whitespace-nowrap shrink-0 text-accent">
                  {qtyLabel(i.qtyMilli, i.isIngredient ? "WEIGHT" : i.sellBy)}
                </div>
              </div>
            );
          })}
          {rows.length === 0 && (
            <div className="rounded-[22px] bg-panel2 px-7 py-8 text-[18px] text-grey">
              {isCashier ? "مفيش مخزون في فرعك هنا — اطلب تحويل من المصنع." : "مفيش مخزون هنا — اشتري خامات أو اعمل تحويل من المصنع."}
            </div>
          )}
          {rows.length > 60 && (
            <div className="text-[17px] text-grey px-2 pb-2">باين أقرب {ar(60)} تشغيلة من {ar(rows.length)} — صفّي بفرع عشان تشوف الباقي.</div>
          )}
        </div>

        <div className="shrink-0 grid grid-cols-2 min-[560px]:grid-cols-3 gap-2.5 sm:gap-4 px-5 sm:px-8 py-4 sm:py-6">
          {(isCashier ? [
            { label: "تشغيلات حية في فرعك", value: ar(data.inventory.length), sub: "الأقرب انتهاءً بيتباع الأول" },
            { label: "أصناف تحت الحد الأدنى", value: belowMin ? ar(belowMin) : "صفر", sub: belowMin ? "اطلب تحويل من المصنع" : "كله فوق الحد" },
            { label: "تشغيلات تنتهي قريب", value: expiring.length ? ar(expiring.length) : "صفر", sub: expiring.length ? "المنتهي يتعزل، واللي قرب يتباع أو يتحوّل" : "مفيش حاجة مستعجلة" },
          ] : [
            { label: "قيمة المخزون", value: `${egp(stockValue)} ج`, sub: `${ar(data.inventory.length)} تشغيلة حية بالتكلفة` },
            { label: "أصناف تحت الحد في الفروع", value: ar(belowMin), sub: belowMin ? "محتاجة تحويل أو إنتاج" : "كله فوق الحد" },
            { label: "تشغيلات تنتهي قريب", value: expiring.length ? ar(expiring.length) : "صفر", sub: expiring.length ? `أقربها ${[...expiring].sort((a, b) => String(a.expiresAt).localeCompare(String(b.expiresAt)))[0].itemName} في ${[...expiring].sort((a, b) => String(a.expiresAt).localeCompare(String(b.expiresAt)))[0].branchName} — المنتهي يتعزل` : "مفيش حاجة مستعجلة" },
          ]).map((t, i) => (
            <div key={t.label} className={`bg-panel2 rounded-[22px] px-4 sm:px-7 py-4 sm:py-6 min-w-0 ${i === 2 ? "col-span-2 min-[560px]:col-span-1" : ""}`}>
              <div className="text-[17px] text-grey">{t.label}</div>
              <div className="text-[clamp(19px,5vw,38px)] font-bold leading-tight mt-2 sm:mt-3 break-words">{t.value}</div>
              <div className="hidden sm:block text-[17px] text-grey mt-2">{t.sub}</div>
            </div>
          ))}
        </div>
      </Panel>

      <Panel className="min-h-0">
        <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-5 sm:px-8 pt-7 pb-7 flex flex-col gap-5">
          {data.user.role !== "CASHIER" && (<>
          <div>
            <h2 className="text-[28px] font-bold leading-snug">شراء خامات للمصنع</h2>
          </div>
          <BigField label="الخامة">
            <select value={ingredientId} onChange={(e) => setIngredientId(e.target.value)} className={`${bigInput} cursor-pointer`}>
              {ingredients.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </BigField>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <BigField label={`الكمية (${ingredient?.baseUnit === "LITER" ? "لتر" : ingredient?.baseUnit === "PIECE" ? "عدد" : "كجم"})`}>
              <input value={buyQty} onChange={(e) => setBuyQty(e.target.value)} inputMode="decimal" placeholder="٠" className={`${bigInput} text-[26px] font-bold`} />
            </BigField>
            <BigField label="سعر الوحدة (ج)">
              <input value={unitCost} onChange={(e) => setUnitCost(e.target.value)} inputMode="decimal" placeholder="٠" className={`${bigInput} text-[26px] font-bold`} />
            </BigField>
          </div>
          <BigField label="المورّد">
            <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className={`${bigInput} cursor-pointer`}>
              {data.suppliers.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </BigField>
          {(ingredient || buyTotal > 0) && (
            <div className="facts on-panel shrink-0">
              {ingredient && <div className="fact"><span>سعر {ingredient.name} في الوصفات</span><b>{egp(ingredient.costPiastersPerUnit)} ج</b></div>}
              {buyTotal > 0 && <div className="fact"><span>إجمالي الشراء</span><b>{egp(buyTotal)} ج</b></div>}
            </div>
          )}
          <button disabled={pending || !qtyOk(buyQty) || milliOf(buyQty) <= 0 || !moneyOk(unitCost) || piastersOf(unitCost) <= 0 || !supplierId || !ingredient}
            onClick={() => {
              const qtyMilli = milliOf(buyQty);
              const unitCostPiasters = piastersOf(unitCost);
              const amountPiasters = Math.round((qtyMilli / 1000) * unitCostPiasters);
              moneyGate("تسجيل شراء خامات", "purchase",
                { entityId: supplierId, amountPiasters,
                  payloadHash: managerApprovalHash("purchase.create", {
                    supplierId, branchId: factory.id,
                    lines: [{ ingredientId: ingredient!.id, qtyMilli,
                      unitCostPiasters, expiresAt: null }] }) }, "purchaseTotalPiasters",
                (stepToken, managerToken) => run(
                  () => purchaseAction({ supplierId, branchId: factory.id,
                    lines: [{ ingredientId: ingredient!.id, qtyMilli, unitCostPiasters }],
                    idempotencyKey: buyKey.key, stepUpToken: stepToken, managerToken }),
                  () => { setBuyQty(""); setUnitCost(""); buyKey.rotate(); }));
            }}
            className="h-[68px] rounded-[18px] bg-accent text-onaccent text-[21px] font-bold ds-press hover:bg-accentlight disabled:hover:bg-accent disabled:opacity-45 disabled:shadow-none shrink-0">
            {pending ? "بيسجّل…" : "سجّل الشراء"}
          </button>
          </>)}

          <div className="pt-3">
            <h2 className="text-[28px] font-bold leading-snug">{isCashier ? "تسجيل هالك" : "هالك وتسوية"}</h2>
            <div className="text-[17px] text-grey mt-2">{isCashier ? "الهالك لازم سبب، وبيتسجل في التدقيق" : "الهالك والتسوية لازم سبب، وبيتسجلوا في التدقيق"}</div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {([["waste", "تسجيل هالك"], ...(data.user.role === "CASHIER" ? [] : [["adjust", "تسوية جرد"]] as const)] as const).map(([k, label]) => (
              <button key={k} aria-pressed={form === k} onClick={() => { setForm(form === k ? null : k); setQty(""); setReason(""); }}
                className={`h-[60px] rounded-[18px] text-[19px] font-bold ${form === k ? "bg-pinksoft text-accent" : "bg-panel2 text-ink hover:bg-pinksoft"}`}>
                {label}
              </button>
            ))}
          </div>
          {form && (
            <>
              <BigField label="الفرع">
                <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className={`${bigInput} cursor-pointer`}>
                  {(data.user.branchId && data.user.role !== "OWNER" && data.user.role !== "ADMIN"
                    ? data.branches.filter((b) => b.id === data.user.branchId)
                    : data.branches).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </BigField>
              <BigField label="الصنف">
                <select value={productId} onChange={(e) => setProductId(e.target.value)} className={`${bigInput} cursor-pointer`}>
                  {data.products.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name} — باقي {qtyLabel(p.stockByBranch[branchId] ?? 0, p.sellBy)}</option>)}
                </select>
              </BigField>
              <BigField label={`الكمية (${product?.sellBy === "WEIGHT" ? "كجم" : "عدد"})${form === "adjust" ? " — موجب زيادة، سالب نقص" : ""}`}>
                <input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal" placeholder="٠" className={`${bigInput} text-[26px] font-bold`} />
              </BigField>
              <BigField label="السبب (إلزامي)">
                <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="بايت، مكسور، جرد…" className={bigInput} />
              </BigField>
              <button onClick={submitWasteAdjust} disabled={pending || wasteBusy || !(form === "adjust" ? qtyOk(qty.replace(/^\s*[-−]/, "")) : qtyOk(qty)) || milliOf(qty.replace(/^\s*[-−]/, "")) <= 0 || !reason}
                className="h-[64px] rounded-[18px] bg-panel2 text-accent text-[20px] font-bold hover:bg-pinksoft disabled:opacity-45 shrink-0">
                {pending ? "بيسجّل…" : form === "waste" ? "تسجيل الهالك" : "تنفيذ التسوية"}
              </button>
            </>
          )}

          {data.user.role !== "CASHIER" && data.purchases.length > 0 && (<>
          <div className="pt-3">
            <h2 className="text-[28px] font-bold leading-snug">مرتجع وإلغاء شراء</h2>
            <div className="text-[17px] font-semibold text-accent mt-2.5">البضاعة ترجع للمورد والمستحق يقل</div>
          </div>
          <BigField label="أمر الشراء">
            <select value={purchase?.id ?? ""} onChange={(e) => { setPurchaseId(e.target.value); setReturnQty({}); }}
              className={`${bigInput} cursor-pointer`}>
              {data.purchases.map((x) => (
                <option key={x.id} value={x.id}>{x.code} — {x.supplierName} — {egp(x.totalPiasters)} ج</option>
              ))}
            </select>
          </BigField>
          {purchase && (<>
            <div className="facts on-panel shrink-0">
              <div className="fact"><span>المورد</span><b data-no-i18n>{purchase.supplierName}</b></div>
              <div className="fact"><span>الإجمالي</span><b>{egp(purchase.totalPiasters)} ج</b></div>
              <div className="fact"><span>المرتجع قبل كده</span><b>{egp(purchase.returnedPiasters)} ج</b></div>
              <div className="fact"><span>الحالة</span><b>{purchase.status === "RETURNED" ? "مرتجع كامل" : "مستلم"}</b></div>
            </div>
            {purchase.lines.map((l) => (
              <div key={l.id} className="flex flex-col items-stretch gap-4 min-[560px]:flex-row min-[560px]:items-center min-[560px]:gap-5 rounded-[22px] bg-panel2 px-5 min-[560px]:px-7 py-6 shrink-0">
                <div className="flex-1 min-w-0">
                  <div className="text-[21px] font-bold leading-snug">{l.ingredientName}</div>
                  <div className="text-[17px] font-semibold text-accent mt-2.5">
                    اتشرى {qtyLabel(l.qtyMilli, "WEIGHT")} · اترجع {qtyLabel(l.returnedQtyMilli, "WEIGHT")}
                  </div>
                </div>
                <input value={returnQty[l.ingredientId] ?? ""} placeholder="٠" inputMode="decimal"
                  aria-label={`كمية مرتجع ${l.ingredientName}`}
                  onChange={(e) => setReturnQty({ ...returnQty, [l.ingredientId]: e.target.value })}
                  className="w-full min-[560px]:w-[150px] h-[60px] bg-panel rounded-[16px] px-4 text-center text-[22px] font-bold outline-none focus:ring-[3px] focus:ring-accentlight/40 placeholder:text-faint shrink-0" />
              </div>
            ))}
            <BigField label="سبب المرتجع">
              <input value={returnReason} onChange={(e) => setReturnReason(e.target.value)}
                placeholder="جودة، زيادة، غلطة طلب…" className={bigInput} />
            </BigField>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <button disabled={pending || !Object.values(returnQty).every((v) => qtyOkOrEmpty(v)) || !Object.values(returnQty).some((v) => milliOf(v) > 0)}
                onClick={() => setGate({ title: "تسجيل مرتجع شراء", action: "purchase",
                  binding: { entityId: purchase.id },
                  exec: (token) => run(() => purchaseReturnAction({ purchaseId: purchase.id,
                    lines: purchase.lines.filter((l) => milliOf(returnQty[l.ingredientId] ?? "") > 0)
                      .map((l) => ({ ingredientId: l.ingredientId,
                        qtyMilli: milliOf(returnQty[l.ingredientId]) })),
                    reason: returnReason || undefined, idempotencyKey: returnKey.key, stepUpToken: token }),
                    () => { returnKey.rotate(); setReturnQty({}); setReturnReason(""); }) })}
                className="h-[64px] rounded-[18px] bg-panel2 text-accent text-[20px] font-bold hover:bg-pinksoft disabled:opacity-45 shrink-0">
                سجّل المرتجع
              </button>
              <button disabled={pending || purchase.status === "RETURNED"}
                onClick={() => setGate({ title: "إلغاء شراء بالكامل", action: "purchase",
                  binding: { entityId: purchase.id },
                  exec: (token) => run(() => purchaseCancelAction(purchase.id,
                    returnReason || undefined, token),
                    () => { setReturnQty({}); setReturnReason(""); }) })}
                className="h-[64px] rounded-[18px] bg-panel2 text-danger text-[20px] font-bold disabled:opacity-45 shrink-0">
                إلغاء الشراء كله
              </button>
            </div>
          </>)}
          </>)}

          {isFactory && (<>
          <div className="pt-3">
            <h2 className="text-[28px] font-bold leading-snug">مصروف المصنع</h2>
          </div>
          <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-4">
            <BigField label="النوع">
              <select value={expCategory} onChange={(e) => setExpCategory(e.target.value)} className={`${bigInput} cursor-pointer`}>
                {["نقل", "صيانة", "تشغيل", "تغليف", "أخرى"].map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </BigField>
            <BigField label="المبلغ (ج)">
              <input value={expAmount} onChange={(e) => setExpAmount(e.target.value)} inputMode="numeric" placeholder="٠" className={`${bigInput} text-[26px] font-bold`} />
            </BigField>
          </div>
          <BigField label="ملحوظة">
            <input value={expNote} onChange={(e) => setExpNote(e.target.value)} placeholder="اتصرف في إيه؟" className={bigInput} />
          </BigField>
          <button disabled={pending || !moneyOk(expAmount) || piastersOf(expAmount) <= 0}
            onClick={() => {
              const amountPiasters = piastersOf(expAmount);
              moneyGate("تسجيل مصروف المصنع", "expense",
                { entityId: factory.id, amountPiasters,
                  payloadHash: managerApprovalHash("expense.create", {
                    branchId: factory.id, category: expCategory, amountPiasters,
                    note: expNote || null, method: "CASH" }) }, "expensePiasters",
                (stepToken, managerToken) => run(
                  () => expenseAction({ branchId: factory.id, category: expCategory, amountPiasters,
                    note: expNote || undefined, idempotencyKey: expKey.key,
                    stepUpToken: stepToken, managerToken }),
                  () => { setExpAmount(""); setExpNote(""); expKey.rotate(); }));
            }}
            className="h-[64px] rounded-[18px] bg-panel2 text-accent text-[20px] font-bold hover:bg-pinksoft disabled:opacity-45 shrink-0">
            {pending ? "بيسجّل…" : "سجّل مصروف المصنع"}
          </button>
          </>)}
        </div>
      </Panel>
  {gate && <PinGate title={gate.title} action={gate.action} manager={gate.manager}
      binding={gate.binding} onClose={() => setGate(null)}
      onToken={(tok) => { const g = gate; setGate(null); g.exec(tok); }} />}
    </div>
  );
}
