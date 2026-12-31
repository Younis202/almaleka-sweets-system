/** تحميل بهوية الملكة: بترولي/خوخي وتاج نابض وبلاطات حقائق بتتجهز. */
import { Crown } from "lucide-react";

export default function Loading() {
  return (
    <div className="min-h-[100dvh] grid grid-cols-1 lg:grid-cols-2 bg-porcelain text-ink" role="status" aria-label="بيحمّل">
      <section className="bg-brand text-nighttext px-6 sm:px-10 py-8 flex flex-col">
        <span className="inline-flex items-center gap-3 text-2xl font-semibold"><Crown size={28} /> الملكة</span>
        <div className="my-auto py-8">
          <span className="block animate-pulse"><Crown size={72} strokeWidth={1.4} /></span>
          <p className="mt-6 text-[clamp(32px,8vw,60px)] font-bold leading-[1.25]">حلواني الملكة</p>
          <p className="mt-4 text-xl text-nightgrey">بيجهّز شاشة الشغل…</p>
        </div>
      </section>
      <section className="px-6 sm:px-10 py-10 flex flex-col justify-center" aria-hidden>
        <div className="h-[44px] w-2/3 rounded-[3px] bg-panel2 animate-pulse" />
        <div className="facts mt-8">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="fact">
              <span className="block h-[18px] w-1/2 rounded-[10px] bg-panel2 animate-pulse" />
              <b className="block h-[28px] w-3/4 rounded-[10px] bg-panel2 animate-pulse" />
            </div>
          ))}
        </div>
        <div className="mt-8 h-[64px] w-56 rounded-[3px] bg-peachsoft animate-pulse" />
      </section>
    </div>
  );
}
