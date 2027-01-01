"use client";
/* Shell الملكة ٨٦ — نظام OJO الرصين منقول لمنتجنا: سايدبار أبيض ثابت فيه
   اللوجو القرمزي ومبدّل الفرع وكل الشاشات بأيقونات خطية، النشط فحمي،
   المستخدم والأدوات والخروج تحت. فوق المحتوى شريط رفيع: بحث وصوت بس.
   الموبايل شريط سفلي + كل الشاشات في sheet. routes حقيقية، الدور يحدد أول صفحة. */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutGrid, Receipt, ChefHat, Store, CakeSlice, ChartColumn, Search, Settings,
  Package, Clock3, LogOut, Sun, Moon, MessagesSquare, Landmark, Users, Tag,
  Ellipsis, X, Sparkles,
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
  { id: "pos", label: "الكاشير / POS", icon: Receipt, roles: ["OWNER", "ADMIN", "CASHIER"], group: "الشغل اليومي" },
  { id: "cakes", label: "طلبات التورت", icon: CakeSlice, group: "الشغل اليومي" },
  { id: "shifts", label: "الورديات والإقفال", icon: Clock3, roles: ["OWNER", "ADMIN", "CASHIER"], group: "الشغل اليومي" },
  { id: "executive", label: "الرسائل", icon: MessagesSquare, group: "الشغل اليومي" },
  { id: "production", label: "المصنع والإنتاج", icon: ChefHat, roles: ["OWNER", "ADMIN", "FACTORY"], group: "التشغيل" },
  { id: "branches", label: "الفروع والتحويلات", icon: Store, group: "التشغيل" },
  { id: "inventory", label: "المخزون", icon: Package, group: "التشغيل" },
  { id: "catalog", label: "الأصناف والأسعار", icon: Tag, roles: ["OWNER", "ADMIN"], group: "الإدارة" },
  { id: "owner", label: "التقارير", icon: ChartColumn, roles: ["OWNER", "ADMIN"], group: "الإدارة" },
  { id: "accounting", label: "الحسابات", icon: Landmark, roles: ["OWNER", "ADMIN"], group: "الإدارة" },
  { id: "growth", label: "الناس والولاء", icon: Users, roles: ["OWNER", "ADMIN", "CASHIER"], group: "الإدارة" },
  { id: "settings", label: "الإعدادات", icon: Settings, roles: ["OWNER", "ADMIN"], group: "الإدارة" },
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

  const namedLink = (n: typeof NAV[number]) => (
    <Link key={n.id} href={ROUTES[n.id]} aria-current={screen === n.id ? "page" : undefined}
      onClick={() => setMenuOpen(false)}
      className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors ${screen === n.id
        ? "bg-[var(--c-active-bg)] text-[var(--c-active-fg)] font-semibold" : "text-grey hover:bg-porcelain hover:text-ink"}`}>
      <n.icon size={18} className="shrink-0" />
      {n.label}
    </Link>
  );
  const tools = (
    <div className="flex items-center gap-0.5">
      <FullscreenButton />
      <LanguageToggle />
      <button title={theme === "dark" ? "الوضع الفاتح" : "الوضع الغامق"}
        aria-label="تبديل الثيم" onClick={toggleTheme}
        className="grid place-items-center w-8 h-8 rounded-lg text-grey hover:bg-porcelain hover:text-ink min-h-0">
        {theme === "dark" ? <Sun size={19} /> : <Moon size={19} />}
      </button>
    </div>
  );

  return (
    <div data-theme={theme} className="min-h-[100dvh] flex bg-porcelain text-ink">
      {/* سايدبار OJO — ديسكتوب وتابلت كبير */}
      <aside className="hidden lg:flex flex-col w-[220px] shrink-0 sticky top-0 h-[100dvh]
        bg-panel border-e border-hairline">
        <Link href={ROUTES.today} className="flex items-center gap-3 p-4 border-b border-hairline" aria-label="حلواني الملكة">
          <span className="display grid place-items-center w-10 h-10 rounded-lg bg-accent text-onaccent shrink-0 font-bold text-lg">م</span>
          <span className="leading-tight min-w-0">
            <span className="display block text-lg font-bold text-accent truncate">حلواني الملكة</span>
            <span className="block text-xs text-grey">نظام التشغيل</span>
          </span>
        </Link>
        <div className="p-4 border-b border-hairline">
        <select aria-label="الفرع" value={branchId} onChange={(e) => setBranchId(e.target.value)}
          className="w-full bg-porcelain !border-0 !min-h-0 p-2 rounded-lg font-semibold text-sm">
          <option value="all">كل الفروع</option>
          {shops.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        </div>
        <nav aria-label="الشاشات" className="flex-1 min-h-0 overflow-y-auto py-2 px-2 space-y-1">
          {nav.map(namedLink)}
        </nav>
        <div className="p-4 border-t border-hairline">
          <div className="flex items-center gap-3 mb-4">
            <span className="grid place-items-center w-10 h-10 rounded-full bg-porcelain font-bold shrink-0">
              {data.user.name.trim().charAt(0)}
            </span>
            <span className="leading-tight min-w-0 flex-1">
              <span className="block text-sm font-semibold truncate">{data.user.name}</span>
              <span className="block text-xs text-grey truncate">
                {shops.find((b) => b.id === data.user.branchId)?.name ?? (data.demoData ? "بيانات تجريبية" : `نسخة ${APP_VERSION}`)}
              </span>
            </span>
          </div>
          <div className="flex items-center justify-between">
            <button onClick={() => void logout()}
              className="flex items-center gap-2 text-grey hover:text-accent text-sm transition-colors px-2 py-1 min-h-0 whitespace-nowrap shrink-0">
              <LogOut size={16} /> تسجيل خروج
            </button>
            {tools}
          </div>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col w-full">
        {/* شريط علوي رفيع: بحث وصوت ثابتين، العنوان بيتحرك مع الصفحة */}
        <div className={`w-full mx-auto px-4 sm:px-6 pt-6 flex items-center gap-3 flex-wrap ${screen === "pos" ? "" : "max-w-[1200px]"}`}>
          <Link href={ROUTES.today} className="flex lg:hidden items-center gap-2.5 shrink-0" aria-label="حلواني الملكة">
            <span className="display grid place-items-center w-10 h-10 rounded-lg bg-accent text-onaccent font-bold text-lg">م</span>
            <span className="display text-lg font-bold leading-none text-accent">حلواني الملكة</span>
          </Link>
          <span className="sr-only">{title}</span>
          <div className="ms-auto flex items-center gap-2">
            <label className="hidden md:flex items-center gap-2 bg-panel border border-hairline
              rounded-lg px-4 py-2 w-64 shadow-[var(--shadow-card)]">
              <Search size={17} className="text-faint shrink-0" />
              <input value={searchQ} onChange={(e) => setSearchQ(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && goSearch()}
                placeholder="دوّر في النظام…" aria-label="دوّر في النظام"
                className="!border-0 !p-0 !min-h-0 bg-transparent outline-none flex-1 min-w-0 text-sm" />
            </label>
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
          <label className="flex md:hidden basis-full items-center gap-2 bg-panel border border-hairline
            rounded-lg px-4 py-2">
            <Search size={17} className="text-faint shrink-0" />
            <input value={searchQ} onChange={(e) => setSearchQ(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && goSearch()}
              placeholder="دوّر في النظام…" aria-label="دوّر في النظام"
              className="!border-0 !p-0 !min-h-0 bg-transparent outline-none flex-1 min-w-0 text-sm" />
          </label>
        </div>

        <main className={`flex-1 min-w-0 w-full mx-auto pb-28 lg:pb-6 ${screen === "pos" ? "p-4" : "max-w-[1200px] p-4 sm:p-6"}`}>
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
      <nav aria-label="الشاشات" className="lg:hidden fixed inset-x-3 bottom-3 z-50 bg-panel/95 backdrop-blur border border-hairline rounded-lg shadow-[var(--shadow-pop)] px-2 py-1.5 flex justify-around">
        {MOBILE_PRIMARY[role].map((id) => {
          const n = NAV.find((x) => x.id === id)!;
          return (
            <Link key={id} href={ROUTES[id]} aria-current={screen === id ? "page" : undefined}
              className={`flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-lg text-xs font-semibold
                ${screen === id ? "bg-accent text-onaccent" : "text-grey"}`}>
              <n.icon size={22} />{n.label.split(" ")[0]}
            </Link>
          );
        })}
        <button onClick={() => setMenuOpen(true)} aria-label="كل الشاشات"
          className="flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-grey min-h-0">
          <Ellipsis size={22} />المزيد
        </button>
      </nav>

      {menuOpen && (
        <div className="lg:hidden fixed inset-0 z-[70] bg-black/45" role="dialog"
          aria-modal="true" aria-label="كل الشاشات" onClick={() => setMenuOpen(false)}>
          <div className="absolute inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto rounded-t-xl
            bg-panel text-ink p-5 sheet-in" onClick={(e) => e.stopPropagation()}>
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
                  <p className="text-xs font-bold text-accent mb-1.5">{g}</p>
                  <div className="flex flex-col gap-0.5">{items.map(namedLink)}</div>
                </div>
              );
            })}
            <div className="border-t border-hairline pt-3 flex items-center justify-between">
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
