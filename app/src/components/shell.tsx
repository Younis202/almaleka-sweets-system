"use client";
/** هيكل الملكة — مخططات v2 (بحث ٢٥): بوابة بسطحين، ريل أيقونات كبيرة،
 *  عنوان + بحث كبسولة في النص + «اتكلم» فوق الشمال. مفيش شريط تحكم تاني؛
 *  فلترة الفرع/اليوم جوه حالة اليوم. كل الأرقام من قاعدة البيانات. */
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  LayoutGrid, Receipt, ChefHat, Store, CakeSlice, ChartColumn,
  Search, Settings, ChevronDown, Share, Package, Clock3, LogOut, Sun,
  Crown, Mic as MicIcon, Landmark,
} from "lucide-react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, pct } from "@/lib/format";
import { Sparkline } from "./shared";
import Pos from "./pos";
import Production from "./production";
import Branches from "./branches";
import Cakes, { isLate } from "./cakes";
import Inventory from "./inventory";
import Shifts from "./shifts";
import SettingsScreen from "./settings";
import Accounting from "./accounting";
import VoiceControl from "./voice";
import Executive from "./executive";
import { logoutAction } from "@/app/actions";
import type { Role } from "@/lib/domain/core";

type Screen = "today" | "pos" | "production" | "branches" | "cakes" | "inventory" | "shifts" | "owner" | "executive" | "accounting" | "settings";
const NAV: { id: Screen; label: string; icon: typeof Store; roles?: Role[] }[] = [
  { id: "today", label: "حالة اليوم", icon: LayoutGrid },
  { id: "pos", label: "الكاشير", icon: Receipt, roles: ["OWNER", "ADMIN", "CASHIER"] },
  { id: "production", label: "الإنتاج والوصفات", icon: ChefHat, roles: ["OWNER", "ADMIN", "FACTORY"] },
  { id: "branches", label: "الفروع والتحويلات", icon: Store },
  { id: "cakes", label: "طلبات التورت", icon: CakeSlice },
  { id: "inventory", label: "المخزون والصلاحية", icon: Package },
  { id: "shifts", label: "الورديات والقفل", icon: Clock3 },
  { id: "executive", label: "المراسلات", icon: Crown, roles: ["OWNER", "ADMIN"] },
  { id: "owner", label: "تقارير المالك", icon: ChartColumn, roles: ["OWNER", "ADMIN"] },
  { id: "accounting", label: "المحاسبة والأجهزة", icon: Landmark, roles: ["OWNER", "ADMIN"] },
  { id: "settings", label: "الإعدادات والمستخدمون", icon: Settings, roles: ["OWNER", "ADMIN"] },
];

function ChipSelect({ value, options, onChange, label }: {
  value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; label: string;
}) {
  return (
    <span className="relative inline-block">
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}
        className="rounded-full h-[58px] ps-7 pe-12 text-[19px] font-semibold outline-none cursor-pointer bg-panel shadow-[0_2px_10px_rgb(60_30_35/.07)]">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <ChevronDown size={19} className="absolute end-3 top-1/2 -translate-y-1/2 text-grey pointer-events-none" />
    </span>
  );
}

