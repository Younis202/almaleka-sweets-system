"use client";
/* Primitives الملكة ٨٣ — بنية المراجع من جوه (research/85):
   بانل مربع هيرلاين بلا ظل، هيدر قسم ١٥ + ⋯، KPI صف ملزق بفواصل،
   تبويبات نصية على هيرلاين، جدول هيدر muted وبادج مستطيل. */
import type { ReactNode } from "react";
import { Ellipsis } from "lucide-react";
import { ar } from "@/lib/format";

export function PageHeader({ title, sub, actions }: {
  title: string; sub?: string; actions?: ReactNode;
}) {
  /* العنوان نفسه في هيدر الـshell — هنا السطر الفرعي والأكشنز بس،
     عشان العنوان ما يتكررش مرتين في نفس الشاشة. */
  return (
    <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-hairline pb-4 mb-8">
      <div>
        <h1 className="display text-2xl font-bold leading-tight">{title}</h1>
        {sub ? <p className="text-sm text-grey mt-1 font-medium">{sub}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function Section({ title, sub, actions, children, className = "" }: {
  title?: string; sub?: string; actions?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={`card p-4 ${className}`}>
      {title ? (
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2>{title}</h2>
            {sub ? <p className="text-sm text-grey mt-0.5">{sub}</p> : null}
          </div>
          {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function StatStrip({ items }: {
  items: { label: string; value: ReactNode; tone?: "danger" | "warn" | "success" }[];
}) {
  return (
    <div className="stat-strip" style={{ gridTemplateColumns: `repeat(${items.length},1fr)` }}>
      {items.map((it, i) => (
        <div className="stat" key={i}>
          <span>{it.label}</span>
          <b className={it.tone ? `text-${it.tone}` : undefined}>{it.value}</b>
        </div>
      ))}
    </div>
  );
}

export function StatusBadge({ tone = "muted", children }: {
  tone?: "muted" | "danger" | "warn" | "success" | "info" | "accent"; children: ReactNode;
}) {
  return <span className={`badge${tone === "muted" ? "" : ` badge-${tone}`}`}>{children}</span>;
}

/** جدول حقيقي: أعمدة معلنة، وصفوف جاهزة. */
export function DataTable({ head, children, empty }: {
  head: string[]; children: ReactNode; empty?: string;
}) {
  return (
    <div className="table-scroll -mx-4 px-4">
      <table>
        <thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
      {empty ? <p className="text-sm text-grey py-6 text-center">{empty}</p> : null}
    </div>
  );
}

/** أكشنز ثانوية ورا ⋯ — الصف فيه زرار رئيسي واحد بس. */
export function RowMenu({ children, label = "أكشنز تانية" }: {
  children: ReactNode; label?: string;
}) {
  return (
    <details className="relative inline-block">
      <summary aria-label={label}
        className="btn btn-quiet btn-sm !px-2 list-none [&::-webkit-details-marker]:hidden">
        <Ellipsis size={18} />
      </summary>
      <div className="absolute end-0 top-full mt-1 z-30 card ds-elev-pop p-1.5 flex flex-col min-w-44 sheet-in">
        {children}
      </div>
    </details>
  );
}

export function MenuItem({ onClick, danger, children }: {
  onClick?: () => void; danger?: boolean; children: ReactNode;
}) {
  return (
    <button type="button" onClick={onClick}
      className={`btn btn-quiet btn-sm !justify-start w-full ${danger ? "!text-danger" : ""}`}>
      {children}
    </button>
  );
}

export function Tabs<T extends string>({ value, options, onChange }: {
  value: T; options: { value: T; label: string; count?: number }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex max-w-full gap-3 overflow-x-auto border-b border-hairline" role="tablist">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={`min-h-0 whitespace-nowrap px-0.5 pb-2.5 -mb-px text-sm border-b-2 ${value === o.value
            ? "tab-on text-ink font-bold" : "border-transparent text-grey font-medium hover:text-ink"}`}>
          {o.label}{o.count != null ? <span className="text-faint font-medium"> · {ar(o.count)}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center py-8 gap-2 text-center">
      <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"
        className="w-8 h-8 text-faint"><path d="M4 19V5m0 14h16M8 15l3-4 3 2 4-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <p className="text-sm text-grey">{children}</p>
    </div>
  );
}

/** KPI جوه بانل الرسم (TraceRocket/القديم): نقطة + ليبل + رقم، فواصل هيرلاين. */
export function KpiRow({ items }: {
  items: { label: string; value: ReactNode; tone?: "danger" | "warn" | "success" }[];
}) {
  return (
    <div className="grid border-b border-hairline mb-4"
      style={{ gridTemplateColumns: `repeat(${items.length},minmax(0,1fr))` }}>
      {items.map((it, i) => (
        <div key={i} className={`pb-4 pe-4 min-w-0 ${i ? "border-s border-hairline ps-4" : ""}`}>
          <span className="flex items-center gap-1.5 text-xs text-grey whitespace-nowrap overflow-hidden">
            <i aria-hidden className="w-[6px] h-[6px] rounded-full bg-accent shrink-0" />{it.label}
          </span>
          <b className={`block mt-1.5 text-[22px] leading-none ${it.tone ? `text-${it.tone}` : ""}`}>{it.value}</b>
        </div>
      ))}
    </div>
  );
}

/** أشرطة حالة مهشرة كاملة العرض: الليبل والميتا والرقم جوه الشريط نفسه. */
export function StatusBars({ items }: {
  items: { label: string; value: number; max: number; meta?: string; peach?: boolean }[];
}) {
  return (
    <div className="flex flex-col gap-2.5">
      {items.map((s) => (
        <div key={s.label} className={`status-bar ${s.peach ? "peach" : ""} !h-[44px]`}>
          <i style={{ width: `${Math.min(100, s.max ? (s.value / s.max) * 100 : 0)}%` }} aria-hidden />
          <span className="absolute inset-0 flex items-center gap-2.5 px-3.5 text-sm">
            <b className={`font-semibold ${s.value === 0 ? "" : s.peach ? "text-teal" : "text-white"}`}>{s.label}</b>
            {s.meta ? <span className={`text-xs ${s.value === 0 ? "text-grey" : s.peach ? "text-teal/75" : "text-white/80"}`}>{s.meta}</span> : null}
            <b className="ms-auto text-base">{ar(s.value)}</b>
          </span>
        </div>
      ))}
    </div>
  );
}
