"use client";
/** Geopulse anatomy primitives: white borderless slabs on porcelain,
 *  label-on-top / huge-number-bottom KPI, small white icon tile with soft
 *  shadow, status as dot + tinted text (never capsules), thin bars. */
import type { LucideIcon } from "lucide-react";

/** شرايط ألوان بلاطات المنتجات — توكنز، مش ألوان مرمية في الكاشير */
export const PRODUCT_STRIP = Array.from({length:9},(_,i)=>`var(--c-strip-${i+1})`);
/** مرجع المكونات: أي زرار/حقل/كارت جديد يبدأ من هنا ويتخصص فوقه */
export const ds = {
  btnPrimary:"bg-accent text-onaccent font-bold rounded-[16px] ds-press hover:bg-accentlight disabled:opacity-45 disabled:shadow-none whitespace-nowrap",
  btnAction:"rounded-[16px] bg-pinksoft font-bold text-accent hover:bg-accent hover:text-onaccent disabled:opacity-45 whitespace-nowrap",
  btnGhost:"rounded-[16px] bg-panel2 font-bold text-ink hover:bg-pinksoft disabled:opacity-45 whitespace-nowrap",
  btnPill:"rounded-full font-bold whitespace-nowrap",
  input:"w-full bg-panel rounded-[16px] px-5 font-medium outline-none focus:ring-[3px] focus:ring-accentlight/50 placeholder:text-faint",
  card:"bg-panel2 rounded-[22px]", row:"bg-panel2 rounded-[18px]", hero:"bg-accent text-onaccent rounded-[22px] ds-elev-hero",
} as const;
export type Tone = "success" | "danger" | "warning" | "info" | "neutral";
export const toneText: Record<Tone, string> = {
  success: "text-success", danger: "text-danger", warning: "text-warn",
  info: "text-info", neutral: "text-grey",
};
export const toneBg: Record<Tone, string> = {
  success: "bg-success", danger: "bg-danger", warning: "bg-warn",
  info: "bg-info", neutral: "bg-faint",
};

export function Slab({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`bg-slab rounded-[32px] ds-elev-panel min-h-0 flex flex-col ${className}`}>{children}</section>;
}

export function ModuleHead({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 px-8 pt-7 pb-4 shrink-0">
      <h2 className="text-[26px] font-bold leading-snug">{title}</h2>
      {action}
    </div>
  );
}

export function Kpi({ label, value, unit, delta, deltaTone = "neutral", icon: Icon }: {
  label: string; value: string; unit?: string; delta?: string; deltaTone?: Tone; icon: LucideIcon;
}) {
  return (
    <section className="bg-panel2 rounded-[20px] px-7 py-6 relative min-h-0">
      <div className="text-[16px] text-grey">{label}</div>
      <div className="absolute bottom-6 start-7 flex items-baseline gap-2">
        <span className="text-[40px] font-bold leading-none">{value}</span>
        {unit && <span className="text-[16px] font-medium text-grey">{unit}</span>}
        {delta && <span className={`text-[16px] font-medium ${toneText[deltaTone]}`}>{delta}</span>}
      </div>
      <span className="absolute end-7 top-1/2 -translate-y-1/2 w-12 h-12 rounded-[16px] bg-panel grid place-items-center ds-elev-card">
        <Icon size={20} strokeWidth={1.8} />
      </span>
    </section>
  );
}

