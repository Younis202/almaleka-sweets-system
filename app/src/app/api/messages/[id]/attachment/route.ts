import { NextResponse } from "next/server";
import { db, dbReady } from "@/lib/infra/db";
import { currentUser, messageVisibleTo, pinGateBlocked } from "@/lib/infra/auth";

/** مرفق رسالة بمسار مصرح: رؤية الرسالة هي الحكم، والمحتوى ما بيطلعش
 *  في snapshot أبدًا — عند الطلب بس ولصاحب الحق. */
export async function GET(_req: Request,
  ctx: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "لازم تسجل دخول" }, { status: 401 });
  if (pinGateBlocked(user)) return NextResponse.json({ ok: false, error: "غيّر الرقم المؤقت الأول" }, { status: 403 });
  await dbReady();
  const { id } = await ctx.params;
  const m = await db.workMessage.findUnique({ where: { id },
    select: { channel: true, branchId: true, assigneeId: true,
      createdById: true, attachmentData: true, attachmentName: true } });
  if (!m || !m.attachmentData || !messageVisibleTo(user, m))
    return NextResponse.json({ ok: false, error: "المرفق مش متاح" }, { status: 404 });
  const match = m.attachmentData.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
  if (!match) return NextResponse.json({ ok: false, error: "المرفق مش سليم" }, { status: 404 });
  return new NextResponse(Buffer.from(match[2], "base64"), {
    headers: { "content-type": match[1],
      "cache-control": "private, no-store",
      "content-disposition": `inline; filename="${encodeURIComponent(m.attachmentName ?? "attachment")}"` } });
}
