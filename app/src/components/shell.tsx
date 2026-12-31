"use client";
/** هيكل الملكة — مخططات v2 (بحث ٢٥): بوابة بسطحين، ريل أيقونات كبيرة،
 *  عنوان + بحث كبسولة في النص + «اتكلم» فوق الشمال. مفيش شريط تحكم تاني؛
 *  فلترة الفرع/اليوم جوه حالة اليوم. كل الأرقام من قاعدة البيانات. */
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  LayoutGrid, Receipt, ChefHat, Store, CakeSlice, ChartColumn,
  Search, Settings, Share, Package, Clock3, LogOut, Sun, Moon,
  Crown, Mic as MicIcon, Landmark, Users, Tag, Ellipsis, X,
} from "lucide-react";
import type { Snapshot } from "@/lib/types";
import { erxActions } from "@/lib/domain/erx";
import { ar, egp, pct, qtyLabel } from "@/lib/format";
import { Sparkline, daysLabel } from "./shared";
import Pos from "./pos";
import Production from "./production";
import Branches from "./branches";
import Cakes, { isLate } from "./cakes";
import Inventory from "./inventory";
import Shifts from "./shifts";
import SettingsScreen, { PricesPanel } from "./settings";
import Catalog from "./catalog";
import Accounting from "./accounting";
import Growth from "./growth";
import VoiceControl, { type PosVoiceAction } from "./voice";
import Executive from "./executive";
import FullscreenButton from "./fullscreen";
import { APP_VERSION } from "@/lib/version";
import { OpsPlan } from "./ops-panel";
import { logoutAction } from "@/app/actions";
import { LanguageToggle, useI18n, translateText } from "@/lib/i18n";
import { formatLocale } from "@/lib/format";
import type { Role } from "@/lib/domain/core";

type Screen = "today" | "pos" | "production" | "branches" | "cakes" | "catalog" | "inventory" | "shifts" | "owner" | "executive" | "accounting" | "growth" | "settings";
/* ناف ٧٣ (تصحيح يونس): الريل بحضوره الكامل — اللي يسع من الارتفاع
   الحقيقي يظهر موزعًا بمسافات، و«المزيد» يشيل الزيادة بس. الأدوات
   (ملء الشاشة/اللغة/المظهر/الخروج) ثابتة تحت بره القايمة دايمًا. */
const NAV: { id: Screen; label: string; icon: typeof Store; roles?: Role[]; group: string; primary?: Role[] }[] = [
  { id: "today", label: "حالة اليوم", icon: LayoutGrid, group: "الشغل اليومي", primary: ["OWNER", "ADMIN", "FACTORY", "CASHIER"] },
  { id: "pos", label: "الكاشير", icon: Receipt, roles: ["OWNER", "ADMIN", "CASHIER"], group: "الشغل اليومي", primary: ["OWNER", "ADMIN", "CASHIER"] },
  { id: "production", label: "الإنتاج والوصفات", icon: ChefHat, roles: ["OWNER", "ADMIN", "FACTORY"], group: "التشغيل", primary: ["FACTORY", "ADMIN"] },
  { id: "branches", label: "الفروع والتحويلات", icon: Store, group: "التشغيل", primary: ["OWNER", "ADMIN", "FACTORY"] },
  { id: "cakes", label: "طلبات التورت", icon: CakeSlice, group: "الشغل اليومي", primary: ["CASHIER", "FACTORY"] },
  { id: "catalog", label: "الأصناف والأسعار", icon: Tag, roles: ["OWNER", "ADMIN"], group: "الإدارة", primary: ["OWNER"] },
  { id: "inventory", label: "المخزون والصلاحية", icon: Package, group: "التشغيل", primary: ["FACTORY"] },
  { id: "shifts", label: "الورديات والقفل", icon: Clock3, roles: ["OWNER", "ADMIN", "CASHIER"], group: "الشغل اليومي", primary: ["CASHIER"] },
  { id: "executive", label: "المراسلات", icon: Crown, roles: ["OWNER", "ADMIN", "FACTORY", "CASHIER"], group: "الشغل اليومي", primary: ["OWNER", "ADMIN"] },
  { id: "owner", label: "تقارير المالك", icon: ChartColumn, roles: ["OWNER", "ADMIN"], group: "الإدارة", primary: ["OWNER", "ADMIN"] },
  { id: "accounting", label: "المحاسبة والأجهزة", icon: Landmark, roles: ["OWNER", "ADMIN"], group: "الإدارة" },
  { id: "growth", label: "الناس والتوصيل", icon: Users, roles: ["OWNER", "ADMIN", "CASHIER"], group: "الإدارة" },
  { id: "settings", label: "الإعدادات والمستخدمون", icon: Settings, roles: ["OWNER", "ADMIN"], group: "الإدارة" },
];
const NAV_GROUPS = ["الشغل اليومي", "التشغيل", "الإدارة"];
/* أولوية الظهور لما الارتفاع ما يسعش الكل: الأهم للدور يفضل باين،
   والزيادة بس تدخل «المزيد». العرض نفسه بترتيب NAV دايمًا. */
const NAV_PRIORITY: Record<Role, Screen[]> = {
  OWNER: ["today","pos","executive","owner","catalog","branches","production","cakes","inventory","accounting","growth","shifts","settings"],
  ADMIN: ["today","pos","production","branches","executive","owner","cakes","inventory","catalog","accounting","growth","shifts","settings"],
  FACTORY: ["production","today","branches","cakes","inventory","executive"],
  CASHIER: ["pos","today","cakes","shifts","branches","inventory","executive","growth"],
};

function ChipSelect({ value, options, onChange, label }: {
  value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; label: string;
}) {
  return (
    <span className="relative inline-block">
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}
        className="rounded-full h-[58px] ps-7 pe-12 text-[19px] font-semibold outline-none cursor-pointer bg-panel ds-elev-card">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </span>
  );
}

function Toast({ toast, plain = false }: { toast: { msg: string; error: boolean } | null; plain?: boolean }) {
  if (!toast) return null;
  return (
    <div role={toast.error ? "alert" : "status"}
      className={plain
        ? `fixed bottom-24 lg:bottom-6 start-4 lg:start-6 z-50 max-w-[calc(100vw-32px)] px-6 py-4 rounded-[24px] bg-panel ds-elev-pop text-[17px] font-bold leading-relaxed ${toast.error ? "text-danger" : "text-success"}`
        : `fixed bottom-24 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 w-max max-w-[calc(100vw-32px)] px-7 py-4 rounded-[24px] bg-panel ds-elev-pop text-[17px] font-bold leading-relaxed text-center ${toast.error ? "text-danger" : "text-success"}`}>
      {toast.msg}
    </div>
  );
}

