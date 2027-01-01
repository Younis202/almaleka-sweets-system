"use client";
/** طلبات التورت — جدول طلبات بتابات حالة، أكشن رئيسي واحد في الصف
 *  والباقي (تفاصيل/إلغاء) ورا ⋯. عربون التزام، والتسليم وقبض الباقي
 *  حقيقيين، والمتأخر بيتحسب من ميعاد الاستلام. */
import { Fragment, useState, type ReactNode } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, formatLocale } from "@/lib/format";
import { PinGate, useIdempotencyKey } from "./shared";
import { PageHeader, Section, StatStrip, StatusBadge, DataTable, RowMenu, MenuItem, Tabs, Empty, DateTimePicker } from "./ui";
import { moneyOk, moneyOkOrEmpty, piastersOf } from "./money-input";
import { cakeAdvanceAction, cakeCancelAction, cakeCollectAction, cakeCreateAction } from "@/app/actions";
import { useAction, type Notify } from "./use-action";
import { cakeMoney, managerApprovalHash, roleCap } from "@/lib/domain/core";

const STATUS: Record<string, { label: string; action?: string; tone: "info" | "warn" | "success" | "muted" }> = {
  NEW: { label: "جديد", action: "ابدأ التحضير", tone: "info" },
  PREP: { label: "بيتحضّر", action: "علّم جاهز", tone: "warn" },
  READY: { label: "جاهز", action: "سلّم واقبض الباقي", tone: "success" },
  DELIVERED: { label: "اتسلّم", tone: "muted" },
  CANCELLED: { label: "اتلغى", tone: "muted" },
};
const FILTERS = ["الكل", "NEW", "PREP", "READY", "LATE", "DELIVERED", "CANCELLED"] as const;
const FILTER_LABEL: Record<string, string> = {
  "الكل": "الكل", NEW: "جديد", PREP: "بيتحضّر", READY: "جاهز", LATE: "متأخر", DELIVERED: "اتسلّم", CANCELLED: "اتلغى",
};

const pickupLabel = (iso: string) => {
  const d = new Date(iso);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.floor((new Date(d).setHours(0, 0, 0, 0) - today.getTime()) / 86400_000);
  const time = d.toLocaleTimeString(formatLocale() === "en" ? "en-GB" : "ar-EG", { hour: "numeric", minute: "2-digit" });
  return `${diff === 0 ? "النهاردة" : diff === 1 ? "بكرة" : diff === -1 ? "امبارح" : d.toLocaleDateString(formatLocale() === "en" ? "en-GB" : "ar-EG", { weekday: "long" })} ${time}`;
};
export const isLate = (c: { status: string; pickupAt: string }) =>
  (c.status === "NEW" || c.status === "PREP") && new Date(c.pickupAt).getTime() < Date.now() + 2 * 3600_000;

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

