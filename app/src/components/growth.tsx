"use client";
/** الناس والتوصيل — ٤ تابات منفصلة، كل تاب جدول حقيقي:
 *  الموظفون والمرتبات / التوصيل / الولاء والعملاء / الفاتورة الإلكترونية
 *  (الأخيرة لينك للمحاسبة — مكانها الواحد هناك). الصف فيه أكشن رئيسي
 *  واحد والباقي في قائمة ⋯، و«إنهاء خدمة» جوه القائمة مع تأكيد. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { GrowthPayrollEmployeeDTO, Snapshot } from "@/lib/types";
import { ar, egp, parseNum, unitLabel, pct } from "@/lib/format";
import { PinGate, daysLabel, useIdempotencyKey } from "./shared";
import { PageHeader, Section, StatStrip, StatusBadge, DataTable, RowMenu, MenuItem, Tabs, DatePicker } from "./ui";
import {
  attendanceMarkAction, payrollPayAction, deliveryCreateAction, deliveryAdvanceAction,
  loyaltyRedeemAction, employeeCreateAction,
  payrollAdvanceAction, customerCreateAction, deliveryCancelAction,
  deliveryReturnAction, employeeTerminateAction, employeeUpdateAction,
} from "@/app/actions";
import { useAction, type Notify } from "./use-action";
import { intOk, milliOf, moneyOk, moneyOkOrEmpty, piastersOf, qtyOk } from "./money-input";
import { ROLE_LABEL, managerApprovalHash, roleCap, type Role } from "@/lib/domain/core";

const ATTENDANCE = [["PRESENT", "حاضر"], ["LATE", "متأخر"], ["ABSENT", "غايب"], ["LEAVE", "إجازة مدفوعة"]] as const;
type BadgeTone = "muted" | "danger" | "warn" | "success" | "info" | "accent";
const DELIVERY: Record<string, { label: string; tone: BadgeTone; next?: string }> = {
  NEW: { label: "جديد", tone: "warn", next: "ابدأ التحضير" },
  PREPARING: { label: "بيتحضّر", tone: "info", next: "طلّعه للتوصيل" },
  OUT_FOR_DELIVERY: { label: "في الطريق", tone: "info", next: "اتسلّم" },
  DELIVERED: { label: "اتسلّم", tone: "success" },
  RETURNED: { label: "مرتجع", tone: "danger" },
  CANCELLED: { label: "اتلغى", tone: "danger" },
};
const PAY: Record<string, string> = { CASH: "كاش", CARD: "كارت", WALLET: "محفظة" };
const OPEN = ["NEW", "PREPARING", "OUT_FOR_DELIVERY"];

/** حقل بعنوان صغير — نفس شكل بقية الشاشات، من غير حقل عملاق. */
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="block text-sm font-semibold text-grey mb-1.5">{label}</span>
      {children}
    </label>
  );
}
/** اختيار من قائمة ⋯ يقفلها — ما تفضلش عايمة فوق الصف اللي اتفتح. */
const closeMenus = () =>
  document.querySelectorAll("details[open]").forEach((d) => d.removeAttribute("open"));
