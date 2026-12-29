"use client";
/** المحاسبة والأجهزة وETA — مخطط ١٤: ٣ ألواح: ميزان مراجعة صفوف كبيرة
 *  (متوازن مارون) وآخر القيود، ETA بحقول كبيرة وحفظ، وأجهزة صفوف
 *  بتوصيل وبديل يدوي. ETA بحالتها الصريحة من غير ادعاء تكامل. */
import { useState } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp } from "@/lib/format";
import { Panel } from "./shared";
import { DEFAULT_DEVICES, connectSerialScale, escposReceipt } from "@/lib/domain/devices";
import { etaStatus } from "@/lib/domain/accounting";
import { settingAction } from "@/app/actions";
import type { Notify } from "./use-action";

const bigInput = "w-full h-[64px] bg-panel2 rounded-[18px] px-6 text-[20px] font-medium outline-none focus:ring-[3px] focus:ring-accentlight/40 placeholder:text-faint";
function BigField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="block text-[17px] text-grey mb-2">{label}</span>
      {children}
    </label>
  );
}
function PanelTitle({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="px-8 pt-7 pb-5 shrink-0">
      <h2 className="text-[25px] font-bold leading-snug">{title}</h2>
      {sub && <div className="text-[17px] text-grey mt-2">{sub}</div>}
    </div>
  );
}

const DEVICE_SUB: Record<string, string> = {
  scale: "على الميزان · USB تسلسلي — وبديله وزن يدوي",
  printer: "إيصال ٨٠ مم · الدرج بيفتح مع الكاش — وبديلها طباعة من المتصفح",
  drawer: "بيفتح بأمر مع الطباعة — وبديله الفتح اليدوي",
  barcode: "شغال في الكاشير على طول — وبديله البحث بالاسم",
};
const DEVICE_BTN: Record<string, string> = {
  scale: "وصّل الميزان", printer: "اختبر الطباعة", drawer: "اختبر الدرج",
};