export default function Shell({ data }: { data: Snapshot }) {
  const router = useRouter();
  const shops = data.branches.filter((b) => b.kind === "SHOP");
  const nav = NAV.filter((n) => !n.roles || n.roles.includes(data.user.role as Role));
  const role = data.user.role as Role;
  const [entry, setEntry] = useState<"gate"|"simple"|"full">(
    role==="OWNER"||role==="ADMIN" ? "gate" : "full");
  const [screen, setScreen] = useState<Screen>(
    role==="CASHIER" ? "pos" : role==="FACTORY" ? "production" : "today");
  const [branchId, setBranchId] = useState("all");
  const [day, setDay] = useState("today");
  const [theme, setTheme] = useState<"light"|"dark">("light");
  useEffect(()=>{ const s=localStorage.getItem("almaleka-theme"); if(s==="dark"||s==="light") setTheme(s); },[]);
  const toggleTheme=()=>setTheme(v=>{const n=v==="light"?"dark":"light"; localStorage.setItem("almaleka-theme",n); return n;});
  const [touch] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [voiceAdd, setVoiceAdd] = useState<{productId:string;qtyMilli:number;nonce:number}|null>(null);
  const [toast, setToast] = useState<{ msg: string; error: boolean } | null>(null);
  const dark = theme==="dark" || screen==="owner";
  const title = NAV.find((n) => n.id === screen)!.label;
  const posBranch = branchId === "all"
    ? (data.user.branchId && shops.some((b) => b.id === data.user.branchId) ? data.user.branchId : shops[0]?.id ?? "")
    : branchId;

  const notify = (msg: string, error = false) => {
    setToast({ msg, error });
    setTimeout(() => setToast(null), 4200);
  };
  const goSearch = () => {
    const q = searchQ.trim(); if (!q) return;
    const hit = nav.find((n) => n.label.includes(q)) ??
      nav.find((n) =>
        (q.includes("تورت") && n.id === "cakes") ||
        ((q.includes("فرع") || q.includes("تحويل")) && n.id === "branches") ||
        ((q.includes("وصف") || q.includes("إنتاج") || q.includes("هالك")) && n.id === "production") ||
        ((q.includes("بيع") || q.includes("فاتورة")) && n.id === "pos") ||
        ((q.includes("مخزون") || q.includes("صلاحية")) && n.id === "inventory") ||
        ((q.includes("وردية") || q.includes("قفل")) && n.id === "shifts")) ?? nav[0];
    setScreen(hit.id); setSearchQ("");
  };
  const logout = async () => { await logoutAction(); router.push("/login"); router.refresh(); };

  /* ===== ٠١ البوابة: سطحين حقيقيين، معاينة حية من بياناته ===== */
  if (entry === "gate") {
    const inv = data.branchDay.reduce((a,b)=>a+b.invoices,0);
    const todaySales = data.branchDay.reduce((a,b)=>a+b.salesPiasters,0);
    const decisions = data.transfers.filter(x=>x.status==="PENDING"||x.status==="RECEIVED_DIFF").length;
    const openMsgs = data.messages.filter(m=>m.status!=="DONE").length;
    const best = [...data.owner.rows].sort((a,b)=>b.salesPiasters-a.salesPiasters)[0];
    const targetSum = shops.reduce((a,b)=>a+(b.targetPiasters||0),0);
    const progress = targetSum > 0
      ? Math.min(100, Math.max(0, (data.owner.monthSalesPiasters / targetSum) * 100))
      : Math.min(100, Math.max(0, best?.targetPct ?? 0));
    return (
    <div data-theme={theme} className="h-screen overflow-hidden grid grid-cols-2 bg-porcelain text-ink">
      <button onClick={()=>setEntry("simple")} aria-label="ادخل بالبسيط"
        className="bg-brand text-white text-start px-16 py-12 flex flex-col hover:brightness-110">
        <span className="flex items-center justify-between">
          <span className="inline-flex items-center gap-3 text-[20px] font-semibold"><Crown size={27}/> الملكة</span>
          <span className="text-[20px] text-white/85">{data.user.name}</span>
        </span>
        <span className="mt-14 block">
          <span className="block text-[110px] font-bold leading-[1.15]">البسيط</span>
          <span className="block text-[25px] text-white/85 mt-8 leading-relaxed">اسأل، وشوف اللي مستني قرارك بس.</span>
        </span>
        <span className="mt-auto block rounded-[28px] bg-black/20 px-10 py-9">
          <span className="block text-[20px] text-white/80">مبيعات الفترة</span>
          <span className="block text-[76px] font-bold leading-tight mt-4">{egp(data.owner.monthSalesPiasters)} <span className="text-[32px]">ج</span></span>
          <span className="block h-[14px] rounded-full bg-white/25 mt-7 overflow-hidden" aria-hidden>
            <span className="block h-full rounded-full bg-white" style={{width:`${progress}%`}}/>
          </span>
          <span className="mt-7 flex items-center justify-between rounded-full bg-white px-8 h-[68px] text-brand text-[22px] font-semibold">
            <span>أحسن فرع؟</span><MicIcon size={28}/></span>
        </span>
      </button>
      <button onClick={()=>setEntry("full")} aria-label="ادخل بكل حاجة"
        className="bg-porcelain text-ink text-start px-16 py-12 flex flex-col hover:bg-panel">
        <span className="flex items-center justify-between text-[20px] font-semibold">
          <span>{data.todayLabel}</span><span className="text-grey">كل الفروع</span>
        </span>
        <span className="mt-14 block">
          <span className="block text-[110px] font-bold leading-[1.15]">كل حاجة</span>
          <span className="block text-[25px] text-grey mt-8 leading-relaxed">الكاشير والإنتاج والفروع والمخزون والمراسلات.</span>
        </span>
        <span className="mt-auto block rounded-[28px] bg-panel shadow-[0_2px_14px_rgb(60_30_35/.08)] p-7">
          <span className="grid grid-cols-3 gap-4">
            {[[ "فواتير اليوم", ar(inv) ],[ "مبيعات اليوم", `${egp(todaySales)} ج` ],[ "مستني قرارك", ar(decisions) ]].map(([l,v])=>(
              <span key={l} className="block rounded-[20px] bg-panel2 px-6 py-6">
                <span className="block text-[18px] text-grey">{l}</span>
                <span className="block text-[38px] font-bold mt-4 leading-none">{v}</span>
              </span>))}
          </span>
          <span className="grid grid-cols-2 gap-4 mt-4">
            <span className="block rounded-[20px] bg-brand text-white px-6 py-6">
              <span className="block text-[18px] text-white/80">أحسن فرع</span>
              <span className="block text-[34px] font-bold mt-4 leading-none">{best?.branchName ?? "—"}</span>
            </span>
            <span className="block rounded-[20px] bg-panel2 px-6 py-6">
              <span className="block text-[18px] text-grey">رسايل مفتوحة</span>
              <span className="block text-[38px] font-bold mt-4 leading-none">{ar(openMsgs)}</span>
            </span>
          </span>
        </span>
      </button>
    </div>); }
  if (entry === "simple") return (
    <div data-theme={theme}>
      <Executive data={data} notify={notify} go={(x)=>{setScreen(x as Screen); setEntry("full");}}
        mode="simple" onSwitch={(m)=>setEntry(m)} />
      {toast && <div role="status" className={`fixed bottom-6 start-6 text-[17px] font-bold ${toast.error?"text-danger":"text-success"}`}>{toast.msg}</div>}
    </div>);

  return (
    <div data-theme={dark?"dark":"light"} data-density={touch?"touch":"ops"} className="h-screen overflow-hidden flex bg-porcelain text-ink">
      {/* ريل: أيقونات كبيرة في مربعات فاتحة، النشط مارون، شمس واحدة + خروج */}
      <nav aria-label="الشاشات" className="shrink-0 w-[104px] bg-rail flex flex-col items-center py-6 px-4 gap-3 overflow-y-auto scroll-thin">
        <div className="flex flex-col items-center gap-3">
        {nav.map((n) => {
          const active = screen === n.id;
          return (
            <button key={n.id} title={n.label} aria-label={n.label} aria-current={active}
              onClick={() => setScreen(n.id)}
              className={`w-[64px] h-[64px] rounded-[20px] grid place-items-center shrink-0 ${active ? "bg-accent text-onaccent shadow-[0_3px_0_rgb(62_18_32)]" : "bg-panel2 text-grey hover:text-ink"}`}>
              <n.icon size={30} strokeWidth={2} />
            </button>
          );
        })}
        </div>
        <div className="mt-auto flex flex-col items-center gap-3 pt-4">
          <button title={theme==="dark"?"الوضع الفاتح":"الوضع الغامق"} aria-label="تبديل الثيم" onClick={toggleTheme}
            className="w-[64px] h-[64px] rounded-[20px] grid place-items-center bg-panel2 text-grey hover:text-ink shrink-0">
            <Sun size={29}/></button>
          <button title="خروج" aria-label="خروج" onClick={() => void logout()}
            className="w-[64px] h-[64px] rounded-[20px] grid place-items-center bg-panel2 text-grey hover:text-danger shrink-0">
            <LogOut size={29}/></button>
        </div>
      </nav>
      <div className="flex-1 min-w-0 flex flex-col px-10 pt-7 pb-7">
      <header className="shrink-0 flex items-center gap-8 relative pb-6">
        <h1 className="text-[42px] font-bold leading-tight">{title}</h1>
        {screen!=="pos" && <label className="absolute left-1/2 -translate-x-1/2 flex items-center gap-3 rounded-full px-8 h-[62px] w-[540px] max-w-[42vw] bg-panel shadow-[0_2px_10px_rgb(60_30_35/.07)]">
          <Search size={21} className="text-faint shrink-0" />
          <input value={searchQ} onChange={(e) => setSearchQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && goSearch()}
            placeholder="دوّر في النظام…" aria-label="دوّر في النظام"
            className="bg-transparent outline-none text-[19px] w-full placeholder:text-faint" />
        </label>}
        <div className="ms-auto">
          <VoiceControl data={data} dark={dark} go={(x)=>setScreen(x as Screen)} posAdd={(productId,qtyMilli)=>setVoiceAdd({productId,qtyMilli,nonce:Date.now()})} notify={notify} refresh={()=>router.refresh()} />
        </div>
      </header>
        <main className="flex-1 min-w-0 min-h-0 flex flex-col">
          {screen === "today" && <Today data={data} branchId={branchId} setBranchId={setBranchId} day={day} setDay={setDay} go={setScreen} />}
          {screen === "pos" && <Pos data={data} branchId={posBranch} notify={notify} refresh={() => router.refresh()} voiceAdd={voiceAdd} />}
          {screen === "production" && <Production data={data} notify={notify} />}
          {screen === "branches" && <Branches data={data} notify={notify} />}
          {screen === "cakes" && <Cakes data={data} branchId={branchId} notify={notify} />}
          {screen === "inventory" && <Inventory data={data} notify={notify} />}
          {screen === "shifts" && <Shifts data={data} notify={notify} />}
          {screen === "executive" && <Executive data={data} notify={notify} go={(x)=>setScreen(x as Screen)} mode="full" onSwitch={(m)=>setEntry(m)} />}
          {screen === "owner" && <Owner data={data} go={setScreen} />}
          {screen === "accounting" && <Accounting data={data} notify={notify} />}
          {screen === "settings" && <SettingsScreen data={data} notify={notify} />}
        </main>
      </div>
      {toast && (
        <div role="status" className={`fixed bottom-6 start-6 z-40 text-[17px] font-bold ${toast.error ? "text-danger" : "text-success"}`}>
          {toast.msg}
        </div>
      )}
    </div>
  );
}

