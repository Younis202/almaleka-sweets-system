"use client";
/* حالة اليوم ٨٤ — بوابة اعتماد يونس، صفحة واحدة بمستوى HomBee/Geopulse/TraceRocket:
   KPI كروت مدورة بدلتا، رسم منطقة، قرارات بتبويبات كبسولة وصفوف أفاتار وبادج حالة،
   بانل جانبي دافي مارون/روز فيه حالة الشغل وروابط سريعة. صفر معلومة ضاعت. */
import { useState } from "react";
import {
  ArrowLeft, Banknote, CakeSlice, ChefHat, ChevronLeft, Download, Receipt,
  Store, TrendingDown, TrendingUp, TriangleAlert,
} from "lucide-react";
import type { Snapshot } from "@/lib/types";
import { erxActions } from "@/lib/domain/erx";
import { ar, egp, pct, formatLocale } from "@/lib/format";
import { translateText } from "@/lib/i18n";
import { Sparkline } from "./shared";
import { isLate } from "./cakes";
import { Section, StatusBadge, DataTable, Empty, KpiRow, StatusBars } from "./ui";

export type Screen = "today" | "simple" | "pos" | "production" | "branches" | "cakes"
  | "catalog" | "inventory" | "shifts" | "owner" | "executive" | "accounting"
  | "growth" | "settings";


type Lane = "all" | "now" | "today" | "plan";
const LANE_LABEL: Record<string, string> = { now: "دلوقتي", today: "النهاردة", plan: "خطة" };

