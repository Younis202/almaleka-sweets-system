import { NextResponse } from "next/server";
import { db, dbReady } from "@/lib/infra/db";
import { currentUser, pinGateBlocked, consumeStepUpGrantApprover } from "@/lib/infra/auth";
import { createSale } from "@/lib/infra/services";

export async function POST(req: Request) {
  // CSRF: نفس الأصل بس (الكوكي Lax + فحص Origin صريح)
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== req.headers.get("host"))
    return NextResponse.json({ ok: false, error: "أصل الطلب مش مسموح" }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").includes("application/json"))
    return NextResponse.json({ ok: false, error: "نوع المحتوى غلط" }, { status: 415 });
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "لازم تسجل دخول" }, { status: 401 });
  if (pinGateBlocked(user)) return NextResponse.json({ ok: false, error: "غيّر الرقم المؤقت الأول" }, { status: 403 });
  try {
    await dbReady();
    const raw = await req.text();
    if (raw.length > 512_000) return NextResponse.json({ ok: false, error: "الطلب كبير زيادة" }, { status: 413 });
    const body = JSON.parse(raw);
    // موافقة الخصم واسم المدير بييجوا من التصريح بس — العميل ما يزوّرهمش.
    delete body.discountManagerId;
    if (body.discountToken) {
      const approver = await consumeStepUpGrantApprover(user.id, "sale-discount", body.discountToken);
      if (!approver || approver === user.id)
        return NextResponse.json({ ok: false, error: "موافقة المدير انتهت — دخّل رقمه تاني" }, { status: 403 });
      body.discountApproved = true; body.discountManagerId = approver; delete body.discountToken;
    } else body.discountApproved = false;
    body.offline = false; // الأونلاين سعر الكتالوج من الخادم — سعر العميل ما يعديش
    if (Array.isArray(body.lines)) for (const l of body.lines) delete l.unitPricePiasters;
    const r = await createSale(db, user, body);
    return NextResponse.json({ ok: true, duplicate: r.duplicate, code: r.sale.code, totalPiasters: r.sale.totalPiasters });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "خطأ" }, { status: 400 });
  }
}
