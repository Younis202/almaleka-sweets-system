"use client";
/** المحاسبة والأجهزة — ٤ تابات: قيود (ميزان مراجعة + آخر القيود +
 *  تكاليف مستحقة) / موردون / أجهزة / فاتورة إلكترونية (بيانات التسجيل
 *  وطابور الإرسال والمستندات — مكانها الواحد هنا). جداول حقيقية،
 *  والبترولي للـprimary والخوخي للحالة بس. ETA بحالتها الصريحة من غير ادعاء تكامل. */
import { useEffect, useState, type ReactNode } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, formatLocale } from "@/lib/format";
import { PinGate, useIdempotencyKey } from "./shared";
import { Section, StatStrip, StatusBadge, DataTable, Tabs } from "./ui";
import { moneyOk, piastersOf } from "./money-input";
import { DEFAULT_DEVICES, connectSerialScale, escposReceipt } from "@/lib/domain/devices";
import { etaStatus } from "@/lib/domain/accounting";
import {
  conversionSettleAction, settingsBatchAction,
  etaQueueAction, etaRetryAction, etaRetryQueueAction,
} from "@/app/actions";
import { useAction, type Notify } from "./use-action";

const DEVICE_SUB: Record<string, string> = {
  scale: "على الميزان · USB تسلسلي — وبديله وزن يدوي",
  printer: "إيصال ٨٠ مم · الدرج بيفتح مع الكاش — وبديلها طباعة من المتصفح",
  drawer: "بيفتح بأمر مع الطباعة — وبديله الفتح اليدوي",
  barcode: "شغال في الكاشير على طول — وبديله البحث بالاسم",
};
const DEVICE_BTN: Record<string, string> = {
  scale: "وصّل الميزان", printer: "اختبر الطباعة", drawer: "اختبر الدرج",
};
type BadgeTone = "muted" | "danger" | "warn" | "success" | "info" | "accent";
const ETA_DOC: Record<string, { label: string; tone: BadgeTone }> = {
  QUEUED: { label: "في الطابور", tone: "warn" },
  READY: { label: "جاهزة", tone: "info" },
  SUBMITTED: { label: "اتبعتت", tone: "success" },
  FAILED: { label: "فشلت", tone: "danger" },
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="block text-sm font-semibold text-grey mb-1.5">{label}</span>
      {children}
    </label>
  );
}

type Tab = "journals" | "suppliers" | "devices" | "eta";

