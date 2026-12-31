"use client";
/** المحاسبة والأجهزة وETA — مخطط ١٤: ٣ ألواح: ميزان مراجعة صفوف كبيرة
 *  (متوازن مارون) وآخر القيود، ETA بحقول كبيرة وحفظ، وأجهزة صفوف
 *  بتوصيل وبديل يدوي. ETA بحالتها الصريحة من غير ادعاء تكامل. */
import { useState } from "react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, formatLocale, parseNum } from "@/lib/format";
import { Panel, PinGate, bigInput, useIdempotencyKey, BigField , PanelTitle , ShowMore } from "./shared";
import { moneyOk, piastersOf } from "./money-input";
import { DEFAULT_DEVICES, connectSerialScale, escposReceipt } from "@/lib/domain/devices";
import { etaStatus } from "@/lib/domain/accounting";
import { conversionSettleAction, settingsBatchAction } from "@/app/actions";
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
  const [tab, setTab] = useState<"trial" | "eta" | "settle" | "devices">("trial");
  const eta = etaStatus({ taxId: taxId || null, branchCode: branchCode || null, activityCode: activityCode || null, certificateReady: cert, itemCodesRegistered: itemCodes });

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

  return (<>
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5" role="tablist" aria-label="المحاسبة والأجهزة">
        {([["trial", "ميزان المراجعة"], ["eta", "الفاتورة الإلكترونية"], ["settle", "تكاليف مستحقة"], ["devices", "الأجهزة"]] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`min-h-[52px] px-3 rounded-full text-[17px] leading-snug ${tab === k ? "bg-accent text-onaccent font-bold ds-elev-accent" : "bg-panel font-semibold hover:text-accent"}`}>
            {label}</button>
        ))}
      </div>
      {tab === "trial" && (
      <Panel className="min-h-0">
        <PanelTitle title="ميزان المراجعة" />
        <div className="px-5 sm:px-7 pb-6 flex flex-col gap-3">
          <div className={`rounded-[22px] px-6 py-5 shrink-0 ${balanced ? "bg-pinksoft ring-2 ring-accent/35" : "bg-panel2"}`}>
            <div className={`text-[26px] font-bold leading-snug ${balanced ? "" : "text-danger"}`}>
              {balanced ? "متوازن ✓" : "في فرق"}
            </div>
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 mt-4 items-stretch">
              {[["مدين", `${egp(debit)} ج`], ["دائن", `${egp(credit)} ج`],
                ["قيود مسجلة", ar(data.accounting.journalCount)],
                ["معروض تحت", `آخر ${ar(data.accounting.journals.length)}`]].map(([l, v]) => (
                <div key={l} className="rounded-[18px] bg-panel px-5 py-4 h-full min-w-0">
                  <div className="text-[16px] text-grey">{l}</div>
                  <div className="text-[24px] font-bold mt-1.5 leading-none">{v}</div>
                </div>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 items-stretch">
          <ShowMore initial={8}>{trial.map((r) => {
            const side = r.debitPiasters >= r.creditPiasters ? "مدين" : "دائن";
            return (
              <div key={r.account} className="flex items-center gap-4 rounded-[20px] bg-panel2 px-5 sm:px-6 py-4 h-full">
                <div className="flex-1 min-w-0">
                  <div className="text-[21px] font-bold leading-snug">{r.account}</div>
                  <div className="text-[16px] text-grey mt-1">رصيد {side}</div>
                </div>
                <div className="text-[25px] font-bold text-accent whitespace-nowrap shrink-0">
                  {egp(Math.abs(r.debitPiasters - r.creditPiasters))} ج
                </div>
              </div>
            );
          })}</ShowMore>
          </div>
          <details className="rounded-[20px] bg-panel2 px-5 sm:px-6 py-2">
            <summary className="min-h-[52px] flex items-center cursor-pointer list-none text-[19px] font-bold">
              آخر القيود · {ar(data.accounting.journals.length)}</summary>
            <div className="flex flex-col gap-3 pb-5 pt-2">
              <ShowMore initial={6}>{data.accounting.journals.map((j) => (
                <div key={j.id} className="flex items-center gap-4 rounded-[18px] bg-panel px-5 py-4">
                  <div className="flex-1 min-w-0">
                    <div data-no-i18n className="text-[18px] font-semibold leading-snug">{j.summary}</div>
                    <div className="text-[16px] text-grey mt-1">{new Date(j.createdAt).toLocaleDateString(formatLocale() === "en" ? "en-GB" : "ar-EG")}</div>
                  </div>
                  <div className="text-[21px] font-bold whitespace-nowrap shrink-0">{egp(j.totalPiasters)} ج</div>
                </div>
              ))}</ShowMore>
              {data.accounting.journals.length === 0 && (
                <div className="rounded-[18px] bg-panel px-6 py-5 text-[18px] text-grey">لسه مفيش قيود — أول بيع هيعمل أول قيد.</div>
              )}
            </div>
          </details>
        </div>
      </Panel>
      )}

      {tab === "eta" && (
      <Panel className="min-h-0">
        <PanelTitle title="الفاتورة الإلكترونية — ETA" />
        <div className="px-5 sm:px-7 pb-6 flex flex-col gap-5">
          <div className="rounded-[22px] bg-panel2 px-6 py-5 shrink-0">
            <div className={`text-[26px] font-bold leading-snug ${eta.status === "غير مهيأة" ? "text-warn" : "text-accent"}`}>{eta.status}</div>
            <div className="text-[17px] text-grey mt-2 leading-relaxed">
              {eta.status === "غير مهيأة" ? "لسه ما اتسجلتش — مش بنوعد بامتثال" : "البيانات كاملة — لسه محتاجة اختبار فعلي قبل أي إرسال"}
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          <BigField label="رقم التسجيل الضريبي">
            <input value={taxId} onChange={(e) => setTaxId(e.target.value)} className={bigInput} placeholder="لسه ما اتسجلش" />
          </BigField>
          <BigField label="كود الفرع">
            <input value={branchCode} onChange={(e) => setBranchCode(e.target.value)} className={bigInput} placeholder="—" />
          </BigField>
          <BigField label="كود النشاط">
            <input value={activityCode} onChange={(e) => setActivityCode(e.target.value)} className={bigInput} placeholder="—" />
          </BigField>
          </div>
          <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-5 shrink-0">
            <BigField label="محافظة المُصدر">
              <input value={governate} onChange={(e) => setGovernate(e.target.value)} className={bigInput} placeholder="من تسجيل المصلحة" />
            </BigField>
            <BigField label="مدينة / منطقة المُصدر">
              <input value={regionCity} onChange={(e) => setRegionCity(e.target.value)} className={bigInput} placeholder="من تسجيل المصلحة" />
            </BigField>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
          <button role="switch" aria-checked={cert} onClick={() => setCert((v) => !v)}
            className="flex items-center gap-4 rounded-[22px] bg-panel2 px-6 py-5 text-start h-full hover:bg-pinksoft">
            <span className="flex-1 min-w-0">
              <span className="block text-[22px] font-bold leading-snug">الشهادة الرقمية</span>
              <span className="block text-[17px] text-grey mt-2">{cert ? "جاهزة ومتوصلة" : "لسه ما اتوصلتش"}</span>
            </span>
            <span className={`text-[19px] font-bold whitespace-nowrap shrink-0 ${cert ? "text-accent" : "text-grey"}`}>{cert ? "جاهزة ✓" : "لسه"}</span>
          </button>
          <button role="switch" aria-checked={itemCodes} onClick={() => setItemCodes((v) => !v)}
            className="flex items-center gap-4 rounded-[22px] bg-panel2 px-6 py-5 text-start h-full hover:bg-pinksoft">
            <span className="flex-1 min-w-0">
              <span className="block text-[22px] font-bold leading-snug">أكواد الأصناف EGS/GS1</span>
              <span className="block text-[17px] text-grey mt-2">{itemCodes ? "معتمدة على بوابة المصلحة" : "لسه ما اعتمدتش — الكود الداخلي مش GS1"}</span>
            </span>
            <span className={`text-[19px] font-bold whitespace-nowrap shrink-0 ${itemCodes ? "text-accent" : "text-grey"}`}>{itemCodes ? "معتمدة ✓" : "لسه"}</span>
          </button>
          </div>
          <button disabled={pending}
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
            }}
            className="h-[68px] rounded-[18px] bg-accent text-onaccent text-[22px] font-bold ds-press hover:bg-accentlight disabled:hover:bg-accent disabled:opacity-45 shrink-0">
            احفظ
          </button>
          <p className="text-[17px] text-grey">الإرسال للمصلحة <b className="text-ink">بعد اكتمال البيانات</b> · قبل الإرسال <b className="text-ink">اختبار فعلي على جهاز المحل</b></p>
        </div>
      </Panel>
      )}

      {tab === "settle" && (
      <Panel className="min-h-0">
        <PanelTitle title="تكاليف إنتاج مستحقة" />
        <div className="px-5 sm:px-7 pb-6 flex flex-col gap-5">
          <div className="rounded-[22px] bg-pinksoft ring-2 ring-accent/35 px-6 py-5">
            <div className="text-[17px] text-grey">المستحق دلوقتي · عمالة وتغليف ومصروفات من تشغيلات الإنتاج</div>
            <div className="text-[40px] font-bold leading-none mt-3">{egp(data.conversionAccrualPiasters)} ج</div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-end">
          <BigField label="مبلغ السداد (ج)">
            <input value={settle.amount} onChange={(e) => setSettle({ ...settle, amount: e.target.value })}
              inputMode="decimal" className={bigInput} placeholder="٠" />
          </BigField>
            <BigField label="طريقة السداد">
              <select value={settle.method} onChange={(e) => setSettle({ ...settle, method: e.target.value })}
                className={`${bigInput} cursor-pointer`}>
                <option value="CASH">نقدي من الدرج</option><option value="BANK">بنك / محفظة</option>
              </select>
            </BigField>
            <BigField label="الفرع">
              <select value={settle.branchId} onChange={(e) => setSettle({ ...settle, branchId: e.target.value })}
                className={`${bigInput} cursor-pointer`}>
                <option value="">من غير درج فرع</option>
                {data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </BigField>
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
            className="h-[60px] rounded-[18px] bg-panel2 text-accent text-[19px] font-bold hover:bg-pinksoft disabled:opacity-45 shrink-0">
            سدّد المستحق
          </button>
        </div>
      </Panel>
      )}

      {tab === "devices" && (
      <Panel className="min-h-0">
        <PanelTitle title="الأجهزة — جاهزة على التوصيل" />
        <div className="px-5 sm:px-7 pb-6 flex flex-col gap-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
          {DEFAULT_DEVICES.map((d, idx) => (
            <div key={d.kind} className="rounded-[22px] bg-panel2 px-6 py-5 h-full flex flex-col">
              <div className="flex-1 min-w-0">
                <div className="text-[22px] font-bold leading-snug">{d.label}</div>
                <p className="text-[16px] text-grey mt-2 leading-relaxed">{DEVICE_SUB[d.kind] ?? "يدوي"}
                  {d.paperMm ? <> · الورق <b className="text-ink">{ar(d.paperMm)} مم</b></> : null}
                  {" "}· الحالة <b className="text-ink">{d.enabled ? "شغال" : "على التوصيل"}</b></p>
              </div>
              {d.kind === "barcode" ? (
                <span className="mt-4 h-[56px] w-full rounded-[16px] bg-panel text-accent text-[18px] font-bold grid place-items-center whitespace-nowrap">شغّال ✓</span>
              ) : (
                <button onClick={deviceAction(d.kind)}
                  className={`mt-4 w-full h-[56px] px-6 rounded-[16px] text-[18px] font-bold whitespace-nowrap ${idx === 0 ? "bg-accent text-onaccent ds-elev-accent hover:bg-accentlight" : "bg-panel text-accent hover:bg-pinksoft"}`}>
                  {DEVICE_BTN[d.kind] ?? "وصّل واختبر"}
                </button>
              )}
            </div>
          ))}
          </div>
          {scaleQty != null && (
            <div className="rounded-[22px] bg-pinksoft px-6 py-5 text-[20px] font-bold text-accent shrink-0">
              الميزان بيقرأ دلوقتي: {ar(scaleQty / 1000)} كجم
            </div>
          )}
          <p className="text-[17px] text-grey">من غير جهاز؟ كل حاجة ليها بديل يدوي، والشغل ما بيقفش · الأجهزة <b className="text-ink">جاهزة</b> · التوصيل الفعلي <b className="text-ink">على جهاز المحل</b></p>
        </div>
      </Panel>
      )}
    </div>
    {gate && <PinGate title={gate.title} action={gate.action} binding={gate.binding}
      onClose={() => setGate(null)}
      onToken={(token) => { const g = gate; setGate(null); g.exec(token); }} />}
  </>);
}

