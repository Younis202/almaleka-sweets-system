"use client";
/** ١٧ تغيير الرقم: نصف مارون، ونصف أبيض الحالي/الجديد/تأكيد + كيباد ضخم. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Crown } from "lucide-react";
import { changePinAction } from "@/app/actions";
import { ar } from "@/lib/format";
import { LanguageToggle, useI18n } from "@/lib/i18n";

type Field = "current" | "next" | "confirm";

export default function ChangePinPage() {
  useI18n();
  const router = useRouter();
  const [values, setValues] = useState<Record<Field, string>>({ current: "", next: "", confirm: "" });
  const [active, setActive] = useState<Field>("current");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const { current, next, confirm } = values;
  const set = (f: Field, v: string) => { setError(""); setValues((s) => ({ ...s, [f]: v.replace(/[^0-9]/g, "").slice(0, 8) })); };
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
  const keyCls = "h-[84px] bg-panel rounded-[22px] text-[32px] font-bold shadow-[0_2px_10px_rgb(60_30_35/.07)] hover:bg-pinksoft disabled:opacity-40";
  return (
    <div className="relative h-screen overflow-hidden grid grid-cols-1 lg:grid-cols-2 bg-porcelain overflow-y-auto lg:overflow-hidden text-ink">
      <LanguageToggle className="absolute bottom-6 end-6 z-20" />
      <section className="bg-brand text-white px-6 sm:px-10 2xl:px-16 py-8 2xl:py-12 flex flex-col">
        <span className="inline-flex items-center gap-3 text-[21px] font-semibold"><Crown size={28}/> حلواني الملكة</span>
        <div className="my-auto">
          <p className="text-[76px] font-bold leading-[1.3]">الرقم الحالي<br/>مؤقت — بدّله<br/>قبل أي شغل</p>
          <p className="mt-9 text-[24px] text-white/85 leading-relaxed">
            رقمك السري ليك لوحدك، وبيتأكد بيه على أي فلوس أو اعتماد.</p>
        </div>
      </section>

      <section className="px-6 sm:px-10 2xl:px-16 py-8 2xl:py-12 flex flex-col overflow-y-auto scroll-thin">
        <h1 className="text-[clamp(34px,2.8vw,48px)] font-bold leading-tight">تغيير الرقم السري</h1>
        <div className="flex flex-col gap-6 mt-10">
          {fields.map(([f, label]) => (
            <label key={f} className="block">
              <span className="block text-[19px] font-semibold text-grey mb-3">{label}</span>
              <input type="password" inputMode="numeric" value={values[f]}
                onChange={(e) => set(f, e.target.value)} onFocus={() => setActive(f)}
                aria-label={label} placeholder="••••"
                className={`w-full h-[72px] px-7 rounded-[20px] bg-panel shadow-[0_2px_10px_rgb(60_30_35/.07)] outline-none text-[26px] font-bold tracking-[.35em] placeholder:text-faint ${active === f ? "ring-[3px] ring-accentlight/60" : ""}`} />
            </label>
          ))}
        </div>
        {error ? <p role="alert" className="text-[18px] font-semibold text-danger h-7 mt-5">{error}</p>
          : <p className="h-7 mt-5 text-[18px] text-grey">{pending ? "بيحفظ…" : ""}</p>}
        <div className="grid grid-cols-3 gap-4 mt-2">
          {["1","2","3","4","5","6","7","8","9"].map((d) => (
            <button key={d} onClick={() => press(d)} disabled={pending} className={keyCls}>{ar(d)}</button>
          ))}
          <button onClick={() => set(active, values[active].slice(0, -1))} disabled={pending}
            className="h-[84px] bg-panel rounded-[22px] text-[26px] font-bold shadow-[0_2px_10px_rgb(60_30_35/.07)] hover:bg-pinksoft disabled:opacity-40">مسح</button>
          <button onClick={() => press("0")} disabled={pending} className={keyCls}>{ar(0)}</button>
          <button onClick={submit} disabled={pending || !current || !next || !confirm}
            className="h-[84px] bg-accent text-onaccent rounded-[22px] shadow-[0_3px_0_rgb(62_18_32)] text-[26px] font-bold hover:bg-accentlight disabled:opacity-40">
            {pending ? "بيحفظ…" : "حفظ"}</button>
        </div>
      </section>
    </div>
  );
}