export default function Accounting({ data, notify }: { data: Snapshot; notify: Notify }) {
  const trial = data.accounting.trial;
  const debit = trial.reduce((a, r) => a + r.debitPiasters, 0);
  const credit = trial.reduce((a, r) => a + r.creditPiasters, 0);
  const balanced = debit === credit;
  const setting = (k: string) => data.settings.find((s) => s.key === k)?.value ?? "";
  const [taxId, setTaxId] = useState(setting("eta.taxId"));
  const [branchCode, setBranchCode] = useState(setting("eta.branchCode"));
  const [activityCode, setActivityCode] = useState(setting("eta.activityCode"));
  const [governate, setGovernate] = useState(setting("eta.governate"));
  const [regionCity, setRegionCity] = useState(setting("eta.regionCity"));
  const [cert, setCert] = useState(setting("eta.cert") === "1");
  const [itemCodes, setItemCodes] = useState(setting("eta.itemCodes") === "1");
  const [scaleQty, setScaleQty] = useState<number | null>(null);
  const { pending, run } = useAction(notify);
  const settleKey = useIdempotencyKey();
  const [gate, setGate] = useState<null | { title: string; action: string;
    binding?: { entityId?: string; amountPiasters?: number; payloadHash?: string };
    exec: (token: string) => void }>(null);
  const [settle, setSettle] = useState({ amount: "", method: "CASH", branchId: "" });
  const [tab, setTabState] = useState<Tab>("journals");
  const [journalsShown, setJournalsShown] = useState(15);
  const [docsShown, setDocsShown] = useState(15);
  const setTab = (t: Tab) => { setTabState(t); try { history.replaceState(null, "", `#accounting/${t}`); } catch {} };
  useEffect(() => {
    const fromHash = () => {
      const t = location.hash.split("/")[1] as Tab | undefined;
      if (t && ["journals", "suppliers", "devices", "eta"].includes(t)) setTabState(t);
    };
    fromHash(); window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);
  const eta = etaStatus({ taxId: taxId || null, branchCode: branchCode || null, activityCode: activityCode || null, certificateReady: cert, itemCodesRegistered: itemCodes });
  const etaDocs = data.growth.eta;
  const etaReady = Boolean(setting("eta.taxId") && setting("eta.branchCode")
    && setting("eta.activityCode") && setting("eta.cert") === "1"
    && setting("eta.itemCodes") === "1"
    && setting("eta.governate") && setting("eta.regionCity"));

  const suppliers = data.ops.supplierBalances;
  const supplierDue = suppliers.filter((s) => s.duePiasters > 0)
    .reduce((a, s) => a + s.duePiasters, 0);
  const supplierCredit = suppliers.filter((s) => s.duePiasters < 0)
    .reduce((a, s) => a - s.duePiasters, 0);
  const supplierInfo = (id: string) => data.suppliers.find((s) => s.id === id);

  const testPrinter = async () => {
    const nav = navigator as unknown as { usb?: { requestDevice(o: object): Promise<unknown> } };
    if (!nav.usb) { notify("المتصفح ده ما بيدعمش Web USB — Chrome أو Edge على جهاز الكاشير، والطباعة من المتصفح شغالة كبديل", true); return; }
    try { await nav.usb.requestDevice({ filters: [] }); notify("الطابعة اتعرفت — اختبار الطباعة العربية بيتم على الجهاز نفسه قبل التشغيل"); }
    catch { notify("ما اخترتش طابعة", true); }
  };
  const deviceAction = (kind: string) => {
    if (kind === "scale") return async () => {
      try { await connectSerialScale((q) => setScaleQty(q)); notify("الميزان اتوصل"); }
      catch (e) { notify(e instanceof Error ? e.message : "ما اتوصلش", true); }
    };
    if (kind === "printer") return testPrinter;
    return () => notify(`أمر فتح الدرج جاهز (${ar(escposReceipt([], true).length)} بايت) وبيتبعت مع الطباعة`);
  };

  return (
    <div className="flex flex-col gap-3">
      <Tabs value={tab} onChange={setTab} options={[
        { value: "journals", label: "القيود", count: data.accounting.journalCount || undefined },
        { value: "suppliers", label: "الموردون",
          count: suppliers.filter((s) => s.duePiasters > 0).length || undefined },
        { value: "devices", label: "الأجهزة" },
        { value: "eta", label: "الفاتورة الإلكترونية", count: etaDocs.failed || undefined },
      ]} />

      {tab === "journals" && (<>
        <StatStrip items={[
          { label: "الحالة", value: balanced ? "متوازن ✓" : "في فرق",
            tone: balanced ? "success" : "danger" },
          { label: "مدين", value: `${egp(debit)} ج` },
          { label: "دائن", value: `${egp(credit)} ج` },
          { label: "قيود مسجلة", value: ar(data.accounting.journalCount) },
        ]} />

        <Section title="ميزان المراجعة">
          <DataTable head={["الحساب", "مدين", "دائن", "الرصيد"]}
            empty={trial.length === 0 ? "لسه مفيش أرصدة — أول بيع هيعمل أول قيد." : undefined}>
            {trial.map((r) => {
              const side = r.debitPiasters >= r.creditPiasters ? "مدين" : "دائن";
              return (
                <tr key={r.account}>
                  <td className="font-semibold">{r.account}</td>
                  <td className="whitespace-nowrap">{r.debitPiasters ? `${egp(r.debitPiasters)} ج` : "—"}</td>
                  <td className="whitespace-nowrap">{r.creditPiasters ? `${egp(r.creditPiasters)} ج` : "—"}</td>
                  <td className="whitespace-nowrap">
                    <b>{egp(Math.abs(r.debitPiasters - r.creditPiasters))} ج</b>
                    <span className="text-sm text-grey"> {side}</span>
                  </td>
                </tr>
              );
            })}
          </DataTable>
        </Section>

        <Section title="آخر القيود"
          sub={`معروض آخر ${ar(Math.min(journalsShown, data.accounting.journals.length))} من ${ar(data.accounting.journals.length)}`}>
          <DataTable head={["القيد", "التاريخ", "الإجمالي"]}
            empty={data.accounting.journals.length === 0
              ? "لسه مفيش قيود — أول بيع هيعمل أول قيد." : undefined}>
            {data.accounting.journals.slice(0, journalsShown).map((j) => (
              <tr key={j.id}>
                <td><span data-no-i18n>{j.summary}</span></td>
                <td className="whitespace-nowrap text-grey">
                  {new Date(j.createdAt).toLocaleDateString(formatLocale() === "en" ? "en-GB" : "ar-EG")}
                </td>
                <td className="whitespace-nowrap"><b>{egp(j.totalPiasters)} ج</b></td>
              </tr>
            ))}
          </DataTable>
          {data.accounting.journals.length > journalsShown && (
            <button className="btn btn-quiet btn-sm mt-3"
              onClick={() => setJournalsShown((v) => v + 15)}>
              شوف الباقي — لسه {ar(data.accounting.journals.length - journalsShown)}
            </button>
          )}
        </Section>

        <Section title="تكاليف إنتاج مستحقة"
          sub="عمالة وتغليف ومصروفات من تشغيلات الإنتاج">
          <p className="text-sm text-grey">المستحق دلوقتي</p>
          <p className="text-2xl font-bold mb-4">{egp(data.conversionAccrualPiasters)} ج</p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <Field label="مبلغ السداد (ج)">
              <input value={settle.amount} inputMode="decimal" placeholder="٠" className="w-full"
                onChange={(e) => setSettle({ ...settle, amount: e.target.value })} />
            </Field>
            <Field label="طريقة السداد">
              <select value={settle.method} className="w-full"
                onChange={(e) => setSettle({ ...settle, method: e.target.value })}>
                <option value="CASH">نقدي من الدرج</option><option value="BANK">بنك / محفظة</option>
              </select>
            </Field>
            <Field label="الفرع">
              <select value={settle.branchId} className="w-full"
                onChange={(e) => setSettle({ ...settle, branchId: e.target.value })}>
                <option value="">من غير درج فرع</option>
                {data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </Field>
          </div>
          <button disabled={pending || !moneyOk(settle.amount) || piastersOf(settle.amount) <= 0 || piastersOf(settle.amount) > data.conversionAccrualPiasters || data.conversionAccrualPiasters <= 0}
            onClick={() => {
              const amountPiasters = piastersOf(settle.amount);
              setGate({ title: "سداد تكاليف إنتاج مستحقة", action: "expense",
                binding: { entityId: settle.branchId || undefined, amountPiasters },
                exec: (token) => run(() => conversionSettleAction({ amountPiasters,
                  method: settle.method, branchId: settle.branchId || undefined,
                  idempotencyKey: settleKey.key, stepUpToken: token }),
                  () => { settleKey.rotate(); setSettle({ ...settle, amount: "" }); }) });
            }}
            className="btn btn-primary mt-4">سدّد المستحق</button>
        </Section>
      </>)}

      {tab === "suppliers" && (<>
        <StatStrip items={[
          { label: "مستحق للموردين", value: `${egp(supplierDue)} ج`,
            tone: supplierDue > 0 ? "warn" : undefined },
          { label: "رصيد دائن لينا عندهم", value: `${egp(supplierCredit)} ج` },
          { label: "موردون ليهم حساب", value: ar(suppliers.length) },
        ]} />
        <Section title="أرصدة الموردين">
          <DataTable head={["المورد", "مشتريات", "اتدفع", "المستحق"]}
            empty={suppliers.length === 0 ? "مفيش أرصدة موردين لسه." : undefined}>
            {[...suppliers].sort((a, b) => b.duePiasters - a.duePiasters).map((s) => {
              const info = supplierInfo(s.supplierId);
              return (
                <tr key={s.supplierId}>
                  <td>
                    <span data-no-i18n className="font-semibold">{s.name}</span>
                    {(info?.phone || info?.active === false) && (
                      <span className="block text-sm text-grey">
                        {info?.phone && <b dir="ltr" data-no-i18n>{ar(info.phone)}</b>}
                        {info?.phone && info?.active === false ? " · " : ""}
                        {info?.active === false ? "مش نشط" : ""}
                      </span>
                    )}
                  </td>
                  <td className="whitespace-nowrap">{egp(s.purchasedPiasters)} ج</td>
                  <td className="whitespace-nowrap">{egp(s.paidPiasters)} ج</td>
                  <td className="whitespace-nowrap">
                    {s.duePiasters > 0
                      ? <b>{egp(s.duePiasters)} ج</b>
                      : s.duePiasters < 0
                        ? <StatusBadge tone="info">رصيد دائن {egp(-s.duePiasters)} ج</StatusBadge>
                        : <StatusBadge tone="success">خالص</StatusBadge>}
                  </td>
                </tr>
              );
            })}
          </DataTable>
        </Section>
      </>)}

      {tab === "devices" && (
        <Section title="الأجهزة"
          sub="من غير جهاز؟ كل حاجة ليها بديل يدوي، والشغل ما بيقفش · التوصيل الفعلي على جهاز المحل">
          <DataTable head={["الجهاز", "الوصف", "الحالة", ""]}>
            {DEFAULT_DEVICES.map((d) => (
              <tr key={d.kind}>
                <td className="font-semibold whitespace-nowrap">{d.label}</td>
                <td className="text-grey">
                  {DEVICE_SUB[d.kind] ?? "يدوي"}
                  {d.paperMm ? <> · الورق <b className="text-ink">{ar(d.paperMm)} مم</b></> : null}
                </td>
                <td>
                  <StatusBadge tone={d.enabled ? "success" : "warn"}>
                    {d.enabled ? "شغال" : "على التوصيل"}
                  </StatusBadge>
                </td>
                <td className="whitespace-nowrap">
                  {d.kind === "barcode"
                    ? <span className="text-sm font-semibold text-success">شغّال ✓</span>
                    : <button onClick={deviceAction(d.kind)} className="btn btn-ghost btn-sm">
                        {DEVICE_BTN[d.kind] ?? "وصّل واختبر"}
                      </button>}
                </td>
              </tr>
            ))}
          </DataTable>
          {scaleQty != null && (
            <p className="mt-4 font-bold">الميزان بيقرأ دلوقتي: {ar(scaleQty / 1000)} كجم</p>
          )}
        </Section>
      )}

      {tab === "eta" && (<>
        <StatStrip items={[
          { label: "الحالة", value: eta.status,
            tone: eta.status === "غير مهيأة" ? "warn" : "success" },
          { label: "في الطابور", value: ar(etaDocs.queued) },
          { label: "جاهزة للإرسال", value: ar(etaDocs.ready) },
          { label: "اتبعتت", value: ar(etaDocs.submitted) },
          { label: "فشلت", value: ar(etaDocs.failed),
            tone: etaDocs.failed > 0 ? "danger" : undefined },
        ]} />

        <Section title="مستندات الفاتورة الإلكترونية"
          sub={etaReady
            ? "البيانات كاملة — لسه محتاجة اختبار فعلي قبل أي إرسال"
            : "الإرسال للمصلحة واقف · الناقص بيانات التسجيل والشهادة · الطابور دلوقتي بيجهّز الفواتير بس · قبل الإرسال اختبار فعلي"}
          actions={<>
            <button disabled={pending} className="btn btn-primary btn-sm"
              onClick={() => setGate({ title: "تجهيز فواتير ETA", action: "eta",
                exec: (token) => run(() => etaQueueAction({ stepUpToken: token })) })}>
              {pending ? "بيجهّز…" : "ضيف فواتير النهاردة"}
            </button>
            {etaDocs.queued > 0 && (
              <button disabled={pending} className="btn btn-ghost btn-sm"
                onClick={() => setGate({ title: "إعادة تجهيز طابور ETA", action: "eta",
                  exec: (token) => run(() => etaRetryQueueAction(50, token)) })}>
                إعادة تجهيز الطابور
              </button>
            )}
          </>}>
          <DataTable head={["الفاتورة", "التاريخ", "الحالة", "الإجمالي", ""]}
            empty={etaDocs.documents.length === 0 ? "الطابور فاضي." : undefined}>
            {etaDocs.documents.slice(0, docsShown).map((d) => {
              const st = ETA_DOC[d.status] ?? { label: d.status, tone: "muted" as BadgeTone };
              return (
                <tr key={d.id}>
                  <td>
                    <span className="font-semibold">فاتورة <span dir="ltr">{ar(d.code)}</span></span>
                    {(d.status === "FAILED" || d.status === "QUEUED") && d.error && (
                      <span data-no-i18n className="block text-sm font-semibold text-danger">{d.error}</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap text-grey">
                    {new Date(d.createdAt).toLocaleDateString(formatLocale() === "en" ? "en-GB" : "ar-EG", { day: "numeric", month: "long" })}
                  </td>
                  <td><StatusBadge tone={st.tone}>{st.label}</StatusBadge></td>
                  <td className="whitespace-nowrap"><b>{egp(d.totalPiasters)} ج</b></td>
                  <td className="whitespace-nowrap">
                    {(d.status === "FAILED" || d.status === "QUEUED") && (
                      <button disabled={pending} className="btn btn-ghost btn-sm"
                        onClick={() => setGate({ title: "إعادة تجهيز مستند ETA", action: "eta",
                          binding: { entityId: d.id },
                          exec: (token) => run(() => etaRetryAction(d.id, { stepUpToken: token })) })}>
                        حاول تاني
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </DataTable>
          {etaDocs.documents.length > docsShown && (
            <button className="btn btn-quiet btn-sm mt-3"
              onClick={() => setDocsShown((v) => v + 15)}>
              شوف الباقي — لسه {ar(etaDocs.documents.length - docsShown)}
            </button>
          )}
        </Section>

        <Section title="بيانات التسجيل — ETA"
          sub={eta.status === "غير مهيأة"
            ? "لسه ما اتسجلتش — مش بنوعد بامتثال"
            : "البيانات كاملة — لسه محتاجة اختبار فعلي قبل أي إرسال"}>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            <Field label="رقم التسجيل الضريبي">
              <input value={taxId} placeholder="لسه ما اتسجلش" className="w-full"
                onChange={(e) => setTaxId(e.target.value)} />
            </Field>
            <Field label="كود الفرع">
              <input value={branchCode} placeholder="٠" className="w-full"
                onChange={(e) => setBranchCode(e.target.value)} />
            </Field>
            <Field label="كود النشاط">
              <input value={activityCode} placeholder="٠" className="w-full"
                onChange={(e) => setActivityCode(e.target.value)} />
            </Field>
            <Field label="محافظة المُصدر">
              <input value={governate} placeholder="من تسجيل المصلحة" className="w-full"
                onChange={(e) => setGovernate(e.target.value)} />
            </Field>
            <Field label="مدينة / منطقة المُصدر">
              <input value={regionCity} placeholder="من تسجيل المصلحة" className="w-full"
                onChange={(e) => setRegionCity(e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-4">
            <button role="switch" aria-checked={cert} onClick={() => setCert((v) => !v)}
              className="flex items-center gap-3 rounded-[3px] border border-hairline px-4 py-3 text-start min-h-0">
              <span className="flex-1 min-w-0">
                <span className="block font-semibold">الشهادة الرقمية</span>
                <span className="block text-sm text-grey">{cert ? "جاهزة ومتوصلة" : "لسه ما اتوصلتش"}</span>
              </span>
              <StatusBadge tone={cert ? "success" : "warn"}>{cert ? "جاهزة ✓" : "لسه"}</StatusBadge>
            </button>
            <button role="switch" aria-checked={itemCodes} onClick={() => setItemCodes((v) => !v)}
              className="flex items-center gap-3 rounded-[3px] border border-hairline px-4 py-3 text-start min-h-0">
              <span className="flex-1 min-w-0">
                <span className="block font-semibold">أكواد الأصناف EGS/GS1</span>
                <span className="block text-sm text-grey">{itemCodes ? "معتمدة على بوابة المصلحة" : "لسه ما اعتمدتش — الكود الداخلي مش GS1"}</span>
              </span>
              <StatusBadge tone={itemCodes ? "success" : "warn"}>{itemCodes ? "معتمدة ✓" : "لسه"}</StatusBadge>
            </button>
          </div>
          <button disabled={pending} className="btn btn-primary mt-4"
            onClick={() => {
              if (!taxId && !branchCode && !activityCode && !cert && !itemCodes) { notify("اكتب رقم التسجيل الضريبي الأول — مفيش حاجة تتحفظ", true); return; }
              if (taxId && !/^\d{9}$/.test(taxId)) { notify("رقم التسجيل الضريبي ٩ أرقام", true); return; }
              const entries = [["eta.taxId", taxId], ["eta.branchCode", branchCode],
                ["eta.activityCode", activityCode], ["eta.governate", governate],
                ["eta.regionCity", regionCity], ["eta.cert", cert ? "1" : "0"],
                ["eta.itemCodes", itemCodes ? "1" : "0"]]
                .map(([key, value]) => ({ key, value }));
              setGate({ title: "حفظ بيانات الفاتورة الإلكترونية", action: "settings",
                binding: { entityId: "eta-settings" },
                exec: (token) => run(() => settingsBatchAction(entries, token, "eta-settings")) });
            }}>
            احفظ
          </button>
          <p className="text-sm text-grey mt-3">الإرسال للمصلحة <b className="text-ink">بعد اكتمال البيانات</b> · قبل الإرسال <b className="text-ink">اختبار فعلي على جهاز المحل</b></p>
        </Section>
      </>)}

      {gate && <PinGate title={gate.title} action={gate.action} binding={gate.binding}
        onClose={() => setGate(null)}
        onToken={(token) => { const g = gate; setGate(null); g.exec(token); }} />}
    </div>
  );
}