/** حقائق صف موسّع: اسم + رقم، من غير حيطان نص. */
function Facts({ items }: { items: [string, ReactNode, boolean?][] }) {
  return (
    <dl className="grid grid-cols-2 md:grid-cols-4 gap-x-5 gap-y-3 py-1">
      {items.map(([k, v, danger]) => (
        <div key={k} className="min-w-0">
          <dt>{k}</dt>
          <dd className={danger ? "text-danger" : undefined}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

type Tab = "people" | "delivery" | "loyalty"; // ETA مكانها الحسابات بس

export default function Growth({ data, notify }: { data: Snapshot; notify: Notify }) {
  const { pending, run } = useAction(notify);
  const moneyKey = useIdempotencyKey();
  const canPeople = data.user.role === "OWNER" || data.user.role === "ADMIN";
  const [tab, setTabState] = useState<Tab>(canPeople ? "people" : "delivery");
  const setTab = (t: Tab) => { setTabState(t); try { history.replaceState(null, "", `#growth/${t}`); } catch {} };
  useEffect(() => {
    const fromHash = () => {
      const t = location.hash.split("/")[1] as Tab | undefined;
      if (t && ["people", "delivery", "loyalty"].includes(t) && (canPeople || t !== "people")) setTabState(t);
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
  const deliveryAdvanceKey = useIdempotencyKey();
  const [returnId, setReturnId] = useState<string | null>(null);
  const [returnReason, setReturnReason] = useState("");
  const [redeemId, setRedeemId] = useState<string | null>(null);
  const [redeemPts, setRedeemPts] = useState("");
  const [empDetailId, setEmpDetailId] = useState<string | null>(null);
  const [orderDetailId, setOrderDetailId] = useState<string | null>(null);
  const [peopleShown, setPeopleShown] = useState(30);
  const [ordersShown, setOrdersShown] = useState(20);
  const [custShown, setCustShown] = useState(20);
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

  const { payroll, delivery, loyalty } = data.growth;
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


  const markAttendance = (p: (typeof people)[number], value: string) =>
    run(() => attendanceMarkAction(p.id, value, {
      date: attDate,
      lateMinutes: value === "LATE" ? parseNum(attLate) || undefined : undefined,
      overtimeMinutes: parseNum(attOver) || undefined,
    }), () => { setAttMarks((m) => ({ ...m, [`${attDate}:${p.id}`]: value }));
      setAttLate(""); setAttOver(""); });
  const openEdit = (p: (typeof people)[number]) => {
    setEditEmpId(editEmpId === p.id ? null : p.id);
    setEditEmp({ name: p.name, role: p.role, branchId: p.branchId ?? "",
      monthly: String(p.monthlyPiasters / 100),
      rest: String(p.restWeekday ?? 5), phone: p.phone ?? "" });
  };

  const tabOptions = ([
    { value: "people" as Tab, label: "الموظفون والمرتبات", count: unmarked || undefined },
    { value: "delivery" as Tab, label: "التوصيل", count: delivery.openCount || undefined },
    { value: "loyalty" as Tab, label: "الولاء والعملاء" },
  ]).filter((t) => canPeople || t.value !== "people");

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="الناس والولاء"
        sub={canPeople
          ? `${ar(present)} حاضر من ${ar(payroll.totalEmployees)} · مرتبات مستحقة ${egp(payrollDue)} ج`
          : `${ar(delivery.openCount)} طلب توصيل مفتوح`}
        actions={canPeople
          ? <button className="btn btn-primary btn-sm"
              aria-expanded={peopleForm === "employee"} aria-controls="growth-employee-form"
              onClick={() => { setTab("people");
                setPeopleForm(peopleForm === "employee" ? null : "employee"); }}>
              {peopleForm === "employee" ? "اقفل" : "موظف جديد"}</button>
          : <button className="btn btn-primary btn-sm"
              onClick={() => setTab("delivery")}>طلبات التوصيل</button>} />
      <Tabs value={tab} options={tabOptions} onChange={setTab} />

      {tab === "people" && (<>
        <StatStrip items={[
          { label: "حاضرين النهاردة", value: `${ar(present)} من ${ar(payroll.totalEmployees)}`,
            sub: payroll.totalEmployees ? pct((present / payroll.totalEmployees) * 100) : undefined },
          { label: "لسه ما اتسجلش", value: ar(unmarked), sub: unmarked ? "سجّل حضورهم أو غيابهم" : "كله متسجل", tone: unmarked > 0 ? "warn" : undefined },
          { label: `مرتبات مستحقة · ${payroll.periodLabel}`, value: `${egp(payrollDue)} ج`,
            sub: `الإجمالي ${egp(payroll.totalNetPiasters)} ج` },
          { label: "اتصرف منها", value: `${egp(payroll.totalPaidPiasters)} ج`,
            sub: payroll.totalNetPiasters ? pct((payroll.totalPaidPiasters / payroll.totalNetPiasters) * 100) : undefined },
        ]} />

        <Section title="الموظفون"
          actions={<>
            {firstDue ? (
              <button disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-primary btn-sm"
                onClick={() => { moneyKey.rotate(); setPayConfirm(firstDue.id); scrollToRow(`growth-pay-${firstDue.id}`); }}>
                {pending ? "بيشتغل…" : <>اصرف <span data-no-i18n>{firstDue.name}</span> — {egp(dueOf(firstDue))} ج</>}
              </button>
            ) : payrollDue > 0
              ? <span className="text-sm text-grey">في مستحق بره القائمة المعروضة</span>
              : <span className="text-sm text-grey">المرتبات خالصة</span>}
            <button aria-expanded={peopleForm === "advance"} aria-controls="growth-advance-form"
              onClick={() => setPeopleForm(peopleForm === "advance" ? null : "advance")}
              className="btn btn-ghost btn-sm">سلفة جديدة</button>
          </>}>
          {fetchedPeople ? (
            <p className="text-sm text-grey mb-3">المعروض <b className="text-ink">{ar(people.length)} من {ar(empTotal ?? people.length)} موظف</b> · الإجماليات والحضور من الكل{empCursor ? " · لسه في موظفين تحت" : ""}</p>
          ) : payroll.totalEmployees > people.length && (
            <p className="text-sm text-grey mb-3">المعروض في القائمة <b className="text-ink">أول {ar(people.length)} موظف</b> · مش في القائمة <b className="text-danger">{ar(payroll.totalEmployees - people.length)} موظف</b> · الإجماليات والحضور من الكل</p>
          )}
          {attDate !== todayCairo && (
            <p className="text-sm text-grey mb-3">يوم الحضور <b className="text-ink">يوم فاتت</b> · المتعلّم الحالة المسجلة فعلًا · الضغطة بتعدّلها</p>
          )}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
            <Field label="دور على موظف">
              <input value={empSearch} placeholder="الاسم أو الشغلانة" className="w-full"
                onChange={(e) => { setEmpSearch(e.target.value); setPeopleShown(30); }} />
            </Field>
            <Field label="يوم الحضور">
              <DatePicker value={attDate} max={todayCairo} ariaLabel="يوم الحضور"
                onChange={(iso) => setAttDate(iso || todayCairo)} />
            </Field>
            <Field label="تأخير (دقيقة)">
              <input value={attLate} inputMode="numeric" placeholder="٠" className="w-full"
                onChange={(e) => setAttLate(e.target.value)} />
            </Field>
            <Field label="إضافي (دقيقة)">
              <input value={attOver} inputMode="numeric" placeholder="٠" className="w-full"
                onChange={(e) => setAttOver(e.target.value)} />
            </Field>
          </div>
          {(!minutesOk(attLate) || !minutesOk(attOver)) && (
            <p className="text-sm font-semibold text-danger mb-3">الدقائق رقم صحيح لحد ٧٢٠</p>
          )}

          {peopleForm === "employee" && (
            <div id="growth-employee-form" className="card-muted p-4 mb-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field label="اسم الموظف">
                  <input value={emp.name} autoFocus placeholder="الاسم بالكامل" className="w-full"
                    onChange={(e) => setEmp({ ...emp, name: e.target.value })} />
                </Field>
                <Field label="الشغلانة">
                  <input value={emp.role} placeholder="كاشير، شيف، سائق…" className="w-full"
                    onChange={(e) => setEmp({ ...emp, role: e.target.value })} list="almaleka-roles" />
                  <datalist id="almaleka-roles">
                    {[...new Set(people.map((x) => x.role))].map((r) => <option key={r} value={r} />)}
                  </datalist>
                </Field>
                <Field label="المرتب الشهري (ج)">
                  <input value={emp.monthly} inputMode="decimal" placeholder="٠" className="w-full"
                    onChange={(e) => setEmp({ ...emp, monthly: e.target.value })} />
                </Field>
                <Field label="المكان">
                  <select value={emp.branchId} className="w-full"
                    onChange={(e) => setEmp({ ...emp, branchId: e.target.value })}>
                    <option value="">من غير فرع</option>
                    {data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </Field>
                <Field label="يوم الراحة">
                  <select value={emp.rest} className="w-full"
                    onChange={(e) => setEmp({ ...emp, rest: e.target.value })}>
                    {[["5", "الجمعة"], ["6", "السبت"], ["0", "الأحد"], ["1", "الاثنين"], ["2", "الثلاثاء"], ["3", "الأربعاء"], ["4", "الخميس"]]
                      .map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </Field>
                <Field label="الموبايل (اختياري)">
                  <input value={emp.phone} inputMode="tel" placeholder="٠١٠٠٠٠٠٠٠٠٠" className="w-full"
                    onChange={(e) => setEmp({ ...emp, phone: e.target.value })} />
                </Field>
                <Field label="تاريخ التعيين">
                  <DatePicker value={emp.hiredAt} max={todayCairo} ariaLabel="تاريخ التعيين" allowEmpty
                    onChange={(iso) => setEmp({ ...emp, hiredAt: iso })} />
                </Field>
              </div>
              <button disabled={pending || !emp.name.trim() || !emp.role.trim() || !moneyOk(emp.monthly) || piastersOf(emp.monthly) <= 0 || (emp.hiredAt !== "" && emp.hiredAt > todayCairo)} title={(pending || !emp.name.trim() || !emp.role.trim() || !moneyOk(emp.monthly) || piastersOf(emp.monthly) <= 0 || (emp.hiredAt !== "" && emp.hiredAt > todayCairo)) ? "كمّل البيانات المطلوبة الأول" : undefined}
                onClick={() => setGate({ title: "إنشاء موظف جديد", action: "users", exec: (token) => run(() => employeeCreateAction({
                  name: emp.name.trim(), role: emp.role.trim(),
                  branchId: emp.branchId || undefined,
                  monthlyPiasters: piastersOf(emp.monthly),
                  restWeekday: Number(emp.rest), phone: emp.phone.trim() || undefined,
                  hiredAt: emp.hiredAt || undefined, idempotencyKey: moneyKey.key, stepUpToken: token,
                }), () => { moneyKey.rotate(); setPeopleForm(null); setEmp({ name: "", role: "", branchId: "", monthly: "", rest: "5", phone: "", hiredAt: todayCairo }); }) })}
                className="btn btn-primary mt-4">
                {pending ? "بيعمل…" : "اعمل الموظف"}
              </button>
            </div>
          )}
          {peopleForm === "advance" && (
            <div id="growth-advance-form" className="card-muted p-4 mb-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field label="الموظف">
                  <select value={adv.employeeId || people[0]?.id || ""} className="w-full"
                    onChange={(e) => setAdv({ ...adv, employeeId: e.target.value })}>
                    {people.filter((x) => x.active !== false).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </select>
                </Field>
                <Field label="مبلغ السلفة (ج)">
                  <input value={adv.amount} autoFocus inputMode="decimal" placeholder="٠" className="w-full"
                    onChange={(e) => setAdv({ ...adv, amount: e.target.value })} />
                </Field>
                <div className="md:col-span-2">
                  <Field label="ملحوظة (اختياري)">
                    <input value={adv.note} placeholder="سبب السلفة…" className="w-full"
                      onChange={(e) => setAdv({ ...adv, note: e.target.value })} />
                  </Field>
                </div>
              </div>
              <button disabled={pending || !(adv.employeeId || people[0]?.id) || !moneyOk(adv.amount) || piastersOf(adv.amount) <= 0} title={(pending || !(adv.employeeId || people[0]?.id) || !moneyOk(adv.amount) || piastersOf(adv.amount) <= 0) ? "كمّل البيانات المطلوبة الأول" : undefined}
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
                className="btn btn-primary mt-4">
                {pending ? "بيسجّل…" : "سجّل السلفة"}
              </button>
            </div>
          )}

          <DataTable head={["الموظف", "الحضور", "حضر", "المستحق", "", ""]}
            empty={people.length === 0
              ? (empSearch.trim() ? "مفيش موظف مطابق للبحث ده." : "مفيش موظفين مسجلين لسه.")
              : undefined}>
            {people.slice(0, peopleShown).map((p) => {
              const marked = attMarks[`${attDate}:${p.id}`]
                ?? (attDate === todayCairo ? p.todayStatus : (p.attendanceStatus ?? ""));
              const markedLabel = ATTENDANCE.find(([v]) => v === marked)?.[1];
              const canSettle = dueOf(p) <= 0 && p.paidPiasters === 0 && p.advancesPiasters > 0
                && (p.grossPiasters ?? 0) > 0;
              const expanded = empDetailId === p.id || editEmpId === p.id
                || payConfirm === p.id || terminateConfirm === p.id;
              return [
                <tr key={p.id} id={`growth-pay-${p.id}`}
                  className={highlightId === p.id ? "bg-panel2" : undefined}>
                  <td>
                    <span data-no-i18n className="font-semibold">{p.name}</span>
                    <span className="block text-sm text-grey">
                      {ROLE_LABEL[p.role as Role] ?? p.role}
                      {p.branchName ? <> · <span data-no-i18n>{p.branchName}</span></> : ""}
                      {p.active === false ? " · الخدمة منتهية" : ""}
                    </span>
                  </td>
                  <td>
                    {p.active === false
                      ? <StatusBadge>مرتب أخير</StatusBadge>
                      : markedLabel
                        ? <StatusBadge tone={marked === "ABSENT" ? "danger" : marked === "PRESENT" ? "success" : "warn"}>{markedLabel}</StatusBadge>
                        : <StatusBadge tone="warn">لسه ما اتسجلش</StatusBadge>}
                  </td>
                  <td className="whitespace-nowrap">{daysLabel(p.presentDays)}</td>
                  <td className="whitespace-nowrap">
                    <b>{egp(dueOf(p))} ج</b>
                    <span className="block text-sm text-grey">
                      {dueOf(p) > 0 ? (p.active === false ? "مرتب أخير مستحق" : "مستحق") : "خالص"}
                    </span>
                  </td>
                  <td className="whitespace-nowrap">
                    {p.active !== false && !marked && (
                      <button disabled={pending || !minutesOk(attLate) || !minutesOk(attOver)} title={(pending || !minutesOk(attLate) || !minutesOk(attOver)) ? "كمّل البيانات المطلوبة الأول" : undefined}
                        className="btn btn-ghost btn-sm"
                        onClick={() => markAttendance(p, "PRESENT")}>حاضر</button>
                    )}
                    {p.active === false && dueOf(p) > 0 && payConfirm !== p.id && (
                      <button disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-primary btn-sm"
                        onClick={() => { moneyKey.rotate(); setPayConfirm(p.id); }}>اصرف</button>
                    )}
                  </td>
                  <td className="whitespace-nowrap">
                    <RowMenu label={`أكشنز ${p.name}`}>
                      {p.active !== false && ATTENDANCE.filter(([v]) => v !== "PRESENT" || marked)
                        .map(([value, label]) => (
                          <MenuItem key={value} onClick={() => { closeMenus(); markAttendance(p, value); }}>
                            {marked ? `غيّر الحضور: ${label}` : label}
                          </MenuItem>
                        ))}
                      {dueOf(p) > 0 && p.active !== false && (
                        <MenuItem onClick={() => { closeMenus(); moneyKey.rotate(); setPayConfirm(p.id); }}>
                          اصرف المستحق
                        </MenuItem>
                      )}
                      {canSettle && (
                        <MenuItem onClick={() => { closeMenus(); moneyKey.rotate();
                          setGate({ title: `تسوية سلفة ${p.name}`, action: "payroll",
                            binding: { entityId: p.id },
                            exec: (token) => run(() => payrollPayAction(p.id,
                              { amountPiasters: 0, idempotencyKey: moneyKey.key, stepUpToken: token }),
                              () => { moneyKey.rotate();
                                if (fetchedPeople) void loadPeople(empSearch, attDate); }) }); }}>
                          سوّي السلفة
                        </MenuItem>
                      )}
                      <MenuItem onClick={() => { closeMenus();
                        setEmpDetailId(empDetailId === p.id ? null : p.id); }}>
                        تفاصيل المرتب والحضور
                      </MenuItem>
                      <MenuItem onClick={() => { closeMenus(); openEdit(p); }}>
                        تعديل الموظف
                      </MenuItem>
                      {p.active === false ? (
                        <MenuItem onClick={() => { closeMenus();
                          setGate({ title: `إعادة تفعيل ${p.name}`, action: "users",
                            binding: { entityId: p.id },
                            exec: (token) => run(() => employeeUpdateAction(p.id,
                              { active: true, stepUpToken: token }),
                              () => { if (fetchedPeople) void loadPeople(empSearch, attDate); }) }); }}>
                          إعادة تفعيل
                        </MenuItem>
                      ) : (
                        <MenuItem danger onClick={() => { closeMenus(); setTerminateConfirm(p.id); }}>
                          إنهاء خدمة
                        </MenuItem>
                      )}
                    </RowMenu>
                  </td>
                </tr>,
                expanded && (
                  <tr key={`${p.id}-x`}>
                    <td colSpan={6} className="bg-panel2/50">
                      {empDetailId === p.id && (
                        <Facts items={[
                          ["الشغلانة", ROLE_LABEL[p.role as Role] ?? p.role],
                          ...(p.active === false ? [["الخدمة", "منتهية — مرتب أخير", true] as [string, ReactNode, boolean]] : []),
                          ...(attDate !== todayCairo && p.attendanceStatus && (p.attendanceStatus !== "PRESENT" || (p.attendanceLateMinutes ?? 0) > 0 || (p.attendanceOvertimeMinutes ?? 0) > 0)
                            ? [["حضور اليوم ده", `${ATTENDANCE.find(([v]) => v === p.attendanceStatus)?.[1] ?? p.attendanceStatus}${(p.attendanceLateMinutes ?? 0) > 0 ? ` · تأخير ${ar(p.attendanceLateMinutes!)} دقيقة` : ""}${(p.attendanceOvertimeMinutes ?? 0) > 0 ? ` · إضافي ${ar(p.attendanceOvertimeMinutes!)} دقيقة` : ""}`] as [string, ReactNode]] : []),
                          ...(p.branchName ? [["المكان", <span key="b" data-no-i18n>{p.branchName}</span>] as [string, ReactNode]] : []),
                          ["حضر", daysLabel(p.presentDays)],
                          ...(p.leaveDays > 0 ? [["إجازة مدفوعة", daysLabel(p.leaveDays)] as [string, ReactNode]] : []),
                          ...(p.absentDays > 0 ? [["غاب", daysLabel(p.absentDays), true] as [string, ReactNode, boolean]] : []),
                          ...(p.lateMinutes > 0 ? [["تأخير الفترة", `${ar(p.lateMinutes)} دقيقة`] as [string, ReactNode]] : []),
                          ...(p.overtimeMinutes > 0 ? [["إضافي الفترة", `${ar(p.overtimeMinutes)} دقيقة`] as [string, ReactNode]] : []),
                          ["مستحق الفترة", `${egp(dueOf(p))} ج`],
                          ...(p.advancesPiasters > 0 ? [["سلفة", `${egp(p.advancesPiasters)} ج`] as [string, ReactNode]] : []),
                          ...((p.carriedPiasters ?? 0) > 0 ? [["منها مترحل من فترات فاتت", `${egp(p.carriedPiasters!)} ج`, true] as [string, ReactNode, boolean]] : []),
                          ...((p.unsettledPiasters ?? 0) > 0 ? [["سلفة فترة فاتت لسه ما اتسوّتش", `${egp(p.unsettledPiasters!)} ج`, true] as [string, ReactNode, boolean]] : []),
                        ]} />
                      )}
                      {payConfirm === p.id && dueOf(p) > 0 && (
                        <div className="flex flex-wrap items-center gap-3 py-2">
                          <span className="font-semibold">اصرف {egp(dueOf(p))} ج لـ<span data-no-i18n>{p.name}</span>؟</span>
                          <button autoFocus disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-primary btn-sm"
                            onClick={() => setGate({ title: `صرف مرتب ${p.name}`, action: "payroll",
                              binding: { entityId: p.id },
                              exec: (token) => run(() => payrollPayAction(p.id,
                                { idempotencyKey: moneyKey.key, stepUpToken: token }),
                                () => { setPayConfirm(null); moneyKey.rotate();
                                  if (fetchedPeople) void loadPeople(empSearch, attDate); }) })}>
                            {pending ? "بيصرف…" : "أكّد الصرف"}
                          </button>
                          <button disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-quiet btn-sm"
                            onClick={() => setPayConfirm(null)}>إلغاء</button>
                        </div>
                      )}
                      {terminateConfirm === p.id && (
                        <div className="flex flex-wrap items-center gap-3 py-2">
                          <span className="font-semibold text-danger">إنهاء خدمة <span data-no-i18n>{p.name}</span>؟ المرتب الأخير المستحق يفضل باين لحد ما يتصرف.</span>
                          <button autoFocus disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-danger btn-sm"
                            onClick={() => setGate({ title: `إنهاء خدمة ${p.name}`, action: "users",
                              binding: { entityId: p.id },
                              exec: (token) => run(() => employeeTerminateAction(p.id, token),
                                () => { setTerminateConfirm(null);
                                  if (fetchedPeople) void loadPeople(empSearch, attDate); }) })}>
                            أكّد إنهاء الخدمة
                          </button>
                          <button disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-quiet btn-sm"
                            onClick={() => setTerminateConfirm(null)}>إلغاء</button>
                        </div>
                      )}
                      {editEmpId === p.id && (
                        <div id={`growth-edit-${p.id}`} className="py-2">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <Field label="الاسم">
                              <input value={editEmp.name} className="w-full"
                                onChange={(e) => setEditEmp({ ...editEmp, name: e.target.value })} />
                            </Field>
                            <Field label="الشغلانة">
                              <input value={editEmp.role} className="w-full"
                                onChange={(e) => setEditEmp({ ...editEmp, role: e.target.value })} />
                            </Field>
                            <Field label="المرتب الشهري (ج)">
                              <input value={editEmp.monthly} inputMode="decimal" placeholder="٠" className="w-full"
                                onChange={(e) => setEditEmp({ ...editEmp, monthly: e.target.value })} />
                            </Field>
                            <Field label="الموبايل (اختياري)">
                              <input value={editEmp.phone} inputMode="tel" placeholder="٠١٠٠٠٠٠٠٠٠٠" className="w-full"
                                onChange={(e) => setEditEmp({ ...editEmp, phone: e.target.value })} />
                            </Field>
                            <Field label="الفرع">
                              <select value={editEmp.branchId} className="w-full"
                                onChange={(e) => setEditEmp({ ...editEmp, branchId: e.target.value })}>
                                <option value="">من غير فرع</option>
                                {data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                              </select>
                            </Field>
                            <Field label="يوم الراحة">
                              <select value={editEmp.rest} className="w-full"
                                onChange={(e) => setEditEmp({ ...editEmp, rest: e.target.value })}>
                                {["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"].map((d, i) =>
                                  <option key={d} value={i}>{d}</option>)}
                              </select>
                            </Field>
                          </div>
                          <div className="flex gap-2 mt-4">
                            <button disabled={pending || !editEmp.name.trim() || !editEmp.role.trim()
                                || !moneyOk(editEmp.monthly) || piastersOf(editEmp.monthly) <= 0} title={(pending || !editEmp.name.trim() || !editEmp.role.trim()
                                || !moneyOk(editEmp.monthly) || piastersOf(editEmp.monthly) <= 0) ? "كمّل البيانات المطلوبة الأول" : undefined}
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
                              className="btn btn-primary btn-sm">احفظ التعديل</button>
                            <button disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-quiet btn-sm"
                              onClick={() => setEditEmpId(null)}>إلغاء</button>
                          </div>
                        </div>
                      )}
                    </td>
                  </tr>
                ),
              ];
            })}
          </DataTable>
          {people.length > peopleShown && (
            <button className="btn btn-quiet btn-sm mt-3"
              onClick={() => setPeopleShown((v) => v + 30)}>
              شوف الباقي — لسه {ar(people.length - peopleShown)}
            </button>
          )}
          {empCursor && (
            <button disabled={empLoading} title={(empLoading) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-ghost btn-sm mt-3 w-full"
              onClick={() => void loadPeople(empSearch, attDate, empCursor, true)}>
              {empLoading ? "بيجيب…" : `عرض المزيد من الموظفين — معروض ${ar(people.length)} من ${ar(empTotal ?? people.length)}`}
            </button>
          )}
          {!fetchedPeople && payroll.totalEmployees > people.length && (
            <button disabled={empLoading} title={(empLoading) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-ghost btn-sm mt-3 w-full"
              onClick={() => void loadPeople(empSearch, attDate)}>
              {empLoading ? "بيجيب…" : "عرض كل الموظفين بصفحات"}
            </button>
          )}
        </Section>
      </>)}

      {tab === "delivery" && (<>
        <StatStrip items={[
          { label: "طلبات مفتوحة", value: ar(delivery.openCount), sub: delivery.openCount ? "لسه ما اتسلمتش" : "مفيش طلبات مفتوحة" },
          { label: "قيمة المفتوح", value: `${egp(delivery.openValuePiasters)} ج`, sub: "لسه بره المحل" },
          { label: "توصيل النهاردة", value: `${egp(delivery.todayRevenuePiasters)} ج`, sub: "اتسلّم واتقبض" },
        ]} />

        <Section title="طلبات التوصيل"
          actions={
            <button className="btn btn-primary btn-sm" aria-expanded={formOpen}
              aria-controls="growth-delivery-form" onClick={() => setFormOpen((v) => !v)}>
              {formOpen ? "اقفل الطلب" : "طلب توصيل جديد"}
            </button>
          }>
          {formOpen && (
            <div id="growth-delivery-form" className="card-muted p-4 mb-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field label="الزبون">
                  <input value={form.customerName} autoFocus placeholder="اسم اللي هيستلم" className="w-full"
                    onChange={(e) => setForm({ ...form, customerName: e.target.value })} />
                </Field>
                <Field label="الموبايل">
                  <input value={form.phone} inputMode="tel" placeholder="٠١٠٠٠٠٠٠٠٠٠" className="w-full"
                    onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                </Field>
                <div className="md:col-span-2">
                  <Field label="العنوان">
                    <input value={form.address} placeholder="الشارع والحي وعلامة قريبة" className="w-full"
                      onChange={(e) => setForm({ ...form, address: e.target.value })} />
                  </Field>
                </div>
                <div className="md:col-span-2 flex flex-col gap-3">
                  <span className="text-sm font-semibold text-grey">الأصناف</span>
                  {dLines.map((l, i) => {
                    const pr = data.products.find((x) => x.id === l.productId);
                    return (
                      <div key={i} className="flex flex-wrap gap-2 items-center">
                        <select aria-label={`صنف ${ar(i + 1)}`} value={l.productId}
                          className="flex-1 min-w-[min(220px,100%)]"
                          onChange={(e) => setDLines(dLines.map((x, j) => j === i ? { ...x, productId: e.target.value } : x))}>
                          {data.products.filter((x) => x.active).map((x) => (
                            <option key={x.id} value={x.id}>{x.name} — {egp(x.pricePiasters)} ج/{unitLabel(x.sellBy)}</option>
                          ))}
                        </select>
                        <input aria-label={`كمية صنف ${ar(i + 1)} (${pr ? unitLabel(pr.sellBy) : "قطعة"})`}
                          value={l.qty} inputMode="decimal" placeholder="٠" className="w-28"
                          onChange={(e) => setDLines(dLines.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))} />
                        <button type="button" disabled={dLines.length === 1} title={(dLines.length === 1) ? "كمّل البيانات المطلوبة الأول" : undefined}
                          onClick={() => setDLines(dLines.filter((_, j) => j !== i))}
                          className="btn btn-quiet btn-sm !text-danger">شيل</button>
                      </div>
                    );
                  })}
                  <button type="button" className="btn btn-ghost btn-sm self-start"
                    onClick={() => setDLines([...dLines, { productId: data.products.find((x) => x.active)?.id ?? "", qty: "" }])}>
                    + صنف
                  </button>
                </div>
                <Field label="من فرع">
                  <select value={form.branchId} disabled={data.user.role === "CASHIER"} title={(data.user.role === "CASHIER") ? "كمّل البيانات المطلوبة الأول" : undefined} className="w-full"
                    onChange={(e) => setForm({ ...form, branchId: e.target.value })}>
                    {shops.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </Field>
                <Field label="طريقة الدفع">
                  <select value={form.paymentMethod} className="w-full"
                    onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })}>
                    <option value="CASH">كاش</option><option value="CARD">كارت</option><option value="WALLET">محفظة</option>
                  </select>
                </Field>
                <Field label="رسوم التوصيل (ج)">
                  <input value={form.fee} inputMode="decimal" placeholder="٠" className="w-full"
                    onChange={(e) => setForm({ ...form, fee: e.target.value })} />
                </Field>
                <Field label="مقدم اتدفع (ج)">
                  <input value={form.prepaid} inputMode="decimal" placeholder="٠" className="w-full"
                    onChange={(e) => setForm({ ...form, prepaid: e.target.value })} />
                </Field>
                <Field label="ملحوظة (اختياري)">
                  <input value={form.note} placeholder="وقت التسليم، علامة…" className="w-full"
                    onChange={(e) => setForm({ ...form, note: e.target.value })} />
                </Field>
              </div>
              <button
                disabled={pending || !form.customerName.trim() || !form.phone.trim() || !form.address.trim()
                  || !form.branchId || !moneyOkOrEmpty(form.fee) || !moneyOkOrEmpty(form.prepaid)
                  || piastersOf(form.prepaid) > formTotal
                  || dLines.some((l) => !l.productId || !qtyOk(l.qty) || milliOf(l.qty) <= 0)} title={(pending || !form.customerName.trim() || !form.phone.trim() || !form.address.trim()
                  || !form.branchId || !moneyOkOrEmpty(form.fee) || !moneyOkOrEmpty(form.prepaid)
                  || piastersOf(form.prepaid) > formTotal
                  || dLines.some((l) => !l.productId || !qtyOk(l.qty) || milliOf(l.qty) <= 0)) ? "كمّل البيانات المطلوبة الأول" : undefined}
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
                className="btn btn-primary mt-4">
                {pending ? "بيعمل الطلب…" : `اعمل الطلب${formTotal ? ` — ${egp(formTotal)} ج` : ""}`}
              </button>
            </div>
          )}

          <DataTable head={["الزبون", "العنوان والموبايل", "الحالة", "الإجمالي", "", ""]}
            empty={openOrders.length === 0 && !formOpen ? "مفيش طلبات مفتوحة دلوقتي." : undefined}>
            {openOrders.slice(0, ordersShown).map((o) => {
              const st = DELIVERY[o.status] ?? { label: o.status, tone: "muted" as BadgeTone };
              const due = o.totalPiasters - (o.prepaidPiasters ?? 0);
              const expanded = orderDetailId === o.id || cancelId === o.id;
              return [
                <tr key={o.id} id={`growth-order-${o.id}`}
                  className={highlightId === o.id ? "bg-panel2" : undefined}>
                  <td>
                    <span data-no-i18n className="font-semibold">{o.customerName}</span>
                    <span className="block text-sm text-grey">{ar(o.code)} · {o.branchName}</span>
                  </td>
                  <td>
                    <span data-no-i18n>{ar(o.address)}</span>
                    <span className="block text-sm text-grey">
                      <b dir="ltr" data-no-i18n>{ar(o.phone)}</b> · {PAY[o.paymentMethod] ?? o.paymentMethod}
                    </span>
                  </td>
                  <td><StatusBadge tone={st.tone}>{st.label}</StatusBadge></td>
                  <td className="whitespace-nowrap"><b>{egp(o.totalPiasters)} ج</b>
                    {(o.prepaidPiasters ?? 0) > 0 && (
                      <span className="block text-sm text-grey">الباقي {egp(due)} ج</span>)}
                  </td>
                  <td className="whitespace-nowrap">
                    {st.next && (
                      <button disabled={pending || (o.status === "OUT_FOR_DELIVERY"
                          && (!moneyOkOrEmpty(collected[o.id] ?? "0")
                            || piastersOf(collected[o.id] ?? String(due / 100)) > due))} title={(pending || (o.status === "OUT_FOR_DELIVERY"
                          && (!moneyOkOrEmpty(collected[o.id] ?? "0")
                            || piastersOf(collected[o.id] ?? String(due / 100)) > due))) ? "كمّل البيانات المطلوبة الأول" : undefined}
                        className="btn btn-primary btn-sm"
                        onClick={() => run(() => deliveryAdvanceAction(o.id,
                          { expectedStatus: o.status, idempotencyKey: deliveryAdvanceKey.key,
                            ...(o.status === "OUT_FOR_DELIVERY"
                              ? { collectedPiasters: piastersOf(collected[o.id] ?? String(due / 100)) }
                              : {}) }),
                          () => deliveryAdvanceKey.rotate())}>
                        {st.next}
                      </button>
                    )}
                  </td>
                  <td className="whitespace-nowrap">
                    <RowMenu label={`أكشنز طلب ${o.customerName}`}>
                      <MenuItem onClick={() => { closeMenus();
                        setOrderDetailId(orderDetailId === o.id ? null : o.id); }}>
                        تفاصيل الطلب
                      </MenuItem>
                      <MenuItem danger onClick={() => { closeMenus();
                        setCancelId(cancelId === o.id ? null : o.id); setCancelReason(""); }}>
                        إلغاء الطلب
                      </MenuItem>
                    </RowMenu>
                  </td>
                </tr>,
                (expanded || o.status === "OUT_FOR_DELIVERY") && (
                  <tr key={`${o.id}-x`}>
                    <td colSpan={6} className="bg-panel2/50">
                      {o.status === "OUT_FOR_DELIVERY" && (
                        <div className="flex flex-wrap items-end gap-3 py-1">
                          <Field label={`قبض السائق (ج) — المستحق ${egp(due)}`}>
                            <input value={collected[o.id] ?? String(due / 100)}
                              inputMode="decimal" aria-label="قبض السائق الفعلي" placeholder="٠"
                              className="w-36"
                              onChange={(e) => setCollected({ ...collected, [o.id]: e.target.value })} />
                          </Field>
                        </div>
                      )}
                      {orderDetailId === o.id && (
                        <Facts items={[
                          ["العنوان", <span key="a" data-no-i18n>{o.address}</span>],
                          ["الموبايل", <b key="p" dir="ltr" data-no-i18n>{ar(o.phone)}</b>],
                          ["من فرع", o.branchName],
                          ["الدفع", PAY[o.paymentMethod] ?? o.paymentMethod],
                          ...(o.items > 1 ? [["أصناف", ar(o.items)] as [string, ReactNode]] : []),
                          ...(o.deliveryFeePiasters > 0 ? [["رسوم التوصيل", `${egp(o.deliveryFeePiasters)} ج`] as [string, ReactNode]] : []),
                          ...((o.prepaidPiasters ?? 0) > 0 ? [["مقدم مدفوع", `${egp(o.prepaidPiasters!)} ج — الباقي ${egp(due)} ج`] as [string, ReactNode]] : []),
                        ]} />
                      )}
                      {cancelId === o.id && (
                        <div id={`growth-cancel-${o.id}`} className="flex flex-wrap items-end gap-3 py-2">
                          <div className="flex-1 min-w-[min(200px,100%)]">
                            <Field label="سبب الإلغاء (اختياري)">
                              <input value={cancelReason} autoFocus placeholder="الزبون لغى…" className="w-full"
                                onChange={(e) => setCancelReason(e.target.value)} />
                            </Field>
                          </div>
                          <button disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-danger btn-sm"
                            onClick={() => run(() => deliveryCancelAction(o.id, cancelReason.trim() || undefined),
                              () => { setCancelId(null); setCancelReason(""); })}>
                            {pending ? "بيلغي…" : "أكّد الإلغاء"}
                          </button>
                          <button disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-quiet btn-sm"
                            onClick={() => setCancelId(null)}>رجوع</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ),
              ];
            })}
          </DataTable>
          {openOrders.length > ordersShown && (
            <button className="btn btn-quiet btn-sm mt-3"
              onClick={() => setOrdersShown((v) => v + 20)}>
              شوف الباقي — لسه {ar(openOrders.length - ordersShown)}
            </button>
          )}
        </Section>

        {doneOrders.length > 0 && (
          <Section title={`آخر اللي خلص · ${ar(Math.min(8, doneOrders.length))}`}>
            <DataTable head={["الزبون", "العنوان", "الحالة", "الإجمالي", ""]}>
              {doneOrders.slice(0, 8).map((o) => {
                const st = DELIVERY[o.status] ?? { label: o.status, tone: "muted" as BadgeTone };
                const expanded = orderDetailId === o.id || returnId === o.id;
                return [
                  <tr key={o.id} id={`growth-order-${o.id}`}
                    className={highlightId === o.id ? "bg-panel2" : undefined}>
                    <td>
                      <span data-no-i18n className="font-semibold">{o.customerName}</span>
                      <span className="block text-sm text-grey">{ar(o.code)} · {o.branchName}</span>
                    </td>
                    <td><span data-no-i18n>{ar(o.address)}</span></td>
                    <td><StatusBadge tone={st.tone}>{st.label}</StatusBadge></td>
                    <td className="whitespace-nowrap"><b>{egp(o.totalPiasters)} ج</b>
                      {(o.shortPiasters ?? 0) > 0 && (
                        <span className="block text-sm text-danger">ناقص قبض {egp(o.shortPiasters!)} ج</span>)}
                    </td>
                    <td className="whitespace-nowrap">
                      <RowMenu label={`أكشنز طلب ${o.customerName}`}>
                        <MenuItem onClick={() => { closeMenus();
                          setOrderDetailId(orderDetailId === o.id ? null : o.id); }}>
                          تفاصيل الطلب
                        </MenuItem>
                        {o.status === "DELIVERED" && (
                          <MenuItem danger onClick={() => { closeMenus();
                            setReturnId(returnId === o.id ? null : o.id); setReturnReason(""); }}>
                            مرتجع الطلب
                          </MenuItem>
                        )}
                      </RowMenu>
                    </td>
                  </tr>,
                  expanded && (
                    <tr key={`${o.id}-x`}>
                      <td colSpan={5} className="bg-panel2/50">
                        {orderDetailId === o.id && (
                          <Facts items={[
                            ["العنوان", <span key="a" data-no-i18n>{o.address}</span>],
                            ["من فرع", o.branchName],
                            ...((o.paidPiasters ?? 0) > 0 ? [["اتقبض فعليًا", `${egp(o.paidPiasters!)} ج`] as [string, ReactNode]] : []),
                            ...((o.shortPiasters ?? 0) > 0 ? [["ناقص قبض مستحق", `${egp(o.shortPiasters!)} ج`, true] as [string, ReactNode, boolean]] : []),
                          ]} />
                        )}
                        {returnId === o.id && o.status === "DELIVERED" && (
                          <div id={`growth-return-${o.id}`} className="flex flex-wrap items-end gap-3 py-2">
                            <div className="flex-1 min-w-[min(200px,100%)]">
                              <Field label="سبب المرتجع (إلزامي)">
                                <input value={returnReason} autoFocus placeholder="الزبون رجّع الطلب…" className="w-full"
                                  onChange={(e) => setReturnReason(e.target.value)} />
                              </Field>
                            </div>
                            <div className="text-sm text-grey">
                              طريقة الرد — نفس طريقة القبض: <b className="text-ink">{PAY[o.paymentMethod] ?? o.paymentMethod}</b>
                              {" "}· هيترد المدفوع <b className="text-ink">{egp(o.paidPiasters ?? o.totalPiasters)} ج</b>
                            </div>
                            <button disabled={pending || !returnReason.trim()} title={(pending || !returnReason.trim()) ? "كمّل البيانات المطلوبة الأول" : undefined} className="btn btn-danger btn-sm"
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
                              }}>
                              {pending ? "بيرجّع…" : "أكّد المرتجع"}
                            </button>
                            <button disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-quiet btn-sm"
                              onClick={() => setReturnId(null)}>رجوع</button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ),
                ];
              })}
            </DataTable>
          </Section>
        )}
      </>)}

      {tab === "loyalty" && (<>
        <StatStrip items={[
          { label: "نقط لسه مع الزباين", value: ar(pointsOut), sub: "التزام على المحل" },
          { label: "قيمتها عند الاستبدال", value: `${egp(pointsOut * 50)} ج`, sub: "النقطة بخمسين قرش" },
          { label: "زباين الولاء", value: ar(loyalty.customerCount), sub: "ليهم نقط أو زيارات" },
          { label: "نقط اتبدلت لحد دلوقتي", value: ar(loyalty.pointsRedeemed), sub: `بقيمة ${egp(loyalty.pointsRedeemed * 50)} ج` },
        ]} />

        <Section title="العملاء"
          actions={<>
            {customers[0] && customers[0].points > 0 ? (
              <button disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-primary btn-sm"
                onClick={() => { setRedeemId(customers[0].id); setRedeemPts(""); scrollToRow(`growth-redeem-${customers[0].id}`); }}>
                بدّل نقط <span data-no-i18n>{customers[0].name}</span>
              </button>
            ) : <span className="text-sm text-grey">مفيش نقط تتبدل</span>}
            <button aria-expanded={custForm} aria-controls="growth-customer-form"
              onClick={() => setCustForm((v) => !v)} className="btn btn-ghost btn-sm">
              {custForm ? "اقفل العميل" : "عميل جديد"}
            </button>
          </>}>
          {custForm && (
            <div id="growth-customer-form" className="card-muted p-4 mb-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field label="اسم العميل">
                  <input value={cust.name} autoFocus placeholder="اسم الزبون" className="w-full"
                    onChange={(e) => setCust({ ...cust, name: e.target.value })} />
                </Field>
                <Field label="الموبايل">
                  <input value={cust.phone} inputMode="tel" placeholder="٠١٠٠٠٠٠٠٠٠٠" className="w-full"
                    onChange={(e) => setCust({ ...cust, phone: e.target.value })} />
                </Field>
                <Field label="العنوان (اختياري)">
                  <input value={cust.address} placeholder="الشارع والحي" className="w-full"
                    onChange={(e) => setCust({ ...cust, address: e.target.value })} />
                </Field>
                <Field label="فرع التعامل (اختياري)">
                  <select value={cust.branchId} className="w-full"
                    onChange={(e) => setCust({ ...cust, branchId: e.target.value })}>
                    <option value="">من غير فرع</option>
                    {shops.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </Field>
              </div>
              <button disabled={pending || !cust.name.trim() || !cust.phone.trim()} title={(pending || !cust.name.trim() || !cust.phone.trim()) ? "كمّل البيانات المطلوبة الأول" : undefined}
                onClick={() => run(() => customerCreateAction({
                  name: cust.name.trim(), phone: cust.phone.trim(),
                  address: cust.address.trim() || undefined, branchId: cust.branchId || undefined,
                  idempotencyKey: custKey.key,
                }), () => { custKey.rotate(); setCustForm(false); setCust({ name: "", phone: "", address: "", branchId: "" }); })}
                className="btn btn-primary mt-4">
                {pending ? "بيعمل…" : "اعمل العميل"}
              </button>
            </div>
          )}

          <DataTable head={["العميل", "الموبايل", "زيارات", "اشترى بـ", "النقط", ""]}
            empty={customers.length === 0 ? "مفيش زباين ولاء مسجلين لسه." : undefined}>
            {customers.slice(0, custShown).map((c) => [
              <tr key={c.id} id={`growth-redeem-${c.id}`}
                className={highlightId === c.id ? "bg-panel2" : undefined}>
                <td><span data-no-i18n className="font-semibold">{c.name}</span></td>
                <td className="whitespace-nowrap"><b dir="ltr" data-no-i18n>{ar(c.phone)}</b></td>
                <td>{ar(c.visits)}</td>
                <td className="whitespace-nowrap">{egp(c.spentPiasters)} ج</td>
                <td className="whitespace-nowrap">
                  <b>{ar(c.points)}</b>
                  <span className="block text-sm text-grey">= {egp(c.points * 50)} ج</span>
                </td>
                <td className="whitespace-nowrap">
                  <button disabled={pending || c.points <= 0} title={(pending || c.points <= 0) ? "كمّل البيانات المطلوبة الأول" : undefined}
                    aria-expanded={redeemId === c.id} aria-controls={`growth-redeem-form-${c.id}`}
                    className="btn btn-ghost btn-sm"
                    onClick={() => { setRedeemId(redeemId === c.id ? null : c.id); setRedeemPts(""); }}>
                    {redeemId === c.id ? "اقفل" : "استبدل"}
                  </button>
                </td>
              </tr>,
              redeemId === c.id && (
                <tr key={`${c.id}-x`}>
                  <td colSpan={6} className="bg-panel2/50">
                    <div id={`growth-redeem-form-${c.id}`} className="flex flex-wrap items-end gap-3 py-1">
                      <div className="w-44">
                        <Field label={`كام نقطة؟ معاه ${ar(c.points)}`}>
                          <input value={redeemPts} autoFocus inputMode="numeric" placeholder="٠"
                            className="w-full" aria-label={`نقط ${c.name} اللي هتتبدل`}
                            onChange={(e) => setRedeemPts(e.target.value)} />
                        </Field>
                      </div>
                      <button
                        disabled={pending || !intOk(redeemPts) || parseNum(redeemPts) <= 0 || parseNum(redeemPts) > c.points} title={(pending || !intOk(redeemPts) || parseNum(redeemPts) <= 0 || parseNum(redeemPts) > c.points) ? "كمّل البيانات المطلوبة الأول" : undefined}
                        onClick={() => run(
                          () => loyaltyRedeemAction(c.id, parseNum(redeemPts), moneyKey.key),
                          () => { setRedeemId(null); setRedeemPts(""); moneyKey.rotate(); },
                        )}
                        className="btn btn-primary btn-sm">
                        {pending ? "بيبدّل…" : `أكّد — ${egp(parseNum(redeemPts) * 50)} ج`}
                      </button>
                      {parseNum(redeemPts) > c.points ? (
                        <span className="w-full text-sm font-semibold text-danger">
                          النقط دي أكتر من اللي معاه
                        </span>
                      ) : redeemPts.trim() !== "" && !intOk(redeemPts) && (
                        <span className="w-full text-sm font-semibold text-danger">
                          النقط رقم صحيح — مفيش نص نقطة
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              ),
            ])}
          </DataTable>
          {customers.length > custShown && (
            <button className="btn btn-quiet btn-sm mt-3"
              onClick={() => setCustShown((v) => v + 20)}>
              شوف الباقي — لسه {ar(customers.length - custShown)}
            </button>
          )}
        </Section>
      </>)}

      {gate && <PinGate title={gate.title} action={gate.action} manager={gate.manager}
        binding={gate.binding} onClose={() => setGate(null)}
        onToken={(tok) => { const g = gate; setGate(null); g.exec(tok); }} />}
    </div>
  );
}
