"use client";
/** مرجع مكونات الملكة المشترك: لوح أبيض بلا حدود على بورسلين،
 *  حالة = نقطة + نص ملون، وحقول كبيرة واحدة في كل الشاشات. */
import { useEffect, useRef, useState } from "react";
import { verifyManagerPinAction, verifyPinAction } from "@/app/actions";
import { ar, formatLocale } from "@/lib/format";
import { pinDigits } from "./money-input";

/** أيام بصيغة صح في اللغتين: «يوم واحد/يومين/٣ أيام/١١ يوم» و«1 day/2 days» — مش «1 days». */
export const daysLabel = (n: number): string => {
  const v = Math.round(n);
  if (formatLocale() === "en") return `${v} ${v === 1 ? "day" : "days"}`;
  if (v === 1) return "يوم واحد";
  if (v === 2) return "يومين";
  return v >= 3 && v <= 10 ? `${ar(v)} أيام` : `${ar(v)} يوم`;
};

/** مفتاح عدم تكرار ثابت طول عمر الفورم: إعادة المحاولة بنفس المفتاح
 *  ما تعملش عملية فلوس تانية، وبعد النجاح بنبدّله للي بعدها. */
export function useIdempotencyKey() {
  const [key, setKey] = useState(() => crypto.randomUUID());
  return { key, rotate: () => setKey(crypto.randomUUID()) };
}

/** شرايط ألوان بلاطات المنتجات — توكنز، مش ألوان مرمية في الكاشير */
export const PRODUCT_STRIP = Array.from({ length: 9 }, (_, i) => `var(--c-strip-${i + 1})`);

/** الحقل الكبير الواحد: على لوح أبيض يبقى panel2، وعلى وردي يبقى panel.
 *  التخصيص فوقه بالحجم/الوزن بس، مش نسخة جديدة في كل ملف. */
export const bigInput = "w-full h-[64px] bg-panel2 rounded-[18px] px-6 text-[20px] font-medium outline-none focus:ring-[3px] focus:ring-accentlight/40 placeholder:text-faint";
export const bigInputPanel = "w-full h-[64px] bg-panel rounded-[18px] px-6 text-[20px] font-medium outline-none focus:ring-[3px] focus:ring-accentlight/40 placeholder:text-faint";
export const bigInputSm = "w-full h-[60px] bg-panel2 rounded-[16px] px-5 text-[19px] font-medium outline-none focus:ring-[3px] focus:ring-accentlight/40 placeholder:text-faint";
export const bigInputOnSoft = "w-full h-[60px] bg-panel rounded-[16px] px-5 text-[19px] font-medium outline-none focus:ring-[3px] focus:ring-accentlight/40 placeholder:text-faint";

/** مرجع أزرار الملكة الواحد: أساسي مارون، إجراء صف وردي، هادي panel2،
 *  كبسولة تبويب. التخصيص بالعرض/المكان بس، مش هوية جديدة. */
export const ds = {
  btnPrimary: "min-h-[60px] px-7 rounded-[16px] bg-accent text-onaccent text-[19px] font-bold ds-press hover:bg-accentlight disabled:opacity-45",
  btnAction: "min-h-[52px] px-6 rounded-[14px] bg-pinksoft text-accent text-[18px] font-bold hover:bg-accent hover:text-onaccent disabled:opacity-45 whitespace-nowrap shrink-0",
  btnGhost: "min-h-[52px] px-6 rounded-[14px] bg-panel2 text-[18px] font-bold hover:text-accent disabled:opacity-45",
  btnPill: "min-h-[52px] px-6 rounded-full text-[18px] font-bold whitespace-nowrap shrink-0",
  subtext: "mt-2.5 text-[17px] font-semibold text-accent leading-relaxed",
};
export function Subtext({ children }: { children: React.ReactNode }) {
  return <div className={ds.subtext}>{children}</div>;
}
export function PanelTitle({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="px-5 sm:px-8 pt-7 pb-5 shrink-0">
      <h2 className="text-[26px] font-bold leading-snug">{title}</h2>
      {sub && <Subtext>{sub}</Subtext>}
    </div>
  );
}
export function BigField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="block text-[17px] font-semibold text-grey mb-2.5">{label}</span>
      {children}
    </label>
  );
}
export function EmptyState({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="bg-panel2 rounded-[24px] px-7 py-7">
      <div className="text-[22px] font-bold">{title}</div>
      {sub && <p className="mt-2.5 text-[17px] text-grey leading-relaxed">{sub}</p>}
    </div>
  );
}
export function ProgressBar({ pct, label }: { pct: number; label: string }) {
  const v = Math.max(0, Math.min(100, pct));
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100}
      className="h-[14px] rounded-full bg-white/20 overflow-hidden">
      <div className="h-full rounded-full bg-white" style={{ width: `${v}%` }} />
    </div>
  );
}

export type Tone = "success" | "danger" | "warning" | "info" | "neutral";
const toneText: Record<Tone, string> = {
  success: "text-success", danger: "text-danger", warning: "text-warn",
  info: "text-info", neutral: "text-grey",
};
const toneBg: Record<Tone, string> = {
  success: "bg-success", danger: "bg-danger", warning: "bg-warn",
  info: "bg-info", neutral: "bg-faint",
};

