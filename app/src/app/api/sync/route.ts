import { NextResponse } from "next/server";
import { db, dbReady } from "@/lib/infra/db";
import { consumeRateLimit, currentUser, pinGateBlocked, safeErrorMessage } from "@/lib/infra/auth";
import { syncOfflineSales } from "@/lib/infra/services";

function originOk(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.get("host"); }
  catch { return false; }
}

export async function POST(req: Request) {
  if (!originOk(req))
    return NextResponse.json({ ok: false, error: "أصل الطلب مش مسموح" }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").includes("application/json"))
    return NextResponse.json({ ok: false, error: "نوع المحتوى غلط" }, { status: 415 });
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "لازم تسجل دخول" }, { status: 401 });
  if (pinGateBlocked(user)) return NextResponse.json({ ok: false, error: "غيّر الرقم المؤقت الأول" }, { status: 403 });
  // حد معدل لكل مستخدم: دفعات ٥٠ فاتورة، ١٢٠ دفعة/١٠ دقايق = ٦٠٠٠
  // فاتورة — فوق أي طابور حقيقي، وبيقفل إغراق dead-letter/المعالج.
  try {
    if (!(await consumeRateLimit(`sync:${user.id}`, 120)))
      return NextResponse.json({ ok: false, error: "مزامنات كتير ورا بعض — استنى شوية وحاول تاني" },
        { status: 429, headers: { "retry-after": "600" } });
    await dbReady();
    const raw = await req.text();
    if (raw.length > 512_000) return NextResponse.json({ ok: false, error: "الطلب كبير زيادة" }, { status: 413 });
    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("bad");
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ ok: false, error: "جسم الطلب مش سليم" }, { status: 400 });
    }
    if (!Array.isArray(body.sales) || body.sales.length > 200)
      return NextResponse.json({ ok: false, error: "دفعة المزامنة مش سليمة" }, { status: 400 });
    // كل فاتورة معزولة: واحدة مشوّهة ما بتوقعش الدفعة كلها
    const results = await syncOfflineSales(db, user, body.sales as never);
    return NextResponse.json({ ok: true, results });
  } catch (e) {
    return NextResponse.json({ ok: false, error: safeErrorMessage(e) }, { status: 400 });
  }
}
