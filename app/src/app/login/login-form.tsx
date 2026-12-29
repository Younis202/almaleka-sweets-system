"use client";
/** ١٧ الدخول: نصف مارون بجملة كبيرة، ونصف أبيض كود + رقم + كيباد ضخم. */
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Crown } from "lucide-react";
import { loginAction } from "@/app/actions";
import { ar } from "@/lib/format";
import { LanguageToggle, useI18n } from "@/lib/i18n";

export default function LoginForm({ demo, needsBootstrap }: { demo: boolean; needsBootstrap?: boolean }) {
  useI18n();
  const router = useRouter();
  const [code, setCode] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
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
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") setPin((p) => p.slice(0, -1));
      else if (e.key === "Enter") submit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const keyCls = "h-[clamp(54px,7.5vh,72px)] bg-panel rounded-[18px] text-[30px] font-bold shadow-[0_2px_10px_rgb(60_30_35/.07)] hover:bg-pinksoft disabled:opacity-40";
  const demoRoles = [
    { label: "المالك", code: "owner", pin: "123456" },
    { label: "المدير", code: "admin", pin: "222222" },
    { label: "المصنع", code: "factory", pin: "3333" },
    { label: "الكاشير", code: "matafi1", pin: "4444" },
  ];
  return (
    <div className="relative h-screen overflow-hidden grid grid-cols-1 lg:grid-cols-2 bg-porcelain overflow-y-auto lg:overflow-hidden text-ink">
      <LanguageToggle className="absolute bottom-6 start-6 z-20" />
      {/* النصف المارون */}
      <section className="bg-brand text-white px-6 sm:px-10 2xl:px-16 py-8 2xl:py-12 flex flex-col">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-3 text-[21px] font-semibold"><Crown size={28}/> الملكة</span>
          {demo && <span className="text-[19px] text-white/85">بيانات تجريبية للعرض</span>}
        </div>
        <div className="my-auto">
          <Crown size={72} strokeWidth={1.4} />
          <p className="mt-6 text-[clamp(38px,3.6vw,64px)] font-bold leading-[1.2]">حلواني الملكة</p>
        </div>
      </section>

      {/* النصف الأبيض: كود + رقم + كيباد */}
      <section className="px-6 sm:px-10 2xl:px-16 py-8 2xl:py-12 flex flex-col overflow-y-auto scroll-thin">
        <h1 className="text-[clamp(30px,2.4vw,40px)] font-bold leading-tight">تسجيل الدخول</h1>
        {demo && <div className="mt-7 grid grid-cols-4 gap-3" role="group" aria-label="دخول تجريبي">
          {demoRoles.map((r) => (
            <button key={r.code} onClick={() => { setCode(r.code); setPin(r.pin); setError(""); }}
              aria-pressed={code === r.code}
              className={`min-h-[52px] px-2 rounded-full text-[18px] whitespace-nowrap font-bold shadow-[0_2px_10px_rgb(60_30_35/.08)] ${code === r.code ? "bg-accent text-onaccent" : "bg-panel text-ink hover:bg-pinksoft"}`}>{r.label}</button>
          ))}
        </div>}
        <label className="block mt-7">
          <span className="block text-[19px] font-semibold text-grey mb-3">كود الموظف</span>
          <input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="username"
            placeholder="مثال: matafi1" dir="ltr" aria-label="كود الموظف"
            onKeyDown={(e) => e.key === "Enter" && submit()}
            className="w-full h-[62px] px-7 rounded-[18px] bg-panel shadow-[0_2px_10px_rgb(60_30_35/.07)] outline-none text-[24px] font-semibold placeholder:text-faint focus:ring-[3px] focus:ring-accentlight/50" />
        </label>
        <div className="mt-6">
          <span className="block text-[19px] font-semibold text-grey">الرقم السري</span>
          <div className="flex gap-3.5 h-14 items-center mt-2" aria-label="الرقم المدخل">
            {Array.from({ length: Math.max(4, pin.length) }).map((_, i) => (
              <i key={i} className={`w-[18px] h-[18px] rounded-full ${pin.length > i ? "bg-ink" : "bg-panel2"}`} />
            ))}
          </div>
          {error ? <p role="alert" className="text-[18px] font-semibold text-danger h-7">{error}</p>
            : <p className="h-7 text-[18px] text-grey">{pending ? "بيتحقق…" : ""}</p>}
        </div>
        <div className="grid grid-cols-3 gap-4 mt-4">
          {["1","2","3","4","5","6","7","8","9"].map((d) => (
            <button key={d} onClick={() => press(d)} disabled={pending} className={keyCls}>{ar(d)}</button>
          ))}
          <button onClick={() => setPin((p) => p.slice(0, -1))} disabled={pending}
            className="h-[clamp(54px,7.5vh,72px)] bg-panel rounded-[18px] text-[26px] font-bold shadow-[0_2px_10px_rgb(60_30_35/.07)] hover:bg-pinksoft disabled:opacity-40">مسح</button>
          <button onClick={() => press("0")} disabled={pending} className={keyCls}>{ar(0)}</button>
          <button onClick={submit} disabled={pending || !code.trim() || pin.length < 4}
            className="h-[clamp(54px,7.5vh,72px)] bg-accent text-onaccent rounded-[18px] shadow-[0_3px_0_rgb(62_18_32)] text-[28px] font-bold hover:bg-accentlight disabled:opacity-40">دخول</button>
        </div>
        {needsBootstrap && <p role="status" className="mt-8 rounded-[18px] bg-panel2 px-6 py-5 text-[18px] leading-relaxed">
          لسه مفيش مستخدمين — أول مالك بيتعمل مرة واحدة من الخادم بأمر الإعداد، وبعدها الدخول من هنا.</p>}

      </section>
    </div>
  );
}
