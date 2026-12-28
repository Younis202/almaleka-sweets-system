import { NextResponse } from "next/server";
import { db, dbReady } from "@/lib/infra/db";
import { currentUser, pinGateBlocked } from "@/lib/infra/auth";
import { syncOfflineSales } from "@/lib/infra/services";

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
    const sales = Array.isArray(body.sales) ? body.sales.slice(0, 200) : [];
    const results = await syncOfflineSales(db, user, sales);
    return NextResponse.json({ ok: true, results });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "خطأ" }, { status: 400 });
  }
}
