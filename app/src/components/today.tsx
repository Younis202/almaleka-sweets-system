"use client";
/* حالة اليوم = ملخص قصير + قرارات + لينكات. التفاصيل تعيش في شاشاتها.
   تقارير المالك = أرقام الفترة وجدول الفروع، من غير تكرار خطة بكرة. */
import { useState } from "react";
import { ArrowLeft, Download } from "lucide-react";
import type { Snapshot } from "@/lib/types";
import { erxActions } from "@/lib/domain/erx";
import { ar, egp, pct, formatLocale } from "@/lib/format";
import { translateText } from "@/lib/i18n";
import { Sparkline } from "./shared";
import { isLate } from "./cakes";
import { Section, StatStrip, StatusBadge, DataTable, Empty, KpiRow, StatusBars } from "./ui";

export type Screen = "today" | "simple" | "pos" | "production" | "branches" | "cakes"
  | "catalog" | "inventory" | "shifts" | "owner" | "executive" | "accounting"
  | "growth" | "settings";

function Decisions({ data, go, limit = 5 }: {
  data: Snapshot; go: (s: Screen) => void; limit?: number;
}) {
  const [all, setAll] = useState(false);
  const actions = erxActions(data);
  const shown = all ? actions : actions.slice(0, limit);
  if (!actions.length) return <Empty>مفيش حاجة محتاجة قرار دلوقتي.</Empty>;
  return (
    <div>
      <ul className="divide-y divide-hairline">
        {shown.map((a) => (
          <li key={a.id} className="flex items-center gap-3 py-3">
            <StatusBadge tone={a.lane === "now" ? "danger" : a.lane === "today" ? "warn" : "info"}>
              {a.lane === "now" ? "دلوقتي" : a.lane === "today" ? "النهاردة" : "خطة"}
            </StatusBadge>
            <div className="flex-1 min-w-0">
              <p className="font-semibold leading-snug">{a.text}</p>
              <p className="text-sm text-grey">{a.meta}</p>
            </div>
            {a.impactPiasters > 0
              ? <span className="text-sm font-bold whitespace-nowrap">{egp(a.impactPiasters)} ج</span>
              : null}
            <button className="btn btn-ghost btn-sm" onClick={() => go(a.screen as Screen)}>
              {a.action}
            </button>
          </li>
        ))}
      </ul>
      {actions.length > limit ? (
        <button className="btn btn-quiet btn-sm mt-2" onClick={() => setAll((v) => !v)}>
          {all ? "شوف أقل" : `شوف الباقي — لسه ${ar(actions.length - limit)}`}
        </button>
      ) : null}
    </div>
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

  const stats = role === "FACTORY"
    ? [
      { label: "تشغيلات النهاردة", value: ar(runsToday) },
      { label: "هالك الفترة", value: pct(data.owner.wastePct, 1),
        tone: data.owner.wastePct > data.wasteLimitBps / 100 ? "warn" as const : undefined },
      { label: "تورت مفتوحة", value: ar(openCakes.length) },
      { label: "تحويلات مستنية", value: ar(pendingTransfers) },
    ]
    : [
      { label: day === "today" ? "مبيعات اليوم" : "مبيعات أمس", value: `${egp(sales)} ج` },
      { label: day === "today" ? "مقابل أمس" : "مقابل اليوم",
        value: other ? `${sales >= other ? "+" : "−"}${pct(Math.abs((sales - other) / other) * 100, 1)}` : "—" },
      { label: "الفواتير", value: ar(invoices) },
      { label: "الأدراج دلوقتي", value: `${egp(drawer)} ج` },
    ];

  const links: { label: string; meta: string; screen: Screen }[] = [
    ...(role !== "CASHIER" ? [{ label: "خطة بكرة والإنتاج",
      meta: `هالك ${pct(data.owner.wastePct, 1)}`, screen: "production" as Screen }] : []),
    { label: "طلبات التورت",
      meta: `${ar(openCakes.length)} مفتوحة${late ? ` · ${ar(late)} متأخرة` : ""}`,
      screen: "cakes" },
    { label: "الفروع والتحويلات",
      meta: pendingTransfers ? `${ar(pendingTransfers)} مستنية اعتماد` : "مفيش تحويلات مستنية",
      screen: "branches" },
    { label: "المخزون والصلاحية", meta: "اللي قرب يخلص واللي بينتهي", screen: "inventory" },
    ...(role === "OWNER" || role === "ADMIN"
      ? [{ label: "تقارير المالك", meta: `مبيعات الفترة ${egp(data.owner.monthSalesPiasters)} ج`,
          screen: "owner" as Screen }] : []),
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-bold me-2">{data.todayLabel}</span>
        {role !== "FACTORY" ? (
          <>
            <select aria-label="الفرع" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="all">كل الفروع</option>
              {shops.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <select aria-label="اليوم" value={day} onChange={(e) => setDay(e.target.value)}>
              <option value="today">اليوم</option>
              <option value="yesterday">أمس</option>
            </select>
          </>
        ) : null}
      </div>

      {role === "FACTORY" ? <StatStrip items={stats} /> : null}

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-3 items-start">
        <div className="flex flex-col gap-3 min-w-0">
          {role !== "FACTORY" ? (
            <Section title="تقدم البيع — النهاردة لحد دلوقتي">
              <KpiRow items={stats} />
              <Sparkline points={data.hourly.map((v) => Math.max(1, v / 100))}
                id="today-spark" height={150} />
              <div className="flex justify-between mt-2 text-xs text-grey">
                {["٨ ص", "١٠", "١٢", "٢", "٤", "٦", "٨ م"].map((d) => <span key={d}>{d}</span>)}
              </div>
            </Section>
          ) : null}
          <Section title="محتاج تصرف دلوقتي">
            <Decisions data={data} go={go} />
          </Section>
        </div>
        <div className="flex flex-col gap-3">
          <Section title="حالة الشغل">
            <StatusBars items={[
              { label: "تورت مفتوحة", value: openCakes.length, max: Math.max(openCakes.length, 10), meta: late ? `${ar(late)} متأخرة` : "مفيش متأخر" },
              { label: "تحويلات مستنية", value: pendingTransfers, max: Math.max(pendingTransfers, 6), meta: pendingTransfers ? "مستنية اعتماد" : "مفيش مستني", peach: true },
              { label: "تشغيلات النهاردة", value: runsToday, max: Math.max(runsToday, 8), meta: `هالك الفترة ${pct(data.owner.wastePct, 1)}` },
            ]} />
          </Section>
          <Section title="روح على طول">
            <ul className="divide-y divide-hairline">
              {links.map((l) => (
                <li key={l.screen}>
                  <button onClick={() => go(l.screen)}
                    className="w-full flex items-center gap-3 py-3 text-start min-h-0">
                    <span className="flex-1 min-w-0">
                      <span className="block font-semibold">{l.label}</span>
                      <span className="block text-sm text-grey">{l.meta}</span>
                    </span>
                    <ArrowLeft size={18} className="text-faint shrink-0 rtl:rotate-0 ltr:rotate-180" />
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        </div>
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
