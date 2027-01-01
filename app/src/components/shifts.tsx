"use client";
/** الورديات والدرج — جدول ورديات (المفتوحة الأول)، قفل عدّ أعمى واضح
 *  في قسم لوحده، وفتح وردية ومصروف وإيداع/مسحوبات بتابات، وآخر
 *  المصروفات جدول. الكاشير ما يشوفش المتوقع قبل ما يعدّ. */
import { useState, type ReactNode } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, formatLocale } from "@/lib/format";
import { PinGate, useIdempotencyKey } from "./shared";
import { PageHeader, Section, StatStrip, StatusBadge, DataTable, Tabs } from "./ui";
import { moneyOk, moneyOkOrEmpty, piastersOf } from "./money-input";
import { drawerCashOutAction, expenseAction, shiftCloseAction, shiftOpenAction } from "@/app/actions";
import { useAction, type Notify } from "./use-action";
import { managerApprovalHash, roleCap } from "@/lib/domain/core";

const timeLabel = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(formatLocale() === "en" ? "en-GB" : "ar-EG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—";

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

export default function Shifts({ data, notify }: { data: Snapshot; notify: Notify }) {
  const shops = data.branches.filter((b) => b.kind === "SHOP");
  const isCashier = data.user.role === "CASHIER";
  const myBranch = data.branches.find((b) => b.id === data.user.branchId);
  const [branchId, setBranchId] = useState(data.user.branchId ?? shops[0]?.id ?? "");
  const [opening, setOpening] = useState("١٠٠٠");
  const [closingId, setClosingId] = useState<string | null>(null);
  const [counted, setCounted] = useState("");
  const [expCategory, setExpCategory] = useState("تشغيل");
  const [expAmount, setExpAmount] = useState("");
  const [expNote, setExpNote] = useState("");
  const [visible, setVisible] = useState(6);
  const [expVisible, setExpVisible] = useState(6);
  const { pending, run } = useAction(notify);
  const expenseKey = useIdempotencyKey();
  const openKey = useIdempotencyKey();
  const [gate, setGate] = useState<null | { title: string; action: string; manager?: boolean;
    binding?: { entityId?: string; amountPiasters?: number; payloadHash?: string };
    exec: (token: string) => void }>(null);
  const drawerKey = useIdempotencyKey();
  const [drawerForm, setDrawerForm] = useState({ kind: "DEPOSIT" as "DEPOSIT" | "DRAWING",
    amount: "", note: "" });
  const [actionTab, setActionTab] = useState<"close" | "open" | "expense" | "drawer">(
    data.shifts.some((s) => s.status === "OPEN") ? "close" : "open");
  const moneyGate = (title: string, action: string,
    binding: { entityId?: string; amountPiasters?: number; payloadHash?: string },
    exec: (stepToken: string, managerToken?: string) => void) => {
    const { payloadHash: _ph, ...stepBinding } = binding;
    const stepGate = (managerToken?: string) => setGate({ title, action, binding: stepBinding,
      exec: (tok) => exec(tok, managerToken) });
    if ((binding.amountPiasters ?? 0) > roleCap(data.user.role, "expensePiasters"))
      setGate({ title: `موافقة مدير — ${title}`, action: "manager-approve", manager: true,
        binding, exec: (mt) => stepGate(mt) });
    else stepGate();
  };

  const open = data.shifts.filter((s) => s.status === "OPEN");
  const closed = data.shifts.filter((s) => s.status === "CLOSED");
  const variances = closed.filter((s) => (s.variancePiasters ?? 0) !== 0);
  const drawer = open.reduce((a, s) => a + (s.expectedNowPiasters ?? s.openingCashPiasters + s.cashSalesPiasters), 0);
  const cashSales = open.reduce((a, s) => a + s.cashSalesPiasters, 0);
  const rows = [...data.shifts].sort((a, b) =>
    Number(b.status === "OPEN") - Number(a.status === "OPEN") ||
    new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime());
  const canClose = (s: (typeof data.shifts)[number]) => !isCashier || s.userId === data.user.id;
  const closing = data.shifts.find((s) => s.id === closingId && s.status === "OPEN" && canClose(s))
    ?? rows.find((s) => s.status === "OPEN" && canClose(s));
  const expensesTotal = data.expenses.reduce((a, e) => a + e.amountPiasters, 0);

  const submitExpense = () => {
    const amountPiasters = piastersOf(expAmount);
    const branch = closing?.branchId ?? branchId;
    moneyGate("تسجيل مصروف من الدرج", "expense",
      { entityId: branch, amountPiasters,
        payloadHash: managerApprovalHash("expense.create", {
          branchId: branch, category: expCategory, amountPiasters,
          note: expNote || null, method: "CASH" }) },
      (stepToken, managerToken) => run(
        () => expenseAction({ branchId: branch, category: expCategory, amountPiasters,
          note: expNote || undefined, managerToken, stepUpToken: stepToken,
          idempotencyKey: expenseKey.key }),
        () => { setExpAmount(""); setExpNote(""); expenseKey.rotate(); }));
  };

  return (
    <div className="flex flex-col gap-3 pb-2">
      <PageHeader title="الورديات والدرج" sub={isCashier ? myBranch?.name : undefined} />
      <StatStrip items={isCashier ? [
        { label: "ورديتك", value: open.some((s) => s.userId === data.user.id) ? "مفتوحة" : "مقفولة",
          sub: open.some((s) => s.userId === data.user.id) ? "الدرج معاك" : "افتح وردية عشان تبيع" },
        { label: "ورديات مفتوحة في فرعك", value: ar(open.length), sub: "شغالة دلوقتي" },
        { label: "مقفولة بفرق", value: ar(variances.length), sub: variances.length ? "محتاجة مراجعة" : "مفيش فروق", tone: variances.length ? "danger" : undefined },
      ] : [
        { label: "في الأدراج", value: `${egp(drawer)} ج`, sub: "في الورديات المفتوحة" },
        { label: "ورديات مفتوحة", value: ar(open.length), sub: "شغالة دلوقتي" },
        { label: "مبيعات نقدية في المفتوحة", value: `${egp(cashSales)} ج`, sub: "من أول الوردية" },
        { label: "مقفولة بفرق", value: ar(variances.length), sub: variances.length ? "محتاجة مراجعة" : "مفيش فروق", tone: variances.length ? "danger" : undefined },
      ]} />

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.85fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,2.05fr)_minmax(0,0.85fr)] gap-3 items-start">
        <div className="flex flex-col gap-3 min-w-0">
          <Section title="الورديات">
            <DataTable
              head={["الفرع والكاشير", "اتفتحت", "فواتير", "العهدة", "مبيعات نقدية", "في الدرج", "الفرق", "الحالة", ""]}
              empty={rows.length === 0 ? "مفيش ورديات لسه — افتح أول وردية من اللوح اللي جنبك." : undefined}>
              {rows.slice(0, visible).map((s) => {
                const isOpenShift = s.status === "OPEN";
                // العدّ الأعمى: الكاشير ما يشوفش المتوقع قبل ما يعدّ — لا في الصف ولا في الملخص.
                const blind = isOpenShift && isCashier;
                const edge = blind ? null
                  : isOpenShift
                  ? s.expectedNowPiasters ?? s.openingCashPiasters + s.cashSalesPiasters
                  : s.countedCashPiasters ?? s.expectedCashPiasters ?? s.openingCashPiasters + s.cashSalesPiasters;
                return (
                  <tr key={s.id}>
                    <td>
                      <div className="font-bold" data-no-i18n>{s.branchName}</div>
                      <div className="text-sm text-grey" data-no-i18n>{s.userName}</div>
                    </td>
                    <td className="whitespace-nowrap">{timeLabel(s.openedAt)}</td>
                    <td>{ar(s.invoices)}</td>
                    <td className="whitespace-nowrap">{egp(s.openingCashPiasters)} ج</td>
                    <td className="whitespace-nowrap">{blind ? "—" : `${egp(s.cashSalesPiasters)} ج`}</td>
                    <td className="whitespace-nowrap font-bold">
                      {edge === null ? <span className="text-grey font-semibold">لسه ما اتعدّش</span> : `${egp(edge)} ج`}
                      {!isOpenShift && s.expectedCashPiasters != null && (
                        <div className="text-sm text-grey font-semibold">المتوقع {egp(s.expectedCashPiasters)} ج</div>
                      )}
                    </td>
                    <td>
                      {isOpenShift || s.variancePiasters == null
                        ? <span className="text-grey">—</span>
                        : s.variancePiasters === 0
                        ? <StatusBadge tone="success">صفر</StatusBadge>
                        : <StatusBadge tone="danger">{s.variancePiasters > 0 ? "+" : ""}{egp(s.variancePiasters)} ج</StatusBadge>}
                    </td>
                    <td><StatusBadge tone={isOpenShift ? "success" : "muted"}>{isOpenShift ? "مفتوحة" : "مقفولة"}</StatusBadge></td>
                    <td>
                      {isOpenShift && canClose(s) && (
                        <button onClick={() => { setClosingId(s.id); setCounted(""); setActionTab("close"); }}
                          className={`btn btn-sm whitespace-nowrap ${closing?.id === s.id ? "btn-ghost" : "btn-primary"}`}>
                          {closing?.id === s.id ? "دي اللي هتتقفل" : "اقفل دي"}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </DataTable>
            {rows.length > visible && (
              <button className="btn btn-ghost w-full mt-3" onClick={() => setVisible((v) => v + 20)}>
                شوف الباقي — لسه {ar(rows.length - visible)}
              </button>
            )}
          </Section>

          <Section title="آخر المصروفات"
            actions={data.expenses.length > 0
              ? <span className="text-sm text-grey">الإجمالي <b className="text-ink">{egp(expensesTotal)} ج</b></span>
              : undefined}>
            <DataTable head={["النوع", "الفرع", "المبلغ", "امتى"]}
              empty={data.expenses.length === 0 ? "مفيش مصروفات متسجلة." : undefined}>
              {data.expenses.slice(0, expVisible).map((e) => (
                <tr key={e.id}>
                  <td className="font-bold">{e.category}</td>
                  <td className="whitespace-nowrap">{e.branchName ?? "—"}</td>
                  <td className="whitespace-nowrap font-bold">{egp(e.amountPiasters)} ج</td>
                  <td className="whitespace-nowrap">{timeLabel(e.createdAt)}</td>
                </tr>
              ))}
            </DataTable>
            {data.expenses.length > expVisible && (
              <button className="btn btn-ghost w-full mt-3" onClick={() => setExpVisible((v) => v + 20)}>
                شوف الباقي — لسه {ar(data.expenses.length - expVisible)}
              </button>
            )}
          </Section>
        </div>

        <Section title="حركات الدرج" className="lg:sticky lg:top-4">
          <Tabs<"close" | "open" | "expense" | "drawer"> value={actionTab} onChange={setActionTab} options={[
            { value: "close", label: "قفل الوردية" },
            { value: "open", label: "فتح وردية" },
            { value: "expense", label: "مصروف من الدرج" },
            { value: "drawer", label: "إيداع ومسحوبات" },
          ]} />
          <div className="mt-4 flex flex-col gap-4">
            {actionTab === "close" && (<>
              <div>
                <h3 className="text-lg">قفل الوردية — عدّ أعمى</h3>
                <p className="text-sm text-grey mt-1">
                  {closing
                    ? <><span data-no-i18n>{closing.branchName} · {closing.userName}</span> — عدّ الدرج واكتب الرقم، من غير ما تشوف المفروض</>
                    : "مفيش وردية مفتوحة تتقفل دلوقتي"}
                </p>
              </div>
              <F label="المعدود في الدرج (ج)">
                <input value={counted} onChange={(e) => setCounted(e.target.value)} inputMode="numeric"
                  placeholder="٠" className="w-full h-20 text-center text-3xl font-bold" />
              </F>
              <p className="text-sm text-grey">الفرق بيبان بعد ما تأكد بس، وبيتسجل في التدقيق</p>
              <button disabled={pending || !closing || !moneyOk(counted)} title={(pending || !closing || !moneyOk(counted)) ? "كمّل البيانات المطلوبة الأول" : undefined}
                onClick={() => closing && run(
                  () => shiftCloseAction({ shiftId: closing.id, countedCashPiasters: piastersOf(counted) }),
                  () => { setClosingId(null); setCounted(""); },
                )}
                className="btn btn-primary btn-lg w-full">
                {pending ? "بيقفل…" : "اقفل الوردية"}
              </button>
            </>)}

            {actionTab === "open" && (<>
              <h3 className="text-lg">فتح وردية</h3>
              <F label="الفرع">
                <select value={branchId} onChange={(e) => setBranchId(e.target.value)} disabled={isCashier} title={(isCashier) ? "كمّل البيانات المطلوبة الأول" : undefined} className={inp}>
                  {(isCashier && myBranch ? [myBranch] : shops).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </F>
              <F label="عهدة الدرج (ج)">
                <input value={opening} onChange={(e) => setOpening(e.target.value)} inputMode="numeric" placeholder="٠" className={moneyInp} />
              </F>
              <button disabled={pending || !moneyOkOrEmpty(opening)} title={(pending || !moneyOkOrEmpty(opening)) ? "كمّل البيانات المطلوبة الأول" : undefined}
                className="btn btn-primary btn-lg w-full"
                onClick={() => {
                  const openingCashPiasters = piastersOf(opening);
                  const doOpen = (managerToken?: string) => run(
                    () => shiftOpenAction({ branchId, openingCashPiasters, idempotencyKey: openKey.key, managerToken }),
                    () => openKey.rotate());
                  // عهدة فوق ٥٠٠٠ ج محتاجة موافقة مدير (نفس حد الخادم)
                  if (openingCashPiasters > 500000 && data.user.role !== "OWNER")
                    setGate({ title: "موافقة مدير على عهدة الدرج", action: "manager-approve",
                      manager: true, binding: { entityId: branchId, amountPiasters: openingCashPiasters,
                        payloadHash: managerApprovalHash("shift.open", {
                          branchId, openingCashPiasters }) },
                      exec: (mt) => doOpen(mt) });
                  else doOpen();
                }}>
                {pending ? "بيفتح…" : "افتح الوردية"}
              </button>
            </>)}

            {actionTab === "expense" && (<>
              <div>
                <h3 className="text-lg">مصروف من الدرج</h3>
                <p className="text-sm text-grey mt-1">بيتخصم من المتوقع في الدرج وبيتسجل في التدقيق</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <F label="النوع">
                  <select value={expCategory} onChange={(e) => setExpCategory(e.target.value)} className={inp}>
                    {["تشغيل", "نقل", "صيانة", "تغليف", "أخرى"].map((c) => <option key={c} value={c}>{c}</option>)}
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
                onClick={submitExpense} className="btn btn-primary btn-lg w-full">
                {pending ? "بيسجّل…" : "سجّل المصروف"}
              </button>
            </>)}

            {actionTab === "drawer" && (<>
              <div>
                <h3 className="text-lg">إيداع ومسحوبات الدرج</h3>
                <p className="text-sm text-grey mt-1">نقدية تطلع من الدرج المفتوح بقيد وتدقيق</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <F label="النوع">
                  <select value={drawerForm.kind}
                    onChange={(e) => setDrawerForm({ ...drawerForm, kind: e.target.value as "DEPOSIT" | "DRAWING" })}
                    className={inp}>
                    <option value="DEPOSIT">إيداع في البنك</option>
                    <option value="DRAWING">مسحوبات مالك</option>
                  </select>
                </F>
                <F label="المبلغ (ج)">
                  <input value={drawerForm.amount}
                    onChange={(e) => setDrawerForm({ ...drawerForm, amount: e.target.value })}
                    inputMode="numeric" placeholder="٠" className={moneyInp} />
                </F>
              </div>
              <F label="ملحوظة">
                <input value={drawerForm.note}
                  onChange={(e) => setDrawerForm({ ...drawerForm, note: e.target.value })}
                  placeholder="إيداع بنك، مسحوبات…" className={inp} />
              </F>
              <div className="facts compact">
                <div className="fact"><span>الفرع</span><b data-no-i18n>{closing?.branchName ?? myBranch?.name ?? "—"}</b></div>
                <div className="fact"><span>الشرط</span><b>{closing ? "وردية مفتوحة" : "افتح وردية الأول"}</b></div>
              </div>
              <button disabled={pending || !moneyOk(drawerForm.amount) || piastersOf(drawerForm.amount) <= 0 || !closing} title={(pending || !moneyOk(drawerForm.amount) || piastersOf(drawerForm.amount) <= 0 || !closing) ? "كمّل البيانات المطلوبة الأول" : undefined}
                className="btn btn-primary btn-lg w-full"
                onClick={() => {
                  if (!closing) return;
                  const amountPiasters = piastersOf(drawerForm.amount);
                  moneyGate(drawerForm.kind === "DEPOSIT" ? "إيداع من الدرج" : "مسحوبات من الدرج",
                    "drawer", { entityId: closing.branchId, amountPiasters,
                      payloadHash: managerApprovalHash("drawer.cashOut", {
                        branchId: closing.branchId, kind: drawerForm.kind,
                        amountPiasters, note: drawerForm.note || null }) },
                    (stepToken, managerToken) => run(
                      () => drawerCashOutAction({ branchId: closing.branchId, kind: drawerForm.kind,
                        amountPiasters, note: drawerForm.note || undefined,
                        idempotencyKey: drawerKey.key, stepUpToken: stepToken, managerToken }),
                      () => { drawerKey.rotate(); setDrawerForm({ ...drawerForm, amount: "", note: "" }); }));
                }}>
                {pending ? "بيسجّل…" : "سجّل حركة الدرج"}
              </button>
            </>)}
          </div>
        </Section>
      </div>

      {gate && <PinGate title={gate.title} action={gate.action} manager={gate.manager}
        binding={gate.binding} onClose={() => setGate(null)}
        onToken={(tok) => { const g = gate; setGate(null); g.exec(tok); }} />}
    </div>
  );
}
