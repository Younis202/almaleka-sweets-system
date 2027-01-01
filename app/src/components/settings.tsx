"use client";
/** الإعدادات والمستخدمون — مستخدمون جدول (أكشن رئيسي واحد والثانوي
 *  في ⋯)، وأهداف/تشغيل/خصوصية Sections هادية بجداول. الأصناف
 *  والأسعار صفحة لوحدها (PricesPanel تحت + الكتالوج). */
import { useEffect, useState, type ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import type { Snapshot } from "@/lib/types";
import { ar, egp, parseNum, pct, unitLabel } from "@/lib/format";
import { PinGate } from "./shared";
import { PageHeader, Section, StatStrip, StatusBadge, DataTable, RowMenu, MenuItem, Tabs } from "./ui";
import { bpsOf, intOkOrEmpty, milliOf, moneyOk, moneyOkOrEmpty, pctOk, pctOkOrEmpty, piastersOf, pinDigits, qtyOkOrEmpty } from "./money-input";
import {
  catalogSettingsAction, settingsBatchAction,
  userCreateAction, userResetPinAction, userToggleAction, anonymizeOldPhonesAction,
  deadLetterRetryAction, deadLetterDiscardAction, resourceAction, calendarEventAction,
  recipeResourceUseAction,
} from "@/app/actions";
import { useAction, type Notify } from "./use-action";
import { ROLE_LABEL, ROLES, canManageUser, type Role } from "@/lib/domain/core";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="block text-sm font-semibold text-grey mb-1.5">{label}</span>
      {children}
    </label>
  );
}
const closeMenus = () =>
  document.querySelectorAll("details[open]").forEach((d) => d.removeAttribute("open"));
const AUDIT_KIND: Record<string, string> = {
  sale: "بيع", cake: "تورت", delivery: "توصيل", production: "إنتاج",
  purchase: "شراء", supplier: "موردون", payroll: "مرتبات", employee: "موظفون",
  attendance: "حضور", inventory: "مخزون", transfer: "تحويلات", shift: "ورديات",
  expense: "مصروفات", loyalty: "ولاء", customer: "عملاء", product: "أصناف",
  recipe: "وصفات", ingredient: "خامات", branch: "فروع", user: "مستخدمون",
  settings: "إعدادات", eta: "فاتورة إلكترونية", conversion: "تكاليف إنتاج",
  invoice: "فواتير", auth: "دخول", offline: "أوفلاين", login: "دخول", privacy: "خصوصية",
};
const auditKind = (a: string) => AUDIT_KIND[a.split(/[._-]/)[0]] ?? "تشغيل";
const edgeInput = "w-32 text-center font-bold";

