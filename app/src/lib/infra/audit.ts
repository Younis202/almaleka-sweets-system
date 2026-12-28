import type { PrismaClient } from "@/generated/prisma/client";
import { auditHash } from "@/lib/domain/core";

// أي عميل Prisma أو عميل transaction — نفس واجهة الموديلات.
export type Tx = PrismaClient;

/** كتابة حدث تدقيق مربوط بالسلسلة، داخل نفس transaction العملية نفسها:
 *  العملية والتدقيق بيعدّوا مع بعض أو بيقعوا مع بعض. */
const AR_DIGITS = ["٠","١","٢","٣","٤","٥","٦","٧","٨","٩"];
const arabize = (s: string) => s.replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);

export async function writeAudit(tx: Tx, input: {
  actorId: string | null; action: string; entity: string; entityId?: string | null; summary: string;
}) {
  const last = await tx.auditEvent.findFirst({ orderBy: { seq: "desc" } });
  const seq = (last?.seq ?? 0) + 1;
  const prevHash = last?.hash ?? "GENESIS";
  const createdAt = new Date();
  const hash = auditHash({
    seq, prevHash, actorId: input.actorId, action: input.action,
    entity: input.entity, entityId: input.entityId ?? null, summary: arabize(input.summary), createdAt,
  });
  return tx.auditEvent.create({
    data: {
      seq, prevHash, hash, createdAt, actorId: input.actorId,
      action: input.action, entity: input.entity, entityId: input.entityId ?? null, summary: arabize(input.summary),
    },
  });
}
