"use client";
/** الفروع والتحويلات — هيكلة ٨٠: كروت فروع قد بعض على قد رقمها،
 *  وتحويلات ومخزون صفوف هادية والزرار في الصف. الاعتماد والاستلام
 *  بيحرّكوا المخزون FEFO. */
import { useState } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, parseNum, pct, qtyLabel } from "@/lib/format";
import { Panel, PinGate, bigInputOnSoft as inputCls, daysLabel, useIdempotencyKey , ShowMore } from "./shared";
import { milliOf, qtyOk } from "./money-input";
import { transferApproveAction, transferCreateAction, transferReceiveAction, transferResolveDiffAction } from "@/app/actions";
import { useAction, type Notify } from "./use-action";

const STATUS: Record<string, { label: string; action?: string }> = {
  PENDING: { label: "مستني اعتمادك", action: "اعتمد" },
  IN_TRANSIT: { label: "في الطريق", action: "تأكيد الاستلام" },
  RECEIVED: { label: "اتستلم" },
  RECEIVED_DIFF: { label: "وصل بفرق" },
  CANCELLED: { label: "اتلغى" },
};
const ORDER: Record<string, number> = { PENDING: 0, IN_TRANSIT: 1, RECEIVED_DIFF: 2, RECEIVED: 3, CANCELLED: 4 };

