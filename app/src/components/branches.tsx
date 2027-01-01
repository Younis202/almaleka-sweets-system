"use client";
/** الفروع والتحويلات — كارت لكل فرع بأرقام في بلاطات، وكل تحويل جدول
 *  أصناف (مبعوت/واصل/فرق) بزرار رئيسي واحد، ومخزون جدول. الاعتماد
 *  والاستلام بيحرّكوا المخزون FEFO. */
import { useState } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, pct, qtyLabel } from "@/lib/format";
import { PinGate, daysLabel, useIdempotencyKey } from "./shared";
import { milliOf, qtyOk } from "./money-input";
import { transferApproveAction, transferCreateAction, transferReceiveAction, transferResolveDiffAction } from "@/app/actions";
import { useAction, type Notify } from "./use-action";
import { DataTable, Empty, PageHeader, Section, StatusBadge } from "./ui";

const STATUS: Record<string, { label: string; action?: string;
  tone: "muted" | "danger" | "warn" | "success" | "info" }> = {
  PENDING: { label: "مستني اعتمادك", action: "اعتمد", tone: "warn" },
  IN_TRANSIT: { label: "في الطريق", action: "تأكيد الاستلام", tone: "info" },
  RECEIVED: { label: "اتستلم", tone: "success" },
  RECEIVED_DIFF: { label: "وصل بفرق", tone: "danger" },
  CANCELLED: { label: "اتلغى", tone: "muted" },
};
const ORDER: Record<string, number> = { PENDING: 0, IN_TRANSIT: 1, RECEIVED_DIFF: 2, RECEIVED: 3, CANCELLED: 4 };

function Fact({ label, value, danger = false }: { label: string; value: string; danger?: boolean }) {
  return <div className={`fact${danger ? " danger" : ""}`}><span>{label}</span><b>{value}</b></div>;
}
function TargetBar({ label, value, over = false }: { label: string; value: number; over?: boolean }) {
  return (
    <div className="mt-4">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-sm font-semibold text-grey">{label}</span>
        <b>{pct(value)}</b>
      </div>
      <span className="mt-1.5 block h-2 rounded-full bg-panel2 overflow-hidden">
        <i className={`block h-full rounded-full ${over ? "bg-danger" : "bg-success"}`}
          style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
      </span>
    </div>
  );
}