export function StatusText({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-2 text-[16px] font-semibold whitespace-nowrap ${toneText[tone]}`}>
      <i className={`w-[9px] h-[9px] rounded-full shrink-0 ${toneBg[tone]}`} />
      {children}
    </span>
  );
}

export function ThinBar({ pct, tone = "success", className = "" }: { pct: number; tone?: Tone; className?: string }) {
  return (
    <span className={`block h-[14px] rounded-full bg-panel2 overflow-hidden ${className}`}>
      <i className={`block h-full rounded-full ${toneBg[tone]}`} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
    </span>
  );
}

export const th = "text-start text-[17px] font-semibold text-grey px-8 py-4 whitespace-nowrap bg-panel2";
export const td = "px-8 py-4 text-[17px] align-middle";
export const rowCls = "hover:bg-pinksoft/70";

/** Geopulse pump-card sparkline: thin accent line, fill fading to nothing. */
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

/* ===== v3: owner-screen anatomy, light =====
   Joined panels separated by hairlines (no floating cards), stat row =
   dot + label + number divided by hairlines, hatched status bars,
   dense table with header strip. No KPI icon tiles, no subtitles. */
export function Panel({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`bg-panel rounded-[32px] ds-elev-panel min-h-0 flex flex-col overflow-hidden ${className}`}>{children}</section>;
}
export function PanelHead({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 px-8 pt-7 pb-4 shrink-0">
      <h2 className="text-[26px] font-bold">{title}</h2>{action}
    </div>
  );
}
export function StatRow({ stats }: { stats: { dot: string; label: string; value: string; tone?: Tone }[] }) {
  return (
    <div className="grid shrink-0 px-8 pt-2 gap-4" style={{ gridTemplateColumns: `repeat(${stats.length},1fr)` }}>
      {stats.map((s) => (
        <div key={s.label} className="bg-panel2 rounded-[20px] px-6 py-5 min-w-0">
          <div className="flex items-center gap-2 text-[16px] font-semibold text-grey">
            <i className="w-[9px] h-[9px] rounded-full shrink-0" style={{ background: s.dot }} />{s.label}
          </div>
          <div className={`font-bold leading-tight mt-3 whitespace-nowrap ${s.value.length>11?"text-[23px]":s.value.length>8?"text-[28px]":"text-[34px]"} ${s.tone ? toneText[s.tone] : ""}`}>{s.value}</div>
        </div>
      ))}
    </div>
  );
}
export function StatusBars({ rows }: { rows: { label: string; value: string; pct: number; fill: string }[] }) {
  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 px-8 pb-6">
      {rows.map((r) => (
        <div key={r.label} className="relative flex-1 min-h-[52px] rounded-[18px] bg-panel2 overflow-hidden">
          <i className="absolute inset-y-0 start-0 rounded-[18px]" style={{ width: `${Math.max(24, Math.min(100, r.pct))}%`, backgroundColor: r.fill }} />
          <span className="relative flex items-center justify-between h-full px-6 text-[17px] font-medium">
            <span>{r.label}</span><b className="text-[17px] font-semibold">{r.value}</b>
          </span>
        </div>
      ))}
    </div>
  );
}
export const th3 = "text-start text-[17px] font-semibold text-grey px-8 py-4 whitespace-nowrap bg-panel2";
export const td3 = "px-8 py-4 text-[17px] align-middle";
export const row3 = "hover:bg-pinksoft/70";

/* ===== v4 form primitives — same anatomy: joined panel, 15px+, no ant text ===== */
export function FormPanel({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <section className="shrink-0 bg-pinksoft rounded-[24px] mx-8 mt-4 px-8 py-7">
      <div className="flex items-center justify-between mb-5">
        <h2 className="text-[17px] font-semibold">{title}</h2>
        <button onClick={onClose} className="h-12 px-5 rounded-[16px] bg-panel text-[16px] font-semibold text-grey hover:text-ink">إلغاء</button>
      </div>
      {children}
    </section>
  );
}
export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="block text-[17px] font-semibold text-grey mb-3">{label}</span>
      {children}
    </label>
  );
}
export const inputCls = "w-full h-[60px] bg-panel rounded-[16px] px-5 text-[19px] font-medium outline-none focus:ring-[3px] focus:ring-accentlight/50 placeholder:text-faint";
export const selectCls = "w-full h-[60px] bg-panel rounded-[16px] ps-5 pe-11 text-[19px] font-medium outline-none cursor-pointer focus:ring-[3px] focus:ring-accentlight/50";
export function PrimaryBtn({ children, onClick, disabled }: { children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled}
      className="h-[56px] px-8 bg-accent text-onaccent text-[18px] font-bold rounded-[16px] ds-press hover:bg-accentlight active:translate-y-px disabled:opacity-45 disabled:shadow-none whitespace-nowrap">
      {children}
    </button>
  );
}
export function ActionBtn({ children, onClick, disabled }: { children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled}
      className="min-h-[52px] px-6 rounded-[16px] bg-pinksoft text-[17px] font-bold text-accent hover:bg-accent hover:text-onaccent disabled:opacity-45 whitespace-nowrap">
      {children}
    </button>
  );
}
export function EmptyRow({ colSpan, text }: { colSpan: number; text: string }) {
  return <tr><td colSpan={colSpan} className="px-8 py-12 text-grey text-[17px]">{text}</td></tr>;
}

/** بوابة رقم سري لعملية حساسة — نفس تأكيد الصوت، للمس كمان.
 *  العملية ما بتتنفذش من غير توكن step-up من الخادم. */
import { useEffect, useRef, useState } from "react";
import { verifyPinAction } from "@/app/actions";
export function PinGate({ title, action, onToken, onClose }: {
  title: string; action: string; onToken: (token: string) => void; onClose: () => void;
}) {
  const [pin, setPin] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  const submit = async () => {
    if (busy || pin.length < 4) return; setBusy(true); setErr("");
    const r = await verifyPinAction(pin, action);
    setBusy(false);
    if (r.ok && r.token) onToken(r.token); else { setErr(!r.ok ? r.error : "الرقم غلط"); setPin(""); ref.current?.focus(); }
  };
  return (
    <div className="fixed inset-0 z-[90] bg-black/45 grid place-items-center px-4" role="dialog" aria-modal="true" aria-label={title}
      onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div className="w-full max-w-[440px] rounded-[28px] bg-panel px-8 py-8 ds-elev-modal">
        <h3 className="text-[24px] font-bold leading-snug">{title}</h3>
        <p className="mt-2.5 text-[17px] leading-relaxed text-grey">أكّد برقمك السري عشان العملية تتسجل باسمك</p>
        <input ref={ref} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
          onKeyDown={(e) => { if (e.key === "Enter") void submit(); }}
          type="password" inputMode="numeric" autoComplete="off" aria-label="الرقم السري" placeholder="••••"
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