export default function Settings({ data, notify }: { data: Snapshot; notify: Notify }) {
  const { locale } = useI18n();
  const [userForm, setUserForm] = useState(false);
  const [name, setName] = useState("");
  const [role, setRole] = useState("CASHIER");
  const [branchId, setBranchId] = useState("");
  const [pin, setPin] = useState("");
  const [wasteLimit, setWasteLimit] = useState(ar(data.wasteLimitBps / 100));
  const [targetEdits, setTargetEdits] = useState<Record<string, string>>({});
  const [editId, setEditId] = useState<string | null>(null);
  const [resetPin, setResetPin] = useState("");
  const [gate, setGate] = useState<null | { title: string; action: string;
    binding?: { entityId?: string; amountPiasters?: number; payloadHash?: string };
    exec: (token: string) => void }>(null);
  const settingOf = (k: string) => data.settings.find((x) => x.key === k)?.value ?? "";
  const [ops, setOps] = useState({
    leadDays: settingOf("ops.leadDays"), leadSigmaDays: settingOf("ops.leadSigmaDays"),
    serviceLevel: settingOf("ops.serviceLevel")
      ? String(Math.round(Number(settingOf("ops.serviceLevel")) * 1000) / 10) : "",
    orderCost: settingOf("ops.orderCostPiasters")
      ? String(Number(settingOf("ops.orderCostPiasters")) / 100) : "",
    holding: settingOf("ops.holdingRateBpsPerYear")
      ? String(Number(settingOf("ops.holdingRateBpsPerYear")) / 100) : "",
    shelfLife: settingOf("ops.ingredientShelfLifeDays"),
    packQty: settingOf("ops.packQtyMilli")
      ? String(Number(settingOf("ops.packQtyMilli")) / 1000) : "",
    factoryBatches: settingOf("ops.factoryBatchesPerDay"),
    planCashLimit: settingOf("ops.planCashLimitPiasters")
      ? String(Number(settingOf("ops.planCashLimitPiasters")) / 100) : "",
    wMargin: settingOf("ops.weight.margin"), wService: settingOf("ops.weight.service"),
    wWaste: settingOf("ops.weight.waste"), wCash: settingOf("ops.weight.cash"),
    markdownMax: settingOf("ops.markdown.maxBps")
      ? String(Number(settingOf("ops.markdown.maxBps")) / 100) : "",
    markdownHour: settingOf("ops.markdown.startHourCairo"),
    countRecount: settingOf("ops.countRecountBps")
      ? String(Number(settingOf("ops.countRecountBps")) / 100) : "",
    summaryHour: settingOf("ops.summaryHourCairo"),
    closeHour: settingOf("ops.closeHourCairo"),
  });
  const [resForm, setResForm] = useState({ name: "", kind: "OVEN", capacity: "", unit: "ساعة" });
  const [calForm, setCalForm] = useState({ name: "", dateKey: "", factor: "" });
  const [linkForm, setLinkForm] = useState({ recipeId: "", resourceId: "", qty: "" });
  const { pending, run } = useAction(notify);
  const [tab, setTab] = useState<"users" | "targets" | "ops" | "privacy">("users");
  const [touch, setTouch] = useState(false);
  const [highlightId, setHighlightId] = useState("");
  const [usersShown, setUsersShown] = useState(20);
  useEffect(() => {
    try { setTouch(localStorage.getItem("almaleka-density") === "touch"); } catch {}
    const apply = (kind?: string, id?: string) => {
      let k = kind, i = id;
      if (!i) { try { const h = JSON.parse(sessionStorage.getItem("almaleka-highlight") ?? "null");
        if (h && Date.now() - h.at < 120_000) { k = h.kind; i = h.id; } } catch {} }
      if (k !== "user" || !i) return;
      setHighlightId(i);
      setTimeout(() => document.getElementById(`settings-user-${i}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" }), 120);
    };
    apply();
    const on = (e: Event) => { const d = (e as CustomEvent).detail ?? {}; apply(d.kind, d.id); };
    window.addEventListener("almaleka-highlight", on);
    return () => window.removeEventListener("almaleka-highlight", on);
  }, []);
  const toggleTouch = () => {
    const next = !touch; setTouch(next);
    try { localStorage.setItem("almaleka-density", next ? "touch" : "ops");
      window.dispatchEvent(new Event("almaleka-density")); } catch {}
  };

  const users = [...data.users].sort((a, b) =>
    Number(b.role === "OWNER") - Number(a.role === "OWNER") ||
    Number(b.active) - Number(a.active));
  const ownerId = users.find((u) => u.role === "OWNER")?.id;
  const shops = data.branches.filter((b) => b.kind === "SHOP");
  const wasteDirty = bpsOf(wasteLimit) !== data.wasteLimitBps;
  const pricesDirty = Object.values(targetEdits).some(Boolean) || wasteDirty;

  const dirtyCount = Object.values(targetEdits).filter(Boolean).length + (wasteDirty ? 1 : 0);
  const savePrices = () => {
    const badTarget = shops.some((b) => targetEdits[b.id] && !moneyOk(targetEdits[b.id]));
    const waste = parseNum(wasteLimit);
    if (badTarget || !pctOk(wasteLimit) || waste > 100) { notify("في هدف أو حد هالك بره المدى — صلّحه قبل الحفظ", true); return; }
    const input = {
      prices: [],
      targets: shops.filter((b) => targetEdits[b.id])
        .map((b) => ({ id: b.id, targetPiasters: piastersOf(targetEdits[b.id]) })),
      ...(wasteDirty ? { wasteLimitBps: bpsOf(wasteLimit) } : {}),
    };
    setGate({ title: "حفظ الأهداف وحد الهالك", action: "settings",
      binding: { entityId: "catalog-settings" },
      exec: (token) => run(() => catalogSettingsAction({ ...input, stepUpToken: token }),
        () => { setTargetEdits({}); }) });
  };
  const saveOps = () => {
    const opsBad = !qtyOkOrEmpty(ops.leadDays) || !qtyOkOrEmpty(ops.leadSigmaDays)
      || !pctOkOrEmpty(ops.serviceLevel) || parseNum(ops.serviceLevel) > 100
      || !moneyOkOrEmpty(ops.orderCost) || !pctOkOrEmpty(ops.holding)
      || !intOkOrEmpty(ops.shelfLife) || !qtyOkOrEmpty(ops.packQty)
      || !intOkOrEmpty(ops.factoryBatches) || !moneyOkOrEmpty(ops.planCashLimit);
    if (opsBad) { notify("في قيمة تشغيل مش سليمة — صلّحها قبل الحفظ", true); return; }
    const entries: { key: string; value: string }[] = [];
    const push = (key: string, raw: string, conv: (n: number) => string) => {
      const cur = settingOf(key);
      const next = raw.trim() === "" ? "" : conv(parseNum(raw));
      if (next !== cur) entries.push({ key, value: next });
    };
    push("ops.leadDays", ops.leadDays, (n) => String(n));
    push("ops.leadSigmaDays", ops.leadSigmaDays, (n) => String(n));
    push("ops.serviceLevel", ops.serviceLevel, (n) => String(n / 100));
    push("ops.orderCostPiasters", ops.orderCost, () => String(piastersOf(ops.orderCost)));
    push("ops.holdingRateBpsPerYear", ops.holding, () => String(bpsOf(ops.holding)));
    push("ops.ingredientShelfLifeDays", ops.shelfLife, (n) => String(n));
    push("ops.packQtyMilli", ops.packQty, () => String(milliOf(ops.packQty)));
    push("ops.factoryBatchesPerDay", ops.factoryBatches, (n) => String(n));
    push("ops.planCashLimitPiasters", ops.planCashLimit, () => String(piastersOf(ops.planCashLimit)));
    push("ops.weight.margin", ops.wMargin, (n) => String(n));
    push("ops.weight.service", ops.wService, (n) => String(n));
    push("ops.weight.waste", ops.wWaste, (n) => String(n));
    push("ops.weight.cash", ops.wCash, (n) => String(n));
    push("ops.markdown.maxBps", ops.markdownMax, () => String(bpsOf(ops.markdownMax)));
    push("ops.markdown.startHourCairo", ops.markdownHour, (n) => String(n));
    push("ops.countRecountBps", ops.countRecount, () => String(bpsOf(ops.countRecount)));
    push("ops.summaryHourCairo", ops.summaryHour, (n) => String(n));
    push("ops.closeHourCairo", ops.closeHour, (n) => String(n));
    if (!entries.length) { notify("مفيش تغيير في إعدادات التشغيل", true); return; }
    if (entries.some((e) => e.value !== "" && !(Number(e.value) >= 0))) {
      notify("في قيمة تشغيل مش سليمة — صلّحها قبل الحفظ", true); return;
    }
    setGate({ title: "حفظ إعدادات التشغيل والمخزون", action: "settings",
      binding: { entityId: "ops-settings" },
      exec: (token) => run(() => settingsBatchAction(entries, token, "ops-settings")) });
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="الإعدادات"
        sub={`${ar(users.filter((u) => u.active).length)} مستخدم نشط${data.deadLetters.length ? ` · ${ar(data.deadLetters.length)} خطأ محتاج مراجعة` : ""}`}
        actions={
          <button className="btn btn-primary btn-sm"
            aria-expanded={userForm} aria-controls="settings-user-form"
            onClick={() => { setTab("users"); setUserForm((v) => !v);
              setTimeout(() => document.getElementById("settings-user-form")
                ?.scrollIntoView({ behavior: "smooth", block: "center" }), 80); }}>
            {userForm ? "اقفل" : "+ مستخدم جديد"}</button>} />
      <Tabs value={tab} onChange={setTab} options={[
        { value: "users", label: "المستخدمون والصلاحيات" },
        { value: "targets", label: "الأهداف وحد الهالك" },
        { value: "ops", label: "التشغيل والمخزون" },
        { value: "privacy", label: "الخصوصية والتدقيق",
          count: data.deadLetters.length || undefined },
      ]} />

      {tab === "users" && (<>
        <StatStrip items={ROLES.map((r) => ({
          label: ROLE_LABEL[r],
          value: `${ar(data.users.filter((u) => u.role === r && u.active).length)} نشط`,
          sub: `${ar(data.users.filter((u) => u.role === r && !u.active).length)} موقوف`,
        }))} />

        <Section title="المستخدمون">
          {userForm && (
            <div id="settings-user-form" className="card-muted p-4 mb-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field label="الاسم">
                  <input value={name} autoFocus placeholder="اسم الموظف" className="w-full"
                    onChange={(e) => setName(e.target.value)} />
                </Field>
                <Field label="رقم مؤقت">
                  <input value={pin} inputMode="numeric" className="w-full"
                    placeholder="٤-٨ أرقام (المالك والمدير ٦+)"
                    onChange={(e) => setPin(pinDigits(e.target.value))} />
                </Field>
                <Field label="الدور">
                  <select value={role} className="w-full" onChange={(e) => setRole(e.target.value)}>
                    {ROLES.filter((r) => canManageUser(data.user.role, r)).map((r) =>
                      <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                  </select>
                </Field>
                <Field label="الفرع">
                  <select value={branchId} className="w-full" onChange={(e) => setBranchId(e.target.value)}>
                    <option value="">كل الفروع</option>
                    {data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </Field>
              </div>
              <div className="flex gap-2 mt-4">
                <button disabled={pending || !name || pin.length < 4} title={(pending || !name || pin.length < 4) ? "كمّل البيانات المطلوبة الأول" : undefined} className="btn btn-primary btn-sm"
                  onClick={() => setGate({ title: "إنشاء مستخدم جديد", action: "users",
                    exec: (token) => run(
                      () => userCreateAction({ name, role, branchId: branchId || undefined, pin, stepUpToken: token }),
                      () => { setUserForm(false); setName(""); setPin(""); }) })}>
                  {pending ? "بيعمل…" : "إنشاء المستخدم"}
                </button>
                <button onClick={() => setUserForm(false)} className="btn btn-quiet btn-sm">إلغاء</button>
              </div>
            </div>
          )}

          <DataTable head={["المستخدم", "الدور", "الفرع", "الحالة", "", ""]}
            empty={users.length === 0 ? "مفيش مستخدمين لسه." : undefined}>
            {users.slice(0, usersShown).map((u) => {
              const isOwnerRow = u.id === ownerId;
              const editing = editId === u.id;
              const manageable = canManageUser(data.user.role, u.role);
              return [
                <tr key={u.id} id={`settings-user-${u.id}`}
                  className={highlightId === u.id ? "bg-panel2" : undefined}>
                  <td><span data-no-i18n className="font-semibold">{u.name}</span></td>
                  <td>{ROLE_LABEL[u.role as Role] ?? u.role}</td>
                  <td><span data-no-i18n>{isOwnerRow ? "كل حاجة" : u.branchName ?? "كل الفروع"}</span></td>
                  <td>
                    <span className="flex flex-wrap gap-1.5">
                      <StatusBadge tone={u.active ? "success" : "danger"}>
                        {u.active ? "نشط" : "موقوف"}
                      </StatusBadge>
                      {u.mustChangePin && <StatusBadge tone="warn">الرقم مؤقت</StatusBadge>}
                    </span>
                  </td>
                  <td className="whitespace-nowrap">
                    {manageable ? (
                      <button disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} aria-expanded={editing}
                        aria-controls={`settings-edit-${u.id}`} className="btn btn-ghost btn-sm"
                        onClick={() => { setEditId(editing ? null : u.id); setResetPin(""); }}>
                        {editing ? "اقفل" : "عدّل"}
                      </button>
                    ) : (
                      <span className="text-sm text-grey">من المالك</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap">
                    {manageable && (
                      <RowMenu label={`أكشنز ${u.name}`}>
                        <MenuItem danger={u.active} onClick={() => { closeMenus();
                          setGate({ title: u.active ? `إيقاف ${u.name}` : `تفعيل ${u.name}`,
                            action: "users", binding: { entityId: u.id },
                            exec: (token) => run(() => userToggleAction(u.id, !u.active, token),
                              () => setEditId(null)) }); }}>
                          {u.active ? "إيقاف المستخدم" : "تفعيل المستخدم"}
                        </MenuItem>
                      </RowMenu>
                    )}
                  </td>
                </tr>,
                editing && (
                  <tr key={`${u.id}-x`}>
                    <td colSpan={6} className="bg-panel2/50">
                      <div id={`settings-edit-${u.id}`}
                        className="flex flex-wrap items-end gap-3 py-1">
                        <div className="w-64 max-w-full">
                          <Field label="رقم مؤقت جديد">
                            <input value={resetPin} autoFocus inputMode="numeric" className="w-full"
                              placeholder="٤-٨ أرقام (المالك والمدير ٦+)"
                              onChange={(e) => setResetPin(pinDigits(e.target.value))} />
                          </Field>
                        </div>
                        <button disabled={pending || resetPin.length < 4} title={(pending || resetPin.length < 4) ? "كمّل البيانات المطلوبة الأول" : undefined} className="btn btn-primary btn-sm"
                          onClick={() => setGate({ title: `تصفير رقم ${u.name}`, action: "users",
                            binding: { entityId: u.id },
                            exec: (token) => run(() => userResetPinAction(u.id, resetPin, token),
                              () => { setEditId(null); setResetPin(""); }) })}>
                          {pending ? "بيصفّر…" : "تصفير الرقم"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ),
              ];
            })}
          </DataTable>
          {users.length > usersShown && (
            <button className="btn btn-quiet btn-sm mt-3"
              onClick={() => setUsersShown((v) => v + 20)}>
              شوف الباقي — لسه {ar(users.length - usersShown)}
            </button>
          )}
        </Section>
      </>)}

      {tab === "targets" && (
        <Section title="أهداف الفروع وحد الهالك">
          <DataTable head={["الفرع", "الهدف الحالي في اليوم", "حصته من أهداف الفروع", "هدف جديد (ج)"]}>
            {shops.map((b) => (
              <tr key={b.id}>
                <td className="font-semibold">هدف {b.name}</td>
                <td className="whitespace-nowrap">{egp(b.targetPiasters)} ج</td>
                <td><span className="flex items-center gap-2">
                  <span className="status-bar !h-[14px] flex-1 min-w-24 block" aria-hidden>
                    <i style={{ width: `${Math.round((b.targetPiasters / Math.max(shops.reduce((a, x) => a + x.targetPiasters, 0), 1)) * 100)}%` }} />
                  </span>
                  <b className="whitespace-nowrap">{pct((b.targetPiasters / Math.max(shops.reduce((a, x) => a + x.targetPiasters, 0), 1)) * 100)}</b>
                </span></td>
                <td>
                  <input value={targetEdits[b.id] ?? ""} placeholder={ar(b.targetPiasters / 100)}
                    inputMode="decimal" aria-label={`هدف ${b.name} الجديد (ج)`} className={edgeInput}
                    onChange={(e) => setTargetEdits({ ...targetEdits, [b.id]: e.target.value })} />
                </td>
              </tr>
            ))}
            <tr>
              <td className="font-semibold">حد الهالك
                <span className="block text-sm font-normal text-grey">فوقه بيتنبّه المالك</span>
              </td>
              <td className="whitespace-nowrap">{pct(data.wasteLimitBps / 100)}</td>
              <td className="text-grey">من قيمة الإنتاج</td>
              <td>
                <input value={wasteLimit} inputMode="decimal" placeholder="٠"
                  aria-label="حد الهالك (٪)" className={edgeInput}
                  onChange={(e) => setWasteLimit(e.target.value)} />
              </td>
            </tr>
          </DataTable>
          {pricesDirty && (
            <p className="text-sm text-grey mt-4">تعديلات مستنية <b className="text-ink">{ar(dirtyCount)}</b> · الحفظ كله مع بعض بضغطة واحدة</p>
          )}
          <button onClick={savePrices} disabled={pending || !pricesDirty} title={(pending || !pricesDirty) ? "كمّل البيانات المطلوبة الأول" : undefined}
            className="btn btn-primary mt-4">
            {pending ? "بيحفظ…" : "احفظ الأهداف وحد الهالك"}
          </button>
        </Section>
      )}

      {tab === "ops" && (
        <Section title="مهلة التوريد وطلب الخامات">
          <DataTable head={["الإعداد", "الوحدة", "الحالة", "القيمة"]}>
            {([
              ["leadDays", "مهلة التوريد", "يوم", "مثال: ٣"],
              ["leadSigmaDays", "تذبذب المهلة", "يوم", "مثال: ١"],
              ["serviceLevel", "مستوى الخدمة", "٪", "مثال: ٩٥"],
              ["orderCost", "تكلفة طلب الشراء", "ج", "مثال: ٢٠٠"],
              ["holding", "الاحتفاظ بالمخزون", "٪/سنة", "مثال: ٢٥"],
              ["shelfLife", "صلاحية الخامات", "يوم", "مثال: ٣٠"],
              ["packQty", "حجم عبوة الشراء", "وحدة", "مثال: ٢٥"],
              ["factoryBatches", "طاقة المصنع في اليوم", "تشغيلة", "مثال: ٤٠"],
              ["planCashLimit", "حد سيولة خطة بكرة", "ج", "مثال: ٥٠٠٠"],
              ["wMargin", "وزن المالك: الربح", "وزن", "مثال: ١"],
              ["wService", "وزن المالك: الخدمة", "وزن", "مثال: ١"],
              ["wWaste", "وزن المالك: الهالك", "وزن", "مثال: ١"],
              ["wCash", "وزن المالك: السيولة", "وزن", "مثال: ١"],
              ["markdownMax", "أقصى تخفيض آخر يوم", "٪", "مثال: ٣٠"],
              ["markdownHour", "بداية تخفيض آخر يوم", "ساعة قاهرة", "مثال: ٢٠"],
              ["countRecount", "حد إعادة عدّ الجرد", "٪", "مثال: ٥"],
              ["summaryHour", "ساعة الملخص الصباحي", "ساعة قاهرة", "مثال: ٧"],
              ["closeHour", "ساعة إغلاق اليوم", "ساعة قاهرة", "مثال: ٢٣"],
            ] as const).map(([k, label, unit, ph]) => {
              const isSet = Boolean(settingOf({ leadDays: "ops.leadDays", leadSigmaDays: "ops.leadSigmaDays",
                serviceLevel: "ops.serviceLevel", orderCost: "ops.orderCostPiasters",
                holding: "ops.holdingRateBpsPerYear", shelfLife: "ops.ingredientShelfLifeDays",
                packQty: "ops.packQtyMilli", factoryBatches: "ops.factoryBatchesPerDay",
                planCashLimit: "ops.planCashLimitPiasters",
                wMargin: "ops.weight.margin", wService: "ops.weight.service",
                wWaste: "ops.weight.waste", wCash: "ops.weight.cash",
                markdownMax: "ops.markdown.maxBps",
                markdownHour: "ops.markdown.startHourCairo",
                countRecount: "ops.countRecountBps",
                summaryHour: "ops.summaryHourCairo",
                closeHour: "ops.closeHourCairo" }[k]));
              return (
                <tr key={k}>
                  <td className="font-semibold">{label}</td>
                  <td className="text-grey">{unit}</td>
                  <td>
                    <StatusBadge tone={isSet ? "success" : "warn"}>
                      {isSet ? "مضبوطة" : "لسه مش مضبوطة"}
                    </StatusBadge>
                  </td>
                  <td>
                    <input value={ops[k]} placeholder={ph} inputMode="decimal"
                      aria-label={label} className={edgeInput}
                      onChange={(e) => setOps({ ...ops, [k]: e.target.value })} />
                  </td>
                </tr>
              );
            })}
          </DataTable>
          <button onClick={saveOps} disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-primary mt-4">
            احفظ إعدادات التشغيل
          </button>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-6">
            <div className="card-muted p-4">
              <h3 className="mb-3">مورد إنتاج (شيف/فرن/تغليف)</h3>
              <div className="flex flex-col gap-2">
                <input value={resForm.name} placeholder="اسم المورد" aria-label="اسم المورد"
                  onChange={(e) => setResForm({ ...resForm, name: e.target.value })} />
                <select value={resForm.kind} aria-label="نوع المورد"
                  onChange={(e) => setResForm({ ...resForm, kind: e.target.value })}>
                  <option value="CHEF">شيف</option><option value="OVEN">فرن</option>
                  <option value="PACKAGING">تغليف</option><option value="OTHER">غيره</option>
                </select>
                <input value={resForm.capacity} inputMode="decimal"
                  placeholder="سعة يومية (فاضي = غير مقيد معلن)" aria-label="سعة المورد اليومية"
                  onChange={(e) => setResForm({ ...resForm, capacity: e.target.value })} />
                <input value={resForm.unit} placeholder="الوحدة" aria-label="وحدة المورد"
                  onChange={(e) => setResForm({ ...resForm, unit: e.target.value })} />
                <button disabled={pending || !resForm.name} title={(pending || !resForm.name) ? "كمّل البيانات المطلوبة الأول" : undefined} className="btn btn-primary btn-sm"
                  onClick={() => setGate({ title: "حفظ مورد إنتاج", action: "settings",
                    exec: (token) => run(() => resourceAction({
                      name: resForm.name, kind: resForm.kind,
                      capacityMilliPerDay: resForm.capacity
                        ? Math.round(parseNum(resForm.capacity) * 1000) : null,
                      unitLabel: resForm.unit, stepUpToken: token })) })}>
                  احفظ المورد</button>
                {(data.ops.decision?.resources ?? []).map((r) => (
                  <p key={r.id} className="text-sm"><span data-no-i18n>{r.name}</span>
                    {r.capacityMilliPerDay === null ? " — غير مقيد معلن"
                      : ` — سعة ${ar(r.capacityMilliPerDay / 1000)} ${r.unitLabel}`}</p>))}
                <h4 className="mt-3 font-semibold">ربط مورد بوصفة</h4>
                <select value={linkForm.recipeId} aria-label="وصفة الربط"
                  onChange={(e) => setLinkForm({ ...linkForm, recipeId: e.target.value })}>
                  <option value="">اختار وصفة</option>
                  {data.recipes.filter((r) => r.active).map((r) => (
                    <option key={r.id} value={r.id}>{r.productName} — {r.batchLabel}</option>))}
                </select>
                <select value={linkForm.resourceId} aria-label="مورد الربط"
                  onChange={(e) => setLinkForm({ ...linkForm, resourceId: e.target.value })}>
                  <option value="">اختار مورد</option>
                  {(data.ops.decision?.resources ?? []).map((r) => (
                    <option key={r.id} value={r.id}>{r.name}</option>))}
                </select>
                <input value={linkForm.qty} inputMode="decimal"
                  placeholder="استهلاك التشغيلة (٠ = فك الربط)" aria-label="استهلاك المورد للتشغيلة"
                  onChange={(e) => setLinkForm({ ...linkForm, qty: e.target.value })} />
                <button disabled={pending || !linkForm.recipeId || !linkForm.resourceId
                    || linkForm.qty === "" || !(parseNum(linkForm.qty) >= 0)}
                  title={!linkForm.recipeId ? "اختار وصفة الأول"
                    : !linkForm.resourceId ? "اختار مورد الأول"
                    : linkForm.qty === "" ? "اكتب استهلاك التشغيلة" : undefined}
                  className="btn btn-primary btn-sm"
                  onClick={() => setGate({ title: "ربط مورد بوصفة", action: "catalog",
                    binding: { entityId: linkForm.recipeId },
                    exec: (token) => run(() => recipeResourceUseAction({
                      recipeId: linkForm.recipeId, resourceId: linkForm.resourceId,
                      qtyMilliPerBatch: Math.round(parseNum(linkForm.qty) * 1000),
                      stepUpToken: token }),
                      () => setLinkForm({ recipeId: "", resourceId: "", qty: "" })) })}>
                  اربط المورد بالوصفة</button>
              </div>
            </div>
            <div className="card-muted p-4">
              <h3 className="mb-3">حدث تقويم</h3>
              <div className="flex flex-col gap-2">
                <input value={calForm.name} placeholder="اسم الحدث" aria-label="اسم الحدث"
                  onChange={(e) => setCalForm({ ...calForm, name: e.target.value })} />
                <input value={calForm.dateKey} type="date" aria-label="تاريخ الحدث"
                  onChange={(e) => setCalForm({ ...calForm, dateKey: e.target.value })} />
                <input value={calForm.factor} inputMode="decimal"
                  placeholder="عامل طلب × (فاضي = غير مقاس)" aria-label="عامل الحدث"
                  onChange={(e) => setCalForm({ ...calForm, factor: e.target.value })} />
                <button disabled={pending || !calForm.name || !calForm.dateKey} title={(pending || !calForm.name || !calForm.dateKey) ? "كمّل البيانات المطلوبة الأول" : undefined}
                  className="btn btn-primary btn-sm"
                  onClick={() => setGate({ title: "حفظ حدث تقويم", action: "settings",
                    exec: (token) => run(() => calendarEventAction({
                      name: calForm.name, dateKey: calForm.dateKey,
                      factorBps: calForm.factor
                        ? Math.round(parseNum(calForm.factor) * 10000) : null,
                      stepUpToken: token })) })}>
                  احفظ الحدث</button>
              </div>
            </div>
          </div>
        </Section>
      )}

      {tab === "privacy" && (<>
        <Section title="الخصوصية">
          <dl className="flex flex-col divide-y divide-hairline">
            <div className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex-1 min-w-[min(260px,100%)]">
                <dt className="!text-base font-semibold text-ink">أرقام عملاء التورت</dt>
                <dd className="!font-normal text-sm text-grey">
                  المسح بعد التسليم <b className="text-ink">{ar(180)} يوم</b> · الطلب نفسه بيبقى للحسابات · اللي بيتمسح الرقم بس + تدقيق
                </dd>
              </div>
              <button disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-ghost btn-sm"
                onClick={() => setGate({ title: "مسح أرقام العملاء القديمة",
                  action: "settings",
                  exec: (token) => run(() => anonymizeOldPhonesAction(180, token)) })}>
                نفّذ المسح
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex-1 min-w-[min(260px,100%)]">
                <dt className="!text-base font-semibold text-ink">كثافة اللمس</dt>
                <dd className="!font-normal text-sm text-grey">
                  الوضع <b className="text-ink">{touch ? "لمس — أزرار أكبر" : "تشغيل — كثافة عادية"}</b> · بيتحفظ على الجهاز ده
                </dd>
              </div>
              <button role="switch" aria-checked={touch} onClick={toggleTouch}
                className="btn btn-ghost btn-sm">
                {touch ? "شغّالة" : "شغّلها"}
              </button>
            </div>
          </dl>
          <p className="text-sm text-grey mt-3">المالك <b className="text-ink">كل حاجة</b> · المدير <b className="text-ink">اعتماد</b> · المصنع <b className="text-ink">إنتاج</b> · الكاشير <b className="text-ink">بيع بحدوده</b></p>
        </Section>

        {data.deadLetters.length > 0 && (
          <Section title="فواتير أوفلاين مستنية مراجعة">
            <DataTable head={["الخطأ", "المستخدم والفرع", "الإجمالي", "محاولات", "", ""]}>
              {data.deadLetters.map((d) => (
                <tr key={d.id}>
                  <td><span data-no-i18n>{ar(d.error)}</span></td>
                  <td><span data-no-i18n>{d.userName}{d.branchName ? ` · ${d.branchName}` : ""}</span></td>
                  <td className="whitespace-nowrap"><b>{egp(d.totalPiasters)} ج</b></td>
                  <td>{ar(d.attempts)}</td>
                  <td className="whitespace-nowrap">
                    <button disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className="btn btn-primary btn-sm"
                      onClick={() => setGate({ title: "إعادة فاتورة أوفلاين مرفوضة",
                        action: "deadletter-review", binding: { entityId: d.id },
                        exec: (token) => run(() => deadLetterRetryAction(d.id, token)) })}>
                      حاول تاني
                    </button>
                  </td>
                  <td className="whitespace-nowrap">
                    <RowMenu label="أكشنز تانية للفاتورة">
                      <MenuItem danger onClick={() => { closeMenus();
                        setGate({ title: "استبعاد فاتورة أوفلاين مرفوضة",
                          action: "deadletter-review", binding: { entityId: d.id },
                          exec: (token) => run(() => deadLetterDiscardAction(d.id, token)) }); }}>
                        استبعدها
                      </MenuItem>
                    </RowMenu>
                  </td>
                </tr>
              ))}
            </DataTable>
          </Section>
        )}

        <Section title="سجل التدقيق"
          sub={`${ar(data.audit[0]?.seq ?? 0)} حدث · مربوط بسلسلة · ${data.demoData ? "بيانات تجريبية للعرض — الأسعار الحقيقية لسه ما اتسجلتش" : "تشغيل حقيقي — دي بيانات المحل الفعلية"} · حد الهالك ${pct(data.wasteLimitBps / 100)}`}>
          <DataTable head={["الحدث", "النوع", "التاريخ والوقت", "بصمة السلسلة", "رقمه"]}
            empty={data.audit.length === 0 ? "لسه مفيش أحداث تدقيق." : undefined}>
            {data.audit.slice(0, 10).map((a) => (
              <tr key={a.seq}>
                <td><span data-no-i18n>{ar(a.summary)}</span></td>
                <td><StatusBadge>{auditKind(a.action)}</StatusBadge></td>
                <td className="whitespace-nowrap text-grey">
                  {new Date(a.createdAt).toLocaleString(locale === "en" ? "en-GB" : "ar-EG",
                    { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                </td>
                <td className="whitespace-nowrap text-grey" dir="ltr">{a.hash.slice(0, 10)}…</td>
                <td className="whitespace-nowrap text-grey">#{ar(a.seq)}</td>
              </tr>
            ))}
          </DataTable>
        </Section>
      </>)}

      {gate && <PinGate title={gate.title} action={gate.action} binding={gate.binding}
        onClose={() => setGate(null)}
        onToken={(token) => { const g = gate; setGate(null); g.exec(token); }} />}
    </div>
  );
}

/** أسعار الأصناف — صفحة الأصناف والأسعار المستقلة: جدول، كل صنف
 *  بسعره الحالي وحقل السعر الجديد، حفظ واحد ببوابة رقم سري. */
export function PricesPanel({ data, notify }: { data: Snapshot; notify: Notify }) {
  const [priceEdits, setPriceEdits] = useState<Record<string, string>>({});
  const [gate, setGate] = useState<null | { title: string; action: string;
    binding?: { entityId?: string; amountPiasters?: number; payloadHash?: string };
    exec: (token: string) => void }>(null);
  const { pending, run } = useAction(notify);
  const [shown, setShown] = useState(30);
  const dirty = Object.values(priceEdits).filter(Boolean).length;
  const active = data.products.filter((p) => p.active);
  const save = () => {
    const bad = data.products.some((p) => priceEdits[p.id]
      && (!moneyOk(priceEdits[p.id]) || piastersOf(priceEdits[p.id]) <= 0));
    if (bad) { notify("في سعر بصفر أو غلط — صلّحه قبل الحفظ", true); return; }
    const input = {
      prices: data.products.filter((p) => priceEdits[p.id])
        .map((p) => ({ id: p.id, pricePiasters: piastersOf(priceEdits[p.id]) })),
      targets: [],
    };
    setGate({ title: "حفظ أسعار الأصناف", action: "settings",
      binding: { entityId: "catalog-settings" },
      exec: (token) => run(() => catalogSettingsAction({ ...input, stepUpToken: token }),
        () => setPriceEdits({})) });
  };
  return (
    <Section title="أسعار الأصناف">
      <DataTable head={["الصنف", "القسم", "لكل", "السعر الحالي", "سعر جديد (ج)"]}
        empty={active.length === 0 ? "مفيش أصناف نشطة." : undefined}>
        {active.slice(0, shown).map((p) => (
          <tr key={p.id}>
            <td className="font-semibold">{p.name}</td>
            <td>{p.category}</td>
            <td>{unitLabel(p.sellBy)}</td>
            <td className="whitespace-nowrap">{egp(p.pricePiasters)} ج</td>
            <td>
              <input value={priceEdits[p.id] ?? ""} placeholder={ar(p.pricePiasters / 100)}
                inputMode="decimal" aria-label={`سعر ${p.name} الجديد (ج)`} className={edgeInput}
                onChange={(e) => setPriceEdits({ ...priceEdits, [p.id]: e.target.value })} />
            </td>
          </tr>
        ))}
      </DataTable>
      {active.length > shown && (
        <button className="btn btn-quiet btn-sm mt-3" onClick={() => setShown((v) => v + 30)}>
          شوف الباقي — لسه {ar(active.length - shown)}
        </button>
      )}
      {dirty > 0 && (
        <p className="text-sm text-grey mt-4">تعديلات مستنية <b className="text-ink">{ar(dirty)}</b> · الحفظ كله مع بعض بضغطة واحدة</p>
      )}
      <button onClick={save} disabled={pending || dirty === 0} title={(pending || dirty === 0) ? "كمّل البيانات المطلوبة الأول" : undefined} className="btn btn-primary mt-4">
        {pending ? "بيحفظ…" : "احفظ الأسعار"}
      </button>
      {gate && <PinGate title={gate.title} action={gate.action} binding={gate.binding}
        onClose={() => setGate(null)}
        onToken={(token) => { const g = gate; setGate(null); g.exec(token); }} />}
    </Section>
  );
}
