import { NextResponse } from "next/server";
import { db, dbReady } from "@/lib/infra/db";
import { currentUser, pinGateBlocked, peekStepUpGrant, safeErrorMessage } from "@/lib/infra/auth";
import { createSale } from "@/lib/infra/services";
import { canonicalSaleText, type QueuedSale } from "@/lib/domain/core";
import { createHash } from "node:crypto";

function originOk(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.get("host"); }
  catch { return false; } // Origin مشوّه = مرفوض، مش استثناء بيكشف تفاصيل
}

export async function POST(req: Request) {
  if (!originOk(req))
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
    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("bad");
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ ok: false, error: "جسم الطلب مش سليم" }, { status: 400 });
    }
    // قائمة بيضاء: حقول الفاتورة المعروفة بس بتعدي للخدمة
    const lines = Array.isArray(body.lines)
      ? body.lines.slice(0, 101).map((l) => {
          const line = (l ?? {}) as Record<string, unknown>;
          return { productId: line.productId, qtyMilli: line.qtyMilli };
        })
      : body.lines;
    const payments = Array.isArray(body.payments)
      ? body.payments.slice(0, 5).map((x) => {
          const pay = (x ?? {}) as Record<string, unknown>;
          return { method: pay.method, amountPiasters: pay.amountPiasters };
        })
      : undefined;
    const input: Record<string, unknown> = {
      idempotencyKey: body.idempotencyKey, branchId: body.branchId,
      paymentMethod: body.paymentMethod, paidPiasters: body.paidPiasters,
      clientCreatedAt: body.clientCreatedAt, discountBps: body.discountBps,
      customerId: body.customerId, heldInvoiceId: body.heldInvoiceId,
      markdownBps: body.markdownBps, markdownReason: body.markdownReason,
      lines, payments,
      offline: false, // الأونلاين سعر الكتالوج من الخادم — سعر العميل ما يعديش
      discountApproved: false,
    };
    // فاتورة مكررة بتترجع قبل ما تصريح الخصم يتصرف — إعادة الإرسال
    // ما بتحرقش موافقة المدير على فاتورة موجودة أصلًا
    const key = typeof body.idempotencyKey === "string" ? body.idempotencyKey : "";
    const existing = key
      ? await db.sale.findUnique({ where: { idempotencyKey: key }, select: { id: true } })
      : null;
    if (!existing && typeof body.discountToken === "string" && body.discountToken) {
      // بصمة الفاتورة بنفس النص القانوني بتاع الكاشير — موافقة المدير
      // مربوطة بالسطور والخصم والدفعات دي، مش تصريح خصم مفتوح.
      const rawLines = Array.isArray(body.lines) ? body.lines : [];
      const rawPayments = Array.isArray(body.payments) ? body.payments : [];
      const shapeOk = rawLines.every((l) => l && typeof l === "object"
          && typeof (l as Record<string, unknown>).productId === "string"
          && Number.isFinite((l as Record<string, unknown>).qtyMilli))
        && rawPayments.every((x) => x && typeof x === "object"
          && typeof (x as Record<string, unknown>).method === "string"
          && Number.isFinite((x as Record<string, unknown>).amountPiasters));
      if (!shapeOk)
        return NextResponse.json({ ok: false, error: "جسم الطلب مش سليم" }, { status: 400 });
      const canonical = canonicalSaleText({
        idempotencyKey: String(body.idempotencyKey ?? ""),
        branchId: String(body.branchId ?? ""),
        paymentMethod: String(body.paymentMethod ?? ""),
        paidPiasters: Number(body.paidPiasters ?? 0),
        clientCreatedAt: String(body.clientCreatedAt ?? ""),
        discountBps: Number(body.discountBps ?? 0),
        customerId: typeof body.customerId === "string" ? body.customerId : undefined,
        heldInvoiceId: typeof body.heldInvoiceId === "string" ? body.heldInvoiceId : undefined,
        queuedBy: user.id,
        payments: rawPayments as QueuedSale["payments"],
        lines: rawLines as QueuedSale["lines"],
      });
      const payloadHash = createHash("sha256").update(canonical).digest("hex");
      // فحص من غير استهلاك: التصريح بيُستهلك جوه transaction البيع
      // نفسه، ففشل البيع (مخزون مثلًا) ما يحرقش موافقة المدير.
      const grant = await peekStepUpGrant(user.id, "sale-discount",
        body.discountToken, { sessionId: user.sessionId, payloadHash });
      if (!grant || !grant.approverId || grant.approverId === user.id)
        return NextResponse.json({ ok: false, error: "موافقة المدير انتهت — دخّل رقمه تاني" }, { status: 403 });
      input.discountApproved = true;
      input.discountManagerId = grant.approverId;
      input.discountGrantId = grant.grantId;
    }
    const r = await createSale(db, user, input as never);
    return NextResponse.json({ ok: true, duplicate: r.duplicate, code: r.sale.code, totalPiasters: r.sale.totalPiasters });
  } catch (e) {
    return NextResponse.json({ ok: false, error: safeErrorMessage(e) }, { status: 400 });
  }
}
