"use client";
/** الورديات والقفل — مخطط ١١: ورديات صفوف كبيرة، قفل عدّ أعمى في لوح
 *  لوحده (الكاشير بيكتب المعدود والفرق بيبان بعد التأكيد)، وفتح وردية. */
import { useState } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, parseNum } from "@/lib/format";
import { Panel, PinGate, bigInput } from "./shared";
import { expenseAction, shiftCloseAction, shiftOpenAction } from "@/app/actions";
import { useAction, type Notify } from "./use-action";
import { CASHIER_CAPS, cashierNeedsManager } from "@/lib/domain/core";

const timeLabel = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("ar-EG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—";

function BigField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="block text-[17px] text-grey mb-2">{label}</span>
      {children}
    </label>
  );
}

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
  const [expGate, setExpGate] = useState(false);
  const submitExpense = (managerToken?: string) => run(
    () => expenseAction({ branchId: closing?.branchId ?? branchId, category: expCategory, amountPiasters: Math.round(parseNum(expAmount) * 100), note: expNote || undefined, managerToken }),
    () => { setExpAmount(""); setExpNote(""); },
  );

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
    <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
      <Panel className="min-h-0">
        <div className="px-8 pt-7 pb-5 shrink-0">
          <h2 className="text-[28px] font-bold leading-snug">الورديات</h2>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-8 flex flex-col gap-4">
          {rows.map((s) => {
            const hero = s.id === heroId;
            const isOpenShift = s.status === "OPEN";
            // العدّ الأعمى: الكاشير ما يشوفش المتوقع قبل ما يعدّ — لا في الصف ولا في البلاطات.
            const edge = isOpenShift && isCashier ? null
              : isOpenShift
              ? s.expectedNowPiasters ?? s.openingCashPiasters + s.cashSalesPiasters
              : s.countedCashPiasters ?? s.expectedCashPiasters ?? s.openingCashPiasters + s.cashSalesPiasters;
            return (
              <div key={s.id}
                className={`flex items-center gap-5 rounded-[22px] px-7 py-6 shrink-0 flex-wrap ${hero ? "bg-accent text-onaccent ds-elev-hero" : "bg-panel2"}`}>
                <div className="flex-1 min-w-0">
                  <div className="text-[23px] font-bold leading-snug">{s.branchName} — {s.userName}</div>
                  <div className={`facts compact mt-4 ${hero ? "on-accent" : "in-row"}`} style={{gridTemplateColumns:"repeat(auto-fit,minmax(135px,1fr))"}}>
                    <div className="fact"><span>الحالة</span><b>{isOpenShift ? "مفتوحة" : "مقفولة"}</b></div>
                    <div className="fact"><span>اتفتحت</span><b>{timeLabel(s.openedAt)}</b></div>
                    <div className="fact"><span>فاتورة</span><b>{ar(s.invoices)}</b></div>
                    <div className="fact"><span>العهدة</span><b>{egp(s.openingCashPiasters)} ج</b></div>
                    {!(isOpenShift && isCashier) && <div className="fact"><span>مبيعات نقدية</span><b>{egp(s.cashSalesPiasters)} ج</b></div>}
                    {!isOpenShift && <div className="fact"><span>المتوقع</span><b>{s.expectedCashPiasters != null ? `${egp(s.expectedCashPiasters)} ج` : "—"}</b></div>}
                    {!isOpenShift && <div className="fact"><span>المعدود</span><b>{s.countedCashPiasters != null ? `${egp(s.countedCashPiasters)} ج` : "—"}</b></div>}
                    {!isOpenShift && <div className="fact"><span>الفرق</span><b>{s.variancePiasters == null ? "—" : s.variancePiasters === 0 ? "صفر" : `${s.variancePiasters > 0 ? "+" : ""}${egp(s.variancePiasters)} ج`}</b></div>}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-3 flex-1 min-w-[170px] ms-auto">
                  <div className={`text-[26px] sm:text-[30px] font-bold text-end leading-snug ${hero ? "" : "text-accent"}`}>{edge === null ? "لسه ما اتعدّش" : `${egp(edge)} ج`}</div>
                  {isOpenShift && canClose(s) && (
                    <button onClick={() => { setClosingId(s.id); setCounted(""); }}
                      className={`min-h-[52px] px-6 py-2 rounded-[16px] text-[18px] font-bold text-center leading-snug ${hero ? "bg-panel text-accent ds-elev-accent" : closing?.id === s.id ? "bg-pinksoft text-accent" : "bg-panel text-accent hover:bg-pinksoft"}`}>
                      {closing?.id === s.id ? "دي اللي هتتقفل" : "اقفل دي"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {rows.length === 0 && (
            <div className="rounded-[22px] bg-panel2 px-7 py-8 text-[18px] text-grey">
              مفيش ورديات لسه — افتح أول وردية من اللوح اللي جنبك.
            </div>
          )}
        </div>

        <div className="shrink-0 grid grid-cols-1 sm:grid-cols-3 gap-4 px-8 py-6">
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
          <div>
            <h2 className="text-[28px] font-bold leading-snug">قفل الوردية — عدّ أعمى</h2>
            <div className="text-[17px] text-grey mt-2">
              {closing
                ? `${closing.branchName} · ${closing.userName} — عدّ الدرج واكتب الرقم، من غير ما تشوف المفروض`
                : "مفيش وردية مفتوحة تتقفل دلوقتي"}
            </div>
          </div>
          <input value={counted} onChange={(e) => setCounted(e.target.value)} inputMode="numeric"
            placeholder="٠" aria-label="المعدود في الدرج (ج)"
            className="w-full h-[88px] bg-panel2 rounded-[20px] px-6 text-center text-[40px] font-bold outline-none focus:ring-[3px] focus:ring-accentlight/40 placeholder:text-faint" />
          <div className="flex items-center gap-5 rounded-[22px] bg-panel2 px-7 py-6">
            <div className="flex-1 min-w-0">
              <div className="text-[21px] font-bold leading-snug">الفرق بعد العدّ</div>
              <div className="text-[17px] text-grey mt-2">بيبان بعد ما تأكد بس، وبيتسجل في التدقيق</div>
            </div>
            <div className="text-[28px] font-bold text-grey whitespace-nowrap shrink-0">— ج</div>
          </div>
          <button disabled={pending || !closing || !counted}
            onClick={() => closing && run(
              () => shiftCloseAction({ shiftId: closing.id, countedCashPiasters: Math.round(parseNum(counted) * 100) }),
              () => { setClosingId(null); setCounted(""); },
            )}
            className="h-[68px] rounded-[18px] bg-accent text-onaccent text-[21px] font-bold ds-press hover:bg-accentlight disabled:opacity-45 disabled:shadow-none shrink-0">
            {pending ? "بيقفل…" : "اقفل الوردية"}
          </button>

          <div className="pt-3">
            <h2 className="text-[28px] font-bold leading-snug">فتح وردية</h2>
          </div>
          <BigField label="الفرع">
            <select value={branchId} onChange={(e) => setBranchId(e.target.value)} disabled={isCashier} className={`${bigInput} cursor-pointer`}>
              {(isCashier && myBranch ? [myBranch] : shops).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </BigField>
          <BigField label="عهدة الدرج (ج)">
            <input value={opening} onChange={(e) => setOpening(e.target.value)} inputMode="numeric" className={`${bigInput} text-[26px] font-bold`} />
          </BigField>
          <button disabled={pending}
            onClick={() => run(
              () => shiftOpenAction({ branchId, openingCashPiasters: Math.round(parseNum(opening) * 100) }),
            )}
            className="h-[64px] rounded-[18px] bg-panel2 text-ink text-[20px] font-bold hover:bg-pinksoft disabled:opacity-45 shrink-0">
            {pending ? "بيفتح…" : "افتح الوردية"}
          </button>

          <div className="pt-3">
            <h2 className="text-[28px] font-bold leading-snug">مصروف من الدرج</h2>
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
          <button disabled={pending || !expAmount}
            onClick={() => cashierNeedsManager(data.user.role, Math.round(parseNum(expAmount) * 100), CASHIER_CAPS.expensePiasters)
              ? setExpGate(true) : submitExpense()}
            className="h-[64px] rounded-[18px] bg-panel2 text-accent text-[20px] font-bold hover:bg-pinksoft disabled:opacity-45 shrink-0">
            {pending ? "بيسجّل…" : "سجّل المصروف"}
          </button>
        </div>
      </Panel>
  {expGate && <PinGate manager title="موافقة مدير على المصروف" action="manager-approve"
      onClose={() => setExpGate(false)}
      onToken={(tok) => { setExpGate(false); submitExpense(tok); }} />}
    </div>
  );
}
