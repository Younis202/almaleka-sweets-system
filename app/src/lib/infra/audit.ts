import type { PrismaClient } from "@/generated/prisma/client";
import { auditHash } from "@/lib/domain/core";

// أي عميل Prisma أو عميل transaction — نفس واجهة الموديلات.
export type Tx = PrismaClient;

/** كتابة حدث تدقيق مربوط بالسلسلة، داخل نفس transaction العملية نفسها:
 *  العملية والتدقيق بيعدّوا مع بعض أو بيقعوا مع بعض. */
const AR_DIGITS = ["٠","١","٢","٣","٤","٥","٦","٧","٨","٩"];
const arabize = (s: string) => s.replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);

/** تسلسل كتابات الدفتر على Postgres: قفل استشاري داخل الـtransaction
 *  بيمنع تصادم seq التدقيق وأكواد count+1 بين فروع بتكتب في نفس اللحظة.
 *  على SQLite الكاتب واحد أصلًا فمش محتاج. */
export async function serializeLedger(tx: Tx) {
  const url = process.env.DATABASE_URL ?? "";
  if (url.startsWith("postgres://") || url.startsWith("postgresql://"))
    await tx.$queryRawUnsafe("SELECT pg_advisory_xact_lock(727272)::text");
}

export async function writeAudit(tx: Tx, input: {
  actorId: string | null; action: string; entity: string; entityId?: string | null; summary: string;
}) {
  await serializeLedger(tx);
  const summary = arabize(String(input.summary ?? "").slice(0, 500));
  const action = String(input.action ?? "").slice(0, 64);
  const entity = String(input.entity ?? "").slice(0, 64);
  const last = await tx.auditEvent.findFirst({ orderBy: { seq: "desc" } });
  const seq = (last?.seq ?? 0) + 1;
  const prevHash = last?.hash ?? "GENESIS";
  const createdAt = new Date();
  const hash = auditHash({
    seq, prevHash, actorId: input.actorId, action,
    entity, entityId: input.entityId ?? null, summary, createdAt,
  });
  return tx.auditEvent.create({
    data: {
      seq, prevHash, hash, createdAt, actorId: input.actorId,
      action, entity, entityId: input.entityId ?? null, summary,
    },
  });
}
