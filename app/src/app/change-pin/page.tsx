"use client";
/** ١٧ تغيير الرقم: نصف بترولي، ونصف أبيض الحالي/الجديد/تأكيد + كيباد ضخم. */
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Crown, Sun, Moon } from "lucide-react";
import { changePinAction } from "@/app/actions";
import { ar } from "@/lib/format";
import { pinDigits } from "@/components/money-input";
import { LanguageToggle, useI18n } from "@/lib/i18n";

type Field = "current" | "next" | "confirm";

export default function ChangePinPage() {
  useI18n();
  const router = useRouter();
  const [values, setValues] = useState<Record<Field, string>>({ current: "", next: "", confirm: "" });
  const [active, setActive] = useState<Field>("current");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [theme, setTheme] = useState<"light" | "dark">("light");
  useEffect(() => { const t = localStorage.getItem("almaleka-theme"); if (t === "dark" || t === "light") setTheme(t); }, []);
  const toggleTheme = () => setTheme((v) => { const n = v === "light" ? "dark" : "light"; localStorage.setItem("almaleka-theme", n); document.documentElement.dataset.theme = n; document.cookie = `almaleka-theme=${n};path=/;max-age=31536000;samesite=lax`; return n; });
  const { current, next, confirm } = values;
  const set = (f: Field, v: string) => { setError(""); setValues((s) => ({ ...s, [f]: pinDigits(v) })); };
  const press = (d: string) => set(active, (values[active] + d).slice(0, 8));
  const submit = () => {
    if (next !== confirm) { setError("الرقم الجديد وتأكيده مش زي بعض"); return; }
    start(async () => {
      const r = await changePinAction(current, next);
      if (r.ok) { router.push("/"); router.refresh(); } else setError(r.error);
    });
  };
  const fields: [Field, string][] = [
    ["current", "الرقم الحالي"],
    ["next", "الرقم الجديد (٤–٨ أرقام)"],
    ["confirm", "تأكيد الرقم الجديد"],
  ];
  const keyCls = "h-[clamp(58px,8vh,84px)] bg-panel border border-hairline rounded-lg text-3xl font-bold ds-elev-card hover:bg-peachsoft";
  return (
    <div data-theme={theme} className="relative min-h-[100dvh] lg:h-screen grid grid-cols-1 lg:grid-cols-2 bg-porcelain lg:overflow-hidden text-ink">
      <section className="bg-brand text-nighttext px-6 sm:px-10 2xl:px-16 py-5 lg:py-8 2xl:py-12 flex flex-col">
        <span className="inline-flex items-center gap-3 text-2xl font-semibold"><Crown size={28}/> حلواني الملكة</span>
        <div className="my-auto">
          <p className="text-[clamp(32px,8.5vw,76px)] lg:text-[clamp(44px,4vw,76px)] font-bold leading-[1.3]">الرقم الحالي<br/>مؤقت — بدّله<br/>قبل أي شغل</p>
          <p className="mt-5 lg:mt-9 text-[clamp(19px,5vw,24px)] text-nightgrey leading-relaxed">
            رقمك السري ليك لوحدك، وبيتأكد بيه على أي فلوس أو اعتماد.</p>
        </div>
      </section>

      <section className="px-6 sm:px-10 2xl:px-16 py-6 lg:py-8 2xl:py-12 flex flex-col overflow-y-auto scroll-thin">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h1 className="text-[clamp(30px,7vw,48px)] lg:text-[clamp(34px,2.8vw,48px)] font-bold leading-tight">تغيير الرقم السري</h1>
          <span className="flex items-center gap-2.5 shrink-0">
            <LanguageToggle />
            <button type="button" onClick={toggleTheme} aria-label="تبديل الثيم" title={theme === "dark" ? "الوضع الفاتح" : "الوضع الغامق"}
              className="h-[54px] w-[54px] rounded-lg grid place-items-center bg-panel text-grey ds-elev-card hover:text-ink">
              {theme === "dark" ? <Sun size={24} /> : <Moon size={24} />}
            </button>
          </span>
        </div>
        <div className="flex flex-col gap-6 mt-10">
          {fields.map(([f, label]) => (
            <label key={f} className="block">
              <span className="block text-lg font-semibold text-grey mb-3">{label}</span>
              <input type="password" inputMode="numeric" value={values[f]}
                onChange={(e) => set(f, e.target.value)} onFocus={() => setActive(f)}
                aria-label={label} placeholder="••••"
                className={`w-full h-[72px] px-7 rounded-lg bg-panel ds-elev-card outline-none text-2xl font-bold tracking-[.35em] placeholder:text-grey ${active === f ? "ring-[3px] ring-accentlight/60" : ""}`} />
            </label>
          ))}
        </div>
        {error ? <p role="alert" className="text-lg font-semibold text-danger min-h-7 mt-5 leading-relaxed">{error}</p>
          : <p className="min-h-7 mt-5 text-lg text-grey">{pending ? "بيحفظ…" : ""}</p>}
        <div className="grid grid-cols-3 gap-4 mt-2">
          {["1","2","3","4","5","6","7","8","9"].map((d) => (
            <button key={d} onClick={() => press(d)} disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className={keyCls}>{ar(d)}</button>
          ))}
          <button onClick={() => set(active, values[active].slice(0, -1))} disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined}
            className="h-[clamp(58px,8vh,84px)] bg-panel border border-hairline rounded-lg text-[clamp(20px,5vw,26px)] font-bold ds-elev-card hover:bg-peachsoft">مسح</button>
          <button onClick={() => press("0")} disabled={pending} title={(pending) ? "بيتنفذ دلوقتي" : undefined} className={keyCls}>{ar(0)}</button>
          <button onClick={submit} disabled={pending || !current || !next || !confirm} title={(pending || !current || !next || !confirm) ? "كمّل البيانات المطلوبة الأول" : undefined}
            className="h-[clamp(58px,8vh,84px)] bg-accent text-onaccent rounded-lg ds-press text-[clamp(20px,5vw,26px)] font-bold hover:bg-accentlight disabled:hover:bg-accent disabled:bg-panel2 disabled:text-grey">
            {pending ? "بيحفظ…" : "حفظ"}</button>
        </div>
      </section>
    </div>
  );
}