export default function Cakes({ data, branchId, notify }: {
  data: Snapshot; branchId: string; notify: Notify;
}) {
  const shops = data.branches.filter((b) => b.kind === "SHOP");
  const isFactory = data.user.role === "FACTORY"; // تحضير بس: لا إنشاء ولا قبض ولا فلوس زبون
  const isCashier = data.user.role === "CASHIER";
  const myBranch = data.branches.find((b) => b.id === data.user.branchId);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("الكل");
  const [visible, setVisible] = useState(7);
  const [queueVisible, setQueueVisible] = useState(7);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [form, setForm] = useState({
    customerName: "", customerPhone: "", description: "", inscription: "",
    branchId: isCashier && data.user.branchId ? data.user.branchId : branchId === "all" ? shops[0]?.id ?? "" : branchId,
    pickupAt: "", total: "", deposit: "",
  });
  const { pending, run } = useAction(notify);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [advanceId, setAdvanceId] = useState<string | null>(null);
  const [collectId, setCollectId] = useState<string | null>(null);
  const collectKey = useIdempotencyKey();
  const advanceKey = useIdempotencyKey();
  const cancelKey = useIdempotencyKey();
  const [gate, setGate] = useState<null | { title: string; action: string; manager?: boolean;
    binding?: { entityId?: string; amountPiasters?: number; payloadHash?: string };
    exec: (token: string) => void }>(null);
  const [refund, setRefund] = useState("");
  const [cancelReason, setCancelReason] = useState("");

  const scoped = isCashier ? data.cakes : branchId === "all" ? data.cakes : data.cakes.filter((c) => c.branchId === branchId);
  const isOpen = (c: (typeof scoped)[number]) => c.status !== "DELIVERED" && c.status !== "CANCELLED";
  const shown = scoped
    .filter((c) => filter === "الكل" ? true : filter === "LATE" ? isLate(c) : c.status === filter)
    .sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) ||
      (isOpen(a)
        ? new Date(a.pickupAt).getTime() - new Date(b.pickupAt).getTime()
        : new Date(b.pickupAt).getTime() - new Date(a.pickupAt).getTime()));
  const open = scoped.filter(isOpen);
  const deposits = open.reduce((a, c) => a + cakeMoney(c).depositLiabilityPiasters, 0);
  const balance = open.reduce((a, c) => a + cakeMoney(c).balancePiasters, 0);
  const late = scoped.filter(isLate).length;
  const branchName = isCashier ? (myBranch?.name ?? "") : branchId === "all" ? "كل الفروع" : data.branches.find((b) => b.id === branchId)?.name ?? "";
  const countOf = (f: (typeof FILTERS)[number]) =>
    scoped.filter((c) => f === "LATE" ? isLate(c) : c.status === f).length;

  const cakeKey = useIdempotencyKey();
  const submit = () => run(
    () => cakeCreateAction({
      customerName: form.customerName, customerPhone: form.customerPhone,
      description: form.description, inscription: form.inscription || undefined,
      branchId: form.branchId, pickupAt: new Date(form.pickupAt).toISOString(),
      totalPiasters: piastersOf(form.total),
      depositPiasters: piastersOf(form.deposit), idempotencyKey: cakeKey.key,
    }),
    () => { cakeKey.rotate(); setForm({ ...form, customerName: "", customerPhone: "", description: "", inscription: "", pickupAt: "", total: "", deposit: "" }); },
  );

  const cols = isFactory
    ? ["العميل", "التسليم", "الفرع", "الحالة", ""]
    : ["العميل", "التسليم", "الفرع", "الإجمالي", "العربون", "الباقي", "الحالة", ""];

  return (
    <div className="flex flex-col gap-3 pb-2">
      <PageHeader title="طلبات التورت" sub={branchName} />
      <StatStrip items={isFactory ? [
        { label: "طلبات مفتوحة", value: ar(open.length), sub: `${ar(open.filter((o) => o.status === "NEW").length)} جديد` },
        { label: "لسه للتحضير", value: ar(open.filter((o) => o.status === "NEW" || o.status === "PREP").length), sub: "جديد وبيتحضّر" },
        { label: "جاهز للاستلام", value: ar(open.filter((o) => o.status === "READY").length), sub: "مستني الزبون" },
        { label: "متأخر", value: ar(late), sub: late ? "عدّى ميعاده" : "كله في ميعاده", tone: late ? "danger" : undefined },
      ] : [
        { label: "طلبات مفتوحة", value: ar(open.length), sub: `${ar(open.filter((o) => o.status === "READY").length)} جاهز للاستلام` },
        { label: "عربون معانا (التزام)", value: `${egp(deposits)} ج`, sub: "مش مبيعات لسه" },
        { label: "باقي عند التسليم", value: `${egp(balance)} ج`, sub: "بيتقبض مع التورتة" },
        { label: "متأخر", value: ar(late), sub: late ? "عدّى ميعاده" : "كله في ميعاده", tone: late ? "danger" : undefined },
      ]} />

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,2.3fr)_minmax(0,0.8fr)] gap-3 items-start">
        <Section title="الطلبات حسب الحالة">
          <Tabs value={filter}
            onChange={(f) => { setFilter(f); setVisible(7); }}
            options={FILTERS.map((f) => ({
              value: f,
              label: !["الكل", "DELIVERED", "CANCELLED"].includes(f) && countOf(f) > 0
                ? `${FILTER_LABEL[f]} · ${ar(countOf(f))}` : FILTER_LABEL[f],
            }))} />
          <div className="mt-3">
            <DataTable head={cols}
              empty={shown.length === 0 ? `مفيش طلبات في الحالة دي في ${branchName}${isFactory ? "" : " — سجّل طلب جديد من اللوح اللي جنبك"}.` : undefined}>
              {shown.slice(0, visible).map((o) => {
                const st = STATUS[o.status] ?? STATUS.NEW;
                const lateRow = isLate(o);
                const { balancePiasters } = cakeMoney(o);
                const expanded = expandedId === o.id || cancelId === o.id;
                return (
                  <Fragment key={o.id}>
                    <tr>
                      <td>
                        <div className="font-bold" data-no-i18n>{o.customerName}</div>
                        <div className="text-sm text-grey leading-snug mt-0.5" data-no-i18n>{o.description}</div>
                      </td>
                      <td className={`whitespace-nowrap font-semibold ${lateRow ? "text-danger" : ""}`}>{pickupLabel(o.pickupAt)}</td>
                      <td className="whitespace-nowrap">{o.branchName}</td>
                      {!isFactory && <>
                        <td className="whitespace-nowrap">{egp(o.totalPiasters)} ج</td>
                        <td className="whitespace-nowrap">{egp(o.depositPiasters)} ج</td>
                        <td className="whitespace-nowrap font-bold">{balancePiasters > 0 ? `${egp(balancePiasters)} ج` : "خالص"}</td>
                      </>}
                      <td>
                        {lateRow
                          ? <StatusBadge tone="danger">متأخر · {st.label}</StatusBadge>
                          : <StatusBadge tone={st.tone}>{st.label}</StatusBadge>}
                      </td>
                      <td>
                        <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                          {st.action && !(isFactory && o.status === "READY") ? (
                            <button disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-primary btn-sm"
                              onClick={() => { if (o.status === "READY") { collectKey.rotate(); setCollectId(o.id); } else setAdvanceId(o.id); }}>
                              {st.action}
                            </button>
                          ) : isFactory && o.status === "READY" ? (
                            <span className="text-sm text-grey">التسليم من الفرع</span>
                          ) : null}
                          <RowMenu>
                            <MenuItem onClick={() => setExpandedId(expandedId === o.id ? null : o.id)}>
                              {expandedId === o.id ? "اقفل التفاصيل" : "التفاصيل"}
                            </MenuItem>
                            {st.action && !isFactory && (
                              <MenuItem danger onClick={() => {
                                setCancelId(cancelId === o.id ? null : o.id);
                                setRefund(String(o.depositPiasters / 100)); setCancelReason("");
                              }}>إلغاء الطلب</MenuItem>
                            )}
                          </RowMenu>
                        </div>
                      </td>
                    </tr>
                    {expanded && (
                      <tr>
                        <td colSpan={cols.length} className="bg-panel2/50">
                          <div className="facts compact">
                            <div className="fact"><span>رقم الطلب</span><b>{ar(o.code)}</b></div>
                            {!isFactory && <div className="fact"><span>الموبايل</span><b dir="ltr" data-no-i18n>{o.customerPhone}</b></div>}
                            {o.inscription && <div className="fact"><span>الكتابة بالحرف</span><b data-no-i18n>«{o.inscription}»</b></div>}
                            {o.status === "CANCELLED" && !isFactory && (
                              <div className="fact danger"><span>اترد للزبون</span>
                                <b>{egp(o.refundPiasters)} ج{o.cancelReason ? <> — <span data-no-i18n>{o.cancelReason}</span></> : ""}</b></div>
                            )}
                          </div>
                          {cancelId === o.id && !isFactory && (
                            <div className="mt-4">
                              <h3>إلغاء {ar(o.code)} — العربون {egp(o.depositPiasters)} ج</h3>
                              <p className="text-sm text-grey mt-1">الرد من الدرج + قيد وتدقيق · المحتجَز بيبقى إيراد</p>
                              <div className="grid grid-cols-1 sm:grid-cols-[180px_180px_1fr_auto] gap-3 mt-3 items-end">
                                <F label="هيترد للزبون (ج)">
                                  <input value={refund} onChange={(e) => setRefund(e.target.value)} inputMode="numeric" placeholder="٠" className={moneyInp} />
                                </F>
                                <F label="طريقة الرد — نفس طريقة العربون">
                                  <div className="flex items-center min-h-10 px-3 rounded-lg bg-panel2 font-semibold" aria-label="طريقة الرد">
                                    {{ CASH: "نقدي من الدرج", CARD: "فيزا", WALLET: "محفظة", BANK: "بنك / محفظة" }[o.depositMethod ?? "CASH"] ?? "نقدي من الدرج"}
                                  </div>
                                </F>
                                <F label="سبب الإلغاء (إلزامي)">
                                  <input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="الزبون غيّر رأيه…" className={inp} />
                                </F>
                                <div className="flex gap-2">
                                  <button className="btn btn-ghost" onClick={() => setCancelId(null)}>تراجع</button>
                                  <button disabled={pending || !cancelReason.trim() || !moneyOkOrEmpty(refund) || piastersOf(refund) > o.depositPiasters} title={(pending || !cancelReason.trim() || !moneyOkOrEmpty(refund) || piastersOf(refund) > o.depositPiasters) ? "كمّل البيانات المطلوبة الأول" : undefined}
                                    className="btn btn-danger"
                                    onClick={() => {
                                      const refundPiasters = piastersOf(refund);
                                      const binding = { entityId: o.id, amountPiasters: refundPiasters };
                                      const managerBinding = { ...binding,
                                        payloadHash: managerApprovalHash("cake.cancel", {
                                          orderId: o.id, refundPiasters,
                                          refundMethod: o.depositMethod ?? "CASH", reason: cancelReason }) };
                                      const exec = (stepToken: string, managerToken?: string) =>
                                        run(() => cakeCancelAction(o.id, { refundPiasters, reason: cancelReason,
                                          refundMethod: o.depositMethod ?? "CASH", idempotencyKey: cancelKey.key,
                                          stepUpToken: stepToken, managerToken }),
                                          () => { cancelKey.rotate(); setCancelId(null); setCancelReason(""); });
                                      const stepGate = (managerToken?: string) => setGate({
                                        title: "إلغاء طلب التورتة ورد العربون", action: "cake-cancel", binding,
                                        exec: (tok) => exec(tok, managerToken) });
                                      if (refundPiasters > roleCap(data.user.role, "returnTotalPiasters"))
                                        setGate({ title: "موافقة مدير على رد العربون", action: "manager-approve",
                                          manager: true, binding: managerBinding, exec: (mt) => stepGate(mt) });
                                      else stepGate();
                                    }}>
                                    أكّد الإلغاء والرد</button>
                                </div>
                              </div>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </DataTable>
            {shown.length > visible && (
              <button className="btn btn-ghost w-full mt-3" onClick={() => setVisible((v) => v + 20)}>
                شوف الباقي — لسه {ar(shown.length - visible)}
              </button>
            )}
          </div>
        </Section>

        {isFactory ? (
          <Section title="طابور التحضير">
            {open.filter((o) => o.status === "NEW" || o.status === "PREP").length === 0
              ? <Empty>الطابور فاضي — مفيش تورت مستنية تحضير دلوقتي.</Empty>
              : (
                <DataTable head={["التورتة", "التسليم", "الفرع", "الحالة"]}>
                  {open.filter((o) => o.status === "NEW" || o.status === "PREP")
                    .sort((a, b) => new Date(a.pickupAt).getTime() - new Date(b.pickupAt).getTime())
                    .slice(0, queueVisible)
                    .map((o) => (
                      <tr key={o.id}>
                        <td>
                          <div className="font-bold" data-no-i18n>{o.description}</div>
                          {o.inscription && <div className="text-sm text-grey">الكتابة بالحرف <b className="text-ink" data-no-i18n>«{o.inscription}»</b></div>}
                        </td>
                        <td className={`whitespace-nowrap font-semibold ${isLate(o) ? "text-danger" : ""}`}>{pickupLabel(o.pickupAt)}</td>
                        <td className="whitespace-nowrap">{o.branchName}</td>
                        <td>{isLate(o)
                          ? <StatusBadge tone="danger">متأخر · {STATUS[o.status].label}</StatusBadge>
                          : <StatusBadge tone={STATUS[o.status].tone}>{o.status === "NEW" ? "جديد" : "بيتحضّر"}</StatusBadge>}</td>
                      </tr>
                    ))}
                </DataTable>
              )}
            {open.filter((o) => o.status === "NEW" || o.status === "PREP").length > queueVisible && (
              <button className="btn btn-ghost w-full mt-3" onClick={() => setQueueVisible((v) => v + 20)}>
                شوف الباقي — لسه {ar(open.filter((o) => o.status === "NEW" || o.status === "PREP").length - queueVisible)}
              </button>
            )}
          </Section>
        ) : (
          <Section title="طلب تورتة جديد">
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <F label="اسم العميل">
                  <input value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} className={inp} placeholder="أم يوسف" />
                </F>
                <F label="الموبايل">
                  <input value={form.customerPhone} onChange={(e) => setForm({ ...form, customerPhone: e.target.value })} className={inp} placeholder="٠١٠٠…" inputMode="tel" />
                </F>
              </div>
              <F label="التورتة والحشو">
                <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={inp} placeholder="شوكولاتة وسط · حشو موس" />
              </F>
              <F label="الكتابة عليها بالحرف">
                <input value={form.inscription} onChange={(e) => setForm({ ...form, inscription: e.target.value })} className={inp} placeholder="كل سنة وانت طيب" />
              </F>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <F label="فرع الاستلام">
                  <select value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })} disabled={isCashier} title={(isCashier) ? "كمّل البيانات المطلوبة الأول" : undefined} className={inp}>
                    {(isCashier && myBranch ? [myBranch] : shops).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </F>
                <F label="ميعاد الاستلام">
                  <DateTimePicker value={form.pickupAt} ariaLabel="ميعاد الاستلام"
                    onChange={(v) => setForm({ ...form, pickupAt: v })} />
                </F>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <F label="الإجمالي (ج)">
                  <input value={form.total} onChange={(e) => setForm({ ...form, total: e.target.value })} inputMode="numeric" className={moneyInp} placeholder="٠" />
                </F>
                <F label="العربون (ج)">
                  <input value={form.deposit} onChange={(e) => setForm({ ...form, deposit: e.target.value })} inputMode="numeric" className={moneyInp} placeholder="٠" />
                </F>
              </div>
              <button onClick={submit}
                disabled={pending || !form.customerName || !form.pickupAt || !moneyOk(form.total) || piastersOf(form.total) <= 0 || !moneyOkOrEmpty(form.deposit) || piastersOf(form.deposit) > piastersOf(form.total)} title={(pending || !form.customerName || !form.pickupAt || !moneyOk(form.total) || piastersOf(form.total) <= 0 || !moneyOkOrEmpty(form.deposit) || piastersOf(form.deposit) > piastersOf(form.total)) ? "كمّل البيانات المطلوبة الأول" : undefined}
                className="btn btn-primary btn-lg w-full">
                {pending ? "بيسجّل…" : "سجّل الطلب"}
              </button>
            </div>
          </Section>
        )}
      </div>

      {gate && <PinGate title={gate.title} action={gate.action} manager={gate.manager}
        binding={gate.binding} onClose={() => setGate(null)}
        onToken={(tok) => { const g = gate; setGate(null); g.exec(tok); }} />}
      {advanceId && <PinGate title="تقديم طلب التورتة خطوة" action="cake-advance" binding={{ entityId: advanceId }}
        onClose={() => setAdvanceId(null)}
        onToken={(tok) => { const id = advanceId; setAdvanceId(null);
          const expectedStatus = data.cakes.find((c) => c.id === id)?.status;
          run(() => cakeAdvanceAction(id, tok,
            { expectedStatus, idempotencyKey: advanceKey.key }),
            () => advanceKey.rotate()); }} />}
      {collectId && <PinGate title="تسليم التورتة وقبض الباقي" action="cake-deliver" binding={{ entityId: collectId }}
        onClose={() => setCollectId(null)}
        onToken={(tok) => { const id = collectId; setCollectId(null); run(() => cakeCollectAction(id, tok, { idempotencyKey: collectKey.key }), () => collectKey.rotate()); }} />}
    </div>
  );
}
