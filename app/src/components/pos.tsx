"use client";
/** الكاشير v4 — نفس تشريح v3، بيع حقيقي: خصم FEFO من قاعدة البيانات،
 *  وطابور أوفلاين في localStorage بمفاتيح عدم تكرار بيتمزامن لوحده. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus, Minus, Trash2, Check, WifiOff, RefreshCw, Printer, PauseCircle } from "lucide-react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, parseNum, qtyLabel, unitLabel, formatLocale } from "@/lib/format";
import { Panel, PinGate, PRODUCT_STRIP, useIdempotencyKey } from "./shared";
import { bpsOf, moneyOkOrEmpty, pctOk, piastersOf, pinDigits } from "./money-input";
import { canonicalSaleText, dequeueSales, enqueueSale, managerApprovalHash, roleCap, sha256Hex, type QueuedSale } from "@/lib/domain/core";
import type { Notify } from "./use-action";
import { registerDeviceKeyAction, verifyManagerPinAction, saleReturnAction, holdInvoiceAction, recallInvoiceAction, cancelHeldAction, loyaltyRedeemAction } from "@/app/actions";
import { escposReceipt } from "@/lib/domain/devices";
import type { PosVoiceAction } from "./voice";

/* مفتاح جهاز ECDSA: الخاص غير قابل للاستخراج وبيعيش في IndexedDB،
   العام بيتسجل على الخادم. كل فاتورة أوفلاين موقعة ومربوطة باللي قبلها. */