export default function Branches({ data, notify }: { data: Snapshot; notify: Notify }) {
  const shops = data.branches.filter((b) => b.kind === "SHOP");
  const factory = data.branches.find((b) => b.kind === "FACTORY");
  const [formOpen, setFormOpen] = useState(false);
  const [approveId, setApproveId] = useState<string | null>(null);
  const [receiveId, setReceiveId] = useState<string | null>(null);
  const [from, setFrom] = useState(factory?.id ?? "");
  const [to, setTo] = useState(data.user.role === "CASHIER" && data.user.branchId ? data.user.branchId : shops[0]?.id ?? "");
  const [productId, setProductId] = useState(data.products.find((x) => x.active)?.id ?? "");
  const [qty, setQty] = useState("");
  const { pending, run } = useAction(notify);
  const transferKey = useIdempotencyKey();

  const isFactory = data.user.role === "FACTORY";
  const isCashier = data.user.role === "CASHIER";
  const myBranch = data.branches.find((b) => b.id === data.user.branchId);
  const privileged = data.user.role === "OWNER" || data.user.role === "ADMIN";
  const waiting = data.transfers.filter((t) => t.status === "IN_TRANSIT" || t.status === "PENDING").length;
  const transfers = [...data.transfers].sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9));
  const canAct = (t: (typeof transfers)[number]) =>
    (t.status === "PENDING" && privileged) ||
    (t.status === "IN_TRANSIT" && (privileged || t.toBranchId === data.user.branchId));
  const firstActionable = transfers.find(canAct)?.id;

  const stockMap = new Map<string, (typeof data.inventory)[number] & { ratio: number }>();
  for (const i of data.inventory.filter((x) => !x.isIngredient)) {
    const k = `${i.productId}:${i.branchId}`;
    const cur = stockMap.get(k);
    if (cur) cur.qtyMilli += i.qtyMilli;
    else stockMap.set(k, { ...i, ratio: 9 });
  }
  const stockRows = [...stockMap.values()]
    .map((i) => ({ ...i, ratio: i.minStockQtyMilli ? i.qtyMilli / i.minStockQtyMilli : 9 }))
    .sort((a, b) => a.ratio - b.ratio)
    .slice(0, 12);
  const belowMin = isCashier && data.user.branchId
    ? data.products.filter((p) => p.active && (p.stockByBranch[data.user.branchId!] ?? 0) < p.minStockQtyMilli).length
    : data.products.filter((p) => p.active).reduce((a, p) =>
      a + shops.filter((b) => (p.stockByBranch[b.id] ?? 0) < p.minStockQtyMilli).length, 0);
  const product = data.products.find((p) => p.id === productId);

  const requestTransfer = (branchId: string, pid: string | null) => {
    if (factory) setFrom(factory.id);
    // الكاشير يطلب لفرعه بس؛ ومخزون المصنع بيتحوّل لفرع، مش لنفسه
    setTo(isCashier && data.user.branchId ? data.user.branchId
      : branchId === factory?.id ? (shops[0]?.id ?? branchId) : branchId);
    if (pid) setProductId(pid);
    setFormOpen(true);
  };

  const fieldLabel = "block text-[16px] font-semibold text-grey mb-2";

  return (
    <div className="flex-1 min-h-0 overflow-y-auto scroll-thin pe-1 flex flex-col gap-5 pb-2">
      {/* ===== كارت لكل فرع — قد بعض، رقم البطل وسطر حقائق وشريط هدف ===== */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 items-stretch">
        {isCashier && myBranch ? (<>
          {(() => { const d = data.branchDay.find((x) => x.branchId === myBranch.id);
            const sales = d?.salesPiasters ?? 0;
            const pctOfTarget = myBranch.targetPiasters ? (sales / myBranch.targetPiasters) * 100 : 0;
            const shift = data.shifts.find((x) => x.branchId === myBranch.id && x.status === "OPEN" && x.userId === data.user.id);
            const arriving = data.transfers.filter((t) => t.toBranchId === myBranch.id && t.status === "IN_TRANSIT").length;
            const openCakes = data.cakes.filter((c) => c.status !== "DELIVERED" && c.status !== "CANCELLED").length;
            return (<>
            <Panel className="px-5 sm:px-6 py-5">
              <h2 className="text-[24px] font-bold leading-snug">{myBranch.name} — فرعك</h2>
              <div className="mt-3 flex items-baseline gap-2.5">
                <span className="text-[36px] font-bold leading-none">{egp(sales)}</span>
                <span className="text-[17px] text-grey font-semibold">ج مبيعات اليوم</span>
              </div>
              <p className="mt-2 text-[15px] font-semibold text-grey leading-relaxed">
                <b className="text-ink">{ar(d?.invoices ?? 0)}</b> فاتورة · هالك <b className="text-ink">{pct(d?.wastePct ?? 0, 1)}</b>
              </p>
              <div className="flex items-baseline justify-between gap-4 mt-4">
                <span className="text-[16px] font-semibold">من الهدف</span>
                <b className="text-[16px]">{pct(pctOfTarget)}</b>
              </div>
              <span className="mt-2 block h-[10px] rounded-full bg-panel2 overflow-hidden">
                <i className="block h-full rounded-full bg-accent" style={{ width: `${Math.min(100, Math.max(0, pctOfTarget))}%` }} />
              </span>
              <p className="mt-2 text-grey text-[15px] leading-relaxed">هدف اليوم {egp(myBranch.targetPiasters)} ج</p>
            </Panel>
            <Panel className="px-5 sm:px-6 py-5">
              <h2 className="text-[24px] font-bold leading-snug">في الطريق لفرعك</h2>
              <div className="mt-3 flex items-baseline gap-2.5">
                <span className="text-[36px] font-bold leading-none">{arriving ? ar(arriving) : "صفر"}</span>
                <span className="text-[17px] text-grey font-semibold">تحويل</span>
              </div>
              <p className="mt-2 text-grey text-[16px] leading-relaxed">
                {arriving ? "اتعتمد واتحرّك — أكّد الاستلام لما يوصل" : "مفيش تحويلات في الطريق دلوقتي"}
              </p>
            </Panel>
            <Panel className="px-5 sm:px-6 py-5">
              <h2 className="text-[24px] font-bold leading-snug">محتاج متابعة في فرعك</h2>
              <div className="mt-3 flex items-baseline gap-2.5">
                <span className="text-[36px] font-bold leading-none">{belowMin ? ar(belowMin) : "صفر"}</span>
                <span className="text-[17px] text-grey font-semibold">صنف تحت الحد</span>
              </div>
              <p className="mt-2 text-[15px] font-semibold text-grey leading-relaxed">
                طلب تورتة مفتوح <b className="text-ink">{ar(openCakes)}</b> · ورديتك <b className="text-ink">{shift ? "مفتوحة" : "مش مفتوحة"}</b>
              </p>
            </Panel>
            </>); })()}
        </>) : shops.map((b) => {
          const d = data.branchDay.find((x) => x.branchId === b.id);
          const sales = d?.salesPiasters ?? 0;
          const p = b.targetPiasters ? (sales / b.targetPiasters) * 100 : 0;
          const shift = data.shifts.find((s) => s.branchId === b.id && s.status === "OPEN");
          if (isFactory) {
            const below = data.products.filter((prod) => prod.active && (prod.stockByBranch[b.id] ?? 0) < prod.minStockQtyMilli).length;
            const openCakes = data.cakes.filter((c) => c.branchId === b.id && c.status !== "DELIVERED" && c.status !== "CANCELLED").length;
            const arriving = data.transfers.filter((t) => t.toBranchId === b.id && t.status === "IN_TRANSIT").length;
            return (
            <Panel key={b.id} className="px-5 sm:px-6 py-5">
              <h2 className="text-[24px] font-bold leading-snug">{b.name}</h2>
              <div className="mt-3 flex items-baseline gap-2.5">
                <span className="text-[36px] font-bold leading-none">{ar(below)}</span>
                <span className="text-[17px] text-grey font-semibold">صنف تحت الحد</span>
              </div>
              <p className="mt-2 text-[15px] font-semibold text-grey leading-relaxed">
                هالك الفرع <b className="text-ink">{pct(d?.wastePct ?? 0, 1)}</b> · طلب تورتة مفتوح <b className="text-ink">{ar(openCakes)}</b>
              </p>
              <div className="flex items-baseline justify-between gap-4 mt-4">
                <span className="text-[16px] font-semibold">حد الهالك</span>
                <b className="text-[16px]">{pct(data.wasteLimitBps / 100)}</b>
              </div>
              <span className="mt-2 block h-[10px] rounded-full bg-panel2 overflow-hidden">
                <i className={`block h-full rounded-full ${(d?.wastePct ?? 0) > data.wasteLimitBps / 100 ? "bg-danger" : "bg-accent"}`}
                  style={{ width: `${Math.min(100, Math.max(0, ((d?.wastePct ?? 0) / Math.max(0.1, data.wasteLimitBps / 100)) * 100))}%` }} />
              </span>
              <p className="mt-2 text-grey text-[15px] leading-relaxed">{below ? "اللي تحت الحد محتاج تحويل من المصنع" : "مفيش صنف تحت الحد في الفرع ده دلوقتي"}</p>
              <div className="mt-4 flex items-center justify-between gap-4 bg-panel2 rounded-[16px] px-4 py-3">
                <div className="min-w-0">
                  <div className="text-[18px] font-bold">في الطريق للفرع</div>
                  <p className="mt-0.5 text-grey text-[15px] leading-relaxed">
                    {arriving ? "تحويلات معتمدة لسه ما اتستلمتش" : "مفيش تحويلات في الطريق"}
                  </p>
                </div>
                <b className="text-[24px] font-bold leading-none shrink-0 whitespace-nowrap">{arriving ? ar(arriving) : "صفر"}</b>
              </div>
            </Panel>
            );
          }
          return (
            <Panel key={b.id} className="px-5 sm:px-6 py-5">
              <h2 className="text-[24px] font-bold leading-snug">{b.name}</h2>
              <div className="mt-3 flex items-baseline gap-2.5">
                <span className="text-[36px] font-bold leading-none">{egp(sales)}</span>
                <span className="text-[17px] text-grey font-semibold">ج مبيعات اليوم</span>
              </div>
              <p className="mt-2 text-[15px] font-semibold text-grey leading-relaxed">
                <b className="text-ink">{ar(d?.invoices ?? 0)}</b> فاتورة · هالك <b className="text-ink">{pct(d?.wastePct ?? 0, 1)}</b>
              </p>
              <div className="flex items-baseline justify-between gap-4 mt-4">
                <span className="text-[16px] font-semibold">من الهدف</span>
                <b className="text-[16px]">{pct(p)}</b>
              </div>
              <span className="mt-2 block h-[10px] rounded-full bg-panel2 overflow-hidden">
                <i className="block h-full rounded-full bg-accent" style={{ width: `${Math.min(100, Math.max(0, p))}%` }} />
              </span>
              <p className="mt-2 text-grey text-[15px] leading-relaxed">هدف اليوم {egp(b.targetPiasters)} ج</p>
              <div className="mt-4 flex items-center justify-between gap-4 bg-panel2 rounded-[16px] px-4 py-3">
                <div className="min-w-0">
                  <div className="text-[18px] font-bold">الدرج</div>
                  <p className="mt-0.5 text-grey text-[15px] leading-relaxed">
                    {shift ? `وردية مفتوحة · ${shift.userName}` : "مفيش وردية مفتوحة"}
                  </p>
                </div>
                <b className="text-[24px] font-bold leading-none shrink-0 whitespace-nowrap">{egp(d?.cashPiasters ?? 0)} ج</b>
              </div>
            </Panel>
          );
        })}
      </div>

      {/* ===== التحويلات والمخزون جنب بعض — صفوف والزرار في الصف ===== */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        <Panel className="px-5 sm:px-6 py-6">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-[24px] font-bold">تحويلات مستنية</h2>
            <button onClick={() => setFormOpen((v) => !v)}
              className="h-[48px] px-5 shrink-0 rounded-[14px] bg-pinksoft text-accent text-[16px] font-bold hover:bg-accent hover:text-onaccent">
              {isCashier ? "اطلب تحويل" : "تحويل جديد"}
            </button>
          </div>

          {formOpen && (
            <div className="mt-4 bg-panel2 rounded-[18px] px-5 py-5">
              <div className="text-[19px] font-bold pb-4">{isCashier ? "اطلب تحويل لفرعك" : "تحويل جديد"}</div>
              <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-3.5">
                <label className="block min-w-0">
                  <span className={fieldLabel}>من</span>
                  <select value={from} onChange={(e) => setFrom(e.target.value)} disabled={isFactory || isCashier} className={inputCls}>
                    {((isFactory || isCashier) && factory ? [factory] : data.branches).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </label>
                <label className="block min-w-0">
                  <span className={fieldLabel}>إلى</span>
                  <select value={to} onChange={(e) => setTo(e.target.value)} disabled={isCashier} className={inputCls}>
                    {(isCashier && myBranch ? [myBranch] : isFactory ? shops : data.branches).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </label>
                <label className="block min-w-0">
                  <span className={fieldLabel}>الصنف</span>
                  <select value={productId} onChange={(e) => setProductId(e.target.value)} className={inputCls}>
                    {data.products.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name} — باقي عند المصدر {qtyLabel(p.stockByBranch[from] ?? 0, p.sellBy)}</option>)}
                  </select>
                </label>
                <label className="block min-w-0">
                  <span className={fieldLabel}>الكمية ({product?.sellBy === "WEIGHT" ? "كجم" : "عدد"})</span>
                  <input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal" placeholder="٠" className={inputCls} />
                </label>
              </div>
              <div className="flex gap-3 pt-4">
                <button disabled={pending || !qtyOk(qty) || milliOf(qty) <= 0}
                  onClick={() => run(
                    () => transferCreateAction({
                      fromBranchId: from, toBranchId: to,
                      lines: [{ productId, qtyMilli: milliOf(qty) }], idempotencyKey: transferKey.key,
                    }),
                    () => { setFormOpen(false); setQty(""); transferKey.rotate(); },
                  )}
                  className="flex-1 h-[56px] bg-accent text-onaccent text-[18px] font-bold rounded-[16px] ds-press hover:bg-accentlight disabled:hover:bg-accent disabled:opacity-45 disabled:shadow-none">
                  {pending ? "بيعمل…" : isCashier ? "ابعت الطلب للمدير" : "إنشاء التحويل"}
                </button>
                <button onClick={() => setFormOpen(false)}
                  className="h-[56px] px-6 rounded-[16px] bg-panel text-[16px] font-bold text-grey hover:text-ink">إلغاء</button>
              </div>
            </div>
          )}

          <div className="mt-4 flex flex-col gap-2.5">
            {transfers.length === 0 && (
              <div className="bg-panel2 rounded-[16px] px-5 py-5">
                <div className="text-[20px] font-bold">مفيش تحويلات لسه</div>
                <p className="mt-1.5 text-grey text-[16px] leading-relaxed">اعمل أول تحويل من المصنع لفرع من زرار «تحويل جديد».</p>
              </div>
            )}
            <ShowMore initial={6}>{transfers.map((t) => {
              const base = STATUS[t.status] ?? STATUS.PENDING;
              const st = t.status === "PENDING" && !privileged
                ? { label: "مستني اعتماد المدير" } : base;
              const diffs = t.lines.filter((l) => l.receivedQtyMilli !== null && l.receivedQtyMilli !== l.qtyMilli);
              const primary = t.id === firstActionable;
              return (
                <div key={t.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 bg-panel2 rounded-[16px] px-4 py-3.5">
                  <div className="min-w-0 flex-1 basis-[240px]">
                    <div className={`text-[19px] font-bold leading-snug ${t.status === "RECEIVED_DIFF" ? "text-danger" : ""}`}>
                      {ar(t.code)} · {st.label}
                    </div>
                    <div className="mt-0.5 text-[15px] font-semibold text-grey leading-relaxed"><span data-no-i18n>{t.fromName} ← {t.toName}</span>{t.note ? <> — <span data-no-i18n>{t.note}</span></> : ""}</div>
                    <div className="mt-1 text-[15px] font-semibold text-grey leading-relaxed">
                      {t.lines.map((l, li) => (
                        <span key={li}>{li > 0 ? " · " : ""}{l.productName} <b className="text-ink">{qtyLabel(l.qtyMilli, l.sellBy)}</b></span>
                      ))}
                      {diffs.map((l, li) => (
                        <span key={`d${li}`} className="text-danger"> · ناقص — {l.productName} <b>{qtyLabel(Math.abs(l.qtyMilli - (l.receivedQtyMilli ?? 0)), l.sellBy)}</b></span>
                      ))}
                    </div>
                  </div>
                  {st.action && canAct(t) ? (
                    <button disabled={pending}
                      onClick={() => t.status === "PENDING" ? setApproveId(t.id) : setReceiveId(t.id)}
                      className={`min-h-[48px] px-5 rounded-[14px] text-[16px] font-bold disabled:opacity-45 shrink-0 whitespace-nowrap ${primary
                        ? "bg-accent text-onaccent ds-press hover:bg-accentlight"
                        : "bg-pinksoft text-accent hover:bg-accent hover:text-onaccent"}`}>
                      {st.action}
                    </button>
                  ) : t.status === "RECEIVED_DIFF" && ["OWNER","ADMIN"].includes(data.user.role) ? (
                    <button disabled={pending} onClick={() => run(() => transferResolveDiffAction(t.id))}
                      className="min-h-[48px] px-5 rounded-[14px] text-[16px] font-bold disabled:opacity-45 shrink-0 whitespace-nowrap bg-accent text-onaccent ds-press hover:bg-accentlight disabled:hover:bg-accent">
                      اقبل الفرق واقفل
                    </button>
                  ) : (
                    <span className="min-h-[48px] px-4 rounded-[14px] bg-panel inline-flex items-center text-center text-[15px] font-bold text-grey shrink-0">{st.label}</span>
                  )}
                </div>
              );
            })}</ShowMore>
          </div>
        </Panel>

        <Panel className="px-5 sm:px-6 py-6">
          <h2 className="text-[24px] font-bold">مخزون محتاج متابعة</h2>
          <div className="mt-4 flex flex-col gap-2.5">
            {stockRows.length === 0 && (
              <div className="bg-panel2 rounded-[16px] px-5 py-5">
                <div className="text-[20px] font-bold">المخزون فاضي</div>
                <p className="mt-1.5 text-grey text-[16px] leading-relaxed">اعمل تحويل من المصنع لفرع عشان الأصناف تظهر هنا.</p>
              </div>
            )}
            <ShowMore initial={8}>{stockRows.map((s, i) => {
              const exp = s.expiresAt ? new Date(s.expiresAt) : null;
              const days = exp ? Math.ceil((exp.getTime() - Date.now()) / 86400_000) : null;
              const nearMin = s.ratio < 1.1;
              const expiring = days !== null && days <= 1;
              return (
                <div key={s.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 bg-panel2 rounded-[16px] px-4 py-3.5">
                  <div className="min-w-0 flex-1 basis-[240px]">
                    <div className="text-[19px] font-bold leading-snug">
                      {s.itemName}{nearMin ? " — الأقرب للحد الأدنى" : expiring ? " — قرب ينتهي" : ""}
                    </div>
                    <div className="mt-0.5 text-[15px] font-semibold text-grey leading-relaxed">
                      {s.branchName} · باقي <b className="text-ink">{qtyLabel(s.qtyMilli, s.sellBy)}</b>
                      {" "}· الحد <b className="text-ink">{qtyLabel(s.minStockQtyMilli, s.sellBy)}</b>
                      {days !== null && <> · الصلاحية <b className={expiring ? "text-danger" : "text-ink"}>{days <= 0 ? "ينتهي الليلة" : days === 1 ? "ينتهي بكرة" : `بعد ${daysLabel(days)}`}</b></>}
                    </div>
                  </div>
                  <button onClick={() => requestTransfer(s.branchId, s.productId)}
                    className={`min-h-[48px] px-5 rounded-[14px] text-[16px] font-bold shrink-0 whitespace-nowrap ${i === 0
                      ? "bg-accent text-onaccent ds-press hover:bg-accentlight"
                      : "bg-pinksoft text-accent hover:bg-accent hover:text-onaccent"}`}>
                    {s.branchId === factory?.id ? "حوّل لفرع" : "اطلب تحويل"}
                  </button>
                </div>
              );
            })}</ShowMore>
          </div>
        </Panel>
      </div>
  {approveId && <PinGate title="اعتماد التحويل وتحريك البضاعة" action="transfer-approve" binding={{ entityId: approveId }}
      onClose={() => setApproveId(null)}
      onToken={(tok) => { const id = approveId; setApproveId(null); run(() => transferApproveAction(id, tok)); }} />}
  {receiveId && <PinGate title="تأكيد استلام التحويل" action="transfer-receive" binding={{ entityId: receiveId }}
      onClose={() => setReceiveId(null)}
      onToken={(tok) => { const id = receiveId; setReceiveId(null); run(() => transferReceiveAction(id, undefined, tok)); }} />}
    </div>
  );
}
