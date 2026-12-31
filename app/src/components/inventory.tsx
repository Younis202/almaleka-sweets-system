"use client";
/** المخزون والصلاحية — جدول تشغيلات FEFO (الأقرب انتهاءً الأول) بحالة
 *  واضحة، وشراء وهالك وتسوية ومرتجع أقسام منفصلة. */
import { useMemo, useState, type ReactNode } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, qtyLabel } from "@/lib/format";
import { PinGate, daysLabel, useIdempotencyKey } from "./shared";
import { PageHeader, Section, StatStrip, StatusBadge, DataTable, Tabs, Empty } from "./ui";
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
      setQty(""); setReason(""); wasteKey.rotate(); refresh();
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
      setQty(""); setReason(""); wasteKey.rotate(); refresh();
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

  const cols = isCashier
    ? ["الصنف", "الفرع", "باقي", "الحد الأدنى", "الصلاحية", "الحالة"]
    : ["الصنف", "الفرع", "باقي", "الحد الأدنى", "الصلاحية", "القيمة", "الحالة"];

  return (
    <div className="flex flex-col gap-3 pb-2">
      <PageHeader title="المخزون والصلاحية" sub={isCashier ? myBranch?.name : undefined} />
      <StatStrip items={isCashier ? [
        { label: "تشغيلات حية في فرعك", value: ar(data.inventory.length) },
        { label: "أصناف تحت الحد الأدنى", value: ar(belowMin), tone: belowMin ? "warn" : undefined },
        { label: "تشغيلات تنتهي قريب", value: ar(expiring.length), tone: expiring.length ? "danger" : undefined },
      ] : [
        { label: "قيمة المخزون", value: `${egp(stockValue)} ج` },
        { label: "تشغيلات حية", value: ar(data.inventory.length) },
        { label: "أصناف تحت الحد في الفروع", value: ar(belowMin), tone: belowMin ? "warn" : undefined },
        { label: "تشغيلات تنتهي قريب", value: ar(expiring.length), tone: expiring.length ? "danger" : undefined },
      ]} />

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-3 items-start">
        <Section title="التشغيلات" sub="الأقرب انتهاءً الأول — بيتباع أو يتحوّل قبل اللي بعده">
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
                <button disabled={pending || !qtyOk(buyQty) || milliOf(buyQty) <= 0 || !moneyOk(unitCost) || piastersOf(unitCost) <= 0 || !supplierId || !ingredient}
                  className="btn btn-primary btn-lg w-full"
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
                  }}>
                  {pending ? "بيسجّل…" : "سجّل الشراء"}
                </button>
              </div>
            </Section>
          )}

          <Section title={isCashier ? "تسجيل هالك" : "هالك وتسوية"}
            sub={isCashier ? "الهالك لازم سبب، وبيتسجل في التدقيق" : "الهالك والتسوية لازم سبب، وبيتسجلوا في التدقيق"}>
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
              <F label="الصنف">
                <select value={productId} onChange={(e) => setProductId(e.target.value)} className={inp}>
                  {data.products.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name} — باقي {qtyLabel(p.stockByBranch[branchId] ?? 0, p.sellBy)}</option>)}
                </select>
              </F>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <F label={`الكمية (${product?.sellBy === "WEIGHT" ? "كجم" : "عدد"})${form === "adjust" ? " — موجب زيادة، سالب نقص" : ""}`}>
                  <input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal" placeholder="٠" className={moneyInp} />
                </F>
                <F label="السبب (إلزامي)">
                  <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="بايت، مكسور، جرد…" className={inp} />
                </F>
              </div>
              <button onClick={submitWasteAdjust}
                disabled={pending || wasteBusy || !(form === "adjust" ? qtyOk(qty.replace(/^\s*[-−]/, "")) : qtyOk(qty)) || milliOf(qty.replace(/^\s*[-−]/, "")) <= 0 || !reason}
                className="btn btn-ghost btn-lg w-full">
                {pending ? "بيسجّل…" : form === "waste" ? "تسجيل الهالك" : "تنفيذ التسوية"}
              </button>
            </div>
          </Section>

          {data.user.role !== "CASHIER" && data.purchases.length > 0 && (
            <Section title="مرتجع وإلغاء شراء" sub="البضاعة ترجع للمورد والمستحق يقل"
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
                      <div className="fact"><span>الحالة</span><b>{purchase.status === "RETURNED" ? "مرتجع كامل" : "مستلم"}</b></div>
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
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <button disabled={pending || !Object.values(returnQty).every((v) => qtyOkOrEmpty(v)) || !Object.values(returnQty).some((v) => milliOf(v) > 0)}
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
                      <button disabled={pending || purchase.status === "RETURNED"}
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
                  <button disabled={pending || !moneyOk(expAmount) || piastersOf(expAmount) <= 0}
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

      {gate && <PinGate title={gate.title} action={gate.action} manager={gate.manager}
        binding={gate.binding} onClose={() => setGate(null)}
        onToken={(tok) => { const g = gate; setGate(null); g.exec(tok); }} />}
    </div>
  );
}
