"use client";
/** المخزون والصلاحية — مخطط ١٠: تشغيلات الأقرب انتهاءً الأول صفوف كبيرة
 *  (الأقرب مارون، الكمية على الطرف)، شراء خامات، وهالك وتسوية بسبب. */
import { useMemo, useState } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, parseNum, qtyLabel } from "@/lib/format";
import { Panel, PinGate, bigInput } from "./shared";
import { adjustAction, expenseAction, purchaseAction, wasteAction } from "@/app/actions";
import { useAction, type Notify } from "./use-action";

const expiryLabel = (iso: string | null) => {
  if (!iso) return { text: "من غير تاريخ انتهاء", level: "ok" as const };
  const hours = (new Date(iso).getTime() - Date.now()) / 3600_000;
  if (hours <= 0) return { text: "انتهت خلاص", level: "danger" as const };
  if (hours <= 12) return { text: "تنتهي الليلة", level: "danger" as const };
  if (hours <= 36) return { text: "تنتهي بكرة", level: "warning" as const };
  return { text: `تنتهي بعد ${ar(Math.ceil(hours / 24))} أيام`, level: "ok" as const };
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
  const [productId, setProductId] = useState(data.products[0]?.id ?? "");
  const [qty, setQty] = useState("");
  const [buyQty, setBuyQty] = useState("");
  const [reason, setReason] = useState("");
  const [supplierId, setSupplierId] = useState(data.suppliers[0]?.id ?? "");
  const [ingredientId, setIngredientId] = useState(data.recipes[0]?.lines[0]?.ingredientId ?? "");
  const [unitCost, setUnitCost] = useState("");
  const [expCategory, setExpCategory] = useState("نقل");
  const [expAmount, setExpAmount] = useState("");
  const [expNote, setExpNote] = useState("");
  const { pending, run, refresh } = useAction(notify);
  const [wasteGate, setWasteGate] = useState<null | "step" | "manager" | "step2">(null);
  const [wasteManagerToken, setWasteManagerToken] = useState<string | undefined>(undefined);
  const [wasteBusy, setWasteBusy] = useState(false);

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
    ? data.products.filter((p) => (p.stockByBranch[data.user.branchId!] ?? 0) < p.minStockQtyMilli).length
    : data.products.reduce((a, p) =>
      a + shops.filter((b) => (p.stockByBranch[b.id] ?? 0) < p.minStockQtyMilli).length, 0);
  const stockValue = data.inventory.reduce((a, i) => a + Math.round((i.qtyMilli / 1000) * i.unitCostPiasters), 0);
  const totals = new Map<string, number>();
  for (const i of data.inventory) {
    if (i.productId) totals.set(`${i.productId}:${i.branchId}`, (totals.get(`${i.productId}:${i.branchId}`) ?? 0) + i.qtyMilli);
  }
  const ingredients = Array.from(new Map(
    data.recipes.flatMap((r) => r.lines.map((l) => [l.ingredientId, l])),
  ).values());
  const product = data.products.find((p) => p.id === productId);
  const ingredient = ingredients.find((l) => l.ingredientId === ingredientId);
  const buyTotal = Math.round(parseNum(buyQty) * parseNum(unitCost));

  const submitWasteAdjust = () => {
    if (form === "waste") { setWasteManagerToken(undefined); setWasteGate("step"); return; }
    const sign = /^\s*[-−]/.test(qty) ? -1 : 1;
    const qtyMilli = sign * Math.round(parseNum(qty) * 1000);
    run(
      () => adjustAction({ branchId, productId, deltaQtyMilli: qtyMilli, reason }),
      () => { setForm(null); setQty(""); setReason(""); },
    );
  };
  // الهالك برقمك السري دايمًا؛ ولو تكلفته فوق حد الكاشير الخادم بيرد،
  // فبنفتح بوابة المدير وبعدها رقمك تاني (التوكن الأول اتستهلك) ونعيد بنفس البيانات.
  const doWaste = async (stepUpToken: string, managerToken?: string) => {
    const qtyMilli = Math.round(parseNum(qty) * 1000);
    setWasteBusy(true);
    const r = await wasteAction({ branchId, productId, qtyMilli, reason, stepUpToken, managerToken });
    setWasteBusy(false);
    if (r.ok) {
      notify(r.message ?? "اتسجل الهالك");
      setForm(null); setQty(""); setReason(""); setWasteManagerToken(undefined); refresh();
    } else if (!managerToken && r.error.includes("فوق حد الكاشير")) setWasteGate("manager");
    else notify(r.error, true);
  };

  return (
    <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-5">
      <Panel className="min-h-0">
        <div className="px-8 pt-7 pb-5 shrink-0">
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

        <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-8 flex flex-col gap-4">
          {rows.slice(0, 60).map((i, idx) => {
            const exp = expiryLabel(i.expiresAt);
            const low = i.productId ? (totals.get(`${i.productId}:${i.branchId}`) ?? 0) < i.minStockQtyMilli : i.qtyMilli < i.minStockQtyMilli;
            const hero = idx === 0;
            const status = exp.text === "انتهت خلاص" ? "اعزلها وما تتباعش — سجّلها هالك"
              : exp.level === "danger" ? "بيّع أو حوّل دلوقتي"
              : exp.level === "warning" ? "قربت تنتهي" : low ? "تحت الحد الأدنى" : "سليم";
            return (
              <div key={i.id}
                className={`flex items-center gap-5 rounded-[22px] px-7 py-6 shrink-0 ${hero ? "bg-accent text-onaccent ds-elev-hero" : "bg-panel2"}`}>
                <div className="flex-1 min-w-0">
                  <div className="text-[23px] font-bold leading-snug">{i.itemName}{i.isIngredient ? " (خامة)" : ""}</div>
                  <div className={`facts compact mt-4 ${hero ? "on-accent" : "in-row"}`} style={{gridTemplateColumns:"repeat(auto-fit,minmax(145px,1fr))"}}>
                    <div className="fact"><span>المكان</span><b>{i.branchName}</b></div>
                    <div className={`fact${exp.level === "danger" ? " danger" : ""}`}><span>الصلاحية</span><b>{exp.text}</b></div>
                    <div className="fact"><span>الحالة</span><b>{status}</b></div>
                    {!isCashier && <div className="fact"><span>قيمة التشغيلة</span><b>{egp(Math.round((i.qtyMilli / 1000) * i.unitCostPiasters))} ج</b></div>}
                    {!isCashier && <div className="fact"><span>تكلفة الوحدة</span><b>{egp(i.unitCostPiasters)} ج</b></div>}
                    {i.minStockQtyMilli > 0 && <div className="fact"><span>الحد الأدنى</span><b>{qtyLabel(i.minStockQtyMilli, i.isIngredient ? "WEIGHT" : i.sellBy)}</b></div>}
                  </div>
                </div>
                <div className={`text-[30px] font-bold whitespace-nowrap shrink-0 ${hero ? "" : "text-accent"}`}>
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

        <div className="shrink-0 grid grid-cols-1 sm:grid-cols-3 gap-4 px-8 py-6">
          {(isCashier ? [
            { label: "تشغيلات حية في فرعك", value: ar(data.inventory.length), sub: "الأقرب انتهاءً بيتباع الأول" },
            { label: "أصناف تحت الحد الأدنى", value: belowMin ? ar(belowMin) : "صفر", sub: belowMin ? "اطلب تحويل من المصنع" : "كله فوق الحد" },
            { label: "تشغيلات تنتهي قريب", value: expiring.length ? ar(expiring.length) : "صفر", sub: expiring.length ? "المنتهي يتعزل، واللي قرب يتباع أو يتحوّل" : "مفيش حاجة مستعجلة" },
          ] : [
            { label: "قيمة المخزون", value: `${egp(stockValue)} ج`, sub: `${ar(data.inventory.length)} تشغيلة حية بالتكلفة` },
            { label: "أصناف تحت الحد في الفروع", value: ar(belowMin), sub: belowMin ? "محتاجة تحويل أو إنتاج" : "كله فوق الحد" },
            { label: "تشغيلات تنتهي قريب", value: expiring.length ? ar(expiring.length) : "صفر", sub: expiring.length ? `أقربها ${[...expiring].sort((a, b) => String(a.expiresAt).localeCompare(String(b.expiresAt)))[0].itemName} في ${[...expiring].sort((a, b) => String(a.expiresAt).localeCompare(String(b.expiresAt)))[0].branchName} — المنتهي يتعزل` : "مفيش حاجة مستعجلة" },
          ]).map((t) => (
            <div key={t.label} className="bg-panel2 rounded-[22px] px-7 py-6 min-w-0">
              <div className="text-[17px] text-grey">{t.label}</div>
              <div className="text-[38px] font-bold leading-tight mt-3 whitespace-nowrap">{t.value}</div>
              <div className="text-[17px] text-grey mt-2">{t.sub}</div>
            </div>
          ))}
        </div>
      </Panel>

      <Panel className="min-h-0">
        <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-8 pt-7 pb-7 flex flex-col gap-5">
          {data.user.role !== "CASHIER" && (<>
          <div>
            <h2 className="text-[28px] font-bold leading-snug">شراء خامات للمصنع</h2>
          </div>
          <BigField label="الخامة">
            <select value={ingredientId} onChange={(e) => setIngredientId(e.target.value)} className={`${bigInput} cursor-pointer`}>
              {ingredients.map((l) => <option key={l.ingredientId} value={l.ingredientId}>{l.name}</option>)}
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
              {data.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </BigField>
          <p className="text-[17px] text-grey leading-relaxed">
            {ingredient ? `سعر ${ingredient.name} الحالي في الوصفات ${egp(ingredient.costPiastersPerUnit)} ج` : ""}
            {buyTotal > 0 ? ` · إجمالي الشراء ${ar(buyTotal)} ج` : ""}
          </p>
          <button disabled={pending || !buyQty || !unitCost || !supplierId}
            onClick={() => run(
              () => purchaseAction({
                supplierId, branchId: factory.id,
                lines: [{ ingredientId, qtyMilli: Math.round(parseNum(buyQty) * 1000), unitCostPiasters: Math.round(parseNum(unitCost) * 100) }],
              }),
              () => { setBuyQty(""); setUnitCost(""); },
            )}
            className="h-[68px] rounded-[18px] bg-accent text-onaccent text-[21px] font-bold ds-press hover:bg-accentlight disabled:opacity-45 disabled:shadow-none shrink-0">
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
                  {data.products.map((p) => <option key={p.id} value={p.id}>{p.name} — باقي {qtyLabel(p.stockByBranch[branchId] ?? 0, p.sellBy)}</option>)}
                </select>
              </BigField>
              <BigField label={`الكمية (${product?.sellBy === "WEIGHT" ? "كجم" : "عدد"})${form === "adjust" ? " — موجب زيادة، سالب نقص" : ""}`}>
                <input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal" placeholder="٠" className={`${bigInput} text-[26px] font-bold`} />
              </BigField>
              <BigField label="السبب (إلزامي)">
                <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="بايت، مكسور، جرد…" className={bigInput} />
              </BigField>
              <button onClick={submitWasteAdjust} disabled={pending || wasteBusy || !qty || !reason}
                className="h-[64px] rounded-[18px] bg-panel2 text-accent text-[20px] font-bold hover:bg-pinksoft disabled:opacity-45 shrink-0">
                {pending ? "بيسجّل…" : form === "waste" ? "تسجيل الهالك" : "تنفيذ التسوية"}
              </button>
            </>
          )}

          {isFactory && (<>
          <div className="pt-3">
            <h2 className="text-[28px] font-bold leading-snug">مصروف المصنع</h2>
          </div>
          <div className="grid grid-cols-2 gap-4">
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
          <button disabled={pending || !expAmount}
            onClick={() => run(
              () => expenseAction({ branchId: factory.id, category: expCategory, amountPiasters: Math.round(parseNum(expAmount) * 100), note: expNote || undefined }),
              () => { setExpAmount(""); setExpNote(""); },
            )}
            className="h-[64px] rounded-[18px] bg-panel2 text-accent text-[20px] font-bold hover:bg-pinksoft disabled:opacity-45 shrink-0">
            {pending ? "بيسجّل…" : "سجّل مصروف المصنع"}
          </button>
          </>)}
        </div>
      </Panel>
  {(wasteGate === "step" || wasteGate === "step2") && <PinGate title="تسجيل الهالك" action="waste-record"
      onClose={() => setWasteGate(null)}
      onToken={(tok) => { const mgr = wasteGate === "step2" ? wasteManagerToken : undefined; setWasteGate(null); void doWaste(tok, mgr); }} />}
  {wasteGate === "manager" && <PinGate manager title="موافقة مدير على الهالك" action="manager-approve"
      onClose={() => setWasteGate(null)}
      onToken={(tok) => { setWasteManagerToken(tok); setWasteGate("step2"); }} />}
    </div>
  );
}
