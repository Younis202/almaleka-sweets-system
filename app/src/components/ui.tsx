"use client";
/* Primitives الملكة ٨٢ — بانل Geopulse/TraceRocket واحد لكل الشاشات:
   عنوان سيريف + ⋯، KPI ليبل فوق رقم كبير، جدول كثيف، تبويب مقسّم. */
import type { ReactNode } from "react";
import { Ellipsis } from "lucide-react";
import { ar } from "@/lib/format";

export function PageHeader({ sub, actions }: {
  title: string; sub?: string; actions?: ReactNode;
}) {
  /* العنوان نفسه في هيدر الـshell — هنا السطر الفرعي والأكشنز بس،
     عشان العنوان ما يتكررش مرتين في نفس الشاشة. */
  if (!sub && !actions) return null;
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 mb-5">
      {sub ? <p className="text-sm text-grey">{sub}</p> : <span />}
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function Section({ title, sub, actions, children, className = "" }: {
  title?: string; sub?: string; actions?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={`card p-5 sm:p-6 ${className}`}>
      {title ? (
        <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
          <div>
            <h2 className="flex items-center gap-2.5"><i className="w-2 h-2 rounded-full bg-peach shrink-0" aria-hidden />{title}</h2>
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
    <div className="table-scroll -mx-5 sm:-mx-6 px-5 sm:px-6">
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
      <div className="absolute end-0 top-full mt-1 z-30 card ds-elev-pop p-1.5 !rounded-lg flex flex-col min-w-44 sheet-in">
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
    <div className="inline-flex max-w-full gap-1 overflow-x-auto rounded-lg bg-panel2 p-1" role="tablist">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={`btn btn-sm whitespace-nowrap !rounded-md ${value === o.value
            ? "bg-panel text-ink ds-elev-card font-bold" : "btn-quiet"}`}>
          {o.label}{o.count != null ? ` · ${ar(o.count)}` : ""}
        </button>
      ))}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-grey py-8 text-center">{children}</p>;
}
