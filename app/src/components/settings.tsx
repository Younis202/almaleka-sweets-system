"use client";
/** الإعدادات والمستخدمون — ثورة ٦٩: مستخدمون وصلاحيات، أهداف وحد هالك
 *  وإعدادات تشغيل، وخصوصية وتدقيق. الأصناف والأسعار صفحة لوحدها
 *  (PricesPanel تحت + الكتالوج) مش محشورة هنا. */
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import type { Snapshot } from "@/lib/types";
import { ar, egp, parseNum, pct, unitLabel } from "@/lib/format";
import { Panel, PinGate, bigInput, BigField , PanelTitle , ShowMore } from "./shared";
import { bpsOf, intOkOrEmpty, milliOf, moneyOk, moneyOkOrEmpty, pctOk, pctOkOrEmpty, piastersOf, pinDigits, qtyOkOrEmpty } from "./money-input";
import {
  catalogSettingsAction, settingsBatchAction,
  userCreateAction, userResetPinAction, userToggleAction, anonymizeOldPhonesAction,
  deadLetterRetryAction, deadLetterDiscardAction,
} from "@/app/actions";
import { useAction, type Notify } from "./use-action";
import { ROLE_LABEL, ROLES, canManageUser, type Role } from "@/lib/domain/core";

const edgeInput = "w-[104px] sm:w-[150px] h-[60px] bg-panel rounded-[16px] px-4 text-center text-[22px] font-bold outline-none focus:ring-[3px] focus:ring-accentlight/40 placeholder:text-faint shrink-0";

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
  });
  const { pending, run } = useAction(notify);
  const [tab, setTab] = useState<"users" | "targets" | "ops" | "privacy">("users");
  const [touch, setTouch] = useState(false);
  const [highlightId, setHighlightId] = useState("");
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

  const isOwner = data.user.role === "OWNER";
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
      || !intOkOrEmpty(ops.shelfLife) || !qtyOkOrEmpty(ops.packQty);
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
    if (!entries.length) { notify("مفيش تغيير في إعدادات التشغيل", true); return; }
    if (entries.some((e) => e.value !== "" && !(Number(e.value) >= 0))) {
      notify("في قيمة تشغيل مش سليمة — صلّحها قبل الحفظ", true); return;
    }
    setGate({ title: "حفظ إعدادات التشغيل والمخزون", action: "settings",
      binding: { entityId: "ops-settings" },
      exec: (token) => run(() => settingsBatchAction(entries, token, "ops-settings")) });
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5" role="tablist" aria-label="الإعدادات">
        {([["users", "المستخدمون والصلاحيات"], ["targets", "الأهداف وحد الهالك"], ["ops", "التشغيل والمخزون"], ["privacy", "الخصوصية والتدقيق"]] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`min-h-[52px] px-3 rounded-full text-[17px] leading-snug ${tab === k ? "bg-accent text-onaccent font-bold ds-elev-accent" : "bg-panel font-semibold hover:text-accent"}`}>
            {label}</button>
        ))}
      </div>
      {tab === "users" && (
      <Panel className="min-h-0">
        <PanelTitle title="المستخدمون والصلاحيات" />
        <div className="px-5 sm:px-7 flex flex-col gap-3">
          <ShowMore initial={8}>{users.map((u) => {
            const hero = u.id === ownerId;
            const editing = editId === u.id;
            return (
              <div key={u.id} id={`settings-user-${u.id}`}
                className={`rounded-[22px] px-5 sm:px-6 py-4 shrink-0 ${highlightId === u.id ? "ring-4 ring-accent bg-pinksoft" : hero ? "bg-pinksoft ring-2 ring-accent/35" : "bg-panel2"}`}>
                <div className="flex flex-col min-[560px]:flex-row min-[560px]:items-center gap-3 min-[560px]:gap-5">
                  <div className="flex-1 min-w-0">
                    <div data-no-i18n className="text-[22px] font-bold leading-snug">{u.name}</div>
                    <div className="text-[16px] text-grey mt-1">
                      {ROLE_LABEL[u.role as Role] ?? u.role} · <span data-no-i18n>{hero ? "كل حاجة" : u.branchName ?? "كل الفروع"}</span>
                      {" "}· <b className={!u.active && !hero ? "text-danger" : "text-ink"}>{u.active ? "نشط" : "موقوف"}</b>
                      {u.mustChangePin && <> · الرقم <b className="text-ink">مؤقت</b></>}
                    </div>
                  </div>
                  {canManageUser(data.user.role, u.role) ? (
                  <button disabled={pending} aria-expanded={editing} aria-controls={`settings-edit-${u.id}`}
                    onClick={() => { setEditId(editing ? null : u.id); setResetPin(""); }}
                    className={`h-[56px] px-7 rounded-[16px] text-[18px] font-bold whitespace-nowrap shrink-0 w-full min-[560px]:w-auto disabled:opacity-45 ${hero ? "bg-panel text-accent ds-elev-accent" : "bg-panel text-accent hover:bg-pinksoft"}`}>
                    {editing ? "اقفل" : "عدّل"}
                  </button>
                  ) : (
                  <span className="h-[56px] px-6 rounded-[16px] bg-panel/60 text-grey text-[17px] font-bold inline-flex items-center justify-center shrink-0 w-full min-[560px]:w-auto">من المالك</span>
                  )}
                </div>
                {editing && (
                  <div id={`settings-edit-${u.id}`} className="mt-5 flex flex-col gap-4">
                    <div className="flex flex-col min-[480px]:flex-row min-[480px]:items-end gap-3">
                      <div className="flex-1">
                        <BigField label="رقم مؤقت جديد">
                          <input value={resetPin} onChange={(e) => setResetPin(pinDigits(e.target.value))} inputMode="numeric"
                            placeholder="٤-٨ أرقام (المالك والمدير ٦+)" autoFocus
                            className={hero ? "w-full h-[60px] bg-panel text-ink rounded-[16px] px-5 text-[19px] font-medium outline-none placeholder:text-faint" : "w-full h-[60px] bg-panel rounded-[16px] px-5 text-[19px] font-medium outline-none placeholder:text-faint"} />
                        </BigField>
                      </div>
                      <button disabled={pending || resetPin.length < 4}
                        onClick={() => setGate({ title: `تصفير رقم ${u.name}`, action: "users",
                          binding: { entityId: u.id },
                          exec: (token) => run(() => userResetPinAction(u.id, resetPin, token),
                            () => { setEditId(null); setResetPin(""); }) })}
                        className={`h-[60px] px-6 rounded-[16px] text-[18px] font-bold whitespace-nowrap disabled:opacity-45 ${hero ? "bg-panel text-accent" : "bg-pinksoft text-accent hover:bg-panel"}`}>
                        {pending ? "بيصفّر…" : "تصفير الرقم"}
                      </button>
                    </div>
                    <button disabled={pending}
                      onClick={() => setGate({ title: u.active ? `إيقاف ${u.name}` : `تفعيل ${u.name}`,
                        action: "users", binding: { entityId: u.id },
                        exec: (token) => run(() => userToggleAction(u.id, !u.active, token),
                          () => setEditId(null)) })}
                      className={`h-[56px] rounded-[16px] text-[18px] font-bold disabled:opacity-45 ${u.active ? "bg-panel text-danger" : "bg-panel text-accent"}`}>
                      {u.active ? "إيقاف المستخدم" : "تفعيل المستخدم"}
                    </button>
                  </div>
                )}
              </div>
            );
          })}</ShowMore>

          <details className="rounded-[20px] bg-panel2 px-5 sm:px-6 py-2">
            <summary className="min-h-[52px] flex items-center cursor-pointer list-none text-[19px] font-bold">الصلاحيات حسب الدور</summary>
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 pb-5 pt-2 items-stretch">
              {ROLES.map((r) => {
                const n = data.users.filter((u) => u.role === r && u.active).length;
                return (
                  <div key={r} className="rounded-[18px] bg-panel px-5 py-4 h-full min-w-0">
                    <div className="text-[17px] font-semibold">{ROLE_LABEL[r]}</div>
                    <div className="text-[24px] font-bold text-accent mt-1.5 leading-none">{ar(n)} نشط</div>
                  </div>
                );
              })}
            </div>
          </details>
        </div>
        <div className="shrink-0 px-5 sm:px-7 py-5">
          {userForm ? (
            <div id="settings-user-form" className="flex flex-col gap-4">
              <BigField label="الاسم">
                <input value={name} onChange={(e) => setName(e.target.value)} className={bigInput} placeholder="اسم الموظف" />
              </BigField>
              <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-4">
                <BigField label="الدور">
                  <select value={role} onChange={(e) => setRole(e.target.value)} className={`${bigInput} cursor-pointer`}>
                    {ROLES.filter((r) => canManageUser(data.user.role, r)).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                  </select>
                </BigField>
                <BigField label="الفرع">
                  <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className={`${bigInput} cursor-pointer`}>
                    <option value="">كل الفروع</option>
                    {data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </BigField>
              </div>
              <BigField label="رقم مؤقت">
                <input value={pin} onChange={(e) => setPin(pinDigits(e.target.value))} inputMode="numeric" placeholder="٤-٨ أرقام (المالك والمدير ٦+)" className={bigInput} />
              </BigField>
              <div className="grid grid-cols-2 gap-4">
                <button disabled={pending || !name || pin.length < 4}
                  onClick={() => setGate({ title: "إنشاء مستخدم جديد", action: "users",
                    exec: (token) => run(
                      () => userCreateAction({ name, role, branchId: branchId || undefined, pin, stepUpToken: token }),
                      () => { setUserForm(false); setName(""); setPin(""); }) })}
                  className="h-[60px] rounded-[18px] bg-panel2 text-accent text-[19px] font-bold hover:bg-pinksoft disabled:opacity-45">
                  {pending ? "بيعمل…" : "إنشاء المستخدم"}
                </button>
                <button onClick={() => setUserForm(false)}
                  className="h-[60px] rounded-[18px] bg-panel2 text-grey text-[19px] font-bold hover:text-ink">
                  إلغاء
                </button>
              </div>
            </div>
          ) : (
            <button onClick={() => setUserForm(true)} aria-expanded={userForm} aria-controls="settings-user-form"
              className="w-full h-[64px] rounded-[18px] bg-panel2 text-ink text-[20px] font-bold hover:bg-pinksoft">
              + مستخدم جديد
            </button>
          )}
        </div>
      </Panel>
      )}

      {tab === "targets" && (
      <Panel className="min-h-0">
        <PanelTitle title="أهداف الفروع وحد الهالك" />
        <div className="px-5 sm:px-7 flex flex-col gap-3">
          {shops.map((b) => (
            <div key={b.id} className="flex items-center gap-3 sm:gap-5 rounded-[22px] bg-panel2 px-4 sm:px-6 py-4 shrink-0">
              <div className="flex-1 min-w-0">
                <div className="text-[22px] font-bold leading-snug">هدف {b.name}</div>
                <div className="text-[16px] text-grey mt-1">في اليوم · الحالي {egp(b.targetPiasters)} ج</div>
              </div>
              <input value={targetEdits[b.id] ?? ""} placeholder={ar(b.targetPiasters / 100)}
                onChange={(e) => setTargetEdits({ ...targetEdits, [b.id]: e.target.value })}
                inputMode="decimal" aria-label={`هدف ${b.name} الجديد (ج)`} className={edgeInput} />
            </div>
          ))}
          <div className="flex items-center gap-3 sm:gap-5 rounded-[22px] bg-pinksoft ring-2 ring-accent/35 px-4 sm:px-6 py-4 shrink-0">
            <div className="flex-1 min-w-0">
              <div className="text-[22px] font-bold leading-snug">حد الهالك</div>
              <div className="text-[16px] text-grey mt-1">الحالي {pct(data.wasteLimitBps / 100)} — فوقه بيتنبّه المالك</div>
            </div>
            <input value={wasteLimit} onChange={(e) => setWasteLimit(e.target.value)}
              inputMode="decimal" aria-label="حد الهالك (٪)" className={edgeInput} />
          </div>
        </div>
        <div className="shrink-0 px-5 sm:px-7 py-5">
          {pricesDirty && (
            <p className="text-[17px] text-grey mb-4">تعديلات مستنية <b className="text-ink">{ar(dirtyCount)}</b> · الحفظ كله مع بعض بضغطة واحدة</p>
          )}
          <button onClick={savePrices} disabled={pending || !pricesDirty}
            className="w-full h-[64px] rounded-[18px] bg-accent text-onaccent text-[21px] font-bold ds-press hover:bg-accentlight disabled:hover:bg-accent disabled:opacity-45 disabled:shadow-none">
            {pending ? "بيحفظ…" : "احفظ الأهداف وحد الهالك"}
          </button>
        </div>
      </Panel>
      )}

      {tab === "ops" && (
      <Panel className="min-h-0">
        <PanelTitle title="مهلة التوريد وطلب الخامات" />
        <div className="px-5 sm:px-7 pb-6 flex flex-col gap-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-stretch">
          {([
            ["leadDays", "مهلة التوريد (يوم)", "مثال: ٣"],
            ["leadSigmaDays", "تذبذب المهلة (يوم)", "مثال: ١"],
            ["serviceLevel", "مستوى الخدمة (٪)", "مثال: ٩٥"],
            ["orderCost", "تكلفة طلب الشراء (ج)", "مثال: ٢٠٠"],
            ["holding", "الاحتفاظ بالمخزون (٪/سنة)", "مثال: ٢٥"],
            ["shelfLife", "صلاحية الخامات (يوم)", "مثال: ٣٠"],
            ["packQty", "حجم عبوة الشراء (وحدة)", "مثال: ٢٥"],
          ] as const).map(([k, label, ph]) => (
            <div key={k} className="flex items-center gap-3 sm:gap-4 rounded-[22px] bg-panel2 px-4 sm:px-6 py-4 h-full">
              <div className="flex-1 min-w-0">
                <div className="text-[21px] font-bold leading-snug">{label}</div>
                <div className="text-[16px] font-semibold text-accent mt-1.5">
                  {settingOf({ leadDays: "ops.leadDays", leadSigmaDays: "ops.leadSigmaDays",
                    serviceLevel: "ops.serviceLevel", orderCost: "ops.orderCostPiasters",
                    holding: "ops.holdingRateBpsPerYear", shelfLife: "ops.ingredientShelfLifeDays",
                    packQty: "ops.packQtyMilli" }[k]) ? "مضبوطة" : "لسه مش مضبوطة"}
                </div>
              </div>
              <input value={ops[k]} placeholder={ph}
                onChange={(e) => setOps({ ...ops, [k]: e.target.value })}
                inputMode="decimal" aria-label={label} className={edgeInput} />
            </div>
          ))}
          </div>
          <button onClick={saveOps} disabled={pending}
            className="h-[60px] rounded-[18px] bg-panel2 text-accent text-[19px] font-bold hover:bg-pinksoft disabled:opacity-45 shrink-0">
            احفظ إعدادات التشغيل
          </button>
        </div>
      </Panel>
      )}

      {tab === "privacy" && (
      <Panel className="min-h-0">
        <PanelTitle title="الخصوصية والتدقيق" />
        <div className="px-5 sm:px-7 pb-6 flex flex-col gap-3">
          <div className="flex flex-col min-[560px]:flex-row min-[560px]:items-center gap-3 min-[560px]:gap-5 rounded-[22px] bg-panel2 px-5 sm:px-6 py-4 shrink-0">
            <div className="flex-1 min-w-0">
              <div className="text-[22px] font-bold leading-snug">أرقام عملاء التورت</div>
              <div className="text-[16px] text-grey mt-1">المسح بعد التسليم <b className="text-ink">{ar(180)} يوم</b> · الطلب نفسه بيبقى للحسابات · اللي بيتمسح الرقم بس + تدقيق</div>
            </div>
            <button disabled={pending} onClick={() => setGate({ title: "مسح أرقام العملاء القديمة",
              action: "settings",
              exec: (token) => run(() => anonymizeOldPhonesAction(180, token)) })}
              className="h-[56px] px-6 rounded-[16px] bg-panel text-accent text-[18px] font-bold whitespace-nowrap shrink-0 w-full min-[560px]:w-auto hover:bg-pinksoft disabled:opacity-45">
              نفّذ المسح
            </button>
          </div>
          <div className="flex flex-col min-[560px]:flex-row min-[560px]:items-center gap-3 min-[560px]:gap-5 rounded-[22px] bg-panel2 px-5 sm:px-6 py-4 shrink-0">
            <div className="flex-1 min-w-0">
              <div className="text-[22px] font-bold leading-snug">كثافة اللمس</div>
              <div className="text-[16px] text-grey mt-1">الوضع <b className="text-ink">{touch ? "لمس — أزرار أكبر" : "تشغيل — كثافة عادية"}</b> · بيتحفظ على الجهاز ده</div>
            </div>
            <button role="switch" aria-checked={touch} onClick={toggleTouch}
              className="h-[56px] px-6 rounded-[16px] bg-panel text-accent text-[18px] font-bold whitespace-nowrap shrink-0 w-full min-[560px]:w-auto hover:bg-pinksoft">
              {touch ? "شغّالة" : "شغّلها"}
            </button>
          </div>
          <div className="flex items-center gap-3 sm:gap-5 rounded-[22px] bg-panel2 px-4 sm:px-6 py-4 shrink-0">
            <div className="flex-1 min-w-0">
              <div className="text-[22px] font-bold leading-snug">سجل التدقيق</div>
              <div className="text-[16px] text-grey mt-1">{ar(data.audit[0]?.seq ?? 0)} حدث · مربوط بسلسلة · {data.demoData ? "بيانات تجريبية للعرض — الأسعار الحقيقية لسه ما اتسجلتش" : "تشغيل حقيقي — دي بيانات المحل الفعلية"}</div>
            </div>
            <div className="text-end shrink-0">
              <div className="text-[15px] text-grey">حد الهالك</div>
              <div className="text-[26px] font-bold text-accent whitespace-nowrap leading-none mt-1">{pct(data.wasteLimitBps / 100)}</div>
            </div>
          </div>

          {data.deadLetters.length > 0 && (<>
          <h3 className="text-[22px] font-bold leading-snug pt-3">فواتير أوفلاين مستنية مراجعة</h3>
          {data.deadLetters.map((d) => (
            <div key={d.id} className="rounded-[18px] bg-panel2 px-6 py-5 shrink-0">
              <div data-no-i18n className="text-[19px] font-semibold leading-snug">{d.error}</div>
              <div className="text-[17px] text-grey mt-2 leading-relaxed">
                <span data-no-i18n>{d.userName}{d.branchName ? ` · ${d.branchName}` : ""}</span> · {egp(d.totalPiasters)} · محاولات {ar(d.attempts)}
              </div>
              <div className="flex flex-wrap gap-3 mt-4">
                <button disabled={pending} onClick={() => setGate({ title: "إعادة فاتورة أوفلاين مرفوضة",
                  action: "deadletter-review", binding: { entityId: d.id },
                  exec: (token) => run(() => deadLetterRetryAction(d.id, token)) })}
                  className="h-[52px] px-6 rounded-[14px] bg-accent text-onaccent text-[17px] font-bold disabled:opacity-45">حاول تاني</button>
                <button disabled={pending} onClick={() => setGate({ title: "استبعاد فاتورة أوفلاين مرفوضة",
                  action: "deadletter-review", binding: { entityId: d.id },
                  exec: (token) => run(() => deadLetterDiscardAction(d.id, token)) })}
                  className="h-[52px] px-6 rounded-[14px] bg-panel text-accent text-[17px] font-bold disabled:opacity-45">استبعدها</button>
              </div>
            </div>
          ))}
          </>)}

          <details className="rounded-[20px] bg-panel2 px-5 sm:px-6 py-2">
            <summary className="min-h-[52px] flex items-center cursor-pointer list-none text-[19px] font-bold">
              آخر أحداث التدقيق · {ar(Math.min(10, data.audit.length))}</summary>
            <div className="flex flex-col gap-3 pb-5 pt-2">
              <ShowMore initial={5}>{data.audit.slice(0, 10).map((a) => (
                <div key={a.seq} className="flex items-center gap-3 sm:gap-5 rounded-[18px] bg-panel px-4 sm:px-5 py-4">
                  <div className="flex-1 min-w-0">
                    <div data-no-i18n className="text-[18px] font-semibold leading-snug">{a.summary}</div>
                    <div className="text-[16px] text-grey mt-1">{new Date(a.createdAt).toLocaleDateString(locale === "en" ? "en-GB" : "ar-EG")}</div>
                  </div>
                  <div className="text-[18px] font-bold text-grey whitespace-nowrap shrink-0">#{ar(a.seq)}</div>
                </div>
              ))}</ShowMore>
              {data.audit.length === 0 && (
                <div className="rounded-[18px] bg-panel px-6 py-5 text-[18px] text-grey">لسه مفيش أحداث تدقيق.</div>
              )}
            </div>
          </details>
          <p className="text-[17px] text-grey">المالك <b className="text-ink">كل حاجة</b> · المدير <b className="text-ink">اعتماد</b> · المصنع <b className="text-ink">إنتاج</b> · الكاشير <b className="text-ink">بيع بحدوده</b></p>
        </div>
      </Panel>
      )}
    {gate && <PinGate title={gate.title} action={gate.action} binding={gate.binding}
      onClose={() => setGate(null)}
      onToken={(token) => { const g = gate; setGate(null); g.exec(token); }} />}
    </div>
  );
}

