import Link from "next/link";
import { redirect } from "next/navigation";
import { Sparkles, LayoutGrid, ChevronLeft } from "lucide-react";
import { requireUser } from "@/lib/infra/auth";
import { loadSnapshot } from "@/lib/infra/queries";
import { homeFor } from "@/lib/home";
import { erxActions } from "@/lib/domain/erx";
import { ar, egp } from "@/lib/format";
import { APP_VERSION } from "@/lib/version";

export const dynamic = "force-dynamic";

/* بوابة الدخول بالدور ١٠٣ — المالك يختار: البسيط (اسأل) ولا كل حاجة.
   مفيش nav هنا، اختيارين بأرقام حية وبس. */
export default async function GatePage() {
  const user = await requireUser();
  if (!["OWNER", "ADMIN"].includes(user.role)) redirect(homeFor(user.role));
  const data = await loadSnapshot(user, { screen: "simple" });
  const sales = data.branchDay.reduce((a, b) => a + b.salesPiasters, 0);
  const invoices = data.branchDay.reduce((a, b) => a + b.invoices, 0);
  const decisions = erxActions(data).length;
  const urgent = data.messages.filter((m) => m.status === "OPEN" && m.priority === "URGENT").length;
  const openMsgs = data.messages.filter((m) => m.status !== "DONE").length;
  const hour = Number(new Intl.DateTimeFormat("en-GB",
    { hour: "numeric", hour12: false, timeZone: "Africa/Cairo" }).format(new Date()));

  return (
    <main className="min-h-[100dvh] bg-porcelain text-ink flex flex-col px-4 sm:px-6 py-5">
      <header className="flex items-baseline justify-between gap-3 max-w-6xl w-full mx-auto">
        <span className="display text-xl font-bold text-accent leading-none">حلواني الملكة</span>
        <span className="text-sm text-grey font-medium">{data.todayLabel} · نسخة {APP_VERSION}</span>
      </header>

      <div className="flex-1 flex flex-col justify-center max-w-6xl w-full mx-auto py-8">
        <h1 className="display text-4xl sm:text-5xl font-bold leading-tight">
          {hour < 12 ? "صباح الخير" : "مساء الخير"}، {data.user.name}
        </h1>
        <p className="text-grey mt-2 font-medium">
          بيعنا النهاردة {egp(sales)} ج في {ar(invoices)} فاتورة
          {decisions ? ` · ${ar(decisions)} قرار مستني` : " · مفيش قرارات مستنية"}
          {urgent ? ` · ${ar(urgent)} رسالة عاجلة` : ""}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-8">
          <Link href="/simple"
            className="card p-8 min-h-[248px] flex flex-col gap-4 hover:border-accent transition-colors group">
            <span className="grid place-items-center w-12 h-12 rounded-lg bg-accent text-onaccent">
              <Sparkles size={24} />
            </span>
            <span className="display text-3xl font-bold leading-none">البسيط</span>
            <span className="text-grey font-medium leading-relaxed">
              اسأل صوت أو كتابة، وشوف اللي مستني قرارك. من تليفونك في ثواني.
            </span>
            <span className="mt-auto pt-2 flex items-center gap-1 font-bold text-accent">
              ادخل اسأل <ChevronLeft size={17} className="ltr:rotate-180" />
            </span>
          </Link>

          <Link href="/today"
            className="card p-8 min-h-[248px] flex flex-col gap-4 hover:border-accent transition-colors group">
            <span className="grid place-items-center w-12 h-12 rounded-lg bg-[var(--c-active-bg)] text-[var(--c-active-fg)]">
              <LayoutGrid size={24} />
            </span>
            <span className="display text-3xl font-bold leading-none">كل حاجة</span>
            <span className="text-grey font-medium leading-relaxed">
              حالة اليوم والكاشير والمصنع والمخزون والحسابات — كل التفاصيل والجداول.
            </span>
            <span className="mt-auto pt-2 flex items-center gap-1 font-bold">
              {ar(openMsgs)} رسالة مفتوحة <ChevronLeft size={17} className="ltr:rotate-180" />
            </span>
          </Link>
        </div>
      </div>
    </main>
  );
}