function Decisions({ data, go }: { data: Snapshot; go: (s: Screen) => void }) {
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
    <section className="bg-panel border border-hairline rounded-[24px] shadow-[var(--shadow-card)] p-5 sm:p-6">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex-1 min-w-0">
          <h2 className="display text-[22px] font-black leading-tight">محتاج تصرف دلوقتي</h2>
          <p className="text-sm text-grey mt-0.5">
            {actions.length ? `${ar(actions.length)} قرار مرتب بالأهمية والفلوس` : "مفيش حاجة محتاجة قرار"}
          </p>
        </div>
        <span className="badge badge-accent">{ar(actions.filter((a) => a.lane === "now").length)} عاجل</span>
      </div>
      <div className="flex gap-1 mt-4 bg-panel2/70 rounded-full p-1 overflow-x-auto scroll-thin" role="tablist" aria-label="تصنيف القرارات">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={lane === t.id}
            onClick={() => { setLane(t.id); setAll(false); }}
            className={`flex-1 whitespace-nowrap h-10 px-4 rounded-full text-sm font-semibold transition-colors ${lane === t.id
              ? "bg-panel text-ink shadow-sm" : "text-grey hover:text-ink"}`}>
            {t.label} <span className="text-faint font-bold">{ar(t.count)}</span>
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
                <p className="text-sm text-grey truncate">{a.meta}</p>
              </div>
              <span className="hidden sm:block">
                <StatusBadge tone={a.lane === "now" ? "danger" : a.lane === "today" ? "warn" : "info"}>
                  {LANE_LABEL[a.lane]}
                </StatusBadge>
              </span>
              {a.impactPiasters > 0
                ? <span className="font-black whitespace-nowrap">{egp(a.impactPiasters)} ج</span>
                : null}
              <button onClick={() => go(a.screen as Screen)}
                className="flex items-center gap-1 h-10 ps-4 pe-3 rounded-full bg-[#2B1B20] text-white text-sm font-bold shrink-0 hover:bg-accent transition-colors">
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
    <section className="bg-panel border border-hairline rounded-[24px] shadow-[var(--shadow-card)] p-5 min-w-0">
      <div className="flex items-center gap-2.5">
        <span aria-hidden className={`grid place-items-center w-8 h-8 rounded-[10px] shrink-0 ${tint}`}>
          <Icon size={16} strokeWidth={2} />
        </span>
        <span className="text-sm font-semibold text-grey truncate">{label}</span>
      </div>
      <div className="flex items-end gap-2.5 mt-3.5 flex-wrap">
        <b className="text-[30px] leading-none font-black tracking-tight">{value}</b>
        {delta ? (
          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-black ${up
            ? "bg-successsoft text-successdeep" : "bg-danger-soft text-danger"}`}>
            {up ? <TrendingUp size={13} /> : <TrendingDown size={13} />}{delta}
          </span>
        ) : null}
      </div>
      <p className="text-sm text-grey mt-2.5 truncate">{sub}</p>
    </section>
  );
}

export function Today({ data, branchId, setBranchId, day, setDay, go }: {
  data: Snapshot; branchId: string; setBranchId: (v: string) => void;
  day: string; setDay: (v: string) => void; go: (s: Screen) => void;
}) {
  const role = data.user.role;
  const shops = data.branches.filter((b) => b.kind === "SHOP");
  const scoped = branchId === "all" ? data.branchDay
    : data.branchDay.filter((b) => b.branchId === branchId);
  const sales = scoped.reduce((a, b) => a + (day === "today" ? b.salesPiasters : b.yesterdayPiasters), 0);
  const other = scoped.reduce((a, b) => a + (day === "today" ? b.yesterdayPiasters : b.salesPiasters), 0);
  const invoices = scoped.reduce((a, b) => a + b.invoices, 0);
  const drawer = data.shifts.filter((x) => x.status === "OPEN"
    && (branchId === "all" || x.branchId === branchId))
    .reduce((a, x) => a + (x.expectedNowPiasters ?? 0), 0);
  const openCakes = data.cakes.filter((c) => c.status !== "DELIVERED" && c.status !== "CANCELLED");
  const late = openCakes.filter(isLate).length;
  const runsToday = data.production.filter((x) =>
    new Date(x.createdAt).toDateString() === new Date().toDateString()).length;
  const pendingTransfers = data.transfers.filter((t) => t.status === "PENDING").length;
  const deltaPct = other ? ((sales - other) / other) * 100 : null;
  const branchName = branchId === "all" ? "كل الفروع"
    : shops.find((b) => b.id === branchId)?.name ?? "كل الفروع";
  const peak = Math.max(...data.hourly, 0);

  const links: { label: string; meta: string; screen: Screen; icon: typeof Store }[] = [
    ...(role !== "CASHIER" ? [{ label: "خطة بكرة والإنتاج",
      meta: `هالك الفترة ${pct(data.owner.wastePct, 1)}`, screen: "production" as Screen, icon: ChefHat }] : []),
    { label: "طلبات التورت",
      meta: `${ar(openCakes.length)} مفتوحة${late ? ` · ${ar(late)} متأخرة` : ""}`,
      screen: "cakes", icon: CakeSlice },
    { label: "الفروع والتحويلات",
      meta: pendingTransfers ? `${ar(pendingTransfers)} مستنية اعتماد` : "مفيش تحويلات مستنية",
      screen: "branches", icon: Store },
    { label: "المخزون والصلاحية", meta: "اللي قرب يخلص واللي بينتهي", screen: "inventory", icon: Receipt },
    ...(role === "OWNER" || role === "ADMIN"
      ? [{ label: "تقارير المالك", meta: `مبيعات الفترة ${egp(data.owner.monthSalesPiasters)} ج`,
          screen: "owner" as Screen, icon: Banknote }] : []),
  ];

  const workRows = [
    { label: "تورت مفتوحة", value: openCakes.length, max: Math.max(openCakes.length, 10),
      meta: late ? `${ar(late)} متأخرة` : "مفيش متأخر", danger: late > 0 },
    { label: "تحويلات مستنية", value: pendingTransfers, max: Math.max(pendingTransfers, 6),
      meta: pendingTransfers ? "مستنية اعتماد" : "مفيش مستني", danger: false },
    { label: "تشغيلات النهاردة", value: runsToday, max: Math.max(runsToday, 8),
      meta: `هالك الفترة ${pct(data.owner.wastePct, 1)}`, danger: false },
  ];

  return (
    <div className="flex flex-col gap-4">
      {/* عنوان الصفحة + فلاتر كبسولة + فعل رئيسي */}
      <div className="flex flex-wrap items-end gap-3 pt-1">
        <div className="basis-full sm:basis-auto sm:flex-1 min-w-0">
          <h1 className="display text-[34px] sm:text-[40px] font-black leading-[1.15]">حالة اليوم</h1>
          <p className="text-grey mt-1">{data.todayLabel} · {branchName}
            {data.demoData ? " · بيانات تجريبية" : ""}</p>
        </div>
        {role !== "FACTORY" ? (
          <div className="flex items-center gap-2 flex-wrap">
            <select aria-label="الفرع" value={branchId} onChange={(e) => setBranchId(e.target.value)}
              className="!rounded-full !h-11 bg-panel border !border-hairline font-semibold text-sm shadow-[var(--shadow-card)]">
              <option value="all">كل الفروع</option>
              {shops.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <div className="flex bg-panel border border-hairline rounded-full p-1 shadow-[var(--shadow-card)]" role="tablist" aria-label="اليوم">
              {[["today", "اليوم"], ["yesterday", "أمس"]].map(([v, l]) => (
                <button key={v} role="tab" aria-selected={day === v} onClick={() => setDay(v)}
                  className={`h-9 px-5 rounded-full text-sm font-bold transition-colors ${day === v
                    ? "bg-[#2B1B20] text-white" : "text-grey hover:text-ink"}`}>{l}</button>
              ))}
            </div>
          </div>
        ) : null}
        <button onClick={() => go(role === "FACTORY" ? "production" : "pos")}
          className="h-11 px-6 rounded-full bg-[#2B1B20] text-white font-bold shadow-sm hover:bg-accent transition-colors">
          {role === "FACTORY" ? "الإنتاج" : "افتح الكاشير"}
        </button>
      </div>

      {/* KPI */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        {role === "FACTORY" ? (<>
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
        </>) : (<>
          <KpiCard icon={Banknote} label={day === "today" ? "مبيعات اليوم" : "مبيعات أمس"}
            value={`${egp(sales)} ج`}
            delta={deltaPct != null ? `${deltaPct >= 0 ? "+" : "−"}${pct(Math.abs(deltaPct), 1)}` : undefined}
            up={(deltaPct ?? 0) >= 0}
            sub={day === "today" ? `أمس كانت ${egp(other)} ج` : `اليوم ${egp(other)} ج`}
            tint="bg-peachsoft text-accent" />
          <KpiCard icon={Receipt} label="الفواتير" value={ar(invoices)}
            sub={invoices ? `متوسط الفاتورة ${egp(Math.round(sales / Math.max(invoices, 1)))} ج` : "لسه مفيش فواتير"}
            tint="bg-info-soft text-info" />
          <KpiCard icon={CakeSlice} label="تورت مفتوحة" value={ar(openCakes.length)}
            delta={late ? `${ar(late)} متأخرة` : undefined} up={false}
            sub={late ? "محتاجة متابعة دلوقتي" : "كله ماشي في معاده"}
            tint="bg-peachsoft text-accent" />
          <KpiCard icon={Store} label="الأدراج دلوقتي" value={`${egp(drawer)} ج`}
            sub={`${ar(data.shifts.filter((x) => x.status === "OPEN").length)} وردية مفتوحة`}
            tint="bg-successsoft text-successdeep" />
        </>)}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px] gap-4 items-start">
        <div className="flex flex-col gap-4 min-w-0">
          {role !== "FACTORY" ? (
            <section className="bg-panel border border-hairline rounded-[24px] shadow-[var(--shadow-card)] p-5 sm:p-6">
              <div className="flex flex-wrap items-start gap-3">
                <div className="flex-1 min-w-0">
                  <h2 className="display text-[22px] font-black leading-tight">تقدم البيع</h2>
                  <p className="text-sm text-grey mt-0.5">النهاردة لحد دلوقتي، ساعة بساعة</p>
                </div>
                <span className="badge badge-accent">أعلى ساعة {egp(peak)} ج</span>
              </div>
              <div className="mt-4 relative">
                {peak === 0 ? (
                  <p className="absolute inset-0 grid place-items-center text-grey font-semibold">
                    لسه مفيش بيع متسجل النهاردة
                  </p>
                ) : null}
                <Sparkline points={data.hourly.map((v) => Math.max(1, v / 100))}
                  id="today-spark" height={190} />
              </div>
              <div className="flex justify-between mt-2 text-xs text-faint font-semibold">
                {["٨ ص", "١٠", "١٢", "٢", "٤", "٦", "٨ م"].map((d) => <span key={d}>{d}</span>)}
              </div>
            </section>
          ) : null}
          <Decisions data={data} go={go} />
        </div>

        {/* بانل جانبي دافي */}
        <aside className="rounded-[28px] p-4 sm:p-5 flex flex-col gap-3 border border-hairline
          bg-[linear-gradient(160deg,var(--c-peachsoft)_0%,var(--c-panel2)_55%,var(--c-surface)_100%)]">
          <div className="px-1.5 pt-1">
            <h2 className="display text-[22px] font-black leading-tight">حالة الشغل</h2>
            <p className="text-sm text-grey mt-0.5">{branchName} · {data.todayLabel}</p>
          </div>
          <section className="bg-panel/95 rounded-[20px] p-5 shadow-[var(--shadow-card)]">
            <ul className="flex flex-col gap-4">
              {workRows.map((r) => (
                <li key={r.label}>
                  <div className="flex items-baseline gap-2">
                    <span className="flex-1 font-bold">{r.label}</span>
                    <b className="text-xl font-black">{ar(r.value)}</b>
                  </div>
                  <div className="h-2 rounded-full bg-panel2 mt-2 overflow-hidden" aria-hidden>
                    <i className={`block h-full rounded-full ${r.danger ? "bg-danger" : "bg-accent"}`}
                      style={{ width: `${Math.min(100, (r.value / r.max) * 100)}%` }} />
                  </div>
                  <p className={`text-sm mt-1.5 ${r.danger ? "text-danger font-semibold" : "text-grey"}`}>{r.meta}</p>
                </li>
              ))}
            </ul>
          </section>
          <section className="bg-panel/95 rounded-[20px] p-2 shadow-[var(--shadow-card)]">
            <h3 className="px-3.5 pt-3 pb-1 font-black">روح على طول</h3>
            <ul>
              {links.map((l) => (
                <li key={l.screen}>
                  <button onClick={() => go(l.screen)}
                    className="w-full flex items-center gap-3 px-3.5 py-3 rounded-2xl text-start hover:bg-peachsoft/60 transition-colors min-h-0">
                    <span aria-hidden className="grid place-items-center w-9 h-9 rounded-full bg-peachsoft text-accent shrink-0">
                      <l.icon size={16} strokeWidth={2} />
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block font-bold leading-snug">{l.label}</span>
                      <span className="block text-sm text-grey truncate">{l.meta}</span>
                    </span>
                    <ArrowLeft size={17} className="text-faint shrink-0 ltr:rotate-180" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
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
    <div className="zone-dark -mx-1 sm:-mx-2 px-4 sm:px-6 py-6 flex flex-col gap-3">
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-3 items-stretch">
        <Section title="تقدم المبيعات — آخر ٢٥ يوم"
          actions={<button className="btn btn-ghost btn-sm" onClick={exportReport}>
            <Download size={16} /> نزّل التقرير</button>}>
          <KpiRow items={[
        { label: "مبيعات آخر ٢٥ يوم", value: `${egp(o.monthSalesPiasters)} ج` },
        { label: "هامش إجمالي", value: pct(margin) },
        { label: "الهالك", value: pct(o.wastePct, 1),
          tone: o.wastePct > data.wasteLimitBps / 100 ? "warn" : undefined },
        { label: "مصروفات الفترة", value: `${egp(o.monthExpensesPiasters)} ج` },
        ...(o.netProfitPiasters != null
          ? [{ label: "صافي الربح", value: `${egp(o.netProfitPiasters)} ج`,
              tone: o.netProfitPiasters < 0 ? "danger" as const : "success" as const }] : []),
          ]} />
          <Sparkline points={o.daily.map((v) => Math.max(1, v / 100))}
            id="owner-daily" height={150} />
          <div className="flex items-end gap-[3px] h-10 mt-3" aria-hidden>
            {o.daily.map((v, i) => (
              <div key={i} className="flex-1 bg-peach/70 min-w-0"
                style={{ height: `${Math.max(6, (v / maxDaily) * 100)}%` }} />
            ))}
          </div>
          <p className="text-sm text-grey mt-2">آخر {ar(o.daily.length)} يوم</p>
        </Section>
        <Section title="طلبات التورت حسب الحالة">
          <StatusBars items={[
            { label: "بيتحضر", value: open.filter((c) => c.status === "PREP").length, max: Math.max(open.length, 1) },
            { label: "جاهز للاستلام", value: open.filter((c) => c.status === "READY").length, max: Math.max(open.length, 1), peach: true },
            { label: "جديد لسه ما بدأش", value: open.filter((c) => c.status === "NEW").length, max: Math.max(open.length, 1) },
            { label: "متأخر", value: open.filter(isLate).length, max: Math.max(open.length, 1), peach: true },
          ]} />
          <button className="btn btn-quiet btn-sm mt-3" onClick={() => go("cakes")}>
            طلبات التورت
          </button>
        </Section>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-3 items-start">
        <Section title="أداء الفروع — آخر ٢٥ يوم">
          <DataTable head={["الفرع", "المبيعات", "من الهدف", "الهامش", "الهالك"]}>
            {o.rows.map((r) => (
              <tr key={r.branchId}>
                <td className="font-semibold">{r.branchName}</td>
                <td>{egp(r.salesPiasters)} ج</td>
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

        <div className="flex flex-col gap-3">
          <Section title="التزامات وفلوس بره الدرج">
            <dl className="flex flex-col gap-3">
              {[
                ["الأدراج دلوقتي", `${egp(o.drawerCashPiasters)} ج`],
                ...(o.branchCashPiasters != null
                  ? [["خزنة الفروع", `${egp(o.branchCashPiasters)} ج`]] : []),
                ["عربونات تورت مفتوحة (التزام)", `${egp(o.depositLiabilityPiasters)} ج`],
                ["باقي عند الاستلام", `${egp(o.balanceDuePiasters)} ج`],
                ["طلبات تورت مفتوحة", ar(open.length)],
              ].map(([l, v]) => (
                <div key={l} className="flex items-center justify-between gap-3">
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
    </div>
  );
}
