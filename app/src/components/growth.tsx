"use client";
/** الناس والتوصيل — مرتبات وحضور، توصيل، ولاء، فاتورة إلكترونية.
 *  نفس لغة بقية السيستم: تبويبات فوق من غير عنوان مكرر ولا شرح،
 *  قرار اليوم في لوح مارون، وصفوف مضغوطة كل رقم فيها له مكان ثابت. */
import { useState } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, parseNum, unitLabel } from "@/lib/format";
import { Panel, StatusText, bigInputOnSoft as input, type Tone } from "./shared";
import {
  attendanceMarkAction, payrollPayAction, deliveryCreateAction, deliveryAdvanceAction,
  loyaltyRedeemAction, etaQueueAction, etaRetryAction, employeeCreateAction,
  payrollAdvanceAction, customerCreateAction, deliveryCancelAction, etaRetryQueueAction,
} from "@/app/actions";
import { useAction, type Notify } from "./use-action";
import { ROLE_LABEL, type Role } from "@/lib/domain/core";

const ATTENDANCE = [["PRESENT", "حاضر"], ["LATE", "متأخر"], ["ABSENT", "غايب"]] as const;
const DELIVERY: Record<string, { label: string; tone: Tone; next?: string }> = {
  NEW: { label: "جديد", tone: "warning", next: "ابدأ التحضير" },
  PREPARING: { label: "بيتحضّر", tone: "info", next: "طلّعه للتوصيل" },
  OUT_FOR_DELIVERY: { label: "في الطريق", tone: "info", next: "اتسلّم" },
  DELIVERED: { label: "اتسلّم", tone: "success" },
  CANCELLED: { label: "اتلغى", tone: "danger" },
};
const ETA: Record<string, { label: string; tone: Tone }> = {
  QUEUED: { label: "في الطابور", tone: "warning" },
  READY: { label: "جاهزة", tone: "info" },
  SUBMITTED: { label: "اتبعتت", tone: "success" },
  FAILED: { label: "فشلت", tone: "danger" },
};
const PAY: Record<string, string> = { CASH: "كاش", CARD: "كارت", WALLET: "محفظة" };
const OPEN = ["NEW", "PREPARING", "OUT_FOR_DELIVERY"];
/** الصفر العربي نقطة صغيرة بتضيع في الرقم الكبير — بيتكتب كلمة. */
const bigNum = (n: number) => (n === 0 ? "صفر" : ar(n));
const money = (piasters: number) => (piasters === 0 ? "صفر" : `${egp(piasters)} ج`);

const rowBtn = "min-h-[52px] px-6 rounded-[14px] bg-pinksoft text-accent text-[18px] font-bold hover:bg-accent hover:text-onaccent disabled:opacity-45 whitespace-nowrap shrink-0";
const row = "rounded-[20px] bg-panel2 px-6 py-5 shrink-0";
const sub = "text-[16px] text-accentlight mt-1.5 leading-relaxed";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="block text-[16px] font-semibold text-accentlight mb-2.5">{label}</span>
      {children}
    </label>
  );
}

/** لوح القرار: الرقم اللي يهم النهاردة، تحته حقائق قصيرة، وزر واحد. */
function Decision({ label, value, unit, facts, action }: {
  label: string; value: string; unit?: string;
  facts: [string, string][]; action?: React.ReactNode;
}) {
  return (
    <section className="rounded-[26px] bg-accent text-onaccent px-7 py-7 ds-elev-hero shrink-0 xl:sticky xl:top-0">
      <div className="text-[17px] font-semibold text-onaccent/75">{label}</div>
      <div className="mt-3 flex items-baseline gap-2.5 flex-wrap">
        <span className="text-[58px] font-bold leading-none">{value}</span>
        {unit && <span className="text-[20px] font-semibold text-onaccent/75">{unit}</span>}
      </div>
      <dl className="mt-6 flex flex-col gap-3">
        {facts.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-4">
            <dt className="text-[16px] text-onaccent/75">{k}</dt>
            <dd className="text-[19px] font-bold whitespace-nowrap">{v}</dd>
          </div>
        ))}
      </dl>
      {action && <div className="mt-7">{action}</div>}
    </section>
  );
}
const decisionBtn = "w-full min-h-[60px] px-6 rounded-[16px] bg-panel text-accent text-[19px] font-bold ds-elev-accent hover:bg-pinksoft disabled:opacity-45 disabled:shadow-none";

