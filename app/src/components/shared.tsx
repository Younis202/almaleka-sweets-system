"use client";
/** مرجع مكونات الملكة ٨٣ (research/85): بانل مربع هيرلاين ملزق،
 *  حالة = نقطة + كلمة/بادج مستطيل، رسم خوخي، أشرطة مهشرة. */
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
export const bigInput = "w-full h-11 bg-panel2 px-3 text-base outline-none rounded-lg border border-hairline";
export const bigInputPanel = bigInput;
export const bigInputSm = bigInput;
export const bigInputOnSoft = bigInput;

/** مرجع أزرار الملكة الواحد: أساسي بترولي، إجراء صف خوخي، هادي panel2،
 *  كبسولة تبويب. التخصيص بالعرض/المكان بس، مش هوية جديدة. */
export const ds = {
  btnPrimary: "btn btn-primary",
  btnAction: "btn btn-ghost btn-sm",
  btnGhost: "btn btn-ghost",
  btnPill: "btn btn-quiet btn-sm",
  subtext: "mt-0.5 text-sm text-grey",
};
export function Subtext({ children }: { children: React.ReactNode }) {
  return <div className={ds.subtext}>{children}</div>;
}
export function PanelTitle({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="mb-4">
      <h2>{title}</h2>
      {sub && <Subtext>{sub}</Subtext>}
    </div>
  );
}
export function BigField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="block text-sm font-semibold text-grey mb-1.5">{label}</span>
      {children}
    </label>
  );
}
export function EmptyState({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="border border-dashed border-hairline rounded-xl px-5 py-8 text-center bg-panel">
      <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"
        className="w-8 h-8 mx-auto text-grey"><path d="M4 19V5m0 14h16M8 15l3-4 3 2 4-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <div className="font-bold mt-2.5">{title}</div>
      {sub && <p className="mt-1 text-sm text-grey">{sub}</p>}
    </div>
  );
}
export function ProgressBar({ pct, label }: { pct: number; label: string }) {
  const v = Math.max(0, Math.min(100, pct));
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100}
      className="status-bar !h-[6px]">
      <i style={{ width: `${v}%` }} />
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
    <span className={`inline-flex items-center gap-2 text-base font-semibold whitespace-nowrap ${toneText[tone]}`}>
      <i className={`w-[9px] h-[9px] rounded-full shrink-0 ${toneBg[tone]}`} />
      {children}
    </span>
  );
}

/** خط مبيعات رفيع بلون الملكة وملء بيتلاشى. */
export function Sparkline({ points, id, height = 140, currentHourDot = false, startHour = 0 }: { points: number[]; id: string; height?: number; currentHourDot?: boolean; startHour?: number }) {
  const w = 420, h = 110, rawMax = Math.max(...points, 0), rawMin = Math.min(...points, 0);
  if (!points.length || rawMax <= 0) return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ width: "100%", height: Math.min(height, 96) }} aria-hidden>
      {[0.25, 0.5, 0.75].map((f) => (
        <line key={f} x1="0" x2={w} y1={h * f} y2={h * f} stroke="var(--c-line)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      ))}
      <line x1="0" x2={w} y1={h - 6} y2={h - 6} stroke="var(--c-faint)" strokeWidth="2" strokeDasharray="6 6" vectorEffect="non-scaling-stroke" strokeLinecap="round" />
    </svg>
  );
  const flat = rawMax - rawMin < rawMax * 0.05;
  const max = flat ? rawMax * 1.6 + 1 : rawMax * 1.12, min = flat ? 0 : rawMin * 0.72;
  const xy = points.map((p, i) => [(i / (points.length - 1)) * w, h - ((p - min) / (max - min)) * (h - 14) - 4] as const);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ width: "100%", height }} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--c-chart)" stopOpacity=".14" />
          <stop offset="100%" stopColor="var(--c-chart)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0.25, 0.5, 0.75].map((f) => (
        <line key={f} x1="0" x2={w} y1={h * f} y2={h * f} stroke="var(--c-line)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      ))}
      <path d={`${line} L${w},${h} L0,${h} Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke="var(--c-chart)" strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={xy[xy.length - 1][0]} cy={xy[xy.length - 1][1]} r="4" fill="var(--c-chart)" stroke="var(--c-surface)" strokeWidth="2" />
      {currentHourDot ? (() => {
        const idx = Math.min(points.length - 1, Math.max(0, new Date().getHours() - startHour));
        return <circle cx={xy[idx][0]} cy={xy[idx][1]} r="5" fill="var(--c-accent)" stroke="var(--c-surface)" strokeWidth="2" />;
      })() : null}
    </svg>
  );
}

/** اللوح الأساسي. لو اللي بيستخدمه حدد خلفية/ظل بنفسه ما بنزاحموش
 *  بكلاس تاني لنفس الخاصية — كده مفيش حاجة لـ ! في أي مكان. */
export function Panel({ children, className = "", id }: { children: React.ReactNode; className?: string; id?: string }) {
  const bg = /(^|\s)bg-/.test(className) ? "" : "bg-panel";
    return <section id={id} className={`${bg} border border-hairline min-h-0 flex flex-col overflow-hidden ${className}`}>{children}</section>;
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
      <div ref={boxRef} className="w-full max-w-[440px] bg-panel border border-hairline rounded-lg px-6 sm:px-8 py-8 ds-elev-modal sheet-in">
        <h3 className="text-2xl font-bold leading-snug">{title}</h3>
        <p className="mt-2.5 text-base leading-relaxed text-grey">{manager ? "المبلغ فوق حدك — المدير يدخّل رقمه السري والموافقة تتسجل باسمه" : "أكّد برقمك السري عشان العملية تتسجل باسمك"}</p>
        <input ref={ref} value={pin} onChange={(e) => setPin(pinDigits(e.target.value))}
          onKeyDown={(e) => { if (e.key === "Enter") void submit(); }}
          type="password" inputMode="numeric" autoComplete="off" aria-label={manager ? "رقم المدير السري" : "الرقم السري"} placeholder="••••"
          className="mt-6 h-[72px] w-full px-6 bg-panel2 rounded-lg border border-hairline outline-none text-3xl font-bold text-center tracking-[.4em] placeholder:text-grey focus:ring-[3px] focus:ring-accentlight/50" />
        {err && <p role="alert" className="mt-3 text-base font-semibold text-danger">{err}</p>}
        <div className="mt-6 flex gap-3">
          <button disabled={busy || pin.length < 4} title={(busy || pin.length < 4) ? "كمّل البيانات المطلوبة الأول" : undefined} onClick={() => void submit()}
            className="btn btn-primary flex-1 !min-h-[60px] !text-lg">أكّد ونفّذ</button>
          <button disabled={busy} title={(busy) ? "بيتنفذ دلوقتي" : undefined} onClick={onClose}
            className="btn btn-ghost !min-h-[60px] px-7 !text-lg">إلغاء</button>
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
          className="w-full min-h-[48px] border-t border-hairline text-accent text-base font-bold hover:bg-panel2 shrink-0">
          شوف الباقي — لسه {ar(items.length - n)}
        </button>
      )}
    </>
  );
}
