"use client";
/** صفحة خطأ بهوية الملكة: مارون، كلمة واضحة، وزرار يرجّع الشغل. */
import { useEffect, useState } from "react";
import { Crown, RefreshCw } from "lucide-react";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  useEffect(() => {
    const t = localStorage.getItem("almaleka-theme");
    if (t === "dark" || t === "light") setTheme(t);
    console.error(error);
  }, [error]);
  return (
    <div data-theme={theme} className="min-h-[100dvh] grid grid-cols-1 lg:grid-cols-2 bg-porcelain text-ink">
      <section className="bg-brand text-white px-6 sm:px-10 py-8 flex flex-col">
        <span className="inline-flex items-center gap-3 text-[22px] font-semibold"><Crown size={28} /> الملكة</span>
        <div className="my-auto py-8">
          <span className="hidden lg:block"><Crown size={72} strokeWidth={1.4} /></span>
          <p className="lg:mt-6 text-[clamp(32px,8vw,60px)] font-bold leading-[1.25]">حصلت مشكلة<br />في تحميل الشاشة</p>
        </div>
      </section>
      <section className="px-6 sm:px-10 py-10 flex flex-col justify-center">
        <h1 className="text-[clamp(28px,6vw,40px)] font-bold leading-tight">جرّب تاني — شغلك المتسجل محفوظ</h1>
        <div className="facts mt-8">
          <div className="fact"><span>اللي حصل</span><b>الشاشة ما كملتش تحميل</b></div>
          <div className="fact"><span>الخطوة الجاية</span><b>إعادة المحاولة</b></div>
        </div>
        <button onClick={reset}
          className="mt-8 min-h-[64px] px-8 rounded-[18px] bg-accent text-onaccent text-[20px] font-bold ds-press hover:bg-accentlight inline-flex items-center justify-center gap-3 self-start">
          <RefreshCw size={22} /> حمّل الشاشة تاني
        </button>
        <a href="/login" className="mt-6 text-[18px] font-bold text-accent self-start">أو ارجع لتسجيل الدخول</a>
      </section>
    </div>
  );
}