/* ================= ٠٣ حالة اليوم: بطل مارون + صفوف قرار ================= */
function Today({ data, branchId, setBranchId, day, setDay, go }: {
  data: Snapshot; branchId: string; setBranchId:(v:string)=>void;
  day: string; setDay:(v:string)=>void; go: (s: Screen) => void;
}) {
  const shops = data.branches.filter((b) => b.kind === "SHOP");
  const scoped = branchId === "all" ? data.branchDay : data.branchDay.filter((b) => b.branchId === branchId);
  const sales = scoped.reduce((a, b) => a + (day === "today" ? b.salesPiasters : b.yesterdayPiasters), 0);
  const other = scoped.reduce((a, b) => a + (day === "today" ? b.yesterdayPiasters : b.salesPiasters), 0);
  const delta = other ? ((sales - other) / other) * 100 : 0;
  const invoices = scoped.reduce((a, b) => a + b.invoices, 0);
  const cash = scoped.reduce((a, b) => a + b.cashPiasters, 0);
  const wastePct = scoped[0]?.wastePct ?? data.owner.wastePct;
  const margin = data.owner.monthSalesPiasters
    ? ((data.owner.monthSalesPiasters - data.owner.monthCostPiasters) / data.owner.monthSalesPiasters) * 100 : 0;
  const open = data.cakes.filter((c) => c.status !== "DELIVERED" && c.status !== "CANCELLED");
  const branchName = branchId === "all" ? "كل الفروع" : data.branches.find((b) => b.id === branchId)?.name ?? "";
  const branchRows = branchId === "all" ? data.owner.rows : data.owner.rows.filter(r=>r.branchId===branchId);

  const alerts = useMemo(() => {
    const out: { level: string; text: string; meta: string; action: string; screen: Screen; primary: boolean }[] = [];
    for (const inv of data.inventory) {
      if (inv.expiresAt && new Date(inv.expiresAt).getTime() < Date.now() + 18 * 3600_000 && !inv.isIngredient) {
        out.push({ level: "خطر", text: `${inv.itemName} — تنتهي الليلة`,
          meta: inv.branchName, action: "راجع المخزون", screen: "inventory", primary: false });
        break;
      }
    }
    for (const p of data.products) {
      const lowBranch = data.branches.find((b) => b.kind === "SHOP" && (p.stockByBranch[b.id] ?? 0) < p.minStockQtyMilli);
      if (lowBranch) {
        out.push({ level: "انتباه", text: `${p.name} قربت تخلص في ${lowBranch.name}`,
          meta: "باقي أقل من الحد الأدنى", action: "اطلب تحويل", screen: "branches", primary: true });
        break;
      }
    }
    const late = data.cakes.filter(isLate);
    if (late.length) out.push({ level: "خطر",
      text: `${ar(late.length)} طلب تورتة متأخر عن ميعاد التحضير`,
      meta: late[0].branchName, action: "افتح الطلبات", screen: "cakes", primary: true });
    if (wastePct > data.wasteLimitBps / 100) out.push({ level: "انتباه",
      text: `الهالك ${pct(wastePct, 1)} فوق الحد ${pct(data.wasteLimitBps / 100)}`,
      meta: "آخر ٧ أيام إنتاج", action: "راجع الهالك", screen: "production", primary: false });
    const pending = data.transfers.filter((t) => t.status === "PENDING");
    if (pending.length) out.push({ level: "انتباه",
      text: `${ar(pending.length)} تحويل مستني اعتماد`,
      meta: `${pending[0].fromName} ← ${pending[0].toName}`, action: "اعتمد التحويل", screen: "branches", primary: true });
    const diff = data.transfers.filter((t) => t.status === "RECEIVED_DIFF");
    if (diff.length) out.push({ level: "خطر", text: "تحويل اتستلم بفرق وبلاغه مفتوح",
      meta: `${diff[0].fromName} ← ${diff[0].toName}`, action: "راجع التحويلات", screen: "branches", primary: false });
    out.push({ level: "معلومة",
      text: `عربونات تورت مفتوحة ${egp(data.owner.depositLiabilityPiasters)} ج (التزام)`,
      meta: `باقي عند الاستلام ${egp(data.owner.balanceDuePiasters)} ج`,
      action: "طلبات التورت", screen: "cakes", primary: false });
    return out;
  }, [data, wastePct]);

  const statusRows = [
    { label: "بيتحضّر", n: open.filter((o) => o.status === "PREP").length },
    { label: "جاهز للاستلام", n: open.filter((o) => o.status === "READY").length },
    { label: "جديد لسه ما بدأش", n: open.filter((o) => o.status === "NEW").length },
    { label: "متأخر", n: open.filter(isLate).length },
  ];
  const maxStatus = Math.max(...statusRows.map((s) => s.n), 1);
  const maxWeek = Math.max(...data.week.map((x) => x.salesPiasters), 1);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto scroll-thin pe-1">
      {/* الفلاتر فوق، قبل البطل — مش مدفونة تحت */}
      <div className="flex items-center gap-4 mb-6 flex-wrap">
        <span className="text-[20px] font-bold">{data.todayLabel}</span>
        <ChipSelect label="الفرع" value={branchId} onChange={setBranchId}
          options={[{ value: "all", label: "كل الفروع" }, ...shops.map((b) => ({ value: b.id, label: b.name }))]} />
        <ChipSelect label="اليوم" value={day} onChange={setDay}
          options={[{ value: "today", label: "اليوم" }, { value: "yesterday", label: "أمس" }]} />
        {data.demoData && <span className="ms-auto text-[17px] text-grey">بيانات تجريبية للعرض</span>}
      </div>
      <div className="grid grid-cols-[1.55fr_1fr] gap-6 items-stretch">
        {/* البطل المارون */}
        <section className="bg-brand text-white rounded-[32px] px-11 py-10 flex flex-col">
          <div className="text-[21px] text-white/85">مبيعات {day === "today" ? "اليوم" : "أمس"} · {branchName}</div>
          <div className="text-[104px] font-bold leading-tight mt-4">{egp(sales)} <span className="text-[36px] font-semibold">ج</span></div>
          <div className="grid grid-cols-4 gap-4 mt-9">
            {[[ "فواتير", ar(invoices) ],[ "الهامش", pct(margin) ],
              [ "الهالك", pct(wastePct, 1) ],[ "الأدراج", `${egp(cash)} ج` ]].map(([l,v])=>(
              <span key={l} className="block rounded-[20px] bg-white/13 px-6 py-5">
                <span className="block text-[18px] text-white/80">{l}</span>
                <span className="block text-[36px] font-bold mt-4 leading-none">{v}</span>
              </span>))}
          </div>
          <h2 className="text-[30px] font-bold mt-11 mb-6">الفروع من الهدف</h2>
          <div className="flex flex-col gap-7">
            {branchRows.map(r=>(
              <div key={r.branchId}>
                <div className="flex items-baseline justify-between text-[20px]">
                  <span className="font-semibold">{r.branchName}</span>
                  <span className="text-white/85">{pct(r.targetPct)}</span>
                </div>
                <div className="h-[14px] rounded-full bg-white/25 mt-3 overflow-hidden">
                  <div className="h-full rounded-full bg-white" style={{width:`${Math.min(100,Math.max(0,r.targetPct))}%`}}/>
                </div>
              </div>))}
          </div>
          <p className="mt-auto pt-10 text-[22px] leading-relaxed">
            تقدم البيع {day === "today" ? "النهاردة مقابل أمس" : "أمس مقابل النهاردة"} — {delta >= 0 ? "+" : "−"}{pct(Math.abs(delta), 1)}، {delta >= 0 ? "النهاردة أعلى" : "النهاردة أقل"}.
          </p>
        </section>

        {/* محتاج تصرف دلوقتي */}
        <section className="bg-panel rounded-[32px] px-9 py-9 flex flex-col min-h-0">
          <div className="flex items-baseline justify-between gap-4 shrink-0">
            <h2 className="text-[32px] font-bold">محتاج تصرف دلوقتي</h2>
            <span className="text-[17px] text-grey">{ar(alerts.length)} قبل آخر اليوم</span>
          </div>
          <div className="mt-6 flex flex-col gap-4 overflow-y-auto scroll-thin pe-1">
            {alerts.map((a) => (
              <div key={a.text} className="flex items-center gap-5 px-7 py-6 rounded-[22px] bg-panel2 shrink-0">
                <div className="flex-1 min-w-0">
                  <b className="text-[23px] block leading-snug">{a.text}</b>
                  <span className="block mt-2.5 text-[17px] text-grey">{a.level} · {a.meta}</span>
                </div>
                <button onClick={() => go(a.screen)}
                  className={`min-h-[54px] px-7 rounded-[16px] font-bold text-[18px] shrink-0 ${a.primary
                    ? "bg-accent text-onaccent shadow-[0_3px_0_rgb(62_18_32)] hover:bg-accentlight"
                    : "bg-panel text-ink hover:text-accent"}`}>{a.action}</button>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* التفاصيل تحت البطل: تورت حسب الحالة + ٧ أيام + تقدم الساعات */}

      <div className="grid grid-cols-3 gap-6 mt-5 pb-2">
        <section className="bg-panel rounded-[32px] px-8 py-8">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-[26px] font-bold">طلبات التورت حسب الحالة</h2>
            <button onClick={() => go("cakes")} className="min-h-[48px] px-5 rounded-[14px] bg-panel2 text-[17px] font-bold hover:text-accent shrink-0">افتح الطلبات</button>
          </div>
          <div className="flex flex-col gap-4 mt-7">
            {statusRows.map((s) => (
              <div key={s.label} className="rounded-[18px] bg-panel2 px-6 py-5">
                <div className="flex items-center justify-between text-[19px]">
                  <span className="font-semibold">{s.label}</span><b className="text-[24px]">{ar(s.n)}</b>
                </div>
                <div className="h-[10px] rounded-full bg-panel mt-3.5 overflow-hidden">
                  <div className="h-full rounded-full bg-accent" style={{width:`${Math.max(4,(s.n/maxStatus)*100)}%`}}/>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-panel rounded-[32px] px-8 py-8">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="text-[26px] font-bold">مبيعات آخر ٧ أيام</h2>
            <span className="text-[18px] text-grey">{egp(data.week.reduce((a, d) => a + d.salesPiasters, 0))} ج</span>
          </div>
          <div className="flex flex-col gap-4 mt-7">
            {data.week.map((d) => (
              <div key={d.label} className="rounded-[18px] bg-panel2 px-6 py-4">
                <div className="flex items-center justify-between text-[18px]">
                  <span className="font-semibold">{d.label}</span><b>{egp(d.salesPiasters)} ج</b>
                </div>
                <div className="h-[10px] rounded-full bg-panel mt-3 overflow-hidden">
                  <div className={`h-full rounded-full ${d.label === "اليوم" ? "bg-accent" : "bg-pink"}`}
                    style={{width:`${Math.max(4,(d.salesPiasters/maxWeek)*100)}%`}}/>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-panel rounded-[32px] px-8 py-8 flex flex-col">
          <h2 className="text-[26px] font-bold">تقدم البيع بالساعة</h2>
          <p className="text-grey text-[18px]">من ٨ ص لحد ٨ م، {day === "today" ? "النهاردة" : "أمس"} لحد دلوقتي.</p>
          <div className="mt-8">
            <Sparkline points={data.hourly.map((v) => Math.max(1, v / 100))} id="today-spark" height={190} />
          </div>
          <div className="flex justify-between mt-4 text-[16px] text-grey">
            {["٨ ص", "١٠", "١٢", "٢", "٤", "٦", "٨ م"].map((d) => <span key={d}>{d}</span>)}
          </div>
          <div className="grid grid-cols-2 gap-4 mt-auto pt-8">
            <span className="block rounded-[18px] bg-panel2 px-6 py-5">
              <span className="block text-[17px] text-grey">{day === "today" ? "مقابل أمس" : "مقابل اليوم"}</span>
              <span className="block text-[30px] font-bold mt-3 leading-none">{delta >= 0 ? "+" : "−"}{pct(Math.abs(delta), 1)}</span>
            </span>
            <span className="block rounded-[18px] bg-panel2 px-6 py-5">
              <span className="block text-[17px] text-grey">حد الهالك المسموح</span>
              <span className="block text-[30px] font-bold mt-3 leading-none">{pct(data.wasteLimitBps / 100)}</span>
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}

/* ================= ١٢ تقارير المالك: غامق، أعمدة + فروع + انتباه ================= */
function Owner({ data, go }: { data: Snapshot; go: (s: Screen) => void }) {
  const [q, setQ] = useState("");
  const o = data.owner;
  const rows = o.rows.filter((r) => r.branchName.includes(q.trim()));
  const open = data.cakes.filter((c) => c.status !== "DELIVERED" && c.status !== "CANCELLED");
  const byStatus = [
    { label: "بيتحضّر", n: open.filter((c) => c.status === "PREP").length },
    { label: "جاهز للاستلام", n: open.filter((c) => c.status === "READY").length },
    { label: "جديد لسه ما بدأش", n: open.filter((c) => c.status === "NEW").length },
    { label: "متأخر", n: open.filter(isLate).length },
  ];
  const maxStatus = Math.max(...byStatus.map((s) => s.n), 1);
  const margin = o.monthSalesPiasters
    ? ((o.monthSalesPiasters - o.monthCostPiasters) / o.monthSalesPiasters) * 100 : 0;
  const todaySales = data.branchDay.reduce((a,b)=>a+b.salesPiasters,0);
  const todayInvoices = data.branchDay.reduce((a,b)=>a+b.invoices,0);
  const avgInvoice = todayInvoices ? todaySales / todayInvoices : 0;
  const maxDaily = Math.max(...o.daily, 1);
  const pinkFrom = [...o.daily].sort((a,b)=>b-a)[4] ?? maxDaily;

  const exportReport = () => {
    const text = [
      `حلواني الملكة — تقرير المالك${data.demoData ? " (بيانات تجريبية)" : ""}`,
      `مبيعات آخر ٢٥ يوم: ${egp(o.monthSalesPiasters)} ج`,
      `هامش إجمالي: ${pct(margin)} · هالك: ${pct(o.wastePct, 1)} · مصروفات: ${egp(o.monthExpensesPiasters)} ج`,
      ...o.rows.map((r) => `${r.branchName}: مبيعات ${egp(r.salesPiasters)} ج · من الهدف ${pct(r.targetPct)} · هامش ${pct(r.marginPct)}`),
    ].join("\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = "تقرير-المالك.txt"; a.click();
    URL.revokeObjectURL(url);
  };

  const attention = [
    { text: o.wastePct > data.wasteLimitBps / 100 ? "هالك الفترة أعلى من المعتاد" : "هالك الفترة في الحدود",
      meta: `${pct(o.wastePct, 1)} آخر ٢٥ يوم · الحد ${pct(data.wasteLimitBps / 100)}`,
      action: "راجع الهالك", screen: "production" as Screen, primary: true },
    { text: "طلبات التورت",
      meta: `جديد ${ar(byStatus[2].n)} · بيتحضّر ${ar(byStatus[0].n)} · جاهز ${ar(byStatus[1].n)} · متأخر ${ar(byStatus[3].n)}`,
      action: "افتح الطلبات", screen: "cakes" as Screen, primary: false },
    { text: `عربونات مفتوحة ${egp(o.depositLiabilityPiasters)} ج (التزام)`,
      meta: `باقي عند الاستلام ${egp(o.balanceDuePiasters)} ج`,
      action: "طلبات التورت", screen: "cakes" as Screen, primary: false },
  ];

  return (
    <div className="flex-1 min-h-0 overflow-y-auto scroll-thin pe-1">
      <div className="grid grid-cols-[1.6fr_1fr] gap-6 items-stretch">
        {/* بطل المبيعات الغامق */}
        <section className="bg-panel rounded-[32px] px-11 py-10 flex flex-col">
          <div className="flex items-start justify-between gap-5">
            <div>
              <div className="text-[21px] text-grey">مبيعات آخر ٢٥ يوم</div>
              <div className="text-[96px] font-bold leading-tight mt-4">{egp(o.monthSalesPiasters)} <span className="text-[34px] font-semibold">ج</span></div>
            </div>
            <button onClick={exportReport}
              className="inline-flex items-center gap-2.5 bg-ink text-porcelain text-[18px] font-bold rounded-[16px] px-7 min-h-[56px] shrink-0 hover:opacity-90">
              <Share size={20} /> تصدير التقرير
            </button>
          </div>
          <div className="flex items-end gap-[7px] h-[280px] mt-10" aria-hidden>
            {o.daily.map((v, i) => (
              <span key={i} className="flex-1 rounded-t-[10px]"
                style={{ height: `${Math.max(6, (v / maxDaily) * 100)}%`,
                  background: v >= pinkFrom ? "#e8b7c2" : "#7d2c42" }} />
            ))}
          </div>
          <div className="flex justify-between text-[16px] text-grey mt-4">
            <span>قبل {ar(24)} يوم</span><span>قبل {ar(18)}</span><span>قبل {ar(12)}</span>
            <span>قبل {ar(6)}</span><span>اليوم</span>
          </div>
          <div className="grid grid-cols-4 gap-4 mt-9">
            {[[ "الهامش", pct(margin) ],[ "الهالك", pct(o.wastePct, 1) ],
              [ "الأدراج", `${egp(o.drawerCashPiasters)} ج` ],
              [ "متوسط فاتورة اليوم", `${egp(avgInvoice)} ج` ]].map(([l,v])=>(
              <span key={l} className="block rounded-[20px] bg-panel2 px-6 py-5">
                <span className="block text-[18px] text-grey">{l}</span>
                <span className="block text-[34px] font-bold mt-4 leading-none">{v}</span>
              </span>))}
          </div>
        </section>

        {/* أداء الفروع + انتباه */}
        <section className="bg-panel rounded-[32px] px-9 py-9 flex flex-col min-h-0">
          <div className="flex items-center justify-between gap-4 shrink-0">
            <h2 className="text-[32px] font-bold">أداء الفروع</h2>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="اسم فرع…"
              aria-label="فلتر الفروع"
              className="bg-panel2 rounded-full h-[52px] px-6 outline-none text-[17px] placeholder:text-faint w-[180px]" />
          </div>
          <div className="mt-7 flex flex-col gap-7 overflow-y-auto scroll-thin pe-1">
            {rows.map((r) => {
              const status = r.wastePct > data.wasteLimitBps / 100 ? "هالك عالٍ"
                : r.targetPct < 80 ? "تحت الهدف" : "سليم";
              const shift = data.shifts.find((s) => s.branchId === r.branchId && s.status === "OPEN");
              return (
                <div key={r.branchId} className="shrink-0">
                  <div className="flex items-baseline justify-between gap-4 text-[21px]">
                    <span className="font-bold">{r.branchName}</span>
                    <span className="text-grey">{pct(r.targetPct)}</span>
                  </div>
                  <div className="h-[14px] rounded-full bg-panel2 mt-3 overflow-hidden">
                    <div className="h-full rounded-full bg-pink" style={{width:`${Math.min(100,Math.max(0,r.targetPct))}%`}}/>
                  </div>
                  <div className="text-[17px] text-grey mt-3 leading-relaxed">
                    مبيعات {egp(r.salesPiasters)} ج · هامش {pct(r.marginPct)} · هالك {pct(r.wastePct, 1)} · {status}
                    <br/>{shift ? `${shift.userName} · وردية مفتوحة` : "إنتاج وتوزيع"}
                  </div>
                </div>
              );
            })}
            {rows.length === 0 && <p className="text-grey text-[18px] py-4">مفيش فرع بالاسم ده.</p>}
          </div>

          <h2 className="text-[32px] font-bold mt-10 mb-6 shrink-0">انتباه</h2>
          <div className="flex flex-col gap-4">
            {attention.map((a) => (
              <div key={a.text} className="flex items-center gap-5 px-7 py-6 rounded-[22px] bg-panel2">
                <div className="flex-1 min-w-0">
                  <b className="text-[23px] block leading-snug">{a.text}</b>
                  <span className="block mt-2.5 text-[17px] text-grey">{a.meta}</span>
                </div>
                <button onClick={() => go(a.screen)}
                  className={`min-h-[54px] px-7 rounded-[16px] font-bold text-[18px] shrink-0 ${a.primary
                    ? "bg-accent text-onaccent shadow-[0_3px_0_rgb(62_18_32)] hover:bg-accentlight"
                    : "bg-ink text-porcelain hover:opacity-90"}`}>{a.action}</button>
              </div>
            ))}
          </div>
          <p className="text-[18px] text-grey mt-8">
            الفترة: آخر ٢٥ يوم · كل الفروع · لحد {data.todayLabel}
            {data.demoData ? " · بيانات تجريبية للعرض" : ""}
          </p>
        </section>
      </div>

      {/* تفاصيل المالك تحت: تورت حسب الحالة + فلوس الفترة */}
      <div className="grid grid-cols-2 gap-6 mt-6 pb-2">
        <section className="bg-panel rounded-[32px] px-8 py-8">
          <h2 className="text-[26px] font-bold">طلبات التورت حسب الحالة</h2>
          <div className="flex flex-col gap-4 mt-7">
            {byStatus.map((s) => (
              <div key={s.label} className="rounded-[18px] bg-panel2 px-6 py-5">
                <div className="flex items-center justify-between text-[19px]">
                  <span className="font-semibold">{s.label}</span><b className="text-[24px]">{ar(s.n)}</b>
                </div>
                <div className="h-[10px] rounded-full bg-panel mt-3.5 overflow-hidden">
                  <div className="h-full rounded-full bg-pink" style={{width:`${Math.max(4,(s.n/maxStatus)*100)}%`}}/>
                </div>
              </div>
            ))}
          </div>
        </section>
        <section className="bg-panel rounded-[32px] px-8 py-8">
          <h2 className="text-[26px] font-bold">فلوس الفترة</h2>
          <div className="flex flex-col gap-4 mt-7">
            {[[ "مصروفات الفترة", `${egp(o.monthExpensesPiasters)} ج` ],
              [ "تكلفة المبيعات", `${egp(o.monthCostPiasters)} ج` ],
              [ "عربونات مفتوحة (التزام)", `${egp(o.depositLiabilityPiasters)} ج` ],
              [ "باقي عند الاستلام", `${egp(o.balanceDuePiasters)} ج` ]].map(([l,v])=>(
              <div key={l} className="flex items-center justify-between rounded-[18px] bg-panel2 px-6 py-5 text-[19px]">
                <span className="font-semibold">{l}</span><b className="text-[24px]">{v}</b>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
