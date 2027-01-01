"use client";
/* حالة اليوم ٨٦ — نظام OJO الرصين + طبقة منتج حقيقية:
   رادار قرارات عاجلة فوق (اسم+رقم+فعل)، «يوم الملكة» إيقاع حي من فجر
   المصنع لذروة البيع للإقفال بعلامة دلوقتي، إيرادات الفروع، آخر معاملات
   وتنبيهات مخزون بفعل، وقرارات ERX كاملة تحت. صفر معلومة ضاعت. */
import { useState } from "react";
import {
  Banknote, CakeSlice, ChefHat, ChevronLeft, Download,
  Store, TrendingDown, TrendingUp, TriangleAlert,
} from "lucide-react";
import type { Snapshot } from "@/lib/types";
import { erxActions } from "@/lib/domain/erx";
import { ar, egp, pct, formatLocale } from "@/lib/format";
import { translateText } from "@/lib/i18n";
import { Sparkline } from "./shared";
import { isLate } from "./cakes";
import { PageHeader, Section, StatStrip, StatusBadge, DataTable, Empty, StatusBars } from "./ui";
import { OpsPlan } from "./ops-panel";

export type Screen = "today" | "simple" | "pos" | "production" | "branches" | "cakes"
  | "catalog" | "inventory" | "shifts" | "owner" | "executive" | "accounting"
  | "growth" | "settings";


type Lane = "all" | "now" | "today" | "plan";
const LANE_LABEL: Record<string, string> = { now: "دلوقتي", today: "النهاردة", plan: "خطة" };

/** ميعاد القرار بكلام المحل: فات من قد إيه أو باقي قد إيه. */
function dueLabel(iso: string): string {
  const diff = new Date(iso).getTime() - Date.now();
  const h = Math.round(Math.abs(diff) / 3600_000);
  const span = h < 1 ? "أقل من ساعة" : h < 24 ? `${ar(h)} ساعة` : `${ar(Math.round(h / 24))} يوم`;
  return diff < 0 ? `ميعاده فات من ${span}` : `ميعاده بعد ${span}`;
}

