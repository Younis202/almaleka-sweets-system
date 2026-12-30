"use client";
/** طلبات التورت — مخطط ٠٩: طلبات حسب الحالة صفوف كبيرة (الأقرب مارون)،
 *  لوح طلب جديد بحقول كبيرة، ومربعات تحت. عربون التزام، والتسليم
 *  وقبض الباقي حقيقيين، والمتأخر بيتحسب من ميعاد الاستلام. */
import { useState } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, parseNum, formatLocale } from "@/lib/format";
import { Panel, PinGate, bigInput, bigInputPanel, useIdempotencyKey } from "./shared";
import { moneyOk, moneyOkOrEmpty, piastersOf } from "./money-input";
import { cakeAdvanceAction, cakeCancelAction, cakeCollectAction, cakeCreateAction } from "@/app/actions";
import { useAction, type Notify } from "./use-action";
import { cakeMoney, managerApprovalHash, roleCap } from "@/lib/domain/core";

const STATUS: Record<string, { label: string; action?: string }> = {
  NEW: { label: "جديد", action: "ابدأ التحضير" },
  PREP: { label: "بيتحضّر", action: "علّم جاهز" },
  READY: { label: "جاهز", action: "سلّم واقبض الباقي" },
  DELIVERED: { label: "اتسلّم" },
  CANCELLED: { label: "اتلغى" },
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

function BigField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="block text-[17px] text-grey mb-2">{label}</span>
      {children}
    </label>
  );
}

