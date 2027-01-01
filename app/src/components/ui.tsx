"use client";
/* Primitives الملكة ٩٥ — نظام OJO الرصين المعتمد في ٨٨/٨٩ ومكمّل على
   باقي الصفحات: كروت KPI منفصلة زي حالة اليوم، تابات segmented،
   جداول أول عمودها يتمدد والباقي بعرض محتواه، أشرطة حالة رصينة. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Banknote, BookOpen, Boxes, CakeSlice, CalendarDays,
  Calculator, CheckCheck, ChevronLeft, ChevronRight, ChefHat, CircleCheck,
  Clock, Ellipsis, Eye, Factory, HandCoins, Hourglass, ListOrdered, MailCheck,
  MessageSquare, Package, PackageCheck, Percent, Receipt, Scale, Send,
  MoveHorizontal, Siren, Star, Target, Timer, TrendingUp, Truck, UserCheck, Users, Wallet, Wheat,
  XCircle, ArrowLeftRight, Bike, FolderOpen } from "lucide-react";
import { ar } from "@/lib/format";

export function PageHeader({ title, sub, actions }: {
  title: string; sub?: string; actions?: ReactNode;
}) {
  /* العنوان نفسه في هيدر الـshell — هنا السطر الفرعي والأكشنز بس،
     عشان العنوان ما يتكررش مرتين في نفس الشاشة. */
  return (
    <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-hairline pb-3 mb-4">
      <div>
        <h1 className="display text-2xl font-bold leading-tight">{title}</h1>
        {sub ? <p className="text-sm text-grey mt-1 font-medium">{sub}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2 xl:me-[430px]">{actions}</div> : null}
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

/* أيقونة الكارت من اسمه — نفس مرجع كروت حالة اليوم، عشان الكارت
   الواسع ما يبقاش رقم ملزوق في طرف وفراغ في الطرف التاني. */
const STAT_ICONS: [RegExp, typeof Banknote][] = [
  [/خطأ التوقّع|بيزوّد/, Target], [/المدى/, MoveHorizontal], [/عاجل|خطر|فشل/, Siren], [/هالك/, AlertTriangle], [/هامش|نسبة/, Percent],
  [/صافي|ربح|إيراد/, TrendingUp], [/مصروف|فاتورة|فواتير/, Receipt],
  [/مبيعات|درج|أدراج|نقدية/, Banknote], [/عربون|مرتب|مستحق|اتصرف/, Wallet],
  [/قيد|قيود/, BookOpen], [/مورد/, Truck], [/تورت|طلبات مفتوحة/, CakeSlice],
  [/جاهز/, PackageCheck], [/تحضير|تشغيل/, ChefHat], [/متأخر|وردية|ورديات/, Clock],
  [/رسالة|مفتوحة/, MessageSquare], [/شافها/, Eye], [/اتقفلت|حالة|مهيأة|متوازن/, CircleCheck],
  [/حاضر|موظف|مستخدم|نشط|مالك|مدير|كاشير/, Users], [/^المصنع$/, Factory], [/توصيل/, Bike], [/نقط|زباين|عملاء/, Star],
  [/مخزون|تشغيلات حية/, Boxes], [/أصناف|صنف/, Package], [/تحويل/, ArrowLeftRight],
  [/خامات|وصفة/, Wheat], [/صلاحية|تنتهي/, Hourglass], [/تكلفة/, Calculator],
  [/أيام|يوم/, CalendarDays], [/طابور/, ListOrdered], [/اتبعتت/, MailCheck],
  [/للإرسال/, Send], [/رصيد|مدين|دائن/, Scale], [/إنتاج/, Factory],
  [/باقي|قيمة|إجمالي/, HandCoins], [/تحت الحد/, Timer], [/اتبدلت/, CheckCheck],
  [/ما اتسجلش|لسه/, FolderOpen], [/مقفولة بفرق/, XCircle],
];
export function StatStrip({ items }: {
  items: { label: string; value: ReactNode; sub?: string;
    tone?: "danger" | "warn" | "success" }[];
}) {
  return (
    <div className="stat-strip" style={{ gridTemplateColumns: `repeat(${items.length},1fr)` }}>
      {items.map((it, i) => {
        const Icon = STAT_ICONS.find(([re]) => re.test(it.label))?.[1] ?? Banknote;
        return (
        <div className="stat" key={i}>
          <span className="stat-label">{it.label}
            <i className="stat-icon" aria-hidden><Icon size={16} /></i></span>
          <div className="stat-row">
            <b className={it.tone ? `text-${it.tone}` : undefined}>{it.value}</b>
            {it.sub ? <small className="stat-sub">{it.sub}</small> : null}
          </div>
        </div>
        );
      })}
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
  /* توزيع أعمدة ٩٠: أول عمود (الاسم) يتمدد، أعمدة الأفعال الفاضية
     بعرض فعلها، والباقي يتقسم — مفيش أعمدة متباعدة على 1920. */
  const n = head.length;
  const first = n <= 2 ? 52 : n === 3 ? 40 : n === 4 ? 32 : n === 5 ? 28 : n === 6 ? 24 : n === 7 ? 22 : 20;
  const emptyCols = head.filter((h, i) => i > 0 && h === "").length;
  const rest = n > 1 ? (100 - first - emptyCols * 5) / Math.max(1, n - 1 - emptyCols) : 0;
  const widths = head.map((h, i) => i === 0 ? first : h === "" ? 5 : rest);
  return (
    empty ? <Empty>{empty}</Empty> : (
    <div className="table-scroll -mx-4 px-4">
      <table className="data-table">
        <colgroup>{widths.map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
        <thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>)
  );
}

/** أكشنز ثانوية ورا ⋯ — الصف فيه زرار رئيسي واحد بس. */
export function RowMenu({ children, label = "أكشنز تانية" }: {
  children: ReactNode; label?: string;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false;
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && ref.current) ref.current.open = false; };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", esc); };
  }, []);
  return (
    <details ref={ref} className="relative inline-block"
      onToggle={(e) => {
        if (!(e.target as HTMLDetailsElement).open) return;
        document.querySelectorAll("details[open]").forEach((d) => { if (d !== ref.current) (d as HTMLDetailsElement).open = false; });
      }}>
      <summary aria-label={label}
        className="btn btn-quiet btn-sm !px-2 !min-w-10 list-none [&::-webkit-details-marker]:hidden">
        <Ellipsis size={18} />
      </summary>
      <div className="absolute end-0 top-full mt-1 z-30 card ds-elev-pop p-1.5 flex flex-col min-w-44 sheet-in"
        onClick={() => { if (ref.current) ref.current.open = false; }}>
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
    <div className="inline-flex max-w-full gap-1 overflow-x-auto scroll-thin bg-panel border border-hairline shadow-[var(--shadow-card)] rounded-lg p-1 self-start" role="tablist">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={`min-h-11 whitespace-nowrap px-4 rounded-lg text-sm transition-colors ${value === o.value
            ? "bg-[var(--c-active-bg)] text-[var(--c-active-fg)] font-bold shadow-[var(--shadow-card)]"
            : "text-grey font-semibold hover:text-ink"}`}>
          {o.label}{o.count != null ? <span className="opacity-75 font-bold"> · {ar(o.count)}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center py-8 gap-2 text-center">
      <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"
        className="w-8 h-8 text-grey"><path d="M4 19V5m0 14h16M8 15l3-4 3 2 4-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <p className="text-sm text-grey">{children}</p>
    </div>
  );
}

/** KPI — نفس كروت StatStrip المنفصلة، اسم قديم لتوافق الاستدعاءات. */
export function KpiRow({ items }: {
  items: { label: string; value: ReactNode; sub?: string;
    tone?: "danger" | "warn" | "success" }[];
}) {
  return <StatStrip items={items} />;
}

/** أشرطة حالة رصينة ٩٠: ليبل ورقم فوق شريط رفيع — قرمزي للعاجل
 *  ورمادي للباقي، من غير وردي ولا تهشير. */
export function StatusBars({ items }: {
  items: { label: string; value: number; max: number; meta?: string;
    tone?: "danger" | "grey" | "accent"; peach?: boolean }[];
}) {
  return (
    <div className="flex flex-col gap-4">
      {items.map((s) => {
        const tone = s.tone ?? (s.peach ? "grey" : "grey");
        return (
        <div key={s.label}>
          <div className="flex items-baseline gap-2.5 mb-1.5">
            <b className="font-semibold text-sm">{s.label}</b>
            {s.meta ? <span className="text-xs text-grey">{s.meta}</span> : null}
            <b className={`ms-auto text-lg leading-none ${tone === "danger" && s.value > 0 ? "text-danger" : ""}`}>{ar(s.value)}</b>
          </div>
          <div className={`status-bar !h-[8px] ${tone === "grey" ? "peach" : ""}`} aria-hidden>
            <i style={{ width: `${Math.min(100, s.max ? (s.value / s.max) * 100 : 0)}%` }} />
          </div>
        </div>);
      })}
    </div>
  );
}

/* منتقي تاريخ عربي ٩١ — بديل حقول المتصفح الغربية في كل حتة:
   نفس شكل الحقل (أبيض، هيرلاين، radius ٨)، تقويم شهري بأرقام
   مشرقية، شهر/سنة من قوائم، النهاردة/مسح، إغلاق بره وEsc.
   القيمة دايمًا ISO (YYYY-MM-DD) زي الحقل الأصلي بالظبط. */
const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
  "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const MONTHS_EN = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];
const DAYS_AR = ["أحد", "اثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة", "سبت"];
const DAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAYS_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const WEEKDAYS_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pad2 = (n: number) => String(n).padStart(2, "0");
const isoOf = (y: number, m: number, d: number) => `${y}-${pad2(m + 1)}-${pad2(d)}`;
const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
const parseIso = (v: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || "");
  return m ? { y: +m[1], m: +m[2] - 1, d: +m[3] } : null;
};
export const dateLabel = (iso: string) => {
  const p = parseIso(iso);
  if (!p) return "";
  const en = false; // المصدر عربي دايمًا — مترجم DOM بيقلبه إنجليزي زي باقي النظام
  const wd = new Date(p.y, p.m, p.d).getDay();
  return `${en ? WEEKDAYS_EN[wd] : WEEKDAYS_AR[wd]}، ${ar(p.d)} ${en ? MONTHS_EN[p.m] : MONTHS_AR[p.m]} ${ar(p.y)}`;
};

function Calendar({ value, min, max, onPick }: {
  value: string; min?: string; max?: string; onPick: (iso: string) => void;
}) {
  const en = false; // المصدر عربي دايمًا — مترجم DOM بيقلبه إنجليزي زي باقي النظام
  const sel = parseIso(value);
  const today = todayIso();
  const tp = parseIso(today)!;
  const [view, setView] = useState(() => sel ?? tp);
  useEffect(() => { if (sel) setView(sel); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const firstDow = new Date(view.y, view.m, 1).getDay();
  const daysInMonth = new Date(view.y, view.m + 1, 0).getDate();
  const maxY = (parseIso(max || "") ?? tp).y + 2;
  const minY = Math.min((parseIso(min || "") ?? tp).y, tp.y) - 70;
  const years = Array.from({ length: maxY - minY + 1 }, (_, i) => maxY - i);
  const move = (dm: number) => {
    const d = new Date(view.y, view.m + dm, 1);
    setView({ y: d.getFullYear(), m: d.getMonth(), d: 1 });
  };
  const PrevIcon = en ? ChevronLeft : ChevronRight;
  const NextIcon = en ? ChevronRight : ChevronLeft;
  return (
    <div>
      <div className="flex items-center gap-1.5 mb-3">
        <button type="button" aria-label={en ? "Previous month" : "الشهر اللي فات"}
          onClick={() => move(-1)}
          className="btn btn-ghost btn-sm !px-2 !min-w-10 shrink-0"><PrevIcon size={17} /></button>
        <select aria-label={en ? "Month" : "الشهر"} value={view.m}
          onChange={(e) => setView({ ...view, m: Number(e.target.value) })}
          className="flex-1 min-w-0 !min-h-11 font-semibold">
          {(en ? MONTHS_EN : MONTHS_AR).map((name, i) =>
            <option key={name} value={i}>{name}</option>)}
        </select>
        <select aria-label={en ? "Year" : "السنة"} value={view.y}
          onChange={(e) => setView({ ...view, y: Number(e.target.value) })}
          className="w-28 shrink-0 !min-h-11 font-semibold">
          {years.map((y) => <option key={y} value={y}>{ar(y)}</option>)}
        </select>
        <button type="button" aria-label={en ? "Next month" : "الشهر اللي جاي"}
          onClick={() => move(1)}
          className="btn btn-ghost btn-sm !px-2 !min-w-10 shrink-0"><NextIcon size={17} /></button>
      </div>
      <div className="grid grid-cols-7 gap-1 mb-1" aria-hidden>
        {(en ? DAYS_EN : DAYS_AR).map((d) => (
          <span key={d} className="text-center text-xs font-bold text-grey py-1">{d}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1" role="grid">
        {Array.from({ length: firstDow }, (_, i) => <span key={`x${i}`} />)}
        {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => {
          const iso = isoOf(view.y, view.m, d);
          const disabled = Boolean((max && iso > max) || (min && iso < min));
          const isSel = iso === value;
          const isToday = iso === today;
          return (
            <button key={d} type="button" disabled={disabled} title={(disabled) ? "كمّل البيانات المطلوبة الأول" : undefined}
              aria-label={dateLabel(iso)} aria-pressed={isSel}
              onClick={() => onPick(iso)}
              className={`min-h-11 rounded-lg text-sm font-semibold transition-colors ${
                isSel ? "bg-[var(--c-active-bg)] text-[var(--c-active-fg)] font-bold"
                : disabled ? "text-grey bg-panel2 cursor-not-allowed"
                : isToday ? "border border-accent text-accent font-bold hover:bg-panel2"
                : "hover:bg-panel2"}`}>
              {ar(d)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function PickerShell({ label, placeholder, ariaLabel, children, footer }: {
  label: string; placeholder: string; ariaLabel?: string;
  children: (close: () => void) => ReactNode; footer?: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [flipUp, setFlipUp] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", esc);
    };
  }, [open ]);
  const close = () => setOpen(false);
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-label={ariaLabel} aria-haspopup="dialog" aria-expanded={open}
        onClick={() => {
          // الحقل تحت الشاشة: التقويم يفتح لفوق بدل ما يقع بره
          const r = ref.current?.getBoundingClientRect();
          setFlipUp(Boolean(r && window.innerHeight - r.bottom < 460 && r.top > 460));
          setOpen((v) => !v);
        }}
        className={`w-full min-h-11 flex items-center gap-2.5 bg-panel2 border border-transparent rounded-lg px-[13px] py-2 text-start ${
          open ? "border-accent" : "border-hairline"}`}>
        <CalendarDays size={17} className="text-grey shrink-0" />
        <span className={`flex-1 min-w-0 truncate font-semibold ${label ? "" : "text-grey"}`}>
          {label || placeholder}
        </span>
      </button>
      {open && (
        <div role="dialog" aria-label={ariaLabel || placeholder}
          className={`absolute start-0 z-40 card ds-elev-pop p-3 w-[min(340px,calc(100vw-32px))] sheet-in ${flipUp ? "bottom-full mb-2" : "top-full mt-2"}`}>
          {children(close)}
          {footer ? (
            <div className="flex items-center gap-2 mt-3 pt-3 border-t border-hairline">
              {footer(close)}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

export function DatePicker({ value, onChange, min, max, ariaLabel, allowEmpty = false }: {
  value: string; onChange: (iso: string) => void;
  min?: string; max?: string; ariaLabel?: string; allowEmpty?: boolean;
}) {
  const en = false; // المصدر عربي دايمًا — مترجم DOM بيقلبه إنجليزي زي باقي النظام
  return (
    <PickerShell label={dateLabel(value)} placeholder={en ? "Pick a date" : "اختار التاريخ"}
      ariaLabel={ariaLabel}
      footer={(close) => (<>
        <button type="button" className="btn btn-ghost btn-sm flex-1"
          onClick={() => { onChange(todayIso()); close(); }}>{en ? "Today" : "النهاردة"}</button>
        {allowEmpty && value ? (
          <button type="button" className="btn btn-quiet btn-sm"
            onClick={() => { onChange(""); close(); }}>{en ? "Clear" : "مسح"}</button>
        ) : null}
      </>)}>
      {(close) => (
        <Calendar value={value} min={min} max={max}
          onPick={(iso) => { onChange(iso); close(); }} />
      )}
    </PickerShell>
  );
}

/** ميعاد كامل (تاريخ + ساعة) — قيمة datetime-local زي الأصلية. */
export function DateTimePicker({ value, onChange, ariaLabel }: {
  value: string; onChange: (v: string) => void; ariaLabel?: string;
}) {
  const en = false; // المصدر عربي دايمًا — مترجم DOM بيقلبه إنجليزي زي باقي النظام
  const [datePart, timePart] = (value || "").split("T");
  const [hh, mm] = (timePart || "12:00").split(":").map(Number);
  const hour12 = hh % 12 === 0 ? 12 : hh % 12;
  const pm = hh >= 12;
  const label = datePart
    ? `${dateLabel(datePart)} · ${ar(hour12)}:${ar(pad2(mm))} ${en ? (pm ? "PM" : "AM") : (pm ? "مساءً" : "صباحًا")}`
    : "";
  const setTime = (h24: number, min: number) => {
    if (!datePart) return;
    onChange(`${datePart}T${pad2(h24)}:${pad2(min)}`);
  };
  return (
    <PickerShell label={label} placeholder={en ? "Pick date & time" : "اختار الميعاد"}
      ariaLabel={ariaLabel}
      footer={(close) => (
        <button type="button" className="btn btn-primary btn-sm flex-1" disabled={!datePart} title={(!datePart) ? "كمّل البيانات المطلوبة الأول" : undefined}
          onClick={close}>{en ? "Done" : "تمام"}</button>
      )}>
      {() => (<>
        <Calendar value={datePart || ""} min={todayIso()}
          onPick={(iso) => onChange(`${iso}T${pad2(hh)}:${pad2(mm)}`)} />
        <div className="flex items-center gap-2 mt-3 pt-3 border-t border-hairline">
          <span className="text-sm font-bold text-grey shrink-0">{en ? "Time" : "الميعاد"}</span>
          <select aria-label={en ? "Hour" : "الساعة"} value={hour12} disabled={!datePart} title={(!datePart) ? "كمّل البيانات المطلوبة الأول" : undefined}
            onChange={(e) => setTime((Number(e.target.value) % 12) + (pm ? 12 : 0), mm)}
            className="flex-1 min-w-0 !min-h-11 font-semibold">
            {Array.from({ length: 12 }, (_, i) => i + 1).map((h) =>
              <option key={h} value={h}>{ar(h)}</option>)}
          </select>
          <span className="font-bold" aria-hidden>:</span>
          <select aria-label={en ? "Minutes" : "الدقائق"} value={mm} disabled={!datePart} title={(!datePart) ? "كمّل البيانات المطلوبة الأول" : undefined}
            onChange={(e) => setTime(hh, Number(e.target.value))}
            className="flex-1 min-w-0 !min-h-11 font-semibold">
            {[0, 15, 30, 45].map((m) => <option key={m} value={m}>{ar(pad2(m))}</option>)}
          </select>
          <div className="inline-flex gap-1 bg-panel border border-hairline rounded-lg p-1 shrink-0" role="group"
            aria-label={en ? "AM or PM" : "صباحًا ولا مساءً"}>
            {([false, true] as const).map((isPm) => (
              <button key={String(isPm)} type="button" disabled={!datePart} title={(!datePart) ? "كمّل البيانات المطلوبة الأول" : undefined} aria-pressed={pm === isPm}
                onClick={() => setTime((hour12 % 12) + (isPm ? 12 : 0), mm)}
                className={`min-h-11 px-3 rounded-lg text-sm font-semibold ${
                  pm === isPm ? "bg-[var(--c-active-bg)] text-[var(--c-active-fg)] font-bold" : "text-grey"}`}>
                {en ? (isPm ? "PM" : "AM") : (isPm ? "مساءً" : "صباحًا")}
              </button>
            ))}
          </div>
        </div>
      </>)}
    </PickerShell>
  );
}
