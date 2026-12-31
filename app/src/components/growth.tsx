"use client";
/** الناس والتوصيل — مرتبات وحضور، توصيل، ولاء، فاتورة إلكترونية.
 *  نفس لغة بقية السيستم: تبويبات فوق من غير عنوان مكرر ولا شرح،
 *  قرار اليوم في لوح مارون، وصفوف مضغوطة كل رقم فيها له مكان ثابت. */
import { useEffect, useRef, useState } from "react";
import type { GrowthPayrollEmployeeDTO, Snapshot } from "@/lib/types";
import { ar, egp, parseNum, unitLabel, formatLocale } from "@/lib/format";
import { Panel, PinGate, StatusText, bigInputOnSoft as input, daysLabel, useIdempotencyKey, BigField as Field, type Tone , ShowMore } from "./shared";
import {
  attendanceMarkAction, payrollPayAction, deliveryCreateAction, deliveryAdvanceAction,
  loyaltyRedeemAction, etaQueueAction, etaRetryAction, employeeCreateAction,
  payrollAdvanceAction, customerCreateAction, deliveryCancelAction, etaRetryQueueAction,
  deliveryReturnAction, employeeTerminateAction, employeeUpdateAction,
} from "@/app/actions";
import { useAction, type Notify } from "./use-action";
import { intOk, milliOf, moneyOk, moneyOkOrEmpty, piastersOf, qtyOk } from "./money-input";
import { ROLE_LABEL, managerApprovalHash, roleCap, type Role } from "@/lib/domain/core";

const ATTENDANCE = [["PRESENT", "حاضر"], ["LATE", "متأخر"], ["ABSENT", "غايب"], ["LEAVE", "إجازة مدفوعة"]] as const;
const DELIVERY: Record<string, { label: string; tone: Tone; next?: string }> = {
  NEW: { label: "جديد", tone: "warning", next: "ابدأ التحضير" },
  PREPARING: { label: "بيتحضّر", tone: "info", next: "طلّعه للتوصيل" },
  OUT_FOR_DELIVERY: { label: "في الطريق", tone: "info", next: "اتسلّم" },
  DELIVERED: { label: "اتسلّم", tone: "success" },
  RETURNED: { label: "مرتجع", tone: "danger" },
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

const rowBtn = "min-h-[52px] px-6 rounded-[14px] bg-pinksoft text-accent text-[18px] font-bold hover:bg-accent hover:text-onaccent disabled:opacity-45 disabled:hover:bg-pinksoft disabled:hover:text-accent whitespace-nowrap shrink-0";
const row = "rounded-[20px] bg-panel2 px-5 sm:px-6 py-4 shrink-0";
const sub = "text-[16px] text-accentlight mt-1.5 leading-relaxed";


/** لوح القرار: الرقم اللي يهم النهاردة، تحته حقائق قصيرة، وزر واحد. */
function Decision({ label, value, unit, facts, action }: {
  label: string; value: string; unit?: string;
  facts: [string, string][]; action?: React.ReactNode;
}) {
  return (
    <section className="rounded-[26px] bg-panel2 px-6 py-6 shrink-0 xl:sticky xl:top-0">
      <div className="text-[17px] font-semibold text-accentlight">{label}</div>
      <div className="mt-3 flex items-baseline gap-2.5 flex-wrap">
        <span className="text-[50px] font-bold leading-none text-accent">{value}</span>
        {unit && <span className="text-[20px] font-semibold text-grey">{unit}</span>}
      </div>
      <dl className="mt-5 flex flex-col gap-2.5">
        {facts.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-4">
            <dt className="text-[16px] text-grey">{k}</dt>
            <dd className="text-[19px] font-bold text-end min-w-0 [overflow-wrap:normal]">{v}</dd>
          </div>
        ))}
      </dl>
      {action && <div className="mt-6">{action}</div>}
    </section>
  );
}
const decisionBtn = "w-full min-h-[60px] px-6 py-3 rounded-[16px] bg-accent text-onaccent text-[18px] leading-snug font-bold ds-press hover:bg-accentlight disabled:hover:bg-accent disabled:opacity-45 disabled:shadow-none";
const decisionStatus = "w-full min-h-[60px] px-6 py-3 rounded-[16px] bg-panel text-grey text-[18px] leading-snug font-bold flex items-center justify-center text-center";

type Tab = "people" | "delivery" | "loyalty" | "eta";