export default function Accounting({ data, notify }: { data: Snapshot; notify: Notify }) {
  const trial = data.accounting.trial;
  const debit = trial.reduce((a, r) => a + r.debitPiasters, 0);
  const credit = trial.reduce((a, r) => a + r.creditPiasters, 0);
  const balanced = debit === credit;
  const setting = (k: string) => data.settings.find((s) => s.key === k)?.value ?? "";
  const [taxId, setTaxId] = useState(setting("eta.taxId"));
  const [branchCode, setBranchCode] = useState(setting("eta.branchCode"));
  const [activityCode, setActivityCode] = useState(setting("eta.activityCode"));
  const [cert, setCert] = useState(setting("eta.cert") === "1");
  const [scaleQty, setScaleQty] = useState<number | null>(null);
  const eta = etaStatus({ taxId: taxId || null, branchCode: branchCode || null, activityCode: activityCode || null, certificateReady: cert });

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
    <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-3">
      <Panel className="min-h-0">
        <PanelTitle title="ميزان المراجعة" />
        <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-8 flex flex-col gap-4">
          <div className={`flex items-center gap-5 rounded-[22px] px-7 py-6 shrink-0 ${balanced ? "bg-accent text-onaccent shadow-[0_4px_16px_rgb(62_18_32/.28)]" : "bg-panel2"}`}>
            <div className="flex-1 min-w-0">
              <div className={`text-[23px] font-bold leading-snug ${balanced ? "" : "text-danger"}`}>
                {balanced ? "متوازن ✓" : "في فرق"}
              </div>
              <div className={`facts compact mt-4 ${balanced ? "on-accent" : "in-row"}`} style={{gridTemplateColumns:"repeat(auto-fit,minmax(130px,1fr))"}}>
                <div className="fact"><span>مدين</span><b>{egp(debit)} ج</b></div>
                <div className="fact"><span>دائن</span><b>{egp(credit)} ج</b></div>
                <div className="fact"><span>قيود مسجلة</span><b>{ar(data.accounting.journalCount)}</b></div>
                <div className="fact"><span>معروض تحت</span><b>آخر {ar(data.accounting.journals.length)}</b></div>
              </div>
            </div>
            <div className={`text-[30px] font-bold whitespace-nowrap shrink-0 ${balanced ? "" : "text-danger"}`}>{egp(debit)} ج</div>
          </div>
          {trial.map((r) => {
            const side = r.debitPiasters >= r.creditPiasters ? "مدين" : "دائن";
            return (
              <div key={r.account} className="flex items-center gap-5 rounded-[22px] bg-panel2 px-7 py-6 shrink-0">
                <div className="flex-1 min-w-0">
                  <div className="text-[23px] font-bold leading-snug">{r.account}</div>
                  <div className="text-[17px] text-grey mt-2 leading-relaxed">
                    رصيد {side}
                  </div>
                </div>
                <div className="text-[28px] font-bold text-accent whitespace-nowrap shrink-0">
                  {egp(Math.abs(r.debitPiasters - r.creditPiasters))} ج
                </div>
              </div>
            );
          })}
        </div>
        <div className="shrink-0 px-8 pt-5 pb-6">
          <h3 className="text-[22px] font-bold leading-snug">آخر القيود</h3>
          <div className="mt-4 max-h-[228px] overflow-y-auto scroll-thin flex flex-col gap-3">
            {data.accounting.journals.map((j) => (
              <div key={j.id} className="flex items-center gap-5 rounded-[18px] bg-panel2 px-6 py-5 shrink-0">
                <div className="flex-1 min-w-0">
                  <div className="text-[19px] font-semibold leading-snug">{j.summary}</div>
                  <div className="text-[17px] text-grey mt-2">{new Date(j.createdAt).toLocaleDateString("ar-EG")}</div>
                </div>
                <div className="text-[21px] font-bold whitespace-nowrap shrink-0">{egp(j.totalPiasters)} ج</div>
              </div>
            ))}
            {data.accounting.journals.length === 0 && (
              <div className="rounded-[18px] bg-panel2 px-6 py-5 text-[18px] text-grey">لسه مفيش قيود — أول بيع هيعمل أول قيد.</div>
            )}
          </div>
        </div>
      </Panel>

      <Panel className="min-h-0">
        <PanelTitle title="الفاتورة الإلكترونية — ETA" />
        <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-8 pb-7 flex flex-col gap-5">
          <div className="rounded-[22px] bg-panel2 px-7 py-6 shrink-0">
            <div className={`text-[26px] font-bold leading-snug ${eta.status === "غير مهيأة" ? "text-warn" : "text-accent"}`}>{eta.status}</div>
            <div className="text-[17px] text-grey mt-2 leading-relaxed">
              {eta.status === "غير مهيأة" ? "لسه ما اتسجلتش — مش بنوعد بامتثال" : "البيانات كاملة — لسه محتاجة اختبار فعلي قبل أي إرسال"}
            </div>
          </div>
          <BigField label="رقم التسجيل الضريبي">
            <input value={taxId} onChange={(e) => setTaxId(e.target.value)} className={bigInput} placeholder="لسه ما اتسجلش" />
          </BigField>
          <BigField label="كود الفرع">
            <input value={branchCode} onChange={(e) => setBranchCode(e.target.value)} className={bigInput} placeholder="—" />
          </BigField>
          <BigField label="كود النشاط">
            <input value={activityCode} onChange={(e) => setActivityCode(e.target.value)} className={bigInput} placeholder="—" />
          </BigField>
          <button role="switch" aria-checked={cert} onClick={() => setCert((v) => !v)}
            className="flex items-center gap-5 rounded-[22px] bg-panel2 px-7 py-6 text-start shrink-0 hover:bg-pinksoft">
            <span className="flex-1 min-w-0">
              <span className="block text-[21px] font-bold leading-snug">الشهادة الرقمية</span>
              <span className="block text-[17px] text-grey mt-2">{cert ? "جاهزة ومتوصلة" : "لسه ما اتوصلتش"}</span>
            </span>
            <span className={`text-[19px] font-bold whitespace-nowrap shrink-0 ${cert ? "text-accent" : "text-grey"}`}>{cert ? "جاهزة ✓" : "لسه"}</span>
          </button>
          <button
            onClick={async () => {
              if (!taxId && !branchCode && !activityCode && !cert) { notify("اكتب رقم التسجيل الضريبي الأول — مفيش حاجة تتحفظ", true); return; }
              if (taxId && !/^\d{9}$/.test(taxId)) { notify("رقم التسجيل الضريبي ٩ أرقام", true); return; }
              for (const [k, v] of [["eta.taxId", taxId], ["eta.branchCode", branchCode], ["eta.activityCode", activityCode], ["eta.cert", cert ? "1" : "0"]] as const) {
                const r = await settingAction(k, v);
                if (!r.ok) { notify(r.error, true); return; }
              }
              notify("اتحفظت بيانات الفاتورة الإلكترونية");
            }}
            className="h-[68px] rounded-[18px] bg-accent text-onaccent text-[21px] font-bold shadow-[0_3px_0_rgb(62_18_32)] hover:bg-accentlight shrink-0">
            احفظ
          </button>
          <p className="text-[17px] text-grey leading-relaxed">
            مفيش إرسال للمصلحة قبل اكتمال دول واختبار فعلي على جهاز المحل.
          </p>
        </div>
      </Panel>

      <Panel className="min-h-0">
        <PanelTitle title="الأجهزة — جاهزة على التوصيل" />
        <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-8 pb-7 flex flex-col gap-4">
          {DEFAULT_DEVICES.map((d, idx) => (
            <div key={d.kind} className="rounded-[22px] bg-panel2 px-7 py-6 shrink-0">
              <div className="flex-1 min-w-0">
                <div className="text-[23px] font-bold leading-snug">{d.label}</div>
                <div className="facts compact in-row mt-3" style={{gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))"}}>
                  <div className="fact"><span>بيشتغل إزاي</span><b>{DEVICE_SUB[d.kind] ?? "يدوي"}</b></div>
                  {d.paperMm ? <div className="fact"><span>الورق</span><b>{ar(d.paperMm)} مم</b></div> : null}
                  <div className="fact"><span>الحالة</span><b>{d.enabled ? "شغال" : "على التوصيل"}</b></div>
                </div>
              </div>
              {d.kind === "barcode" ? (
                <span className="mt-4 h-[56px] w-full rounded-[16px] bg-panel text-accent text-[18px] font-bold grid place-items-center whitespace-nowrap">شغّال ✓</span>
              ) : (
                <button onClick={deviceAction(d.kind)}
                  className={`mt-4 w-full h-[56px] px-6 rounded-[16px] text-[18px] font-bold whitespace-nowrap ${idx === 0 ? "bg-accent text-onaccent shadow-[0_2px_8px_rgb(62_18_32/.25)] hover:bg-accentlight" : "bg-panel text-accent hover:bg-pinksoft"}`}>
                  {DEVICE_BTN[d.kind] ?? "وصّل واختبر"}
                </button>
              )}
            </div>
          ))}
          {scaleQty != null && (
            <div className="rounded-[22px] bg-pinksoft px-7 py-6 text-[20px] font-bold text-accent shrink-0">
              الميزان بيقرأ دلوقتي: {ar(scaleQty / 1000)} كجم
            </div>
          )}
          <div className="rounded-[22px] bg-panel2 px-7 py-6 shrink-0">
            <div className="text-[23px] font-bold leading-snug">من غير جهاز؟</div>
            <div className="text-[17px] text-grey mt-2 leading-relaxed">
              كل حاجة ليها بديل يدوي، والشغل ما بيقفش.
            </div>
          </div>
          <p className="text-[17px] text-grey leading-relaxed px-2">
            الحالة: الأجهزة جاهزة، التوصيل الفعلي على جهاز المحل.
          </p>
        </div>
      </Panel>
    </div>
  );
}
