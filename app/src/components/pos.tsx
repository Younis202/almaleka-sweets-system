"use client";
/** الكاشير v4 — نفس تشريح v3، بيع حقيقي: خصم FEFO من قاعدة البيانات،
 *  وطابور أوفلاين في localStorage بمفاتيح عدم تكرار بيتمزامن لوحده. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus, Minus, Trash2, Check, WifiOff, RefreshCw, Printer, PauseCircle, Search, X } from "lucide-react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, qtyLabel, unitLabel, formatLocale } from "@/lib/format";
import { PinGate, useIdempotencyKey, PRODUCT_STRIP } from "./shared";
import { Empty, StatusBadge, Tabs } from "./ui";
import { bpsOf, moneyOkOrEmpty, pctOk, piastersOf, pinDigits } from "./money-input";
import { canonicalSaleText, dequeueSales, enqueueSale, managerApprovalHash, roleCap, sha256Hex, type QueuedSale } from "@/lib/domain/core";
import type { Notify } from "./use-action";
import { registerDeviceKeyAction, verifyManagerPinAction, saleReturnAction, holdInvoiceAction, recallInvoiceAction, cancelHeldAction, loyaltyRedeemAction, stockoutAction } from "@/app/actions";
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
/** كتابة مفاتيح كتير في transaction IndexedDB واحدة — الفاتورة
 *  وتقدم hash السلسلة بيتحفظوا معًا أو ما يتحفظوش، فكراش في النص
 *  ما يسيبش hash متقدم من غير فاتورة (سلسلة مقطوعة للأبد) ولا
 *  فاتورة من غير تقدم (فرع سلسلة). */
const idbPutMany = async (entries: [string, unknown][]) => { const db = await idb();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction("kv", "readwrite");
    const store = tx.objectStore("kv");
    for (const [k, v] of entries) store.put(v, k);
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
/** قفل توقيع عبر التابات (Web Locks لو متاح) + سلسلة وعود جوه التاب:
 *  تابين بيوقعوا في نفس اللحظة ما ياخدوش نفس prevHash ويعملوا فرع. */
function withSignLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const run = signChain.then(async () => {
    const locks = (navigator as Navigator & { locks?: { request: (n: string, f: () => Promise<T>) => Promise<T> } }).locks;
    return locks ? locks.request(`almaleka-sign:${userId}`, fn) : fn();
  });
  signChain = run.catch(() => undefined);
  return run;
}
export function signQueuedSale(sale: QueuedSale, userId: string): Promise<QueuedSale> {
  return withSignLock(userId, () => signQueuedSaleInner(sale, userId, false))
    .then((r) => r.signed);
}
/** توقيع + إدخال الطابور ذريًا: الفاتورة وlastHash في transaction
 *  IndexedDB واحدة، وlocalStorage مراية بعدها للتوافق/القراءة السريعة. */
