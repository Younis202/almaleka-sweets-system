"use client";
/* Shell الملكة ٨٣ (research/85): ريل أيقونات رفيع ٦٤ زي TraceRocket/Geopulse
   والملكة القديمة — أيقونات بس، النشط مربع خوخي بشريط حافة، أدوات وأفاتار تحت.
   توب بار هيرلاين: عنوان سيريف + نسخة، بحث في النص، صوت على الطرف.
   الأسماء تعيش في قائمة الموبايل الكاملة بس. routes حقيقية، الدور يحدد أول صفحة. */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutGrid, Receipt, ChefHat, Store, CakeSlice, ChartColumn, Search, Settings,
  Package, Clock3, LogOut, Sun, Moon, MessagesSquare, Landmark, Users, Tag,
  Ellipsis, X, Sparkles, Crown,
} from "lucide-react";
import type { Snapshot } from "@/lib/types";
import type { Role } from "@/lib/domain/core";
import { ar } from "@/lib/format";
import { LanguageToggle, useI18n, translateText } from "@/lib/i18n";
import { logoutAction } from "@/app/actions";
import Pos from "./pos";
import Production from "./production";
import Branches from "./branches";
import Cakes from "./cakes";
import Inventory from "./inventory";
import Shifts from "./shifts";
import SettingsScreen, { PricesPanel } from "./settings";
import Catalog from "./catalog";
import Accounting from "./accounting";
import Growth from "./growth";
import Executive from "./executive";
import VoiceControl, { type PosVoiceAction } from "./voice";
import FullscreenButton from "./fullscreen";
import { APP_VERSION } from "@/lib/version";
import { Today, Owner, type Screen } from "./today";

export const ROUTES: Record<Screen, string> = {
  today: "/today", simple: "/simple", pos: "/pos", production: "/production",
  branches: "/branches", cakes: "/cakes", catalog: "/catalog",
  inventory: "/inventory", shifts: "/shifts", owner: "/owner",
  executive: "/messages", accounting: "/accounting", growth: "/people",
  settings: "/settings",
};

const NAV: { id: Screen; label: string; icon: typeof Store; roles?: Role[]; group: string }[] = [
  { id: "today", label: "حالة اليوم", icon: LayoutGrid, group: "الشغل اليومي" },
  { id: "simple", label: "البسيط", icon: Sparkles, roles: ["OWNER", "ADMIN"], group: "الشغل اليومي" },
  { id: "pos", label: "الكاشير", icon: Receipt, roles: ["OWNER", "ADMIN", "CASHIER"], group: "الشغل اليومي" },
  { id: "cakes", label: "طلبات التورت", icon: CakeSlice, group: "الشغل اليومي" },
  { id: "shifts", label: "الورديات والقفل", icon: Clock3, roles: ["OWNER", "ADMIN", "CASHIER"], group: "الشغل اليومي" },
  { id: "executive", label: "المراسلات", icon: MessagesSquare, group: "الشغل اليومي" },
  { id: "production", label: "الإنتاج والوصفات", icon: ChefHat, roles: ["OWNER", "ADMIN", "FACTORY"], group: "التشغيل" },
  { id: "branches", label: "الفروع والتحويلات", icon: Store, group: "التشغيل" },
  { id: "inventory", label: "المخزون والصلاحية", icon: Package, group: "التشغيل" },
  { id: "catalog", label: "الأصناف والأسعار", icon: Tag, roles: ["OWNER", "ADMIN"], group: "الإدارة" },
  { id: "owner", label: "تقارير المالك", icon: ChartColumn, roles: ["OWNER", "ADMIN"], group: "الإدارة" },
  { id: "accounting", label: "المحاسبة والأجهزة", icon: Landmark, roles: ["OWNER", "ADMIN"], group: "الإدارة" },
  { id: "growth", label: "الناس والتوصيل", icon: Users, roles: ["OWNER", "ADMIN", "CASHIER"], group: "الإدارة" },
  { id: "settings", label: "الإعدادات والمستخدمون", icon: Settings, roles: ["OWNER", "ADMIN"], group: "الإدارة" },
];
const GROUPS = ["الشغل اليومي", "التشغيل", "الإدارة"];
const MOBILE_PRIMARY: Record<Role, Screen[]> = {
  OWNER: ["today", "pos", "cakes", "executive"],
  ADMIN: ["today", "pos", "production", "executive"],
  FACTORY: ["production", "today", "branches", "cakes"],
  CASHIER: ["pos", "today", "cakes", "shifts"],
};

