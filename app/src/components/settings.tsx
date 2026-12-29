"use client";
/** الإعدادات والمستخدمون — مخطط ١٥: ٣ ألواح: مستخدمون وصلاحيات صفوف
 *  كبيرة (المالك مارون)، أسعار وأهداف بحفظ واحد، وخصوصية وتدقيق. */
import { useState } from "react";
import { useI18n } from "@/lib/i18n";
import type { Snapshot } from "@/lib/types";
import { ar, egp, parseNum, pct, unitLabel } from "@/lib/format";
import { Panel } from "./shared";
import {
  branchTargetAction, productPriceAction, settingAction,
  userCreateAction, userResetPinAction, userToggleAction, anonymizeOldPhonesAction,
  deadLetterRetryAction, deadLetterDiscardAction,
} from "@/app/actions";
import { useAction, type Notify } from "./use-action";
import Catalog from "./catalog";
import { ROLE_LABEL, ROLES, canManageUser, type Role } from "@/lib/domain/core";

const bigInput = "w-full h-[64px] bg-panel2 rounded-[18px] px-6 text-[20px] font-medium outline-none focus:ring-[3px] focus:ring-accentlight/40 placeholder:text-faint";
const edgeInput = "w-[150px] h-[60px] bg-panel rounded-[16px] px-4 text-center text-[22px] font-bold outline-none focus:ring-[3px] focus:ring-accentlight/40 placeholder:text-faint shrink-0";
function BigField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="block text-[17px] text-grey mb-2">{label}</span>
      {children}
    </label>
  );
}
function PanelTitle({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="px-8 pt-7 pb-5 shrink-0">
      <h2 className="text-[28px] font-bold leading-snug">{title}</h2>
      <div className="text-[17px] text-grey mt-2">{sub}</div>
    </div>
  );
}

