"use client";
/** الفروع والتحويلات — بطاقة قرار لكل فرع على المخطط، تحويلات مستنية
 *  صفوف قرار، ومخزون محتاج متابعة. الاعتماد والاستلام بيحرّكوا المخزون FEFO. */
import { useState } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, parseNum, pct, qtyLabel } from "@/lib/format";
import { Panel } from "./shared";
import { transferApproveAction, transferCreateAction, transferReceiveAction } from "@/app/actions";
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
  const [from, setFrom] = useState(factory?.id ?? "");
  const [to, setTo] = useState(shops[0]?.id ?? "");
  const [productId, setProductId] = useState(data.products[0]?.id ?? "");
  const [qty, setQty] = useState("");
  const { pending, run } = useAction(notify);

  const waiting = data.transfers.filter((t) => t.status === "IN_TRANSIT" || t.status === "PENDING").length;
  const transfers = [...data.transfers].sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9));
  const firstActionable = transfers.find((t) => STATUS[t.status]?.action)?.id;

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
  const belowMin = data.products.reduce((a, p) =>
    a + shops.filter((b) => (p.stockByBranch[b.id] ?? 0) < p.minStockQtyMilli).length, 0);
  const product = data.products.find((p) => p.id === productId);

  const requestTransfer = (branchId: string, pid: string | null) => {
    if (factory) setFrom(factory.id);
    setTo(branchId);
    if (pid) setProductId(pid);
    setFormOpen(true);
  };

  const inputCls = "w-full h-[60px] bg-panel rounded-[16px] px-5 text-[18px] font-medium outline-none focus:ring-[3px] focus:ring-accentlight/50 placeholder:text-faint";
  const fieldLabel = "block text-[17px] font-semibold text-grey mb-3";

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-5">
      {/* ===== بطاقة لكل فرع ===== */}
      <div className="shrink-0 grid grid-cols-3 gap-5">
        {shops.map((b) => {
          const d = data.branchDay.find((x) => x.branchId === b.id);
          const sales = d?.salesPiasters ?? 0;
          const p = b.targetPiasters ? (sales / b.targetPiasters) * 100 : 0;
          const shift = data.shifts.find((s) => s.branchId === b.id && s.status === "OPEN");
          return (
            <Panel key={b.id} className="px-8 py-7">
              <h2 className="text-[28px] font-bold leading-snug">{b.name}</h2>
              <div className="mt-4 text-[56px] font-bold leading-none">{egp(sales)} <span className="text-[22px] text-grey">ج</span></div>
              <p className="mt-3 text-grey text-[17px] leading-relaxed">
                مبيعات اليوم · {ar(d?.invoices ?? 0)} فاتورة · هالك {pct(d?.wastePct ?? 0, 1)}
              </p>
              <div className="flex items-baseline justify-between gap-4 mt-6">
                <span className="text-[18px] font-semibold">من الهدف</span>
                <b className="text-[18px]">{pct(p)}</b>
              </div>
              <span className="mt-3 block h-[14px] rounded-full bg-panel2 overflow-hidden">
                <i className="block h-full rounded-full bg-accent" style={{ width: `${Math.min(100, Math.max(0, p))}%` }} />
              </span>
              <p className="mt-2.5 text-grey text-[16px] leading-relaxed">هدف اليوم {egp(b.targetPiasters)} ج</p>
              <div className="mt-5 flex items-center justify-between gap-5 bg-panel2 rounded-[22px] px-7 py-5">
                <div className="min-w-0">
                  <div className="text-[21px] font-bold">الدرج</div>
                  <p className="mt-2 text-grey text-[16px] leading-relaxed">
                    {shift ? `وردية مفتوحة · ${shift.userName}` : "مفيش وردية مفتوحة"}
                  </p>
                </div>
                <b className="text-[30px] font-bold leading-none text-grey shrink-0 whitespace-nowrap">{egp(d?.cashPiasters ?? 0)} ج</b>
              </div>
            </Panel>
          );
        })}
      </div>

      <div className="flex-1 min-h-0 grid grid-cols-2 gap-5">
        {/* ===== تحويلات مستنية: صفوف قرار ===== */}
        <Panel>
          <div className="flex items-center justify-between gap-4 px-8 pt-7 pb-4 shrink-0">
            <div>
              <h2 className="text-[26px] font-bold">تحويلات مستنية</h2>
              <p className="mt-2 text-grey text-[16px] leading-relaxed">
                {waiting ? `${ar(waiting)} تحويل لسه ما وصلش — الاعتماد والفرق باينين` : "مفيش تحويلات مستنية دلوقتي"}
              </p>
            </div>
            <button onClick={() => setFormOpen((v) => !v)}
              className="h-[52px] px-6 shrink-0 rounded-[16px] bg-pinksoft text-accent text-[17px] font-bold hover:bg-accent hover:text-onaccent">
              تحويل جديد
            </button>
          </div>

          {formOpen && (
            <div className="shrink-0 mx-8 mb-5 bg-panel2 rounded-[24px] px-7 py-6">
              <div className="text-[20px] font-bold pb-5">تحويل جديد</div>
              <div className="grid grid-cols-2 gap-4">
                <label className="block min-w-0">
                  <span className={fieldLabel}>من</span>
                  <select value={from} onChange={(e) => setFrom(e.target.value)} className={inputCls}>
                    {data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </label>
                <label className="block min-w-0">
                  <span className={fieldLabel}>إلى</span>
                  <select value={to} onChange={(e) => setTo(e.target.value)} className={inputCls}>
                    {data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </label>
                <label className="block min-w-0">
                  <span className={fieldLabel}>الصنف</span>
                  <select value={productId} onChange={(e) => setProductId(e.target.value)} className={inputCls}>
                    {data.products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
                <label className="block min-w-0">
                  <span className={fieldLabel}>الكمية ({product?.sellBy === "WEIGHT" ? "كجم" : "عدد"})</span>
                  <input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal" placeholder="٠" className={inputCls} />
                </label>
              </div>
              <div className="flex gap-3 pt-5">
                <button disabled={pending || !qty}
                  onClick={() => run(
                    () => transferCreateAction({
                      fromBranchId: from, toBranchId: to,
                      lines: [{ productId, qtyMilli: Math.round(parseNum(qty) * 1000) }],
                    }),
                    () => { setFormOpen(false); setQty(""); },
                  )}
                  className="flex-1 h-[60px] bg-accent text-onaccent text-[19px] font-bold rounded-[16px] shadow-[0_3px_0_rgb(62_18_32)] hover:bg-accentlight disabled:opacity-45 disabled:shadow-none">
                  {pending ? "بيعمل…" : "إنشاء التحويل"}
                </button>
                <button onClick={() => setFormOpen(false)}
                  className="h-[60px] px-7 rounded-[16px] bg-panel text-[17px] font-bold text-grey hover:text-ink">إلغاء</button>
              </div>
            </div>
          )}

          <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-8 pb-7 space-y-3.5">
            {transfers.length === 0 && (
              <div className="bg-panel2 rounded-[22px] px-7 py-6">
                <div className="text-[21px] font-bold">مفيش تحويلات لسه</div>
                <p className="mt-2.5 text-grey text-[17px] leading-relaxed">اعمل أول تحويل من المصنع لفرع من زرار «تحويل جديد».</p>
              </div>
            )}
            {transfers.map((t) => {
              const st = STATUS[t.status] ?? STATUS.PENDING;
              const diffs = t.lines.filter((l) => l.receivedQtyMilli !== null && l.receivedQtyMilli !== l.qtyMilli);
              const primary = t.id === firstActionable;
              return (
                <div key={t.id} className="flex items-center justify-between gap-5 bg-panel2 rounded-[22px] px-7 py-6">
                  <div className="min-w-0">
                    <div className={`text-[22px] font-bold leading-snug ${t.status === "RECEIVED_DIFF" ? "text-danger" : ""}`}>
                      {ar(t.code)} · {st.label}
                    </div>
                    <p className="mt-2.5 text-grey text-[17px] leading-relaxed">
                      {t.fromName} ← {t.toName}
                      {" · "}{t.lines.map((l) => `${l.productName} ${qtyLabel(l.qtyMilli, l.sellBy)}`).join(" · ")}
                      {diffs.length > 0 && (
                        <span className="text-danger font-semibold">
                          {" · "}{diffs.map((l) => `ناقص ${qtyLabel(Math.abs(l.qtyMilli - (l.receivedQtyMilli ?? 0)), l.sellBy)} ${l.productName}`).join(" · ")}
                        </span>
                      )}
                      {t.note ? ` · ${t.note}` : ""}
                    </p>
                  </div>
                  {st.action ? (
                    <button disabled={pending}
                      onClick={() => run(() => t.status === "PENDING" ? transferApproveAction(t.id) : transferReceiveAction(t.id))}
                      className={`h-[56px] px-7 shrink-0 rounded-[16px] text-[18px] font-bold disabled:opacity-45 ${primary
                        ? "bg-accent text-onaccent shadow-[0_3px_0_rgb(62_18_32)] hover:bg-accentlight"
                        : "bg-pinksoft text-accent hover:bg-accent hover:text-onaccent"}`}>
                      {st.action}
                    </button>
                  ) : t.status === "RECEIVED_DIFF" ? (
                    <span className="h-[56px] px-6 shrink-0 rounded-[16px] bg-panel inline-flex items-center text-[17px] font-bold text-danger">راجع الفرق</span>
                  ) : (
                    <span className="h-[56px] px-6 shrink-0 rounded-[16px] bg-panel inline-flex items-center text-[17px] font-bold text-grey">{st.label}</span>
                  )}
                </div>
              );
            })}
          </div>
        </Panel>

        {/* ===== مخزون محتاج متابعة ===== */}
        <Panel>
          <div className="px-8 pt-7 pb-4 shrink-0">
            <h2 className="text-[26px] font-bold">مخزون محتاج متابعة</h2>
            <p className="mt-2 text-grey text-[16px] leading-relaxed">
              الأقرب للحد الأدنى الأول{belowMin ? ` · ${ar(belowMin)} صنف تحت الحد في الفروع` : ""} — اللي قرب يخلص بيطلب تحويل
            </p>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-8 pb-7 space-y-3.5">
            {stockRows.length === 0 && (
              <div className="bg-panel2 rounded-[22px] px-7 py-6">
                <div className="text-[21px] font-bold">المخزون فاضي</div>
                <p className="mt-2.5 text-grey text-[17px] leading-relaxed">اعمل تحويل من المصنع لفرع عشان الأصناف تظهر هنا.</p>
              </div>
            )}
            {stockRows.map((s, i) => {
              const exp = s.expiresAt ? new Date(s.expiresAt) : null;
              const days = exp ? Math.ceil((exp.getTime() - Date.now()) / 86400_000) : null;
              const nearMin = s.ratio < 1.1;
              const expiring = days !== null && days <= 1;
              return (
                <div key={s.id} className="flex items-center justify-between gap-5 bg-panel2 rounded-[22px] px-7 py-6">
                  <div className="min-w-0">
                    <div className="text-[22px] font-bold leading-snug">
                      {s.itemName}{nearMin ? " — الأقرب للحد الأدنى" : expiring ? " — قرب ينتهي" : ""}
                    </div>
                    <p className="mt-2.5 text-grey text-[17px] leading-relaxed">
                      {s.branchName} · باقي {qtyLabel(s.qtyMilli, s.sellBy)} · الحد {qtyLabel(s.minStockQtyMilli, s.sellBy)}
                      {days !== null && (
                        <span className={expiring ? "text-danger font-semibold" : ""}>
                          {" · "}{days <= 0 ? "ينتهي الليلة" : days === 1 ? "ينتهي بكرة" : `ينتهي بعد ${ar(days)} أيام`}
                        </span>
                      )}
                    </p>
                  </div>
                  <button onClick={() => requestTransfer(s.branchId, s.productId)}
                    className={`h-[56px] px-7 shrink-0 rounded-[16px] text-[18px] font-bold ${i === 0
                      ? "bg-accent text-onaccent shadow-[0_3px_0_rgb(62_18_32)] hover:bg-accentlight"
                      : "bg-pinksoft text-accent hover:bg-accent hover:text-onaccent"}`}>
                    اطلب تحويل
                  </button>
                </div>
              );
            })}
          </div>
        </Panel>
      </div>
    </div>
  );
}
