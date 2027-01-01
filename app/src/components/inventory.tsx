"use client";
/** المخزون والصلاحية — جدول تشغيلات FEFO (الأقرب انتهاءً الأول) بحالة
 *  واضحة، وشراء وهالك وتسوية ومرتجع أقسام منفصلة. */
import { useMemo, useState, type ReactNode } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, qtyLabel } from "@/lib/format";
import { PinGate, daysLabel, useIdempotencyKey } from "./shared";
import { PageHeader, Section, StatStrip, StatusBadge, DataTable, Tabs, Empty, DatePicker } from "./ui";
import { milliOf, moneyOk, piastersOf, qtyOk, qtyOkOrEmpty } from "./money-input";
import { adjustAction, expenseAction, purchaseAction, purchaseCancelAction,
  purchaseReturnAction, wasteAction, countStartAction, countLineAction,
  countApproveAction, receivePurchaseOrderAction } from "@/app/actions";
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

export default function Inventory({ data, notify }: { data: Snapshot; notify: Notify }) {
  const shops = data.branches.filter((b) => b.kind === "SHOP");
  const factory = data.branches.find((b) => b.kind === "FACTORY")!;
  const isFactory = data.user.role === "FACTORY";
  const isCashier = data.user.role === "CASHIER";
  const myBranch = data.branches.find((b) => b.id === data.user.branchId);
  // المصنع يفتح على خاماته، والهالك والتسوية على فرعه هو بس.
  const [branchFilter, setBranchFilter] = useState(isFactory ? factory.id : isCashier && data.user.branchId ? data.user.branchId : "all");
  const [kind, setKind] = useState<"products" | "ingredients">(isFactory ? "ingredients" : "products");
  const [form, setForm] = useState<"waste" | "adjust">("waste");
  const [target, setTarget] = useState<"product" | "ingredient">(isFactory ? "ingredient" : "product");
  const [buyExpiry, setBuyExpiry] = useState("");
  const [buyLines, setBuyLines] = useState<{ingredientId:string;name:string;qtyMilli:number;unitCostPiasters:number;expiresAt?:string}[]>([]);
  const [visible, setVisible] = useState(9);
  const [showReturn, setShowReturn] = useState(false);
  const [showExp, setShowExp] = useState(false);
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
  const [countQty, setCountQty] = useState<Record<string, string>>({});
  const [countShown, setCountShown] = useState(40);
  const [countBusy, setCountBusy] = useState(false);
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
  const buyTotal = Math.round((milliOf(buyQty) * piastersOf(unitCost)) / 1000)
    + buyLines.reduce((a, l) => a + Math.round((l.qtyMilli * l.unitCostPiasters) / 1000), 0);

  const entityId = target === "ingredient" ? ingredientId : productId;
  const submitWasteAdjust = () => {
    const binding = { entityId };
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
    const r = await wasteAction({ branchId, ...(target === "ingredient" ? { ingredientId } : { productId }), qtyMilli, reason, stepUpToken, managerToken, idempotencyKey: wasteKey.key });
    setWasteBusy(false);
    if (r.ok) {
      notify(r.message ?? "اتسجل الهالك");
      setQty(""); setReason(""); wasteKey.rotate(); refresh();
    } else if (!managerToken && r.error.includes("فوق حد"))
      setGate({ title: "موافقة مدير على الهالك", action: "manager-approve", manager: true,
        binding: { entityId, payloadHash: managerApprovalHash("inventory.waste", {
          branchId, productId: target === "ingredient" ? null : productId,
          ingredientId: target === "ingredient" ? ingredientId : null, qtyMilli, reason }) },
        exec: (mt) => setGate({ title: "تسجيل الهالك", action: "waste-record",
          binding: { entityId }, exec: (tok) => void doWaste(tok, mt) }) });
    else notify(r.error, true);
  };
  const doAdjust = async (stepUpToken: string, managerToken?: string) => {
    const sign = /^\s*[-−]/.test(qty) ? -1 : 1;
    const qtyMilli = sign * milliOf(qty.replace(/^\s*[-−]/, ""));
    setWasteBusy(true);
    const r = await adjustAction({ branchId, ...(target === "ingredient" ? { ingredientId } : { productId }), deltaQtyMilli: qtyMilli, reason,
      stepUpToken, managerToken, idempotencyKey: wasteKey.key });
    setWasteBusy(false);
    if (r.ok) {
      notify(r.message ?? "اتعملت التسوية");
      setQty(""); setReason(""); wasteKey.rotate(); refresh();
    } else if (!managerToken && r.error.includes("فوق حد"))
      setGate({ title: "موافقة مدير على التسوية", action: "manager-approve", manager: true,
        binding: { entityId, payloadHash: managerApprovalHash("inventory.adjust", {
          branchId, productId: target === "ingredient" ? null : productId,
          ingredientId: target === "ingredient" ? ingredientId : null, deltaQtyMilli: qtyMilli, reason,
          unitCostPiasters: null, expiresAt: null }) },
        exec: (mt) => setGate({ title: "تنفيذ تسوية الجرد", action: "adjust",
          binding: { entityId }, exec: (tok) => void doAdjust(tok, mt) }) });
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

  // اعتماد الجرد: التسوية فوق حد الدور الخادم بيردها، فبنفتح بوابة
  // المدير ونعيد بنفس الجلسة (تسويات اترحلت قبلها بمفتاح عدم تكرار).
  const doCountApprove = async (managerToken?: string, stepUpToken?: string) => {
    const sessionId = data.countSession?.id;
    if (!sessionId) return;
    if (!stepUpToken) {
      setGate({ title: "اعتماد الجرد وترحيل التسويات", action: "count",
        binding: { entityId: sessionId },
        exec: (tok) => void doCountApprove(managerToken, tok) });
      return;
    }
    setCountBusy(true);
    const r = await countApproveAction({ sessionId, managerToken, stepUpToken });
    setCountBusy(false);
    if (r.ok) { notify(r.message ?? "اتعتمد الجرد"); refresh(); }
    else if (!managerToken && r.error.includes("فوق حد"))
      setGate({ title: "موافقة مدير على اعتماد الجرد", action: "manager-approve",
        manager: true,
        binding: { entityId: sessionId,
          payloadHash: managerApprovalHash("count.approve", { sessionId }) },
        exec: (mt) => void doCountApprove(mt, stepUpToken) });
    else notify(r.error, true);
  };

  const cols = isCashier
    ? ["الصنف", "الفرع", "باقي", "الحد الأدنى", "الصلاحية", "الحالة"]
    : ["الصنف", "الفرع", "باقي", "الحد الأدنى", "الصلاحية", "القيمة", "الحالة"];

  return (
    <div className="flex flex-col gap-3 pb-2">
      <PageHeader title="المخزون والصلاحية" sub={isCashier ? myBranch?.name : undefined} />
      <StatStrip items={isCashier ? [
        { label: "تشغيلات حية في فرعك", value: ar(data.inventory.length), sub: "على الرف دلوقتي" },
        { label: "أصناف تحت الحد الأدنى", value: ar(belowMin), sub: belowMin ? "محتاجة تحويل أو إنتاج" : "كله فوق الحد", tone: belowMin ? "warn" : undefined },
        { label: "تشغيلات تنتهي قريب", value: ar(expiring.length), sub: expiring.length ? "بيعها الأول" : "مفيش خطر صلاحية", tone: expiring.length ? "danger" : undefined },
      ] : [
        { label: "قيمة المخزون", value: `${egp(stockValue)} ج`, sub: "بسعر التكلفة" },
        { label: "تشغيلات حية", value: ar(data.inventory.length), sub: "في كل الفروع والمصنع" },
        { label: "أصناف تحت الحد في الفروع", value: ar(belowMin), sub: belowMin ? "محتاجة تحويل أو إنتاج" : "كله فوق الحد", tone: belowMin ? "warn" : undefined },
        { label: "تشغيلات تنتهي قريب", value: ar(expiring.length), sub: expiring.length ? "بيعها الأول" : "مفيش خطر صلاحية", tone: expiring.length ? "danger" : undefined },
      ]} />

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-3 items-start">
        <Section title="التشغيلات" sub="الأقرب انتهاءً الأول">
          <div className="flex flex-wrap items-center gap-3">
            {!isCashier && (
              <Tabs<"products" | "ingredients"> value={kind}
                onChange={(k) => { setKind(k); setVisible(9); }}
                options={[{ value: "products", label: "منتجات" }, { value: "ingredients", label: "خامات المصنع" }]} />
            )}
            {isCashier
              ? <span className="font-semibold">{myBranch?.name} — منتجات فرعك</span>
              : (
                <select value={branchFilter} aria-label="الفرع"
                  onChange={(e) => { setBranchFilter(e.target.value); setVisible(9); }}
                  className="ms-auto">
                  <option value="all">كل الفروع والمصنع</option>
                  {data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              )}
          </div>

          <div className="mt-3">
            <DataTable head={cols}
              empty={rows.length === 0
                ? (isCashier ? "مفيش مخزون في فرعك هنا — اطلب تحويل من المصنع." : "مفيش مخزون هنا — اشتري خامات أو اعمل تحويل من المصنع.")
                : undefined}>
              {rows.slice(0, visible).map((i) => {
                const exp = expiryLabel(i.expiresAt);
                const low = i.productId ? (totals.get(`${i.productId}:${i.branchId}`) ?? 0) < i.minStockQtyMilli : i.qtyMilli < i.minStockQtyMilli;
                const unit = i.isIngredient ? "WEIGHT" : i.sellBy;
                const status = exp.text === "انتهت خلاص"
                  ? { text: "اعزلها — ما تتباعش، سجّلها هالك", tone: "danger" as const }
                  : exp.level === "danger" ? { text: "بيّع أو حوّل دلوقتي", tone: "danger" as const }
                  : exp.level === "warning" ? { text: "قربت تنتهي", tone: "warn" as const }
                  : low ? { text: "تحت الحد الأدنى", tone: "warn" as const }
                  : { text: "سليم", tone: "muted" as const };
                return (
                  <tr key={i.id}>
                    <td className="font-bold">{i.itemName}{i.isIngredient ? <span className="text-sm text-grey font-semibold"> (خامة)</span> : null}</td>
                    <td className="whitespace-nowrap">{i.branchName}</td>
                    <td className={`whitespace-nowrap font-bold ${low ? "text-danger" : ""}`}>{qtyLabel(i.qtyMilli, unit)}</td>
                    <td className="whitespace-nowrap">{i.minStockQtyMilli > 0 ? qtyLabel(i.minStockQtyMilli, unit) : "—"}</td>
                    <td className={`whitespace-nowrap font-semibold ${exp.level === "danger" ? "text-danger" : exp.level === "warning" ? "text-warn" : ""}`}>{exp.text}</td>
                    {!isCashier && (
                      <td className="whitespace-nowrap">
                        {egp(Math.round((i.qtyMilli / 1000) * i.unitCostPiasters))} ج
                        <div className="text-sm text-grey">وحدة {egp(i.unitCostPiasters)} ج</div>
                      </td>
                    )}
                    <td><StatusBadge tone={status.tone}>{status.text}</StatusBadge></td>
                  </tr>
                );
              })}
            </DataTable>
            {rows.length > visible && (
              <button className="btn btn-ghost w-full mt-3" onClick={() => setVisible((v) => v + 20)}>
                شوف الباقي — لسه {ar(rows.length - visible)}
              </button>
            )}
          </div>
        </Section>

        <div className="flex flex-col gap-3">
          {data.user.role !== "CASHIER" && (
            <Section title="شراء خامات للمصنع">
              <div className="flex flex-col gap-4">
                <F label="الخامة">
                  <select value={ingredientId} onChange={(e) => setIngredientId(e.target.value)} className={inp}>
                    {ingredients.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </select>
                </F>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <F label={`الكمية (${ingredient?.baseUnit === "LITER" ? "لتر" : ingredient?.baseUnit === "PIECE" ? "عدد" : "كجم"})`}>
                    <input value={buyQty} onChange={(e) => setBuyQty(e.target.value)} inputMode="decimal" placeholder="٠" className={moneyInp} />
                  </F>
                  <F label="سعر الوحدة (ج)">
                    <input value={unitCost} onChange={(e) => setUnitCost(e.target.value)} inputMode="decimal" placeholder="٠" className={moneyInp} />
                  </F>
                </div>
                <F label="صلاحية الخامة (اختياري)">
                  <DatePicker value={buyExpiry} onChange={setBuyExpiry} allowEmpty
                    ariaLabel="صلاحية الخامة" />
                </F>
                <F label="المورّد">
                  <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className={inp}>
                    {data.suppliers.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </F>
                {(ingredient || buyTotal > 0) && (
                  <div className="facts compact">
                    {ingredient && <div className="fact"><span>سعر {ingredient.name} في الوصفات</span><b>{egp(ingredient.costPiastersPerUnit)} ج</b></div>}
                    {buyTotal > 0 && <div className="fact"><span>إجمالي الشراء</span><b>{egp(buyTotal)} ج</b></div>}
                  </div>
                )}
                {buyLines.length > 0 && (
                  <ul className="flex flex-col divide-y divide-hairline">
                    {buyLines.map((l, i) => (
                      <li key={i} className="flex items-center gap-2 py-2">
                        <span className="flex-1 min-w-0 font-semibold">{l.name}</span>
                        <span className="whitespace-nowrap">{qtyLabel(l.qtyMilli, "WEIGHT")}</span>
                        <span className="whitespace-nowrap font-bold">{egp(Math.round((l.qtyMilli * l.unitCostPiasters) / 1000))} ج</span>
                        <button className="btn btn-quiet btn-sm" aria-label={`شيل ${l.name}`}
                          onClick={() => setBuyLines(buyLines.filter((_, x) => x !== i))}>شيل</button>
                      </li>))}
                  </ul>)}
                <button disabled={!qtyOk(buyQty) || milliOf(buyQty) <= 0 || !moneyOk(unitCost) || piastersOf(unitCost) <= 0 || !ingredient} title={(!qtyOk(buyQty) || milliOf(buyQty) <= 0 || !moneyOk(unitCost) || piastersOf(unitCost) <= 0 || !ingredient) ? "كمّل البيانات المطلوبة الأول" : undefined}
                  className="btn btn-ghost btn-lg w-full"
                  onClick={() => {
                    setBuyLines([...buyLines, { ingredientId: ingredient!.id, name: ingredient!.name,
                      qtyMilli: milliOf(buyQty), unitCostPiasters: piastersOf(unitCost),
                      expiresAt: buyExpiry || undefined }]);
                    setBuyQty(""); setUnitCost(""); setBuyExpiry("");
                  }}>
                  ضيف خامة تانية لنفس الشراء
                </button>
                <button disabled={pending || !supplierId || (buyLines.length === 0 && (!qtyOk(buyQty) || milliOf(buyQty) <= 0 || !moneyOk(unitCost) || piastersOf(unitCost) <= 0 || !ingredient))} title={(pending || !supplierId || (buyLines.length === 0 && (!qtyOk(buyQty) || milliOf(buyQty) <= 0 || !moneyOk(unitCost) || piastersOf(unitCost) <= 0 || !ingredient))) ? "كمّل البيانات المطلوبة الأول" : undefined}
                  className="btn btn-primary btn-lg w-full"
                  onClick={() => {
                    const lines = [...buyLines.map(({ name: _n, ...l }) => l),
                      ...(milliOf(buyQty) > 0 && ingredient ? [{ ingredientId: ingredient.id,
                        qtyMilli: milliOf(buyQty), unitCostPiasters: piastersOf(unitCost),
                        expiresAt: buyExpiry || undefined }] : [])];
                    const amountPiasters = lines.reduce((a, l) =>
                      a + Math.round((l.qtyMilli * l.unitCostPiasters) / 1000), 0);
                    moneyGate("تسجيل شراء خامات", "purchase",
                      { entityId: supplierId, amountPiasters,
                        payloadHash: managerApprovalHash("purchase.create", {
                          supplierId, branchId: factory.id,
                          lines: lines.map((l) => ({ ...l, expiresAt: l.expiresAt ?? null }))
                            .sort((x, y) => x.ingredientId.localeCompare(y.ingredientId) || x.qtyMilli - y.qtyMilli) }) },
                      "purchaseTotalPiasters",
                      (stepToken, managerToken) => run(
                        () => purchaseAction({ supplierId, branchId: factory.id, lines,
                          idempotencyKey: buyKey.key, stepUpToken: stepToken, managerToken }),
                        () => { setBuyQty(""); setUnitCost(""); setBuyExpiry(""); setBuyLines([]); buyKey.rotate(); }));
                  }}>
                  {pending ? "بيسجّل…" : `سجّل الشراء${buyTotal > 0 ? ` — ${egp(buyTotal)} ج` : ""}`}
                </button>
              </div>
            </Section>
          )}

          <Section title={isCashier ? "تسجيل هالك" : "هالك وتسوية"}
>
            <div className="flex flex-col gap-4">
              {!isCashier && (
                <Tabs<"waste" | "adjust"> value={form}
                  onChange={(k) => { setForm(k); setQty(""); setReason(""); }}
                  options={[{ value: "waste", label: "تسجيل هالك" }, { value: "adjust", label: "تسوية جرد" }]} />
              )}
              <F label="الفرع">
                <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className={inp}>
                  {(data.user.branchId && data.user.role !== "OWNER" && data.user.role !== "ADMIN"
                    ? data.branches.filter((b) => b.id === data.user.branchId)
                    : data.branches).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </F>
              {!isCashier && (
                <Tabs<"product" | "ingredient"> value={target}
                  onChange={(k) => { setTarget(k); setQty(""); }}
                  options={[{ value: "product", label: "صنف جاهز" }, { value: "ingredient", label: "خامة واحدة" }]} />
              )}
              {target === "ingredient" && !isCashier ? (
                <F label="الخامة">
                  <select value={ingredientId} onChange={(e) => setIngredientId(e.target.value)} className={inp}>
                    {ingredients.map((l) => <option key={l.id} value={l.id}>{l.name} — باقي {qtyLabel(data.inventory.filter((i) => i.ingredientId === l.id && i.branchId === branchId).reduce((a, i) => a + i.qtyMilli, 0), "WEIGHT")}</option>)}
                  </select>
                </F>
              ) : (
                <F label="الصنف">
                  <select value={productId} onChange={(e) => setProductId(e.target.value)} className={inp}>
                    {data.products.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name} — باقي {qtyLabel(p.stockByBranch[branchId] ?? 0, p.sellBy)}</option>)}
                  </select>
                </F>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <F label={`الكمية (${target === "ingredient" ? (ingredient?.baseUnit === "LITER" ? "لتر" : ingredient?.baseUnit === "PIECE" ? "عدد" : "كجم") : product?.sellBy === "WEIGHT" ? "كجم" : "عدد"})${form === "adjust" ? " — موجب زيادة، سالب نقص" : ""}`}>
                  <input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal" placeholder="٠" className={moneyInp} />
                </F>
                <F label="السبب (إلزامي)">
                  <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="بايت، مكسور، جرد…" className={inp} />
                </F>
              </div>
              <button onClick={submitWasteAdjust}
                disabled={pending || wasteBusy || !(form === "adjust" ? qtyOk(qty.replace(/^\s*[-−]/, "")) : qtyOk(qty)) || milliOf(qty.replace(/^\s*[-−]/, "")) <= 0 || !reason} title={(pending || wasteBusy || !(form === "adjust" ? qtyOk(qty.replace(/^\s*[-−]/, "")) : qtyOk(qty)) || milliOf(qty.replace(/^\s*[-−]/, "")) <= 0 || !reason) ? "كمّل البيانات المطلوبة الأول" : undefined}
                className="btn btn-ghost btn-lg w-full">
                {pending ? "بيسجّل…" : form === "waste" ? "تسجيل الهالك" : "تنفيذ التسوية"}
              </button>
            </div>
          </Section>

          {data.user.role !== "CASHIER" && data.purchases.length > 0 && (
            <Section title="استلام ومرتجع وإلغاء شراء"
              actions={<button className="btn btn-ghost btn-sm" onClick={() => setShowReturn(!showReturn)}>{showReturn ? "اقفل" : "افتح"}</button>}>
              {!showReturn ? <Empty>أوامر شراء مسجلة: {ar(data.purchases.length)}</Empty> : (
                <div className="flex flex-col gap-4">
                  <F label="أمر الشراء">
                    <select value={purchase?.id ?? ""} onChange={(e) => { setPurchaseId(e.target.value); setReturnQty({}); }} className={inp}>
                      {data.purchases.map((x) => (
                        <option key={x.id} value={x.id}>{x.code} — {x.supplierName} — {egp(x.totalPiasters)} ج</option>
                      ))}
                    </select>
                  </F>
                  {purchase && (<>
                    <div className="facts compact">
                      <div className="fact"><span>المورد</span><b data-no-i18n>{purchase.supplierName}</b></div>
                      <div className="fact"><span>الإجمالي</span><b>{egp(purchase.totalPiasters)} ج</b></div>
                      <div className="fact"><span>المرتجع قبل كده</span><b>{egp(purchase.returnedPiasters)} ج</b></div>
                      <div className="fact"><span>الحالة</span><b>{purchase.status === "RETURNED" ? "مرتجع كامل" : purchase.status === "ORDERED" ? "مستني الاستلام" : purchase.status === "PARTIALLY_RECEIVED" ? "استلام جزئي" : "مستلم"}</b></div>
                    </div>
                    <DataTable head={["الخامة", "اتشرى", "اترجع", "كمية المرتجع"]}>
                      {purchase.lines.map((l) => (
                        <tr key={l.id}>
                          <td className="font-bold">{l.ingredientName}</td>
                          <td className="whitespace-nowrap">{qtyLabel(l.qtyMilli, "WEIGHT")}</td>
                          <td className="whitespace-nowrap">{qtyLabel(l.returnedQtyMilli, "WEIGHT")}</td>
                          <td>
                            <input value={returnQty[l.ingredientId] ?? ""} placeholder="٠" inputMode="decimal"
                              aria-label={`كمية مرتجع ${l.ingredientName}`}
                              onChange={(e) => setReturnQty({ ...returnQty, [l.ingredientId]: e.target.value })}
                              className="w-28 text-center text-lg font-bold" />
                          </td>
                        </tr>
                      ))}
                    </DataTable>
                    <F label="سبب المرتجع">
                      <input value={returnReason} onChange={(e) => setReturnReason(e.target.value)}
                        placeholder="جودة، زيادة، غلطة طلب…" className={inp} />
                    </F>
                    {(purchase.status === "ORDERED" || purchase.status === "PARTIALLY_RECEIVED") && (
                      <button disabled={pending} title={pending ? "بيتنفذ دلوقتي" : undefined}
                        className="btn btn-primary btn-lg w-full"
                        onClick={() => setGate({ title: "استلام طلب الشراء كله", action: "purchase",
                          binding: { entityId: purchase.id },
                          exec: (token) => run(() => receivePurchaseOrderAction({
                            purchaseId: purchase.id, idempotencyKey: returnKey.key, stepUpToken: token }),
                            () => returnKey.rotate()) })}>
                        استلم الطلب كله
                      </button>)}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <button disabled={pending || !Object.values(returnQty).every((v) => qtyOkOrEmpty(v)) || !Object.values(returnQty).some((v) => milliOf(v) > 0)} title={(pending || !Object.values(returnQty).every((v) => qtyOkOrEmpty(v)) || !Object.values(returnQty).some((v) => milliOf(v) > 0)) ? "كمّل البيانات المطلوبة الأول" : undefined}
                        className="btn btn-primary btn-lg"
                        onClick={() => setGate({ title: "تسجيل مرتجع شراء", action: "purchase",
                          binding: { entityId: purchase.id },
                          exec: (token) => run(() => purchaseReturnAction({ purchaseId: purchase.id,
                            lines: purchase.lines.filter((l) => milliOf(returnQty[l.ingredientId] ?? "") > 0)
                              .map((l) => ({ ingredientId: l.ingredientId,
                                qtyMilli: milliOf(returnQty[l.ingredientId]) })),
                            reason: returnReason || undefined, idempotencyKey: returnKey.key, stepUpToken: token }),
                            () => { returnKey.rotate(); setReturnQty({}); setReturnReason(""); }) })}>
                        سجّل المرتجع
                      </button>
                      <button disabled={pending || purchase.status === "RETURNED"} title={(pending || purchase.status === "RETURNED") ? "كمّل البيانات المطلوبة الأول" : undefined}
                        className="btn btn-danger btn-lg"
                        onClick={() => setGate({ title: "إلغاء شراء بالكامل", action: "purchase",
                          binding: { entityId: purchase.id },
                          exec: (token) => run(() => purchaseCancelAction(purchase.id,
                            returnReason || undefined, token),
                            () => { setReturnQty({}); setReturnReason(""); }) })}>
                        إلغاء الشراء كله
                      </button>
                    </div>
                  </>)}
                </div>
              )}
            </Section>
          )}

          {isFactory && (
            <Section title="مصروف المصنع"
              actions={<button className="btn btn-ghost btn-sm" onClick={() => setShowExp(!showExp)}>{showExp ? "اقفل" : "افتح"}</button>}>
              {!showExp ? <Empty>نقل، صيانة، تشغيل، تغليف…</Empty> : (
                <div className="flex flex-col gap-4">
                  <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-3">
                    <F label="النوع">
                      <select value={expCategory} onChange={(e) => setExpCategory(e.target.value)} className={inp}>
                        {["نقل", "صيانة", "تشغيل", "تغليف", "أخرى"].map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </F>
                    <F label="المبلغ (ج)">
                      <input value={expAmount} onChange={(e) => setExpAmount(e.target.value)} inputMode="numeric" placeholder="٠" className={moneyInp} />
                    </F>
                  </div>
                  <F label="ملحوظة">
                    <input value={expNote} onChange={(e) => setExpNote(e.target.value)} placeholder="اتصرف في إيه؟" className={inp} />
                  </F>
                  <button disabled={pending || !moneyOk(expAmount) || piastersOf(expAmount) <= 0} title={(pending || !moneyOk(expAmount) || piastersOf(expAmount) <= 0) ? "كمّل البيانات المطلوبة الأول" : undefined}
                    className="btn btn-ghost btn-lg w-full"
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
                    }}>
                    {pending ? "بيسجّل…" : "سجّل مصروف المصنع"}
                  </button>
                </div>
              )}
            </Section>
          )}
        </div>
      </div>

      <Section title="جرد أعمى"
        actions={!data.countSession ? (
          <button disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-primary btn-sm"
            onClick={() => setGate({ title: "بدء جلسة جرد أعمى", action: "count",
              binding: { entityId: branchId || factory.id },
              exec: (tok) => run(() => countStartAction({
                branchId: branchId || factory.id, stepUpToken: tok })) })}>
            ابدأ جلسة جرد</button>) : undefined}>
        {!data.countSession
          ? <Empty>مفيش جلسة جرد مفتوحة — العدّ أعمى من غير أرقام النظام.</Empty>
          : (<div className="flex flex-col gap-2">
              <p className="text-sm font-semibold">
                جلسة {ar(data.countSession.code)} · {data.countSession.status === "RECOUNT" ? "إعادة عدّ" : "مفتوحة"}
              </p>
              {data.countSession.lines.slice(0, countShown).map((l) => (
                <div key={l.id} className="flex flex-wrap items-center gap-2">
                  <span data-no-i18n className="flex-1 min-w-32 font-semibold">{l.name}</span>
                  <StatusBadge tone={l.status === "RECOUNT" ? "warn" : "muted"}>
                    {l.status === "RECOUNT" ? "إعادة عدّ" : l.countedQtyMilli !== null ? "اتعدّ" : "لسه"}
                  </StatusBadge>
                  <input value={countQty[l.id] ?? ""} inputMode="decimal"
                    aria-label={`عدّ ${l.name}`} placeholder="العدّ"
                    className="w-28 !min-h-11 text-center font-bold"
                    onChange={(e) => setCountQty({ ...countQty, [l.id]: e.target.value })} />
                  <button disabled={pending || !countQty[l.id]} className="btn btn-ghost btn-sm min-h-11"
                    title={!countQty[l.id] ? "اكتب العدّ الأول" : undefined}
                    onClick={() => run(() => countLineAction({
                      sessionId: data.countSession!.id, lineId: l.id,
                      countedQtyMilli: milliOf(countQty[l.id]),
                      recount: l.status === "RECOUNT" }))}>
                    سجّل</button>
                </div>))}
              {data.countSession.lines.length > countShown && (
                <button className="btn btn-ghost btn-sm self-start"
                  onClick={() => setCountShown((n) => n + 40)}>
                  شوف الباقي ({ar(data.countSession.lines.length - countShown)})</button>)}
              {(() => {
                const uncounted = data.countSession.lines
                  .filter((l) => l.countedQtyMilli === null).length;
                const recount = data.countSession.lines
                  .filter((l) => l.status === "RECOUNT").length;
                const blocked = recount > 0 ? `في ${ar(recount)} سطر مستني إعادة عدّ`
                  : uncounted > 0 ? `في ${ar(uncounted)} سطر ما اتعدّش` : "";
                return (
                  <button disabled={pending || countBusy || !!blocked}
                    title={blocked || undefined} className="btn btn-primary mt-2"
                    onClick={() => void doCountApprove()}>
                    {countBusy ? "بيعتمد…" : blocked
                      ? `اعتماد الجرد — ${blocked}` : "اعتماد الجرد وترحيل التسويات"}</button>);
              })()}
            </div>)}
      </Section>

      {gate && <PinGate title={gate.title} action={gate.action} manager={gate.manager}
        binding={gate.binding} onClose={() => setGate(null)}
        onToken={(tok) => { const g = gate; setGate(null); g.exec(tok); }} />}
    </div>
  );
}