export default function Settings({ data, notify }: { data: Snapshot; notify: Notify }) {
  const { locale } = useI18n();
  const [userForm, setUserForm] = useState(false);
  const [name, setName] = useState("");
  const [role, setRole] = useState("CASHIER");
  const [branchId, setBranchId] = useState("");
  const [pin, setPin] = useState("");
  const [wasteLimit, setWasteLimit] = useState(ar(data.wasteLimitBps / 100));
  const [priceEdits, setPriceEdits] = useState<Record<string, string>>({});
  const [targetEdits, setTargetEdits] = useState<Record<string, string>>({});
  const [editId, setEditId] = useState<string | null>(null);
  const [resetPin, setResetPin] = useState("");
  const { pending, run } = useAction(notify);

  const isOwner = data.user.role === "OWNER";
  const users = [...data.users].sort((a, b) =>
    Number(b.role === "OWNER") - Number(a.role === "OWNER") ||
    Number(b.active) - Number(a.active));
  const ownerId = users.find((u) => u.role === "OWNER")?.id;
  const shops = data.branches.filter((b) => b.kind === "SHOP");
  const wasteDirty = Math.round(parseNum(wasteLimit) * 100) !== data.wasteLimitBps;
  const pricesDirty = Object.values(priceEdits).some(Boolean) ||
    Object.values(targetEdits).some(Boolean) || wasteDirty;

  const savePrices = () => run(async () => {
    for (const p of data.products) {
      if (!priceEdits[p.id]) continue;
      const r = await productPriceAction(p.id, Math.round(parseNum(priceEdits[p.id]) * 100));
      if (!r.ok) return r;
    }
    for (const b of shops) {
      if (!targetEdits[b.id]) continue;
      const r = await branchTargetAction(b.id, Math.round(parseNum(targetEdits[b.id]) * 100));
      if (!r.ok) return r;
    }
    if (wasteDirty) {
      const r = await settingAction("wasteLimitBps", String(Math.round(parseNum(wasteLimit) * 100)));
      if (!r.ok) return r;
    }
    return { ok: true as const, message: "اتحفظت الأسعار والأهداف" };
  }, () => { setPriceEdits({}); setTargetEdits({}); });

  return (
    <div className="flex-1 min-h-0 overflow-y-auto scroll-thin pe-1">
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 xl:min-h-[calc(100vh-220px)]">
      <Panel className="min-h-0">
        <PanelTitle title="المستخدمون والصلاحيات"
          sub={`${ar(data.users.filter((u) => u.active).length)} نشط — ${isOwner ? "كل دور بحدوده باين" : "إنت تدير الكاشير والمصنع، والمالك والمديرين من المالك"}`} />
        <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-8 flex flex-col gap-4">
          {users.map((u) => {
            const hero = u.id === ownerId;
            const editing = editId === u.id;
            return (
              <div key={u.id}
                className={`rounded-[22px] px-7 py-6 shrink-0 ${hero ? "bg-accent text-onaccent shadow-[0_4px_16px_rgb(62_18_32/.28)]" : "bg-panel2"}`}>
                <div className="flex items-center gap-5">
                  <div className="flex-1 min-w-0">
                    <div className="text-[23px] font-bold leading-snug">
                      {hero ? ROLE_LABEL.OWNER : `${u.name} · ${ROLE_LABEL[u.role as Role] ?? u.role}`}
                    </div>
                    <div className={`text-[17px] mt-2 leading-relaxed ${hero ? "text-onaccent/80" : u.active ? "text-grey" : "text-danger font-semibold"}`}>
                      {hero ? `${u.name} · كل حاجة` : u.branchName ?? "كل الفروع"} · {u.active ? "نشط" : "موقوف"}
                      {u.mustChangePin ? " · رقم مؤقت" : ""}
                    </div>
                  </div>
                  {canManageUser(data.user.role, u.role) ? (
                  <button disabled={pending} onClick={() => { setEditId(editing ? null : u.id); setResetPin(""); }}
                    className={`h-[56px] px-7 rounded-[16px] text-[18px] font-bold whitespace-nowrap shrink-0 disabled:opacity-45 ${hero ? "bg-panel text-accent shadow-[0_2px_8px_rgb(62_18_32/.25)]" : "bg-panel text-accent hover:bg-pinksoft"}`}>
                    {editing ? "اقفل" : "عدّل"}
                  </button>
                  ) : (
                  <span className="h-[56px] px-6 rounded-[16px] bg-panel/60 text-grey text-[17px] font-bold inline-flex items-center shrink-0">من المالك</span>
                  )}
                </div>
                {editing && (
                  <div className="mt-5 flex flex-col gap-4">
                    <div className="flex items-end gap-3">
                      <div className="flex-1">
                        <BigField label="رقم مؤقت جديد">
                          <input value={resetPin} onChange={(e) => setResetPin(e.target.value)} inputMode="numeric"
                            placeholder="٤-٨ أرقام (المالك والمدير ٦+)" autoFocus
                            className={hero ? "w-full h-[60px] bg-panel text-ink rounded-[16px] px-5 text-[19px] font-medium outline-none placeholder:text-faint" : "w-full h-[60px] bg-panel rounded-[16px] px-5 text-[19px] font-medium outline-none placeholder:text-faint"} />
                        </BigField>
                      </div>
                      <button disabled={pending || resetPin.length < 4}
                        onClick={() => run(() => userResetPinAction(u.id, resetPin), () => { setEditId(null); setResetPin(""); })}
                        className={`h-[60px] px-6 rounded-[16px] text-[18px] font-bold whitespace-nowrap disabled:opacity-45 ${hero ? "bg-panel text-accent" : "bg-pinksoft text-accent hover:bg-panel"}`}>
                        {pending ? "بيصفّر…" : "تصفير الرقم"}
                      </button>
                    </div>
                    <button disabled={pending}
                      onClick={() => run(() => userToggleAction(u.id, !u.active), () => setEditId(null))}
                      className={`h-[56px] rounded-[16px] text-[18px] font-bold disabled:opacity-45 ${hero ? "bg-onaccent/15 text-onaccent" : u.active ? "bg-panel text-danger" : "bg-panel text-accent"}`}>
                      {u.active ? "إيقاف المستخدم" : "تفعيل المستخدم"}
                    </button>
                  </div>
                )}
              </div>
            );
          })}

          <h3 className="text-[22px] font-bold leading-snug pt-3">الصلاحيات حسب الدور</h3>
          {ROLES.map((r) => {
            const n = data.users.filter((u) => u.role === r && u.active).length;
            return (
              <div key={r} className="flex items-center gap-5 rounded-[18px] bg-panel2 px-6 py-5 shrink-0">
                <div className="flex-1 text-[20px] font-semibold">{ROLE_LABEL[r]}</div>
                <div className="text-[22px] font-bold text-accent whitespace-nowrap shrink-0">{ar(n)} نشط</div>
              </div>
            );
          })}
        </div>
        <div className="shrink-0 px-8 py-6">
          {userForm ? (
            <div className="flex flex-col gap-4">
              <BigField label="الاسم">
                <input value={name} onChange={(e) => setName(e.target.value)} className={bigInput} placeholder="اسم الموظف" />
              </BigField>
              <div className="grid grid-cols-2">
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
                <input value={pin} onChange={(e) => setPin(e.target.value)} inputMode="numeric" placeholder="٤-٨ أرقام (المالك والمدير ٦+)" className={bigInput} />
              </BigField>
              <div className="grid grid-cols-2">
                <button disabled={pending || !name || pin.length < 4}
                  onClick={() => run(
                    () => userCreateAction({ name, role, branchId: branchId || undefined, pin }),
                    () => { setUserForm(false); setName(""); setPin(""); },
                  )}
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
            <button onClick={() => setUserForm(true)}
              className="w-full h-[64px] rounded-[18px] bg-panel2 text-ink text-[20px] font-bold hover:bg-pinksoft">
              + مستخدم جديد
            </button>
          )}
        </div>
      </Panel>

      <Panel className="min-h-0">
        <PanelTitle title="أسعار الأصناف وأهداف الفروع" sub="أسعار وأهداف في مكان واحد" />
        <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-8 flex flex-col gap-4">
          {data.products.map((p) => (
            <div key={p.id} className="flex items-center gap-5 rounded-[22px] bg-panel2 px-7 py-6 shrink-0">
              <div className="flex-1 min-w-0">
                <div className="text-[23px] font-bold leading-snug">{p.name}</div>
                <div className="text-[17px] text-grey mt-2">لكل {unitLabel(p.sellBy)} · الحالي {egp(p.pricePiasters)} ج</div>
              </div>
              <input value={priceEdits[p.id] ?? ""} placeholder={ar(p.pricePiasters / 100)}
                onChange={(e) => setPriceEdits({ ...priceEdits, [p.id]: e.target.value })}
                inputMode="decimal" aria-label={`سعر ${p.name} الجديد (ج)`} className={edgeInput} />
            </div>
          ))}
          <h3 className="text-[22px] font-bold leading-snug pt-3">أهداف الفروع وحد الهالك</h3>
          {shops.map((b) => (
            <div key={b.id} className="flex items-center gap-5 rounded-[22px] bg-panel2 px-7 py-6 shrink-0">
              <div className="flex-1 min-w-0">
                <div className="text-[23px] font-bold leading-snug">هدف {b.name}</div>
                <div className="text-[17px] text-grey mt-2">في اليوم · الحالي {egp(b.targetPiasters)} ج</div>
              </div>
              <input value={targetEdits[b.id] ?? ""} placeholder={ar(b.targetPiasters / 100)}
                onChange={(e) => setTargetEdits({ ...targetEdits, [b.id]: e.target.value })}
                inputMode="decimal" aria-label={`هدف ${b.name} الجديد (ج)`} className={edgeInput} />
            </div>
          ))}
          <div className="flex items-center gap-5 rounded-[22px] bg-panel2 px-7 py-6 shrink-0">
            <div className="flex-1 min-w-0">
              <div className="text-[23px] font-bold leading-snug">حد الهالك</div>
              <div className="text-[17px] text-grey mt-2">الحالي {pct(data.wasteLimitBps / 100)} — فوقه بيتنبّه المالك</div>
            </div>
            <input value={wasteLimit} onChange={(e) => setWasteLimit(e.target.value)}
              inputMode="decimal" aria-label="حد الهالك (٪)" className={edgeInput} />
          </div>
        </div>
        <div className="shrink-0 px-8 py-6">
          <button onClick={savePrices} disabled={pending || !pricesDirty}
            className="w-full h-[68px] rounded-[18px] bg-accent text-onaccent text-[21px] font-bold shadow-[0_3px_0_rgb(62_18_32)] hover:bg-accentlight disabled:opacity-45 disabled:shadow-none">
            {pending ? "بيحفظ…" : "احفظ الأسعار والأهداف"}
          </button>
        </div>
      </Panel>

      <Panel className="min-h-0">
        <PanelTitle title="الخصوصية والتدقيق" sub="خصوصية وتدقيق بصراحة" />
        <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-8 pb-7 flex flex-col gap-4">
          <div className="flex items-center gap-5 rounded-[22px] bg-panel2 px-7 py-6 shrink-0">
            <div className="flex-1 min-w-0">
              <div className="text-[23px] font-bold leading-snug">أرقام عملاء التورت</div>
              <div className="text-[17px] text-grey mt-2 leading-relaxed">
                بتتمسح بعد {ar(180)} يوم من التسليم — الطلب نفسه بيبقى للحسابات، الرقم بس بيتمسح وبيتسجل في التدقيق
              </div>
            </div>
            <button disabled={pending} onClick={() => run(() => anonymizeOldPhonesAction(180))}
              className="h-[56px] px-6 rounded-[16px] bg-panel text-accent text-[18px] font-bold whitespace-nowrap shrink-0 hover:bg-pinksoft disabled:opacity-45">
              نفّذ المسح
            </button>
          </div>
          <div className="flex items-center gap-5 rounded-[22px] bg-panel2 px-7 py-6 shrink-0">
            <div className="flex-1 min-w-0">
              <div className="text-[23px] font-bold leading-snug">سجل التدقيق</div>
              <div className="text-[17px] text-grey mt-2">{ar(data.audit[0]?.seq ?? 0)} حدث · مربوط بسلسلة · حد الهالك على الطرف</div>
            </div>
            <div className="text-[28px] font-bold text-accent whitespace-nowrap shrink-0">{pct(data.wasteLimitBps / 100)}</div>
          </div>
          <div className="rounded-[22px] bg-panel2 px-7 py-6 shrink-0">
            <div className="text-[23px] font-bold leading-snug">
              {data.demoData ? "بيانات تجريبية للعرض" : "تشغيل حقيقي"}
            </div>
            <div className="text-[17px] text-grey mt-2 leading-relaxed">
              {data.demoData ? "الأسعار الحقيقية لسه ما اتسجلتش" : "دي بيانات المحل الفعلية"}
            </div>
          </div>

          {data.deadLetters.length > 0 && (<>
          <h3 className="text-[22px] font-bold leading-snug pt-3">فواتير أوفلاين مستنية مراجعة</h3>
          {data.deadLetters.map((d) => (
            <div key={d.id} className="rounded-[18px] bg-panel2 px-6 py-5 shrink-0">
              <div className="text-[19px] font-semibold leading-snug">{d.error}</div>
              <div className="text-[17px] text-grey mt-2 leading-relaxed">
                {d.userName}{d.branchName ? ` · ${d.branchName}` : ""} · {egp(d.totalPiasters)} · محاولات {ar(d.attempts)}
              </div>
              <div className="flex gap-3 mt-4">
                <button disabled={pending} onClick={() => run(() => deadLetterRetryAction(d.id))}
                  className="h-[52px] px-6 rounded-[14px] bg-accent text-onaccent text-[17px] font-bold disabled:opacity-45">حاول تاني</button>
                <button disabled={pending} onClick={() => run(() => deadLetterDiscardAction(d.id))}
                  className="h-[52px] px-6 rounded-[14px] bg-panel text-accent text-[17px] font-bold disabled:opacity-45">استبعدها</button>
              </div>
            </div>
          ))}
          </>)}

          <h3 className="text-[22px] font-bold leading-snug pt-3">آخر أحداث التدقيق</h3>
          {data.audit.slice(0, 10).map((a) => (
            <div key={a.seq} className="flex items-center gap-5 rounded-[18px] bg-panel2 px-6 py-5 shrink-0">
              <div className="flex-1 min-w-0">
                <div className="text-[19px] font-semibold leading-snug">{a.summary}</div>
                <div className="text-[17px] text-grey mt-2">{new Date(a.createdAt).toLocaleDateString(locale === "en" ? "en-GB" : "ar-EG")}</div>
              </div>
              <div className="text-[19px] font-bold text-grey whitespace-nowrap shrink-0">#{ar(a.seq)}</div>
            </div>
          ))}
          {data.audit.length === 0 && (
            <div className="rounded-[18px] bg-panel2 px-6 py-5 text-[18px] text-grey">لسه مفيش أحداث تدقيق.</div>
          )}
          <p className="text-[17px] text-grey leading-relaxed px-2 pt-2">
            الصلاحيات حسب الدور: المالك كل حاجة، المدير اعتماد، المصنع إنتاج، الكاشير بيع بحدوده.
          </p>
        </div>
      </Panel>
    </div>
    <div className="mt-5 pb-2"><Catalog data={data} notify={notify} /></div>
    </div>
  );
}
