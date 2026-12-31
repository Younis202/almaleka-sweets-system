"use client";
/** الورديات والقفل — مخطط ١١: ورديات صفوف كبيرة، قفل عدّ أعمى في لوح
 *  لوحده (الكاشير بيكتب المعدود والفرق بيبان بعد التأكيد)، وفتح وردية. */
import { useState } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, parseNum, formatLocale } from "@/lib/format";
import { Panel, PinGate, bigInput, useIdempotencyKey, BigField , ShowMore } from "./shared";
import { moneyOk, moneyOkOrEmpty, piastersOf } from "./money-input";
import { drawerCashOutAction, expenseAction, shiftCloseAction, shiftOpenAction } from "@/app/actions";
import { useAction, type Notify } from "./use-action";
import { managerApprovalHash, roleCap } from "@/lib/domain/core";

const timeLabel = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(formatLocale() === "en" ? "en-GB" : "ar-EG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—";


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
  const { pending, run } = useAction(notify);
  const expenseKey = useIdempotencyKey();
  const openKey = useIdempotencyKey();
  const [gate, setGate] = useState<null | { title: string; action: string; manager?: boolean;
    binding?: { entityId?: string; amountPiasters?: number; payloadHash?: string };
    exec: (token: string) => void }>(null);
  const drawerKey = useIdempotencyKey();
  const [drawerForm, setDrawerForm] = useState({ kind: "DEPOSIT" as "DEPOSIT" | "DRAWING",
    amount: "", note: "" });
  const [actionTab, setActionTab] = useState<"close" | "open" | "expense" | "drawer">("close");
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

  const open = data.shifts.filter((s) => s.status === "OPEN");
  const closed = data.shifts.filter((s) => s.status === "CLOSED");
  const variances = closed.filter((s) => (s.variancePiasters ?? 0) !== 0);
  const drawer = open.reduce((a, s) => a + (s.expectedNowPiasters ?? s.openingCashPiasters + s.cashSalesPiasters), 0);
  const cashSales = open.reduce((a, s) => a + s.cashSalesPiasters, 0);
  const rows = [...data.shifts].sort((a, b) =>
    Number(b.status === "OPEN") - Number(a.status === "OPEN") ||
    new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime());
  const heroId = open.length ? rows.find((s) => s.status === "OPEN")?.id : undefined;
  const canClose = (s: (typeof data.shifts)[number]) => !isCashier || s.userId === data.user.id;
  const closing = data.shifts.find((s) => s.id === closingId && s.status === "OPEN" && canClose(s))
    ?? rows.find((s) => s.status === "OPEN" && canClose(s));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-5 items-start">
      <Panel className="min-h-0">
        <div className="px-5 sm:px-7 pt-6 pb-4 shrink-0">
          <h2 className="text-[26px] font-bold leading-snug">الورديات</h2>
        </div>

        <div className="px-5 sm:px-7 pb-6 flex flex-col gap-3">
          <ShowMore initial={6}>{rows.map((s) => {
            const hero = s.id === heroId;
            const isOpenShift = s.status === "OPEN";
            // العدّ الأعمى: الكاشير ما يشوفش المتوقع قبل ما يعدّ — لا في الصف ولا في البلاطات.
            const edge = isOpenShift && isCashier ? null
              : isOpenShift
              ? s.expectedNowPiasters ?? s.openingCashPiasters + s.cashSalesPiasters
              : s.countedCashPiasters ?? s.expectedCashPiasters ?? s.openingCashPiasters + s.cashSalesPiasters;
            return (
              <div key={s.id}
                className={`rounded-[22px] px-5 sm:px-6 py-4 shrink-0 ${hero ? "bg-pinksoft ring-2 ring-accent/35" : "bg-panel2"}`}>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                  <div className="flex-1 min-w-[min(200px,100%)]">
                    <div className="text-[22px] font-bold leading-snug"><span data-no-i18n>{s.branchName}</span> — <span data-no-i18n>{s.userName}</span></div>
                    <div className="text-[16px] text-grey mt-1">{isOpenShift ? "مفتوحة" : "مقفولة"} · اتفتحت {timeLabel(s.openedAt)} · {ar(s.invoices)} فاتورة</div>
                  </div>
                  <div className="text-[26px] font-bold leading-none text-accent whitespace-nowrap">{edge === null ? "لسه ما اتعدّش" : `${egp(edge)} ج`}</div>
                  {isOpenShift && canClose(s) && (
                    <button onClick={() => { setClosingId(s.id); setCounted(""); setActionTab("close"); }}
                      className={`min-h-[52px] px-6 rounded-[16px] text-[17px] font-bold whitespace-nowrap ${hero ? "bg-panel text-accent ds-elev-accent" : closing?.id === s.id ? "bg-pinksoft text-accent" : "bg-panel text-accent hover:bg-pinksoft"}`}>
                      {closing?.id === s.id ? "دي اللي هتتقفل" : "اقفل دي"}
                    </button>
                  )}
                </div>
                <details className="mt-1">
                  <summary className="min-h-[44px] flex items-center cursor-pointer list-none text-[16px] font-bold text-accent">التفاصيل</summary>
                  <div className="facts compact in-row pb-2" style={{gridTemplateColumns:"repeat(auto-fit,minmax(min(135px,46%),1fr))"}}>
                    <div className="fact"><span>الحالة</span><b>{isOpenShift ? "مفتوحة" : "مقفولة"}</b></div>
                    <div className="fact"><span>اتفتحت</span><b>{timeLabel(s.openedAt)}</b></div>
                    <div className="fact"><span>فاتورة</span><b>{ar(s.invoices)}</b></div>
                    <div className="fact"><span>العهدة</span><b>{egp(s.openingCashPiasters)} ج</b></div>
                    {!(isOpenShift && isCashier) && <div className="fact"><span>مبيعات نقدية</span><b>{egp(s.cashSalesPiasters)} ج</b></div>}
                    {!isOpenShift && <div className="fact"><span>المتوقع</span><b>{s.expectedCashPiasters != null ? `${egp(s.expectedCashPiasters)} ج` : "—"}</b></div>}
                    {!isOpenShift && <div className="fact"><span>المعدود</span><b>{s.countedCashPiasters != null ? `${egp(s.countedCashPiasters)} ج` : "—"}</b></div>}
                    {!isOpenShift && <div className="fact"><span>الفرق</span><b>{s.variancePiasters == null ? "—" : s.variancePiasters === 0 ? "صفر" : `${s.variancePiasters > 0 ? "+" : ""}${egp(s.variancePiasters)} ج`}</b></div>}
                  </div>
                </details>
              </div>
            );
          })}</ShowMore>
          {rows.length === 0 && (
            <div className="rounded-[22px] bg-panel2 px-7 py-8 text-[18px] text-grey">
              مفيش ورديات لسه — افتح أول وردية من اللوح اللي جنبك.
            </div>
          )}
        </div>

        <div className="shrink-0 grid grid-cols-1 min-[560px]:grid-cols-3 gap-3 px-5 sm:px-7 pb-6 items-stretch">
          {(isCashier ? [
            { label: "ورديتك", value: open.some((s) => s.userId === data.user.id) ? "مفتوحة" : "مقفولة", sub: "العدّ الأعمى آخر اليوم" },
            { label: "ورديات مفتوحة في فرعك", value: ar(open.length), sub: open.length ? "لسه ما اتقفلتش" : "كله مقفول" },
            { label: "مقفولة بفرق", value: ar(variances.length), sub: variances.length ? "الفرق بيبان بعد العدّ بس" : "مفيش فروق في المقفولة" },
          ] : [
            { label: "في الأدراج دلوقتي", value: `${egp(drawer)} ج`, sub: "المتوقع بنفس حساب القفل" },
            { label: "ورديات مفتوحة", value: ar(open.length), sub: open.length ? "لسه ما اتقفلتش" : "كله مقفول" },
            {
              label: "مبيعات نقدية في المفتوحة", value: `${egp(cashSales)} ج`,
              sub: variances.length
                ? `${ar(variances.length)} مقفولة بفرق · آخر فرق ${closed[0]?.variancePiasters != null ? `${egp(closed[0].variancePiasters)} ج` : "—"}`
                : "مفيش فروق في المقفولة",
            },
          ]).map((t) => (
            <div key={t.label} className="bg-panel2 rounded-[22px] px-5 py-4 min-w-0 h-full">
              <div className="text-[16px] text-grey">{t.label}</div>
              <div className="text-[clamp(22px,2.4vw,34px)] font-bold leading-tight mt-2">{t.value}</div>
              <div className="text-[16px] text-grey mt-1.5">{t.sub}</div>
            </div>
          ))}
        </div>
      </Panel>

      <Panel className="min-h-0">
        <div className="px-5 sm:px-7 pt-6 pb-6 flex flex-col gap-5">
          <div className="grid grid-cols-2 gap-2.5" role="tablist" aria-label="حركات الوردية والدرج">
            {([["close", "قفل الوردية"], ["open", "فتح وردية"], ["expense", "مصروف من الدرج"], ["drawer", "إيداع ومسحوبات"]] as const).map(([k, label]) => (
              <button key={k} role="tab" aria-selected={actionTab === k} onClick={() => setActionTab(k)}
                className={`min-h-[52px] px-3 rounded-full text-[17px] leading-snug ${actionTab === k ? "bg-accent text-onaccent font-bold ds-elev-accent" : "bg-panel2 font-semibold hover:text-accent"}`}>
                {label}</button>
            ))}
          </div>
          {actionTab === "close" && (<>
          <div>
            <h2 className="text-[24px] font-bold leading-snug">قفل الوردية — عدّ أعمى</h2>
            <div className="text-[17px] text-grey mt-2">
              {closing
                ? <><span data-no-i18n>{closing.branchName} · {closing.userName}</span> — عدّ الدرج واكتب الرقم، من غير ما تشوف المفروض</>
                : "مفيش وردية مفتوحة تتقفل دلوقتي"}
            </div>
          </div>
          <input value={counted} onChange={(e) => setCounted(e.target.value)} inputMode="numeric"
            placeholder="٠" aria-label="المعدود في الدرج (ج)"
            className="w-full h-[88px] bg-panel2 rounded-[20px] px-6 text-center text-[40px] font-bold outline-none focus:ring-[3px] focus:ring-accentlight/40 placeholder:text-faint" />
          <p className="text-[17px] text-grey">الفرق بعد العدّ <b className="text-ink">— ج</b> · بيبان بعد ما تأكد بس، وبيتسجل في التدقيق</p>
          <button disabled={pending || !closing || !moneyOk(counted)}
            onClick={() => closing && run(
              () => shiftCloseAction({ shiftId: closing.id, countedCashPiasters: piastersOf(counted) }),
              () => { setClosingId(null); setCounted(""); },
            )}
            className="h-[68px] rounded-[18px] bg-accent text-onaccent text-[22px] font-bold ds-press hover:bg-accentlight disabled:hover:bg-accent disabled:opacity-45 disabled:shadow-none shrink-0">
            {pending ? "بيقفل…" : "اقفل الوردية"}
          </button>
          </>)}

          {actionTab === "open" && (<>
          <h2 className="text-[24px] font-bold leading-snug">فتح وردية</h2>
          <BigField label="الفرع">
            <select value={branchId} onChange={(e) => setBranchId(e.target.value)} disabled={isCashier} className={`${bigInput} cursor-pointer`}>
              {(isCashier && myBranch ? [myBranch] : shops).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </BigField>
          <BigField label="عهدة الدرج (ج)">
            <input value={opening} onChange={(e) => setOpening(e.target.value)} inputMode="numeric" className={`${bigInput} text-[26px] font-bold`} />
          </BigField>
          <button disabled={pending || !moneyOkOrEmpty(opening)}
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
            }}
            className="h-[64px] rounded-[18px] bg-panel2 text-ink text-[20px] font-bold hover:bg-pinksoft disabled:opacity-45 shrink-0">
            {pending ? "بيفتح…" : "افتح الوردية"}
          </button>
          </>)}

          {actionTab === "expense" && (<>
          <div>
            <h2 className="text-[24px] font-bold leading-snug">مصروف من الدرج</h2>
            <div className="text-[17px] text-grey mt-2">بيتخصم من المتوقع في الدرج وبيتسجل في التدقيق</div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <BigField label="النوع">
              <select value={expCategory} onChange={(e) => setExpCategory(e.target.value)} className={`${bigInput} cursor-pointer`}>
                {["تشغيل", "نقل", "صيانة", "تغليف", "أخرى"].map((c) => <option key={c} value={c}>{c}</option>)}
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
            onClick={submitExpense}
            className="h-[64px] rounded-[18px] bg-panel2 text-accent text-[20px] font-bold hover:bg-pinksoft disabled:opacity-45 shrink-0">
            {pending ? "بيسجّل…" : "سجّل المصروف"}
          </button>
          </>)}

          {actionTab === "drawer" && (<>
          <div>
            <h2 className="text-[24px] font-bold leading-snug">إيداع ومسحوبات الدرج</h2>
            <div className="text-[17px] font-semibold text-accent mt-2">نقدية تطلع من الدرج المفتوح بقيد وتدقيق</div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <BigField label="النوع">
              <select value={drawerForm.kind}
                onChange={(e) => setDrawerForm({ ...drawerForm, kind: e.target.value as "DEPOSIT" | "DRAWING" })}
                className={`${bigInput} cursor-pointer`}>
                <option value="DEPOSIT">إيداع في البنك</option>
                <option value="DRAWING">مسحوبات مالك</option>
              </select>
            </BigField>
            <BigField label="المبلغ (ج)">
              <input value={drawerForm.amount}
                onChange={(e) => setDrawerForm({ ...drawerForm, amount: e.target.value })}
                inputMode="numeric" placeholder="٠" className={`${bigInput} text-[26px] font-bold`} />
            </BigField>
          </div>
          <BigField label="ملحوظة">
            <input value={drawerForm.note}
              onChange={(e) => setDrawerForm({ ...drawerForm, note: e.target.value })}
              placeholder="إيداع بنك، مسحوبات…" className={bigInput} />
          </BigField>
          <div className="facts on-panel shrink-0">
            <div className="fact"><span>الفرع</span><b data-no-i18n>{closing?.branchName ?? myBranch?.name ?? "—"}</b></div>
            <div className="fact"><span>الشرط</span><b>{closing ? "وردية مفتوحة" : "افتح وردية الأول"}</b></div>
          </div>
          <button disabled={pending || !moneyOk(drawerForm.amount) || piastersOf(drawerForm.amount) <= 0 || !closing}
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
            }}
            className="h-[64px] rounded-[18px] bg-panel2 text-accent text-[20px] font-bold hover:bg-pinksoft disabled:opacity-45 shrink-0">
            {pending ? "بيسجّل…" : "سجّل حركة الدرج"}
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
