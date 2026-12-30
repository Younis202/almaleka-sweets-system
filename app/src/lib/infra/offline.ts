import { createHash, createPublicKey, verify as cryptoVerify } from "node:crypto";
import { canonicalSaleText, type QueuedSale } from "@/lib/domain/core";

/** نص قانوني واحد للتوقيع — العميل والخادم بيبنوه بنفس الطريقة
 *  (canonicalSaleText في domain/core). التحقق بيقبل v1 القديم
 *  للفواتير المتقيدة أصلًا على الأجهزة قبل التحديث — وحقول v1 الناقصة
 *  (customerId/discountApproved/heldInvoiceId) الخادم بيتجاهلها في
 *  المزامنة أصلًا، فمفيش حقن من خلالها. */
export const canonicalSale = canonicalSaleText;
function canonicalSaleV1(s: QueuedSale): string {
  const lines = [...s.lines].sort((a, b) => a.productId.localeCompare(b.productId))
    .map((l) => `${l.productId}:${l.qtyMilli}:${l.unitPricePiasters ?? ""}`).join(",");
  const payments = [...(s.payments ?? [])].sort((a, b) => a.method.localeCompare(b.method))
    .map((x) => `${x.method}:${x.amountPiasters}`).join(",");
  return [s.idempotencyKey, s.branchId, s.paymentMethod, s.paidPiasters, s.clientCreatedAt, lines, s.prevHash ?? "GENESIS", s.discountBps ?? 0, payments].join("|");
}
export const queueHashOf = (s: QueuedSale) =>
  createHash("sha256").update(canonicalSale(s) + "|" + (s.signature ?? "")).digest("hex");
export const queueHashMatches = (s: QueuedSale): boolean =>
  s.queueHash === queueHashOf(s)
  || s.queueHash === createHash("sha256").update(canonicalSaleV1(s) + "|" + (s.signature ?? "")).digest("hex");

/** تحقق توقيع ECDSA P-256 (WebCrypto على الجهاز، المفتاح الخاص ما بيطلعش منه).
 *  النسخة بتفرق: حقول v2 بس (heldInvoiceId) ما تتاخدش من توقيع v1. */
export function saleSignatureVersion(s: QueuedSale, publicJwk: string): 0 | 1 | 2 {
  try {
    if (!s.signature || typeof s.signature !== "string" || s.signature.length > 200) return 0;
    const key = createPublicKey({ key: JSON.parse(publicJwk), format: "jwk" });
    const sig = Buffer.from(s.signature, "base64");
    if (sig.length !== 64) return 0; // P-256 ieee-p1363 = 64 بايت بالظبط
    const opts = { key, dsaEncoding: "ieee-p1363" as const };
    if (cryptoVerify("sha256", Buffer.from(canonicalSale(s)), opts, sig)) return 2;
    if (cryptoVerify("sha256", Buffer.from(canonicalSaleV1(s)), opts, sig)) return 1;
    return 0;
  } catch { return 0; }
}
export function verifySaleSignature(s: QueuedSale, publicJwk: string): boolean {
  return saleSignatureVersion(s, publicJwk) !== 0;
}

/** تطبيع مفتاح جهاز عام: حقول EC الأساسية بس بترتيب ثابت، وتحقق إن
 *  النقطة على المنحنى فعلًا (createPublicKey + إعادة تصدير مطابقة)،
 *  وبصمة RFC 7638 عشان نفس المفتاح ما يتسجلش مرتين بصيغ JSON مختلفة. */
export function canonicalDeviceKey(publicJwk: string): { jwk: string; thumbprint: string } {
  let parsed: Record<string, unknown>;
  try { parsed = JSON.parse(publicJwk) as Record<string, unknown>; }
  catch { throw new Error("مفتاح الجهاز مش سليم"); }
  const { kty, crv, x, y } = parsed;
  if (kty !== "EC" || crv !== "P-256" || typeof x !== "string" || typeof y !== "string")
    throw new Error("مفتاح الجهاز مش سليم");
  const xb = Buffer.from(x, "base64url"), yb = Buffer.from(y, "base64url");
  if (xb.length !== 32 || yb.length !== 32) throw new Error("مفتاح الجهاز مش سليم");
  const canonical = { crv, kty, x: xb.toString("base64url"), y: yb.toString("base64url") };
  // نقطة بره المنحنى بتترفض هنا — المفتاح لازم يتبني ويتصدّر زي ما هو.
  const key = createPublicKey({ key: canonical, format: "jwk" });
  const exported = key.export({ format: "jwk" }) as { x?: string; y?: string };
  if (exported.x !== canonical.x || exported.y !== canonical.y)
    throw new Error("مفتاح الجهاز مش سليم");
  const thumbprint = createHash("sha256")
    .update(JSON.stringify({ crv: canonical.crv, kty: canonical.kty, x: canonical.x, y: canonical.y }))
    .digest("base64url");
  return { jwk: JSON.stringify(canonical), thumbprint };
}
