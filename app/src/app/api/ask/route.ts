import { NextResponse } from "next/server";
import { currentUser, pinGateBlocked, consumeRateLimit, safeErrorMessage } from "@/lib/infra/auth";
import { askSystem } from "@/lib/infra/rag";

/** اسأل السيستم (RAG محلي): سؤال حر عن بيانات المحل، إجابة استخراجية
 *  بمصادر، والصلاحية بتتحسم في استعلام الخادم مش في الواجهة. */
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
  if (pinGateBlocked(user))
    return NextResponse.json({ ok: false, error: "غيّر الرقم المؤقت الأول" }, { status: 403 });
  try {
    const raw = await req.text();
    if (raw.length > 4096)
      return NextResponse.json({ ok: false, error: "السؤال طويل زيادة" }, { status: 413 });
    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("bad");
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ ok: false, error: "جسم الطلب مش سليم" }, { status: 400 });
    }
    // قائمة بيضاء: السؤال واللغة ووضع الزبون بس — الدور والفرع من الجلسة
    const q = typeof body.q === "string" ? body.q.trim() : "";
    if (!q || q.length > 300)
      return NextResponse.json({ ok: false, error: "اكتب سؤال من ١ لـ٣٠٠ حرف" }, { status: 400 });
    const locale = body.locale === "en" ? "en" : "ar";
    const customerPresent = body.customerPresent === true;
    // سقف أسئلة لكل مستخدم: الكوربوس بيتبني من القاعدة كل سؤال
    if (!(await consumeRateLimit(`rag:${user.id}`, 90)))
      return NextResponse.json({ ok: false, error: "أسئلة كتير في وقت قصير — استنى شوية" }, { status: 429 });
    const result = await askSystem(user, q, { locale, customerPresent });
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    return NextResponse.json({ ok: false, error: safeErrorMessage(e) }, { status: 400 });
  }
}