export default function Cakes({ data, branchId, notify }: {
  data: Snapshot; branchId: string; notify: Notify;
}) {
  const shops = data.branches.filter((b) => b.kind === "SHOP");
  const isFactory = data.user.role === "FACTORY"; // تحضير بس: لا إنشاء ولا قبض ولا فلوس زبون
  const isCashier = data.user.role === "CASHIER";
  const myBranch = data.branches.find((b) => b.id === data.user.branchId);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("الكل");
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
  const cancelKey = useIdempotencyKey();
  const [refundMethod, setRefundMethod] = useState("CASH");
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
  const heroId = shown.find(isOpen)?.id;
  const open = scoped.filter(isOpen);
  const deposits = open.reduce((a, c) => a + cakeMoney(c).depositLiabilityPiasters, 0);
  const balance = open.reduce((a, c) => a + cakeMoney(c).balancePiasters, 0);
  const late = scoped.filter(isLate).length;
  const branchName = isCashier ? (myBranch?.name ?? "") : branchId === "all" ? "كل الفروع" : data.branches.find((b) => b.id === branchId)?.name ?? "";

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

  return (
    <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-5">
      <Panel className="min-h-0">
        <div className="px-5 sm:px-8 pt-7 pb-5 shrink-0">
          <h2 className="text-[28px] font-bold leading-snug">الطلبات حسب الحالة</h2>
          <div className="text-[17px] font-semibold text-accentlight mt-2.5">{branchName}</div>
          <div className="flex flex-wrap gap-3 mt-5">
            {FILTERS.map((f) => (
              <button key={f} onClick={() => setFilter(f)} aria-pressed={filter === f}
                className={`h-[52px] px-6 rounded-full text-[18px] ${filter === f ? "bg-accent text-onaccent font-bold ds-elev-accent" : "bg-panel2 text-grey font-medium hover:text-ink"}`}>
                {FILTER_LABEL[f]}
                {!["الكل","DELIVERED","CANCELLED"].includes(f) && scoped.filter((c) => f === "LATE" ? isLate(c) : c.status === f).length > 0 && <span className={filter === f ? "text-onaccent/75" : "text-faint"}> {ar(scoped.filter((c) => f === "LATE" ? isLate(c) : c.status === f).length)}</span>}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-5 sm:px-8 flex flex-col gap-4">
          {shown.map((o) => {
            const st = STATUS[o.status] ?? STATUS.NEW;
            const lateRow = isLate(o);
            const hero = o.id === heroId;
            const { balancePiasters } = cakeMoney(o);
            return (
              <div key={o.id} className="shrink-0">
              <div
                className={`flex flex-col items-stretch gap-4 min-[560px]:flex-row min-[560px]:items-center min-[560px]:gap-5 rounded-[22px] px-5 min-[560px]:px-7 py-6 ${hero ? "bg-pinksoft ring-2 ring-accent/35" : "bg-panel2"}`}>
                <div className="flex-1 min-w-0">
                  <div className="text-[23px] font-bold leading-snug"><span data-no-i18n>{o.customerName}</span> — <span data-no-i18n>{o.description}</span></div>
                  <div className="facts compact in-row mt-4" style={{gridTemplateColumns:"repeat(auto-fit,minmax(min(145px,46%),1fr))"}}>
                    <div className="fact"><span>الحالة</span><b className={lateRow ? "text-danger" : ""}>{lateRow ? "متأخر" : st.label}</b></div>
                    <div className="fact"><span>التسليم</span><b>{pickupLabel(o.pickupAt)}</b></div>
                    <div className="fact"><span>الفرع</span><b>{o.branchName}</b></div>
                    {!isFactory && <div className="fact"><span>الباقي</span><b>{balancePiasters > 0 ? `${egp(balancePiasters)} ج` : "خالص"}</b></div>}
                    {!isFactory && <div className="fact"><span>العربون</span><b>{egp(o.depositPiasters)} ج</b></div>}
                    {!isFactory && <div className="fact"><span>الإجمالي</span><b>{egp(o.totalPiasters)} ج</b></div>}
                    {!isFactory && <div className="fact"><span>الموبايل</span><b dir="ltr" data-no-i18n>{o.customerPhone}</b></div>}
                    <div className="fact"><span>رقم الطلب</span><b>{ar(o.code)}</b></div>
                    {o.inscription && <div className="fact"><span>الكتابة بالحرف</span><b data-no-i18n>«{o.inscription}»</b></div>}
                    {o.status === "CANCELLED" && !isFactory && <div className="fact danger"><span>اترد للزبون</span><b>{egp(o.refundPiasters)} ج{o.cancelReason ? <> — <span data-no-i18n>{o.cancelReason}</span></> : ""}</b></div>}
                  </div>
                </div>
                {st.action && !(isFactory && o.status === "READY") ? (
                  <span className="flex flex-col gap-2.5 shrink-0">
                  <button disabled={pending}
                    onClick={() => { if (o.status === "READY") { collectKey.rotate(); setCollectId(o.id); } else setAdvanceId(o.id); }}
                    className={`h-[60px] px-7 rounded-[18px] text-[19px] font-bold whitespace-nowrap shrink-0 disabled:opacity-45 ${hero ? "bg-panel text-accent ds-elev-accent" : "bg-panel text-accent hover:bg-pinksoft"}`}>
                    {st.action}
                  </button>
                  {!isFactory && (
                  <button disabled={pending}
                    onClick={() => { setCancelId(cancelId === o.id ? null : o.id); setRefund(String(o.depositPiasters / 100)); setCancelReason(""); }}
                    className="min-h-[48px] px-6 rounded-[14px] text-[17px] font-bold bg-panel text-danger hover:bg-pinksoft">
                    إلغاء الطلب</button>)}
                  </span>
                ) : (
                  <div className="text-[20px] font-bold shrink-0 text-start min-[560px]:text-end min-[560px]:max-w-[180px] text-grey">
                    {isFactory && o.status === "READY" ? "جاهز — التسليم من الفرع" : st.label}
                  </div>
                )}
              </div>
              {cancelId === o.id && !isFactory && (
                <div className="mt-3 rounded-[22px] bg-pinksoft px-7 py-6">
                  <div className="text-[20px] font-bold">إلغاء {ar(o.code)} — العربون {egp(o.depositPiasters)} ج</div>
                  <div className="facts compact in-row mt-3"><div className="fact"><span>الرد</span><b>من الدرج + قيد وتدقيق</b></div><div className="fact"><span>المحتجَز</span><b>بيبقى إيراد</b></div></div>
                  <div className="grid grid-cols-1 sm:grid-cols-[200px_180px_1fr_auto] gap-4 mt-4 items-end">
                    <BigField label="هيترد للزبون (ج)">
                      <input value={refund} onChange={(e) => setRefund(e.target.value)} inputMode="numeric" className={`${bigInputPanel} text-[24px] font-bold`} />
                    </BigField>
                    <BigField label="طريقة الرد — نفس طريقة العربون">
                      <div className={`${bigInputPanel} flex items-center font-bold`} aria-label="طريقة الرد">
                        {{ CASH: "نقدي من الدرج", CARD: "فيزا", WALLET: "محفظة", BANK: "بنك / محفظة" }[o.depositMethod ?? "CASH"] ?? "نقدي من الدرج"}
                      </div>
                    </BigField>
                    <BigField label="سبب الإلغاء (إلزامي)">
                      <input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="الزبون غيّر رأيه…" className={bigInputPanel} />
                    </BigField>
                    <button disabled={pending || !cancelReason.trim() || !moneyOkOrEmpty(refund) || piastersOf(refund) > o.depositPiasters}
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
                      }}
                      className="h-[64px] px-8 rounded-[18px] bg-accent text-onaccent text-[19px] font-bold ds-press disabled:opacity-45 whitespace-nowrap">
                      أكّد الإلغاء والرد</button>
                  </div>
                </div>
              )}
              </div>
            );
          })}
          {shown.length === 0 && (
            <div className="rounded-[22px] bg-panel2 px-7 py-8 text-[18px] text-grey">
              مفيش طلبات في الحالة دي في {branchName} — سجّل طلب جديد من اللوح اللي جنبك.
            </div>
          )}
        </div>

        <div className="shrink-0 grid grid-cols-2 min-[560px]:grid-cols-3 gap-2.5 sm:gap-4 px-5 sm:px-8 py-4 sm:py-6">
          {(isFactory ? [
            { label: "طلبات مفتوحة", value: ar(open.length), sub: late ? `منهم ${ar(late)} متأخر` : "مفيش متأخر" },
            { label: "لسه للتحضير", value: ar(open.filter((o) => o.status === "NEW" || o.status === "PREP").length), sub: "جديد وبيتحضّر" },
            { label: "جاهز للاستلام", value: ar(open.filter((o) => o.status === "READY").length), sub: "التسليم من الفرع" },
          ] : [
            { label: "طلبات مفتوحة", value: ar(open.length), sub: late ? `منهم ${ar(late)} متأخر` : "مفيش متأخر" },
            { label: "عربون معانا (التزام)", value: `${egp(deposits)} ج`, sub: "مش مبيعات لسه" },
            { label: "باقي عند التسليم", value: `${egp(balance)} ج`, sub: "بيتقبض مع التسليم" },
          ]).map((t, i) => (
            <div key={t.label} className={`bg-panel2 rounded-[22px] px-4 sm:px-7 py-4 sm:py-6 min-w-0 ${i === 2 ? "col-span-2 min-[560px]:col-span-1" : ""}`}>
              <div className="text-[17px] text-grey">{t.label}</div>
              <div className="text-[clamp(19px,5vw,38px)] font-bold leading-tight mt-2 sm:mt-3 break-words">{t.value}</div>
              <div className="hidden sm:block text-[17px] text-grey mt-2">{t.sub}</div>
            </div>
          ))}
        </div>
      </Panel>

      {isFactory ? (
      <Panel className="min-h-0">
        <div className="px-5 sm:px-8 pt-7 pb-5 shrink-0">
          <h2 className="text-[28px] font-bold leading-snug">طابور التحضير</h2>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-5 sm:px-8 pb-7 flex flex-col gap-4">
          {open.filter((o) => o.status === "NEW" || o.status === "PREP")
            .sort((a, b) => new Date(a.pickupAt).getTime() - new Date(b.pickupAt).getTime())
            .map((o, i) => (
            <div key={o.id} className={`rounded-[22px] px-7 py-6 shrink-0 ${i === 0 ? "bg-pinksoft ring-2 ring-accent/35" : "bg-panel2"}`}>
              <div data-no-i18n className="text-[22px] font-bold leading-snug">{o.description}</div>
              <div className="facts compact in-row mt-4" style={{gridTemplateColumns:"repeat(auto-fit,minmax(min(145px,46%),1fr))"}}>
                <div className="fact"><span>الحالة</span><b>{o.status === "NEW" ? "جديد لسه ما بدأش" : "بيتحضّر"}</b></div>
                <div className="fact"><span>التسليم</span><b>{pickupLabel(o.pickupAt)}</b></div>
                <div className="fact"><span>الفرع</span><b>{o.branchName}</b></div>
                {o.inscription && <div className="fact"><span>الكتابة بالحرف</span><b data-no-i18n>«{o.inscription}»</b></div>}
              </div>
            </div>
          ))}
          {open.filter((o) => o.status === "NEW" || o.status === "PREP").length === 0 && (
            <div className="rounded-[22px] bg-panel2 px-7 py-8 text-[18px] text-grey">
              الطابور فاضي — مفيش تورت مستنية تحضير دلوقتي.
            </div>
          )}
        </div>
      </Panel>
      ) : (
      <Panel className="min-h-0">
        <div className="px-5 sm:px-8 pt-7 pb-5 shrink-0">
          <h2 className="text-[28px] font-bold leading-snug">طلب تورتة جديد</h2>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-5 sm:px-8 pb-7 flex flex-col gap-5">
          <BigField label="اسم العميل">
            <input value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} className={bigInput} placeholder="أم يوسف" />
          </BigField>
          <BigField label="الموبايل">
            <input value={form.customerPhone} onChange={(e) => setForm({ ...form, customerPhone: e.target.value })} className={bigInput} placeholder="٠١٠٠…" />
          </BigField>
          <BigField label="التورتة والحشو">
            <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={bigInput} placeholder="شوكولاتة وسط · حشو موس" />
          </BigField>
          <BigField label="الكتابة عليها بالحرف">
            <input value={form.inscription} onChange={(e) => setForm({ ...form, inscription: e.target.value })} className={bigInput} placeholder="كل سنة وانت طيب" />
          </BigField>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <BigField label="فرع الاستلام">
              <select value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })} disabled={isCashier} className={`${bigInput} cursor-pointer`}>
                {(isCashier && myBranch ? [myBranch] : shops).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </BigField>
            <BigField label="ميعاد الاستلام">
              <input type="datetime-local" lang={formatLocale() === "en" ? "en-GB" : "ar-EG"} dir="auto" value={form.pickupAt} onChange={(e) => setForm({ ...form, pickupAt: e.target.value })} className={bigInput} />
            </BigField>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <BigField label="الإجمالي (ج)">
              <input value={form.total} onChange={(e) => setForm({ ...form, total: e.target.value })} inputMode="numeric" className={`${bigInput} text-[26px] font-bold`} placeholder="٠" />
            </BigField>
            <BigField label="العربون (ج)">
              <input value={form.deposit} onChange={(e) => setForm({ ...form, deposit: e.target.value })} inputMode="numeric" className={`${bigInput} text-[26px] font-bold`} placeholder="٠" />
            </BigField>
          </div>
          <button onClick={submit} disabled={pending || !form.customerName || !form.pickupAt || !moneyOk(form.total) || piastersOf(form.total) <= 0 || !moneyOkOrEmpty(form.deposit) || piastersOf(form.deposit) > piastersOf(form.total)}
            className="h-[68px] rounded-[18px] bg-accent text-onaccent text-[21px] font-bold ds-press hover:bg-accentlight disabled:hover:bg-accent disabled:opacity-45 disabled:shadow-none shrink-0">
            {pending ? "بيسجّل…" : "سجّل الطلب"}
          </button>
        </div>
      </Panel>
      )}
  {gate && <PinGate title={gate.title} action={gate.action} manager={gate.manager}
      binding={gate.binding} onClose={() => setGate(null)}
      onToken={(tok) => { const g = gate; setGate(null); g.exec(tok); }} />}
  {advanceId && <PinGate title="تقديم طلب التورتة خطوة" action="cake-advance" binding={{ entityId: advanceId }}
      onClose={() => setAdvanceId(null)}
      onToken={(tok) => { const id = advanceId; setAdvanceId(null); run(() => cakeAdvanceAction(id, tok)); }} />}
  {collectId && <PinGate title="تسليم التورتة وقبض الباقي" action="cake-deliver" binding={{ entityId: collectId }}
      onClose={() => setCollectId(null)}
      onToken={(tok) => { const id = collectId; setCollectId(null); run(() => cakeCollectAction(id, tok, { idempotencyKey: collectKey.key }), () => collectKey.rotate()); }} />}
    </div>
  );
}