export function signAndEnqueueSale(sale: QueuedSale, userId: string):
  Promise<{ signed: QueuedSale; queue: QueuedSale[] }> {
  return withSignLock(userId, () => signQueuedSaleInner(sale, userId, true));
}
async function signQueuedSaleInner(sale: QueuedSale, userId: string, enqueue: boolean):
  Promise<{ signed: QueuedSale; queue: QueuedSale[] }> {
  const { id, priv } = await deviceKey(userId);
  const prevHash = (await idbGet(`lastHash:${userId}`) as string | undefined) ?? "GENESIS";
  const withPrev = { ...sale, deviceKeyId: id, prevHash, queuedBy: sale.queuedBy ?? userId };
  const canonical = canonicalSaleText(withPrev);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, priv, new TextEncoder().encode(canonical));
  const signature = b64(sig);
  const hashBuf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical + "|" + signature));
  const queueHash = [...new Uint8Array(hashBuf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const signed = { ...withPrev, signature, queueHash };
  if (!enqueue) {
    await idbSet(`lastHash:${userId}`, queueHash);
    return { signed, queue: loadQueue() };
  }
  const current = await loadQueueMerged();
  const queue = enqueueSale(current, signed);
  await idbPutMany([["queue", queue], [`lastHash:${userId}`, queueHash]]);
  saveQueue(queue);
  return { signed, queue };
}

const QUEUE_KEY = "almaleka-offline-sales";
const loadQueue = (): QueuedSale[] => {
  try { return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]"); } catch { return []; }
};
const saveQueue = (q: QueuedSale[]) => localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
/** الطابور الرسمي في IndexedDB (ذري مع hash)، وlocalStorage مراية/
 *  إرث: الدمج بمفتاح عدم التكرار بيمنع ضياع فاتورة من أي مصدر. */
async function loadQueueMerged(): Promise<QueuedSale[]> {
  const fromIdb = await idbGet("queue").catch(() => undefined) as QueuedSale[] | undefined;
  const merged = new Map<string, QueuedSale>();
  for (const q of [...(Array.isArray(fromIdb) ? fromIdb : []), ...loadQueue()])
    if (q?.idempotencyKey && !merged.has(q.idempotencyKey)) merged.set(q.idempotencyKey, q);
  return [...merged.values()];
}
async function persistQueue(q: QueuedSale[]) {
  saveQueue(q);
  await idbSet("queue", q).catch(() => undefined);
}
/** ترتيب السلسلة (prevHash) مش ساعة الجهاز، لكل جهاز لوحده. */
export function orderQueueByChain(q: QueuedSale[]): QueuedSale[] {
  const byHash = new Map(q.filter((x) => x.queueHash).map((x) => [x.queueHash!, x]));
  const depth = (x: QueuedSale, seen = new Set<string>()): number => {
    const prev = x.prevHash ? byHash.get(x.prevHash) : undefined;
    if (!prev || prev === x || seen.has(x.queueHash ?? "")) return 0;
    seen.add(x.queueHash ?? "");
    return 1 + depth(prev, seen);
  };
  return q.map((x, i) => ({ x, i, d: depth(x) }))
    .sort((a, b) => String(a.x.deviceKeyId ?? "").localeCompare(String(b.x.deviceKeyId ?? ""))
      || a.d - b.d || a.i - b.i)
    .map((r) => r.x);
}
/** دفعات ≤٥٠ فاتورة و≤٤٠٠KB: طابور أكبر من حد الخادم (٢٠٠/٥١٢KB)
 *  كان بيترفض كله ويفضل مقفول للأبد — دلوقتي بيتقدم دفعة دفعة. */
export function syncBatches(q: QueuedSale[]): QueuedSale[][] {
  const batches: QueuedSale[][] = [];
  let cur: QueuedSale[] = [], bytes = 0;
  for (const sale of orderQueueByChain(q)) {
    const size = JSON.stringify(sale).length + 1;
    if (cur.length && (cur.length >= 50 || bytes + size > 400_000)) {
      batches.push(cur); cur = []; bytes = 0;
    }
    cur.push(sale); bytes += size;
  }
  if (cur.length) batches.push(cur);
  return batches;
}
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
  const [search, setSearch] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [highlightId, setHighlightId] = useState("");
  useEffect(() => {
    const apply = (kind?: string, id?: string) => {
      let k = kind, i = id;
      if (!i) { try { const h = JSON.parse(sessionStorage.getItem("almaleka-highlight") ?? "null");
        if (h && Date.now() - h.at < 120_000) { k = h.kind; i = h.id; } } catch {} }
      if (k !== "product" || !i) return;
      const p = data.products.find((x) => x.id === i); if (!p) return;
      setCat(p.category); setSearch(""); setHighlightId(i);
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
  const [markdownText, setMarkdownText] = useState("");
  const [markdownReason, setMarkdownReason] = useState("");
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
    const mine = (x: QueuedSale) => !x.queuedBy || x.queuedBy === data.user.id;
    if (!all.some(mine)) return;
    syncingRef.current = true;
    let synced = 0;
    const failed: { error?: string }[] = [];
    try {
      // دفعات ≤٥٠ بترتيب السلسلة: كل دفعة بتتشال من الطابور الطازة
      // قبل اللي بعدها، وفشل شبكة/حد معدل بيوقف الباقي لمحاولة جاية
      // بدل ما يرفض الطابور كله للأبد.
      for (const batch of syncBatches(all.filter(mine))) {
        let body: { ok?: boolean; results?: { idempotencyKey: string; ok: boolean; deadLetter?: boolean; error?: string }[] };
        try {
          const res = await fetch("/api/sync", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ sales: batch }),
          });
          body = await res.json();
          if (!body.ok || !Array.isArray(body.results)) break;
        } catch { break; /* لسه أوفلاين — الباقي مستني */ }
        const doneKeys = body.results
          .filter((r) => r.ok || r.deadLetter).map((r) => r.idempotencyKey);
        failed.push(...body.results.filter((r) => !r.ok));
        synced += doneKeys.length;
        // الطابور الطازة مش نسخة بداية المزامنة: فاتورة اتحفظت أوفلاين
        // أثناء المزامنة ما تتمسحش ولا اللي اتزامن يرجع من نسخة قديمة
        const left = await withSignLock(data.user.id, async () => {
          const l = dequeueSales(await loadQueueMerged(), doneKeys);
          await persistQueue(l);
          return l;
        });
        setQueue(left.filter(mine));
        // دفعة فيها فشل غير dead-letter (سلسلة/توقيع): اللي بعدها
        // مربوط بيها، فبنقف بدل ما نحوّل الباقي كله لمراجعة.
        if (body.results.some((r) => !r.ok && !r.deadLetter)) break;
      }
      if (synced) { notify(`اتزامنت ${ar(synced)} فاتورة أوفلاين`); refresh(); }
      if (failed.length) {
        notify(`في ${ar(failed.length)} فاتورة راحت مراجعة المدير: ${failed[0].error}`, true);
        if (/مفتاح|جهاز|توقيع/.test(String(failed[0].error ?? ""))) setKeyError(true);
      }
    } finally {
      syncingRef.current = false;
      if (syncAgainRef.current) { syncAgainRef.current = false;
        void syncQueue(await loadQueueMerged()); }
    }
  }, [notify, refresh, data.user.id]);

  useEffect(() => {
    void loadQueueMerged().then((q) => {
      setQueue(q.filter((x) => !x.queuedBy || x.queuedBy === data.user.id));
      if (navigator.onLine) void syncQueue(q);
    });
    void deviceKey(data.user.id).catch(() => undefined);
    setOnline(navigator.onLine);
    const on = () => { setOnline(true); void loadQueueMerged().then(syncQueue); };
    const off = () => setOnline(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, [syncQueue]);

  /* كل الأصناف ظاهرة بقسمها (الأكثر مبيعًا الأول جوه القسم)، والبحث
     بالاسم أو الكود بيصفّي فوق القسم المختار. الباركود شغال دايمًا. */
  const bestRank = new Map(data.ops.bestSellers.map((b, i) => [b.productId, i]));
  const q = search.trim().toLowerCase();
  const visible = activeProducts
    .filter((p) => (cat === "الكل" || p.category === cat)
      && (!q || p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q)
        || p.category.toLowerCase().includes(q)))
    .sort((a, b) => (bestRank.get(a.id) ?? 99) - (bestRank.get(b.id) ?? 99));
  const groups = (cat === "الكل" ? cats.slice(1) : [cat])
    .map((c) => ({ cat: c, items: visible.filter((p) => p.category === c) }))
    .filter((g) => g.items.length > 0);
  const lines = useMemo(
    () => Object.entries(cart)
      .map(([id, qtyMilli]) => ({ p: data.products.find((x) => x.id === id)!, qtyMilli }))
      .filter((l) => l.p && l.qtyMilli > 0),
    [cart, data.products],
  );
  const subtotalPiasters = lines.reduce((a, l) => a + Math.round((l.qtyMilli / 1000) * l.p.pricePiasters), 0);
  const discountBps = discountText ? bpsOf(discountText) : Math.round(discountPct * 100);
  const markdownBps = markdownText ? bpsOf(markdownText) : 0;
  const markdownPiasters = Math.round(subtotalPiasters * markdownBps / 10000);
  const discountPiasters = Math.round((subtotalPiasters - markdownPiasters) * discountBps / 10000);
  const totalPiasters = subtotalPiasters - markdownPiasters - discountPiasters;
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
      cashApplied ? Math.max(paidPiasters, cashApplied) : 0, discountBps, markdownBps, markdownReason,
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
      markdownBps: markdownBps || undefined,
      markdownReason: markdownBps ? markdownReason : undefined,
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
      let q: QueuedSale[];
      try {
        // توقيع وحفظ الفاتورة وتقدم السلسلة في خطوة ذرية واحدة
        q = (await signAndEnqueueSale(queueSale, data.user.id)).queue;
      } catch {
        notify("توقيع فاتورة الأوفلاين فشل — الفاتورة ما اتحفظتش، جرّب تاني أو استنى النت", true);
        return;
      }
      setQueue(q.filter((x) => !x.queuedBy || x.queuedBy === data.user.id));
      pendingSaleRef.current = null;
      setDone({ total: totalPiasters, offline: true });
      setReceipt({ ...receiptData, code: "أوفلاين" });
      setCart({}); setPaid(""); setDiscountPct(0); setDiscountText(""); setSplit(false); setPay("CASH"); setHeldId(null);
    } finally { release(); }
  };

  const methodLabel = (m: string) => formatLocale() === "en"
    ? m === "CASH" ? "Cash" : m === "CARD" ? "Card" : m === "CREDIT" ? "Customer balance" : "Wallet"
    : m === "CASH" ? "كاش" : m === "CARD" ? "فيزا" : m === "CREDIT" ? "رصيد عميل" : "محفظة";
  const printReceipt = (r: NonNullable<typeof receipt>) => {
    const en = formatLocale() === "en";
    const esc = (x: string) => x.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
    const cur = en ? "EGP" : "ج";
    const rows = r.lines.map((l) => `<tr><td>${esc(l.name)}<br><small>${esc(l.qty)}</small></td><td>${egp(l.amount)} ${cur}</td></tr>`).join("");
    const pays = r.payments.map((x) => `<tr><td>${methodLabel(x.method)}</td><td>${egp(x.amount)} ${cur}</td></tr>`).join("");
    // نافذة الطباعة مستند منفصل: بننقلها @font-face المضمّنة نفسها
    // (Inter للإنجليزي وPlex Arabic للعربي) فالإيصال ما يقعش على خط نظام.
    const faces: string[] = [];
    for (const sheet of document.styleSheets) {
      try {
        for (const rule of sheet.cssRules)
          if (rule instanceof CSSFontFaceRule && /Inter Variable|IBM Plex Sans Arabic/.test(rule.style.fontFamily))
            faces.push(rule.cssText);
      } catch { /* ورقة من أصل تاني — تتخطى */ }
    }
    const w = window.open("", "_blank", "width=360,height=640");
    if (!w) { notify("المتصفح منع نافذة الطباعة", true); return; }
    w.document.write(`<html dir="${en ? "ltr" : "rtl"}" lang="${en ? "en" : "ar"}"><head><title>${en ? "Receipt" : "إيصال"} ${esc(r.code)}</title><style>
      ${faces.join("\n")}
      @page{size:80mm auto;margin:4mm} body{font-family:${en ? '"Inter Variable","IBM Plex Sans Arabic"' : '"IBM Plex Sans Arabic","Inter Variable"'},sans-serif;font-variant-numeric:tabular-nums;width:72mm;margin:0 auto;color:#111827}
      h1{font-size:22px;text-align:center;margin:4px 0;color:#8B1A2F;letter-spacing:${en ? "-.02em" : "0"}} .c{text-align:center;color:#6B7280;font-size:13px}
      table{width:100%;border-collapse:collapse;font-size:15px} td{padding:5px 0;border-bottom:2px solid #E5E7EB} td:last-child{text-align:end;font-weight:700}
      .tot{font-size:20px;font-weight:800} small{color:#6B7280}</style></head><body>
      <h1>${en ? "Almaleka Sweets" : "حلواني الملكة"}</h1><p class="c">${esc(branch.name)} · ${ar(r.code)}<br>${new Date().toLocaleString(en ? "en-GB" : "ar-EG")}</p>
      <table>${rows}
      <tr><td>${en ? "Subtotal" : "المجموع"}</td><td>${egp(r.subtotal)} ${cur}</td></tr>
      ${r.discount ? `<tr><td>${en ? "Discount" : "خصم"}</td><td>−${egp(r.discount)} ${cur}</td></tr>` : ""}
      <tr class="tot"><td>${en ? "Total" : "الإجمالي"}</td><td>${egp(r.total)} ${cur}</td></tr>${pays}
      ${r.paid ? `<tr><td>${en ? "Cash received" : "المستلم كاش"}</td><td>${egp(r.paid)} ${cur}</td></tr><tr><td>${en ? "Change" : "الباقي"}</td><td>${egp(r.change)} ${cur}</td></tr>` : ""}
      ${r.customerName ? `<tr><td>${en ? "Customer" : "العميل"}</td><td>${esc(r.customerName)}</td></tr><tr><td>${en ? "Points earned" : "نقاط اتكسبت"}</td><td>${ar(r.pointsEarned ?? 0)}</td></tr>` : ""}
      </table><p class="c">${en ? "Thank you — Almaleka" : "نورتونا — الملكة"}</p>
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
    } else if (a.type === "markdown" && a.pct != null) {
      if (!Object.keys(cartRef.current).length) { notify("الفاتورة فاضية — ضيف صنف الأول وبعدين التخفيض", true); return; }
      setMarkdownText(String(a.pct)); setMarkdownReason(a.reason ?? "");
      notify(`اتحط تخفيض آخر يوم ${ar(a.pct)}٪ — الإتمام من الشاشة`);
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
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,65fr)_minmax(0,35fr)] gap-4 items-start pb-28 lg:pb-0">
      {/* ===== الأصناف: بحث ظاهر فوق، وكل صنف بقسمه، والدوسة على الكارت تضيف ===== */}
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <label className="relative flex-1 min-w-[220px]">
            <Search size={18} className="absolute start-3 top-1/2 -translate-y-1/2 text-grey pointer-events-none" />
            <input value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder="دوّر بالاسم أو الكود"
              aria-label="بحث في الأصناف" className="w-full !py-2.5 ps-12 !rounded-xl !text-lg !bg-panel border border-hairline shadow-[var(--shadow-card)]" />
          </label>
          <StatusBadge tone={shift ? "success" : "warn"}>
            {shift ? (data.user.role === "CASHIER" ? "الوردية مفتوحة"
              : `الوردية مفتوحة · الدرج ${egp((day?.cashPiasters ?? 0) + (shift?.openingCashPiasters ?? 0))} ج`)
              : "مفيش وردية مفتوحة"}
          </StatusBadge>
          {data.user.role === "CASHIER" ? (
            <button onClick={() => { setMode("held"); setSheetOpen(true); }} className="btn btn-ghost btn-sm">
              معلقة {ar(heldHere.length)}
            </button>
          ) : (<>
            <StatusBadge>فواتير اليوم {ar(day?.invoices ?? 0)}</StatusBadge>
            <StatusBadge>مبيعات اليوم {egp(day?.salesPiasters ?? 0)} ج</StatusBadge>
          </>)}
          {queue.length > 0 && (
            <StatusBadge tone="warn">{ar(queue.length)} مستنية مزامنة</StatusBadge>)}
        </div>
        <Tabs value={cat} onChange={setCat}
          options={cats.map((c) => ({ value: c, label: c }))} />
        {groups.length === 0 ? (
          <Empty>{q ? "مفيش صنف بالاسم أو الكود ده." : "مفيش أصناف في القسم ده."}</Empty>
        ) : groups.map((g) => (
          <div key={g.cat} className="mt-3">
            {cat === "الكل" && <h2 className="mb-3">{g.cat}</h2>}
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
              {g.items.map((p) => {
                const stock = p.stockByBranch[branchId] ?? 0;
                const low = stock < p.minStockQtyMilli;
                const out = stock <= 0;
                return (
                  <button key={p.id} id={`pos-product-${p.id}`}
                    onClick={() => {
                      if (out) {
                        void stockoutAction({ branchId, productId: p.id, qtyMilli: p.sellBy === "WEIGHT" ? 1000 : 1000,
                          idempotencyKey: crypto.randomUUID() })
                          .then((r) => notify(r.ok ? (r.message ?? "اتسجل النفاد") : r.error, !r.ok));
                        return;
                      }
                      add(p.id, p.sellBy);
                    }} disabled={mode !== "sale"} title={(mode !== "sale") ? "كمّل البيانات المطلوبة الأول" : undefined}
                    aria-label={out ? `سجّل نفاد ${p.name}` : `ضيف ${p.name}`}
                    className={`card relative overflow-hidden p-3 text-start flex flex-col gap-1.5 h-28 active:translate-y-px ${highlightId === p.id || cart[p.id] ? "ring-2 ring-accent" : ""}`}>
                    <span className="flex items-start justify-between gap-2">
                      <span className={`text-sm font-bold leading-snug min-w-0 ${out ? "text-grey" : ""}`}>{p.name}</span>
                      <span className="text-sm font-extrabold whitespace-nowrap shrink-0">{egp(p.pricePiasters)} ج <span className="text-grey font-medium">/ {unitLabel(p.sellBy)}</span></span>
                    </span>
                    <span className="flex items-center justify-between gap-2 text-[13px] text-grey font-medium">
                      <span className="truncate">{p.category}</span>
                      {p.nearestExpiryByBranch[branchId]
                        ? <span className={new Date(p.nearestExpiryByBranch[branchId] as string).getTime() <= Date.now() ? "text-danger font-bold whitespace-nowrap" : "whitespace-nowrap"}>
                            {new Date(p.nearestExpiryByBranch[branchId] as string).getTime() <= Date.now()
                              ? "فيه منتهي — اعزله"
                              : `أقرب صلاحية ${new Date(p.nearestExpiryByBranch[branchId] as string).toLocaleDateString("ar-EG", { day: "numeric", month: "long" })}`}
                          </span>
                        : <span className="truncate">{p.tareGrams ? `تارة ${ar(p.tareGrams)} جم` : ""}</span>}
                    </span>
                    <span className="mt-auto flex flex-wrap gap-1.5">
                      {out
                        ? <StatusBadge tone="danger">خلص — دوس تسجيل نفاد</StatusBadge>
                        : <StatusBadge tone={low ? "warn" : "muted"}>
                            باقي {qtyLabel(stock, p.sellBy)}
                          </StatusBadge>}
                      {cart[p.id] ? (
                        <StatusBadge tone="accent">في الفاتورة {qtyLabel(cart[p.id], p.sellBy)}</StatusBadge>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* ===== الفاتورة: ثابتة جنب الأصناف على ديسكتوب، وbottom sheet على موبايل ===== */}
      {sheetOpen && (
        <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" aria-hidden
          onClick={() => setSheetOpen(false)} />
      )}
      <section id="pos-invoice"
        className={`card flex flex-col min-h-0 lg:sticky lg:top-4 lg:h-[calc(100dvh-108px)] lg:max-h-[calc(100dvh-108px)] lg:overflow-y-auto scroll-thin max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-40 max-lg:max-h-[88dvh] max-lg:overflow-y-auto max-lg:rounded-b-none sheet-in ${sheetOpen ? "" : "max-lg:hidden"}`}>
        <div className="flex items-center justify-between gap-2 px-4 sm:px-5 pt-4 shrink-0">
          <Tabs<"sale" | "held" | "return"> value={mode} onChange={setMode} options={[
            { value: "sale", label: "فاتورة" },
            { value: "held", label: heldHere.length ? `معلقة (${ar(heldHere.length)})` : "معلقة" },
            { value: "return", label: "مرتجع" },
          ]} />
          <button onClick={() => setSheetOpen(false)} aria-label="اقفل الفاتورة"
            className="btn btn-quiet btn-sm !px-2 lg:hidden shrink-0"><X size={20} /></button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 sm:px-5 pt-3.5 pb-1 shrink-0">
          <h2>{mode === "held" ? "فواتير معلقة" : mode === "return" ? "مرتجع" : "فاتورة جديدة"}</h2>
          <span className="flex flex-wrap items-center gap-2 sm:gap-3">
            {!online && <StatusBadge tone="danger"><WifiOff size={16} /> أوفلاين</StatusBadge>}
            {queue.length > 0 && (
              <button onClick={() => void syncQueue(queue)} className="btn btn-ghost btn-sm">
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
              }} className="btn btn-danger btn-sm">
                إصلاح مفتاح الأوفلاين
              </button>
            )}
            <StatusBadge>{branch.name}</StatusBadge>
          </span>
        </div>

        {mode === "held" ? (
          <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-4 sm:px-5 pt-3 pb-6 space-y-4">
            {heldHere.length === 0 && (
              <Empty>مفيش فواتير معلقة — التعليق من زرار «علّق» في الفاتورة.</Empty>
            )}
            {heldHere.map((h) => (
              <div key={h.id} className="bg-panel2 rounded-lg px-5 py-4 flex flex-wrap items-center gap-3">
                <div className="flex-1 min-w-0">
                  <div data-no-i18n className="text-2xl font-bold">{h.label}</div>
                  <p className="mt-2 text-grey text-base leading-relaxed">
                    {ar(h.items)} صنف · {new Date(h.createdAt).toLocaleTimeString(formatLocale() === "en" ? "en-GB" : "ar-EG", { hour: "numeric", minute: "2-digit" })}{h.discountBps ? ` · خصم ${ar(h.discountBps / 100)}٪` : ""}
                  </p>
                </div>
                <button onClick={() => void recall(h.id)} className="btn btn-primary shrink-0">كمّلها</button>
                <button onClick={async () => { const r = await cancelHeldAction(h.id); if (r.ok) { notify(r.message ?? "اتلغت"); refresh(); } else notify(r.error, true); }}
                  className="btn btn-danger !px-3 shrink-0" aria-label="إلغاء المعلقة"><Trash2 size={22} /></button>
              </div>
            ))}
            </div>
        ) : mode === "return" ? (
          <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-4 sm:px-5 pt-3 pb-6">
            {!retSale ? (<>
              
              <div className="space-y-2.5">
                {data.recentSales.filter((x) => x.branchId === branchId).map((x) => (
                  <button key={x.id} onClick={() => { setRetSaleId(x.id); setRetQty({}); setRetMethod(x.payments[0]?.method ?? "CASH"); }}
                    className="w-full text-start rounded-lg px-5 py-4 flex items-center justify-between gap-3 bg-panel2 hover:bg-peachsoft">
                    <span className="min-w-0">
                      <span className="block text-2xl font-bold">فاتورة {ar(x.code)} · {egp(x.totalPiasters)} ج</span>
                      <span className="block mt-2 text-base leading-relaxed text-grey">
                        {new Date(x.createdAt).toLocaleString(formatLocale() === "en" ? "en-GB" : "ar-EG", { day: "numeric", month: "numeric", hour: "numeric", minute: "2-digit" })} · {methodLabel(x.payments[0]?.method ?? "CASH")}
                      </span>
                    </span>
                    <span className="badge shrink-0">اختار</span>
                  </button>
                ))}
                {data.recentSales.filter((x) => x.branchId === branchId).length === 0 && (
                  <p className="text-grey text-lg leading-relaxed">مفيش فواتير حديثة في الفرع ده لسه.</p>
                )}
              </div>
            </>) : (<>
              <button onClick={() => setRetSaleId("")} className="btn btn-ghost btn-sm">‹ فاتورة تانية</button>
              <div className="flex items-end justify-between gap-4 pt-5 pb-5">
                <div>
                  <div className="text-2xl font-bold">فاتورة {ar(retSale.code)}</div>
                  <p className="mt-2 text-grey text-base leading-relaxed">يرجع قد إيه من كل صنف؟</p>
                </div>
                <b className="text-3xl font-bold leading-none">{egp(retSale.totalPiasters)} <span className="text-lg text-grey">ج</span></b>
              </div>
              <div className="space-y-2.5">
                {retSale.lines.map((l) => {
                  const left = l.qtyMilli - l.returnedQtyMilli;
                  const q = retQty[l.id] ?? 0;
                  return (
                    <div key={l.id} className="flex flex-wrap items-center gap-3 bg-panel2 rounded-lg px-4 py-3.5">
                      <div className="flex-1 min-w-0">
                        <div className="text-xl font-bold">{l.productName}</div>
                        <p className="mt-2 text-grey text-base leading-relaxed">اتشرى {qtyLabel(l.qtyMilli, l.sellBy)}{l.returnedQtyMilli ? ` · رجع قبل كده ${qtyLabel(l.returnedQtyMilli, l.sellBy)}` : ""}</p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0 rounded-lg bg-panel border border-hairline p-1">
                        <button aria-label="قلل المرتجع" disabled={q <= 0} title={(q <= 0) ? "كمّل البيانات المطلوبة الأول" : undefined} onClick={() => setRetQty((v) => ({ ...v, [l.id]: Math.max(0, q - stepOf(l.sellBy)) }))} className="qty-btn w-[42px] h-[42px] shrink-0 rounded-lg bg-panel2 text-ink grid place-items-center"><Minus size={18} /></button>
                        <span className="min-w-[48px] px-1 text-center text-base font-bold text-ink">{ar(q / 1000)}</span>
                        <button aria-label="زوّد المرتجع" disabled={q >= left} title={(q >= left) ? "كمّل البيانات المطلوبة الأول" : undefined} onClick={() => setRetQty((v) => ({ ...v, [l.id]: Math.min(left, q + stepOf(l.sellBy)) }))} className="qty-btn w-[42px] h-[42px] shrink-0 rounded-lg bg-panel2 text-ink grid place-items-center"><Plus size={18} /></button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="text-xl font-bold pt-7 pb-3">السبب</div>
              <div className="flex flex-wrap gap-3">
                {["الزبون غيّر رأيه", "عيب في الصنف", "اتحسب غلط", "جودة مش عاجباه"].map((r) => (
                  <button key={r} onClick={() => setRetReason(r)} aria-pressed={retReason === r}
                    className={`h-[52px] px-6 rounded-lg font-bold text-base ${retReason === r ? "bg-accent text-onaccent" : "bg-panel2 text-grey hover:text-ink"}`}>{r}</button>
                ))}
              </div>
              <div className="flex gap-1.5 p-1.5 rounded-lg bg-panel2 mt-6">
                {([["CASH", "رد كاش"], ["CARD", "رد فيزا"], ["WALLET", "رد محفظة"]] as const).map(([m, label]) => (
                  <button key={m} onClick={() => setRetMethod(m)} aria-pressed={retMethod === m}
                    className={`flex-1 min-w-0 px-1 h-[52px] rounded-lg text-base sm:text-lg whitespace-nowrap ${retMethod === m ? "bg-accent text-onaccent font-bold" : "text-grey font-semibold hover:text-ink"}`}>{label}</button>
                ))}
              </div>
              <p className="pt-5 text-lg text-ink">هيترد للزبون <b className="text-2xl">{egp(retTotal)} ج</b></p>
              <button onClick={() => retTotal > roleCap(data.user.role, "returnTotalPiasters") ? setRetGate(true) : void submitReturn()} disabled={busy || retTotal <= 0} title={(busy || retTotal <= 0) ? "كمّل البيانات المطلوبة الأول" : undefined}
                className="btn btn-primary w-full !min-h-[56px] text-xl mt-4">
                {busy ? "بيسجّل…" : "تسجيل المرتجع"}
              </button>
            </>)}
          </div>
        ) : done !== null ? (
          <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-4 sm:px-5 pt-3 pb-6">
            <div className={`rounded-lg px-7 py-6 ${done.offline ? "bg-warnsoft text-warndeep" : "bg-successsoft text-successdeep"}`}>
              <div className="text-2xl font-bold flex items-center gap-3">
                {done.offline ? <WifiOff size={26} /> : <Check size={28} />}
                {done.offline ? "اتحفظت أوفلاين" : "اتسجلت الفاتورة"}
              </div>
              <p className="mt-2.5 text-base leading-relaxed opacity-80">
                {done.offline ? "حتى لو النت قطع، بتتزامن لوحدها أول ما يرجع." : `فاتورة ${ar(done.code ?? "")} · الإيصال مربوط بالفاتورة.`}
              </p>
            </div>
            {receipt && (
              <div className="pt-7">
                <div className="text-center">
                  <div className="text-2xl font-bold">حلواني الملكة</div>
                  <p className="mt-2 text-grey text-base leading-relaxed">{branch.name} · فاتورة {ar(receipt.code)}</p>
                </div>
                <div className="pt-5 space-y-1">
                  {receipt.lines.map((l, i) => (
                    <div key={i} className="flex items-center justify-between gap-4 py-3">
                      <div className="min-w-0">
                        <div className="text-xl font-bold">{l.name}</div>
                        <p className="mt-1.5 text-grey text-base leading-relaxed">{l.qty}</p>
                      </div>
                      <b className="text-xl shrink-0">{egp(l.amount)} ج</b>
                    </div>
                  ))}
                </div>
                <div className="facts mt-5">
                  <div className="fact"><span>المجموع</span><b>{egp(receipt.subtotal)} ج</b></div>
                  {receipt.discount ? <div className="fact"><span>خصم</span><b>−{egp(receipt.discount)} ج</b></div> : null}
                  {receipt.payments.map((x) => (
                    <div className="fact" key={x.method}><span>{methodLabel(x.method)}</span><b>{egp(x.amount)} ج</b></div>
                  ))}
                  {receipt.paid ? <>
                    <div className="fact"><span>المستلم كاش</span><b>{egp(receipt.paid)} ج</b></div>
                    <div className="fact"><span>الباقي</span><b>{egp(receipt.change)} ج</b></div>
                  </> : null}
                  {receipt.customerName ? (
                    <div className="fact"><span>{receipt.customerName}</span><b>كسب {ar(receipt.pointsEarned ?? 0)} نقطة</b></div>
                  ) : null}
                  <div className="fact"><span>الإجمالي</span><b>{egp(receipt.total)} ج</b></div>
                </div>
              </div>
            )}
            <div className="flex gap-3 pt-8">
              {receipt && (
                <button onClick={() => printReceipt(receipt)} className="btn btn-primary btn-lg flex-1">
                  <Printer size={22} /> اطبع الإيصال
                </button>
              )}
              <button onClick={() => { setDone(null); setSheetOpen(false); }} className="btn btn-ghost btn-lg flex-1">فاتورة جديدة</button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-4 sm:px-5 pt-3">
              {lines.length === 0 && (
                <div className="flex flex-col gap-3 pb-2 min-h-full justify-center">
                  <Empty>الفاتورة فاضية — دوس على صنف عشان تضيفه.</Empty>
                  {heldHere.length > 0 && (
                    <button onClick={() => setMode("held")} className="btn btn-ghost w-full !justify-between !min-h-[52px]">
                      <span>فواتير معلقة مستنية</span>
                      <b className="text-xl">{ar(heldHere.length)}</b>
                    </button>
                  )}
                </div>
              )}
              {heldId && lines.length > 0 && (
                <div className="mb-3.5">
                  <StatusBadge tone="info">فاتورة معلقة مسترجعة — هتتقفل مع البيع</StatusBadge>
                </div>
              )}
              <div className="space-y-2.5 pb-2">
                {lines.map(({ p, qtyMilli }) => (
                  <div key={p.id} className="px-4 py-2.5 bg-panel2 rounded-lg">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 text-lg font-bold leading-snug [overflow-wrap:normal]">{p.name}</div>
                      <b className="text-2xl shrink-0 whitespace-nowrap leading-snug">{egp(Math.round((qtyMilli / 1000) * p.pricePiasters))} <span className="text-base text-grey">ج</span></b>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-3">
                      <p className="text-grey text-base leading-relaxed min-w-0">
                        {p.sellBy === "WEIGHT" ? `${ar(qtyMilli / 1000)} كجم` : qtyLabel(qtyMilli, p.sellBy)} · {egp(p.pricePiasters)} ج/{unitLabel(p.sellBy)}
                      </p>
                      <div className="flex items-center gap-1 shrink-0 rounded-lg bg-panel border border-hairline p-1">
                        <button aria-label="قلل" onClick={() => bump(p.id, p.sellBy, -1)} className="qty-btn w-[42px] h-[42px] shrink-0 rounded-lg bg-panel2 text-ink grid place-items-center"><Minus size={18} /></button>
                        <span className="min-w-[40px] px-0.5 text-center text-base font-bold text-ink">{ar(qtyMilli / 1000)}</span>
                        <button aria-label="زوّد" onClick={() => bump(p.id, p.sellBy, 1)} className="qty-btn w-[42px] h-[42px] shrink-0 rounded-lg bg-panel2 text-ink grid place-items-center"><Plus size={18} /></button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {lines.length > 0 && (
            <div className="shrink-0 px-4 sm:px-5 pb-5 pt-2 space-y-2.5">
              {/* العميل: نقاطه ورصيده باينين قبل الدفع، والاستبدال من هنا */}
              <div className="flex flex-wrap items-center gap-3 bg-panel2 rounded-lg px-4 py-3">
                <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}
                  aria-label="عميل الولاء"
                  className="flex-1 min-w-0 basis-full min-[520px]:basis-auto !min-h-[48px] bg-panel">
                  <option value="">عميل عابر — من غير نقاط</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>{c.name} · {ar(c.phone)}</option>
                  ))}
                </select>
                {customer && (<>
                  <StatusBadge>نقاطه {ar(customer.points)}</StatusBadge>
                  <StatusBadge>رصيده {egp(creditBalance)} ج</StatusBadge>
                  {pointsToEarn > 0 && <StatusBadge tone="success">هيكسب {ar(pointsToEarn)} نقطة</StatusBadge>}
                </>)}
                {customer && customer.points > 0 && (
                  <span className="flex flex-wrap items-center gap-2">
                    <input value={redeemPoints} onChange={(e) => setRedeemPoints(e.target.value)}
                      inputMode="numeric" placeholder="نقاط" aria-label="نقاط للاستبدال"
                      className="w-[76px] !min-h-[48px] bg-panel text-center font-bold" />
                    <button disabled={redeemBusy} title={(redeemBusy) ? "بيتنفذ دلوقتي" : undefined} onClick={async () => {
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
                    }} className="btn btn-ghost">
                      استبدل برصيد
                    </button>
                  </span>
                )}
              </div>
              {/* الخصم شريط واحد + علّق على الطرف */}
              <div className="flex flex-wrap gap-3 items-stretch">
                <div className="flex-1 min-w-0 basis-full min-[480px]:basis-[240px] flex items-center gap-1 p-1.5 rounded-lg bg-panel2" aria-label="خصم">
                  <span className="px-2 text-lg font-bold shrink-0 max-[479px]:hidden">٪</span>
                  {[0, 5, 10, 15].map((v) => (
                    <button key={v} onClick={() => { setDiscountPct(v); setDiscountText(""); }} aria-pressed={discountPct === v && !discountText}
                      className={`seg-btn flex-1 min-w-[44px] h-12 px-0.5 whitespace-nowrap rounded-lg text-base sm:text-base ${discountPct === v && !discountText ? "bg-accent text-onaccent font-bold" : "text-grey font-semibold hover:text-ink"}`}>
                      {`${ar(v)}٪`}
                    </button>
                  ))}
                  <input value={discountText}
                    onChange={(e) => { setDiscountText(e.target.value);
                      setDiscountPct(pctOk(e.target.value) ? Math.min(50, bpsOf(e.target.value) / 100) : 0); }}
                    inputMode="decimal" placeholder="٪…" aria-label="خصم بنسبة تانية"
                    aria-invalid={discountText !== "" && (!pctOk(discountText) || bpsOf(discountText) > 5000)}
                    className={`w-[64px] shrink-0 !min-h-[48px] bg-panel text-center font-bold ${discountText !== "" && (!pctOk(discountText) || bpsOf(discountText) > 5000) ? "!border-danger" : ""}`} />
                </div>
                <button onClick={() => void hold()} disabled={!lines.length} title={(!lines.length) ? "كمّل البيانات المطلوبة الأول" : undefined}
                  className="btn btn-ghost flex-1 min-[480px]:flex-none !min-h-[52px]">
                  <PauseCircle size={20} /> علّق
                </button>
              </div>
              <div className="flex flex-wrap gap-2 items-center">
                <input value={markdownText} onChange={(e) => setMarkdownText(e.target.value)}
                  inputMode="decimal" placeholder="تخفيض آخر يوم ٪" aria-label="تخفيض آخر يوم بالنسبة"
                  className="w-36 !min-h-11 bg-panel2 text-center font-bold" />
                <input value={markdownReason} onChange={(e) => setMarkdownReason(e.target.value)}
                  placeholder="سبب التخفيض" aria-label="سبب تخفيض آخر يوم"
                  className="flex-1 min-w-40 !min-h-11 bg-panel2 px-3" />
                {markdownBps > 0 && <span className="text-sm font-bold">
                  تخفيض {egp(markdownPiasters)} ج بقاعدة المالك</span>}
              </div>
              {needsManager && (
                <label className="flex flex-wrap items-center gap-x-4 gap-y-1 bg-panel2 rounded-lg px-4 sm:px-6 min-h-[60px] py-2">
                  <span className="text-base font-bold shrink-0">رقم المدير للخصم</span>
                  <input value={managerPin} onChange={(e) => setManagerPin(pinDigits(e.target.value))} type="password" inputMode="numeric" placeholder="••••••"
                    className="bg-transparent outline-none text-xl font-bold flex-1 min-w-[110px]" />
                  <span className="text-grey text-base shrink-0">حدّك {ar(capPct)}٪</span>
                </label>
              )}

              {split ? (
                <div className="space-y-3">
                  {([["CASH", "كاش", "اللي دخل الدرج"], ["CARD", "فيزا", "على الماكينة"], ["WALLET", "محفظة", "تحويل"], ["CREDIT", "رصيد عميل", customer ? `رصيده ${egp(creditBalance)} ج` : "اختار عميل الأول"]] as const).map(([m, label, sub]) => (
                    <label key={m} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-panel2 rounded-lg px-4 sm:px-6 py-4">
                      <span>
                        <span className="block text-xl font-bold">{label}</span>
                        <span className="block mt-1.5 text-grey text-base leading-relaxed">{sub}</span>
                      </span>
                      <span className="flex items-baseline gap-2 shrink-0">
                        <input value={splitAmts[m]} onChange={(e) => setSplitAmts((v) => ({ ...v, [m]: e.target.value }))} inputMode="numeric" placeholder="٠"
                          className="bg-transparent outline-none text-3xl font-bold w-[96px] sm:w-[110px] text-end placeholder:text-grey" />
                        <span className="text-grey text-base">ج</span>
                      </span>
                    </label>
                  ))}
                  <p className={`text-base font-semibold leading-relaxed ${splitSum === totalPiasters ? "text-ink" : "text-danger"}`}>
                    الدفعات {egp(splitSum)} من {egp(totalPiasters)} ج{splitSum !== totalPiasters ? " — لازم يساووا الإجمالي" : " ✓ · الباقي بيتحسب من الكاش بس"}
                  </p>
                  <div className="grid grid-cols-1 min-[430px]:grid-cols-[minmax(0,1fr)_170px] gap-3 items-stretch">
                    <label className="flex items-center gap-2 bg-panel2 rounded-lg px-4 sm:px-6 h-[60px] min-w-0">
                      <span className="text-base text-grey font-semibold shrink-0">المستلم كاش</span>
                      <input value={paid} onChange={(e) => setPaid(e.target.value)} inputMode="numeric" placeholder="٠"
                        className="bg-transparent outline-none text-2xl font-bold flex-1 min-w-[44px] placeholder:text-grey" />
                      <span className="text-grey shrink-0">ج</span>
                    </label>
                    <div className="bg-panel2 rounded-lg px-5 h-[60px] flex items-center justify-between gap-2">
                      <span className="block text-grey text-base whitespace-nowrap">الباقي</span>
                      <b className={`block mt-1 text-3xl font-bold leading-none ${paid !== "" && paidPiasters < (splitPayments.find((x) => x.method === "CASH")?.amountPiasters ?? 0) ? "text-danger" : ""}`}>
                        {egp(Math.max(0, paidPiasters - (splitPayments.find((x) => x.method === "CASH")?.amountPiasters ?? 0)))} <span className="text-base text-grey">ج</span>
                      </b>
                    </div>
                  </div>
                </div>
              ) : pay === "CASH" ? (
                <>
                  <div className="grid grid-cols-1 min-[430px]:grid-cols-[minmax(0,1fr)_170px] gap-3 items-stretch">
                    <label className="flex items-center gap-2 bg-panel2 rounded-lg px-4 sm:px-6 h-[60px] min-w-0">
                      <span className="text-base text-grey font-semibold shrink-0">المستلم كاش</span>
                      <input value={paid} onChange={(e) => setPaid(e.target.value)} inputMode="numeric" placeholder="٠"
                        className="bg-transparent outline-none text-2xl font-bold flex-1 min-w-[44px] placeholder:text-grey" />
                      <span className="text-grey shrink-0">ج</span>
                    </label>
                    <div className="bg-panel2 rounded-lg px-5 h-[60px] flex items-center justify-between gap-2">
                      <span className="block text-grey text-base whitespace-nowrap">الباقي</span>
                      <b className={`block mt-1 text-3xl font-bold leading-none ${paid !== "" && paidPiasters < totalPiasters ? "text-danger" : ""}`}>
                        {egp(Math.max(0, paidPiasters - totalPiasters))} <span className="text-base text-grey">ج</span>
                      </b>
                    </div>
                  </div>
                </>
              ) : pay === "CREDIT" ? (
                customer ? (
                  <div className="facts">
                    <div className="fact"><span>رصيد {customer.name}</span><b>{egp(creditBalance)} ج</b></div>
                    <div className="fact"><span>هيتخصم</span><b>{egp(totalPiasters)} ج</b></div>
                    <div className={`fact${creditBalance < totalPiasters ? " danger" : ""}`}>
                      <span>هيبقى</span><b>{egp(Math.max(0, creditBalance - totalPiasters))} ج</b></div>
                  </div>
                ) : <p className="text-base font-semibold text-danger">اختار العميل الأول عشان تدفع من رصيده</p>
              ) : null}

              {/* الإجمالي */}
              <div className="flex items-end justify-between gap-4 pt-1">
                <div className="min-w-0">
                  <div className="text-xl font-bold">الإجمالي</div>
                  <p className="mt-2 text-grey text-base leading-relaxed">
                    المجموع {egp(subtotalPiasters)} ج{discountPiasters ? ` · خصم −${egp(discountPiasters)} ج` : ""}
                  </p>
                </div>
                <b className="text-3xl font-bold leading-none shrink-0 text-end whitespace-nowrap">{egp(totalPiasters)} <span className="text-xl text-grey">ج</span></b>
              </div>

              {/* الدفع شريط واحد ملزق */}
              <div className="flex flex-wrap gap-1.5 p-1.5 rounded-lg bg-panel2">
                {([["CASH", "كاش"], ["CARD", "فيزا"], ["WALLET", "محفظة"], ["CREDIT", "رصيد"]] as const).map(([m, label]) => (
                  <button key={m} onClick={() => { setPay(m); setSplit(false); }} aria-pressed={!split && pay === m}
                    className={`seg-btn flex-1 basis-[30%] sm:basis-auto min-w-[44px] px-0.5 h-12 rounded-lg text-base sm:text-lg whitespace-nowrap ${!split && pay === m ? "bg-accent text-onaccent font-bold" : "text-grey font-semibold hover:text-ink"}`}>{label}</button>
                ))}
                <button onClick={() => setSplit(true)} aria-pressed={split}
                  className={`seg-btn flex-1 basis-[30%] sm:basis-auto min-w-[44px] px-0.5 h-12 rounded-lg text-base sm:text-lg whitespace-nowrap ${split ? "bg-accent text-onaccent font-bold" : "text-grey font-semibold hover:text-ink"}`}>مقسم</button>
              </div>
              <button onClick={() => void complete()}
                disabled={payDisabled} title={(payDisabled) ? "كمّل البيانات المطلوبة الأول" : undefined}
                className="btn btn-primary w-full !min-h-[56px] text-xl">
                {busy ? "بيسجّل…" : "إتمام البيع"}
              </button>
            </div>
            )}
          </>
        )}
      </section>
      {/* شريط سفلي على موبايل: الإجمالي دايمًا باين، والدفع جوه الشيت */}
      <div className="fixed bottom-[78px] md:bottom-3 inset-x-2.5 md:end-2 md:start-auto md:w-[min(560px,calc(100vw-110px))] z-30 lg:hidden flex items-center gap-3 card ds-elev-pop px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="text-sm text-grey truncate">
            الإجمالي{lines.length ? ` · ${ar(lines.length)} صنف` : ""}
          </div>
          <b className="block text-xl font-bold leading-tight whitespace-nowrap truncate">
            {egp(totalPiasters)} <span className="text-sm text-grey">ج</span>
          </b>
        </div>
        <button onClick={() => setSheetOpen(true)} className="btn btn-primary btn-lg shrink-0">
          {done !== null ? "الإيصال" : mode === "held" ? "المعلقة" : mode === "return" ? "المرتجع" : "الفاتورة والدفع"}
        </button>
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