export default function Branches({ data, notify }: { data: Snapshot; notify: Notify }) {
  const shops = data.branches.filter((b) => b.kind === "SHOP");
  const factory = data.branches.find((b) => b.kind === "FACTORY");
  const [formOpen, setFormOpen] = useState(false);
  const [approveId, setApproveId] = useState<string | null>(null);
  const [receiveId, setReceiveId] = useState<string | null>(null);
  const [resolveDiffId, setResolveDiffId] = useState<string | null>(null);
  const [allTransfers, setAllTransfers] = useState(false);
  const [allStock, setAllStock] = useState(false);
  const [from, setFrom] = useState(factory?.id ?? "");
  const [to, setTo] = useState(data.user.role === "CASHIER" && data.user.branchId ? data.user.branchId : shops[0]?.id ?? "");
  // إرسال صباحي متعدد السطور: تحويل واحد بأصناف كتير لفرع واحد
  const [lines, setLines] = useState<{ productId: string; qty: string }[]>(
    [{ productId: data.products.find((x) => x.active)?.id ?? "", qty: "" }]);
  const { pending, run } = useAction(notify);
  const transferKey = useIdempotencyKey();

  const isFactory = data.user.role === "FACTORY";
  const isCashier = data.user.role === "CASHIER";
  const myBranch = data.branches.find((b) => b.id === data.user.branchId);
  const privileged = data.user.role === "OWNER" || data.user.role === "ADMIN";
  const waiting = data.transfers.filter((t) => t.status === "IN_TRANSIT" || t.status === "PENDING").length;
  const transfers = [...data.transfers].sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9));
  const transfersShown = allTransfers ? transfers : transfers.slice(0, 4);
  const canAct = (t: (typeof transfers)[number]) =>
    (t.status === "PENDING" && privileged) ||
    (t.status === "IN_TRANSIT" && (privileged || t.toBranchId === data.user.branchId));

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
  const stockShown = allStock ? stockRows : stockRows.slice(0, 8);
  const belowMin = isCashier && data.user.branchId
    ? data.products.filter((p) => p.active && (p.stockByBranch[data.user.branchId!] ?? 0) < p.minStockQtyMilli).length
    : data.products.filter((p) => p.active).reduce((a, p) =>
      a + shops.filter((b) => (p.stockByBranch[b.id] ?? 0) < p.minStockQtyMilli).length, 0);
  const linesValid = lines.length > 0 && lines.every((l) =>
    l.productId && qtyOk(l.qty) && milliOf(l.qty) > 0)
    && new Set(lines.map((l) => l.productId)).size === lines.length;
  /** تجهيز إرسال الصباح من اقتراحات التحويل: سطور فرع الوصول الأول. */
  const prepareMorning = () => {
    const sugg = data.ops.transferSuggestions;
    if (!sugg.length || !factory) return;
    const destName = sugg[0].toBranchName;
    const dest = shops.find((b) => b.name === destName);
    const rows = sugg.filter((x) => x.toBranchName === destName).flatMap((x) => {
      const prod = data.products.find((pr) => pr.name === x.productName && pr.active);
      return prod ? [{ productId: prod.id, qty: String(x.qtyMilli / 1000) }] : [];
    });
    if (!rows.length) return;
    setFrom(factory.id);
    if (dest) setTo(isCashier && data.user.branchId ? data.user.branchId : dest.id);
    setLines(rows);
    setFormOpen(true);
  };

  const requestTransfer = (branchId: string, pid: string | null) => {
    if (factory) setFrom(factory.id);
    // الكاشير يطلب لفرعه بس؛ ومخزون المصنع بيتحوّل لفرع، مش لنفسه
    setTo(isCashier && data.user.branchId ? data.user.branchId
      : branchId === factory?.id ? (shops[0]?.id ?? branchId) : branchId);
    if (pid) setLines([{ productId: pid, qty: "" }]);
    setFormOpen(true);
    document.getElementById("transfers")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const fieldLabel = "block text-sm font-semibold text-grey mb-1.5";

  return (
    <div className="flex-1 min-h-0 overflow-y-auto scroll-thin pe-1 flex flex-col gap-3 pb-2">
      <PageHeader title="الفروع والتحويلات"
        actions={waiting > 0
          ? <StatusBadge tone="warn">{ar(waiting)} تحويل مستني</StatusBadge> : undefined} />

      {/* ===== كارت لكل فرع ===== */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 items-stretch">
        {isCashier && myBranch ? (<>
          {(() => { const d = data.branchDay.find((x) => x.branchId === myBranch.id);
            const sales = d?.salesPiasters ?? 0;
            const pctOfTarget = myBranch.targetPiasters ? (sales / myBranch.targetPiasters) * 100 : 0;
            const shift = data.shifts.find((x) => x.branchId === myBranch.id && x.status === "OPEN" && x.userId === data.user.id);
            const arriving = data.transfers.filter((t) => t.toBranchId === myBranch.id && t.status === "IN_TRANSIT").length;
            const openCakes = data.cakes.filter((c) => c.status !== "DELIVERED" && c.status !== "CANCELLED").length;
            return (<>
            <Section title={`${myBranch.name} — فرعك`}>
              <div className="facts">
                <Fact label="مبيعات اليوم" value={`${egp(sales)} ج`} />
                <Fact label="فواتير اليوم" value={ar(d?.invoices ?? 0)} />
                <Fact label="هالك اليوم" value={pct(d?.wastePct ?? 0, 1)} />
                <Fact label="هدف اليوم" value={`${egp(myBranch.targetPiasters)} ج`} />
              </div>
              <TargetBar label="من الهدف" value={pctOfTarget} />
            </Section>
            <Section title="في الطريق لفرعك">
              <div className="facts">
                <Fact label="تحويل في الطريق" value={arriving ? ar(arriving) : "صفر"} />
              </div>
              <p className="text-sm text-grey mt-3">
                {arriving ? "اتعتمد واتحرّك — أكّد الاستلام لما يوصل" : "مفيش تحويلات في الطريق دلوقتي"}
              </p>
            </Section>
            <Section title="محتاج متابعة في فرعك">
              <div className="facts">
                <Fact label="صنف تحت الحد" value={belowMin ? ar(belowMin) : "صفر"} danger={belowMin > 0} />
                <Fact label="طلب تورتة مفتوح" value={ar(openCakes)} />
                <Fact label="ورديتك" value={shift ? "مفتوحة" : "مش مفتوحة"} />
              </div>
            </Section>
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
            <Section key={b.id} title={b.name}>
              <div className="facts">
                <Fact label="صنف تحت الحد" value={ar(below)} danger={below > 0} />
                <Fact label="تكلفة هالك الأسبوع" value={`${egp(d?.wasteCostPiasters ?? 0)} ج`} />
                <Fact label="طلب تورتة مفتوح" value={ar(openCakes)} />
                <Fact label="تحويل في الطريق للفرع" value={arriving ? ar(arriving) : "صفر"} />
              </div>
              <p className="text-sm text-grey mt-3">
                {below ? "اللي تحت الحد محتاج تحويل من المصنع" : "مفيش صنف تحت الحد في الفرع ده دلوقتي"}
                {arriving ? " · تحويلات معتمدة لسه ما اتستلمتش" : " · مفيش تحويلات في الطريق"}
              </p>
            </Section>
            );
          }
          return (
            <Section key={b.id} title={b.name}>
              <div className="facts">
                <Fact label="مبيعات اليوم" value={`${egp(sales)} ج`} />
                <Fact label="فواتير اليوم" value={ar(d?.invoices ?? 0)} />
                <Fact label="هالك اليوم" value={pct(d?.wastePct ?? 0, 1)} />
                <Fact label="هدف اليوم" value={`${egp(b.targetPiasters)} ج`} />
                <Fact label="الدرج" value={`${egp(d?.cashPiasters ?? 0)} ج`} />
                <Fact label="الوردية" value={shift ? `مفتوحة · ${shift.userName}` : "مفيش وردية مفتوحة"} />
              </div>
              <TargetBar label="من الهدف" value={p} />
            </Section>
          );
        })}
      </div>

      {/* ===== التحويلات: كل تحويل جدول أصناف ===== */}
      <div id="transfers">
      <Section title="تحويلات مستنية"
        actions={(
          <button onClick={() => setFormOpen((v) => !v)} className="btn btn-primary">
            {isCashier ? "اطلب تحويل" : "تحويل جديد"}
          </button>
        )}>
        {formOpen && (
          <div className="card-muted p-4 mb-5">
            <h3 className="mb-4">{isCashier ? "اطلب تحويل لفرعك" : "تحويل جديد"}</h3>
            <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-3">
              <label className="block min-w-0">
                <span className={fieldLabel}>من</span>
                <select value={from} onChange={(e) => setFrom(e.target.value)} disabled={isFactory || isCashier} title={(isFactory || isCashier) ? "كمّل البيانات المطلوبة الأول" : undefined} className="w-full">
                  {((isFactory || isCashier) && factory ? [factory] : data.branches).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </label>
              <label className="block min-w-0">
                <span className={fieldLabel}>إلى</span>
                <select value={to} onChange={(e) => setTo(e.target.value)} disabled={isCashier} title={(isCashier) ? "كمّل البيانات المطلوبة الأول" : undefined} className="w-full">
                  {(isCashier && myBranch ? [myBranch] : isFactory ? shops : data.branches).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </label>
            </div>
            <div className="flex flex-col gap-3 mt-3">
              {lines.map((l, i) => {
                const prod = data.products.find((x) => x.id === l.productId);
                return (
                <div key={i} className="grid grid-cols-1 min-[480px]:grid-cols-[1fr_160px_auto] gap-3 items-end">
                  <label className="block min-w-0">
                    <span className={fieldLabel}>الصنف {ar(i + 1)}</span>
                    <select value={l.productId} className="w-full"
                      onChange={(e) => setLines(lines.map((x, j) =>
                        j === i ? { ...x, productId: e.target.value } : x))}>
                      {data.products.filter((pr) => pr.active).map((pr) => <option key={pr.id} value={pr.id}>{pr.name} — باقي عند المصدر {qtyLabel(pr.stockByBranch[from] ?? 0, pr.sellBy)}</option>)}
                    </select>
                  </label>
                  <label className="block min-w-0">
                    <span className={fieldLabel}>الكمية ({prod?.sellBy === "WEIGHT" ? "كجم" : "عدد"})</span>
                    <input value={l.qty} inputMode="decimal" placeholder="٠" className="w-full"
                      onChange={(e) => setLines(lines.map((x, j) =>
                        j === i ? { ...x, qty: e.target.value } : x))} />
                  </label>
                  {lines.length > 1 && (
                    <button className="btn btn-ghost btn-sm"
                      onClick={() => setLines(lines.filter((_, j) => j !== i))}>شيل السطر</button>)}
                </div>);
              })}
              <div className="flex flex-wrap gap-2">
                <button className="btn btn-ghost btn-sm"
                  onClick={() => setLines([...lines,
                    { productId: data.products.find((x) => x.active
                      && !lines.some((l) => l.productId === x.id))?.id ?? "", qty: "" }])}>
                  زوّد صنف
                </button>
                {data.ops.transferSuggestions.length > 0 && (
                  <button className="btn btn-ghost btn-sm" onClick={prepareMorning}>
                    جهّز إرسال الصباح من الاقتراحات ({ar(data.ops.transferSuggestions.length)})
                  </button>)}
              </div>
            </div>
            <div className="flex gap-3 pt-4">
              <button disabled={pending || !linesValid} title={(pending || !linesValid) ? "كمّل البيانات المطلوبة الأول" : undefined}
                onClick={() => run(
                  // الخدمة تدعم سطور متعددة أصلًا (transferCreateAction
                  // هو الاسم الحالي؛ createTransferAction لسه مش موجود)
                  () => transferCreateAction({
                    fromBranchId: from, toBranchId: to,
                    lines: lines.map((l) => ({ productId: l.productId, qtyMilli: milliOf(l.qty) })),
                    idempotencyKey: transferKey.key,
                  }),
                  () => { setFormOpen(false);
                    setLines([{ productId: lines[0]?.productId ?? "", qty: "" }]);
                    transferKey.rotate(); },
                )}
                className="btn btn-primary btn-lg flex-1">
                {pending ? "بيعمل…" : isCashier ? "ابعت الطلب للمدير" : "إنشاء التحويل"}
              </button>
              <button onClick={() => setFormOpen(false)} className="btn btn-ghost btn-lg">إلغاء</button>
            </div>
          </div>
        )}

        {transfers.length === 0 ? (
          <Empty>مفيش تحويلات لسه — اعمل أول تحويل من المصنع لفرع من زرار «تحويل جديد».</Empty>
        ) : (
          <div className="flex flex-col gap-3">
            {transfersShown.map((t) => {
              const base = STATUS[t.status] ?? STATUS.PENDING;
              const st = t.status === "PENDING" && !privileged
                ? { ...base, label: "مستني اعتماد المدير" } : base;
              return (
                <article key={t.id} className="border border-hairline rounded-lg p-5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-3">
                    <b>{ar(t.code)}</b>
                    <span className="text-sm text-grey" data-no-i18n>{t.fromName} ← {t.toName}</span>
                    {t.note && <span className="text-sm text-grey" data-no-i18n>{ar(t.note)}</span>}
                    <span className="ms-auto flex items-center gap-2">
                      <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                      {st.action && canAct(t) ? (
                        <button disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined}
                          onClick={() => t.status === "PENDING" ? setApproveId(t.id) : setReceiveId(t.id)}
                          className="btn btn-primary btn-sm">
                          {st.action}
                        </button>
                      ) : t.status === "RECEIVED_DIFF" && privileged ? (
                        <button disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} onClick={() => setResolveDiffId(t.id)}
                          className="btn btn-primary btn-sm">
                          اقبل الفرق واقفل
                        </button>
                      ) : null}
                    </span>
                  </div>
                  <DataTable head={["الصنف", "مبعوت", "واصل", "فرق"]}>
                    {t.lines.map((l, li) => {
                      const diff = l.receivedQtyMilli === null
                        ? null : l.qtyMilli - l.receivedQtyMilli;
                      return (
                        <tr key={li}>
                          <td><b>{l.productName}</b></td>
                          <td>{qtyLabel(l.qtyMilli, l.sellBy)}</td>
                          <td>{l.receivedQtyMilli === null ? "—" : qtyLabel(l.receivedQtyMilli, l.sellBy)}</td>
                          <td>{diff === null ? "—" : diff === 0
                            ? <StatusBadge tone="success">مفيش فرق</StatusBadge>
                            : <StatusBadge tone="danger">
                                {diff > 0 ? "ناقص" : "زايد"} {qtyLabel(Math.abs(diff), l.sellBy)}
                              </StatusBadge>}</td>
                        </tr>
                      );
                    })}
                  </DataTable>
                </article>
              );
            })}
            {transfers.length > 4 && (
              <button onClick={() => setAllTransfers((v) => !v)} className="btn btn-quiet btn-sm self-start">
                {allTransfers ? "اقفل الباقي" : `شوف الباقي — ${ar(transfers.length - 4)} تحويل`}
              </button>
            )}
          </div>
        )}
      </Section>
      </div>

      {/* ===== مخزون محتاج متابعة: جدول ===== */}
      <Section title="مخزون محتاج متابعة"
        actions={belowMin > 0
          ? <StatusBadge tone="danger">{ar(belowMin)} تحت الحد</StatusBadge> : undefined}>
        {stockRows.length === 0 ? (
          <Empty>المخزون فاضي — اعمل تحويل من المصنع لفرع عشان الأصناف تظهر هنا.</Empty>
        ) : (
          <>
            <DataTable head={["الصنف", "الفرع", "باقي", "الحد الأدنى", "الصلاحية", "الحالة", ""]}>
              {stockShown.map((s) => {
                const exp = s.expiresAt ? new Date(s.expiresAt) : null;
                const days = exp ? Math.ceil((exp.getTime() - Date.now()) / 86400_000) : null;
                const below = s.qtyMilli < s.minStockQtyMilli;
                const nearMin = !below && s.ratio < 1.1;
                const expiring = days !== null && days <= 1;
                return (
                  <tr key={s.id}>
                    <td><b>{s.itemName}</b></td>
                    <td>{s.branchName}</td>
                    <td><b className={below ? "text-danger" : ""}>{qtyLabel(s.qtyMilli, s.sellBy)}</b></td>
                    <td>{qtyLabel(s.minStockQtyMilli, s.sellBy)}</td>
                    <td>{days === null ? "—"
                      : days <= 0 ? "ينتهي الليلة"
                      : days === 1 ? "ينتهي بكرة" : `بعد ${daysLabel(days)}`}</td>
                    <td>{expiring
                      ? <StatusBadge tone="danger">قرب ينتهي</StatusBadge>
                      : below
                        ? <StatusBadge tone="danger">تحت الحد</StatusBadge>
                        : nearMin
                          ? <StatusBadge tone="warn">قرب الحد الأدنى</StatusBadge>
                          : <StatusBadge tone="success">تمام</StatusBadge>}</td>
                    <td className="text-end">
                      <button onClick={() => requestTransfer(s.branchId, s.productId)}
                        className="btn btn-ghost btn-sm whitespace-nowrap">
                        {s.branchId === factory?.id ? "حوّل لفرع" : "اطلب تحويل"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </DataTable>
            {stockRows.length > 8 && (
              <button onClick={() => setAllStock((v) => !v)} className="btn btn-quiet btn-sm mt-3">
                {allStock ? "اقفل الباقي" : `شوف الباقي — ${ar(stockRows.length - 8)} صنف`}
              </button>
            )}
          </>
        )}
      </Section>

      {approveId && <PinGate title="اعتماد التحويل وتحريك البضاعة" action="transfer-approve" binding={{ entityId: approveId }}
          onClose={() => setApproveId(null)}
          onToken={(tok) => { const id = approveId; setApproveId(null); run(() => transferApproveAction(id, tok)); }} />}
      {receiveId && <PinGate title="تأكيد استلام التحويل" action="transfer-receive" binding={{ entityId: receiveId }}
          onClose={() => setReceiveId(null)}
          onToken={(tok) => { const id = receiveId; setReceiveId(null); run(() => transferReceiveAction(id, undefined, tok)); }} />}
      {resolveDiffId && <PinGate title="قبول فرق التحويل وقفله كهالك" action="transfer-resolve-diff" binding={{ entityId: resolveDiffId }}
          onClose={() => setResolveDiffId(null)}
          onToken={(tok) => { const id = resolveDiffId; setResolveDiffId(null); run(() => transferResolveDiffAction(id, tok)); }} />}
    </div>
  );
}