export function StatusText({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-2 text-[16px] font-semibold whitespace-nowrap ${toneText[tone]}`}>
      <i className={`w-[9px] h-[9px] rounded-full shrink-0 ${toneBg[tone]}`} />
      {children}
    </span>
  );
}

/** خط مبيعات رفيع بلون الملكة وملء بيتلاشى. */
export function Sparkline({ points, id, height = 92 }: { points: number[]; id: string; height?: number }) {
  const w = 420, h = 110, max = Math.max(...points) * 1.12, min = Math.min(...points) * 0.72;
  const xy = points.map((p, i) => [(i / (points.length - 1)) * w, h - ((p - min) / (max - min)) * (h - 14) - 4] as const);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ width: "100%", height }} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--c-chart)" stopOpacity=".20" />
          <stop offset="100%" stopColor="var(--c-chart)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${w},${h} L0,${h} Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke="var(--c-chart)" strokeWidth="3" vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** اللوح الأساسي. لو اللي بيستخدمه حدد خلفية/ظل بنفسه ما بنزاحموش
 *  بكلاس تاني لنفس الخاصية — كده مفيش حاجة لـ ! في أي مكان. */
export function Panel({ children, className = "", id }: { children: React.ReactNode; className?: string; id?: string }) {
  const bg = /(^|\s)bg-/.test(className) ? "" : "bg-panel";
  const shadow = /(^|\s)shadow-/.test(className) ? "" : "ds-elev-panel";
  return <section id={id} className={`${bg} rounded-[32px] ${shadow} min-h-0 flex flex-col overflow-hidden ${className}`}>{children}</section>;
}

/** بوابة رقم سري لعملية حساسة — نفس تأكيد الصوت، للمس كمان.
 *  العملية ما بتتنفذش من غير توكن step-up من الخادم.
 *  التركيز يفضل جوه البوابة ويرجع لمكانه لما تقفل. */
/** ربط التصريح بعملية بعينها — ما يتصرفش على غيرها. موافقة المدير
 *  لازم payloadHash = managerApprovalHash من core على مدخلات العملية
 *  نفسها (الخادم بيحسبها تاني وقت الصرف وأي اختلاف بيرفض التوكن). */
export interface PinBinding {
  entityId?: string; amountPiasters?: number; payloadHash?: string;
}
export function PinGate({ title, action, onToken, onClose, manager, binding }: {
  title: string; action: string; onToken: (token: string) => void; onClose: () => void;
  /** موافقة مدير فوق حدك: الرقم رقم مدير غيرك، مش رقمك. */
  manager?: boolean;
  binding?: PinBinding;
}) {
  const [pin, setPin] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    ref.current?.focus();
    return () => { back?.focus(); };
  }, []);
  const submit = async () => {
    if (busy || pin.length < 4) return; setBusy(true); setErr("");
    const r = manager ? await verifyManagerPinAction(pin, "manager-approve", binding)
      : await verifyPinAction(pin, action, binding);
    setBusy(false);
    if (r.ok && r.token) onToken(r.token); else { setErr(!r.ok ? r.error : "الرقم غلط"); setPin(""); ref.current?.focus(); }
  };
  return (
    <div className="fixed inset-0 z-[90] bg-black/45 grid place-items-center px-4" role="dialog" aria-modal="true" aria-label={title}
      onKeyDown={(e) => {
        if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
        if (e.key !== "Tab" || !boxRef.current) return;
        const els = [...boxRef.current.querySelectorAll<HTMLElement>("button:not(:disabled),input:not(:disabled)")];
        if (!els.length) return;
        const first = els[0], last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }}>
      <div ref={boxRef} className="w-full max-w-[440px] rounded-[28px] bg-panel px-8 py-8 ds-elev-modal">
        <h3 className="text-[24px] font-bold leading-snug">{title}</h3>
        <p className="mt-2.5 text-[17px] leading-relaxed text-grey">{manager ? "المبلغ فوق حدك — المدير يدخّل رقمه السري والموافقة تتسجل باسمه" : "أكّد برقمك السري عشان العملية تتسجل باسمك"}</p>
        <input ref={ref} value={pin} onChange={(e) => setPin(pinDigits(e.target.value))}
          onKeyDown={(e) => { if (e.key === "Enter") void submit(); }}
          type="password" inputMode="numeric" autoComplete="off" aria-label={manager ? "رقم المدير السري" : "الرقم السري"} placeholder="••••"
          className="mt-6 h-[72px] w-full px-6 rounded-[18px] bg-panel2 outline-none text-[28px] font-bold text-center tracking-[.4em] placeholder:text-faint focus:ring-[3px] focus:ring-accentlight/50" />
        {err && <p role="alert" className="mt-3 text-[17px] font-semibold text-danger">{err}</p>}
        <div className="mt-6 flex gap-3">
          <button disabled={busy || pin.length < 4} onClick={() => void submit()}
            className="flex-1 h-[60px] rounded-[16px] bg-accent text-onaccent text-[19px] font-bold ds-press disabled:opacity-45">أكّد ونفّذ</button>
          <button disabled={busy} onClick={onClose}
            className="h-[60px] px-7 rounded-[16px] bg-panel2 text-[18px] font-bold">إلغاء</button>
        </div>
      </div>
    </div>
  );
}

/** قائمة طويلة بتتدفق مع الصفحة (ثورة ٦٩): أول دفعة ظاهرة وزر
 *  «شوف الباقي» بيوسّع — مفيش سكرول داخلي يحبس إصبع المستخدم. */
export function ShowMore({ children, initial = 10, step = 20 }: {
  children: React.ReactNode[]; initial?: number; step?: number;
}) {
  const [n, setN] = useState(initial);
  const items = children.filter(Boolean);
  if (items.length <= initial) return <>{items}</>;
  return (
    <>
      {items.slice(0, n)}
      {n < items.length && (
        <button onClick={() => setN((v) => v + step)}
          className="w-full min-h-[58px] rounded-[18px] bg-panel2 text-accent text-[19px] font-bold hover:bg-pinksoft shrink-0">
          شوف الباقي — لسه {ar(items.length - n)}
        </button>
      )}
    </>
  );
}