type Tab = "people" | "delivery" | "loyalty" | "eta";

export default function Growth({ data, notify }: { data: Snapshot; notify: Notify }) {
  const { pending, run } = useAction(notify);
  const [tab, setTab] = useState<Tab>("people");
  const [payConfirm, setPayConfirm] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [peopleForm, setPeopleForm] = useState<"employee" | "advance" | null>(null);
  const [emp, setEmp] = useState({ name: "", role: "", branchId: "", monthly: "", rest: "5", phone: "" });
  const [adv, setAdv] = useState({ employeeId: "", amount: "", note: "" });
  const [custForm, setCustForm] = useState(false);
  const [cust, setCust] = useState({ name: "", phone: "", address: "", branchId: "" });
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [redeemId, setRedeemId] = useState<string | null>(null);
  const [redeemPts, setRedeemPts] = useState("");
  const shops = data.branches.filter((b) => b.kind === "SHOP");
  const [form, setForm] = useState({
    customerName: "", phone: "", address: "",
    branchId: shops[0]?.id ?? data.branches[0]?.id ?? "",
    productId: data.products[0]?.id ?? "", qty: "", paymentMethod: "CASH",
  });

  const { payroll, delivery, loyalty, eta } = data.growth;
  const people = payroll.employees;
  const present = people.filter((p) => p.todayStatus === "PRESENT" || p.todayStatus === "LATE").length;
  const unmarked = people.filter((p) => !p.todayStatus).length;
  const dueOf = (p: (typeof people)[number]) => Math.max(0, p.netPiasters - p.paidPiasters);
  const payrollDue = people.reduce((a, p) => a + dueOf(p), 0);
  const firstDue = people.find((p) => dueOf(p) > 0);

  const openOrders = delivery.orders.filter((o) => OPEN.includes(o.status));
  const doneOrders = delivery.orders.filter((o) => !OPEN.includes(o.status));
  const product = data.products.find((p) => p.id === form.productId);
  const formTotal = product ? Math.round(product.pricePiasters * parseNum(form.qty)) : 0;

  const customers = loyalty.customers;
  const pointsOut = customers.reduce((a, c) => a + c.points, 0);

  const setting = (k: string) => data.settings.find((s) => s.key === k)?.value ?? "";
  const etaReady = Boolean(setting("eta.taxId") && setting("eta.branchCode")
    && setting("eta.activityCode") && setting("eta.cert") === "1");
  const etaWaiting = eta.queued + eta.ready;

  const tabs: [Tab, string, number][] = [
    ["people", "الناس والمرتبات", unmarked],
    ["delivery", "التوصيل", delivery.openCount],
    ["loyalty", "الزباين والولاء", 0],
    ["eta", "الفاتورة الإلكترونية", eta.failed],
  ];

  return (
    <Panel className="flex-1 min-h-0">
      <div className="px-6 sm:px-8 pt-6 pb-5 shrink-0 flex flex-wrap gap-3" role="tablist" aria-label="الناس والتوصيل">
        {tabs.map(([k, label, count]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`min-h-[52px] px-6 rounded-full text-[18px] ${tab === k
              ? "bg-accent text-onaccent font-bold ds-elev-accent"
              : "bg-panel2 font-semibold hover:text-accent"}`}>
            {label}
            {count > 0 && <span className={tab === k ? "text-onaccent/75" : "text-accent"}> · {ar(count)}</span>}
          </button>
        ))}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-6 sm:px-8 pb-8">
        {tab === "people" && (
          <div className="grid grid-cols-1 xl:grid-cols-[360px_1fr] gap-5 items-start">
            <Decision
              label="حاضرين النهاردة"
              value={bigNum(present)} unit={`من ${ar(people.length)}`}
              facts={[
                ["لسه ما اتسجلش", bigNum(unmarked)],
                ["مرتبات مستحقة", money(payrollDue)],
                ["الشهر", payroll.periodLabel],
                ["اتصرف منها", money(payroll.totalPaidPiasters)],
              ]}
              action={<>
                {firstDue ? (
                  <button disabled={pending} className={decisionBtn}
                    onClick={() => setPayConfirm(firstDue.id)}>
                    اصرف <span data-no-i18n>{firstDue.name}</span> — {egp(dueOf(firstDue))} ج
                  </button>
                ) : <button disabled className={decisionBtn}>المرتبات خالصة</button>}
                <div className="flex gap-3 mt-3">
                  <button aria-pressed={peopleForm === "employee"} onClick={() => setPeopleForm(peopleForm === "employee" ? null : "employee")}
                    className="flex-1 min-h-[54px] px-4 rounded-[16px] bg-white/13 text-onaccent text-[18px] font-bold hover:bg-white/20">موظف جديد</button>
                  <button aria-pressed={peopleForm === "advance"} onClick={() => setPeopleForm(peopleForm === "advance" ? null : "advance")}
                    className="flex-1 min-h-[54px] px-4 rounded-[16px] bg-white/13 text-onaccent text-[18px] font-bold hover:bg-white/20">سلفة جديدة</button>
                </div>
              </>}
            />
            <div className="flex flex-col gap-3 min-w-0">
              {peopleForm === "employee" && (
                <div className="rounded-[22px] bg-pinksoft px-6 py-6 shrink-0">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <Field label="اسم الموظف">
                      <input value={emp.name} autoFocus placeholder="الاسم بالكامل"
                        onChange={(e) => setEmp({ ...emp, name: e.target.value })} className={input} />
                    </Field>
                    <Field label="الشغلانة">
                      <input value={emp.role} placeholder="كاشير، شيف، سائق…"
                        onChange={(e) => setEmp({ ...emp, role: e.target.value })} className={input} list="almaleka-roles" />
                      <datalist id="almaleka-roles">
                        {[...new Set(people.map((x) => x.role))].map((r) => <option key={r} value={r} />)}
                      </datalist>
                    </Field>
                    <Field label="المرتب الشهري (ج)">
                      <input value={emp.monthly} inputMode="decimal" placeholder="٠"
                        onChange={(e) => setEmp({ ...emp, monthly: e.target.value })} className={input} />
                    </Field>
                    <Field label="المكان">
                      <select value={emp.branchId} onChange={(e) => setEmp({ ...emp, branchId: e.target.value })}
                        className={`${input} ps-5 pe-11 cursor-pointer`}>
                        <option value="">من غير فرع</option>
                        {data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                      </select>
                    </Field>
                    <Field label="يوم الراحة">
                      <select value={emp.rest} onChange={(e) => setEmp({ ...emp, rest: e.target.value })}
                        className={`${input} ps-5 pe-11 cursor-pointer`}>
                        {[["5", "الجمعة"], ["6", "السبت"], ["0", "الأحد"], ["1", "الاثنين"], ["2", "الثلاثاء"], ["3", "الأربعاء"], ["4", "الخميس"]]
                          .map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    </Field>
                    <Field label="الموبايل (اختياري)">
                      <input value={emp.phone} inputMode="tel" placeholder="٠١٠٠٠٠٠٠٠٠٠"
                        onChange={(e) => setEmp({ ...emp, phone: e.target.value })} className={input} />
                    </Field>
                  </div>
                  <button disabled={pending || !emp.name.trim() || !emp.role.trim() || parseNum(emp.monthly) <= 0}
                    onClick={() => run(() => employeeCreateAction({
                      name: emp.name.trim(), role: emp.role.trim(),
                      branchId: emp.branchId || undefined,
                      monthlyPiasters: Math.round(parseNum(emp.monthly) * 100),
                      restWeekday: Number(emp.rest), phone: emp.phone.trim() || undefined,
                    }), () => { setPeopleForm(null); setEmp({ name: "", role: "", branchId: "", monthly: "", rest: "5", phone: "" }); })}
                    className="mt-6 w-full h-[64px] rounded-[16px] bg-accent text-onaccent text-[20px] font-bold ds-press hover:bg-accentlight disabled:opacity-45 disabled:shadow-none">
                    {pending ? "بيعمل…" : "اعمل الموظف"}
                  </button>
                </div>
              )}
              {peopleForm === "advance" && (
                <div className="rounded-[22px] bg-pinksoft px-6 py-6 shrink-0">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <Field label="الموظف">
                      <select value={adv.employeeId || people[0]?.id || ""} onChange={(e) => setAdv({ ...adv, employeeId: e.target.value })}
                        className={`${input} ps-5 pe-11 cursor-pointer`}>
                        {people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    </Field>
                    <Field label="مبلغ السلفة (ج)">
                      <input value={adv.amount} autoFocus inputMode="decimal" placeholder="٠"
                        onChange={(e) => setAdv({ ...adv, amount: e.target.value })} className={input} />
                    </Field>
                    <div className="md:col-span-2">
                      <Field label="ملحوظة (اختياري)">
                        <input value={adv.note} placeholder="سبب السلفة…"
                          onChange={(e) => setAdv({ ...adv, note: e.target.value })} className={input} />
                      </Field>
                    </div>
                  </div>
                  <button disabled={pending || !(adv.employeeId || people[0]?.id) || parseNum(adv.amount) <= 0}
                    onClick={() => run(() => payrollAdvanceAction({
                      employeeId: adv.employeeId || people[0].id,
                      amountPiasters: Math.round(parseNum(adv.amount) * 100),
                      note: adv.note.trim() || undefined,
                    }), () => { setPeopleForm(null); setAdv({ employeeId: "", amount: "", note: "" }); })}
                    className="mt-6 w-full h-[64px] rounded-[16px] bg-accent text-onaccent text-[20px] font-bold ds-press hover:bg-accentlight disabled:opacity-45 disabled:shadow-none">
                    {pending ? "بيسجّل…" : "سجّل السلفة"}
                  </button>
                </div>
              )}
              {people.map((p) => (
                <div key={p.id} className={row}>
                  <div className="flex items-center gap-5 flex-wrap">
                    <div className="flex-1 min-w-[190px]">
                      <div data-no-i18n className="text-[21px] font-bold leading-snug">{p.name}</div>
                      <div className="facts compact in-row mt-3" style={{gridTemplateColumns:"repeat(auto-fit,minmax(125px,1fr))"}}>
                        <div className="fact"><span>الشغلانة</span><b>{ROLE_LABEL[p.role as Role] ?? p.role}</b></div>
                        {p.branchName && <div className="fact"><span>المكان</span><b>{p.branchName}</b></div>}
                        <div className="fact"><span>حضر</span><b>{ar(p.presentDays)} يوم</b></div>
                        {p.absentDays > 0 && <div className="fact danger"><span>غاب</span><b>{ar(p.absentDays)} يوم</b></div>}
                        {p.advancesPiasters > 0 && <div className="fact"><span>سلفة</span><b>{egp(p.advancesPiasters)} ج</b></div>}
                      </div>
                    </div>
                    <div className="text-end shrink-0 min-w-[110px]">
                      <div className="text-[26px] font-bold leading-none text-accent">{egp(dueOf(p))} ج</div>
                      <div className="text-[16px] font-semibold text-accentlight mt-1.5">
                        {dueOf(p) > 0 ? "مستحق" : "خالص"}
                      </div>
                    </div>
                    {dueOf(p) > 0 && (payConfirm === p.id ? (
                      <span className="flex gap-2.5">
                        <button disabled={pending} className={rowBtn}
                          onClick={() => run(() => payrollPayAction(p.id), () => setPayConfirm(null))}>
                          {pending ? "بيصرف…" : "أكّد الصرف"}
                        </button>
                        <button disabled={pending} onClick={() => setPayConfirm(null)}
                          className="min-h-[52px] px-5 rounded-[14px] bg-panel text-grey text-[18px] font-bold hover:text-ink disabled:opacity-45">
                          إلغاء
                        </button>
                      </span>
                    ) : (
                      <button disabled={pending} className={rowBtn} onClick={() => setPayConfirm(p.id)}>
                        اصرف
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2.5 mt-4 flex-wrap" role="group" aria-label={`حضور ${p.name}`}>
                    {ATTENDANCE.map(([value, label]) => (
                      <button key={value} disabled={pending} aria-pressed={p.todayStatus === value}
                        onClick={() => run(() => attendanceMarkAction(p.id, value))}
                        className={`min-h-[48px] px-6 rounded-full text-[17px] disabled:opacity-45 ${p.todayStatus === value
                          ? value === "ABSENT" ? "bg-danger text-onaccent font-bold" : "bg-accent text-onaccent font-bold"
                          : "bg-panel font-semibold hover:text-accent"}`}>
                        {label}
                      </button>
                    ))}
                    {!p.todayStatus && (
                      <span className="self-center text-[16px] font-semibold text-warn">لسه ما اتسجلش</span>
                    )}
                  </div>
                </div>
              ))}
              {people.length === 0 && (
                <div className="rounded-[20px] bg-panel2 px-6 py-4 text-[18px] text-grey shrink-0">مفيش موظفين مسجلين لسه.</div>
              )}
            </div>
          </div>
        )}

        {tab === "delivery" && (
          <div className="grid grid-cols-1 xl:grid-cols-[360px_1fr] gap-5 items-start">
            <Decision
              label="طلبات مفتوحة"
              value={bigNum(delivery.openCount)} unit="طلب"
              facts={[
                ["قيمة المفتوح", money(openOrders.reduce((a, o) => a + o.totalPiasters, 0))],
                ["توصيل النهاردة", money(delivery.todayRevenuePiasters)],
              ]}
              action={
                <button className={decisionBtn} onClick={() => setFormOpen((v) => !v)}>
                  {formOpen ? "اقفل الطلب" : "طلب توصيل جديد"}
                </button>
              }
            />
            <div className="flex flex-col gap-3 min-w-0">
              {formOpen && (
                <div className="rounded-[22px] bg-pinksoft px-6 py-6 shrink-0">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <Field label="الزبون">
                      <input value={form.customerName} autoFocus placeholder="اسم اللي هيستلم"
                        onChange={(e) => setForm({ ...form, customerName: e.target.value })} className={input} />
                    </Field>
                    <Field label="الموبايل">
                      <input value={form.phone} inputMode="tel" placeholder="٠١٠٠٠٠٠٠٠٠٠"
                        onChange={(e) => setForm({ ...form, phone: e.target.value })} className={input} />
                    </Field>
                    <div className="md:col-span-2">
                      <Field label="العنوان">
                        <input value={form.address} placeholder="الشارع والحي وعلامة قريبة"
                          onChange={(e) => setForm({ ...form, address: e.target.value })} className={input} />
                      </Field>
                    </div>
                    <Field label="الصنف">
                      <select value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })}
                        className={`${input} ps-5 pe-11 cursor-pointer`}>
                        {data.products.map((p) => (
                          <option key={p.id} value={p.id}>{p.name} — {egp(p.pricePiasters)} ج/{unitLabel(p.sellBy)}</option>
                        ))}
                      </select>
                    </Field>
                    <Field label={`الكمية (${product ? unitLabel(product.sellBy) : "قطعة"})`}>
                      <input value={form.qty} inputMode="decimal" placeholder="٠"
                        onChange={(e) => setForm({ ...form, qty: e.target.value })} className={input} />
                    </Field>
                    <Field label="من فرع">
                      <select value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })}
                        className={`${input} ps-5 pe-11 cursor-pointer`}>
                        {(shops.length ? shops : data.branches).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                      </select>
                    </Field>
                    <Field label="الدفع">
                      <select value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })}
                        className={`${input} ps-5 pe-11 cursor-pointer`}>
                        <option value="CASH">كاش عند الاستلام</option>
                        <option value="CARD">كارت</option>
                        <option value="WALLET">محفظة</option>
                      </select>
                    </Field>
                  </div>
                  <button
                    disabled={pending || !form.customerName.trim() || !form.phone.trim() || !form.address.trim()
                      || !form.branchId || !form.productId || parseNum(form.qty) <= 0}
                    onClick={() => run(
                      () => deliveryCreateAction({
                        customerName: form.customerName.trim(), phone: form.phone.trim(),
                        address: form.address.trim(), branchId: form.branchId, productId: form.productId,
                        qtyMilli: Math.round(parseNum(form.qty) * 1000), paymentMethod: form.paymentMethod,
                      }),
                      () => { setFormOpen(false); setForm({ ...form, customerName: "", phone: "", address: "", qty: "" }); },
                    )}
                    className="mt-6 w-full h-[64px] rounded-[16px] bg-accent text-onaccent text-[20px] font-bold ds-press hover:bg-accentlight disabled:opacity-45 disabled:shadow-none">
                    {pending ? "بيعمل الطلب…" : `اعمل الطلب${formTotal ? ` — ${egp(formTotal)} ج` : ""}`}
                  </button>
                </div>
              )}

              {openOrders.map((o) => {
                const st = DELIVERY[o.status] ?? { label: o.status, tone: "neutral" as Tone };
                return (
                  <div key={o.id} className={`${row} flex items-center gap-5 flex-wrap`}>
                    <div className="flex-1 min-w-[220px]">
                      <div className="text-[21px] font-bold leading-snug">
                        <span data-no-i18n>{o.customerName}</span>
                        <span className="text-accentlight font-semibold text-[17px]"> · {ar(o.code)}</span>
                      </div>
                      <div className="facts compact in-row mt-3" style={{gridTemplateColumns:"repeat(auto-fit,minmax(135px,1fr))"}}>
                        <div className="fact"><span>العنوان</span><b data-no-i18n>{o.address}</b></div>
                        <div className="fact"><span>الموبايل</span><b>{ar(o.phone)}</b></div>
                        <div className="fact"><span>من فرع</span><b>{o.branchName}</b></div>
                        <div className="fact"><span>الدفع</span><b>{PAY[o.paymentMethod] ?? o.paymentMethod}</b></div>
                        {o.items > 1 && <div className="fact"><span>أصناف</span><b>{ar(o.items)}</b></div>}
                      </div>
                      <div className="mt-2.5"><StatusText tone={st.tone}>{st.label}</StatusText></div>
                    </div>
                    <div className="text-[26px] font-bold text-accent whitespace-nowrap shrink-0">
                      {egp(o.totalPiasters)} ج
                    </div>
                    <span className="flex gap-2.5 shrink-0">
                      {st.next && (
                        <button disabled={pending} className={rowBtn}
                          onClick={() => run(() => deliveryAdvanceAction(o.id))}>
                          {st.next}
                        </button>
                      )}
                      <button disabled={pending} aria-expanded={cancelId === o.id}
                        onClick={() => { setCancelId(cancelId === o.id ? null : o.id); setCancelReason(""); }}
                        className="min-h-[52px] px-5 rounded-[14px] bg-panel text-danger text-[18px] font-bold hover:bg-pinksoft disabled:opacity-45 whitespace-nowrap">
                        إلغاء الطلب
                      </button>
                    </span>
                    {cancelId === o.id && (
                      <span className="w-full flex flex-wrap items-end gap-3">
                        <span className="flex-1 min-w-[200px]">
                          <Field label="سبب الإلغاء (اختياري)">
                            <input value={cancelReason} autoFocus placeholder="الزبون لغى…"
                              onChange={(e) => setCancelReason(e.target.value)} className={input} />
                          </Field>
                        </span>
                        <button disabled={pending}
                          onClick={() => run(() => deliveryCancelAction(o.id, cancelReason.trim() || undefined),
                            () => { setCancelId(null); setCancelReason(""); })}
                          className="h-[60px] px-7 rounded-[16px] bg-danger text-onaccent text-[18px] font-bold ds-press disabled:opacity-45 whitespace-nowrap">
                          {pending ? "بيلغي…" : "أكّد الإلغاء"}
                        </button>
                      </span>
                    )}
                  </div>
                );
              })}
              {openOrders.length === 0 && !formOpen && (
                <div className="rounded-[20px] bg-panel2 px-6 py-4 text-[18px] text-grey shrink-0">مفيش طلبات مفتوحة دلوقتي.</div>
              )}

              {doneOrders.length > 0 && (
                <>
                  <h3 className="text-[19px] font-bold mt-4 px-1">آخر اللي خلص</h3>
                  {doneOrders.slice(0, 8).map((o) => {
                    const st = DELIVERY[o.status] ?? { label: o.status, tone: "neutral" as Tone };
                    return (
                      <div key={o.id} className={`${row} flex items-center gap-5 flex-wrap`}>
                        <div className="flex-1 min-w-[220px]">
                          <div className="text-[20px] font-bold leading-snug">
                            <span data-no-i18n>{o.customerName}</span>
                            <span className="text-accentlight font-semibold text-[17px]"> · {ar(o.code)}</span>
                          </div>
                          <div className="facts compact in-row mt-3" style={{gridTemplateColumns:"repeat(auto-fit,minmax(145px,1fr))"}}><div className="fact"><span>العنوان</span><b data-no-i18n>{o.address}</b></div><div className="fact"><span>من فرع</span><b>{o.branchName}</b></div></div>
                        </div>
                        <StatusText tone={st.tone}>{st.label}</StatusText>
                        <div className="text-[22px] font-bold text-accent whitespace-nowrap shrink-0">
                          {egp(o.totalPiasters)} ج
                        </div>
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          </div>
        )}

        {tab === "loyalty" && (
          <div className="grid grid-cols-1 xl:grid-cols-[360px_1fr] gap-5 items-start">
            <Decision
              label="نقط لسه مع الزباين"
              value={bigNum(pointsOut)} unit="نقطة"
              facts={[
                ["قيمتها عند الاستبدال", money(pointsOut * 50)],
                ["زباين الولاء", bigNum(customers.length)],
                ["نقط اتبدلت لحد دلوقتي", bigNum(loyalty.pointsRedeemed)],
              ]}
              action={<>
                {customers[0] && customers[0].points > 0 ? (
                  <button className={decisionBtn}
                    onClick={() => { setRedeemId(customers[0].id); setRedeemPts(""); }}>
                    بدّل نقط <span data-no-i18n>{customers[0].name}</span>
                  </button>
                ) : <button disabled className={decisionBtn}>مفيش نقط تتبدل</button>}
                <button aria-pressed={custForm} onClick={() => setCustForm((v) => !v)}
                  className="w-full min-h-[54px] px-4 rounded-[16px] bg-white/13 text-onaccent text-[18px] font-bold hover:bg-white/20 mt-3">
                  عميل جديد
                </button>
              </>}
            />
            <div className="flex flex-col gap-3 min-w-0">
              {custForm && (
                <div className="rounded-[22px] bg-pinksoft px-6 py-6 shrink-0">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <Field label="اسم العميل">
                      <input value={cust.name} autoFocus placeholder="اسم الزبون"
                        onChange={(e) => setCust({ ...cust, name: e.target.value })} className={input} />
                    </Field>
                    <Field label="الموبايل">
                      <input value={cust.phone} inputMode="tel" placeholder="٠١٠٠٠٠٠٠٠٠٠"
                        onChange={(e) => setCust({ ...cust, phone: e.target.value })} className={input} />
                    </Field>
                    <Field label="العنوان (اختياري)">
                      <input value={cust.address} placeholder="الشارع والحي"
                        onChange={(e) => setCust({ ...cust, address: e.target.value })} className={input} />
                    </Field>
                    <Field label="فرع التعامل (اختياري)">
                      <select value={cust.branchId} onChange={(e) => setCust({ ...cust, branchId: e.target.value })}
                        className={`${input} ps-5 pe-11 cursor-pointer`}>
                        <option value="">من غير فرع</option>
                        {shops.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                      </select>
                    </Field>
                  </div>
                  <button disabled={pending || !cust.name.trim() || !cust.phone.trim()}
                    onClick={() => run(() => customerCreateAction({
                      name: cust.name.trim(), phone: cust.phone.trim(),
                      address: cust.address.trim() || undefined, branchId: cust.branchId || undefined,
                    }), () => { setCustForm(false); setCust({ name: "", phone: "", address: "", branchId: "" }); })}
                    className="mt-6 w-full h-[64px] rounded-[16px] bg-accent text-onaccent text-[20px] font-bold ds-press hover:bg-accentlight disabled:opacity-45 disabled:shadow-none">
                    {pending ? "بيعمل…" : "اعمل العميل"}
                  </button>
                </div>
              )}
              {customers.map((c) => (
                <div key={c.id} className={row}>
                  <div className="flex items-center gap-5 flex-wrap">
                    <div className="flex-1 min-w-[200px]">
                      <div data-no-i18n className="text-[21px] font-bold leading-snug">{c.name}</div>
                      <div className="facts compact in-row mt-3" style={{gridTemplateColumns:"repeat(auto-fit,minmax(135px,1fr))"}}>
                        <div className="fact"><span>الموبايل</span><b>{ar(c.phone)}</b></div>
                        <div className="fact"><span>زيارة</span><b>{ar(c.visits)}</b></div>
                        <div className="fact"><span>اشترى بـ</span><b>{egp(c.spentPiasters)} ج</b></div>
                      </div>
                    </div>
                    <div className="text-end shrink-0 min-w-[100px]">
                      <div className="text-[30px] font-bold leading-none text-accent">{ar(c.points)}</div>
                      <div className="text-[16px] font-semibold text-accentlight mt-1.5">
                        نقطة = {egp(c.points * 50)} ج
                      </div>
                    </div>
                    <button disabled={pending || c.points <= 0} className={rowBtn}
                      onClick={() => { setRedeemId(redeemId === c.id ? null : c.id); setRedeemPts(""); }}>
                      {redeemId === c.id ? "اقفل" : "استبدل"}
                    </button>
                  </div>
                  {redeemId === c.id && (
                    <div className="flex items-end gap-3 mt-5 flex-wrap">
                      <div className="flex-1 min-w-[180px]">
                        <Field label={`كام نقطة؟ معاه ${ar(c.points)}`}>
                          <input value={redeemPts} autoFocus inputMode="numeric" placeholder="٠"
                            onChange={(e) => setRedeemPts(e.target.value)} className={input}
                            aria-label={`نقط ${c.name} اللي هتتبدل`} />
                        </Field>
                      </div>
                      <button
                        disabled={pending || parseNum(redeemPts) <= 0 || parseNum(redeemPts) > c.points}
                        onClick={() => run(
                          () => loyaltyRedeemAction(c.id, Math.round(parseNum(redeemPts))),
                          () => { setRedeemId(null); setRedeemPts(""); },
                        )}
                        className="h-[60px] px-8 rounded-[16px] bg-accent text-onaccent text-[19px] font-bold ds-press hover:bg-accentlight disabled:opacity-45 disabled:shadow-none whitespace-nowrap">
                        {pending ? "بيبدّل…" : `أكّد — ${egp(Math.round(parseNum(redeemPts)) * 50)} ج`}
                      </button>
                      {parseNum(redeemPts) > c.points && (
                        <span className="w-full text-[16px] font-semibold text-danger">
                          النقط دي أكتر من اللي معاه
                        </span>
                      )}
                    </div>
                  )}
                </div>
              ))}
              {customers.length === 0 && (
                <div className="rounded-[20px] bg-panel2 px-6 py-4 text-[18px] text-grey shrink-0">مفيش زباين ولاء مسجلين لسه.</div>
              )}
            </div>
          </div>
        )}

        {tab === "eta" && (
          <div className="grid grid-cols-1 xl:grid-cols-[360px_1fr] gap-5 items-start">
            <Decision
              label={etaReady ? "مستنية الإرسال" : "الفاتورة الإلكترونية"}
              value={etaReady ? bigNum(etaWaiting) : "غير مهيأة"}
              unit={etaReady ? "فاتورة" : undefined}
              facts={[
                ["في الطابور", bigNum(eta.queued)],
                ["اتبعتت", bigNum(eta.submitted)],
                ["فشلت", bigNum(eta.failed)],
              ]}
              action={<>
                <button disabled={pending} className={decisionBtn} onClick={() => run(() => etaQueueAction())}>
                  {pending ? "بيجهّز…" : "ضيف فواتير النهاردة"}
                </button>
                {eta.queued > 0 && (
                  <button disabled={pending} onClick={() => run(() => etaRetryQueueAction())}
                    className="w-full min-h-[54px] px-4 rounded-[16px] bg-white/13 text-onaccent text-[18px] font-bold hover:bg-white/20 mt-3 disabled:opacity-45">
                    إعادة تجهيز الطابور
                  </button>
                )}
              </>}
            />
            <div className="flex flex-col gap-3 min-w-0">
              {!etaReady && (
                <p className="text-[17px] font-semibold text-warn leading-relaxed px-1">
                  الإرسال للمصلحة واقف لحد ما تكتمل بيانات التسجيل والشهادة ويتعمل اختبار فعلي.
                  الطابور بيجهّز الفواتير بس.
                </p>
              )}
              {eta.documents.map((d) => {
                const st = ETA[d.status] ?? { label: d.status, tone: "neutral" as Tone };
                return (
                  <div key={d.id} className={`${row} flex items-center gap-5 flex-wrap`}>
                    <div className="flex-1 min-w-[220px]">
                      <div className="text-[21px] font-bold leading-snug">
                        فاتورة <span dir="ltr">{d.code}</span>
                      </div>
                      <div className="flex items-center gap-4 mt-2 flex-wrap">
                        <span className="text-[16px] text-accentlight">
                          {new Date(d.createdAt).toLocaleDateString("ar-EG", { day: "numeric", month: "long" })}
                        </span>
                        <StatusText tone={st.tone}>{st.label}</StatusText>
                      </div>
                      {(d.status === "FAILED" || d.status === "QUEUED") && d.error && (
                        <div className="text-[16px] font-semibold text-danger mt-2 leading-relaxed">{d.error}</div>
                      )}
                    </div>
                    <div className="text-[26px] font-bold text-accent whitespace-nowrap shrink-0">
                      {egp(d.totalPiasters)} ج
                    </div>
                    {(d.status === "FAILED" || d.status === "QUEUED") && (
                      <button disabled={pending} className={rowBtn}
                        onClick={() => run(() => etaRetryAction(d.id))}>
                        حاول تاني
                      </button>
                    )}
                  </div>
                );
              })}
              {eta.documents.length === 0 && (
                <div className="rounded-[20px] bg-panel2 px-6 py-4 text-[18px] text-grey shrink-0">الطابور فاضي.</div>
              )}
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}
