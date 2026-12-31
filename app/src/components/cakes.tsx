"use client";
/** طلبات التورت — هيكلة ٨٠: كل طلب صف واحد أساسي (الأقرب مارون)
 *  والتفاصيل توسعة، وطلب جديد جنبه. عربون التزام، والتسليم وقبض
 *  الباقي حقيقيين، والمتأخر بيتحسب من ميعاد الاستلام. */
import { useState } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, parseNum, formatLocale } from "@/lib/format";
import { Panel, PinGate, bigInput, bigInputPanel, useIdempotencyKey, BigField , ShowMore } from "./shared";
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
    <div className="flex-1 min-h-0 overflow-y-auto scroll-thin pe-1 grid grid-cols-1 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-5 items-start pb-2">
      <Panel className="px-5 sm:px-6 py-6">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h2 className="text-[26px] font-bold leading-snug">الطلبات حسب الحالة</h2>
          <span className="text-[16px] font-semibold text-accentlight">{branchName}</span>
        </div>
        <div className="flex flex-wrap gap-2.5 mt-4">
          {FILTERS.map((f) => (
            <button key={f} onClick={() => setFilter(f)} aria-pressed={filter === f}
              className={`h-[48px] px-5 rounded-full text-[16px] ${filter === f ? "bg-accent text-onaccent font-bold ds-elev-accent" : "bg-panel2 text-grey font-medium hover:text-ink"}`}>
              {FILTER_LABEL[f]}
              {!["الكل","DELIVERED","CANCELLED"].includes(f) && scoped.filter((c) => f === "LATE" ? isLate(c) : c.status === f).length > 0 && <span className={filter === f ? "text-onaccent/75" : "text-faint"}> {ar(scoped.filter((c) => f === "LATE" ? isLate(c) : c.status === f).length)}</span>}
            </button>
          ))}
        </div>

        {/* كل طلب صف واحد: اسم وحالة وميعاد وباقي وزرار — والباقي في التفاصيل */}
        <div className="mt-4 flex flex-col gap-2.5">
          <ShowMore initial={7}>{shown.map((o) => {
            const st = STATUS[o.status] ?? STATUS.NEW;
            const lateRow = isLate(o);
            const hero = o.id === heroId;
            const { balancePiasters } = cakeMoney(o);
            return (
              <div key={o.id} className={`rounded-[18px] px-4 sm:px-5 py-3.5 ${hero ? "bg-pinksoft ring-2 ring-accent/35" : "bg-panel2"}`}>
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
                  <div className="flex-1 min-w-0 basis-[260px]">
                    <div className="text-[20px] font-bold leading-snug"><span data-no-i18n>{o.customerName}</span> — <span data-no-i18n>{o.description}</span></div>
                    <div className="mt-1 text-[15px] font-semibold text-grey leading-relaxed">
                      <b className={lateRow ? "text-danger" : "text-ink"}>{lateRow ? "متأخر" : st.label}</b>
                      {" "}· التسليم <b className="text-ink">{pickupLabel(o.pickupAt)}</b>
                      {" "}· {o.branchName}
                      {!isFactory && <> · الباقي <b className="text-ink">{balancePiasters > 0 ? `${egp(balancePiasters)} ج` : "خالص"}</b></>}
                    </div>
                  </div>
                  {st.action && !(isFactory && o.status === "READY") ? (
                    <button disabled={pending}
                      onClick={() => { if (o.status === "READY") { collectKey.rotate(); setCollectId(o.id); } else setAdvanceId(o.id); }}
                      className={`min-h-[52px] px-6 rounded-[14px] text-[17px] font-bold whitespace-nowrap shrink-0 disabled:opacity-45 ${hero ? "bg-accent text-onaccent ds-press hover:bg-accentlight" : "bg-panel text-accent hover:bg-pinksoft"}`}>
                      {st.action}
                    </button>
                  ) : (
                    <span className="text-[16px] font-bold shrink-0 text-grey">
                      {isFactory && o.status === "READY" ? "جاهز — التسليم من الفرع" : st.label}
                    </span>
                  )}
                </div>
                <details className="group mt-2.5">
                  <summary className="inline-flex items-center min-h-[40px] px-4 rounded-full bg-panel text-accent text-[15px] font-bold cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                    التفاصيل
                  </summary>
                  <div className="mt-3 grid grid-cols-1 min-[560px]:grid-cols-2 gap-x-8 gap-y-1.5 text-[15px] font-semibold text-grey leading-relaxed">
                    {!isFactory && <span>العربون <b className="text-ink">{egp(o.depositPiasters)} ج</b></span>}
                    {!isFactory && <span>الإجمالي <b className="text-ink">{egp(o.totalPiasters)} ج</b></span>}
                    {!isFactory && <span>الموبايل <b className="text-ink" dir="ltr" data-no-i18n>{o.customerPhone}</b></span>}
                    <span>رقم الطلب <b className="text-ink">{ar(o.code)}</b></span>
                    {o.inscription && <span>الكتابة بالحرف <b className="text-ink" data-no-i18n>«{o.inscription}»</b></span>}
                    {o.status === "CANCELLED" && !isFactory && <span className="text-danger">اترد للزبون <b>{egp(o.refundPiasters)} ج{o.cancelReason ? <> — <span data-no-i18n>{o.cancelReason}</span></> : ""}</b></span>}
                  </div>
                  {st.action && !isFactory && (
                    <button disabled={pending}
                      onClick={() => { setCancelId(cancelId === o.id ? null : o.id); setRefund(String(o.depositPiasters / 100)); setCancelReason(""); }}
                      className="mt-3 min-h-[48px] px-5 rounded-[14px] text-[16px] font-bold bg-panel text-danger hover:bg-pinksoft">
                      إلغاء الطلب</button>)}
                </details>
              {cancelId === o.id && !isFactory && (
                <div className="mt-3 rounded-[18px] bg-pinksoft px-5 py-5">
                  <div className="text-[19px] font-bold">إلغاء {ar(o.code)} — العربون {egp(o.depositPiasters)} ج</div>
                  <p className="mt-1.5 text-[15px] font-semibold text-grey leading-relaxed">الرد <b className="text-ink">من الدرج + قيد وتدقيق</b> · المحتجَز <b className="text-ink">بيبقى إيراد</b></p>
                  <div className="grid grid-cols-1 sm:grid-cols-[200px_180px_1fr_auto] gap-3.5 mt-4 items-end">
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
                      className="h-[56px] px-7 rounded-[16px] bg-accent text-onaccent text-[18px] font-bold ds-press disabled:opacity-45 whitespace-nowrap">
                      أكّد الإلغاء والرد</button>
                  </div>
                </div>
              )}
              </div>
            );
          })}</ShowMore>
          {shown.length === 0 && (
            <div className="rounded-[18px] bg-panel2 px-5 py-6 text-[17px] text-grey leading-relaxed">
              مفيش طلبات في الحالة دي في {branchName} — سجّل طلب جديد من اللوح اللي جنبك.
            </div>
          )}
        </div>

        {/* ملخص الطلبات: ٣ كروت قد بعض على قد رقمها */}
        <div className="mt-5 grid grid-cols-3 gap-2.5">
          {(isFactory ? [
            { label: "طلبات مفتوحة", value: ar(open.length), sub: late ? `منهم ${ar(late)} متأخر` : "مفيش متأخر" },
            { label: "لسه للتحضير", value: ar(open.filter((o) => o.status === "NEW" || o.status === "PREP").length), sub: "جديد وبيتحضّر" },
            { label: "جاهز للاستلام", value: ar(open.filter((o) => o.status === "READY").length), sub: "التسليم من الفرع" },
          ] : [
            { label: "طلبات مفتوحة", value: ar(open.length), sub: late ? `منهم ${ar(late)} متأخر` : "مفيش متأخر" },
            { label: "عربون معانا (التزام)", value: `${egp(deposits)} ج`, sub: "مش مبيعات لسه" },
            { label: "باقي عند التسليم", value: `${egp(balance)} ج`, sub: "بيتقبض مع التسليم" },
          ]).map((t) => (
            <div key={t.label} className="bg-panel2 rounded-[18px] px-4 sm:px-5 py-4 min-w-0">
              <div className="text-[15px] text-grey font-semibold leading-snug">{t.label}</div>
              <div className="text-[clamp(19px,2.4vw,28px)] font-bold leading-none mt-1.5">{t.value}</div>
              <div className="text-[15px] text-grey mt-1.5 leading-snug">{t.sub}</div>
            </div>
          ))}
        </div>
      </Panel>

      {isFactory ? (
      <Panel className="px-5 sm:px-6 py-6">
        <h2 className="text-[26px] font-bold leading-snug">طابور التحضير</h2>
        <div className="mt-4 flex flex-col gap-2.5">
          {open.filter((o) => o.status === "NEW" || o.status === "PREP")
            .sort((a, b) => new Date(a.pickupAt).getTime() - new Date(b.pickupAt).getTime())
            .map((o, i) => (
            <div key={o.id} className={`rounded-[18px] px-4 sm:px-5 py-3.5 ${i === 0 ? "bg-pinksoft ring-2 ring-accent/35" : "bg-panel2"}`}>
              <div data-no-i18n className="text-[20px] font-bold leading-snug">{o.description}</div>
              <div className="mt-1 text-[15px] font-semibold text-grey leading-relaxed">
                <b className="text-ink">{o.status === "NEW" ? "جديد لسه ما بدأش" : "بيتحضّر"}</b>
                {" "}· التسليم <b className="text-ink">{pickupLabel(o.pickupAt)}</b>
                {" "}· {o.branchName}
                {o.inscription && <> · الكتابة بالحرف <b className="text-ink" data-no-i18n>«{o.inscription}»</b></>}
              </div>
            </div>
          ))}
          {open.filter((o) => o.status === "NEW" || o.status === "PREP").length === 0 && (
            <div className="rounded-[18px] bg-panel2 px-5 py-6 text-[17px] text-grey leading-relaxed">
              الطابور فاضي — مفيش تورت مستنية تحضير دلوقتي.
            </div>
          )}
        </div>
      </Panel>
      ) : (
      <Panel className="px-5 sm:px-6 py-6">
        <h2 className="text-[26px] font-bold leading-snug">طلب تورتة جديد</h2>
        <div className="mt-4 flex flex-col gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <BigField label="اسم العميل">
              <input value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} className={bigInput} placeholder="أم يوسف" />
            </BigField>
            <BigField label="الموبايل">
              <input value={form.customerPhone} onChange={(e) => setForm({ ...form, customerPhone: e.target.value })} className={bigInput} placeholder="٠١٠٠…" />
            </BigField>
          </div>
          <BigField label="التورتة والحشو">
            <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={bigInput} placeholder="شوكولاتة وسط · حشو موس" />
          </BigField>
          <BigField label="الكتابة عليها بالحرف">
            <input value={form.inscription} onChange={(e) => setForm({ ...form, inscription: e.target.value })} className={bigInput} placeholder="كل سنة وانت طيب" />
          </BigField>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <BigField label="فرع الاستلام">
              <select value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })} disabled={isCashier} className={`${bigInput} cursor-pointer`}>
                {(isCashier && myBranch ? [myBranch] : shops).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </BigField>
            <BigField label="ميعاد الاستلام">
              <input type="datetime-local" lang={formatLocale() === "en" ? "en-GB" : "ar-EG"} dir="auto" value={form.pickupAt} onChange={(e) => setForm({ ...form, pickupAt: e.target.value })} className={bigInput} />
            </BigField>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <BigField label="الإجمالي (ج)">
              <input value={form.total} onChange={(e) => setForm({ ...form, total: e.target.value })} inputMode="numeric" className={`${bigInput} text-[24px] font-bold`} placeholder="٠" />
            </BigField>
            <BigField label="العربون (ج)">
              <input value={form.deposit} onChange={(e) => setForm({ ...form, deposit: e.target.value })} inputMode="numeric" className={`${bigInput} text-[24px] font-bold`} placeholder="٠" />
            </BigField>
          </div>
          <button onClick={submit} disabled={pending || !form.customerName || !form.pickupAt || !moneyOk(form.total) || piastersOf(form.total) <= 0 || !moneyOkOrEmpty(form.deposit) || piastersOf(form.deposit) > piastersOf(form.total)}
            className="h-[60px] rounded-[16px] bg-accent text-onaccent text-[20px] font-bold ds-press hover:bg-accentlight disabled:hover:bg-accent disabled:opacity-45 disabled:shadow-none">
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
