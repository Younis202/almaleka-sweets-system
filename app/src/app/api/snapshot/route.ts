import { NextResponse } from "next/server";
import { currentUser, pinGateBlocked, safeErrorMessage } from "@/lib/infra/auth";
import { loadSnapshotSection, SNAPSHOT_SECTIONS, type SnapshotSection } from "@/lib/infra/queries";

/** قسم واحد من الـsnapshot بصفحات: ?section=sales&cursor=<id>&limit=50 */
export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "لازم تسجل دخول" }, { status: 401 });
  if (pinGateBlocked(user)) return NextResponse.json({ ok: false, error: "غيّر الرقم المؤقت الأول" }, { status: 403 });
  const url = new URL(req.url);
  const section = url.searchParams.get("section") ?? "";
  if (!(SNAPSHOT_SECTIONS as readonly string[]).includes(section))
    return NextResponse.json({ ok: false, error: "قسم مش معروف", sections: SNAPSHOT_SECTIONS }, { status: 400 });
  try {
    const limitRaw = Number(url.searchParams.get("limit") ?? 50);
    const limit = Number.isFinite(limitRaw) ? Math.min(200, Math.max(1, Math.floor(limitRaw))) : 50;
    const cursor = url.searchParams.get("cursor");
    if (cursor && cursor.length > 128)
      return NextResponse.json({ ok: false, error: "مؤشر الصفحات مش سليم" }, { status: 400 });
    const q = url.searchParams.get("q");
    if (q && q.length > 80)
      return NextResponse.json({ ok: false, error: "بحث طويل زيادة" }, { status: 400 });
    const date = url.searchParams.get("date");
    const data = await loadSnapshotSection(user, section as SnapshotSection, cursor, limit,
      { q, date });
    return NextResponse.json({ ok: true, section, ...data });
  } catch (e) {
    return NextResponse.json({ ok: false, error: safeErrorMessage(e) }, { status: 403 });
  }
}