/** أسعار الأصناف — صفحة الأصناف والأسعار المستقلة (ثورة ٦٩).
 *  قائمة واسعة: كل صنف صف كبير بسعره الحالي وحقل السعر الجديد،
 *  حفظ واحد ببوابة رقم سري زي ما كان. */
export function PricesPanel({ data, notify }: { data: Snapshot; notify: Notify }) {
  const [priceEdits, setPriceEdits] = useState<Record<string, string>>({});
  const [gate, setGate] = useState<null | { title: string; action: string;
    binding?: { entityId?: string; amountPiasters?: number; payloadHash?: string };
    exec: (token: string) => void }>(null);
  const { pending, run } = useAction(notify);
  const dirty = Object.values(priceEdits).filter(Boolean).length;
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
    <Panel>
      <PanelTitle title="أسعار الأصناف" />
      <div className="px-5 sm:px-7 pb-6 grid grid-cols-1 lg:grid-cols-2 gap-3 items-stretch">
        <ShowMore initial={12}>{data.products.filter((p) => p.active).map((p) => (
          <div key={p.id} className="flex items-center gap-4 rounded-[22px] bg-panel2 px-5 sm:px-6 py-4 h-full">
            <div className="flex-1 min-w-0">
              <div className="text-[22px] font-bold leading-snug">{p.name}</div>
              <div className="text-[16px] font-semibold text-accent mt-1">لكل {unitLabel(p.sellBy)} · الحالي {egp(p.pricePiasters)} ج</div>
            </div>
            <input value={priceEdits[p.id] ?? ""} placeholder={ar(p.pricePiasters / 100)}
              onChange={(e) => setPriceEdits({ ...priceEdits, [p.id]: e.target.value })}
              inputMode="decimal" aria-label={`سعر ${p.name} الجديد (ج)`} className={edgeInput} />
          </div>
        ))}</ShowMore>
      </div>
      <div className="px-5 sm:px-7 pb-6">
        {dirty > 0 && (
          <p className="text-[17px] text-grey mb-4">تعديلات مستنية <b className="text-ink">{ar(dirty)}</b> · الحفظ كله مع بعض بضغطة واحدة</p>
        )}
        <button onClick={save} disabled={pending || dirty === 0}
          className="w-full h-[68px] rounded-[18px] bg-accent text-onaccent text-[22px] font-bold ds-press hover:bg-accentlight disabled:hover:bg-accent disabled:opacity-45 disabled:shadow-none">
          {pending ? "بيحفظ…" : "احفظ الأسعار"}
        </button>
      </div>
      {gate && <PinGate title={gate.title} action={gate.action} binding={gate.binding}
        onClose={() => setGate(null)}
        onToken={(token) => { const g = gate; setGate(null); g.exec(token); }} />}
    </Panel>
  );
}