function Toast({ toast }: { toast: { msg: string; error: boolean } | null }) {
  if (!toast) return null;
  return (
    <div role="status" className={`fixed bottom-24 md:bottom-6 start-1/2 -translate-x-1/2 rtl:translate-x-1/2 z-[90]
      max-w-[92vw] px-5 py-3 font-semibold  sheet-in
      ${toast.error ? "bg-danger text-white" : "bg-night text-nighttext"}`}>
      {toast.msg}
    </div>
  );
}

export default function Shell({ data, screen }: { data: Snapshot; screen: Screen }) {
  useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const role = data.user.role as Role;
  const nav = NAV.filter((n) => !n.roles || n.roles.includes(role));
  const shops = data.branches.filter((b) => b.kind === "SHOP");
  const [branchId, setBranchId] = useState("all");
  const [day, setDay] = useState("today");
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [searchQ, setSearchQ] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [voiceAdd, setVoiceAdd] = useState<{ productId: string; qtyMilli: number; nonce: number } | null>(null);
  const [voiceAction, setVoiceAction] = useState<{ action: PosVoiceAction; nonce: number } | null>(null);
  const [toast, setToast] = useState<{ msg: string; error: boolean } | null>(null);
  const [logoutWarn, setLogoutWarn] = useState(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const s = localStorage.getItem("almaleka-theme");
    if (s === "dark" || s === "light") setTheme(s);
  }, []);
  useEffect(() => { setMenuOpen(false); }, [pathname]);
  const toggleTheme = () => setTheme((v) => {
    const n = v === "light" ? "dark" : "light";
    localStorage.setItem("almaleka-theme", n); return n;
  });
  const notify = (msg: string, error = false) => {
    setToast({ msg, error });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  };
  const go = (s: Screen, sub?: string) => {
    if (!nav.some((n) => n.id === s)) { notify("الشاشة دي مش من صلاحياتك", true); return; }
    router.push(ROUTES[s] + (sub ? `?tab=${sub}` : ""));
  };
  const goEntity = (s: Screen, kind: string, id: string, label: string, sub?: string) => {
    try {
      sessionStorage.setItem("almaleka-highlight",
        JSON.stringify({ kind, id, label, at: Date.now() }));
      window.dispatchEvent(new CustomEvent("almaleka-highlight", { detail: { kind, id, label } }));
    } catch { /* ignore */ }
    setSearchQ(""); notify(label); go(s, sub);
  };
  const posBranch = branchId === "all"
    ? (data.user.branchId && shops.some((b) => b.id === data.user.branchId)
      ? data.user.branchId : shops[0]?.id ?? "")
    : branchId;
  const title = NAV.find((n) => n.id === screen)?.label ?? "حلواني الملكة";

  const goSearch = () => {
    const norm = (t: string) => t.toLowerCase()
      .replace(/[ً-ٰٟ]/g, "").replace(/ـ/g, "")
      .replace(/[إأآا]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
      .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).trim();
    const q = norm(searchQ); if (!q) return;
    const digits = q.replace(/\D/g, "");
    const has = (t: string) => norm(t).includes(q) || norm(translateText(t)).includes(q);
    const can = (id: Screen) => nav.some((n) => n.id === id);
    const product = data.products.find((x) => has(x.name) || has(x.category) || x.code === q);
    const cake = data.cakes.find((x) => has(x.customerName) || has(x.description)
      || x.code.toLowerCase() === q);
    const customer = data.growth.loyalty.customers.find((x) => has(x.name)
      || (digits.length >= 4 && x.phone.replace(/\D/g, "").includes(digits)));
    const employee = data.growth.payroll.employees.find((x) => has(x.name));
    const order = data.growth.delivery.orders.find((x) => has(x.customerName)
      || x.code.toLowerCase() === q
      || (digits.length >= 4 && x.phone.replace(/\D/g, "").includes(digits)));
    const user = data.users.find((x) => has(x.name));
    const supplier = data.ops.supplierBalances.find((x) => has(x.name));
    const branchHit = data.branches.find((x) => has(x.name));
    if (product && can("catalog")) return goEntity("catalog", "product", product.id, product.name);
    if (product && can(role === "FACTORY" ? "production" : "pos"))
      return goEntity(role === "FACTORY" ? "production" : "pos", "product", product.id, product.name);
    if (cake && can("cakes")) return goEntity("cakes", "cake", cake.id, cake.customerName);
    if (order && can("growth")) return goEntity("growth", "order", order.id, order.customerName, "delivery");
    if (customer && can("growth")) return goEntity("growth", "customer", customer.id, customer.name, "loyalty");
    if (employee && can("growth")) return goEntity("growth", "employee", employee.id, employee.name, "people");
    if (user && can("settings")) return goEntity("settings", "user", user.id, user.name);
    if (supplier && can("accounting")) return goEntity("accounting", "supplier", supplier.supplierId, supplier.name);
    if (branchHit && can("branches")) {
      setBranchId(branchHit.id);
      return goEntity("branches", "branch", branchHit.id, branchHit.name);
    }
    const typeHit: [RegExp, Screen, string?][] = [
      [/عميل|زبون|ولاء|نقط|loyalty|customer/, "growth", "loyalty"],
      [/موظف|مرتب|حضور|payroll|employee/, "growth", "people"],
      [/توصيل|اوردر|delivery/, "growth", "delivery"],
      [/فاتوره الكترونيه|eta|e-invoice/, "accounting", "eta"],
      [/سعر|صنف|كتالوج|price|catalog/, "catalog"],
      [/مستخدم|صلاحيه|setting/, "settings"],
      [/مورد|محاسبه|قيود|accounting|supplier/, "accounting"],
      [/تورت|cake/, "cakes"],
      [/فرع|تحويل|branch|transfer/, "branches"],
      [/وصف|انتاج|خطه|توقع|هالك|production|recipe/, role === "CASHIER" ? "today" : "production"],
      [/مخزون|صلاحيه|stock|inventory/, "inventory"],
      [/رساله|مراسلات|message/, "executive"],
      [/ورديه|قفل|مصروف|shift/, "shifts"],
      [/بيع|كاشير|pos/, "pos"],
      [/تقارير|مالك|owner|report/, "owner"],
    ];
    const byType = typeHit.find(([re, id]) => re.test(q) && can(id));
    const hit = nav.find((n) => has(n.label))
      ?? (byType ? nav.find((n) => n.id === byType[1]) : undefined);
    if (!hit) { notify("مش لاقي حاجة بالاسم ده — جرّب اسم صنف أو عميل أو صفحة", true); return; }
    setSearchQ(""); go(hit.id, byType && hit.id === byType[1] ? byType[2] : undefined);
  };

  const doLogout = async () => {
    try { localStorage.removeItem("almaleka-login-code"); } catch { /* ignore */ }
    await logoutAction(); router.push("/login"); router.refresh();
  };
  const logout = async () => {
    let mine = 0;
    try {
      const q = JSON.parse(localStorage.getItem("almaleka-offline-sales") ?? "[]") as
        { queuedBy?: string }[];
      mine = q.filter((x) => !x.queuedBy || x.queuedBy === data.user.id).length;
    } catch { /* ignore */ }
    if (mine > 0) { setLogoutWarn(mine); return; }
    await doLogout();
  };

  const navLink = (n: typeof NAV[number]) => (
    <Link key={n.id} href={ROUTES[n.id]} title={n.label} aria-label={n.label}
      aria-current={screen === n.id ? "page" : undefined}
      className={`relative grid place-items-center w-11 h-11 shrink-0 ${screen === n.id
        ? "bg-peach text-teal" : "text-nightgrey hover:bg-white/10 hover:text-nighttext"}`}>
      {screen === n.id
        ? <i aria-hidden className="absolute inset-y-0 -start-[10px] w-[3px] bg-peach" /> : null}
      <n.icon size={20} strokeWidth={1.8} />
    </Link>
  );
  const namedLink = (n: typeof NAV[number]) => (
    <Link key={n.id} href={ROUTES[n.id]} aria-current={screen === n.id ? "page" : undefined}
      className={`flex items-center gap-3 px-3 py-2.5 font-semibold text-sm ${screen === n.id
        ? "bg-peach text-teal" : "text-nightgrey hover:bg-white/10 hover:text-nighttext"}`}>
      <n.icon size={20} strokeWidth={1.8} className="shrink-0" />
      {n.label}
    </Link>
  );
  const tools = (
    <div className="flex flex-col items-center gap-1">
      <FullscreenButton />
      <LanguageToggle />
      <button title={theme === "dark" ? "الوضع الفاتح" : "الوضع الغامق"}
        aria-label="تبديل الثيم" onClick={toggleTheme} className="btn btn-quiet !px-2.5">
        {theme === "dark" ? <Sun size={20} /> : <Moon size={20} />}
      </button>
      <button title="خروج" aria-label="خروج" onClick={() => void logout()}
        className="btn btn-quiet !px-2.5 hover:!text-danger">
        <LogOut size={20} />
      </button>
    </div>
  );

  return (
    <div data-theme={theme} className="min-h-[100dvh] flex bg-porcelain text-ink">
      {/* ريل أيقونات رفيع — ديسكتوب/تاب */}
      <aside className="hidden md:flex flex-col items-center w-16 shrink-0 bg-rail text-nighttext
        sticky top-0 h-[100dvh] overflow-y-auto scroll-thin py-4">
        <span title="حلواني الملكة" className="grid place-items-center w-11 h-11 bg-peach text-teal shrink-0">
          <Crown size={22} />
        </span>
        <nav aria-label="الشاشات" className="flex-1 flex flex-col items-center gap-1 mt-5">
          {nav.map(navLink)}
        </nav>
        <div className="flex flex-col items-center gap-2 mt-4 [&_.btn-quiet]:text-nightgrey [&_.btn-quiet:hover]:bg-white/10 [&_.btn-quiet:hover]:text-nighttext [&_button]:!h-11 [&_button]:!w-11 [&_button]:!min-w-0 [&_button]:!px-0 [&_button]:!rounded-none [&_button]:!bg-transparent [&_button]:!text-nightgrey [&_button:hover]:!bg-white/10 [&_button:hover]:!text-nighttext">
          {tools}
          <span title={`${data.user.name} · ${data.todayLabel} · نسخة ${APP_VERSION}`}
            className="grid place-items-center w-9 h-9 bg-white/12 text-nighttext text-sm font-bold shrink-0">
            {data.user.name.trim().charAt(0)}
          </span>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-40 bg-porcelain/95 backdrop-blur border-b border-hairline
          px-4 sm:px-6 xl:px-8 py-3.5 flex items-center gap-4 flex-wrap">
          <h1 className="leading-none">{title}</h1>
          <span data-no-i18n className="text-xs text-faint -ms-2">نسخة {APP_VERSION}</span>
          {data.demoData
            ? <span className="badge">بيانات تجريبية</span> : null}
          <label className="flex order-3 basis-full sm:order-none sm:basis-auto sm:flex-1
            sm:max-w-md items-center gap-2 bg-panel2 px-3.5 h-10">
            <Search size={18} className="text-faint shrink-0" />
            <input value={searchQ} onChange={(e) => setSearchQ(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && goSearch()}
              placeholder="دوّر في النظام…" aria-label="دوّر في النظام"
              className="!border-0 !p-0 !min-h-0 bg-transparent outline-none flex-1 min-w-0" />
          </label>
          <div className="ms-auto">
            <VoiceControl data={data} dark={theme === "dark"}
              go={(x) => go(x as Screen)}
              posAdd={(productId, qtyMilli) => {
                setVoiceAdd({ productId, qtyMilli, nonce: Date.now() }); go("pos");
              }}
              posAction={(a) => {
                setVoiceAction({ action: a, nonce: Date.now() }); go("pos");
              }}
              notify={notify} refresh={() => router.refresh()} />
          </div>
        </header>

        <main className="flex-1 min-w-0 w-full max-w-[1560px] mx-auto px-4 sm:px-6 xl:px-8
          py-5 pb-28 md:pb-10">
          {screen === "today" && <Today data={data} branchId={branchId}
            setBranchId={setBranchId} day={day} setDay={setDay} go={go} />}
          {screen === "simple" && <Executive data={data} notify={notify}
            go={(x) => go(x as Screen)} mode="simple"
            onSwitch={(m) => go(m === "simple" ? "simple" : "today")}
            refresh={() => router.refresh()} />}
          {screen === "pos" && <Pos data={data} branchId={posBranch} notify={notify}
            refresh={() => router.refresh()} voiceAdd={voiceAdd} voiceAction={voiceAction} />}
          {screen === "production" && <Production data={data} notify={notify} />}
          {screen === "branches" && <Branches data={data} notify={notify} />}
          {screen === "cakes" && <Cakes data={data} branchId={branchId} notify={notify} />}
          {screen === "catalog" && (
            <div className="flex flex-col gap-3">
              <Catalog data={data} notify={notify} />
              <PricesPanel data={data} notify={notify} />
            </div>
          )}
          {screen === "inventory" && <Inventory data={data} notify={notify} />}
          {screen === "shifts" && <Shifts data={data} notify={notify} />}
          {screen === "executive" && <Executive data={data} notify={notify}
            go={(x) => go(x as Screen)} mode="full"
            onSwitch={(m) => go(m === "simple" ? "simple" : "today")}
            refresh={() => router.refresh()} />}
          {screen === "owner" && <Owner data={data} go={go} />}
          {screen === "accounting" && <Accounting data={data} notify={notify} />}
          {screen === "growth" && <Growth data={data} notify={notify} />}
          {screen === "settings" && <SettingsScreen data={data} notify={notify} />}
        </main>
      </div>

      {/* شريط سفلي موبايل */}
      <nav aria-label="الشاشات" className="md:hidden fixed inset-x-0 bottom-0 z-50
        bg-rail text-nighttext px-2 pt-1.5
        pb-[calc(6px+env(safe-area-inset-bottom))] flex justify-around">
        {MOBILE_PRIMARY[role].map((id) => {
          const n = NAV.find((x) => x.id === id)!;
          return (
            <Link key={id} href={ROUTES[id]} aria-current={screen === id ? "page" : undefined}
              className={`flex flex-col items-center gap-0.5 px-2 py-1.5 rounded-[3px] text-xs font-semibold
                ${screen === id ? "text-peach" : "text-nightgrey"}`}>
              <n.icon size={22} />{n.label.split(" ")[0]}
            </Link>
          );
        })}
        <button onClick={() => setMenuOpen(true)} aria-label="كل الشاشات"
          className="flex flex-col items-center gap-0.5 px-2 py-1.5 rounded-[3px] text-xs font-semibold text-nightgrey min-h-0">
          <Ellipsis size={22} />المزيد
        </button>
      </nav>

      {menuOpen && (
        <div className="md:hidden fixed inset-0 z-[70] bg-black/45" role="dialog"
          aria-modal="true" aria-label="كل الشاشات" onClick={() => setMenuOpen(false)}>
          <div className="absolute inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto
            bg-rail text-nighttext p-5 sheet-in [&_.btn-quiet]:text-nightgrey" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h2>كل الشاشات</h2>
              <button aria-label="اقفل" onClick={() => setMenuOpen(false)}
                className="btn btn-quiet !px-2"><X size={20} /></button>
            </div>
            {GROUPS.map((g) => {
              const items = nav.filter((n) => n.group === g);
              if (!items.length) return null;
              return (
                <div key={g} className="mb-4">
                  <p className="text-xs font-bold text-peach/80 mb-1.5">{g}</p>
                  <div className="flex flex-col gap-0.5">{items.map(namedLink)}</div>
                </div>
              );
            })}
            <div className="border-t border-white/15 pt-3 flex items-center justify-between [&>div]:!flex-row">
              <span className="text-sm font-semibold">{data.user.name}</span>
              {tools}
            </div>
          </div>
        </div>
      )}

      {logoutWarn > 0 && (
        <div className="fixed inset-0 z-[95] bg-black/45 grid place-items-center px-4"
          role="alertdialog" aria-modal="true" aria-label="فواتير أوفلاين لسه ما اتزامنتش">
          <div className="card ds-elev-modal w-full max-w-md p-6">
            <h2 className="text-xl">في {ar(logoutWarn)} فاتورة أوفلاين لسه ما اتزامنتش</h2>
            <p className="text-sm text-grey mt-2">
              الطابور هيفضل على الجهاز، والمزامنة لما ترجع تدخل بنفسك.
              الأحسن تستنى النت يرجع الأول.
            </p>
            <div className="mt-5 flex gap-2">
              <button className="btn btn-primary flex-1" onClick={() => setLogoutWarn(0)}>
                استنى المزامنة
              </button>
              <button className="btn btn-danger flex-1"
                onClick={() => { setLogoutWarn(0); void doLogout(); }}>
                اخرج برضه
              </button>
            </div>
          </div>
        </div>
      )}
      <Toast toast={toast} />
    </div>
  );
}
