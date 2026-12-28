import { createHash, createPublicKey, verify as cryptoVerify } from "node:crypto";
import type { QueuedSale } from "@/lib/domain/core";

/** نص قانوني واحد للتوقيع — العميل والخادم بيبنوه بنفس الطريقة. */
export function canonicalSale(s: QueuedSale): string {
  const lines = [...s.lines].sort((a, b) => a.productId.localeCompare(b.productId))
    .map((l) => `${l.productId}:${l.qtyMilli}:${l.unitPricePiasters ?? ""}`).join(",");
  const payments = [...(s.payments ?? [])].sort((a, b) => a.method.localeCompare(b.method))
    .map((x) => `${x.method}:${x.amountPiasters}`).join(",");
  // الخصم والدفعات جزء من التوقيع: تعديلهم في الطابور يكسر التوقيع.
  return [s.idempotencyKey, s.branchId, s.paymentMethod, s.paidPiasters, s.clientCreatedAt, lines, s.prevHash ?? "GENESIS", s.discountBps ?? 0, payments].join("|");
}
export const queueHashOf = (s: QueuedSale) =>
  createHash("sha256").update(canonicalSale(s) + "|" + (s.signature ?? "")).digest("hex");

/** تحقق توقيع ECDSA P-256 (WebCrypto على الجهاز، المفتاح الخاص ما بيطلعش منه). */
export function verifySaleSignature(s: QueuedSale, publicJwk: string): boolean {
  try {
    if (!s.signature) return false;
    const key = createPublicKey({ key: JSON.parse(publicJwk), format: "jwk" });
    return cryptoVerify("sha256", Buffer.from(canonicalSale(s)),
      { key, dsaEncoding: "ieee-p1363" }, Buffer.from(s.signature, "base64"));
  } catch { return false; }
}