const idb = () => new Promise<IDBDatabase>((res, rej) => {
  const r = indexedDB.open("almaleka-device", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("kv");
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const idbGet = async (k: string) => { const db = await idb(); return new Promise<unknown>((res) => {
  const q = db.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(undefined); }); };
const idbSet = async (k: string, v: unknown) => { const db = await idb();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").put(v, k);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error ?? new Error("IndexedDB abort"));
  }); };
const b64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const idbDel = async (k: string) => { const db = await idb();
  await new Promise<void>((res) => {
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").delete(k);
    tx.oncomplete = () => res(); tx.onerror = () => res();
  }); };
const validPair = (pair: unknown): pair is CryptoKeyPair =>
  !!pair && typeof pair === "object"
  && "privateKey" in pair && "publicKey" in pair
  && !!(pair as CryptoKeyPair).privateKey && !!(pair as CryptoKeyPair).publicKey;
async function freshDeviceKey(userId: string, rotate: boolean) {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  await idbSet(`keypair:${userId}`, pair);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const r = await registerDeviceKeyAction(JSON.stringify(jwk), { rotate });
  if (!r.ok || !r.token) throw new Error("تسجيل مفتاح الجهاز فشل");
  await idbSet(`keyId:${userId}`, r.token);
  await idbSet(`lastHash:${userId}`, "GENESIS");
  return { id: r.token, priv: pair.privateKey };
}
/** استرداد مفتاح الأوفلاين: مفتاح جديد ويلغي القديم على الخادم.
 *  الفواتير الموقعة بالمفتاح القديم بتفضل في الطابور لمراجعة المدير —
 *  ما بتتوقعش من جديد صامتة ولا بتتمسح. */
export async function recoverDeviceKey(userId: string) {
  await idbDel(`keypair:${userId}`); await idbDel(`keyId:${userId}`);
  await idbDel(`lastHash:${userId}`);
  return freshDeviceKey(userId, true);
}
// مفتاح وسلسلة لكل مستخدم لوحده — جهاز واحد بيتناوب عليه كاشيرين ما يخلطش طوابيرهم.
async function deviceKey(userId: string): Promise<{ id: string; priv: CryptoKey }> {
  let pair = await idbGet(`keypair:${userId}`) as CryptoKeyPair | undefined;
  let id = await idbGet(`keyId:${userId}`) as string | undefined;
  // حالة جزئية: id من غير زوج أو زوج تالف = توقيع عمره ما هيتحقق —
  // بنبدأ من جديد بدل ما نفضل نموت للأبد بنفس الحالة.
  if (!validPair(pair)) {
    if (id) { await idbDel(`keyId:${userId}`); await idbDel(`lastHash:${userId}`); id = undefined; }
    pair = undefined;
  }
  if (!pair) return freshDeviceKey(userId, !!id);
  if (!id) {
    const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    const r = await registerDeviceKeyAction(JSON.stringify(jwk));
    if (!r.ok || !r.token) {
      // المفتاح ده اتلغى/اتسجل قبل كده على الخادم: استرداد بمفتاح جديد
      await idbDel(`keypair:${userId}`); await idbDel(`lastHash:${userId}`);
      return freshDeviceKey(userId, true);
    }
    id = r.token; await idbSet(`keyId:${userId}`, id);
  }
  return { id, priv: pair.privateKey };
}
let signChain: Promise<unknown> = Promise.resolve();
export function signQueuedSale(sale: QueuedSale, userId: string): Promise<QueuedSale> {
  const run = signChain.then(() => signQueuedSaleInner(sale, userId));
  signChain = run.catch(() => undefined);
  return run;
}
async function signQueuedSaleInner(sale: QueuedSale, userId: string): Promise<QueuedSale> {
  const { id, priv } = await deviceKey(userId);
  const prevHash = (await idbGet(`lastHash:${userId}`) as string | undefined) ?? "GENESIS";
  const withPrev = { ...sale, deviceKeyId: id, prevHash, queuedBy: sale.queuedBy ?? userId };
  const canonical = canonicalSaleText(withPrev);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, priv, new TextEncoder().encode(canonical));
  const signature = b64(sig);
  const hashBuf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical + "|" + signature));
  const queueHash = [...new Uint8Array(hashBuf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  await idbSet(`lastHash:${userId}`, queueHash);
  return { ...withPrev, signature, queueHash };
}

const QUEUE_KEY = "almaleka-offline-sales";
const loadQueue = (): QueuedSale[] => {
  try { return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]"); } catch { return []; }
};
const saveQueue = (q: QueuedSale[]) => localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
const stepOf = (sellBy: string) => (sellBy === "WEIGHT" ? 250 : 1000);
const startOf = (sellBy: string) => (sellBy === "WEIGHT" ? 500 : 1000);

export default function Pos({ data, branchId, notify, refresh, voiceAdd, voiceAction }: {
  data: Snapshot; branchId: string; notify: Notify; refresh: () => void;
  voiceAdd?: { productId: string; qtyMilli: number; nonce: number } | null;
  voiceAction?: { action: PosVoiceAction; nonce: number } | null;
}) {
  const branch = data.branches.find((b) => b.id === branchId)!;
  const activeProducts = data.products.filter((p) => p.active);
  const cats = ["الكل", ...Array.from(new Set(activeProducts.map((p) => p.category)))];
  const [cat, setCat] = useState("الكل");
  const [highlightId, setHighlightId] = useState("");
  useEffect(() => {
    const apply = (kind?: string, id?: string) => {
      let k = kind, i = id;
      if (!i) { try { const h = JSON.parse(sessionStorage.getItem("almaleka-highlight") ?? "null");
        if (h && Date.now() - h.at < 120_000) { k = h.kind; i = h.id; } } catch {} }
      if (k !== "product" || !i) return;
      const p = data.products.find((x) => x.id === i); if (!p) return;
      setCat(p.category); setHighlightId(i);
      setTimeout(() => document.getElementById(`pos-product-${i}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" }), 120);
    };
    apply();
    const on = (e: Event) => { const d = (e as CustomEvent).detail ?? {}; apply(d.kind, d.id); };
    window.addEventListener("almaleka-highlight", on);
    return () => window.removeEventListener("almaleka-highlight", on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const holdKey = useIdempotencyKey();
  const [cart, setCart] = useState<Record<string, number>>({});
  const [pay, setPay] = useState<"CASH" | "CARD" | "WALLET" | "CREDIT">("CASH");
  const [customerId, setCustomerId] = useState("");
  const [redeemPoints, setRedeemPoints] = useState("");
  const [keyError, setKeyError] = useState(false);
  const heldSnapshot = useRef<{ cart: Record<string, number>; discountBps: number } | null>(null);
  const [paid, setPaid] = useState("");
  const [done, setDone] = useState<{ total: number; offline: boolean; code?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  // محاولة بيع نتيجتها مش معروفة (النت قطع بعد الإرسال): إعادة المحاولة
  // بنفس مفتاح عدم التكرار ونفس وقت الإنشاء — خصوصًا خصم المدير اللي
  // ما بيتحفظش أوفلاين، فالضغطة التانية ما تعملش فاتورة تانية
  const pendingSaleRef = useRef<{ key: string; createdAt: string; fingerprint: string } | null>(null);
  const [redeemBusy, setRedeemBusy] = useState(false);
  const redeemKeyRef = useRef("");
  const returnKey = useRef("");
  const [queue, setQueue] = useState<QueuedSale[]>([]);
  const [mode, setMode] = useState<"sale" | "held" | "return">("sale");
  const [discountPct, setDiscountPct] = useState(0);
  // الخصم المكتوب نص زي ما اتكتب: الحالة الرقمية كانت بتاكل النقطة
  // («٧.» ترجع ٧) فـ٧٫٥ تبقى ٥٠ — النص يفضل والنسبة تتحسب منه.
  const [discountText, setDiscountText] = useState("");
  const [managerPin, setManagerPin] = useState("");
  const [retGate, setRetGate] = useState(false);
  const [split, setSplit] = useState(false);
  const [splitAmts, setSplitAmts] = useState({ CASH: "", CARD: "", WALLET: "", CREDIT: "" });
  const [receipt, setReceipt] = useState<null | { code: string; lines: { name: string; qty: string; amount: number }[]; subtotal: number; discount: number; total: number; payments: { method: string; amount: number }[]; paid: number; change: number; customerName?: string; pointsEarned?: number }>(null);
  const [retSaleId, setRetSaleId] = useState("");
  const [retQty, setRetQty] = useState<Record<string, number>>({});
  const [retReason, setRetReason] = useState("الزبون غيّر رأيه");
  const [retMethod, setRetMethod] = useState("CASH");
  const [heldId, setHeldId] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const cartRef = useRef<Record<string, number>>({});
  useEffect(() => { cartRef.current = cart; }, [cart]);

  const syncingRef = useRef(false);
  const syncAgainRef = useRef(false);
  const syncQueue = useCallback(async (all: QueuedSale[]) => {
    if (syncingRef.current) { syncAgainRef.current = true; return; }
    const q = all.filter((x) => !x.queuedBy || x.queuedBy === data.user.id);
    if (!q.length) return;
    syncingRef.current = true;
    try {
      const res = await fetch("/api/sync", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ sales: q }),
      });
      const body = await res.json();
      if (!body.ok) return;
      // اللي اتزامن واللي راح مراجعة المدير (dead-letter) بيطلعوا من الطابور —
      // المسمومة ما تلفش في الجهاز ولا تقفل اللي بعدها.
      const doneKeys = body.results.filter((r: { ok: boolean; deadLetter?: boolean }) => r.ok || r.deadLetter).map((r: { idempotencyKey: string }) => r.idempotencyKey);
      const failed = body.results.filter((r: { ok: boolean }) => !r.ok);
      // الطابور الطازة مش نسخة بداية المزامنة: فاتورة اتحفظت أوفلاين
      // أثناء المزامنة ما تتمسحش ولا اللي اتزامن يرجع من نسخة قديمة
      const left = dequeueSales(loadQueue(), doneKeys);
      saveQueue(left); setQueue(left.filter((x) => !x.queuedBy || x.queuedBy === data.user.id));
      if (doneKeys.length) { notify(`اتزامنت ${ar(doneKeys.length)} فاتورة أوفلاين`); refresh(); }
      if (failed.length) {
        notify(`في ${ar(failed.length)} فاتورة راحت مراجعة المدير: ${failed[0].error}`, true);
        if (/مفتاح|جهاز|توقيع/.test(String(failed[0].error ?? ""))) setKeyError(true);
      }
    } catch { /* لسه أوفلاين — الطابور مستني */ }
    finally {
      syncingRef.current = false;
      if (syncAgainRef.current) { syncAgainRef.current = false;
        void syncQueue(loadQueue()); }
    }
  }, [notify, refresh, data.user.id]);

  useEffect(() => {
    const q = loadQueue(); setQueue(q.filter((x) => !x.queuedBy || x.queuedBy === data.user.id));
    void deviceKey(data.user.id).catch(() => undefined);
    setOnline(navigator.onLine);
    if (navigator.onLine) void syncQueue(q);
    const on = () => { setOnline(true); void syncQueue(loadQueue()); };
    const off = () => setOnline(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, [syncQueue]);

  /* «الكل» = الأكثر مبيعًا فعليًا آخر ١٤ يوم (من بحوث العمليات)،
     ٩ بلاطات في ٣ صفوف. لو مفيش بيع كفاية بيبقى ترتيب الكتالوج وبيتسمى «الأصناف». */
  const bestRank = new Map(data.ops.bestSellers.map((b, i) => [b.productId, i]));
  const shown = activeProducts.filter((p) => cat === "الكل" || p.category === cat);
  const visible = cat === "الكل"
    ? [...shown].sort((a, b) => (bestRank.get(a.id) ?? 99) - (bestRank.get(b.id) ?? 99)).slice(0, 9)
    : shown;
  const lines = useMemo(
    () => Object.entries(cart)
      .map(([id, qtyMilli]) => ({ p: data.products.find((x) => x.id === id)!, qtyMilli }))
      .filter((l) => l.p && l.qtyMilli > 0),
    [cart, data.products],
  );
  const subtotalPiasters = lines.reduce((a, l) => a + Math.round((l.qtyMilli / 1000) * l.p.pricePiasters), 0);
  const discountBps = discountText ? bpsOf(discountText) : Math.round(discountPct * 100);
  const discountPiasters = Math.round(subtotalPiasters * discountBps / 10000);
  const totalPiasters = subtotalPiasters - discountPiasters;
  const capPct = data.user.role === "OWNER" ? 50 : data.user.role === "ADMIN" ? 15 : 5;
  const needsManager = discountPct > capPct;
  const customers = data.growth.loyalty.customers
    .filter((c) => !c.branchId || c.branchId === branchId);
  const customer = customers.find((c) => c.id === customerId);
  const creditBalance = customer?.creditPiasters ?? 0;
  const creditUsed = split ? piastersOf(splitAmts.CREDIT)
    : pay === "CREDIT" ? totalPiasters : 0;
  const pointsToEarn = customer
    ? Math.floor(Math.max(0, totalPiasters - creditUsed) / 1000) : 0;
  const splitPayments = (["CASH", "CARD", "WALLET", "CREDIT"] as const)
    .map((m) => ({ method: m, amountPiasters: piastersOf(splitAmts[m]) }))
    .filter((x) => x.amountPiasters > 0);
  const splitSum = splitPayments.reduce((a, x) => a + x.amountPiasters, 0);
  const paidPiasters = piastersOf(paid);
  const day = data.branchDay.find((b) => b.branchId === branchId);
  const shift = data.shifts.find((s) => s.branchId === branchId && s.status === "OPEN");

  useEffect(() => {
    if (!voiceAdd) return;
    setDone(null); setMode("sale");
    setCart((c) => {
      const want = (c[voiceAdd.productId] ?? 0) + voiceAdd.qtyMilli;
      const capped = Math.min(stockOf(voiceAdd.productId), want);
      if (capped < want) notify("ده كل الباقي في الفرع — اتضافت الكمية الباقية بس", true);
      return { ...c, [voiceAdd.productId]: capped };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceAdd?.nonce]);
  useEffect(() => {
    let buf = ""; let last = 0;
    const onKey = (e: KeyboardEvent) => {
      const now = Date.now(); if (now - last > 80) buf = ""; last = now;
      if (e.key === "Enter" && buf.length >= 4) {
        const p = data.products.find((x) => x.active && x.code === buf);
        if (p) {
          const want = (cartRef.current[p.id] ?? 0) + startOf(p.sellBy);
          if (want > (p.stockByBranch[branchId] ?? 0)) notify("ده كل الباقي في الفرع — اطلب تحويل", true);
          else { setCart((c) => ({ ...c, [p.id]: want })); notify(`اتضاف ${p.name} بالباركود`); }
        }
        buf = "";
      } else if (e.key.length === 1) buf += e.key;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [data.products, notify]);
  // تعديل سلة/خصم معلقة مسترجعة بيفك ربطها: البيع بيبقى فاتورة جديدة
  // والمعلقة بتفضل مستنية، بدل ما تتقفل تحت بيع مختلف عنها.
  useEffect(() => {
    if (!heldId || !heldSnapshot.current) return;
    const snap = heldSnapshot.current;
    const same = Object.keys(snap.cart).length === Object.keys(cart).length
      && Object.entries(snap.cart).every(([id, q]) => cart[id] === q)
      && snap.discountBps === discountBps;
    if (!same) {
      setHeldId(null); heldSnapshot.current = null;
      notify("السلة اتعدلت — المعلقة اتفك ربطها ولسه مستنية، والبيع ده فاتورة جديدة", true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart, discountBps, heldId]);
  const stockOf = (id: string) => data.products.find((x) => x.id === id)?.stockByBranch[branchId] ?? 0;
  const add = (id: string, sellBy: string) => {
    setDone(null);
    const want = (cart[id] ?? 0) + (cart[id] ? stepOf(sellBy) : startOf(sellBy));
    if (want > stockOf(id)) { notify("ده كل الباقي في الفرع — اطلب تحويل", true); return; }
    setCart((c) => ({ ...c, [id]: want }));
  };
  const bump = (id: string, sellBy: string, dir: 1 | -1) => {
    const q = (cart[id] ?? 0) + dir * stepOf(sellBy);
    if (dir > 0 && q > stockOf(id)) { notify("ده كل الباقي في الفرع — اطلب تحويل", true); return; }
    setCart((c) => {
      const n = { ...c }; if (q <= 0) delete n[id]; else n[id] = q; return n;
    });
  };

  const complete = async () => {
    if (!lines.length || busyRef.current) return;
    busyRef.current = true; setBusy(true);
    const release = () => { busyRef.current = false; setBusy(false); };
    if (creditUsed > 0 && !customer) { notify("رصيد العميل محتاج اختيار عميل الأول", true); release(); return; }
    if (creditUsed > creditBalance) { notify("رصيد العميل أقل من مبلغ الدفع بالرصيد", true); release(); return; }
    if (creditUsed > 0 && !navigator.onLine) {
      notify("الدفع برصيد العميل محتاج نت عشان الرصيد يتحقق لحظيًا — النقاط بتتكسب أوفلاين عادي", true); release(); return;
    }
    const payments = split ? splitPayments : [{ method: pay, amountPiasters: totalPiasters }];
    const cashApplied = payments.find((x) => x.method === "CASH")?.amountPiasters ?? 0;
    const fingerprint = JSON.stringify([branchId, split ? "SPLIT" : pay,
      cashApplied ? Math.max(paidPiasters, cashApplied) : 0, discountBps,
      payments, customerId, heldId ?? "",
      lines.map((l) => [l.p.id, l.qtyMilli, l.p.pricePiasters])]);
    if (!pendingSaleRef.current || pendingSaleRef.current.fingerprint !== fingerprint)
      pendingSaleRef.current = { key: crypto.randomUUID(),
        createdAt: new Date().toISOString(), fingerprint };
    const sale: QueuedSale & { discountToken?: string } = {
      idempotencyKey: pendingSaleRef.current.key, branchId,
      paymentMethod: split ? "SPLIT" : pay,
      paidPiasters: cashApplied ? Math.max(paidPiasters, cashApplied) : 0,
      clientCreatedAt: pendingSaleRef.current.createdAt, discountBps, payments, queuedBy: data.user.id,
      heldInvoiceId: heldId ?? undefined,
      customerId: customerId || undefined,
      lines: lines.map((l) => ({ productId: l.p.id, qtyMilli: l.qtyMilli, unitPricePiasters: l.p.pricePiasters })),
    };
    let discountToken: string | undefined;
    if (needsManager) {
      if (!navigator.onLine) { notify("خصم المدير محتاج نت عشان يتوثق — قلّل الخصم لحدّك أو استنى النت", true); release(); return; }
      try {
        // موافقة المدير مربوطة ببصمة الفاتورة دي بالذات (سطور وخصم
        // ودفعات) — التوكن ما بيتصرفش على فاتورة تانية أو خصم أكبر.
        // بصمة نقية من core — crypto.subtle مش متاح على http الشبكة المحلية
        const payloadHash = sha256Hex(canonicalSaleText(sale));
        const v = await verifyManagerPinAction(managerPin, "sale-discount", { payloadHash });
        if (!v.ok) { notify(v.error, true); release(); return; }
        discountToken = v.token;
        sale.discountToken = discountToken;
      } catch { notify("خصم المدير محتاج نت عشان يتوثق — قلّل الخصم لحدّك أو استنى النت", true); release(); return; }
    }
    const receiptData = { code: "", lines: lines.map((l) => ({ name: l.p.name, qty: qtyLabel(l.qtyMilli, l.p.sellBy), amount: Math.round((l.qtyMilli / 1000) * l.p.pricePiasters) })),
      subtotal: subtotalPiasters, discount: discountPiasters, total: totalPiasters,
      payments: payments.map((x) => ({ method: x.method, amount: x.amountPiasters })),
      paid: sale.paidPiasters, change: Math.max(0, sale.paidPiasters - cashApplied),
      customerName: customer?.name, pointsEarned: pointsToEarn };
    try {
      const res = await fetch("/api/sales", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sale),
      });
      const body = await res.json();
      if (!body.ok) { pendingSaleRef.current = null;
        notify(body.error ?? "البيع ما اتسجلش", true); return; }
      pendingSaleRef.current = null;
      setDone({ total: totalPiasters, offline: false, code: body.code });
      setReceipt({ ...receiptData, code: body.code });
      setCart({}); setPaid(""); setDiscountPct(0); setDiscountText(""); setManagerPin(""); setSplit(false); setPay("CASH"); setSplitAmts({ CASH: "", CARD: "", WALLET: "", CREDIT: "" }); setHeldId(null); refresh();
    } catch {
      // الشبكة وقعت: خصم المدير ما بيتحفظش أوفلاين أبدًا — التوكن ما
      // بيتخزنش على الجهاز، والفاتورة بتفضل قدام الكاشير يعيدها أونلاين.
      if (discountToken) {
        notify("النت قطع وخصم المدير ما ينفعش يتحفظ أوفلاين — الفاتورة زي ما هي، جرّب تاني لما النت يرجع", true);
        return;
      }
      // التوقيع إلزامي: من غير توقيع جهاز مفيش طابور ومفيش بيع وهمي.
      const { discountToken: _dt, ...queueSale } = sale;
      let signed: QueuedSale;
      try {
        signed = await signQueuedSale(queueSale, data.user.id);
      } catch {
        notify("توقيع فاتورة الأوفلاين فشل — الفاتورة ما اتحفظتش، جرّب تاني أو استنى النت", true);
        return;
      }
      const q = enqueueSale(loadQueue(), signed);
      saveQueue(q); setQueue(q.filter((x) => !x.queuedBy || x.queuedBy === data.user.id));
      pendingSaleRef.current = null;
      setDone({ total: totalPiasters, offline: true });
      setReceipt({ ...receiptData, code: "أوفلاين" });
      setCart({}); setPaid(""); setDiscountPct(0); setDiscountText(""); setSplit(false); setPay("CASH"); setHeldId(null);
    } finally { release(); }
  };

  const methodLabel = (m: string) => m === "CASH" ? "كاش" : m === "CARD" ? "فيزا" : m === "CREDIT" ? "رصيد عميل" : "محفظة";
  const printReceipt = (r: NonNullable<typeof receipt>) => {
    const esc = (x: string) => x.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
    const rows = r.lines.map((l) => `<tr><td>${esc(l.name)}<br><small>${esc(l.qty)}</small></td><td>${egp(l.amount)} ج</td></tr>`).join("");
    const pays = r.payments.map((x) => `<tr><td>${methodLabel(x.method)}</td><td>${egp(x.amount)} ج</td></tr>`).join("");
    const w = window.open("", "_blank", "width=360,height=640");
    if (!w) { notify("المتصفح منع نافذة الطباعة", true); return; }
    w.document.write(`<html dir="rtl" lang="ar"><head><title>إيصال ${esc(r.code)}</title><style>
      @page{size:80mm auto;margin:4mm} body{font-family:"IBM Plex Sans Arabic",sans-serif;width:72mm;margin:0 auto;color:#2b141d}
      h1{font-size:22px;text-align:center;margin:4px 0;color:#7c2d43} .c{text-align:center;color:#7a5c68;font-size:13px}
      table{width:100%;border-collapse:collapse;font-size:15px} td{padding:5px 0;border-bottom:2px solid #ead9de} td:last-child{text-align:left;font-weight:700}
      .tot{font-size:20px;font-weight:800} small{color:#7a5c68}</style></head><body>
      <h1>حلواني الملكة</h1><p class="c">${esc(branch.name)} · ${ar(r.code)}<br>${new Date().toLocaleString("ar-EG")}</p>
      <table>${rows}
      <tr><td>المجموع</td><td>${egp(r.subtotal)} ج</td></tr>
      ${r.discount ? `<tr><td>خصم</td><td>−${egp(r.discount)} ج</td></tr>` : ""}
      <tr class="tot"><td>الإجمالي</td><td>${egp(r.total)} ج</td></tr>${pays}
      ${r.paid ? `<tr><td>المستلم كاش</td><td>${egp(r.paid)} ج</td></tr><tr><td>الباقي</td><td>${egp(r.change)} ج</td></tr>` : ""}
      ${r.customerName ? `<tr><td>العميل</td><td>${esc(r.customerName)}</td></tr><tr><td>نقاط اتكسبت</td><td>${ar(r.pointsEarned ?? 0)}</td></tr>` : ""}
      </table><p class="c">نورتونا — الملكة</p>
      <script>window.onload=()=>window.print()<\/script></body></html>`);
    w.document.close();
    // أمر ESC/POS جاهز للطابعة الحرارية عند توصيلها (الدرج بيفتح مع الكاش)
    void escposReceipt([r.code, String(r.total)], r.payments.some((x) => x.method === "CASH"));
  };
  const hold = async () => {
    const r = await holdInvoiceAction({ branchId, cart, discountBps, idempotencyKey: holdKey.key });
    if (!r.ok) { notify(r.error, true); return; }
    notify(r.message ?? "اتعلّقت"); setCart({}); setDiscountPct(0); setDiscountText(""); setHeldId(null); holdKey.rotate(); refresh();
  };
  const recall = async (id: string) => {
    const h = data.heldInvoices.find((x) => x.id === id); if (!h) return;
    const r = await recallInvoiceAction(id);
    if (!r.ok) { notify(r.error, true); return; }
    heldSnapshot.current = { cart: { ...h.cart }, discountBps: h.discountBps };
    setCart(h.cart); setHeldId(h.id); setDiscountPct(h.discountBps / 100); setDiscountText([0,500,1000,1500].includes(h.discountBps) ? "" : String(h.discountBps / 100)); setSplit(false); setPay("CASH"); setPaid(""); setMode("sale"); notify(r.message ?? "رجعت"); refresh();
  };
  const retSale = data.recentSales.find((x) => x.id === retSaleId);
  const submitReturn = async (managerToken?: string) => {
    if (!retSale) return;
    const rlines = Object.entries(retQty).filter(([, q]) => q > 0).map(([saleLineId, qtyMilli]) => ({ saleLineId, qtyMilli }));
    if (!rlines.length) { notify("اختار كمية ترجع", true); return; }
    if (!returnKey.current) returnKey.current = crypto.randomUUID();
    setBusy(true);
    const r = await saleReturnAction({ saleId: retSale.id, reason: retReason, refundMethod: retMethod, idempotencyKey: returnKey.current, lines: rlines, managerToken });
    setBusy(false);
    if (!r.ok) { notify(r.error, true); return; }
    notify(r.message ?? "اتسجل المرتجع"); returnKey.current = ""; setRetQty({}); setRetSaleId(""); setMode("sale"); refresh();
  };

  const heldHere = data.heldInvoices.filter((h) => h.branchId === branchId);
  useEffect(() => {
    if (!voiceAction) return;
    const a = voiceAction.action;
    if (a.type === "hold") {
      if (!Object.keys(cartRef.current).length) { notify("الفاتورة فاضية — مفيش حاجة تتعلّق", true); return; }
      void hold();
    } else if (a.type === "recall" && a.heldId) void recall(a.heldId);
    else if (a.type === "remove" && a.productId) {
      if (!cartRef.current[a.productId]) { notify("الصنف ده مش في الفاتورة الحالية", true); return; }
      setCart((c) => { const n = { ...c }; delete n[a.productId!]; return n; });
      notify("اتشال من الفاتورة");
    } else if (a.type === "discount" && a.pct != null) {
      if (!Object.keys(cartRef.current).length) { notify("الفاتورة فاضية — ضيف صنف الأول وبعدين الخصم", true); return; }
      setDiscountPct(Math.min(50, Math.max(0, a.pct))); setDiscountText("");
      notify(`اتحط خصم ${ar(a.pct)}٪ على الفاتورة`);
    } else if (a.type === "undo-add" && a.items?.length) {
      setCart((c) => {
        const n = { ...c };
        for (const x of a.items!) { const q = (n[x.productId] ?? 0) - x.qtyMilli; if (q <= 0) delete n[x.productId]; else n[x.productId] = q; }
        return n;
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceAction?.nonce]);
  // المرتجع بيتحسب بعد الخصم زي السيرفر بالظبط — اللي باين هو اللي هيترد.
  const retTotal = retSale
    ? retSale.lines.reduce((a, l) => {
        const q = retQty[l.id] ?? 0;
        if (!q || !l.qtyMilli) return a;
        const gross = l.lineTotalPiasters * q / l.qtyMilli;
        const net = retSale.subtotalPiasters > 0
          ? gross * (retSale.subtotalPiasters - retSale.discountPiasters) / retSale.subtotalPiasters : gross;
        return a + Math.round(net);
      }, 0)
    : 0;

  const moneyBad = !moneyOkOrEmpty(paid) || Object.values(splitAmts).some((v) => !moneyOkOrEmpty(v))
    || (discountText !== "" && (!pctOk(discountText) || bpsOf(discountText) > 5000));
  const payDisabled = busy || lines.length === 0 || moneyBad || (split && splitSum !== totalPiasters)
    || (needsManager && managerPin.length < 4)
    || creditUsed > creditBalance || (creditUsed > 0 && !customer)
    || (!split && pay === "CASH" && paid !== "" && paidPiasters < totalPiasters)
    || (split && paid !== "" && paidPiasters < (splitPayments.find((x) => x.method === "CASH")?.amountPiasters ?? 0));
  return (
    <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(360px,420px)] xl:grid-cols-[minmax(0,1fr)_460px] 2xl:grid-cols-[minmax(0,1fr)_520px] gap-5 pb-44 md:pb-28 lg:pb-0">
      {/* ===== الأصناف: تبويبات + حالة الوردية، و«الأكثر مبيعًا» ٣ صفوف كاملة ===== */}
      <Panel className="bg-transparent shadow-none">
        <div className="flex flex-col justify-between gap-x-4 gap-y-3 px-1 pt-1 pb-4 shrink-0">
          <div data-qa="tabs" className="flex gap-2 flex-wrap max-w-full">
            {cats.map((c) => (
              <button key={c} onClick={() => setCat(c)} aria-pressed={cat === c}
                className={`min-h-[52px] px-4 xl:px-5 rounded-full text-[17px] whitespace-nowrap shrink-0 ${cat === c ? "bg-accent text-onaccent font-bold ds-press" : "bg-panel2 font-semibold hover:text-accent"}`}>{c}</button>
            ))}
          </div>
          <span className="flex items-center gap-2.5 flex-wrap max-w-full">
            <span className="rounded-full px-4 min-h-[52px] py-2 inline-flex items-center whitespace-nowrap bg-successsoft text-successdeep font-semibold text-[18px]">{shift ? (data.user.role === "CASHIER" ? "الوردية مفتوحة" : `الوردية مفتوحة · الدرج ${egp((day?.cashPiasters ?? 0) + (shift?.openingCashPiasters ?? 0))} ج`) : "مفيش وردية مفتوحة"}</span>
            {data.user.role === "CASHIER" ? <>
              <button onClick={() => setMode("held")} className="rounded-full px-4 min-h-[52px] py-2 inline-flex items-center whitespace-nowrap bg-panel2 font-semibold text-[18px]">معلقة {ar(heldHere.length)}</button>
              {queue.length > 0 && <span className="rounded-full px-4 min-h-[52px] py-2 inline-flex items-center whitespace-nowrap bg-warnsoft text-warndeep font-semibold text-[18px]">{ar(queue.length)} مستنية مزامنة</span>}
            </> : <>
              <span className="rounded-full px-4 min-h-[52px] py-2 inline-flex items-center whitespace-nowrap bg-panel2 font-semibold text-[18px]">فواتير اليوم {ar(day?.invoices ?? 0)}</span>
              <span className="rounded-full px-4 min-h-[52px] py-2 inline-flex items-center whitespace-nowrap bg-panel2 font-semibold text-[18px]">مبيعات اليوم {egp(day?.salesPiasters ?? 0)} ج</span>
            </>}
          </span>
        </div>
        <h2 className="px-1 pb-4 text-[26px] font-bold shrink-0">{cat === "الكل" ? (data.ops.bestSellers.length ? "الأكثر مبيعًا آخر ١٤ يوم" : "الأصناف") : cat}</h2>
        {visible.length === 0 ? (
          <p className="text-grey text-[18px] px-6 pt-8">مفيش أصناف في القسم ده.</p>
        ) : (
          <div className={`flex-1 min-h-0 overflow-y-auto scroll-thin grid grid-cols-2 xl:grid-cols-3 auto-rows-[clamp(158px,23dvh,216px)] content-start gap-3 sm:gap-4 xl:gap-5 px-1 sm:px-2 pt-2 pb-2 ${mode !== "sale" ? "opacity-55" : ""}`}>
            {visible.map((p, i) => {
              const stock = p.stockByBranch[branchId] ?? 0;
              const low = stock < p.minStockQtyMilli;
              const out = stock <= 0;
              return (
                <button key={p.id} id={`pos-product-${p.id}`} onClick={() => add(p.id, p.sellBy)} disabled={out || mode !== "sale"} aria-disabled={out || mode !== "sale"}
                  className={`pos-tile relative text-start h-full min-h-0 flex flex-col rounded-[26px] bg-panel overflow-hidden ds-elev-card active:translate-y-px ${highlightId === p.id ? "ring-4 ring-accent" : cart[p.id] ? "ring-[3px] ring-accent" : ""} disabled:opacity-45`}>
                  <span className="relative block shrink-0 h-[52px] sm:h-[64px] xl:h-[68px] overflow-hidden" style={{ background: PRODUCT_STRIP[i % PRODUCT_STRIP.length] }}>
                    <span className="absolute top-1/2 -translate-y-1/2 start-3 sm:start-5 rounded-[14px] bg-nightpanel text-white px-2.5 sm:px-3 xl:px-4 py-1.5 sm:py-2 text-[16px] sm:text-[16px] xl:text-[18px] font-bold whitespace-nowrap">{egp(p.pricePiasters)} ج / {unitLabel(p.sellBy)}</span>
                  </span>
                  <span className="flex items-center justify-between gap-2 sm:gap-3 px-3.5 sm:px-4 xl:px-6 py-3 sm:py-4 w-full flex-1 min-h-0">
                    <span className="min-w-0">
                      <span className="block text-[clamp(18px,1.25vw,23px)] font-bold leading-snug [overflow-wrap:normal]">{p.name}</span>
                      <span className={`block mt-2.5 text-[17px] leading-relaxed ${low ? "text-danger font-semibold" : "text-grey"}`}>
                        {out ? "خلص من الفرع" : `باقي ${qtyLabel(stock, p.sellBy)}${low ? " — قرب يخلص" : ""}`}
                      </span>
                    </span>
                    <span className="shrink-0 w-10 h-10 sm:w-12 sm:h-12 xl:w-[54px] xl:h-[54px] rounded-full bg-accent text-onaccent grid place-items-center ds-press"><Plus size={26} strokeWidth={2.4} /></span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </Panel>

      {/* ===== الفاتورة: لوح غامق، سطور كبيرة، إجمالي أبيض ضخم ===== */}
      <Panel id="pos-invoice" className="invoice-dark bg-nightpanel text-white">
        <div className="flex gap-1.5 mx-4 sm:mx-6 2xl:mx-8 mt-5 p-1.5 rounded-[18px] bg-white/10 shrink-0">
          {([["sale", "فاتورة"], ["held", heldHere.length ? `معلقة (${ar(heldHere.length)})` : "معلقة"], ["return", "مرتجع"]] as const).map(([m, label]) => (
            <button key={m} onClick={() => setMode(m)} aria-pressed={mode === m} aria-controls="pos-invoice" className={`seg-btn flex-1 min-w-0 h-[52px] px-2 sm:px-5 rounded-[14px] text-[17px] sm:text-[18px] whitespace-nowrap ${mode === m ? "bg-white text-accent font-bold" : "text-white/85 font-semibold hover:text-white"}`}>{label}</button>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 sm:px-6 2xl:px-8 pt-4 pb-1 shrink-0">
          <h2 className="text-[28px] font-bold">{mode === "held" ? "فواتير معلقة" : mode === "return" ? "مرتجع" : "فاتورة جديدة"}</h2>
          <span className="flex flex-wrap items-center gap-2 sm:gap-3">
            {!online && <span className="inline-flex items-center gap-2 text-danger font-semibold text-[17px]"><WifiOff size={18} /> أوفلاين</span>}
            {queue.length > 0 && (
              <button onClick={() => void syncQueue(queue)} className="inline-flex items-center gap-2 h-[48px] px-5 rounded-[14px] bg-white/10 font-bold text-[17px] hover:bg-white/15">
                <RefreshCw size={17} /> {ar(queue.length)} مستنية مزامنة
              </button>
            )}
            {keyError && (
              <button onClick={async () => {
                try {
                  await recoverDeviceKey(data.user.id);
                  setKeyError(false);
                  notify("اتعمل مفتاح أوفلاين جديد — الفواتير القديمة الموقعة بالمفتاح الملغي لسه لمراجعة المدير");
                } catch { notify("إصلاح مفتاح الأوفلاين فشل — جرّب والنت شغال", true); }
              }} className="inline-flex items-center gap-2 h-[48px] px-5 rounded-[14px] bg-warnsoft text-warndeep font-bold text-[17px]">
                إصلاح مفتاح الأوفلاين
              </button>
            )}
            <span className="rounded-full bg-white/12 px-5 py-2.5 font-semibold text-[17px]">{branch.name}</span>
          </span>
        </div>

        {mode === "held" ? (
          <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-4 sm:px-6 2xl:px-8 pt-4 pb-8 space-y-4">
            <p className="text-[19px] font-semibold text-white/90 pb-1">كمّلها بضغطة — المعلقة بتتحفظ حتى لو قفلت الشاشة.</p>
            {heldHere.length === 0 && (
              <div className="bg-white/10 rounded-[24px] px-7 py-7 min-h-[240px] flex flex-col justify-center">
                <div className="text-[26px] font-bold">مفيش فواتير معلقة</div>
                <div className="facts on-dark mt-4">
                  <div className="fact"><span>المعلقة هنا</span><b>صفر</b></div>
                  <div className="fact"><span>التعليق من</span><b>زرار «علّق»</b></div>
                  <div className="fact"><span>بتتحفظ</span><b>حتى لو قفلت</b></div>
                </div>
              </div>
            )}
            {heldHere.map((h) => (
              <div key={h.id} className="bg-white/10 rounded-[24px] px-5 sm:px-7 py-6 flex flex-wrap items-center gap-3 sm:gap-4">
                <div className="flex-1 min-w-0">
                  <div data-no-i18n className="text-[22px] font-bold">{h.label}</div>
                  <p className="mt-2 text-grey text-[17px] leading-relaxed">
                    {ar(h.items)} صنف · {new Date(h.createdAt).toLocaleTimeString(formatLocale() === "en" ? "en-GB" : "ar-EG", { hour: "numeric", minute: "2-digit" })}{h.discountBps ? ` · خصم ${ar(h.discountBps / 100)}٪` : ""}
                  </p>
                </div>
                <button onClick={() => void recall(h.id)} className="h-[56px] px-7 rounded-[16px] bg-white text-accent font-bold text-[18px] shrink-0">كمّلها</button>
                <button aria-label="إلغاء المعلقة" onClick={async () => { const r = await cancelHeldAction(h.id); if (r.ok) { notify(r.message ?? "اتلغت"); refresh(); } else notify(r.error, true); }}
                  className="w-[56px] h-[56px] rounded-[16px] bg-white/10 text-danger grid place-items-center shrink-0"><Trash2 size={22} /></button>
              </div>
            ))}
            <p className="pt-2 text-grey text-[17px] leading-relaxed">إلغاء المعلقة من نفس مكانها، وبيتسجل في التدقيق.</p>
          </div>
        ) : mode === "return" ? (
          <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-4 sm:px-6 2xl:px-8 pt-4 pb-8">
            {!retSale ? (<>
              <p className="text-[19px] font-semibold text-white/90 pb-4">اختار الفاتورة اللي هيرجع منها:</p>
              <div className="space-y-4">
                {data.recentSales.filter((x) => x.branchId === branchId).map((x, i) => (
                  <button key={x.id} onClick={() => { setRetSaleId(x.id); setRetQty({}); setRetMethod(x.payments[0]?.method ?? "CASH"); }}
                    className={`w-full text-start rounded-[24px] px-5 sm:px-7 py-5 sm:py-6 flex items-center justify-between gap-3 sm:gap-4 ${i === 0 ? "bg-accent text-white" : "bg-white/10 hover:bg-white/15"}`}>
                    <span className="min-w-0">
                      <span className="block text-[22px] font-bold">فاتورة {ar(x.code)} · {egp(x.totalPiasters)} ج</span>
                      <span className={`block mt-2 text-[17px] leading-relaxed ${i === 0 ? "text-white/75" : "text-grey"}`}>
                        {new Date(x.createdAt).toLocaleString(formatLocale() === "en" ? "en-GB" : "ar-EG", { day: "numeric", month: "numeric", hour: "numeric", minute: "2-digit" })} · {methodLabel(x.payments[0]?.method ?? "CASH")}
                      </span>
                    </span>
                    <span className={`shrink-0 h-[52px] px-4 sm:px-6 rounded-[14px] inline-flex items-center font-bold text-[17px] ${i === 0 ? "bg-white text-accent" : "bg-white/10"}`}>اختار</span>
                  </button>
                ))}
                {data.recentSales.filter((x) => x.branchId === branchId).length === 0 && (
                  <p className="text-grey text-[18px] leading-relaxed">مفيش فواتير حديثة في الفرع ده لسه.</p>
                )}
              </div>
            </>) : (<>
              <button onClick={() => setRetSaleId("")} className="h-[48px] px-5 -ms-2 rounded-[14px] bg-white/10 font-bold text-[17px]">‹ فاتورة تانية</button>
              <div className="flex items-end justify-between gap-4 pt-5 pb-5">
                <div>
                  <div className="text-[24px] font-bold">فاتورة {ar(retSale.code)}</div>
                  <p className="mt-2 text-grey text-[17px] leading-relaxed">يرجع قد إيه من كل صنف؟</p>
                </div>
                <b className="text-[32px] font-bold leading-none">{egp(retSale.totalPiasters)} <span className="text-[18px] text-grey">ج</span></b>
              </div>
              <div className="space-y-4">
                {retSale.lines.map((l) => {
                  const left = l.qtyMilli - l.returnedQtyMilli;
                  const q = retQty[l.id] ?? 0;
                  return (
                    <div key={l.id} className="flex flex-wrap items-center gap-3 sm:gap-4 bg-white/10 rounded-[22px] px-4 sm:px-6 py-5">
                      <div className="flex-1 min-w-0">
                        <div className="text-[20px] font-bold">{l.productName}</div>
                        <p className="mt-2 text-grey text-[17px] leading-relaxed">اتشرى {qtyLabel(l.qtyMilli, l.sellBy)}{l.returnedQtyMilli ? ` · رجع قبل كده ${qtyLabel(l.returnedQtyMilli, l.sellBy)}` : ""}</p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0 rounded-full bg-white p-1">
                        <button aria-label="قلل المرتجع" disabled={q <= 0} onClick={() => setRetQty((v) => ({ ...v, [l.id]: Math.max(0, q - stepOf(l.sellBy)) }))} className="qty-btn w-[46px] h-[46px] shrink-0 rounded-full bg-accent text-white grid place-items-center disabled:opacity-40"><Minus size={18} /></button>
                        <span className="min-w-[48px] px-1 text-center text-[17px] font-bold text-ink">{ar(q / 1000)}</span>
                        <button aria-label="زوّد المرتجع" disabled={q >= left} onClick={() => setRetQty((v) => ({ ...v, [l.id]: Math.min(left, q + stepOf(l.sellBy)) }))} className="qty-btn w-[46px] h-[46px] shrink-0 rounded-full bg-accent text-white grid place-items-center disabled:opacity-40"><Plus size={18} /></button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="text-[20px] font-bold pt-7 pb-3">السبب</div>
              <div className="flex flex-wrap gap-3">
                {["الزبون غيّر رأيه", "عيب في الصنف", "اتحسب غلط", "جودة مش عاجباه"].map((r) => (
                  <button key={r} onClick={() => setRetReason(r)} aria-pressed={retReason === r}
                    className={`h-[52px] px-6 rounded-full font-bold text-[17px] ${retReason === r ? "bg-white text-accent" : "bg-white/10 text-white/85 hover:text-white"}`}>{r}</button>
                ))}
              </div>
              <div className="flex gap-1.5 p-1.5 rounded-[18px] bg-white/10 mt-6">
                {([["CASH", "رد كاش"], ["CARD", "رد فيزا"], ["WALLET", "رد محفظة"]] as const).map(([m, label]) => (
                  <button key={m} onClick={() => setRetMethod(m)} aria-pressed={retMethod === m}
                    className={`flex-1 min-w-0 px-1 h-[52px] rounded-[14px] text-[17px] sm:text-[18px] whitespace-nowrap ${retMethod === m ? "bg-white text-accent font-bold" : "text-white/85 font-semibold hover:text-white"}`}>{label}</button>
                ))}
              </div>
              <p className="pt-5 text-[18px] text-white/90">هيترد للزبون <b className="text-[22px]">{egp(retTotal)} ج</b> · الرد والمخزون والقيد لوحدهم</p>
              <button onClick={() => retTotal > roleCap(data.user.role, "returnTotalPiasters") ? setRetGate(true) : void submitReturn()} disabled={busy || retTotal <= 0}
                className="w-full h-[68px] mt-4 bg-white text-accent text-[22px] font-bold rounded-[18px] ds-press-dark disabled:opacity-45">
                {busy ? "بيسجّل…" : "تسجيل المرتجع"}
              </button>
            </>)}
          </div>
        ) : done !== null ? (
          <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-4 sm:px-6 2xl:px-8 pt-4 pb-8">
            <div className={`rounded-[24px] px-7 py-6 ${done.offline ? "bg-warnsoft text-warndeep" : "bg-successsoft text-successdeep"}`}>
              <div className="text-[24px] font-bold flex items-center gap-3">
                {done.offline ? <WifiOff size={26} /> : <Check size={28} />}
                {done.offline ? "اتحفظت أوفلاين" : "اتسجلت الفاتورة"}
              </div>
              <p className="mt-2.5 text-[17px] leading-relaxed opacity-80">
                {done.offline ? "حتى لو النت قطع، بتتزامن لوحدها أول ما يرجع." : `فاتورة ${ar(done.code ?? "")} · الإيصال مربوط بالفاتورة.`}
              </p>
            </div>
            {receipt && (
              <div className="pt-7">
                <div className="text-center">
                  <div className="text-[26px] font-bold">حلواني الملكة</div>
                  <p className="mt-2 text-grey text-[17px] leading-relaxed">{branch.name} · فاتورة {ar(receipt.code)}</p>
                </div>
                <div className="pt-5 space-y-1">
                  {receipt.lines.map((l, i) => (
                    <div key={i} className="flex items-center justify-between gap-4 py-3">
                      <div className="min-w-0">
                        <div className="text-[20px] font-bold">{l.name}</div>
                        <p className="mt-1.5 text-grey text-[17px] leading-relaxed">{l.qty}</p>
                      </div>
                      <b className="text-[20px] shrink-0">{egp(l.amount)} ج</b>
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 pt-5">
                  <div>
                    <div className="text-[20px] font-bold">الإجمالي</div>
                    <p className="mt-2 text-grey text-[17px] leading-relaxed">
                      المجموع {egp(receipt.subtotal)} ج{receipt.discount ? ` · خصم −${egp(receipt.discount)} ج` : ""}
                      {" · "}{receipt.payments.map((x) => `${methodLabel(x.method)} ${egp(x.amount)}`).join(" · ")}
                      {receipt.customerName ? ` · ${receipt.customerName} كسب ${ar(receipt.pointsEarned ?? 0)} نقطة` : ""}
                      {receipt.paid ? ` · المستلم ${egp(receipt.paid)} ج · الباقي ${egp(receipt.change)} ج` : ""}
                    </p>
                  </div>
                  <b className="text-[56px] font-bold leading-none shrink-0">{egp(receipt.total)} <span className="text-[20px] text-grey">ج</span></b>
                </div>
              </div>
            )}
            <div className="flex gap-3 pt-8">
              {receipt && (
                <button onClick={() => printReceipt(receipt)} className="flex-1 h-[64px] bg-white text-accent text-[20px] font-bold rounded-[18px] inline-flex items-center justify-center gap-2.5">
                  <Printer size={22} /> اطبع الإيصال
                </button>
              )}
              <button onClick={() => setDone(null)} className="flex-1 h-[64px] bg-white/10 text-[20px] font-bold rounded-[18px]">فاتورة جديدة</button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-4 sm:px-6 2xl:px-8 pt-4">
              {lines.length === 0 && (
                <div className="h-full flex flex-col gap-4 pb-2">
                  <div className="bg-white/10 rounded-[24px] px-7 py-7">
                    <div className="text-[22px] font-bold">ابدأ البيع</div>
                  </div>
                  {data.user.role !== "CASHIER" && <div className="grid grid-cols-2 gap-4">
                    <div className="bg-white/10 rounded-[24px] px-6 py-6">
                      <div className="text-[34px] font-bold leading-none">{ar(day?.invoices ?? 0)}</div>
                      <p className="mt-2.5 text-grey text-[16px]">فاتورة النهارده</p>
                    </div>
                    <div className="bg-white/10 rounded-[24px] px-6 py-6">
                      <div className="text-[34px] font-bold leading-none">{egp(day?.salesPiasters ?? 0)} <span className="text-[18px] text-grey">ج</span></div>
                      <p className="mt-2.5 text-grey text-[16px]">مبيعات النهارده</p>
                    </div>
                  </div>}
                  <div className="flex-1 bg-white/10 rounded-[24px] px-6 py-5 flex flex-col">
                    <div className="text-[19px] font-bold pb-2">{data.ops.bestSellers.length ? "الأكثر مبيعًا آخر ١٤ يوم" : "الأصناف"}</div>
                    {[...activeProducts].filter((x) => (x.stockByBranch[branchId] ?? 0) > 0).sort((a, b) => (bestRank.get(a.id) ?? 99) - (bestRank.get(b.id) ?? 99)).slice(0, 4).map((x) => (
                      <button key={x.id} onClick={() => add(x.id, x.sellBy)}
                        className="plain-btn flex-1 w-full flex items-center justify-between gap-3 py-3 text-start rounded-[14px] hover:bg-white/10 px-2 -mx-2">
                        <span className="min-w-0">
                          <span className="block text-[18px] font-bold leading-snug">{x.name}</span>
                          <span className="block mt-1 text-grey text-[16px]">{egp(x.pricePiasters)} ج/{unitLabel(x.sellBy)}</span>
                        </span>
                        <span className="shrink-0 w-[46px] h-[46px] rounded-full bg-accent text-onaccent grid place-items-center"><Plus size={20} strokeWidth={2.4} /></span>
                      </button>
                    ))}
                  </div>
                  {heldHere.length > 0 && (
                    <button onClick={() => setMode("held")} className="w-full bg-white/10 hover:bg-white/15 rounded-[24px] px-7 py-6 flex items-center justify-between gap-4 text-start">
                      <span className="text-[20px] font-bold">فواتير معلقة مستنية</span>
                      <b className="text-[28px] leading-none">{ar(heldHere.length)}</b>
                    </button>
                  )}
                </div>
              )}
              {heldId && lines.length > 0 && (
                <div className="facts on-dark mb-3.5">
                  <div className="fact"><span>دي فاتورة معلقة مسترجعة</span><b>هتتقفل مع البيع</b></div>
                </div>
              )}
              <div className="space-y-3.5 pb-2">
                {lines.map(({ p, qtyMilli }) => (
                  <div key={p.id} className="px-4 sm:px-5 py-3 bg-white/10 rounded-[22px]">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 text-[19px] font-bold leading-snug [overflow-wrap:normal]">{p.name}</div>
                      <b className="text-[22px] shrink-0 whitespace-nowrap leading-snug">{egp(Math.round((qtyMilli / 1000) * p.pricePiasters))} <span className="text-[16px] text-grey">ج</span></b>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-3">
                      <p className="text-grey text-[17px] leading-relaxed min-w-0">
                        {p.sellBy === "WEIGHT" ? `${ar(qtyMilli / 1000)} كجم` : qtyLabel(qtyMilli, p.sellBy)} · {egp(p.pricePiasters)} ج/{unitLabel(p.sellBy)}
                      </p>
                      <div className="flex items-center gap-1 shrink-0 rounded-full bg-white p-1">
                        <button aria-label="قلل" onClick={() => bump(p.id, p.sellBy, -1)} className="qty-btn w-[46px] h-[46px] shrink-0 rounded-full bg-accent text-white grid place-items-center"><Minus size={18} /></button>
                        <span className="min-w-[40px] px-0.5 text-center text-[17px] font-bold text-ink">{ar(qtyMilli / 1000)}</span>
                        <button aria-label="زوّد" onClick={() => bump(p.id, p.sellBy, 1)} className="qty-btn w-[46px] h-[46px] shrink-0 rounded-full bg-accent text-white grid place-items-center"><Plus size={18} /></button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              {lines.length > 0 && lines.length < 4 && (
                <div className="mt-4 bg-white/10 rounded-[24px] px-6 py-5">
                  <div className="text-[19px] font-bold pb-2">ضيف بسرعة</div>
                  {[...activeProducts].filter((x) => (x.stockByBranch[branchId] ?? 0) > 0 && !lines.some((l) => l.p.id === x.id)).sort((a, b) => (bestRank.get(a.id) ?? 99) - (bestRank.get(b.id) ?? 99)).slice(0, 2).map((x) => (
                    <button key={x.id} onClick={() => add(x.id, x.sellBy)}
                      className="plain-btn w-full flex items-center justify-between gap-3 py-2.5 text-start rounded-[14px] hover:bg-white/10 px-2 -mx-2">
                      <span className="min-w-0">
                        <span className="block text-[18px] font-bold leading-snug">{x.name}</span>
                        <span className="block mt-1 text-grey text-[16px]">{egp(x.pricePiasters)} ج/{unitLabel(x.sellBy)}</span>
                      </span>
                      <span className="shrink-0 w-[46px] h-[46px] rounded-full bg-accent text-onaccent grid place-items-center"><Plus size={20} strokeWidth={2.4} /></span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {lines.length > 0 && (
            <div className="shrink-0 px-4 sm:px-6 2xl:px-8 pb-6 pt-2 space-y-2.5">
              {/* العميل: نقاطه ورصيده باينين قبل الدفع، والاستبدال من هنا */}
              <div className="flex flex-wrap items-center gap-3 bg-white/10 rounded-[18px] px-4 py-3">
                <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}
                  aria-label="عميل الولاء"
                  className="flex-1 min-w-0 basis-full min-[520px]:basis-auto h-12 rounded-[14px] bg-white/10 px-3 text-[17px] font-bold outline-none [&>option]:text-ink">
                  <option value="">عميل عابر — من غير نقاط</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>{c.name} · {ar(c.phone)}</option>
                  ))}
                </select>
                {customer && (
                  <span className="text-[16px] font-semibold text-white/90">
                    نقاطه {ar(customer.points)} · رصيده {egp(creditBalance)} ج
                    {pointsToEarn > 0 ? ` · هيكسب ${ar(pointsToEarn)}` : ""}
                  </span>
                )}
                {customer && customer.points > 0 && (
                  <span className="flex flex-wrap items-center gap-2">
                    <input value={redeemPoints} onChange={(e) => setRedeemPoints(e.target.value)}
                      inputMode="numeric" placeholder="نقاط" aria-label="نقاط للاستبدال"
                      className="w-[76px] h-12 rounded-[14px] bg-white/10 outline-none text-center text-[17px] font-bold placeholder:text-white/40" />
                    <button disabled={redeemBusy} onClick={async () => {
                      if (redeemBusy) return;
                      const pts = Math.floor(Number(redeemPoints.replace(/[٠-٩]/g,
                        (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))));
                      if (!pts || pts <= 0) { notify("اكتب عدد نقاط للاستبدال", true); return; }
                      if (!redeemKeyRef.current) redeemKeyRef.current = crypto.randomUUID();
                      setRedeemBusy(true);
                      try {
                        const r = await loyaltyRedeemAction(customer.id, pts, redeemKeyRef.current);
                        if (!r.ok) { notify(r.error, true); return; }
                        redeemKeyRef.current = "";
                        notify(r.message ?? "اتستبدلت النقاط برصيد"); setRedeemPoints(""); refresh();
                      } finally { setRedeemBusy(false); }
                    }} className="h-12 px-4 rounded-[14px] bg-white text-accent font-bold text-[16px] disabled:opacity-45">
                      استبدل برصيد
                    </button>
                  </span>
                )}
              </div>
              {/* الخصم شريط واحد + علّق على الطرف */}
              <div className="flex flex-wrap gap-3 items-stretch">
                <div className="flex-1 min-w-0 basis-full min-[480px]:basis-[240px] flex items-center gap-1 p-1.5 rounded-[18px] bg-white/10" aria-label="خصم">
                  <span className="px-2 text-[19px] font-bold shrink-0 max-[479px]:hidden">٪</span>
                  {[0, 5, 10, 15].map((v) => (
                    <button key={v} onClick={() => { setDiscountPct(v); setDiscountText(""); }} aria-pressed={discountPct === v && !discountText}
                      className={`seg-btn flex-1 min-w-[44px] h-12 px-0.5 whitespace-nowrap rounded-[14px] text-[16px] sm:text-[17px] ${discountPct === v && !discountText ? "bg-white text-accent font-bold" : "text-white/85 font-semibold hover:text-white"}`}>
                      {`${ar(v)}٪`}
                    </button>
                  ))}
                  <input value={discountText}
                    onChange={(e) => { setDiscountText(e.target.value);
                      setDiscountPct(pctOk(e.target.value) ? Math.min(50, bpsOf(e.target.value) / 100) : 0); }}
                    inputMode="decimal" placeholder="٪…" aria-label="خصم بنسبة تانية"
                    aria-invalid={discountText !== "" && (!pctOk(discountText) || bpsOf(discountText) > 5000)}
                    className={`w-[56px] shrink-0 h-12 rounded-[14px] bg-white/10 outline-none text-center text-[17px] font-bold placeholder:text-white/40 ${discountText !== "" && (!pctOk(discountText) || bpsOf(discountText) > 5000) ? "ring-[3px] ring-danger" : ""}`} />
                </div>
                <button onClick={() => void hold()} disabled={!lines.length}
                  className="flex-1 min-[480px]:flex-none min-h-[52px] justify-center px-6 rounded-[18px] bg-white/10 font-bold text-[17px] inline-flex items-center gap-2 disabled:opacity-45 hover:bg-white/15">
                  <PauseCircle size={20} /> علّق
                </button>
              </div>
              {needsManager && (
                <label className="flex flex-wrap items-center gap-x-4 gap-y-1 bg-white/10 rounded-[18px] px-4 sm:px-6 min-h-[60px] py-2">
                  <span className="text-[17px] font-bold shrink-0">رقم المدير للخصم</span>
                  <input value={managerPin} onChange={(e) => setManagerPin(pinDigits(e.target.value))} type="password" inputMode="numeric" placeholder="••••••"
                    className="bg-transparent outline-none text-[20px] font-bold flex-1 min-w-[110px]" />
                  <span className="text-grey text-[16px] shrink-0">حدّك {ar(capPct)}٪</span>
                </label>
              )}

              {split ? (
                <div className="space-y-3">
                  {([["CASH", "كاش", "اللي دخل الدرج"], ["CARD", "فيزا", "على الماكينة"], ["WALLET", "محفظة", "تحويل"], ["CREDIT", "رصيد عميل", customer ? `رصيده ${egp(creditBalance)} ج` : "اختار عميل الأول"]] as const).map(([m, label, sub]) => (
                    <label key={m} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-white/10 rounded-[20px] px-4 sm:px-6 py-4">
                      <span>
                        <span className="block text-[20px] font-bold">{label}</span>
                        <span className="block mt-1.5 text-grey text-[17px] leading-relaxed">{sub}</span>
                      </span>
                      <span className="flex items-baseline gap-2 shrink-0">
                        <input value={splitAmts[m]} onChange={(e) => setSplitAmts((v) => ({ ...v, [m]: e.target.value }))} inputMode="numeric" placeholder="٠"
                          className="bg-transparent outline-none text-[28px] font-bold w-[96px] sm:w-[110px] text-end placeholder:text-white/35" />
                        <span className="text-grey text-[17px]">ج</span>
                      </span>
                    </label>
                  ))}
                  <p className={`text-[17px] font-semibold leading-relaxed ${splitSum === totalPiasters ? "text-white/90" : "text-danger"}`}>
                    الدفعات {egp(splitSum)} من {egp(totalPiasters)} ج{splitSum !== totalPiasters ? " — لازم يساووا الإجمالي" : " ✓ · الباقي بيتحسب من الكاش بس"}
                  </p>
                  <div className="grid grid-cols-1 min-[430px]:grid-cols-[minmax(0,1fr)_170px] gap-3 items-stretch">
                    <label className="flex items-center gap-2 bg-white/10 rounded-[18px] px-4 sm:px-6 h-[60px] min-w-0">
                      <span className="text-[17px] text-grey font-semibold shrink-0">المستلم كاش</span>
                      <input value={paid} onChange={(e) => setPaid(e.target.value)} inputMode="numeric" placeholder="٠"
                        className="bg-transparent outline-none text-[24px] font-bold flex-1 min-w-[44px] placeholder:text-white/35" />
                      <span className="text-grey shrink-0">ج</span>
                    </label>
                    <div className="bg-white/10 rounded-[18px] px-5 h-[60px] flex items-center justify-between gap-2">
                      <span className="block text-grey text-[16px] whitespace-nowrap">الباقي</span>
                      <b className={`block mt-1 text-[28px] font-bold leading-none ${paid !== "" && paidPiasters < (splitPayments.find((x) => x.method === "CASH")?.amountPiasters ?? 0) ? "text-danger" : "text-white"}`}>
                        {egp(Math.max(0, paidPiasters - (splitPayments.find((x) => x.method === "CASH")?.amountPiasters ?? 0)))} <span className="text-[17px] text-grey">ج</span>
                      </b>
                    </div>
                  </div>
                </div>
              ) : pay === "CASH" ? (
                <>
                  <div className="grid grid-cols-1 min-[430px]:grid-cols-[minmax(0,1fr)_170px] gap-3 items-stretch">
                    <label className="flex items-center gap-2 bg-white/10 rounded-[18px] px-4 sm:px-6 h-[60px] min-w-0">
                      <span className="text-[17px] text-grey font-semibold shrink-0">المستلم كاش</span>
                      <input value={paid} onChange={(e) => setPaid(e.target.value)} inputMode="numeric" placeholder="٠"
                        className="bg-transparent outline-none text-[24px] font-bold flex-1 min-w-[44px] placeholder:text-white/35" />
                      <span className="text-grey shrink-0">ج</span>
                    </label>
                    <div className="bg-white/10 rounded-[18px] px-5 h-[60px] flex items-center justify-between gap-2">
                      <span className="block text-grey text-[16px] whitespace-nowrap">الباقي</span>
                      <b className={`block mt-1 text-[28px] font-bold leading-none ${paid !== "" && paidPiasters < totalPiasters ? "text-danger" : "text-white"}`}>
                        {egp(Math.max(0, paidPiasters - totalPiasters))} <span className="text-[17px] text-grey">ج</span>
                      </b>
                    </div>
                  </div>
                </>
              ) : pay === "CREDIT" ? (
                <p className={`text-[17px] font-semibold leading-relaxed ${customer && creditBalance >= totalPiasters ? "text-white/90" : "text-danger"}`}>
                  {customer
                    ? `رصيد ${customer.name} ${egp(creditBalance)} ج — هيتخصم ${egp(totalPiasters)} ج ويبقى ${egp(Math.max(0, creditBalance - totalPiasters))} ج`
                    : "اختار العميل الأول عشان تدفع من رصيده"}
                </p>
              ) : null}

              {/* سطر هادي + إجمالي أبيض ضخم */}
              <div className="flex items-end justify-between gap-4 pt-1">
                <div className="min-w-0">
                  <div className="text-[20px] font-bold">الإجمالي</div>
                  <p className="mt-2 text-grey text-[17px] leading-relaxed">
                    المجموع {egp(subtotalPiasters)} ج{discountPiasters ? ` · خصم −${egp(discountPiasters)} ج` : ""}
                  </p>
                </div>
                <b className="text-[clamp(30px,8vw,52px)] lg:text-[clamp(40px,3vw,52px)] font-bold leading-none text-white shrink-0 text-end whitespace-nowrap">{egp(totalPiasters)} <span className="text-[20px] text-grey">ج</span></b>
              </div>

              {/* الدفع شريط واحد ملزق */}
              <div className="flex flex-wrap gap-1.5 p-1.5 rounded-[18px] bg-white/10">
                {([["CASH", "كاش"], ["CARD", "فيزا"], ["WALLET", "محفظة"], ["CREDIT", "رصيد"]] as const).map(([m, label]) => (
                  <button key={m} onClick={() => { setPay(m); setSplit(false); }} aria-pressed={!split && pay === m}
                    className={`seg-btn flex-1 basis-[30%] sm:basis-auto min-w-[44px] px-0.5 h-12 rounded-[14px] text-[16px] sm:text-[18px] whitespace-nowrap ${!split && pay === m ? "bg-white text-accent font-bold" : "text-white/85 font-semibold hover:text-white"}`}>{label}</button>
                ))}
                <button onClick={() => setSplit(true)} aria-pressed={split}
                  className={`seg-btn flex-1 basis-[30%] sm:basis-auto min-w-[44px] px-0.5 h-12 rounded-[14px] text-[16px] sm:text-[18px] whitespace-nowrap ${split ? "bg-white text-accent font-bold" : "text-white/85 font-semibold hover:text-white"}`}>مقسم</button>
              </div>
              <button onClick={() => void complete()}
                disabled={payDisabled}
                className="w-full h-16 bg-white text-accent text-[24px] font-bold rounded-[18px] ds-press-dark disabled:opacity-45">
                {busy ? "بيسجّل…" : "إتمام البيع"}
              </button>
            </div>
            )}
          </>
        )}
      </Panel>
      {/* تحت ١٠٢٤ الفاتورة تحت الأصناف: الإجمالي والدفع لازقين تحت، والفاتورة بضغطة */}
      <div className="fixed bottom-[78px] md:bottom-3 inset-x-2.5 md:end-2 md:start-auto md:w-[min(560px,calc(100vw-110px))] z-30 lg:hidden grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 rounded-[20px] bg-nightpanel text-white px-3.5 py-3 ds-elev-pop">
        <div className="min-w-0 flex-1">
          <div className="text-[16px] font-semibold text-white/75 truncate">الإجمالي{lines.length ? <span className="max-[520px]:hidden">{` · ${ar(lines.length)} صنف`}</span> : ""}</div>
          <b className="block text-[clamp(20px,6vw,24px)] font-bold leading-tight whitespace-nowrap truncate">{egp(totalPiasters)} <span className="text-[17px] text-white/70">ج</span></b>
        </div>
        <button onClick={() => document.getElementById("pos-invoice")?.scrollIntoView({ behavior: "smooth", block: "start" })}
          className="min-h-[52px] px-4 rounded-[16px] bg-white/12 font-bold text-[17px] shrink-0 whitespace-nowrap max-[480px]:hidden">الفاتورة</button>
        <button onClick={() => void complete()} disabled={payDisabled || mode !== "sale" || done !== null}
          className="min-h-[52px] px-4 rounded-[16px] bg-white text-accent font-bold text-[16px] sm:text-[17px] leading-tight text-center whitespace-nowrap shrink-0 disabled:opacity-45">
          {busy ? "بيسجّل…" : "إتمام البيع"}</button>
      </div>
  {retGate && <PinGate manager title="موافقة مدير على المرتجع" action="manager-approve"
      binding={{ entityId: retSaleId, payloadHash: managerApprovalHash("sale.return", {
        saleId: retSaleId, reason: retReason, refundMethod: retMethod,
        lines: Object.entries(retQty).filter(([, q]) => q > 0)
          .map(([saleLineId, qtyMilli]) => ({ saleLineId, qtyMilli }))
          .sort((x, y) => x.saleLineId.localeCompare(y.saleLineId) || x.qtyMilli - y.qtyMilli) }) }}
      onClose={() => setRetGate(false)}
      onToken={(tok) => { setRetGate(false); void submitReturn(tok); }} />}
    </div>
  );
}