export default function Shell({ data }: { data: Snapshot }) {
  useI18n(); // rerender on locale switch so numbers/units flip
  const router = useRouter();
  const shops = data.branches.filter((b) => b.kind === "SHOP");
  const nav = NAV.filter((n) => !n.roles || n.roles.includes(data.user.role as Role));
  const role = data.user.role as Role;
  const [entry, setEntryState] = useState<"gate"|"simple"|"full">(
    role==="OWNER"||role==="ADMIN" ? "gate" : "full");
  const [screen, setScreenState] = useState<Screen>(
    role==="CASHIER" ? "pos" : role==="FACTORY" ? "production" : "today");
  const setEntry=(v:"gate"|"simple"|"full")=>{ setEntryState(v); try{sessionStorage.setItem("almaleka-entry",v);}catch{} };
  const setScreen=(v:Screen, sub?:string)=>{ setScreenState(v); try{sessionStorage.setItem("almaleka-screen",v); history.replaceState(null,"",`#${v}${sub?`/${sub}`:""}`);}catch{} };
  // بحث الكيان: الشاشة + فلتر/تمييز الكيان نفسه (مش مجرد فتح الشاشة)
  const goEntity=(screen:Screen, kind:string, id:string, label:string, sub?:string)=>{
    try { sessionStorage.setItem("almaleka-highlight", JSON.stringify({ kind, id, label, at: Date.now() })); } catch {}
    setScreen(screen, sub ?? `${kind}/${id}`); setSearchQ("");
    try { window.dispatchEvent(new CustomEvent("almaleka-highlight", { detail: { kind, id, label } })); } catch {}
    notify(label);
  };
  useEffect(()=>{ try{
    const e=sessionStorage.getItem("almaleka-entry");
    if((role==="OWNER"||role==="ADMIN")&&(e==="simple"||e==="full")) setEntryState(e);
    const fromHash=location.hash.replace("#","").split("/")[0] as Screen;
    const sc=(NAV.some(n=>n.id===fromHash&&(!n.roles||n.roles.includes(role))) ? fromHash
      : sessionStorage.getItem("almaleka-screen")) as Screen|null;
    if(sc&&NAV.some(n=>n.id===sc&&(!n.roles||n.roles.includes(role)))) {
      setScreenState(sc);
      if((role==="OWNER"||role==="ADMIN")&&location.hash) setEntryState("full");
    }
    const onHash=()=>{ const h=location.hash.replace("#","").split("/")[0] as Screen;
      if(NAV.some(n=>n.id===h&&(!n.roles||n.roles.includes(role)))) { setScreenState(h); setEntryState("full"); } };
    window.addEventListener("hashchange",onHash);
    return ()=>window.removeEventListener("hashchange",onHash);
  }catch{} // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  const [branchId, setBranchId] = useState("all");
  const [day, setDay] = useState("today");
  const [theme, setTheme] = useState<"light"|"dark">("light");
  useEffect(()=>{ const s=localStorage.getItem("almaleka-theme"); if(s==="dark"||s==="light") setTheme(s); },[]);
  const toggleTheme=()=>setTheme(v=>{const n=v==="light"?"dark":"light"; localStorage.setItem("almaleka-theme",n); return n;});
  const [touch, setTouch] = useState(false);
  useEffect(() => {
    const read = () => { try { setTouch(localStorage.getItem("almaleka-density") === "touch"); } catch {} };
    read();
    window.addEventListener("almaleka-density", read);
    window.addEventListener("storage", read);
    return () => { window.removeEventListener("almaleka-density", read);
      window.removeEventListener("storage", read); };
  }, []);
  const [searchQ, setSearchQ] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  /* مقاس الشاشة لسعة الناف — فوق أي return عشان ترتيب الـhooks ثابت */
  const [vp, setVp] = useState({ w: 1440, h: 900 });
  useEffect(() => {
    const read = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    read();
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);
  const [voiceAdd, setVoiceAdd] = useState<{productId:string;qtyMilli:number;nonce:number}|null>(null);
  const [voiceAction, setVoiceAction] = useState<{action:PosVoiceAction;nonce:number}|null>(null);
  const posAction = (action: PosVoiceAction) => setVoiceAction({ action, nonce: Date.now() });
  const [toast, setToast] = useState<{ msg: string; error: boolean } | null>(null);
  const [logoutWarn, setLogoutWarn] = useState(0);
  const dark = theme==="dark" || screen==="owner";
  const title = NAV.find((n) => n.id === screen)!.label;
  const posBranch = branchId === "all"
    ? (data.user.branchId && shops.some((b) => b.id === data.user.branchId) ? data.user.branchId : shops[0]?.id ?? "")
    : branchId;

  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);
  const notify = (msg: string, error = false) => {
    setToast({ msg, error });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  };
  const goSearch = () => {
    const norm = (t: string) => t.toLowerCase()
      .replace(/[ً-ٰٟ]/g, "").replace(/ـ/g, "")
      .replace(/[إأآا]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
      .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).trim();
    const q = norm(searchQ); if (!q) return;
    const digits = q.replace(/\D/g, "");
    const has = (t: string) => norm(t).includes(q) || norm(translateText(t)).includes(q);
    const can = (id: Screen) => nav.some((n) => n.id === id);
    const product = data.products.find((x) => has(x.name) || has(x.category) || x.code === q);
    const cake = data.cakes.find((x) => has(x.customerName) || has(x.description) || x.code.toLowerCase() === q);
    const customer = data.growth.loyalty.customers.find((x) => has(x.name)
      || (digits.length >= 4 && x.phone.replace(/\D/g, "").includes(digits)));
    const employee = data.growth.payroll.employees.find((x) => has(x.name));
    const order = data.growth.delivery.orders.find((x) => has(x.customerName)
      || x.code.toLowerCase() === q
      || (digits.length >= 4 && x.phone.replace(/\D/g, "").includes(digits)));
    const user = data.users.find((x) => has(x.name));
    const supplier = data.ops.supplierBalances.find((x) => has(x.name));
    const branchHit = data.branches.find((x) => has(x.name));
    // كيان بعينه الأول: يفتح شاشته ويفلتر/يميّز الكيان نفسه
    if (product && can("catalog"))
      return goEntity("catalog", "product", product.id, product.name);
    if (product && can(role === "FACTORY" ? "production" : "pos"))
      return goEntity(role === "FACTORY" ? "production" : "pos", "product", product.id, product.name);
    if (cake && can("cakes")) return goEntity("cakes", "cake", cake.id, cake.customerName);
    if (order && can("growth"))
      return goEntity("growth", "order", order.id, order.customerName, `delivery/${order.id}`);
    if (customer && can("growth"))
      return goEntity("growth", "customer", customer.id, customer.name, `loyalty/${customer.id}`);
    if (employee && can("growth"))
      return goEntity("growth", "employee", employee.id, employee.name, `people/${employee.id}`);
    if (user && can("settings")) return goEntity("settings", "user", user.id, user.name);
    if (supplier && can("accounting")) return goEntity("accounting", "supplier", supplier.supplierId, supplier.name);
    if (branchHit && can("branches")) { setBranchId(branchHit.id);
      return goEntity("branches", "branch", branchHit.id, branchHit.name); }
    // بحث بالنوع/الموضوع: كلمة النوع لوحدها توصل لتبويبها
    const typeHit: [RegExp, Screen, string?][] = [
      [/عميل|زبون|ولاء|نقط|loyalty|points|customer/, "growth", "loyalty"],
      [/موظف|مرتب|حضور|سلفه|payroll|attendance|employee/, "growth", "people"],
      [/توصيل|اوردر|delivery|order/, "growth", "delivery"],
      [/فاتوره الكترونيه|مصلحه|eta|e-invoice/, "growth", "eta"],
      [/سعر|اسعار|صنف|اصناف|كتالوج|price|catalog/, "catalog"],
      [/مستخدم|صلاحيه|setting|user/, "settings"],
      [/مورد|محاسبه|قيود|accounting|supplier|device/, "accounting"],
      [/تورت|cake/, "cakes"],
      [/فرع|تحويل|branch|transfer/, "branches"],
      [/وصف|انتاج|خطه بكره|توقع|هالك|production|recipe|waste|forecast|plan/, role === "CASHIER" ? "today" : "production"],
      [/مخزون|صلاحيه|stock|expiry|inventory/, "inventory"],
      [/رساله|مراسلات|message/, "executive"],
      [/ورديه|قفل|مصروف|shift|expense/, "shifts"],
      [/بيع|فاتوره|كاشير|pos|sale/, "pos"],
      [/تقارير|مالك|owner|report/, "owner"],
    ];
    const byType = typeHit.find(([re, id]) => re.test(q) && can(id));
    const hit = nav.find((n) => has(n.label))
      ?? (byType ? nav.find((n) => n.id === byType[1]) : undefined);
    if (!hit) { notify("مش لاقي حاجة بالاسم ده — جرّب اسم صنف أو عميل أو صفحة", true); return; }
    setScreen(hit.id, byType && hit.id === byType[1] ? byType[2] : undefined); setSearchQ("");
  };
  // الخروج ما يضيّعش فواتير أوفلاين لسه ما اتزامنتش: تحذير صريح،
  // والطابور ومفتاح الجهاز بيفضلوا على الجهاز لحد ما صاحبهم يرجع
  // يزامنهم. اللي بيتمسح: كود الدخول المحفوظ وحالة الشاشة.
  const doLogout = async () => {
    try {
      localStorage.removeItem("almaleka-login-code");
      sessionStorage.removeItem("almaleka-entry");
      sessionStorage.removeItem("almaleka-screen");
    } catch {}
    await logoutAction(); router.push("/login"); router.refresh();
  };
  const logout = async () => {
    let mine = 0;
    try {
      const q = JSON.parse(localStorage.getItem("almaleka-offline-sales") ?? "[]") as
        { queuedBy?: string }[];
      mine = q.filter((x) => !x.queuedBy || x.queuedBy === data.user.id).length;
    } catch {}
    if (mine > 0) { setLogoutWarn(mine); return; }
    await doLogout();
  };
  const logoutModal = logoutWarn > 0 ? (
    <div className="fixed inset-0 z-[95] bg-black/45 grid place-items-center px-4" role="alertdialog"
      aria-modal="true" aria-label="فواتير أوفلاين لسه ما اتزامنتش">
      <div className="w-full max-w-[480px] rounded-[28px] bg-panel px-8 py-8 ds-elev-modal text-ink">
        <h3 className="text-[24px] font-bold leading-snug">في {ar(logoutWarn)} فاتورة أوفلاين لسه ما اتزامنتش</h3>
        <div className="facts on-panel mt-5">
          <div className="fact"><span>الطابور</span><b>هيفضل على الجهاز</b></div>
          <div className="fact"><span>المزامنة</span><b>لما ترجع تدخل بنفسك</b></div>
          <div className="fact"><span>الأحسن</span><b>استنى النت يرجع الأول</b></div>
        </div>
        <div className="mt-6 flex gap-3">
          <button onClick={() => setLogoutWarn(0)}
            className="flex-1 h-[60px] rounded-[16px] bg-accent text-onaccent text-[19px] font-bold ds-press">استنى المزامنة</button>
          <button onClick={() => { setLogoutWarn(0); void doLogout(); }}
            className="flex-1 h-[60px] rounded-[16px] bg-panel2 text-danger text-[19px] font-bold">اخرج برضه</button>
        </div>
      </div>
    </div>
  ) : null;

  /* ===== ٠١ البوابة: سطحين حقيقيين، معاينة حية من بياناته ===== */
  if (entry === "gate") {
    const inv = data.branchDay.reduce((a,b)=>a+b.invoices,0);
    const todaySales = data.branchDay.reduce((a,b)=>a+b.salesPiasters,0);
    const decisions = erxActions(data).length;
    const openMsgs = data.messages.filter(m=>m.status!=="DONE").length;
    const best = [...data.owner.rows].sort((a,b)=>b.salesPiasters-a.salesPiasters)[0];
    const targetSum = shops.reduce((a,b)=>a+(b.targetPiasters||0),0);
    const progress = targetSum > 0
      ? Math.min(100, Math.max(0, (data.owner.monthSalesPiasters / targetSum) * 100))
      : Math.min(100, Math.max(0, best?.targetPct ?? 0));
    return (
    <div data-theme={theme} className="relative h-[100dvh] overflow-y-auto lg:overflow-hidden grid grid-cols-1 grid-rows-[minmax(min-content,0.85fr)_auto_minmax(min-content,1.15fr)] lg:grid-rows-1 lg:grid-cols-2 bg-porcelain text-ink">
      <h1 className="sr-only">الملكة — اختار تدخل إزاي</h1>
      <div className="gate-controls relative row-start-2 lg:row-start-auto lg:absolute lg:top-1/2 lg:left-1/2 lg:-translate-x-1/2 lg:-translate-y-1/2 z-20 flex flex-wrap justify-center items-center gap-2 sm:gap-3 px-2 py-2 lg:p-0 bg-porcelain lg:bg-transparent max-w-[calc(100vw-8px)] lg:max-w-[calc(100vw-16px)]">
        <VoiceControl data={data} dark={theme==="dark"} go={(x)=>{ if (nav.some((n)=>n.id===x)) { setScreen(x as Screen); setEntry("full"); } else notify("الشاشة دي مش من صلاحياتك", true); }} posAdd={(productId,qtyMilli)=>{ setVoiceAdd({productId,qtyMilli,nonce:Date.now()}); setScreen("pos"); setEntry("full"); }} posAction={(a)=>{ posAction(a); setScreen("pos"); setEntry("full"); }} notify={notify} refresh={()=>router.refresh()} />
        <FullscreenButton />
        <LanguageToggle />
        <button title={theme==="dark"?"الوضع الفاتح":"الوضع الغامق"} aria-label="تبديل الثيم" onClick={toggleTheme}
          className="h-[54px] w-[54px] rounded-full grid place-items-center bg-panel text-grey ds-elev-card hover:text-ink">{theme==="dark"?<Sun size={24}/>:<Moon size={24}/>}</button>
        <button title="خروج" aria-label="خروج" onClick={() => void logout()}
          className="h-[54px] w-[54px] rounded-full grid place-items-center bg-panel text-grey ds-elev-card hover:text-danger"><LogOut size={24}/></button>
      </div>
      <button onClick={()=>setEntry("simple")} aria-label="ادخل بالبسيط"
        className="row-start-1 lg:row-start-auto min-h-0 lg:overflow-y-auto scroll-thin bg-brand text-white text-start px-5 sm:px-10 2xl:px-16 py-4 sm:py-8 2xl:py-12 flex flex-col hover:brightness-110 focus-visible:outline-4 focus-visible:-outline-offset-4">
        <span className="flex items-center justify-between">
          <span className="inline-flex items-center gap-3 text-[20px] font-semibold"><Crown size={27}/> الملكة</span>
          <span data-no-i18n className="text-[20px] text-white/85">{data.user.name}</span>
        </span>
        <span className="mt-4 sm:mt-14 block">
          <span className="block text-[clamp(32px,9vw,82px)] lg:text-[clamp(34px,4.6vw,82px)] font-bold leading-[1.15]">البسيط</span>
          <span className="block text-[20px] sm:text-[24px] text-white/85 mt-3 sm:mt-8 leading-relaxed">اسأل، وشوف اللي مستني قرارك بس.</span>
        </span>
        <span className="mt-auto block rounded-[28px] bg-black/20 px-6 sm:px-10 py-4 sm:py-9">
          <span className="block text-[18px] sm:text-[20px] text-white/80">مبيعات الفترة{data.demoData?" · بيانات تجريبية للعرض":""}</span>
          <span className="block text-[clamp(28px,7vw,62px)] lg:text-[clamp(32px,3.4vw,62px)] font-bold leading-tight mt-2 sm:mt-4">{egp(data.owner.monthSalesPiasters)} <span className="text-[32px]">ج</span></span>
          <span className="hidden lg:block h-[14px] rounded-full bg-white/25 mt-7 overflow-hidden" role="progressbar" aria-label="تقدم مبيعات الفترة من الهدف" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}>
            <span className="block h-full rounded-full bg-white" style={{width:`${progress}%`}}/>
          </span>

        </span>
      </button>
      <button onClick={()=>setEntry("full")} aria-label="ادخل بكل حاجة"
        className="row-start-3 lg:row-start-auto min-h-0 lg:overflow-y-auto scroll-thin bg-porcelain text-ink text-start px-5 sm:px-10 2xl:px-16 py-4 sm:py-8 2xl:py-12 flex flex-col hover:bg-panel focus-visible:outline-4 focus-visible:-outline-offset-4">
        <span className="flex items-center justify-between gap-3 text-[18px] sm:text-[20px] font-semibold">
          <span>{data.todayLabel}</span><span className="text-grey">كل الفروع</span>
        </span>
        <span className="mt-4 sm:mt-14 block">
          <span className="block text-[clamp(32px,9vw,82px)] lg:text-[clamp(34px,4.6vw,82px)] font-bold leading-[1.15]">كل حاجة</span>
          <span className="block text-[20px] sm:text-[24px] text-grey mt-3 sm:mt-8 leading-relaxed">الكاشير والإنتاج والفروع والمخزون والمراسلات.</span>
        </span>
        <span className="mt-auto block rounded-[28px] bg-panel ds-elev-panel p-3 sm:p-7">
          <span className="grid grid-cols-3 gap-2 sm:gap-4">
            {[[ "فواتير اليوم", ar(inv) ],[ "مبيعات اليوم", `${egp(todaySales)} ج` ],[ "مستني قرارك", ar(decisions) ]].map(([l,v])=>(
              <span key={l} className="block rounded-[20px] bg-panel2 px-3 sm:px-6 py-1.5 sm:py-6">
                <span className="block text-[16px] sm:text-[18px] text-grey leading-snug">{l}</span>
                <span className="block text-[clamp(18px,5.2vw,38px)] lg:text-[36px] font-bold mt-0.5 sm:mt-4 leading-tight">{v}</span>
              </span>))}
          </span>
          <span className="hidden min-[1024px]:min-[760px]:grid grid-cols-2 gap-4 mt-4">
            <span className="block rounded-[20px] bg-brand text-white px-6 py-6">
              <span className="block text-[18px] text-white/80">أحسن فرع</span>
              <span className="block text-[34px] font-bold mt-4 leading-none">{best?.branchName ?? "—"}</span>
            </span>
            <span className="block rounded-[20px] bg-panel2 px-6 py-6">
              <span className="block text-[18px] text-grey">رسايل مفتوحة</span>
              <span className="block text-[36px] font-bold mt-4 leading-none">{ar(openMsgs)}</span>
            </span>
          </span>
        </span>
      </button>
      <Toast toast={toast} />{logoutModal}
    </div>); }
  if (entry === "simple") return (
    <div data-theme={theme} className="relative">
      <Executive data={data} notify={notify} go={(x)=>{setScreen(x as Screen); setEntry("full");}}
        mode="simple" onSwitch={(m)=>setEntry(m)} refresh={()=>router.refresh()}
        headerExtra={<>
          <VoiceControl data={data} dark={theme==="dark"} go={(x)=>{ if (nav.some((n)=>n.id===x)) { setScreen(x as Screen); setEntry("full"); } else notify("الشاشة دي مش من صلاحياتك", true); }} posAdd={(productId,qtyMilli)=>{ setVoiceAdd({productId,qtyMilli,nonce:Date.now()}); setScreen("pos"); setEntry("full"); }} posAction={(a)=>{ posAction(a); setScreen("pos"); setEntry("full"); }} notify={notify} refresh={()=>router.refresh()} />
          <FullscreenButton />
          <LanguageToggle />
          <button title={theme==="dark"?"الوضع الفاتح":"الوضع الغامق"} aria-label="تبديل الثيم" onClick={toggleTheme}
            className="h-[54px] w-[54px] rounded-full grid place-items-center bg-panel text-grey ds-elev-card hover:text-ink">{theme==="dark"?<Sun size={24}/>:<Moon size={24}/>}</button>
          <button title="خروج" aria-label="خروج" onClick={() => void logout()}
            className="h-[54px] w-[54px] rounded-full grid place-items-center bg-panel text-grey ds-elev-card hover:text-danger"><LogOut size={24}/></button>
        </>} />
      <Toast toast={toast} plain />{logoutModal}
    </div>);

  /* سعة الريل من مقاس الشاشة الحقيقي: اللي يسع يظهر، والزيادة بس
     تدخل «المزيد». أول رسم بمقاس افتراضي حتمي (هيدريشن سليم)،
     وبعد التركيب المقاس الحقيقي بيظبط العدد. */
  const isMobileNav = vp.w < 768;
  const railBtnSize = vp.h >= 1000 ? 58 : vp.h >= 840 ? 52 : vp.h >= 700 ? 48 : 44;
  const navSlots = isMobileNav
    ? Math.max(3, Math.floor((vp.w - 16 + 6) / 52))
    : Math.floor((vp.h - 24 - (4 * railBtnSize + 24) - 12 + 10) / (railBtnSize + 10));
  const ranked = [...nav].sort((a, b) =>
    NAV_PRIORITY[role].indexOf(a.id) - NAV_PRIORITY[role].indexOf(b.id));
  /* على التليفون «المزيد» دايمًا موجود عشان الأدوات في أوله بوضوح؛
     على الريل الجانبي لو كله سايع مفيش المزيد أصلًا. */
  const shownCount = isMobileNav
    ? Math.min(nav.length, Math.max(2, navSlots - 1))
    : nav.length <= navSlots ? nav.length : Math.max(3, navSlots - 1);
  let shownRanked = ranked.slice(0, shownCount);
  /* الشاشة الحالية عمرها ما تتدفن: لو في الزيادة تبدّل مكان آخر ظاهر */
  if (!shownRanked.some((n) => n.id === screen) && shownRanked.length) {
    const cur = nav.find((n) => n.id === screen);
    if (cur) shownRanked = [...shownRanked.slice(0, -1), cur];
  }
  const shownIds = new Set(shownRanked.map((n) => n.id));
  const shownNav = nav.filter((n) => shownIds.has(n.id));
  const overflowNav = nav.filter((n) => !shownIds.has(n.id));
  const hasMore = isMobileNav || overflowNav.length > 0;
  const inMore = overflowNav.some((n) => n.id === screen);
  const railTotal = shownNav.length + (hasMore && !isMobileNav ? 1 : 0);
  const railAvail = vp.h - 24 - (4 * railBtnSize + 24) - 12;
  const railGap = Math.max(10, Math.min(24,
    (railAvail - railTotal * railBtnSize) / Math.max(1, railTotal + 1)));
  const goScreen = (id: Screen) => { setMoreOpen(false); setScreen(id);
    requestAnimationFrame(() => window.scrollTo({ top: 0 })); };
  const railBtn = (active: boolean) =>
    `rounded-[20px] grid place-items-center shrink-0 focus-visible:outline-4 focus-visible:outline-offset-2 ${active ? "bg-accent text-onaccent ds-press" : "bg-panel2 text-grey hover:text-ink"}`;
  const utilBtn = "rounded-[20px] grid place-items-center shrink-0 bg-panel2 text-grey hover:text-ink focus-visible:outline-4 focus-visible:outline-offset-2";

  return (
    <div data-theme={dark?"dark":"light"} data-density={touch?"touch":"ops"} className="min-h-[100dvh] flex flex-col-reverse md:flex-row bg-porcelain text-ink">
      {/* ناف ٧٣: حضور كامل موزع، أدوات ثابتة تحت، المزيد للزيادة بس */}
      <nav aria-label="الشاشات" style={{ "--rail-btn": `${railBtnSize}px` } as React.CSSProperties}
        className="rail shrink-0 min-h-0 w-[72px] sm:w-[82px] xl:w-[90px] bg-rail flex flex-col items-center py-[12px] px-[14px]">
        <div className="rail-main flex flex-col items-center justify-start flex-1 min-h-0 w-full"
          style={{ gap: isMobileNav ? 6 : railGap }}>
          {shownNav.map((n) => (
            <button key={n.id} title={n.label} aria-label={n.label} aria-current={screen === n.id}
              onClick={() => goScreen(n.id)} className={railBtn(screen === n.id)}>
              <n.icon size={27} strokeWidth={2} />
            </button>
          ))}
          {hasMore && (
            <button title="المزيد" aria-label="المزيد — الشاشات الزيادة" aria-expanded={moreOpen}
              aria-current={inMore} onClick={() => setMoreOpen((v) => !v)} className={railBtn(inMore || moreOpen)}>
              <Ellipsis size={29} strokeWidth={2.2} />
            </button>
          )}
        </div>
        {/* الأدوات تحت خالص زي ما كانت — بره القايمة، باينة دايمًا */}
        <div className="rail-utils hidden md:flex flex-col items-center gap-[8px] pt-[12px] w-full">
          <FullscreenButton rail />
          <LanguageToggle rail />
          <button title={theme==="dark"?"الوضع الفاتح":"الوضع الغامق"} aria-label="تبديل الثيم" onClick={toggleTheme} className={utilBtn}>
            {theme==="dark"?<Sun size={26}/>:<Moon size={26}/>}
          </button>
          <button title="خروج" aria-label="خروج" onClick={() => void logout()} className={`${utilBtn} hover:text-danger`}>
            <LogOut size={26}/>
          </button>
        </div>
      </nav>
      {moreOpen && (
        <div className="fixed inset-0 z-[70] bg-black/45" role="dialog" aria-modal="true" aria-label="المزيد"
          onClick={() => setMoreOpen(false)}>
          <div className="more-sheet absolute inset-x-3 bottom-[calc(84px+env(safe-area-inset-bottom))] md:inset-x-auto md:bottom-6 md:start-[104px] md:w-[430px] max-h-[calc(100dvh-120px)] overflow-y-auto keep-scroll rounded-[28px] bg-panel ds-elev-modal p-5 sm:p-7"
            onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-[26px] font-bold">{overflowNav.length ? "شاشات زيادة" : "المزيد"}</h2>
              <button aria-label="اقفل" onClick={() => setMoreOpen(false)}
                className="w-[52px] h-[52px] rounded-[16px] grid place-items-center bg-panel2 text-grey hover:text-ink"><X size={26}/></button>
            </div>
            {/* على التليفون الأدوات في أول اللوحة بالاسم — مش مدفونة.
                على الريل الجانبي هي باينة تحت أصلًا، فاللوحة للزيادة بس. */}
            <div className="mt-5 md:hidden grid grid-cols-4 gap-2">
              <span className="flex flex-col items-center gap-1.5"><FullscreenButton /><span className="text-[16px] font-bold">ملء الشاشة</span></span>
              <span className="flex flex-col items-center gap-1.5"><LanguageToggle /><span className="text-[16px] font-bold">اللغة</span></span>
              <span className="flex flex-col items-center gap-1.5">
                <button aria-label="تبديل الثيم" onClick={toggleTheme}
                  className="h-[54px] w-[54px] rounded-full grid place-items-center bg-panel2 text-grey">
                  {theme==="dark"?<Sun size={24}/>:<Moon size={24}/>}</button>
                <span className="text-[16px] font-bold">المظهر</span></span>
              <span className="flex flex-col items-center gap-1.5">
                <button aria-label="خروج" onClick={() => void logout()}
                  className="h-[54px] w-[54px] rounded-full grid place-items-center bg-panel2 text-danger"><LogOut size={24}/></button>
                <span className="text-[16px] font-bold text-danger">خروج</span></span>
            </div>
            {NAV_GROUPS.map((g) => {
              const items = overflowNav.filter((n) => n.group === g);
              if (!items.length) return null;
              return (
                <div key={g} className="mt-6">
                  <h3 className="text-[19px] font-bold text-accent">{g}</h3>
                  <div className="mt-3 grid grid-cols-2 gap-3">
                    {items.map((n) => (
                      <button key={n.id} aria-current={screen === n.id} onClick={() => goScreen(n.id)}
                        className={`min-h-[88px] rounded-[22px] px-4 py-4 flex flex-col items-start justify-between gap-3 text-start ${screen === n.id ? "bg-accent text-onaccent ds-press" : "bg-panel2 hover:bg-pinksoft"}`}>
                        <n.icon size={30} strokeWidth={2} />
                        <span className="text-[19px] font-bold leading-snug">{n.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
            <div className="mt-6 flex items-center">
              <span data-no-i18n className="ms-auto text-[16px] font-semibold text-grey">نسخة {APP_VERSION}</span>
            </div>
          </div>
        </div>
      )}
      <div className="flex-1 min-w-0 flex flex-col px-3.5 sm:px-6 xl:px-10 pb-28 md:pb-8">
      {/* حالة اليوم مالك/مدير (٧٤، مربط الفرس): العنوان والتاريخ يمشوا
          مع السكرول، الثابت البحث و«اتكلم» بس. باقي الصفحات زي ما هي. */}
      {screen === "today" && (role === "OWNER" || role === "ADMIN") ? (<>
        <div className="sticky top-0 sm:top-5 z-50 flex items-center sm:items-start justify-end gap-3 py-3.5 sm:py-0 sm:h-0 pointer-events-none">
          <label className="pointer-events-auto flex flex-1 sm:flex-none sm:w-[420px] items-center gap-3 rounded-full px-6 h-[54px] focus-within:ring-[3px] focus-within:ring-accentlight/40 bg-panel ds-elev-card">
            <Search size={21} className="text-faint shrink-0" />
            <input value={searchQ} onChange={(e) => setSearchQ(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && goSearch()}
              placeholder="دوّر في النظام…" aria-label="دوّر في النظام"
              className="bg-transparent outline-none text-[18px] flex-1 min-w-0 placeholder:text-faint" />
          </label>
          <div className="pointer-events-auto shrink-0">
            <VoiceControl data={data} dark={dark} go={(x)=>{ if (nav.some((n)=>n.id===x)) setScreen(x as Screen); else notify("الشاشة دي مش من صلاحياتك", true); }} posAdd={(productId,qtyMilli)=>setVoiceAdd({productId,qtyMilli,nonce:Date.now()})} posAction={posAction} notify={notify} refresh={()=>router.refresh()} />
          </div>
        </div>
        <header className="flex items-center gap-3 xl:gap-6 relative py-3.5 xl:py-5 flex-wrap">
          <h1 className="text-[clamp(24px,5vw,36px)] font-bold leading-tight min-w-0">{title}</h1>
          {data.demoData && <span className="hidden xl:inline text-[16px] font-semibold text-grey whitespace-nowrap">بيانات تجريبية للعرض</span>}
        </header>
      </>) : (
      <header className="shell-header flex items-center gap-3 xl:gap-6 relative py-3.5 xl:py-5 flex-wrap -mx-3.5 sm:-mx-6 xl:-mx-10 px-3.5 sm:px-6 xl:px-10">
        <h1 className="text-[clamp(24px,5vw,36px)] font-bold leading-tight min-w-0">{title}</h1>
        {data.demoData && <span className="hidden xl:inline text-[16px] font-semibold text-grey whitespace-nowrap">بيانات تجريبية للعرض</span>}
        {screen!=="pos" && <label className="flex order-3 basis-full sm:order-none sm:basis-auto sm:flex-1 sm:max-w-[420px] items-center gap-3 rounded-full px-6 h-[54px] focus-within:ring-[3px] focus-within:ring-accentlight/40 bg-panel ds-elev-card">
          <Search size={21} className="text-faint shrink-0" />
          <input value={searchQ} onChange={(e) => setSearchQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && goSearch()}
            placeholder="دوّر في النظام…" aria-label="دوّر في النظام"
            className="bg-transparent outline-none text-[18px] flex-1 min-w-0 placeholder:text-faint" />
        </label>}
        <div className="ms-auto">
          <VoiceControl data={data} dark={dark} go={(x)=>{ if (nav.some((n)=>n.id===x)) setScreen(x as Screen); else notify("الشاشة دي مش من صلاحياتك", true); }} posAdd={(productId,qtyMilli)=>setVoiceAdd({productId,qtyMilli,nonce:Date.now()})} posAction={posAction} notify={notify} refresh={()=>router.refresh()} />
        </div>
      </header>)}
        <main className="flex-1 min-w-0 flex flex-col pt-2">
          {screen === "today" && <Today data={data} branchId={branchId} setBranchId={setBranchId} day={day} setDay={setDay} go={setScreen} />}
          {screen === "pos" && <Pos data={data} branchId={posBranch} notify={notify} refresh={() => router.refresh()} voiceAdd={voiceAdd} voiceAction={voiceAction} />}
          {screen === "production" && <Production data={data} notify={notify} />}
          {screen === "branches" && <Branches data={data} notify={notify} />}
          {screen === "cakes" && <Cakes data={data} branchId={branchId} notify={notify} />}
          {screen === "catalog" && (
            <div className="flex flex-col gap-6">
              <PricesPanel data={data} notify={notify} />
              <Catalog data={data} notify={notify} />
            </div>
          )}
          {screen === "inventory" && <Inventory data={data} notify={notify} />}
          {screen === "shifts" && <Shifts data={data} notify={notify} />}
          {screen === "executive" && <Executive data={data} notify={notify} go={(x)=>setScreen(x as Screen)} mode="full" onSwitch={(m)=>setEntry(m)} refresh={()=>router.refresh()} />}
          {screen === "owner" && <Owner data={data} go={setScreen} />}
          {screen === "accounting" && <Accounting data={data} notify={notify} />}
          {screen === "growth" && <Growth data={data} notify={notify} />}
          {screen === "settings" && <SettingsScreen data={data} notify={notify} />}
        </main>
      </div>
      <Toast toast={toast} />{logoutModal}
    </div>
  );
}


/* ===== حالة اليوم للمصنع: إنتاج وهالك وتورت وتحويلات — من غير مبيعات ولا أدراج ===== */
function FactoryToday({ data, go }: { data: Snapshot; go: (s: Screen) => void }) {
  const today0 = new Date(); today0.setHours(0, 0, 0, 0);
  const runsToday = data.production.filter((x) => new Date(x.createdAt) >= today0);
  const expToday = runsToday.reduce((a, x) => a + x.expectedQtyMilli, 0);
  const wasteToday = runsToday.reduce((a, x) => a + x.wasteQtyMilli, 0);
  const wasteTodayPct = expToday ? (wasteToday / expToday) * 100 : 0;
  const costToday = runsToday.reduce((a, x) => a + x.totalCostPiasters, 0);
  const openCakes = data.cakes.filter((c) => c.status !== "DELIVERED" && c.status !== "CANCELLED");
  const toPrep = openCakes.filter((c) => c.status === "NEW" || c.status === "PREP");
  const late = data.cakes.filter(isLate);
  const pending = data.transfers.filter((t) => t.status === "PENDING");
  const inTransit = data.transfers.filter((t) => t.status === "IN_TRANSIT");
  const openMsgs = data.messages.filter((m) => m.status !== "DONE");
  const factory = data.branches.find((b) => b.kind === "FACTORY");
  const shops = data.branches.filter((b) => b.kind === "SHOP");

  const alerts: { level: string; text: string; meta: string; action: string; screen: Screen; primary: boolean }[] = [];
  if (late.length) alerts.push({ level: "خطر", text: `${ar(late.length)} طلب تورتة متأخر عن ميعاد التحضير`,
    meta: late[0].branchName, action: "افتح الطلبات", screen: "cakes", primary: true });
  const expiring = data.inventory.find((i) => i.expiresAt && new Date(i.expiresAt).getTime() < Date.now() + 18 * 3600_000);
  if (expiring) alerts.push({ level: "خطر", text: `${expiring.itemName} — تنتهي الليلة`,
    meta: expiring.branchName, action: "راجع المخزون", screen: "inventory", primary: false });
  const dueToday = data.cakes.filter((c) => (c.status === "NEW" || c.status === "PREP")
    && new Date(c.pickupAt).getTime() >= Date.now()
    && new Date(c.pickupAt).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }) === new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }))
    .sort((a, b) => a.pickupAt.localeCompare(b.pickupAt));
  if (dueToday.length) alerts.push({ level: "انتباه",
    text: `${ar(dueToday.length)} تورتة تسليمها النهاردة لسه للتحضير`,
    meta: `أقربها ${dueToday[0].customerName} في ${dueToday[0].branchName}`,
    action: "طابور التحضير", screen: "cakes", primary: true });
  const shortages = shops.flatMap((b) => data.products
    .filter((prod) => prod.active && (prod.stockByBranch[b.id] ?? 0) < prod.minStockQtyMilli)
    .map((prod) => ({ prod, b })));
  if (shortages.length) alerts.push({ level: "انتباه",
    text: `${shortages[0].prod.name} قربت تخلص في ${shortages[0].b.name}`,
    meta: shortages.length > 1 ? `باقي أقل من الحد الأدنى · ولسه ${ar(shortages.length - 1)} صنف تحت الحد` : "باقي أقل من الحد الأدنى",
    action: "اطلب تحويل", screen: "branches", primary: true });
  const reorder = data.ops.reorder[0];
  if (reorder && reorder.coverDays < 5) alerts.push({ level: "انتباه",
    text: `${reorder.name} يكفي ${daysLabel(reorder.coverDays)} بس`,
    meta: "خامة قربت تخلص من المخزن — اطلب من بدري",
    action: "راجع الخامات", screen: "inventory", primary: false });
  if (pending.length) alerts.push({ level: "انتباه", text: `${ar(pending.length)} تحويل مستني اعتماد المدير`,
    meta: `${pending[0].fromName} ← ${pending[0].toName}`, action: "شوف التحويلات", screen: "branches", primary: false });
  const arriving = inTransit.filter((t) => t.toBranchId === factory?.id);
  if (arriving.length) alerts.push({ level: "معلومة", text: `${ar(arriving.length)} تحويل في الطريق للمصنع`,
    meta: `${arriving[0].fromName} ← ${arriving[0].toName}`, action: "استلم", screen: "branches", primary: true });
  if (data.owner.wastePct > data.wasteLimitBps / 100) alerts.push({ level: "انتباه",
    text: `هالك الفترة ${pct(data.owner.wastePct, 1)} فوق الحد ${pct(data.wasteLimitBps / 100)}`,
    meta: "من تشغيلات الإنتاج", action: "راجع الهالك", screen: "production", primary: false });
  if (openMsgs.length) alerts.push({ level: "معلومة", text: `${ar(openMsgs.length)} رسالة مفتوحة`,
    meta: openMsgs[0].title, action: "افتح المراسلات", screen: "executive", primary: false });
  if (!alerts.length) alerts.push({ level: "معلومة", text: "مفيش حاجة مستعجلة في المصنع",
    meta: "الإنتاج والتورت والتحويلات ماشية", action: "افتح الإنتاج", screen: "production", primary: true });

  const statusRows = [
    { label: "جديد لسه ما بدأش", n: openCakes.filter((o) => o.status === "NEW").length },
    { label: "بيتحضّر", n: openCakes.filter((o) => o.status === "PREP").length },
    { label: "جاهز للاستلام", n: openCakes.filter((o) => o.status === "READY").length },
    { label: "متأخر", n: late.length },
  ];
  const maxStatus = Math.max(...statusRows.map((x) => x.n), 1);
  const ingredients = Array.from(new Map(data.recipes.filter((r) => r.active).flatMap((r) => r.lines.map((l) => [l.ingredientId, l]))).values())
    .sort((a, b) => a.stockQtyMilli - b.stockQtyMilli).slice(0, 5);
  const maxIng = Math.max(...ingredients.map((i) => i.stockQtyMilli), 1);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto scroll-thin pe-1">
      <div className="flex items-center gap-4 mb-6 flex-wrap">
        <span className="text-[20px] font-bold">{data.todayLabel}</span>
        <span className="text-[18px] font-semibold text-accent">المصنع</span>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-6 items-stretch">
        <section className="bg-brand text-white rounded-[32px] px-5 sm:px-11 py-8 sm:py-10 flex flex-col">
          <div className="text-[22px] text-white/85">تشغيلات النهاردة · المصنع</div>
          <div className="flex items-baseline gap-5 mt-4"><span className="text-[clamp(44px,11vw,104px)] whitespace-nowrap font-bold leading-none">{ar(runsToday.length)}</span><span className="text-[28px] sm:text-[36px] font-semibold">تشغيلة</span></div>
          <div className="grid grid-cols-2 min-[900px]:grid-cols-4 gap-4 mt-9">
            {[[ "هالك النهاردة", pct(wasteTodayPct, 1) ],
              [ "هالك الفترة", pct(data.owner.wastePct, 1) ],
              [ "تورت للتحضير", ar(toPrep.length) ],
              [ "تكلفة إنتاج اليوم", `${egp(costToday)} ج` ]].map(([l, v]) => (
              <span key={l} className="block min-w-0 rounded-[20px] bg-white/13 px-4 sm:px-6 py-5">
                <span className="block text-[18px] text-white/80">{l}</span>
                <span className="block text-[28px] sm:text-[36px] font-bold mt-4 leading-none">{v}</span>
              </span>))}
          </div>
          <h2 className="text-[30px] font-bold mt-11 mb-6">آخر تشغيلات</h2>
          <div className="flex flex-col gap-4">
            {runsToday.slice(0, 4).map((x) => (
              <div key={x.id} className="flex items-center justify-between gap-5 rounded-[20px] bg-white/13 px-7 py-5">
                <span className="min-w-0">
                  <span className="block text-[22px] font-bold leading-snug">{x.productName}</span>
                  <span className="block mt-2 text-[17px] text-white/80">
                    {ar(x.code)} · فعلي {qtyLabel(x.actualQtyMilli, x.sellBy)} من {qtyLabel(x.expectedQtyMilli, x.sellBy)}
                  </span>
                </span>
                <b className="text-[26px] font-bold leading-none shrink-0">{egp(x.totalCostPiasters)} ج</b>
              </div>
            ))}
            {runsToday.length === 0 && <p className="text-[19px] text-white/85">لسه مفيش تشغيلات النهاردة — سجّل أول تشغيلة من الإنتاج.</p>}
          </div>
          <p className="mt-auto pt-10 text-[22px] leading-relaxed">
            حد الهالك المسموح {pct(data.wasteLimitBps / 100)}، وهالك الفترة {pct(data.owner.wastePct, 1)}.
          </p>
        </section>

        <section className="bg-panel rounded-[32px] px-5 sm:px-9 py-7 sm:py-9 flex flex-col min-h-0">
          <div className="flex items-baseline justify-between gap-4 shrink-0">
            <h2 className="text-[32px] font-bold">محتاج تصرف دلوقتي</h2>
            <span className="text-[17px] text-grey">{ar(alerts.length)} قبل آخر اليوم</span>
          </div>
          <div className="mt-6 flex flex-col gap-4 overflow-y-auto scroll-thin pe-1">
            {alerts.map((a) => (
              <div key={a.text} className="flex flex-col items-stretch gap-4 px-5 sm:px-7 py-5 sm:py-6 rounded-[22px] bg-panel2 shrink-0">
                <div className="flex-1 min-w-0">
                  <b className="text-[24px] block leading-snug">{a.text}</b>
                  <span className="block mt-2.5 text-[17px] text-grey">{a.level} · {a.meta}</span>
                </div>
                <button onClick={() => go(a.screen)}
                  className={`min-h-[54px] px-7 rounded-[16px] font-bold text-[18px] shrink-0 w-full ${a.primary
                    ? "bg-accent text-onaccent ds-press hover:bg-accentlight"
                    : "bg-panel text-ink hover:text-accent"}`}>{a.action}</button>
              </div>
            ))}
          </div>
          <div className="mt-auto pt-6 shrink-0">
            <div className="flex flex-col items-stretch min-[560px]:flex-row min-[560px]:items-center justify-between gap-4 min-[560px]:gap-5 rounded-[22px] bg-panel2 px-5 sm:px-7 py-5 sm:py-6">
              <div className="min-w-0">
                <b className="text-[22px] block leading-snug">تحويلات ورسايل</b>
                <span className="block mt-2 text-[17px] text-grey">
                  {ar(pending.length)} مستني اعتماد · {ar(inTransit.length)} في الطريق · {ar(openMsgs.length)} رسالة مفتوحة
                </span>
              </div>
              <button onClick={() => go("branches")}
                className="min-h-[54px] px-7 rounded-[16px] bg-panel font-bold text-[18px] shrink-0 w-full hover:text-accent">التحويلات</button>
            </div>
          </div>
        </section>
      </div>

      <div className="mt-5"><OpsPlan data={data} go={(s) => go(s as Screen)} compact /></div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mt-5 pb-2">
        <section className="bg-panel rounded-[32px] px-5 sm:px-8 py-7 sm:py-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[26px] font-bold">تورت للتحضير حسب الحالة</h2>
            <button onClick={() => go("cakes")} className="min-h-[48px] px-5 rounded-[14px] bg-panel2 text-[17px] font-bold hover:text-accent shrink-0">افتح الطلبات</button>
          </div>
          <div className="flex flex-col gap-4 mt-7">
            {statusRows.map((x) => (
              <div key={x.label} className="rounded-[18px] bg-panel2 px-6 py-5">
                <div className="flex items-center justify-between text-[19px]">
                  <span className="font-semibold">{x.label}</span><b className="text-[24px]">{ar(x.n)}</b>
                </div>
                <div className="h-[10px] rounded-full bg-panel mt-3.5 overflow-hidden">
                  <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(4, (x.n / maxStatus) * 100)}%` }} />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-panel rounded-[32px] px-5 sm:px-8 py-7 sm:py-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[26px] font-bold">هالك الفروع</h2>
            <button onClick={() => go("branches")} className="min-h-[48px] px-5 rounded-[14px] bg-panel2 text-[17px] font-bold hover:text-accent shrink-0">الفروع والتحويلات</button>
          </div>
          <div className="flex flex-col gap-4 mt-7">
            {shops.map((b) => {
              const d = data.branchDay.find((x) => x.branchId === b.id);
              const wp = d?.wastePct ?? 0;
              return (
                <div key={b.id} className="rounded-[18px] bg-panel2 px-6 py-5">
                  <div className="flex items-center justify-between text-[19px]">
                    <span className="font-semibold">{b.name}</span>
                    <b className={`text-[24px] ${wp > data.wasteLimitBps / 100 ? "text-danger" : ""}`}>{pct(wp, 1)}</b>
                  </div>
                  <div className="h-[10px] rounded-full bg-panel mt-3.5 overflow-hidden">
                    <div className={`h-full rounded-full ${wp > data.wasteLimitBps / 100 ? "bg-danger" : "bg-accent"}`}
                      style={{ width: `${Math.min(100, Math.max(4, (wp / 8) * 100))}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="bg-panel rounded-[32px] px-5 sm:px-8 py-7 sm:py-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[26px] font-bold">أقل خامات في المخزن</h2>
            <button onClick={() => go("inventory")} className="min-h-[48px] px-5 rounded-[14px] bg-panel2 text-[17px] font-bold hover:text-accent shrink-0">المخزون والصلاحية</button>
          </div>
          <div className="flex flex-col gap-4 mt-7">
            {ingredients.map((i) => (
              <div key={i.ingredientId} className="rounded-[18px] bg-panel2 px-6 py-5">
                <div className="flex items-center justify-between text-[19px]">
                  <span className="font-semibold">{i.name}</span>
                  <b className="text-[24px]">{qtyLabel(i.stockQtyMilli, "WEIGHT")}</b>
                </div>
                <div className="h-[10px] rounded-full bg-panel mt-3.5 overflow-hidden">
                  <div className="h-full rounded-full bg-pink" style={{ width: `${Math.max(4, (i.stockQtyMilli / maxIng) * 100)}%` }} />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}


/* ===== حالة اليوم للكاشير: فرعه بس — بيع وتورت ومخزون ورسايل، من غير هامش ولا درج مكشوف ===== */
function CashierToday({ data, day, setDay, go }: {
  data: Snapshot; day: string; setDay: (v: string) => void; go: (s: Screen) => void;
}) {
  const branch = data.branches.find((b) => b.id === data.user.branchId);
  const d = data.branchDay.find((b) => b.branchId === data.user.branchId);
  const sales = day === "today" ? (d?.salesPiasters ?? 0) : (d?.yesterdayPiasters ?? 0);
  const other = day === "today" ? (d?.yesterdayPiasters ?? 0) : (d?.salesPiasters ?? 0);
  const delta = other ? ((sales - other) / other) * 100 : 0;
  const targetPct = branch?.targetPiasters ? ((d?.salesPiasters ?? 0) / branch.targetPiasters) * 100 : 0;
  const openCakes = data.cakes.filter((c) => c.status !== "DELIVERED" && c.status !== "CANCELLED");
  const ready = openCakes.filter((c) => c.status === "READY");
  const late = data.cakes.filter(isLate);
  const deposits = openCakes.reduce((a, c) => a + Math.max(0, c.depositPiasters - c.collectedPiasters), 0);
  const balance = openCakes.reduce((a, c) => a + Math.max(0, c.totalPiasters - c.depositPiasters - c.collectedPiasters), 0);
  const myShift = data.shifts.find((s) => s.status === "OPEN" && s.userId === data.user.id);
  const openMsgs = data.messages.filter((m) => m.status !== "DONE");
  const arriving = data.transfers.filter((t) => t.status === "IN_TRANSIT" && t.toBranchId === data.user.branchId);
  const pending = data.transfers.filter((t) => t.status === "PENDING");
  const low = data.products.filter((p) => p.active && (p.stockByBranch[data.user.branchId ?? ""] ?? 0) < p.minStockQtyMilli);
  const expiring = data.inventory.filter((i) => !i.isIngredient && i.expiresAt && new Date(i.expiresAt).getTime() < Date.now() + 18 * 3600_000);

  const alerts: { level: string; text: string; meta: string; action: string; screen: Screen; primary: boolean }[] = [];
  if (late.length) alerts.push({ level: "خطر", text: `${ar(late.length)} طلب تورتة متأخر عن ميعاد التسليم`,
    meta: late[0].customerName, action: "افتح الطلبات", screen: "cakes", primary: true });
  if (ready.length) alerts.push({ level: "انتباه", text: `${ar(ready.length)} تورتة جاهزة للاستلام`,
    meta: ready[0].customerName, action: "سلّم واقبض", screen: "cakes", primary: true });
  const dueTodayCakes = openCakes.filter((c) => c.status !== "READY"
    && new Date(c.pickupAt).getTime() >= Date.now()
    && new Date(c.pickupAt).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }) === new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }))
    .sort((a, b) => a.pickupAt.localeCompare(b.pickupAt));
  if (dueTodayCakes.length) alerts.push({ level: "انتباه",
    text: `${ar(dueTodayCakes.length)} تورتة تسليمها النهاردة لسه بتتحضّر`,
    meta: `أقربها ${dueTodayCakes[0].customerName} الساعة ${new Date(dueTodayCakes[0].pickupAt).toLocaleTimeString("ar-EG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" })}`,
    action: "افتح الطلبات", screen: "cakes", primary: true });
  if (expiring.length) alerts.push({ level: "خطر", text: `${expiring[0].itemName} — تنتهي الليلة`,
    meta: "بيّعها أو سجّلها هالك بسبب", action: "راجع المخزون", screen: "inventory", primary: false });
  if (low.length) alerts.push({ level: "انتباه", text: `${low[0].name} قربت تخلص في فرعك`,
    meta: `${ar(low.length)} صنف تحت الحد الأدنى`, action: "اطلب تحويل", screen: "branches", primary: true });
  if (arriving.length) alerts.push({ level: "انتباه", text: `${ar(arriving.length)} تحويل وصل فرعك ومستني تأكيد الاستلام`,
    meta: `${arriving[0].fromName} ← ${arriving[0].toName}`, action: "استلم", screen: "branches", primary: true });
  // اعتماد المدير مش تصرف الكاشير — باين في كارت التحويلات تحت، مش في «محتاج تصرف»
  if (openMsgs.length) alerts.push({ level: "معلومة", text: `${ar(openMsgs.length)} رسالة مفتوحة`,
    meta: openMsgs[0].title, action: "افتح المراسلات", screen: "executive", primary: false });
  if (!myShift) alerts.push({ level: "انتباه", text: "مفيش وردية مفتوحة باسمك",
    meta: "افتح وردية قبل ما تبيع عشان الدرج يتحسب عليك", action: "افتح وردية", screen: "shifts", primary: true });
  if (!alerts.length) alerts.push({ level: "معلومة", text: "مفيش حاجة مستعجلة في فرعك",
    meta: "البيع والتورت والمخزون ماشيين", action: "افتح الكاشير", screen: "pos", primary: true });

  const statusRows = [
    { label: "جديد لسه ما بدأش", n: openCakes.filter((o) => o.status === "NEW").length },
    { label: "بيتحضّر", n: openCakes.filter((o) => o.status === "PREP").length },
    { label: "جاهز للاستلام", n: ready.length },
    { label: "متأخر", n: late.length },
  ];
  const maxStatus = Math.max(...statusRows.map((x) => x.n), 1);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto scroll-thin pe-1">
      <div className="flex items-center gap-4 mb-6 flex-wrap">
        <span className="text-[20px] font-bold">{data.todayLabel}</span>
        <span className="text-[18px] font-semibold text-accent">{branch?.name}</span>
        <ChipSelect label="اليوم" value={day} onChange={setDay}
          options={[{ value: "today", label: "اليوم" }, { value: "yesterday", label: "أمس" }]} />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-6 items-stretch">
        <section className="bg-brand text-white rounded-[32px] px-6 sm:px-11 py-10 flex flex-col">
          <div className="text-[22px] text-white/85">مبيعات {day === "today" ? "اليوم" : "أمس"} · {branch?.name}</div>
          <div className="text-[clamp(38px,9.5vw,104px)] whitespace-nowrap font-bold leading-tight mt-4">{egp(sales)} <span className="text-[36px] font-semibold">ج</span></div>
          <div className="grid grid-cols-2 min-[900px]:grid-cols-4 gap-4 mt-9">
            {[[ day === "today" ? "فواتير اليوم" : "فواتير النهارده لحد دلوقتي", ar(d?.invoices ?? 0) ],
              [ "تورت مفتوحة", ar(openCakes.length) ],
              [ "عربون معانا", `${egp(deposits)} ج` ],
              [ "باقي عند التسليم", `${egp(balance)} ج` ]].map(([l, v]) => (
              <span key={l} className="block min-w-0 rounded-[20px] bg-white/13 px-4 sm:px-6 py-5">
                <span className="block text-[18px] text-white/80">{l}</span>
                <span className="block text-[28px] sm:text-[36px] font-bold mt-4 leading-none">{v}</span>
              </span>))}
          </div>
          <h2 className="text-[30px] font-bold mt-11 mb-6">فرعك من هدف اليوم</h2>
          <div className="flex items-baseline justify-between gap-4 text-[20px]">
            <span className="font-semibold min-w-0">{branch?.name}</span>
            <span className="text-white/85 shrink-0 whitespace-nowrap">{pct(targetPct)}</span>
          </div>
          <div className="h-[14px] rounded-full bg-white/25 mt-3 overflow-hidden" role="progressbar" aria-label={`${branch?.name} من الهدف`} aria-valuenow={Math.round(targetPct)} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full bg-white" style={{ width: `${Math.min(100, Math.max(0, targetPct))}%` }} />
          </div>
          <p className="mt-auto pt-10 text-[22px] leading-relaxed">
            {myShift ? "ورديتك مفتوحة — العدّ الأعمى في شاشة الورديات آخر اليوم." : "لسه ما فتحتش وردية النهاردة."}
            {" "}{day === "today" && sales === 0 ? `لسه مفيش بيع النهاردة — امبارح كان ${egp(other)} ج.` : `البيع ${day === "today" ? "النهاردة مقابل أمس" : "أمس مقابل النهاردة"} ${delta >= 0 ? "+" : "−"}${pct(Math.abs(delta), 1)}.`}
          </p>
        </section>

        <section className="bg-panel rounded-[32px] px-6 sm:px-9 py-9 flex flex-col min-h-0">
          <div className="flex items-baseline justify-between gap-4 shrink-0 flex-wrap">
            <h2 className="text-[32px] font-bold">محتاج تصرف دلوقتي</h2>
            <span className="text-[17px] text-grey">{ar(alerts.length)} قبل آخر اليوم</span>
          </div>
          <div className="mt-6 flex flex-col gap-4 overflow-y-auto scroll-thin pe-1">
            {alerts.map((a) => (
              <div key={a.text} className="flex flex-col items-stretch gap-4 px-5 sm:px-7 py-5 sm:py-6 rounded-[22px] bg-panel2 shrink-0">
                <div className="flex-1 min-w-0">
                  <b className="text-[24px] block leading-snug">{a.text}</b>
                  <span className="block mt-2.5 text-[17px] text-grey">{a.level} · {a.meta}</span>
                </div>
                <button onClick={() => go(a.screen)}
                  className={`min-h-[54px] px-7 rounded-[16px] font-bold text-[18px] shrink-0 w-full ${a.primary
                    ? "bg-accent text-onaccent ds-press hover:bg-accentlight"
                    : "bg-panel text-ink hover:text-accent"}`}>{a.action}</button>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="mt-5"><OpsPlan data={data} go={(s) => go(s as Screen)} compact /></div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mt-5 pb-2">
        <section className="bg-panel rounded-[32px] px-5 sm:px-8 py-7 sm:py-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[26px] font-bold">طلبات التورت حسب الحالة</h2>
            <button onClick={() => go("cakes")} className="min-h-[48px] px-5 rounded-[14px] bg-panel2 text-[17px] font-bold hover:text-accent shrink-0">افتح الطلبات</button>
          </div>
          <div className="flex flex-col gap-4 mt-7">
            {statusRows.map((x) => (
              <div key={x.label} className="rounded-[18px] bg-panel2 px-6 py-5">
                <div className="flex items-center justify-between text-[19px]">
                  <span className="font-semibold">{x.label}</span><b className="text-[24px]">{ar(x.n)}</b>
                </div>
                <div className="h-[10px] rounded-full bg-panel mt-3.5 overflow-hidden">
                  <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(4, (x.n / maxStatus) * 100)}%` }} />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-panel rounded-[32px] px-5 sm:px-8 py-7 sm:py-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[26px] font-bold">قرب يخلص في فرعك</h2>
            <button onClick={() => go("inventory")} className="min-h-[48px] px-5 rounded-[14px] bg-panel2 text-[17px] font-bold hover:text-accent shrink-0">المخزون والصلاحية</button>
          </div>
          <div className="flex flex-col gap-4 mt-7">
            {low.slice(0, 4).map((prod) => (
              <div key={prod.id} className="flex items-center justify-between gap-4 rounded-[18px] bg-panel2 px-6 py-5">
                <span className="text-[19px] font-semibold min-w-0">{prod.name}</span>
                <b className="text-[22px] shrink-0">{qtyLabel(prod.stockByBranch[data.user.branchId ?? ""] ?? 0, prod.sellBy)}</b>
              </div>
            ))}
            {low.length === 0 && <p className="text-[18px] text-grey">كله فوق الحد الأدنى في فرعك.</p>}
          </div>
        </section>

        <section className="bg-panel rounded-[32px] px-5 sm:px-8 py-7 sm:py-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[26px] font-bold">تحويلات ورسايل</h2>
            <button onClick={() => go("executive")} className="min-h-[48px] px-5 rounded-[14px] bg-panel2 text-[17px] font-bold hover:text-accent shrink-0">افتح المراسلات</button>
          </div>
          <div className="flex flex-col gap-4 mt-7">
            {[[ "في الطريق لفرعك", ar(arriving.length) ],
              [ "مستني اعتماد المدير", ar(pending.length) ],
              [ "رسايل مفتوحة", ar(openMsgs.length) ],
              [ "فواتير معلقة باسمك", ar(data.heldInvoices.length) ]].map(([l, v]) => (
              <div key={l} className="flex items-center justify-between gap-4 rounded-[18px] bg-panel2 px-6 py-5">
                <span className="text-[19px] font-semibold">{l}</span><b className="text-[24px]">{v}</b>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

/* ================= ٠٣ حالة اليوم: بطل مارون + صفوف قرار ================= */
function Today({ data, branchId, setBranchId, day, setDay, go }: {
  data: Snapshot; branchId: string; setBranchId:(v:string)=>void;
  day: string; setDay:(v:string)=>void; go: (s: Screen) => void;
}) {
  if (data.user.role === "FACTORY") return <FactoryToday data={data} go={go} />;
  if (data.user.role === "CASHIER") return <CashierToday data={data} day={day} setDay={setDay} go={go} />;
  const shops = data.branches.filter((b) => b.kind === "SHOP");
  const scoped = branchId === "all" ? data.branchDay : data.branchDay.filter((b) => b.branchId === branchId);
  const sales = scoped.reduce((a, b) => a + (day === "today" ? b.salesPiasters : b.yesterdayPiasters), 0);
  const other = scoped.reduce((a, b) => a + (day === "today" ? b.yesterdayPiasters : b.salesPiasters), 0);
  const delta = other ? ((sales - other) / other) * 100 : 0;
  const invoices = scoped.reduce((a, b) => a + b.invoices, 0);
  const wastePct = branchId === "all" ? data.owner.wastePct : (data.owner.rows.find(r=>r.branchId===branchId)?.wastePct ?? data.owner.wastePct);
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
    for (const p of data.products.filter((x) => x.active)) {
      const lowBranch = data.branches.find((b) => b.kind === "SHOP" && (p.stockByBranch[b.id] ?? 0) < p.minStockQtyMilli);
      if (lowBranch) {
        out.push({ level: "انتباه", text: `${p.name} قربت تخلص في ${lowBranch.name}`,
          meta: "باقي أقل من الحد الأدنى", action: "اطلب تحويل", screen: "branches", primary: false });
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
      text: `${ar(pending.length)} تحويلات مستنية اعتماد`,
      meta: `${pending[0].fromName} ← ${pending[0].toName}`, action: "اعتمد التحويل", screen: "branches", primary: true });
    const diff = data.transfers.filter((t) => t.status === "RECEIVED_DIFF");
    if (diff.length) out.push({ level: "خطر", text: "تحويل اتستلم بفرق وبلاغه مفتوح",
      meta: `${diff[0].fromName} ← ${diff[0].toName}`, action: "راجع التحويلات", screen: "branches", primary: false });
    out.push({ level: "معلومة",
      text: `عربونات تورت مفتوحة ${egp(data.owner.depositLiabilityPiasters)} ج`,
      meta: `التزام · باقي عند الاستلام ${egp(data.owner.balanceDuePiasters)} ج`,
      action: "طلبات التورت", screen: "cakes", primary: false });
    /* ترتيب اللوحة: اللي محتاج زرار تقيل الأول، وبعده الخطر، فالمعلومة */
    const rank = (a: typeof out[number]) =>
      (a.primary ? 0 : 2) + (a.level === "خطر" ? 0 : a.level === "انتباه" ? 1 : 2);
    return out.sort((a, b) => rank(a) - rank(b));
  }, [data, wastePct]);

  const statusRows = [
    { label: "بيتحضّر", n: open.filter((o) => o.status === "PREP").length },
    { label: "جاهز للاستلام", n: open.filter((o) => o.status === "READY").length },
    { label: "جديد لسه ما بدأش", n: open.filter((o) => o.status === "NEW").length },
    { label: "متأخر", n: open.filter(isLate).length },
  ];
  const [allDecisions, setAllDecisions] = useState(false);
  const shownAlerts = allDecisions ? alerts : alerts.slice(0, 5);
  const drawer = data.shifts.filter(x=>x.status==="OPEN"&&(branchId==="all"||x.branchId===branchId))
    .reduce((a,x)=>a+(x.expectedNowPiasters??0),0);
  return (
    <div className="flex-1 min-h-0 pe-1">
      {/* التاريخ والفلاتر أول view ويمشوا مع السكرول */}
      <div className="flex items-center gap-3 mb-6 flex-wrap">
        <span className="text-[20px] font-bold me-1">{data.todayLabel}</span>
        {[{ value: "all", label: "كل الفروع" }, ...shops.map((b) => ({ value: b.id, label: b.name }))].map((o) => (
          <button key={o.value} onClick={() => setBranchId(o.value)} aria-pressed={branchId === o.value}
            className={`min-h-[48px] sm:min-h-[54px] px-4 sm:px-6 rounded-full text-[17px] sm:text-[18px] font-bold ${branchId === o.value
              ? "bg-accent text-onaccent ds-press" : "bg-panel ds-elev-card hover:text-accent"}`}>{o.label}</button>
        ))}
        {[{ value: "today", label: "اليوم" }, { value: "yesterday", label: "أمس" }].map((o) => (
          <button key={o.value} onClick={() => setDay(o.value)} aria-pressed={day === o.value}
            className={`min-h-[48px] sm:min-h-[54px] px-4 sm:px-6 rounded-full text-[17px] sm:text-[18px] font-bold ${day === o.value
              ? "bg-accent text-onaccent ds-press" : "bg-panel ds-elev-card hover:text-accent"}`}>{o.label}</button>
        ))}
      </div>

      {/* البطل: شريط على قد محتواه — رقم المبيعات وبلاطاته والفروع، صفر فراغ ميت */}
      <section className="bg-brand text-white rounded-[32px] px-6 sm:px-10 py-8">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,1.7fr)] gap-6 lg:gap-8 items-stretch">
          <div className="min-w-0 flex flex-col justify-center">
            <span className="text-[19px] font-semibold text-white/80">مبيعات {day === "today" ? "اليوم" : "أمس"}{branchId !== "all" && <> · {branchName}</>}</span>
            <b className="block text-[clamp(52px,4vw,76px)] font-bold leading-none mt-3">{egp(sales)} <span className="text-[26px]">ج</span></b>
            <div className="flex flex-wrap gap-2.5 mt-5">
              <span className="rounded-full bg-white/13 px-4 py-2 text-[17px] font-bold">{day === "today" ? "امبارح" : "النهاردة"}: {egp(other)} ج</span>
              <span className="rounded-full bg-white/13 px-4 py-2 text-[17px] font-bold">هامش الفترة {pct(margin)}</span>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3.5">
            {[[ "الفواتير", ar(invoices) ],
              [ "الهالك", pct(wastePct, 1) ],
              [ "الأدراج دلوقتي", `${egp(drawer)} ج` ]].map(([l,v])=>(
              <span key={l} className="flex min-w-0 flex-col justify-center rounded-[20px] bg-white/13 px-4 sm:px-5 py-5">
                <span className="block text-[17px] font-semibold text-white/80">{l}</span>
                <span className="block text-[26px] sm:text-[34px] font-bold mt-3 leading-none">{v}</span>
              </span>))}
          </div>
          <div className="min-w-0 flex flex-col">
            <h3 className="text-[20px] font-bold mb-3.5">الفروع من الهدف</h3>
            <div className="grid grid-cols-1 min-[640px]:grid-cols-3 gap-3.5 flex-1">
              {branchRows.map(r=>(
                <div key={r.branchId} className="flex flex-col justify-center rounded-[20px] bg-white/13 px-5 py-4 min-w-0">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-[18px] font-semibold min-w-0">{r.branchName}</span>
                    <span className="text-[24px] font-bold shrink-0 whitespace-nowrap">{pct(r.targetPct)}</span>
                  </div>
                  <div className="h-[12px] rounded-full bg-white/25 mt-3.5 overflow-hidden" role="progressbar" aria-label={`${r.branchName} من الهدف`} aria-valuenow={Math.round(r.targetPct)} aria-valuemin={0} aria-valuemax={100}>
                    <div className="h-full rounded-full bg-white" style={{width:`${Math.min(100,Math.max(0,r.targetPct))}%`}}/>
                  </div>
                </div>))}
            </div>
          </div>
        </div>
      </section>

      {/* محتاج تصرف: كروت بأزرارها في شبكة متوازنة، مش عمود ممدود */}
      <section className="bg-panel ds-elev-panel rounded-[32px] px-5 sm:px-9 py-7 sm:py-8 mt-6">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-[32px] font-bold">محتاج تصرف دلوقتي</h2>
          <span className="text-[17px] font-semibold text-accent">{ar(alerts.length)} قبل آخر اليوم</span>
        </div>
        <div className="mt-6 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-4">
          {shownAlerts.map((a, i) => (
            <article key={a.text} className={`rounded-[22px] bg-panel2 px-6 sm:px-7 py-6 flex flex-col xl:col-span-2 ${shownAlerts.length === 5 && i >= 3 ? "xl:col-span-3" : ""} ${shownAlerts.length === 4 ? "xl:col-span-3" : ""}`}>
              <b className="text-[24px] block leading-snug">{a.text}</b>
              <span className="block mt-2.5 text-[17px] text-grey">
                {a.level} · {a.meta}
              </span>
              <span className="block flex-1 min-h-5" aria-hidden />
              <button onClick={() => go(a.screen)}
                className={`w-full min-h-[58px] px-7 rounded-[16px] font-bold text-[18px] ${a.primary || a.action === "اطلب تحويل"
                  ? "bg-accent text-onaccent ds-press hover:bg-accentlight"
                  : "bg-panel text-ink ds-elev-card hover:text-accent"}`}>{a.action}</button>
            </article>
          ))}
        </div>
        {alerts.length > 5 && !allDecisions && (
          <button onClick={() => setAllDecisions(true)}
            className="mt-5 min-h-[52px] text-[18px] font-bold text-accent hover:text-ink">
            كل القرارات ←
          </button>
        )}
      </section>

      <div className="mt-6"><OpsPlan data={data} go={(s) => go(s as Screen)} variant="today" /></div>

      {/* إيقاع اليوم: تورت + ٧ أيام + بالساعة، صفوف بس */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mt-6 pb-2 items-start">
        <section className="bg-panel ds-elev-panel rounded-[32px] px-5 sm:px-8 py-7 sm:py-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[26px] font-bold">التورت دلوقتي</h2>
            <button onClick={() => go("cakes")} className="min-h-[48px] px-5 rounded-[14px] bg-panel2 text-[17px] font-bold text-accent hover:text-ink shrink-0">افتح الطلبات</button>
          </div>
          <div className="grid grid-cols-2 gap-3.5 mt-6">
            {statusRows.map((s) => (
              <div key={s.label} className="rounded-[20px] bg-panel2 px-5 py-5 min-w-0">
                <span className={`block text-[17px] font-semibold ${s.label === "متأخر" && s.n > 0 ? "text-danger" : "text-accent"}`}>{s.label}</span>
                <b className={`block text-[36px] font-bold mt-3 leading-none ${s.label === "متأخر" && s.n > 0 ? "text-danger" : ""}`}>{ar(s.n)}</b>
                <div className="h-[10px] rounded-full bg-panel mt-4 overflow-hidden">
                  <div className={`h-full rounded-full ${s.label === "متأخر" && s.n > 0 ? "bg-danger" : "bg-accent"}`}
                    style={{width:`${Math.min(100,(s.n/Math.max(1,...statusRows.map(x=>x.n)))*100)}%`}}/>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-panel ds-elev-panel rounded-[32px] px-5 sm:px-8 py-7 sm:py-8">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="text-[26px] font-bold">مبيعات آخر ٧ أيام</h2>
            <span className="text-[18px] font-semibold text-grey">{egp(data.week.reduce((a, d) => a + d.salesPiasters, 0))} ج</span>
          </div>
          <div className="flex flex-col gap-3 mt-6">
            {data.week.map((d) => (
              <div key={d.label} className={`rounded-[18px] px-5 py-4 ${d.label === "اليوم" ? "bg-brand text-white" : "bg-panel2"}`}>
                <div className="flex items-center justify-between gap-4">
                  <span className={`text-[18px] font-bold ${d.label === "اليوم" ? "text-white" : ""}`}>
                    {d.label === "اليوم" ? "النهاردة" : d.label}
                  </span>
                  <b className="text-[20px]">{egp(d.salesPiasters)} ج</b>
                </div>
                <div className={`h-[10px] rounded-full mt-3 overflow-hidden ${d.label === "اليوم" ? "bg-white/25" : "bg-panel"}`}>
                  <div className={`h-full rounded-full ${d.label === "اليوم" ? "bg-white" : "bg-accent"}`}
                    style={{width:`${Math.min(100,(d.salesPiasters/Math.max(1,...data.week.map(x=>x.salesPiasters)))*100)}%`}}/>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-panel ds-elev-panel rounded-[32px] px-5 sm:px-8 py-7 sm:py-8 flex flex-col">
          <h2 className="text-[26px] font-bold">تقدم البيع بالساعة</h2>
          <div className="mt-7">
            <Sparkline points={data.hourly.map((v) => Math.max(1, v / 100))} id="today-spark" height={170} />
          </div>
          <div className="flex justify-between mt-4 text-[16px] text-grey">
            {["٨ ص", "١٠", "١٢", "٢", "٤", "٦", "٨ م"].map((d) => <span key={d}>{d}</span>)}
          </div>
          <div className="grid grid-cols-2 gap-3.5 mt-auto pt-6">
            <div className="rounded-[20px] bg-panel2 px-5 py-5 min-w-0">
              <span className="block text-[17px] font-semibold text-accent">{day === "today" ? "مقابل أمس" : "مقابل اليوم"}</span>
              <b className="block text-[30px] font-bold mt-3 leading-none">{sales === 0 && day === "today" ? "—" : `${delta >= 0 ? "+" : "−"}${pct(Math.abs(delta), 1)}`}</b>
            </div>
            <div className="rounded-[20px] bg-panel2 px-5 py-5 min-w-0">
              <span className="block text-[17px] font-semibold text-accent">حد الهالك المسموح</span>
              <b className="block text-[30px] font-bold mt-3 leading-none">{pct(data.wasteLimitBps / 100)}</b>
            </div>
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
    const en = formatLocale() === "en";
    const lines = [
      `حلواني الملكة — تقرير المالك${data.demoData ? " (بيانات تجريبية)" : ""}`,
      `التاريخ: ${data.todayLabel}`,
      `مبيعات آخر ٢٥ يوم: ${egp(o.monthSalesPiasters)} ج`,
      `هامش إجمالي: ${pct(margin)} · هالك: ${pct(o.wastePct, 1)} (الحد ${pct(data.wasteLimitBps / 100)}) · مصروفات: ${egp(o.monthExpensesPiasters)} ج · تكلفة المبيعات: ${egp(o.monthCostPiasters)} ج`,
      `الأدراج: ${egp(o.drawerCashPiasters)} ج · عربونات مفتوحة (التزام): ${egp(o.depositLiabilityPiasters)} ج · باقي عند الاستلام: ${egp(o.balanceDuePiasters)} ج`,
      `طلبات تورت مفتوحة: ${ar(open.length)} (جديد ${ar(byStatus[2].n)} · بيتحضّر ${ar(byStatus[0].n)} · جاهز ${ar(byStatus[1].n)} · متأخر ${ar(byStatus[3].n)})`,
      "",
      ...o.rows.map((r) => `${r.branchName}: مبيعات ${egp(r.salesPiasters)} ج · من الهدف ${pct(r.targetPct)} · هامش ${pct(r.marginPct)} · هالك ${pct(r.wastePct, 1)}`),
    ];
    const text = en ? translateText(lines.join("\n")) : lines.join("\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url;
    a.download = en ? "almaleka-owner-report.txt" : "تقرير-المالك.txt";
    document.body.appendChild(a); a.click(); a.remove();
    // التأجيل مقصود: الإلغاء الفوري بيبوّظ التنزيل في متصفحات بتلتقط الرابط بعد الضغطة
    setTimeout(() => URL.revokeObjectURL(url), 4000);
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
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-6 items-stretch">
        {/* بطل المبيعات الغامق */}
        <section className="bg-panel rounded-[32px] px-5 sm:px-11 py-8 sm:py-10 flex flex-col">
          <div className="flex flex-col min-[560px]:flex-row items-stretch min-[560px]:items-start justify-between gap-4 min-[560px]:gap-5">
            <div>
              <div className="text-[22px] text-grey">مبيعات آخر ٢٥ يوم</div>
              <div className="text-[clamp(38px,9.5vw,96px)] lg:text-[clamp(52px,5.2vw,96px)] whitespace-nowrap font-bold leading-tight mt-4">{egp(o.monthSalesPiasters)} <span className="text-[34px] font-semibold">ج</span></div>
            </div>
            <button onClick={exportReport}
              className="inline-flex items-center justify-center gap-2.5 bg-ink text-porcelain text-[18px] font-bold rounded-[16px] px-7 min-h-[56px] shrink-0 hover:opacity-90">
              <Share size={20} /> تصدير التقرير
            </button>
          </div>
          <div className="flex items-end gap-[7px] h-[280px] mt-10" role="img" aria-label={`رسم مبيعات آخر ٢٥ يوم — الأعلى ${egp(maxDaily)} ج`}>
            {o.daily.map((v, i) => (
              <span key={i} className="flex-1 rounded-t-[10px]"
                style={{ height: `${Math.max(6, (v / maxDaily) * 100)}%`,
                  background: v >= pinkFrom ? "var(--c-pink)" : "var(--c-accentlight)" }} />
            ))}
          </div>
          <div className="flex justify-between text-[16px] text-grey mt-4">
            <span>قبل {ar(24)} يوم</span><span>قبل {ar(18)}</span><span>قبل {ar(12)}</span>
            <span>قبل {ar(6)}</span><span>اليوم</span>
          </div>
          <div className="grid grid-cols-2 min-[900px]:grid-cols-4 gap-4 mt-9">
            {[[ "الهامش", pct(margin) ],[ "الهالك", pct(o.wastePct, 1) ],
              [ "الأدراج", `${egp(o.drawerCashPiasters)} ج` ],
              [ "متوسط فاتورة اليوم", `${egp(avgInvoice)} ج` ]].map(([l,v])=>(
              <span key={l} className="block min-w-0 rounded-[20px] bg-panel2 px-4 sm:px-6 py-5">
                <span className="block text-[18px] text-grey">{l}</span>
                <span className="block text-[28px] sm:text-[34px] font-bold mt-4 leading-none">{v}</span>
              </span>))}
          </div>
        </section>

        {/* أداء الفروع + انتباه */}
        <section className="bg-panel rounded-[32px] px-5 sm:px-9 py-7 sm:py-9 flex flex-col min-h-0">
          <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
            <h2 className="text-[32px] font-bold">أداء الفروع</h2>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="اسم فرع…"
              aria-label="فلتر الفروع"
              className="bg-panel2 rounded-full h-[52px] px-6 outline-none text-[17px] placeholder:text-faint w-[150px] sm:w-[180px] min-w-0" />
          </div>
          <div className="mt-7 flex flex-col gap-7 overflow-y-auto scroll-thin pe-1">
            {rows.map((r) => {
              const status = r.wastePct > data.wasteLimitBps / 100 ? "هالك عالٍ"
                : r.targetPct < 80 ? "تحت الهدف" : "سليم";
              const shift = data.shifts.find((s) => s.branchId === r.branchId && s.status === "OPEN");
              return (
                <div key={r.branchId} className="shrink-0">
                  <div className="flex items-baseline justify-between gap-4 text-[22px]">
                    <span className="font-bold">{r.branchName}</span>
                    <span className="text-grey">{pct(r.targetPct)}</span>
                  </div>
                  <div className="h-[14px] rounded-full bg-panel2 mt-3 overflow-hidden" role="progressbar" aria-label={`${r.branchName} من الهدف`} aria-valuenow={Math.round(r.targetPct)} aria-valuemin={0} aria-valuemax={100}>
                    <div className="h-full rounded-full bg-pink" style={{width:`${Math.min(100,Math.max(0,r.targetPct))}%`}}/>
                  </div>
                  <div className="facts on-panel mt-4" style={{gridTemplateColumns:"repeat(auto-fit,minmax(min(125px,100%),1fr))"}}>
                    <div className="fact"><span>مبيعات الفترة</span><b>{egp(r.salesPiasters)} ج</b></div>
                    <div className="fact"><span>الهامش</span><b>{pct(r.marginPct)}</b></div>
                    <div className="fact"><span>الهالك</span><b>{pct(r.wastePct, 1)}</b></div>
                    <div className="fact"><span>الحالة</span><b>{status}</b></div>
                    <div className="fact"><span>الوردية</span><b>{shift ? `${shift.userName} — مفتوحة` : "إنتاج وتوزيع"}</b></div>
                  </div>
                </div>
              );
            })}
            {rows.length === 0 && <p className="text-grey text-[18px] py-4">مفيش فرع بالاسم ده.</p>}
          </div>

          <h2 className="text-[32px] font-bold mt-10 mb-6 shrink-0">انتباه</h2>
          <div className="flex flex-col gap-4">
            {attention.map((a) => (
              <div key={a.text} className="flex flex-col items-stretch min-[560px]:flex-row min-[560px]:items-center gap-4 min-[560px]:gap-5 px-5 sm:px-7 py-5 sm:py-6 rounded-[22px] bg-panel2">
                <div className="flex-1 min-w-0">
                  <b className="text-[24px] block leading-snug">{a.text}</b>
                  <span className="block mt-2.5 text-[17px] text-grey">{a.meta}</span>
                </div>
                <button onClick={() => go(a.screen)}
                  className={`min-h-[54px] px-7 rounded-[16px] font-bold text-[18px] shrink-0 w-full ${a.primary
                    ? "bg-accent text-onaccent ds-press hover:bg-accentlight"
                    : "bg-ink text-porcelain hover:opacity-90"}`}>{a.action}</button>
              </div>
            ))}
          </div>
          <div className="facts on-panel mt-8" style={{gridTemplateColumns:"repeat(auto-fit,minmax(min(145px,100%),1fr))"}}>
            <div className="fact"><span>الفترة</span><b>آخر ٢٥ يوم</b></div>
            <div className="fact"><span>النطاق</span><b>كل الفروع</b></div>
            <div className="fact"><span>لحد</span><b>{data.todayLabel}</b></div>
          </div>
        </section>
      </div>

      <div className="mt-6"><OpsPlan data={data} go={(s) => go(s as Screen)} /></div>
      {/* تفاصيل المالك تحت: تورت حسب الحالة + فلوس الفترة */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-6 pb-2">
        <section className="bg-panel rounded-[32px] px-5 sm:px-8 py-7 sm:py-8">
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
        <section className="bg-panel rounded-[32px] px-5 sm:px-8 py-7 sm:py-8">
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