export default function Growth({ data, notify }: { data: Snapshot; notify: Notify }) {
  const { pending, run } = useAction(notify);
  const moneyKey = useIdempotencyKey();
  const canPeople = data.user.role === "OWNER" || data.user.role === "ADMIN";
  const [tab, setTabState] = useState<Tab>(canPeople ? "people" : "delivery");
  const setTab = (t: Tab) => { setTabState(t); try { history.replaceState(null, "", `#growth/${t}`); } catch {} };
  useEffect(() => {
    const fromHash = () => {
      const t = location.hash.split("/")[1] as Tab | undefined;
      if (t && ["people", "delivery", "loyalty", "eta"].includes(t) && (canPeople || (t !== "people" && t !== "eta"))) setTabState(t);
    };
    fromHash(); window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, [canPeople]);
  const [payConfirm, setPayConfirm] = useState<string | null>(null);
  const [highlightId, setHighlightId] = useState("");
  useEffect(() => {
    const apply = (kind?: string, id?: string, label?: string) => {
      let k = kind, i = id, l = label;
      if (!i) { try { const h = JSON.parse(sessionStorage.getItem("almaleka-highlight") ?? "null");
        if (h && Date.now() - h.at < 120_000) { k = h.kind; i = h.id; l = h.label; } } catch {} }
      if (!i || !["employee", "customer", "order"].includes(k ?? "")) return;
      setHighlightId(i);
      if (k === "employee") { setTabState("people"); if (l) setEmpSearch(l); }
      if (k === "customer") setTabState("loyalty");
      if (k === "order") setTabState("delivery");
      const domId = k === "employee" ? `growth-pay-${i}`
        : k === "customer" ? `growth-redeem-${i}` : `growth-order-${i}`;
      setTimeout(() => document.getElementById(domId)
        ?.scrollIntoView({ behavior: "smooth", block: "center" }), 350);
    };
    apply();
    const on = (e: Event) => { const d = (e as CustomEvent).detail ?? {}; apply(d.kind, d.id, d.label); };
    window.addEventListener("almaleka-highlight", on);
    return () => window.removeEventListener("almaleka-highlight", on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [formOpen, setFormOpen] = useState(false);
  const [peopleForm, setPeopleForm] = useState<"employee" | "advance" | null>(null);
  const [emp, setEmp] = useState({ name: "", role: "", branchId: "", monthly: "", rest: "5", phone: "",
    hiredAt: new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }) });
  const [adv, setAdv] = useState({ employeeId: "", amount: "", note: "" });
  const [custForm, setCustForm] = useState(false);
  const [cust, setCust] = useState({ name: "", phone: "", address: "", branchId: "" });
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [gate, setGate] = useState<null | { title: string; action: string; manager?: boolean;
    binding?: { entityId?: string; amountPiasters?: number; payloadHash?: string };
    exec: (token: string) => void }>(null);
  // زر القرار بيفتح التأكيد/الاستبدال في صف الموظف/العميل — الصف ممكن
  // يكون تحت الشاشة فيبان الزر كأنه ما عملش حاجة، فبننزل له.
  const scrollToRow = (id: string) => {
    requestAnimationFrame(() => document.getElementById(id)
      ?.scrollIntoView({ behavior: "smooth", block: "center" }));
  };
  const custKey = useIdempotencyKey();
  const returnKey = useIdempotencyKey();
  const [returnId, setReturnId] = useState<string | null>(null);
  const [returnReason, setReturnReason] = useState("");
  const [returnMethod, setReturnMethod] = useState("CASH");
  const [redeemId, setRedeemId] = useState<string | null>(null);
  const [redeemPts, setRedeemPts] = useState("");
  const todayCairo = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
  const minutesOk = (v: string) => v.trim() === "" || (intOk(v) && parseNum(v) <= 720);
  const [attDate, setAttDate] = useState(todayCairo);
  const [attLate, setAttLate] = useState("");
  const [attOver, setAttOver] = useState("");
  // حضور يوم فاتت: الـsnapshot فيه حالة النهاردة بس، فاللي يتسجل هنا
  // في الجلسة يفضل باين مضغوط — من غيره الضغطة تنجح والزرار يبان فاضي.
  const [attMarks, setAttMarks] = useState<Record<string, string>>({});
  // قائمة الموظفين من الخادم بصفحات وبحث: الـsnapshot أول ١٠٠ بس،
  // والباقي (وحالة أي يوم فاتت) بيتجاب من قسم employees.
  const [empSearch, setEmpSearch] = useState("");
  const [fetchedPeople, setFetchedPeople] = useState<GrowthPayrollEmployeeDTO[] | null>(null);
  const [empCursor, setEmpCursor] = useState<string | null>(null);
  const [empTotal, setEmpTotal] = useState<number | null>(null);
  const [empLoading, setEmpLoading] = useState(false);
  const [terminateConfirm, setTerminateConfirm] = useState<string | null>(null);
  const [editEmpId, setEditEmpId] = useState<string | null>(null);
  const [editEmp, setEditEmp] = useState({ name: "", role: "", branchId: "", monthly: "", rest: "5", phone: "" });
  const [collected, setCollected] = useState<Record<string, string>>({});
  const loadPeople = async (q: string, date: string,
    cursor: string | null = null, append = false) => {
    setEmpLoading(true);
    try {
      const params = new URLSearchParams({ section: "employees", limit: "100", date });
      if (q.trim()) params.set("q", q.trim());
      if (cursor) params.set("cursor", cursor);
      const res = await fetch(`/api/snapshot?${params.toString()}`);
      const body = await res.json() as { ok: boolean; items?: GrowthPayrollEmployeeDTO[];
        nextCursor?: string | null; total?: number; error?: string };
      if (!body.ok || !body.items) throw new Error(body.error ?? "ما قدرناش نجيب الموظفين");
      setFetchedPeople((prev) => append && prev ? [...prev, ...body.items!] : body.items!);
      setEmpCursor(body.nextCursor ?? null);
      setEmpTotal(body.total ?? body.items.length);
    } catch (e) {
      notify(e instanceof Error ? e.message : "ما قدرناش نجيب الموظفين", true);
    } finally { setEmpLoading(false); }
  };
  useEffect(() => {
    if (!canPeople) return;
    if (attDate === todayCairo && !empSearch.trim()) {
      setFetchedPeople(null); setEmpCursor(null); setEmpTotal(null); return;
    }
    const t = setTimeout(() => { void loadPeople(empSearch, attDate); },
      empSearch.trim() ? 350 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attDate, empSearch, canPeople]);
  const shops = data.branches.filter((b) => b.kind === "SHOP");
  const [form, setForm] = useState({
    customerName: "", phone: "", address: "",
    branchId: shops.find((b) => b.id === data.user.branchId)?.id ?? shops[0]?.id ?? data.branches[0]?.id ?? "",
    paymentMethod: "CASH", fee: "", note: "", prepaid: "",
  });
  const [dLines, setDLines] = useState<{ productId: string; qty: string }[]>(
    [{ productId: data.products.find((x) => x.active)?.id ?? "", qty: "" }]);
  const deliveryKey = useRef("");
  if (!deliveryKey.current) deliveryKey.current = crypto.randomUUID();

  const { payroll, delivery, loyalty, eta } = data.growth;
  const people = fetchedPeople ?? payroll.employees;
  const present = payroll.presentToday;
  const unmarked = payroll.unmarkedToday;
  const dueOf = (p: (typeof people)[number]) => Math.max(0, p.netPiasters - p.paidPiasters);
  const payrollDue = payroll.totalDuePiasters;
  const firstDue = people.find((p) => dueOf(p) > 0);

  const openOrders = delivery.orders.filter((o) => OPEN.includes(o.status));
  const doneOrders = delivery.orders.filter((o) => !OPEN.includes(o.status));
  const formLinesTotal = dLines.reduce((a, l) => {
    const pr = data.products.find((p) => p.id === l.productId);
    return a + (pr ? Math.round((pr.pricePiasters * milliOf(l.qty)) / 1000) : 0);
  }, 0);
  const formTotal = formLinesTotal + piastersOf(form.fee);

  const customers = loyalty.customers;
  const pointsOut = loyalty.pointsOut;

  const setting = (k: string) => data.settings.find((s) => s.key === k)?.value ?? "";
  const etaReady = Boolean(setting("eta.taxId") && setting("eta.branchCode")
    && setting("eta.activityCode") && setting("eta.cert") === "1"
    && setting("eta.itemCodes") === "1"
    && setting("eta.governate") && setting("eta.regionCity"));
  const etaWaiting = eta.queued + eta.ready;

  const tabs: [Tab, string, number][] = ([
    ["people", "الناس والمرتبات", unmarked],
    ["delivery", "التوصيل", delivery.openCount],
    ["loyalty", "الزباين والولاء", 0],
    ["eta", "الفاتورة الإلكترونية", eta.failed],
  ] as [Tab, string, number][]).filter(([k]) => canPeople || (k !== "people" && k !== "eta"));

  const onTabKey = (e: React.KeyboardEvent, idx: number) => {
    const rtl = document.documentElement.dir !== "ltr";
    const next = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1
      : e.key === "ArrowRight" ? idx + (rtl ? -1 : 1)
      : e.key === "ArrowLeft" ? idx + (rtl ? 1 : -1) : null;
    if (next === null) return;
    e.preventDefault();
    const t = tabs[(next + tabs.length) % tabs.length][0];
    setTab(t);
    requestAnimationFrame(() => document.getElementById(`growth-tab-${t}`)?.focus());
  };

  return (
    <Panel className="flex-1 min-h-0">
      <div data-qa="tabs" className={`px-4 sm:px-7 pt-6 pb-5 shrink-0 grid grid-cols-2 gap-2.5 ${tabs.length > 2 ? "lg:grid-cols-4" : "lg:grid-cols-2"}`} role="tablist" aria-label="الناس والتوصيل">
        {tabs.map(([k, label, count], idx) => (
          <button key={k} id={`growth-tab-${k}`} role="tab" aria-selected={tab === k}
            aria-controls={`growth-panel-${k}`} tabIndex={tab === k ? 0 : -1}
            onClick={() => setTab(k)} onKeyDown={(e) => onTabKey(e, idx)}
            className={`min-h-[52px] px-3 rounded-full text-[17px] leading-snug ${tab === k
              ? "bg-accent text-onaccent font-bold ds-elev-accent"
              : "bg-panel2 font-semibold hover:text-accent"}`}>
            {label}
            {count > 0 && <span className={tab === k ? "text-onaccent/75" : "text-accent"}> · {ar(count)}</span>}
          </button>
        ))}
      </div>

      <div id={`growth-panel-${tab}`} role="tabpanel" aria-labelledby={`growth-tab-${tab}`} className="px-5 sm:px-7 pb-6">
        {tab === "people" && (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,330px)_minmax(0,1fr)] gap-5 items-start">
            <Decision
              label="حاضرين النهاردة"
              value={bigNum(present)} unit={`من ${ar(payroll.totalEmployees)}`}
              facts={[
                ["لسه ما اتسجلش", bigNum(unmarked)],
                ["مرتبات مستحقة", money(payrollDue)],
                ["الشهر", payroll.periodLabel],
                ["اتصرف منها", money(payroll.totalPaidPiasters)],
              ]}
              action={<>
                {firstDue ? (
                  <button disabled={pending} className={decisionBtn}
                    onClick={() => { moneyKey.rotate(); setPayConfirm(firstDue.id); scrollToRow(`growth-pay-${firstDue.id}`); }}>
                    {pending ? "بيشتغل…" : <>اصرف <span data-no-i18n>{firstDue.name}</span> — {egp(dueOf(firstDue))} ج</>}
                  </button>
                ) : payrollDue > 0 ? <div role="status" className={decisionStatus}>في مستحق بره القائمة المعروضة</div>
                : <div role="status" className={decisionStatus}>المرتبات خالصة</div>}
                <div className="flex gap-3 mt-3">
                  <button aria-expanded={peopleForm === "employee"} aria-controls="growth-employee-form" onClick={() => setPeopleForm(peopleForm === "employee" ? null : "employee")}
                    className={`flex-1 min-h-[54px] px-4 rounded-[16px] text-[18px] font-bold ${peopleForm === "employee" ? "bg-pinksoft text-accent" : "bg-panel text-ink hover:bg-pinksoft"}`}>موظف جديد</button>
                  <button aria-expanded={peopleForm === "advance"} aria-controls="growth-advance-form" onClick={() => setPeopleForm(peopleForm === "advance" ? null : "advance")}
                    className={`flex-1 min-h-[54px] px-4 rounded-[16px] text-[18px] font-bold ${peopleForm === "advance" ? "bg-pinksoft text-accent" : "bg-panel text-ink hover:bg-pinksoft"}`}>سلفة جديدة</button>
                </div>
              </>}
            />
            <div className="flex flex-col gap-3 min-w-0">
              {fetchedPeople ? (
                <p className="text-[16px] text-grey shrink-0">المعروض <b className="text-ink">{ar(people.length)} من {ar(empTotal ?? people.length)} موظف</b> · الإجماليات والحضور من الكل{empCursor ? " · لسه في موظفين تحت" : ""}</p>
              ) : payroll.totalEmployees > people.length && (
                <p className="text-[16px] text-grey shrink-0">المعروض في القائمة <b className="text-ink">أول {ar(people.length)} موظف</b> · مش في القائمة <b className="text-danger">{ar(payroll.totalEmployees - people.length)} موظف</b> · الإجماليات والحضور من الكل</p>
              )}
              {attDate !== todayCairo && (
                <p className="text-[16px] text-grey shrink-0">يوم الحضور <b className="text-ink">يوم فاتت</b> · المتعلّم الحالة المسجلة فعلًا · الضغطة بتعدّلها</p>
              )}
              <div className="rounded-[20px] bg-panel2 px-5 sm:px-6 py-4 shrink-0">
                <div className="grid grid-cols-1 min-[560px]:grid-cols-2 gap-4">
                  <Field label="دور على موظف">
                    <input value={empSearch} placeholder="الاسم أو الشغلانة"
                      onChange={(e) => setEmpSearch(e.target.value)} className={input} />
                  </Field>
                  <Field label="يوم الحضور">
                    <input type="date" lang="ar-EG" dir="auto" value={attDate} max={todayCairo}
                      onChange={(e) => setAttDate(e.target.value || todayCairo)} className={input} />
                  </Field>
                </div>
                <details className="mt-1">
                  <summary className="min-h-[44px] flex items-center cursor-pointer list-none text-[16px] font-bold text-accent">دقائق التأخير والإضافي</summary>
                  <div className="grid grid-cols-1 min-[560px]:grid-cols-2 gap-4 pb-2 pt-1">
                    <Field label="تأخير (دقيقة)">
                      <input value={attLate} inputMode="numeric" placeholder="٠"
                        onChange={(e) => setAttLate(e.target.value)} className={input} />
                    </Field>
                    <Field label="إضافي (دقيقة)">
                      <input value={attOver} inputMode="numeric" placeholder="٠"
                        onChange={(e) => setAttOver(e.target.value)} className={input} />
                    </Field>
                  </div>
                </details>
              </div>
              {peopleForm === "employee" && (
                <div id="growth-employee-form" className="rounded-[22px] bg-pinksoft px-5 sm:px-6 py-6 shrink-0">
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
                    <Field label="تاريخ التعيين">
                      <input type="date" lang="ar-EG" dir="auto" value={emp.hiredAt} max={todayCairo}
                        aria-label="تاريخ التعيين"
                        onChange={(e) => setEmp({ ...emp, hiredAt: e.target.value })} className={input} />
                    </Field>
                  </div>
                  <button disabled={pending || !emp.name.trim() || !emp.role.trim() || !moneyOk(emp.monthly) || piastersOf(emp.monthly) <= 0 || (emp.hiredAt !== "" && emp.hiredAt > todayCairo)}
                    onClick={() => setGate({ title: "إنشاء موظف جديد", action: "users", exec: (token) => run(() => employeeCreateAction({
                      name: emp.name.trim(), role: emp.role.trim(),
                      branchId: emp.branchId || undefined,
                      monthlyPiasters: piastersOf(emp.monthly),
                      restWeekday: Number(emp.rest), phone: emp.phone.trim() || undefined,
                      hiredAt: emp.hiredAt || undefined, idempotencyKey: moneyKey.key, stepUpToken: token,
                    }), () => { moneyKey.rotate(); setPeopleForm(null); setEmp({ name: "", role: "", branchId: "", monthly: "", rest: "5", phone: "", hiredAt: todayCairo }); }) })}
                    className="mt-6 w-full h-[64px] rounded-[16px] bg-accent text-onaccent text-[20px] font-bold ds-press hover:bg-accentlight disabled:hover:bg-accent disabled:opacity-45 disabled:shadow-none">
                    {pending ? "بيعمل…" : "اعمل الموظف"}
                  </button>
                </div>
              )}
              {peopleForm === "advance" && (
                <div id="growth-advance-form" className="rounded-[22px] bg-pinksoft px-5 sm:px-6 py-6 shrink-0">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <Field label="الموظف">
                      <select value={adv.employeeId || people[0]?.id || ""} onChange={(e) => setAdv({ ...adv, employeeId: e.target.value })}
                        className={`${input} ps-5 pe-11 cursor-pointer`}>
                        {people.filter((x) => x.active !== false).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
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
                  <button disabled={pending || !(adv.employeeId || people[0]?.id) || !moneyOk(adv.amount) || piastersOf(adv.amount) <= 0}
                    onClick={() => {
                      const employeeId = adv.employeeId || people[0].id;
                      const amountPiasters = piastersOf(adv.amount);
                      setGate({ title: "تسجيل سلفة مرتب", action: "payroll",
                        binding: { entityId: employeeId, amountPiasters },
                        exec: (token) => run(() => payrollAdvanceAction({ employeeId, amountPiasters,
                          note: adv.note.trim() || undefined, idempotencyKey: moneyKey.key,
                          stepUpToken: token }),
                          () => { moneyKey.rotate(); setPeopleForm(null); setAdv({ employeeId: "", amount: "", note: "" }); }) });
                    }}
                    className="mt-6 w-full h-[64px] rounded-[16px] bg-accent text-onaccent text-[20px] font-bold ds-press hover:bg-accentlight disabled:hover:bg-accent disabled:opacity-45 disabled:shadow-none">
                    {pending ? "بيسجّل…" : "سجّل السلفة"}
                  </button>
                </div>
              )}
              <ShowMore initial={6}>{people.map((p) => (
                <div key={p.id} id={`growth-pay-${p.id}`} className={highlightId === p.id ? `${row} ring-4 ring-accent` : row}>
                  <div className="flex items-center gap-5 flex-wrap">
                    <div className="flex-1 min-w-[min(190px,100%)]">
                      <div data-no-i18n className="text-[22px] font-bold leading-snug">{p.name}</div>
                      <div className="text-[16px] text-grey mt-1">{ROLE_LABEL[p.role as Role] ?? p.role}{p.branchName ? <> · <span data-no-i18n>{p.branchName}</span></> : ""} · حضر {daysLabel(p.presentDays)}{p.active === false ? " · الخدمة منتهية — مرتب أخير" : ""}</div>
                      <details className="mt-1">
                        <summary className="min-h-[44px] flex items-center cursor-pointer list-none text-[16px] font-bold text-accent">تفاصيل المرتب والحضور</summary>
                      <div className="facts compact in-row pb-2" style={{gridTemplateColumns:"repeat(auto-fit,minmax(min(125px,46%),1fr))"}}>
                        <div className="fact"><span>الشغلانة</span><b>{ROLE_LABEL[p.role as Role] ?? p.role}</b></div>
                        {p.active === false && <div className="fact danger"><span>الخدمة</span><b>منتهية — مرتب أخير</b></div>}
                        {attDate !== todayCairo && p.attendanceStatus && (p.attendanceStatus !== "PRESENT" || (p.attendanceLateMinutes ?? 0) > 0 || (p.attendanceOvertimeMinutes ?? 0) > 0) && (
                          <div className="fact"><span>حضور اليوم ده</span><b>{ATTENDANCE.find(([v]) => v === p.attendanceStatus)?.[1] ?? p.attendanceStatus}{(p.attendanceLateMinutes ?? 0) > 0 ? ` · تأخير ${ar(p.attendanceLateMinutes!)} دقيقة` : ""}{(p.attendanceOvertimeMinutes ?? 0) > 0 ? ` · إضافي ${ar(p.attendanceOvertimeMinutes!)} دقيقة` : ""}</b></div>
                        )}
                        {p.branchName && <div className="fact"><span>المكان</span><b data-no-i18n>{p.branchName}</b></div>}
                        <div className="fact"><span>حضر</span><b>{daysLabel(p.presentDays)}</b></div>
                        {p.leaveDays > 0 && <div className="fact"><span>إجازة مدفوعة</span><b>{daysLabel(p.leaveDays)}</b></div>}
                        {p.absentDays > 0 && <div className="fact danger"><span>غاب</span><b>{daysLabel(p.absentDays)}</b></div>}
                        {p.lateMinutes > 0 && <div className="fact"><span>تأخير الفترة</span><b>{ar(p.lateMinutes)} دقيقة</b></div>}
                        {p.overtimeMinutes > 0 && <div className="fact"><span>إضافي الفترة</span><b>{ar(p.overtimeMinutes)} دقيقة</b></div>}
                        <div className="fact"><span>مستحق الفترة</span><b>{egp(dueOf(p))} ج</b></div>
                        {p.advancesPiasters > 0 && <div className="fact"><span>سلفة</span><b>{egp(p.advancesPiasters)} ج</b></div>}
                        {(p.carriedPiasters ?? 0) > 0 && <div className="fact danger"><span>منها مترحل من فترات فاتت</span><b>{egp(p.carriedPiasters!)} ج</b></div>}
                        {(p.unsettledPiasters ?? 0) > 0 && <div className="fact danger"><span>سلفة فترة فاتت لسه ما اتسوّتش</span><b>{egp(p.unsettledPiasters!)} ج</b></div>}
                      </div>
                      </details>
                    </div>
                    <div className="text-end shrink-0 min-w-[110px]">
                      <div className="text-[26px] font-bold leading-none text-accent">{egp(dueOf(p))} ج</div>
                      <div className="text-[16px] font-semibold text-accentlight mt-1.5">
                        {dueOf(p) > 0 ? (p.active === false ? "مرتب أخير مستحق" : "مستحق") : "خالص"}
                      </div>
                    </div>
                    {dueOf(p) <= 0 && p.paidPiasters === 0 && p.advancesPiasters > 0
                      && (p.grossPiasters ?? 0) > 0 && (
                      <button disabled={pending} className={rowBtn}
                        onClick={() => { moneyKey.rotate();
                          setGate({ title: `تسوية سلفة ${p.name}`, action: "payroll",
                            binding: { entityId: p.id },
                            exec: (token) => run(() => payrollPayAction(p.id,
                              { amountPiasters: 0, idempotencyKey: moneyKey.key, stepUpToken: token }),
                              () => { moneyKey.rotate();
                                if (fetchedPeople) void loadPeople(empSearch, attDate); }) }); }}>
                        سوّي السلفة
                      </button>
                    )}
                    {dueOf(p) > 0 && (payConfirm === p.id ? (
                      <span className="flex gap-2.5">
                        <button autoFocus disabled={pending} className={rowBtn}
                          onClick={() => setGate({ title: `صرف مرتب ${p.name}`, action: "payroll",
                            binding: { entityId: p.id },
                            exec: (token) => run(() => payrollPayAction(p.id,
                              { idempotencyKey: moneyKey.key, stepUpToken: token }),
                              () => { setPayConfirm(null); moneyKey.rotate();
                                if (fetchedPeople) void loadPeople(empSearch, attDate); }) })}>
                          {pending ? "بيصرف…" : "أكّد الصرف"}
                        </button>
                        <button disabled={pending} onClick={() => setPayConfirm(null)}
                          className="min-h-[52px] px-5 rounded-[14px] bg-panel text-grey text-[18px] font-bold hover:text-ink disabled:opacity-45">
                          إلغاء
                        </button>
                      </span>
                    ) : (
                      <button disabled={pending} className={rowBtn} onClick={() => { moneyKey.rotate(); setPayConfirm(p.id); }}>
                        اصرف
                      </button>
                    ))}
                  </div>
                  {p.active !== false && (
                  <div className="grid grid-cols-2 sm:flex gap-2.5 mt-4 sm:flex-wrap" role="group" aria-label={`حضور ${p.name}`}>
                    {ATTENDANCE.map(([value, label]) => {
                      const marked = attMarks[`${attDate}:${p.id}`]
                        ?? (attDate === todayCairo ? p.todayStatus : (p.attendanceStatus ?? ""));
                      return (
                      <button key={value} disabled={pending || !minutesOk(attLate) || !minutesOk(attOver)} aria-pressed={marked === value}
                        onClick={() => run(() => attendanceMarkAction(p.id, value, {
                          date: attDate,
                          lateMinutes: value === "LATE" ? parseNum(attLate) || undefined : undefined,
                          overtimeMinutes: parseNum(attOver) || undefined,
                        }), () => { setAttMarks((m) => ({ ...m, [`${attDate}:${p.id}`]: value }));
                          setAttLate(""); setAttOver(""); })}
                        className={`min-h-[48px] px-5 rounded-full text-[17px] disabled:opacity-45 disabled:hover:text-ink ${marked === value
                          ? value === "ABSENT" ? "bg-danger text-onaccent font-bold" : "bg-accent text-onaccent font-bold"
                          : "bg-panel font-semibold hover:text-accent"}`}>
                        {label}
                      </button>
                      );
                    })}
                    {!p.todayStatus && attDate === todayCairo && !attMarks[`${attDate}:${p.id}`] && (
                      <span className="self-center text-[16px] font-semibold text-warn">لسه ما اتسجلش</span>
                    )}
                    {(!minutesOk(attLate) || !minutesOk(attOver)) && (
                      <span className="self-center text-[16px] font-semibold text-danger">الدقائق رقم صحيح لحد ٧٢٠</span>
                    )}
                    <button disabled={pending} aria-expanded={editEmpId === p.id} aria-controls={`growth-edit-${p.id}`}
                      onClick={() => {
                        setEditEmpId(editEmpId === p.id ? null : p.id);
                        setEditEmp({ name: p.name, role: p.role, branchId: p.branchId ?? "",
                          monthly: String(p.monthlyPiasters / 100),
                          rest: String(p.restWeekday ?? 5), phone: p.phone ?? "" });
                      }}
                      className="min-h-[48px] px-5 rounded-full bg-panel font-bold text-[17px] disabled:opacity-45">
                      تعديل الموظف
                    </button>
                    {terminateConfirm === p.id ? (
                      <span className="flex gap-2.5 ms-auto">
                        <button disabled={pending}
                          onClick={() => setGate({ title: `إنهاء خدمة ${p.name}`, action: "users",
                            binding: { entityId: p.id },
                            exec: (token) => run(() => employeeTerminateAction(p.id, token),
                              () => { setTerminateConfirm(null);
                                if (fetchedPeople) void loadPeople(empSearch, attDate); }) })}
                          className="min-h-[48px] px-5 rounded-full bg-danger text-onaccent text-[17px] font-bold disabled:opacity-45">
                          أكّد إنهاء الخدمة
                        </button>
                        <button disabled={pending} onClick={() => setTerminateConfirm(null)}
                          className="min-h-[48px] px-5 rounded-full bg-panel text-grey text-[17px] font-bold disabled:opacity-45">
                          إلغاء
                        </button>
                      </span>
                    ) : (
                      <button disabled={pending} onClick={() => setTerminateConfirm(p.id)}
                        className="min-h-[48px] px-5 rounded-full bg-panel text-danger text-[17px] font-bold ms-auto disabled:opacity-45">
                        إنهاء خدمة
                      </button>
                    )}
                  </div>
                  )}
                  {p.active === false && (
                    <div className="flex gap-2.5 mt-4 flex-wrap">
                      <button disabled={pending}
                        onClick={() => setGate({ title: `إعادة تفعيل ${p.name}`, action: "users",
                          binding: { entityId: p.id },
                          exec: (token) => run(() => employeeUpdateAction(p.id,
                            { active: true, stepUpToken: token }),
                            () => { if (fetchedPeople) void loadPeople(empSearch, attDate); }) })}
                        className="min-h-[48px] px-5 rounded-full bg-panel text-accent font-bold text-[17px] disabled:opacity-45">
                        إعادة تفعيل
                      </button>
                      <button disabled={pending} aria-expanded={editEmpId === p.id} aria-controls={`growth-edit-${p.id}`}
                        onClick={() => {
                          setEditEmpId(editEmpId === p.id ? null : p.id);
                          setEditEmp({ name: p.name, role: p.role, branchId: p.branchId ?? "",
                            monthly: String(p.monthlyPiasters / 100),
                            rest: String(p.restWeekday ?? 5), phone: p.phone ?? "" });
                        }}
                        className="min-h-[48px] px-5 rounded-full bg-panel font-bold text-[17px] disabled:opacity-45">
                        تعديل الموظف
                      </button>
                    </div>
                  )}
                  {editEmpId === p.id && (
                    <div id={`growth-edit-${p.id}`} className="mt-4 rounded-[20px] bg-pinksoft px-5 sm:px-6 py-6">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                        <Field label="الاسم">
                          <input value={editEmp.name} onChange={(e) => setEditEmp({ ...editEmp, name: e.target.value })} className={input} />
                        </Field>
                        <Field label="الشغلانة">
                          <input value={editEmp.role} onChange={(e) => setEditEmp({ ...editEmp, role: e.target.value })} className={input} />
                        </Field>
                        <Field label="المرتب الشهري (ج)">
                          <input value={editEmp.monthly} inputMode="decimal" onChange={(e) => setEditEmp({ ...editEmp, monthly: e.target.value })} className={input} />
                        </Field>
                        <Field label="الموبايل (اختياري)">
                          <input value={editEmp.phone} inputMode="tel" onChange={(e) => setEditEmp({ ...editEmp, phone: e.target.value })} className={input} />
                        </Field>
                        <Field label="الفرع">
                          <select value={editEmp.branchId} onChange={(e) => setEditEmp({ ...editEmp, branchId: e.target.value })}
                            className={`${input} ps-5 pe-11 cursor-pointer`}>
                            <option value="">من غير فرع</option>
                            {data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                          </select>
                        </Field>
                        <Field label="يوم الراحة">
                          <select value={editEmp.rest} onChange={(e) => setEditEmp({ ...editEmp, rest: e.target.value })}
                            className={`${input} ps-5 pe-11 cursor-pointer`}>
                            {["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"].map((d, i) =>
                              <option key={d} value={i}>{d}</option>)}
                          </select>
                        </Field>
                      </div>
                      <button disabled={pending || !editEmp.name.trim() || !editEmp.role.trim()
                          || !moneyOk(editEmp.monthly) || piastersOf(editEmp.monthly) <= 0}
                        onClick={() => setGate({ title: `تعديل موظف ${p.name}`, action: "users",
                          binding: { entityId: p.id },
                          exec: (token) => run(() => employeeUpdateAction(p.id, {
                            name: editEmp.name.trim(), role: editEmp.role.trim(),
                            branchId: editEmp.branchId || null,
                            monthlyPiasters: piastersOf(editEmp.monthly),
                            restWeekday: Number(editEmp.rest),
                            phone: editEmp.phone.trim() || null, stepUpToken: token }),
                            () => { setEditEmpId(null);
                              if (fetchedPeople) void loadPeople(empSearch, attDate); }) })}
                        className="mt-5 w-full h-[60px] rounded-[16px] bg-accent text-onaccent text-[19px] font-bold ds-press disabled:opacity-45">
                        احفظ التعديل
                      </button>
                    </div>
                  )}
                </div>
              ))}</ShowMore>
              {empCursor && (
                <button disabled={empLoading} className={`${rowBtn} w-full`}
                  onClick={() => void loadPeople(empSearch, attDate, empCursor, true)}>
                  {empLoading ? "بيجيب…" : `عرض المزيد من الموظفين — معروض ${ar(people.length)} من ${ar(empTotal ?? people.length)}`}
                </button>
              )}
              {!fetchedPeople && payroll.totalEmployees > people.length && (
                <button disabled={empLoading} className={`${rowBtn} w-full`}
                  onClick={() => void loadPeople(empSearch, attDate)}>
                  {empLoading ? "بيجيب…" : "عرض كل الموظفين بصفحات"}
                </button>
              )}
              {people.length === 0 && (
                <div className="rounded-[20px] bg-panel2 px-6 py-4 text-[18px] text-grey shrink-0">
                  {empSearch.trim() ? "مفيش موظف مطابق للبحث ده." : "مفيش موظفين مسجلين لسه."}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === "delivery" && (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,330px)_minmax(0,1fr)] gap-5 items-start">
            <Decision
              label="طلبات مفتوحة"
              value={bigNum(delivery.openCount)} unit="طلب"
              facts={[
                ["قيمة المفتوح", money(delivery.openValuePiasters)],
                ["توصيل النهاردة", money(delivery.todayRevenuePiasters)],
              ]}
              action={
                <button className={decisionBtn} aria-expanded={formOpen} aria-controls="growth-delivery-form" onClick={() => setFormOpen((v) => !v)}>
                  {formOpen ? "اقفل الطلب" : "طلب توصيل جديد"}
                </button>
              }
            />
            <div className="flex flex-col gap-3 min-w-0">
              {formOpen && (
                <div id="growth-delivery-form" className="rounded-[22px] bg-pinksoft px-5 sm:px-6 py-6 shrink-0">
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
                    <div className="md:col-span-2 flex flex-col gap-3">
                      <span className="text-[16px] font-semibold text-accentlight">الأصناف</span>
                      {dLines.map((l, i) => {
                        const pr = data.products.find((x) => x.id === l.productId);
                        return (
                          <div key={i} className="grid grid-cols-1 min-[520px]:grid-cols-[minmax(0,1fr)_150px_auto] gap-3 items-center">
                            <select aria-label={`صنف ${ar(i + 1)}`} value={l.productId}
                              onChange={(e) => setDLines(dLines.map((x, j) => j === i ? { ...x, productId: e.target.value } : x))}
                              className={`${input} ps-5 pe-11 cursor-pointer`}>
                              {data.products.filter((x) => x.active).map((x) => (
                                <option key={x.id} value={x.id}>{x.name} — {egp(x.pricePiasters)} ج/{unitLabel(x.sellBy)}</option>
                              ))}
                            </select>
                            <input aria-label={`كمية صنف ${ar(i + 1)} (${pr ? unitLabel(pr.sellBy) : "قطعة"})`}
                              value={l.qty} inputMode="decimal" placeholder="٠"
                              onChange={(e) => setDLines(dLines.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))}
                              className={input} />
                            <button type="button" disabled={dLines.length === 1}
                              onClick={() => setDLines(dLines.filter((_, j) => j !== i))}
                              className="min-h-[52px] px-5 rounded-[14px] bg-panel font-bold text-[17px] text-danger disabled:opacity-40">شيل</button>
                          </div>
                        );
                      })}
                      <button type="button" onClick={() => setDLines([...dLines, { productId: data.products.find((x) => x.active)?.id ?? "", qty: "" }])}
                        className="self-start min-h-[52px] px-6 rounded-full bg-panel font-bold text-[17px] hover:text-accent">+ صنف</button>
                    </div>
                    <Field label="من فرع">
                      <select value={form.branchId} disabled={data.user.role === "CASHIER"}
                        onChange={(e) => setForm({ ...form, branchId: e.target.value })}
                        className={`${input} ps-5 pe-11 cursor-pointer disabled:opacity-60`}>
                        {shops.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                      </select>
                    </Field>
                    <Field label="طريقة الدفع">
                      <select value={form.paymentMethod}
                        onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })}
                        className={`${input} ps-5 pe-11 cursor-pointer`}>
                        <option value="CASH">كاش</option><option value="CARD">كارت</option><option value="WALLET">محفظة</option>
                      </select>
                    </Field>
                    <Field label="رسوم التوصيل (ج)">
                      <input value={form.fee} inputMode="decimal" placeholder="٠"
                        onChange={(e) => setForm({ ...form, fee: e.target.value })} className={input} />
                    </Field>
                    <Field label="مقدم اتدفع (ج)">
                      <input value={form.prepaid} inputMode="decimal" placeholder="٠"
                        onChange={(e) => setForm({ ...form, prepaid: e.target.value })} className={input} />
                    </Field>
                    <Field label="ملحوظة (اختياري)">
                      <input value={form.note} placeholder="وقت التسليم، علامة…"
                        onChange={(e) => setForm({ ...form, note: e.target.value })} className={input} />
                    </Field>
                  </div>
                  <button
                    disabled={pending || !form.customerName.trim() || !form.phone.trim() || !form.address.trim()
                      || !form.branchId || !moneyOkOrEmpty(form.fee) || !moneyOkOrEmpty(form.prepaid)
                      || piastersOf(form.prepaid) > formTotal
                      || dLines.some((l) => !l.productId || !qtyOk(l.qty) || milliOf(l.qty) <= 0)}
                    onClick={() => run(
                      () => deliveryCreateAction({
                        customerName: form.customerName.trim(), phone: form.phone.trim(),
                        address: form.address.trim(), branchId: form.branchId,
                        lines: dLines.map((l) => ({ productId: l.productId, qtyMilli: milliOf(l.qty) })),
                        deliveryFeePiasters: piastersOf(form.fee),
                        prepaidPiasters: piastersOf(form.prepaid),
                        note: form.note.trim() || undefined,
                        idempotencyKey: deliveryKey.current,
                        paymentMethod: form.paymentMethod,
                      }),
                      () => { setFormOpen(false); deliveryKey.current = crypto.randomUUID();
                        setDLines([{ productId: data.products.find((x) => x.active)?.id ?? "", qty: "" }]);
                        setForm({ ...form, customerName: "", phone: "", address: "", fee: "", note: "", prepaid: "" }); },
                    )}
                    className="mt-6 w-full h-[64px] rounded-[16px] bg-accent text-onaccent text-[20px] font-bold ds-press hover:bg-accentlight disabled:hover:bg-accent disabled:opacity-45 disabled:shadow-none">
                    {pending ? "بيعمل الطلب…" : `اعمل الطلب${formTotal ? ` — ${egp(formTotal)} ج` : ""}`}
                  </button>
                </div>
              )}

              <ShowMore initial={6}>{openOrders.map((o) => {
                const st = DELIVERY[o.status] ?? { label: o.status, tone: "neutral" as Tone };
                return (
                  <div key={o.id} id={`growth-order-${o.id}`} className={`${row} flex items-center gap-4 sm:gap-5 flex-wrap ${highlightId === o.id ? "ring-4 ring-accent" : ""}`}>
                    <div className="flex-1 min-w-[min(220px,100%)]">
                      <div className="text-[22px] font-bold leading-snug">
                        <span data-no-i18n>{o.customerName}</span>
                        <span className="text-accentlight font-semibold text-[17px]"> · {ar(o.code)}</span>
                      </div>
                      <div className="text-[16px] text-grey mt-1"><span data-no-i18n>{o.address}</span> · <b dir="ltr" data-no-i18n className="text-ink">{o.phone}</b></div>
                      <details className="mt-1">
                        <summary className="min-h-[44px] flex items-center cursor-pointer list-none text-[16px] font-bold text-accent">تفاصيل الطلب</summary>
                        <div className="facts compact in-row pb-2" style={{gridTemplateColumns:"repeat(auto-fit,minmax(min(135px,46%),1fr))"}}>
                          <div className="fact"><span>العنوان</span><b data-no-i18n>{o.address}</b></div>
                          <div className="fact"><span>الموبايل</span><b dir="ltr" data-no-i18n>{o.phone}</b></div>
                          <div className="fact"><span>من فرع</span><b>{o.branchName}</b></div>
                          <div className="fact"><span>الدفع</span><b>{PAY[o.paymentMethod] ?? o.paymentMethod}</b></div>
                          {o.items > 1 && <div className="fact"><span>أصناف</span><b>{ar(o.items)}</b></div>}
                          {o.deliveryFeePiasters > 0 && <div className="fact"><span>رسوم التوصيل</span><b>{egp(o.deliveryFeePiasters)} ج</b></div>}
                          {(o.prepaidPiasters ?? 0) > 0 && <div className="fact"><span>مقدم مدفوع</span><b>{egp(o.prepaidPiasters!)} ج — الباقي {egp(o.totalPiasters - o.prepaidPiasters!)} ج</b></div>}
                        </div>
                      </details>
                      <div className="mt-1.5"><StatusText tone={st.tone}>{st.label}</StatusText></div>
                    </div>
                    <div className="text-[26px] font-bold text-accent whitespace-nowrap shrink-0">
                      {egp(o.totalPiasters)} ج
                    </div>
                    <span className="flex gap-2.5 shrink-0">
                      {o.status === "OUT_FOR_DELIVERY" && (
                        <span className="flex items-end gap-2.5">
                          <Field label={`قبض السائق (ج) — المستحق ${egp(o.totalPiasters - (o.prepaidPiasters ?? 0))}`}>
                            <input value={collected[o.id] ?? String((o.totalPiasters - (o.prepaidPiasters ?? 0)) / 100)}
                              inputMode="decimal" aria-label="قبض السائق الفعلي"
                              onChange={(e) => setCollected({ ...collected, [o.id]: e.target.value })}
                              className={`${input} w-[150px]`} />
                          </Field>
                        </span>
                      )}
                      {st.next && (
                        <button disabled={pending || (o.status === "OUT_FOR_DELIVERY"
                            && (!moneyOkOrEmpty(collected[o.id] ?? "0")
                              || piastersOf(collected[o.id] ?? String((o.totalPiasters - (o.prepaidPiasters ?? 0)) / 100))
                                > o.totalPiasters - (o.prepaidPiasters ?? 0)))}
                          className={rowBtn}
                          onClick={() => run(() => deliveryAdvanceAction(o.id,
                            o.status === "OUT_FOR_DELIVERY"
                              ? { collectedPiasters: piastersOf(collected[o.id]
                                  ?? String((o.totalPiasters - (o.prepaidPiasters ?? 0)) / 100)) }
                              : undefined))}>
                          {st.next}
                        </button>
                      )}
                      <button disabled={pending} aria-expanded={cancelId === o.id} aria-controls={`growth-cancel-${o.id}`}
                        onClick={() => { setCancelId(cancelId === o.id ? null : o.id); setCancelReason(""); }}
                        className={`min-h-[52px] px-5 rounded-[14px] text-danger text-[18px] font-bold disabled:opacity-45 disabled:hover:bg-panel whitespace-nowrap ${cancelId === o.id ? "bg-pinksoft" : "bg-panel hover:bg-pinksoft"}`}>
                        إلغاء الطلب
                      </button>
                    </span>
                    {cancelId === o.id && (
                      <span id={`growth-cancel-${o.id}`} className="w-full flex flex-wrap items-end gap-3">
                        <span className="flex-1 min-w-[min(200px,100%)]">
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
              })}</ShowMore>
              {openOrders.length === 0 && !formOpen && (
                <div className="rounded-[20px] bg-panel2 px-6 py-4 text-[18px] text-grey shrink-0">مفيش طلبات مفتوحة دلوقتي.</div>
              )}

              {doneOrders.length > 0 && (
                <details className="rounded-[20px] bg-panel2 px-4 sm:px-5 py-2 mt-2">
                  <summary className="min-h-[52px] flex items-center cursor-pointer list-none text-[19px] font-bold">آخر اللي خلص · {ar(Math.min(8, doneOrders.length))}</summary>
                  <div className="flex flex-col gap-3 pb-4 pt-2">
                  {doneOrders.slice(0, 8).map((o) => {
                    const st = DELIVERY[o.status] ?? { label: o.status, tone: "neutral" as Tone };
                    return (
                      <div key={o.id} id={`growth-order-${o.id}`} className={`${row} flex items-center gap-4 sm:gap-5 flex-wrap ${highlightId === o.id ? "ring-4 ring-accent" : ""}`}>
                        <div className="flex-1 min-w-[min(220px,100%)]">
                          <div className="text-[20px] font-bold leading-snug">
                            <span data-no-i18n>{o.customerName}</span>
                            <span className="text-accentlight font-semibold text-[17px]"> · {ar(o.code)}</span>
                          </div>
                          <div className="facts compact in-row mt-3" style={{gridTemplateColumns:"repeat(auto-fit,minmax(min(145px,46%),1fr))"}}><div className="fact"><span>العنوان</span><b data-no-i18n>{o.address}</b></div><div className="fact"><span>من فرع</span><b>{o.branchName}</b></div>{(o.paidPiasters ?? 0) > 0 && <div className="fact"><span>اتقبض فعليًا</span><b>{egp(o.paidPiasters!)} ج</b></div>}{(o.shortPiasters ?? 0) > 0 && <div className="fact danger"><span>ناقص قبض مستحق</span><b>{egp(o.shortPiasters!)} ج</b></div>}</div>
                        </div>
                        <StatusText tone={st.tone}>{st.label}</StatusText>
                        <div className="text-[22px] font-bold text-accent whitespace-nowrap shrink-0">
                          {egp(o.totalPiasters)} ج
                        </div>
                        {o.status === "DELIVERED" && (
                          <button disabled={pending} aria-expanded={returnId === o.id} aria-controls={`growth-return-${o.id}`}
                            onClick={() => { setReturnId(returnId === o.id ? null : o.id); setReturnReason(""); }}
                            className={`min-h-[52px] px-5 rounded-[14px] text-danger text-[18px] font-bold disabled:opacity-45 disabled:hover:bg-panel whitespace-nowrap shrink-0 ${returnId === o.id ? "bg-pinksoft" : "bg-panel hover:bg-pinksoft"}`}>
                            مرتجع الطلب
                          </button>
                        )}
                        {returnId === o.id && o.status === "DELIVERED" && (
                          <span id={`growth-return-${o.id}`} className="w-full flex flex-wrap items-end gap-3">
                            <span className="flex-1 min-w-[min(200px,100%)]">
                              <Field label="سبب المرتجع (إلزامي)">
                                <input value={returnReason} autoFocus placeholder="الزبون رجّع الطلب…"
                                  onChange={(e) => setReturnReason(e.target.value)} className={input} />
                              </Field>
                            </span>
                            <span className="min-w-[170px]">
                              <Field label="طريقة الرد — نفس طريقة القبض">
                                <div className={`${input} flex items-center font-bold`}>
                                  {PAY[o.paymentMethod] ?? o.paymentMethod} — هيترد المدفوع {egp(o.paidPiasters ?? o.totalPiasters)} ج
                                </div>
                              </Field>
                            </span>
                            <button disabled={pending || !returnReason.trim()}
                              onClick={() => {
                                const binding = { entityId: o.id, amountPiasters: o.paidPiasters ?? o.totalPiasters,
                                  payloadHash: managerApprovalHash("delivery.return", {
                                    orderId: o.id, reason: returnReason.trim(),
                                    refundMethod: o.paymentMethod,
                                    amountPiasters: o.paidPiasters ?? null }) };
                                const exec = (managerToken?: string) =>
                                  run(() => deliveryReturnAction(o.id, {
                                    reason: returnReason.trim(), refundMethod: o.paymentMethod,
                                    idempotencyKey: returnKey.key, managerToken }),
                                    () => { returnKey.rotate(); setReturnId(null); setReturnReason(""); });
                                if ((o.paidPiasters ?? o.totalPiasters) > roleCap(data.user.role, "returnTotalPiasters"))
                                  setGate({ title: "موافقة مدير على مرتجع التوصيل",
                                    action: "manager-approve", manager: true, binding,
                                    exec: (mt) => exec(mt) });
                                else exec();
                              }}
                              className="h-[60px] px-7 rounded-[16px] bg-danger text-onaccent text-[18px] font-bold ds-press disabled:opacity-45 whitespace-nowrap">
                              {pending ? "بيرجّع…" : "أكّد المرتجع"}
                            </button>
                          </span>
                        )}
                      </div>
                    );
                  })}
                  </div>
                </details>
              )}
            </div>
          </div>
        )}

        {tab === "loyalty" && (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,330px)_minmax(0,1fr)] gap-5 items-start">
            <Decision
              label="نقط لسه مع الزباين"
              value={bigNum(pointsOut)} unit="نقطة"
              facts={[
                ["قيمتها عند الاستبدال", money(pointsOut * 50)],
                ["زباين الولاء", bigNum(loyalty.customerCount)],
                ["نقط اتبدلت لحد دلوقتي", bigNum(loyalty.pointsRedeemed)],
              ]}
              action={<>
                {customers[0] && customers[0].points > 0 ? (
                  <button disabled={pending} className={decisionBtn}
                    onClick={() => { setRedeemId(customers[0].id); setRedeemPts(""); scrollToRow(`growth-redeem-${customers[0].id}`); }}>
                    بدّل نقط <span data-no-i18n>{customers[0].name}</span>
                  </button>
                ) : <div role="status" className={decisionStatus}>مفيش نقط تتبدل</div>}
                <button aria-expanded={custForm} aria-controls="growth-customer-form" onClick={() => setCustForm((v) => !v)}
                  className={`w-full min-h-[54px] px-4 rounded-[16px] text-[18px] font-bold mt-3 ${custForm ? "bg-pinksoft text-accent" : "bg-panel text-ink hover:bg-pinksoft"}`}>
                  {custForm ? "اقفل العميل" : "عميل جديد"}
                </button>
              </>}
            />
            <div className="flex flex-col gap-3 min-w-0">
              {custForm && (
                <div id="growth-customer-form" className="rounded-[22px] bg-pinksoft px-5 sm:px-6 py-6 shrink-0">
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
                      idempotencyKey: custKey.key,
                    }), () => { custKey.rotate(); setCustForm(false); setCust({ name: "", phone: "", address: "", branchId: "" }); })}
                    className="mt-6 w-full h-[64px] rounded-[16px] bg-accent text-onaccent text-[20px] font-bold ds-press hover:bg-accentlight disabled:hover:bg-accent disabled:opacity-45 disabled:shadow-none">
                    {pending ? "بيعمل…" : "اعمل العميل"}
                  </button>
                </div>
              )}
              <ShowMore initial={8}>{customers.map((c) => (
                <div key={c.id} id={`growth-redeem-${c.id}`} className={highlightId === c.id ? `${row} ring-4 ring-accent` : row}>
                  <div className="flex items-center gap-5 flex-wrap">
                    <div className="flex-1 min-w-[min(200px,100%)]">
                      <div data-no-i18n className="text-[22px] font-bold leading-snug">{c.name}</div>
                      <div className="text-[16px] text-grey mt-1"><b dir="ltr" data-no-i18n className="text-ink">{ar(c.phone)}</b> · {ar(c.visits)} زيارة · اشترى بـ{egp(c.spentPiasters)} ج</div>
                    </div>
                    <div className="text-end shrink-0 min-w-[100px]">
                      <div className="text-[30px] font-bold leading-none text-accent">{ar(c.points)}</div>
                      <div className="text-[16px] font-semibold text-accentlight mt-1.5">
                        نقطة = {egp(c.points * 50)} ج
                      </div>
                    </div>
                    <button disabled={pending || c.points <= 0} aria-expanded={redeemId === c.id} aria-controls={`growth-redeem-form-${c.id}`}
                      className={redeemId === c.id ? `${rowBtn} bg-accent text-onaccent` : rowBtn}
                      onClick={() => { setRedeemId(redeemId === c.id ? null : c.id); setRedeemPts(""); }}>
                      {redeemId === c.id ? "اقفل" : "استبدل"}
                    </button>
                  </div>
                  {redeemId === c.id && (
                    <div id={`growth-redeem-form-${c.id}`} className="flex items-end gap-3 mt-5 flex-wrap">
                      <div className="flex-1 min-w-[180px]">
                        <Field label={`كام نقطة؟ معاه ${ar(c.points)}`}>
                          <input value={redeemPts} autoFocus inputMode="numeric" placeholder="٠"
                            onChange={(e) => setRedeemPts(e.target.value)} className={input}
                            aria-label={`نقط ${c.name} اللي هتتبدل`} />
                        </Field>
                      </div>
                      <button
                        disabled={pending || !intOk(redeemPts) || parseNum(redeemPts) <= 0 || parseNum(redeemPts) > c.points}
                        onClick={() => run(
                          () => loyaltyRedeemAction(c.id, parseNum(redeemPts), moneyKey.key),
                          () => { setRedeemId(null); setRedeemPts(""); moneyKey.rotate(); },
                        )}
                        className="h-[60px] px-8 rounded-[16px] bg-accent text-onaccent text-[19px] font-bold ds-press hover:bg-accentlight disabled:hover:bg-accent disabled:opacity-45 disabled:shadow-none whitespace-nowrap">
                        {pending ? "بيبدّل…" : `أكّد — ${egp(parseNum(redeemPts) * 50)} ج`}
                      </button>
                      {parseNum(redeemPts) > c.points ? (
                        <span className="w-full text-[16px] font-semibold text-danger">
                          النقط دي أكتر من اللي معاه
                        </span>
                      ) : redeemPts.trim() !== "" && !intOk(redeemPts) && (
                        <span className="w-full text-[16px] font-semibold text-danger">
                          النقط رقم صحيح — مفيش نص نقطة
                        </span>
                      )}
                    </div>
                  )}
                </div>
              ))}</ShowMore>
              {customers.length === 0 && (
                <div className="rounded-[20px] bg-panel2 px-6 py-4 text-[18px] text-grey shrink-0">مفيش زباين ولاء مسجلين لسه.</div>
              )}
            </div>
          </div>
        )}

        {tab === "eta" && (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,330px)_minmax(0,1fr)] gap-5 items-start">
            <Decision
              label={etaReady ? "مستنية الإرسال" : "الفاتورة الإلكترونية"}
              value={etaReady ? bigNum(etaWaiting) : "غير مهيأة"}
              unit={etaReady ? "فاتورة" : undefined}
              facts={[
                ["في الطابور", bigNum(eta.queued)],
                ["جاهزة للإرسال", bigNum(eta.ready)],
                ["اتبعتت", bigNum(eta.submitted)],
                ["فشلت", bigNum(eta.failed)],
              ]}
              action={<>
                <button disabled={pending} className={decisionBtn}
                  onClick={() => setGate({ title: "تجهيز فواتير ETA", action: "eta",
                    exec: (token) => run(() => etaQueueAction({ stepUpToken: token })) })}>
                  {pending ? "بيجهّز…" : "ضيف فواتير النهاردة"}
                </button>
                {eta.queued > 0 && (
                  <button disabled={pending}
                    onClick={() => setGate({ title: "إعادة تجهيز طابور ETA", action: "eta",
                      exec: (token) => run(() => etaRetryQueueAction(50, token)) })}
                    className="w-full min-h-[54px] px-4 rounded-[16px] bg-panel text-ink text-[18px] font-bold hover:bg-pinksoft mt-3 disabled:opacity-45">
                    إعادة تجهيز الطابور
                  </button>
                )}
              </>}
            />
            <div className="flex flex-col gap-3 min-w-0">
              {!etaReady && (
                <p className="text-[16px] text-grey shrink-0">الإرسال للمصلحة <b className="text-ink">واقف</b> · الناقص بيانات التسجيل والشهادة · الطابور دلوقتي بيجهّز الفواتير بس · قبل الإرسال اختبار فعلي</p>
              )}
              <ShowMore initial={8}>{eta.documents.map((d) => {
                const st = ETA[d.status] ?? { label: d.status, tone: "neutral" as Tone };
                return (
                  <div key={d.id} className={`${row} flex items-center gap-5 flex-wrap`}>
                    <div className="flex-1 min-w-[min(220px,100%)]">
                      <div className="text-[22px] font-bold leading-snug">
                        فاتورة <span dir="ltr">{d.code}</span>
                      </div>
                      <div className="flex items-center gap-4 mt-2 flex-wrap">
                        <span className="text-[16px] text-accentlight">
                          {new Date(d.createdAt).toLocaleDateString(formatLocale() === "en" ? "en-GB" : "ar-EG", { day: "numeric", month: "long" })}
                        </span>
                        <StatusText tone={st.tone}>{st.label}</StatusText>
                      </div>
                      {(d.status === "FAILED" || d.status === "QUEUED") && d.error && (
                        <div data-no-i18n className="text-[16px] font-semibold text-danger mt-2 leading-relaxed">{d.error}</div>
                      )}
                    </div>
                    <div className="text-[26px] font-bold text-accent whitespace-nowrap shrink-0">
                      {egp(d.totalPiasters)} ج
                    </div>
                    {(d.status === "FAILED" || d.status === "QUEUED") && (
                      <button disabled={pending} className={rowBtn}
                        onClick={() => setGate({ title: "إعادة تجهيز مستند ETA", action: "eta",
                          binding: { entityId: d.id },
                          exec: (token) => run(() => etaRetryAction(d.id, { stepUpToken: token })) })}>
                        حاول تاني
                      </button>
                    )}
                  </div>
                );
              })}</ShowMore>
              {eta.documents.length === 0 && (
                <div className="rounded-[20px] bg-panel2 px-6 py-4 text-[18px] text-grey shrink-0">الطابور فاضي.</div>
              )}
            </div>
          </div>
        )}
      </div>
      {gate && <PinGate title={gate.title} action={gate.action} manager={gate.manager}
        binding={gate.binding} onClose={() => setGate(null)}
        onToken={(tok) => { const g = gate; setGate(null); g.exec(tok); }} />}
    </Panel>
  );
}
