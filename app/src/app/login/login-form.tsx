"use client";
/** الدخول ٨٢: لوح بترولي بعنوان سيريف خوخي، وفورم بورسلين كود + رقم + كيباد. */
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Crown, Sun, Moon } from "lucide-react";
import { loginAction } from "@/app/actions";
import { ar, arFor } from "@/lib/format";
import { pinDigits } from "@/components/money-input";
import { LanguageToggle, useI18n } from "@/lib/i18n";
import FullscreenButton from "@/components/fullscreen";
import { APP_VERSION } from "@/lib/version";

export default function LoginForm({ demoRoles = [], needsBootstrap }:
  { demoRoles?: { label: string; code: string; pin: string }[]; needsBootstrap?: boolean }) {
  const demo = demoRoles.length > 0;
  const { locale } = useI18n();
  const router = useRouter();
  const [code, setCode] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [theme, setTheme] = useState<"light" | "dark">("light");
  useEffect(() => { const t = localStorage.getItem("almaleka-theme"); if (t === "dark" || t === "light") setTheme(t); }, []);
  const toggleTheme = () => setTheme((v) => { const n = v === "light" ? "dark" : "light"; localStorage.setItem("almaleka-theme", n); document.documentElement.dataset.theme = n; document.cookie = `almaleka-theme=${n};path=/;max-age=31536000;samesite=lax`; return n; });
  useEffect(() => { setCode(localStorage.getItem("almaleka-login-code") ?? ""); }, []);
  const submit = () => {
    if (!code.trim() || pin.length < 4 || pending) return;
    start(async () => {
      const r = await loginAction(code.trim(), pin);
      if (r.ok) { localStorage.setItem("almaleka-login-code", code.trim()); router.push("/"); router.refresh(); }
      else { setError(r.error); setPin(""); }
    });
  };
  const press = (d: string) => { setError(""); setPin((p) => (p + d).slice(0, 8)); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (/^[0-9٠-٩]$/.test(e.key)) press(pinDigits(e.key));
      else if (tag === "BUTTON" || tag === "A") return;
      else if (e.key === "Backspace") setPin((p) => p.slice(0, -1));
      else if (e.key === "Enter") submit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const keyCls = "h-[clamp(50px,6.8vh,66px)] bg-panel border border-hairline rounded-lg text-3xl font-bold ds-elev-card hover:bg-peachsoft";
  return (
    <div data-theme={theme} className="relative min-h-[100dvh] bg-porcelain text-ink grid place-items-center px-0 sm:px-6 py-0 sm:py-8">
      {/* لوح واحد متوازن في نص الشاشة: بترولي على قد محتواه،
          والفورم هو البطل — مفيش نصف فاضي عملاق */}
      <div className="w-full max-w-[1180px] grid grid-cols-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] bg-panel sm:rounded-[12px] ds-elev-panel overflow-hidden">
      <section className="bg-brand text-nighttext px-6 sm:px-10 py-6 lg:py-10 flex flex-col gap-6 lg:justify-between">
        <div className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-3"><span className="grid place-items-center w-10 h-10 rounded-lg bg-white/15 text-white"><Crown size={22}/></span><span className="display text-2xl text-white">الملكة</span></span>
          <span data-no-i18n className="text-base font-semibold text-nightgrey">نسخة {APP_VERSION}</span>
        </div>
        <div className="flex lg:flex-col items-center lg:items-start gap-4 lg:gap-6">
          <Crown size={56} strokeWidth={1.4} className="shrink-0 text-white" />
          <p className="display text-[clamp(38px,6vw,64px)] leading-[1.25] text-white">حلواني الملكة</p>
        </div>
        {demo && <p className="text-lg font-semibold text-nightgrey">بيانات تجريبية للعرض</p>}
      </section>

      {/* الفورم: كود + رقم + كيباد */}
      <section className="px-5 sm:px-10 py-6 lg:py-10 flex flex-col">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h1 className="text-[clamp(34px,2.6vw,44px)] leading-tight">تسجيل الدخول</h1>
          <span className="flex items-center gap-2.5 shrink-0">
            <FullscreenButton />
            <LanguageToggle />
            <button type="button" onClick={toggleTheme} aria-label="تبديل الثيم" title={theme === "dark" ? "الوضع الفاتح" : "الوضع الغامق"}
              className="h-[54px] w-[54px] rounded-lg grid place-items-center bg-panel text-grey ds-elev-card hover:text-ink">
              {theme === "dark" ? <Sun size={24} /> : <Moon size={24} />}
            </button>
          </span>
        </div>
        {demo && <div className="mt-7 [@media(max-height:820px)]:mt-4 grid grid-cols-2 min-[520px]:grid-cols-4 gap-3" role="group" aria-label="دخول تجريبي">
          {demoRoles.map((r) => (
            <button key={r.code} onClick={() => { setCode(r.code); setPin(r.pin); setError(""); }}
              aria-pressed={code === r.code}
              className={`min-h-[52px] px-2 rounded-lg border text-base sm:text-lg leading-tight font-bold ds-elev-card ${code === r.code ? "bg-accent text-onaccent border-accent" : "bg-panel text-ink border-hairline hover:bg-peachsoft"}`}>{r.label}</button>
          ))}
        </div>}
        <label className="block mt-7 [@media(max-height:820px)]:mt-4">
          <span className="block text-lg font-semibold text-grey mb-3">كود الموظف</span>
          <input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="username"
            placeholder="مثال: matafi1" dir="ltr" aria-label="كود الموظف"
            onKeyDown={(e) => e.key === "Enter" && submit()}
            className="w-full h-[62px] [@media(max-height:820px)]:h-[54px] px-7 rounded-lg bg-panel border border-hairline ds-elev-card outline-none text-2xl font-semibold placeholder:text-grey focus:ring-[3px] focus:ring-accentlight/50" />
        </label>
        <div className="mt-6 [@media(max-height:820px)]:mt-3">
          <span className="block text-lg font-semibold text-grey">الرقم السري</span>
          <div className="flex gap-3.5 h-14 items-center mt-2" aria-label="الرقم المدخل">
            {Array.from({ length: Math.max(4, pin.length) }).map((_, i) => (
              <i key={i} className={`w-[18px] h-[18px] rounded-full ${pin.length > i ? "bg-accent" : "bg-panel2 border border-hairline"}`} />
            ))}
          </div>
          {error ? <p role="alert" className="text-lg font-semibold text-danger min-h-7 leading-relaxed">{error}</p>
            : <p className="min-h-7 text-lg text-grey">{pending ? "بيتحقق…" : ""}</p>}
        </div>
        <div className="grid grid-cols-3 gap-3 sm:gap-4 mt-3 sm:mt-4">
          {["1","2","3","4","5","6","7","8","9"].map((d) => (
            <button key={d} onClick={() => press(d)} disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className={keyCls}>{arFor(locale, d)}</button>
          ))}
          <button onClick={() => setPin((p) => p.slice(0, -1))} disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined}
            className="h-[clamp(50px,6.8vh,66px)] bg-panel border border-hairline rounded-lg text-[clamp(20px,5vw,26px)] font-bold ds-elev-card hover:bg-peachsoft">مسح</button>
          <button onClick={() => press("0")} disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className={keyCls}>{arFor(locale, 0)}</button>
          <button onClick={submit} disabled={pending || !code.trim() || pin.length < 4} title={(pending || !code.trim() || pin.length < 4) ? "كمّل البيانات المطلوبة الأول" : undefined}
            className="h-[clamp(50px,6.8vh,66px)] bg-accent text-onaccent rounded-lg ds-press text-[clamp(21px,5.5vw,28px)] font-bold hover:bg-accentlight disabled:bg-panel2 disabled:text-grey disabled:hover:bg-panel2">دخول</button>
        </div>
        {needsBootstrap && <p role="status" className="mt-6 rounded-lg bg-panel2 px-6 py-5 text-lg leading-relaxed">
          لسه مفيش مستخدمين — أول مالك بيتعمل مرة واحدة من الخادم بأمر الإعداد، وبعدها الدخول من هنا.</p>}

      </section>
      </div>
    </div>
  );
}