function Decisions({ data, go }: { data: Snapshot; go: (s: Screen, sub?: string) => void }) {
  const [lane, setLane] = useState<Lane>("all");
  const [all, setAll] = useState(false);
  const actions = erxActions(data);
  const filtered = lane === "all" ? actions : actions.filter((a) => a.lane === lane);
  const shown = all ? filtered : filtered.slice(0, 6);
  const tabs: { id: Lane; label: string; count: number }[] = [
    { id: "all", label: "الكل", count: actions.length },
    { id: "now", label: "دلوقتي", count: actions.filter((a) => a.lane === "now").length },
    { id: "today", label: "النهاردة", count: actions.filter((a) => a.lane === "today").length },
    { id: "plan", label: "خطة", count: actions.filter((a) => a.lane === "plan").length },
  ];
  return (
    <section className="bg-panel border border-hairline rounded-lg shadow-[var(--shadow-card)] p-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex-1 min-w-0">
          <h2 className="display text-lg font-bold leading-tight">محتاج تصرف دلوقتي</h2>
          <p className="text-sm text-grey mt-0.5">
            {actions.length ? `${ar(actions.length)} قرار مرتب بالأهمية والفلوس` : "مفيش حاجة محتاجة قرار"}
          </p>
        </div>
        <span className="badge badge-accent">{ar(actions.filter((a) => a.lane === "now").length)} عاجل</span>
      </div>
      <div className="flex gap-1 mt-4 bg-panel2/70 rounded-lg p-1 overflow-x-auto scroll-thin" role="tablist" aria-label="تصنيف القرارات">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={lane === t.id}
            onClick={() => { setLane(t.id); setAll(false); }}
            className={`flex-1 whitespace-nowrap h-11 px-4 rounded-lg text-sm font-semibold transition-colors ${lane === t.id
              ? "bg-accent text-onaccent" : "text-grey hover:text-ink"}`}>
            {t.label} <span className="opacity-80 font-bold">{ar(t.count)}</span>
          </button>
        ))}
      </div>
      {!filtered.length ? <Empty>مفيش حاجة في التصنيف ده دلوقتي.</Empty> : (
        <ul className="mt-2 divide-y divide-hairline">
          {shown.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5 py-3.5">
              <span aria-hidden className={`grid place-items-center w-10 h-10 rounded-full shrink-0 text-sm font-black ${a.lane === "now"
                ? "bg-danger-soft text-danger" : a.lane === "today"
                ? "bg-warnsoft text-warndeep" : "bg-peachsoft text-accent"}`}>
                <TriangleAlert size={17} />
              </span>
              <div className="flex-1 min-w-[62%] sm:min-w-0">
                <p className="font-bold leading-snug">{a.text}</p>
                <p className="text-sm text-grey leading-snug break-words">{a.meta}</p>
              </div>
              <span className="hidden sm:block">
                <StatusBadge tone={a.lane === "now" ? "danger" : a.lane === "today" ? "warn" : "info"}>
                  {LANE_LABEL[a.lane]}
                </StatusBadge>
              </span>
              {a.impactBasis === "measured" && a.impactPiasters > 0
                ? <span className="font-black whitespace-nowrap">{egp(a.impactPiasters)} ج</span>
                : <StatusBadge tone="muted">أثر غير مقاس</StatusBadge>}
              <button onClick={() => go(a.screen as Screen, a.sub)}
                className="flex items-center gap-1 min-h-11 ps-4 pe-3 rounded-lg border border-hairline bg-panel text-ink text-sm font-bold shrink-0 hover:border-accent hover:text-accent transition-colors">
                {a.action} <ChevronLeft size={15} className="ltr:rotate-180" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {filtered.length > 6 ? (
        <button className="btn btn-quiet btn-sm mt-2" onClick={() => setAll((v) => !v)}>
          {all ? "شوف أقل" : `شوف الباقي — لسه ${ar(filtered.length - 6)}`}
        </button>
      ) : null}
    </section>
  );
}

function KpiCard({ icon: Icon, label, value, delta, up, sub, tint }: {
  icon: typeof Banknote; label: string; value: string;
  delta?: string; up?: boolean; sub: string; tint: string;
}) {
  return (
    <section className="bg-panel border border-hairline rounded-lg shadow-[var(--shadow-card)] p-4 min-w-0">
      <div className="flex items-center justify-between gap-2.5">
        <span className="text-sm font-semibold text-grey">{label}</span>
        <span aria-hidden className={`grid place-items-center w-8 h-8 rounded-lg shrink-0 ${tint}`}>
          <Icon size={16} strokeWidth={2} />
        </span>
      </div>
      <div className="flex items-end justify-between gap-2.5 mt-3.5 flex-wrap">
        <b className="text-2xl sm:text-[30px] leading-none font-black tracking-tight break-words">{value}</b>
        {delta ? (
          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-black ${up
            ? "bg-successsoft text-successdeep" : "bg-danger-soft text-danger"}`}>
            {up ? <TrendingUp size={13} /> : <TrendingDown size={13} />}{delta}
          </span>
        ) : null}
        <p className="text-sm text-grey leading-snug text-end ms-auto max-w-[52%]">{sub}</p>
      </div>
    </section>
  );
}

export function Today({ data, branchId, setBranchId, day, setDay, go }: {
  data: Snapshot; branchId: string; setBranchId: (v: string) => void;
  day: string; setDay: (v: string) => void; go: (s: Screen, sub?: string) => void;
}) {
  const role = data.user.role;
  const shops = data.branches.filter((b) => b.kind === "SHOP");
  const scoped = branchId === "all" ? data.branchDay
    : data.branchDay.filter((b) => b.branchId === branchId);
  const sales = scoped.reduce((a, b) => a + (day === "today" ? b.salesPiasters : b.yesterdayPiasters), 0);
  const other = scoped.reduce((a, b) => a + (day === "today" ? b.yesterdayPiasters : b.salesPiasters), 0);
  const invoices = scoped.reduce((a, b) => a + b.invoices, 0);
  const openShifts = data.shifts.filter((x) => x.status === "OPEN"
    && (branchId === "all" || x.branchId === branchId));
  const drawer = openShifts.reduce((a, x) => a + (x.expectedNowPiasters ?? 0), 0);
  const openCakes = data.cakes.filter((c) => c.status !== "DELIVERED" && c.status !== "CANCELLED");
  const late = openCakes.filter(isLate).length;
  const dueToday = openCakes.filter((c) =>
    new Date(c.pickupAt).toDateString() === new Date().toDateString()).length;
  const runsToday = data.production.filter((x) =>
    new Date(x.createdAt).toDateString() === new Date().toDateString()).length;
  const pendingTransfers = data.transfers.filter((t) => t.status === "PENDING").length;
  const deltaPct = other ? ((sales - other) / other) * 100 : null;
  const branchName = branchId === "all" ? "كل الفروع"
    : shops.find((b) => b.id === branchId)?.name ?? "كل الفروع";
  const peak = Math.max(...data.hourly, 0);
  const peakHour = peak ? data.hourly.indexOf(peak) + 8 : null;
  const hourLabel = (h: number) => h === 12 ? "١٢ ظهرًا" : h < 12 ? `${ar(h)} ص` : `${ar(h - 12)} م`;
  const nowHour = Number(new Intl.DateTimeFormat("en-GB",
    { hour: "numeric", hour12: false, timeZone: "Africa/Cairo" }).format(new Date()));
  const actions = erxActions(data);
  const radar = actions.filter((a) => a.lane !== "plan").slice(0, 3);
  const stockAlerts = data.inventory
    .filter((i) => (branchId === "all" || i.branchId === branchId)
      && (i.qtyMilli <= i.minStockQtyMilli
        || (i.expiresAt && new Date(i.expiresAt).getTime() - Date.now() < 48 * 3600e3)))
    .slice(0, 5);
  const qtyLabel = (i: typeof stockAlerts[number]) => {
    const q = i.qtyMilli / 1000;
    const unit = i.isIngredient ? (i.baseUnit ?? "") : i.sellBy === "KILO" ? "كيلو" : "قطعة";
    return `${ar(Math.round(q * 10) / 10)} ${unit}`.trim();
  };
  const recent = data.recentSales
    .filter((x) => branchId === "all" || x.branchId === branchId).slice(0, 5);
  const saleTime = (iso: string) => new Intl.DateTimeFormat("ar-EG",
    { hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" }).format(new Date(iso));

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-hairline pb-4">
        <div>
          <h1 className="display text-2xl font-bold leading-tight">حالة اليوم</h1>
          <p className="text-grey text-sm mt-1 font-medium">{data.todayLabel} · {branchName}
            {data.demoData ? " · بيانات تجريبية" : ""}</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
        {role !== "FACTORY" ? (
          <button onClick={() => go("pos")}
            className="px-4 min-h-11 rounded-lg bg-[var(--c-active-bg)] text-[var(--c-active-fg)] text-sm font-bold shrink-0">
            افتح الكاشير
          </button>
        ) : null}
        {role !== "FACTORY" ? (
          <div className="flex items-center gap-2 bg-panel border border-hairline rounded-lg px-4 py-2 shadow-[var(--shadow-card)] shrink-0" role="tablist" aria-label="اليوم">
            {[["today", "اليوم"], ["yesterday", "أمس"]].map(([v, l]) => (
              <button key={v} role="tab" aria-selected={day === v} onClick={() => setDay(v)}
                className={`px-4 min-h-11 rounded-lg text-sm font-semibold transition-colors ${day === v
                  ? "bg-[var(--c-active-bg)] text-[var(--c-active-fg)]" : "text-grey hover:text-ink"}`}>{l}</button>
            ))}
          </div>
        ) : null}
        </div>
      </header>

      {/* أرقام اليوم الأربعة — رجعت زي ما كانت قبل ٨٦ */}
      {role !== "FACTORY" ? (
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
          <KpiCard icon={Banknote} label={`مبيعات ${day === "today" ? "اليوم" : "أمس"}`}
            value={`${egp(sales)} ج`}
            delta={deltaPct != null ? `${pct(Math.abs(deltaPct), 1)}` : undefined}
            up={(deltaPct ?? 0) >= 0}
            sub={`${day === "today" ? "أمس" : "اليوم"} كانت ${egp(other)} ج`}
            tint="bg-peachsoft text-accent" />
          <KpiCard icon={Store} label="الفواتير" value={ar(invoices)}
            sub={invoices ? `متوسط الفاتورة ${egp(Math.round(sales / invoices))} ج` : "لسه مفيش فواتير"}
            tint="bg-info-soft text-info" />
          <KpiCard icon={CakeSlice} label="تورت مفتوحة" value={ar(openCakes.length)}
            delta={late ? `${ar(late)} متأخرة` : undefined} up={false}
            sub={dueToday ? `${ar(dueToday)} استلام النهاردة` : "مفيش استلام النهاردة"}
            tint="bg-peachsoft text-accent" />
          <KpiCard icon={Banknote} label="الأدراج دلوقتي" value={`${egp(drawer)} ج`}
            sub={`${ar(openShifts.length)} وردية مفتوحة`}
            tint="bg-successsoft text-successdeep" />
        </div>
      ) : null}

      {/* رادار المشاكل — أهم ٣ قرارات دلوقتي */}
      {radar.length ? (
        <section aria-label="قرارات عاجلة">
          <div className="flex items-center gap-2 mb-4"><TriangleAlert size={20} className="text-accent" /><h2 className="display text-lg font-bold">قرارات عاجلة</h2></div>
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            {radar.map((a) => (
              <article key={a.id}
                className="bg-panel border border-hairline border-s-4 border-s-accent rounded-lg shadow-[var(--shadow-card)] p-4 flex flex-col justify-between transition-colors">
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-3 mb-1">
                    <p className="font-bold text-base leading-snug min-w-0">{a.text}</p>
                    <StatusBadge tone={a.lane === "now" ? "danger" : a.lane === "today" ? "warn" : "info"}>
                      {LANE_LABEL[a.lane]}
                    </StatusBadge>
                  </div>
                  <p className="text-sm text-grey leading-relaxed font-medium">{a.meta}</p>
                  {a.why && a.why !== a.meta
                    ? <p className="text-sm leading-relaxed mt-1">{a.why}</p> : null}
                  <div className="flex items-end justify-between gap-3 mt-3 mb-4">
                    {a.impactBasis === "measured" && a.impactPiasters > 0
                      ? <p className="font-bold text-accent">{egp(a.impactPiasters)} ج على المحك</p>
                      : <StatusBadge tone="muted">أثر غير مقاس</StatusBadge>}
                    {a.dueAt ? <p className="text-sm text-grey font-medium whitespace-nowrap">{dueLabel(a.dueAt)}</p> : null}
                  </div>
                </div>
                <button onClick={() => go(a.screen as Screen, a.sub)}
                  className="w-full min-h-11 py-2.5 px-4 rounded-lg border border-hairline bg-panel font-bold text-sm hover:bg-accent hover:text-onaccent transition-colors">
                  {a.action}
                </button>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {/* إيرادات الفروع */}
      {role !== "FACTORY" ? (
        <section aria-label="إيرادات اليوم">
          <div className="flex flex-wrap items-center gap-2 mb-4"><TrendingUp size={20} /><h2 className="display text-lg font-bold">إيرادات {day === "today" ? "اليوم" : "أمس"}</h2>
            {branchId !== "all" ? <button onClick={() => setBranchId("all")} className="btn btn-ghost btn-sm ms-auto">كل الفروع</button> : null}</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <article className="bg-panel border border-hairline rounded-lg shadow-[var(--shadow-card)] p-4 flex flex-col">
              <p className="text-sm font-medium text-grey mb-1">إجمالي الإيرادات</p>
              <b className="display block text-3xl font-bold text-accent mt-1 leading-none">{egp(sales)} ج</b>
              {deltaPct != null ? (
                <p className={`text-sm font-bold mt-2.5 ${deltaPct >= 0 ? "text-successdeep" : "text-danger"}`}>
                  {deltaPct >= 0 ? "+" : "−"}{pct(Math.abs(deltaPct), 1)} عن {day === "today" ? "أمس" : "اليوم"}
                </p>
              ) : null}
              <p className="text-sm text-grey mt-1">{ar(invoices)} فاتورة
                {invoices ? ` · متوسط ${egp(Math.round(sales / Math.max(invoices, 1)))} ج` : ""}</p>
              {scoped.length ? (
                <p className="text-sm text-grey mt-auto pt-3 flex items-center justify-between gap-2">
                  <span>{ar(scoped.length)} فرع</span>
                  <span className="font-semibold text-ink text-end">
                    الأعلى {shops.find((x) => x.id === [...scoped].sort((a, b) =>
                      (day === "today" ? b.salesPiasters : b.yesterdayPiasters) -
                      (day === "today" ? a.salesPiasters : a.yesterdayPiasters))[0]?.branchId)?.name ?? ""}
                  </span>
                </p>
              ) : null}
            </article>
            {scoped.map((b) => (
              <button key={b.branchId} onClick={() => setBranchId(branchId === b.branchId ? "all" : b.branchId)}
                aria-pressed={branchId === b.branchId}
                className={`bg-panel border rounded-lg shadow-[var(--shadow-card)] p-4 text-start hover:border-accent transition-colors ${branchId === b.branchId ? "border-accent ring-1 ring-accent" : "border-hairline"}`}>
                <p className="text-sm font-semibold text-grey">
                  فرع {shops.find((x) => x.id === b.branchId)?.name ?? ""}
                </p>
                <b className="display block text-2xl font-bold mt-1 leading-none">
                  {egp(day === "today" ? b.salesPiasters : b.yesterdayPiasters)} ج
                </b>
                <p className="text-sm text-grey mt-2.5">{ar(b.invoices)} فاتورة · كاش {egp(b.cashPiasters)} ج</p>
                <p className="text-sm text-grey mt-1">هالك {pct(b.wastePct, 1)} · مرتجعات {ar(b.returnsTodayCount)} ({egp(b.returnsTodayPiasters)} ج)</p>
                <span className="flex items-center gap-2 mt-3">
                  <span className="status-bar !h-[10px] flex-1" aria-hidden>
                    <i style={{ width: `${sales ? Math.round(((day === "today" ? b.salesPiasters : b.yesterdayPiasters) / sales) * 100) : 0}%` }} />
                  </span>
                  <small className="text-grey font-semibold">{sales ? pct(((day === "today" ? b.salesPiasters : b.yesterdayPiasters) / sales) * 100) : pct(0)} من الإجمالي</small>
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <KpiCard icon={ChefHat} label="تشغيلات النهاردة" value={ar(runsToday)}
            sub={`هالك الفترة ${pct(data.owner.wastePct, 1)}`} tint="bg-peachsoft text-accent" />
          <KpiCard icon={TriangleAlert} label="هالك الفترة" value={pct(data.owner.wastePct, 1)}
            delta={data.owner.wastePct > data.wasteLimitBps / 100 ? "فوق الحد" : "تحت الحد"}
            up={data.owner.wastePct <= data.wasteLimitBps / 100}
            sub={`الحد المسموح ${pct(data.wasteLimitBps / 100)}`} tint="bg-warnsoft text-warndeep" />
          <KpiCard icon={CakeSlice} label="تورت مفتوحة" value={ar(openCakes.length)}
            sub={late ? `${ar(late)} متأخرة` : "مفيش متأخر"} tint="bg-peachsoft text-accent" />
          <KpiCard icon={Store} label="تحويلات مستنية" value={ar(pendingTransfers)}
            sub={pendingTransfers ? "مستنية اعتماد" : "مفيش مستني"} tint="bg-info-soft text-info" />
        </div>
      )}

      {/* تقدم البيع + حالة الشغل + روح على طول — رجعوا زي قبل ٨٦ */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        <section className="lg:col-span-2 bg-panel border border-hairline rounded-lg shadow-[var(--shadow-card)] p-4 min-w-0" aria-label="تقدم البيع">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h2 className="display text-lg font-bold">تقدم البيع</h2>
            <span className="badge badge-accent">
              أعلى ساعة {peakHour ? `${hourLabel(peakHour)} · ${egp(peak)} ج` : `${egp(peak)} ج`}
            </span>
          </div>
          <p className="text-sm text-grey mt-0.5">النهاردة لحد دلوقتي، ساعة بساعة · دلوقتي {hourLabel(nowHour)}</p>
          <div className="mt-3">
            <Sparkline points={data.hourly.map((v) => Math.max(0, v / 100))}
              id="today-hourly" height={140} currentHourDot startHour={8} />
          </div>
          <div className="flex justify-between text-xs text-grey mt-1" aria-hidden>
            <span>{hourLabel(8)}</span><span>{hourLabel(10)}</span><span>{hourLabel(12)}</span>
            <span>{hourLabel(14)}</span><span>{hourLabel(16)}</span><span>{hourLabel(18)}</span>
            <span>{hourLabel(20)}</span>
          </div>
          {peak === 0 ? <p className="text-sm text-grey mt-2">لسه مفيش بيع متسجل النهاردة</p> : null}
        </section>

        <div className="flex flex-col gap-4 min-w-0">
          <section className="bg-panel border border-hairline rounded-lg shadow-[var(--shadow-card)] p-4" aria-label="حالة الشغل">
            <h2 className="display text-lg font-bold">حالة الشغل</h2>
            <p className="text-sm text-grey mt-0.5">{branchName} · {data.todayLabel}</p>
            <ul className="mt-3 flex flex-col gap-3">
              {[
                { label: "تورت مفتوحة", value: ar(openCakes.length),
                  sub: late ? `${ar(late)} متأخرة` : "مفيش متأخر", screen: "cakes" as Screen },
                { label: "تحويلات مستنية", value: ar(pendingTransfers),
                  sub: pendingTransfers ? "مستنية اعتماد" : "مفيش مستني", screen: "branches" as Screen },
                { label: "تشغيلات النهاردة", value: ar(runsToday),
                  sub: `هالك الفترة ${pct(data.owner.wastePct, 1)}`, screen: "production" as Screen },
              ].map((r) => (
                <li key={r.label}>
                  <button onClick={() => go(r.screen)}
                    className="w-full flex items-center justify-between gap-3 text-start min-h-11 py-1">
                    <span className="min-w-0">
                      <span className="block font-semibold truncate">{r.label}</span>
                      <span className="block text-sm text-grey truncate">{r.sub}</span>
                    </span>
                    <b className="text-xl font-black shrink-0">{r.value}</b>
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section className="bg-panel border border-hairline rounded-lg shadow-[var(--shadow-card)] p-4" aria-label="روح على طول">
            <h2 className="display text-lg font-bold mb-2">روح على طول</h2>
            <ul className="flex flex-col">
              {[
                { label: "خطة بكرة والإنتاج", sub: `هالك الفترة ${pct(data.owner.wastePct, 1)}`, screen: "production" as Screen },
                { label: "طلبات التورت", sub: `${ar(openCakes.length)} مفتوحة${late ? ` · ${ar(late)} متأخرة` : ""}`, screen: "cakes" as Screen },
                { label: "الفروع والتحويلات", sub: `${ar(pendingTransfers)} مستنية اعتماد`, screen: "branches" as Screen },
                { label: "المخزون والصلاحية", sub: "اللي قرب يخلص واللي بينتهي", screen: "inventory" as Screen },
                { label: "تقارير المالك", sub: "المبيعات والهامش والهالك", screen: "owner" as Screen },
              ].filter((r) => role !== "FACTORY" || r.screen !== "owner").map((r) => (
                <li key={r.label} className="border-b border-hairline last:border-0">
                  <button onClick={() => go(r.screen)}
                    className="w-full flex items-center justify-between gap-3 text-start min-h-11 py-2.5">
                    <span className="min-w-0">
                      <span className="block font-semibold truncate">{r.label}</span>
                      <span className="block text-sm text-grey truncate">{r.sub}</span>
                    </span>
                    <ChevronLeft size={16} className="text-grey shrink-0 ltr:rotate-180" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>

      {/* آخر معاملات + تنبيهات مخزون */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
        <section className="lg:col-span-2 min-w-0">
          <div className="flex items-center justify-between mb-4">
            <h2 className="display text-lg font-bold">آخر ٥ معاملات</h2>
            <button onClick={() => go("pos")} className="text-accent text-sm font-bold hover:underline flex items-center gap-1 min-h-11 px-2">الكاشير<ChevronLeft size={16} className="ltr:rotate-180" /></button>
          </div>
          <div className="bg-panel border border-hairline rounded-lg overflow-hidden shadow-[var(--shadow-card)]">
          {recent.length ? (
            <div className="table-scroll">
              <table>
                <thead><tr><th>الوقت</th><th>الفرع</th><th>الطلب</th><th>الدفع</th><th>المبلغ</th></tr></thead>
                <tbody>
                  {recent.map((x) => (
                    <tr key={x.id}>
                      <td className="whitespace-nowrap">{saleTime(x.createdAt)}</td>
                      <td className="font-semibold">{shops.find((b) => b.id === x.branchId)?.name ?? "—"}</td>
                      <td>{x.lines.map((l) => `${ar(Math.round(l.qtyMilli / 100) / 10)} ${l.productName}`).slice(0, 2).join("، ") || x.code}
                        {x.discountPiasters > 0 ? <span className="text-grey"> · خصم {egp(x.discountPiasters)} ج</span> : null}</td>
                      <td className="whitespace-nowrap">{x.payments.map((p) =>
                        p.method === "CASH" ? "كاش" : p.method === "CARD" ? "فيزا" : "محفظة").join(" + ")}</td>
                      <td className="font-black whitespace-nowrap">{egp(x.totalPiasters)} ج</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty>لسه مفيش معاملات النهاردة.</Empty>}
          </div>
        </section>

        <section className="min-w-0">
          <div className="flex items-center gap-2 mb-4"><TriangleAlert size={20} className="text-accent" /><h2 className="display text-lg font-bold">تنبيهات المخزون</h2></div>
          <div className="bg-panel border border-hairline rounded-lg shadow-[var(--shadow-card)] overflow-hidden p-2">
            {stockAlerts.length ? (
              <ul className="divide-y divide-hairline">
                {stockAlerts.map((i) => (
                  <li key={i.id} className="flex items-center gap-3 py-3 px-3 hover:bg-porcelain rounded-lg transition-colors">
                    <span className="flex-1 min-w-0">
                      <b className="block">{qtyLabel(i)} {i.itemName}</b>
                      <span className="block text-sm text-grey">{i.branchName}</span>
                    </span>
                    <button onClick={() => go("inventory")}
                      className="text-accent font-bold text-sm shrink-0 min-h-11 px-3 rounded-lg border border-transparent hover:border-accent transition-colors">المخزون</button>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-grey py-3 px-3">المخزون تمام، مفيش تنبيهات.</p>}
          </div>
        </section>
      </div>

      <OpsPlan data={data} go={(s) => go(s as Screen)} variant="today" />

      <Decisions data={data} go={go} />
    </div>
  );
}

export function Owner({ data, go }: { data: Snapshot; go: (s: Screen) => void }) {
  const o = data.owner;
  const margin = o.monthSalesPiasters
    ? ((o.monthSalesPiasters - o.monthCostPiasters) / o.monthSalesPiasters) * 100 : 0;
  const open = data.cakes.filter((c) => c.status !== "DELIVERED" && c.status !== "CANCELLED");
  const maxDaily = Math.max(...o.daily, 1);

  const exportReport = () => {
    const lines = [
      `حلواني الملكة — تقرير المالك${data.demoData ? " (بيانات تجريبية)" : ""}`,
      `التاريخ: ${data.todayLabel}`,
      `مبيعات آخر ٢٥ يوم: ${egp(o.monthSalesPiasters)} ج`,
      `هامش إجمالي: ${pct(margin)} · هالك: ${pct(o.wastePct, 1)} (الحد ${pct(data.wasteLimitBps / 100)}) · مصروفات: ${egp(o.monthExpensesPiasters)} ج · تكلفة المبيعات: ${egp(o.monthCostPiasters)} ج`,
      `الأدراج: ${egp(o.drawerCashPiasters)} ج · عربونات مفتوحة (التزام): ${egp(o.depositLiabilityPiasters)} ج · باقي عند الاستلام: ${egp(o.balanceDuePiasters)} ج`,
      "",
      ...o.rows.map((r) => `${r.branchName}: مبيعات ${egp(r.salesPiasters)} ج · من الهدف ${pct(r.targetPct)} · هامش ${pct(r.marginPct)} · هالك ${pct(r.wastePct, 1)}`),
    ];
    const text = formatLocale() === "en" ? translateText(lines.join("\n")) : lines.join("\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url;
    a.download = formatLocale() === "en" ? "almaleka-owner-report.txt" : "تقرير-المالك.txt";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="تقارير المالك"
        sub={`آخر ٢٥ يوم · ${data.todayLabel}${data.demoData ? " · بيانات تجريبية" : ""}`}
        actions={<button className="btn btn-ghost btn-sm" onClick={exportReport}>
          <Download size={16} /> نزّل التقرير</button>} />

      <StatStrip items={[
        { label: "مبيعات آخر ٢٥ يوم", value: `${egp(o.monthSalesPiasters)} ج`, sub: `متوسط ${egp(Math.round(o.monthSalesPiasters / Math.max(o.daily.length, 1) / 100) * 100)} ج/يوم` },
        { label: "هامش إجمالي", value: pct(margin), sub: `تكلفة ${egp(Math.round(o.monthCostPiasters / 100) * 100)} ج` },
        { label: "الهالك", value: pct(o.wastePct, 1),
          sub: `الحد المسموح ${pct(data.wasteLimitBps / 100)}`,
          tone: o.wastePct > data.wasteLimitBps / 100 ? "warn" : undefined },
        { label: "مصروفات الفترة", value: `${egp(o.monthExpensesPiasters)} ج`, sub: o.monthSalesPiasters ? `${pct((o.monthExpensesPiasters / o.monthSalesPiasters) * 100, 1)} من المبيعات` : undefined },
        ...(o.netProfitPiasters != null
          ? [{ label: "صافي الربح", value: `${egp(o.netProfitPiasters)} ج`,
              sub: o.monthSalesPiasters ? `${pct((o.netProfitPiasters / o.monthSalesPiasters) * 100, 1)} من المبيعات` : undefined,
              tone: o.netProfitPiasters < 0 ? "danger" as const : "success" as const }] : []),
      ]} />

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-4 items-stretch">
        <Section title="تقدم المبيعات — آخر ٢٥ يوم">
          <Sparkline points={o.daily.map((v) => Math.max(1, v / 100))}
            id="owner-daily" height={150} />
          <div className="flex items-end gap-[3px] h-10 mt-3" aria-hidden>
            {o.daily.map((v, i) => (
              <div key={i} className="flex-1 bg-[var(--c-chart-fill)] rounded-t min-w-0"
                style={{ height: `${Math.max(6, (v / maxDaily) * 100)}%` }} />
            ))}
          </div>
          <p className="text-sm text-grey mt-2">آخر {ar(o.daily.length)} يوم</p>
        </Section>
        <Section title="طلبات التورت حسب الحالة">
          <StatusBars items={[
            { label: "بيتحضر", value: open.filter((c) => c.status === "PREP").length, max: Math.max(open.length, 1) },
            { label: "جاهز للاستلام", value: open.filter((c) => c.status === "READY").length, max: Math.max(open.length, 1) },
            { label: "جديد لسه ما بدأش", value: open.filter((c) => c.status === "NEW").length, max: Math.max(open.length, 1) },
            { label: "متأخر", value: open.filter(isLate).length, max: Math.max(open.length, 1), tone: "danger" },
          ]} />
          <button className="btn btn-quiet btn-sm mt-4" onClick={() => go("cakes")}>
            طلبات التورت
          </button>
        </Section>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-4 items-start">
        <Section title="أداء الفروع — آخر ٢٥ يوم">
          <DataTable head={["الفرع", "المبيعات", "من الهدف", "الهامش", "الهالك"]}>
            {o.rows.map((r) => (
              <tr key={r.branchId}>
                <td className="font-semibold">{r.branchName}</td>
                <td className="whitespace-nowrap">{egp(r.salesPiasters)} ج</td>
                <td>
                  <span className="flex items-center gap-2.5">
                    <span className="status-bar peach !h-[6px] w-24 shrink-0" aria-hidden>
                      <i style={{ width: `${Math.min(100, r.targetPct)}%` }} />
                    </span>
                    {pct(r.targetPct)}
                  </span>
                </td>
                <td>{pct(r.marginPct)}</td>
                <td>{r.wastePct > data.wasteLimitBps / 100
                  ? <StatusBadge tone="warn">{pct(r.wastePct, 1)}</StatusBadge>
                  : pct(r.wastePct, 1)}</td>
              </tr>
            ))}
          </DataTable>
        </Section>

        <Section title="التزامات وفلوس بره الدرج">
          <dl className="flex flex-col divide-y divide-hairline">
            {[
              ["الأدراج دلوقتي", `${egp(o.drawerCashPiasters)} ج`],
              ...(o.branchCashPiasters != null
                ? [["خزنة الفروع", `${egp(o.branchCashPiasters)} ج`]] : []),
              ["عربونات تورت مفتوحة (التزام)", `${egp(o.depositLiabilityPiasters)} ج`],
              ["باقي عند الاستلام", `${egp(o.balanceDuePiasters)} ج`],
              ["طلبات تورت مفتوحة", ar(open.length)],
            ].map(([l, v]) => (
              <div key={l} className="flex items-center justify-between gap-3 py-2.5">
                <dt>{l}</dt><dd>{v}</dd>
              </div>
            ))}
          </dl>
          <button className="btn btn-quiet btn-sm mt-3" onClick={() => go("cakes")}>
            طلبات التورت
          </button>
        </Section>
      </div>
    </div>
  );
}
