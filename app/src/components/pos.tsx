"use client";
/** الكاشير v4 — نفس تشريح v3، بيع حقيقي: خصم FEFO من قاعدة البيانات،
 *  وطابور أوفلاين في localStorage بمفاتيح عدم تكرار بيتمزامن لوحده. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus, Minus, Trash2, Check, WifiOff, RefreshCw, Printer, PauseCircle } from "lucide-react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, money, parseNum, qtyLabel, unitLabel } from "@/lib/format";
import { Panel } from "./shared";
import { dequeueSales, enqueueSale, type QueuedSale } from "@/lib/domain/core";
import type { Notify } from "./use-action";
import { registerDeviceKeyAction, verifyManagerPinAction, saleReturnAction, holdInvoiceAction, recallInvoiceAction, cancelHeldAction } from "@/app/actions";
import { escposReceipt } from "@/lib/domain/devices";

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
  db.transaction("kv", "readwrite").objectStore("kv").put(v, k); };
const b64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf)));
async function deviceKey(): Promise<{ id: string; priv: CryptoKey }> {
  let pair = await idbGet("keypair") as CryptoKeyPair | undefined;
  let id = await idbGet("keyId") as string | undefined;
  if (!pair) {
    pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    await idbSet("keypair", pair);
  }
  if (!id) {
    const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    const r = await registerDeviceKeyAction(JSON.stringify(jwk));
    if (!r.ok || !r.token) throw new Error("تسجيل مفتاح الجهاز فشل");
    id = r.token; await idbSet("keyId", id);
  }
  return { id, priv: pair.privateKey };
}
export async function signQueuedSale(sale: QueuedSale): Promise<QueuedSale> {
  const { id, priv } = await deviceKey();
  const prevHash = (await idbGet("lastHash") as string | undefined) ?? "GENESIS";
  const withPrev = { ...sale, deviceKeyId: id, prevHash };
  const lines = [...withPrev.lines].sort((a, b) => a.productId.localeCompare(b.productId))
    .map((l) => `${l.productId}:${l.qtyMilli}:${l.unitPricePiasters ?? ""}`).join(",");
  const payments = [...(withPrev.payments ?? [])].sort((a, b) => a.method.localeCompare(b.method))
    .map((x) => `${x.method}:${x.amountPiasters}`).join(",");
  const canonical = [withPrev.idempotencyKey, withPrev.branchId, withPrev.paymentMethod,
    withPrev.paidPiasters, withPrev.clientCreatedAt, lines, prevHash, withPrev.discountBps ?? 0, payments].join("|");
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, priv, new TextEncoder().encode(canonical));
  const signature = b64(sig);
  const hashBuf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical + "|" + signature));
  const queueHash = [...new Uint8Array(hashBuf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  await idbSet("lastHash", queueHash);
  return { ...withPrev, signature, queueHash };
}

const QUEUE_KEY = "almaleka-offline-sales";
const loadQueue = (): QueuedSale[] => {
  try { return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]"); } catch { return []; }
};
const saveQueue = (q: QueuedSale[]) => localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
const stepOf = (sellBy: string) => (sellBy === "WEIGHT" ? 250 : 1000);
const startOf = (sellBy: string) => (sellBy === "WEIGHT" ? 500 : 1000);

export default function Pos({ data, branchId, notify, refresh, voiceAdd }: {
  data: Snapshot; branchId: string; notify: Notify; refresh: () => void;
  voiceAdd?: { productId: string; qtyMilli: number; nonce: number } | null;
}) {
  const branch = data.branches.find((b) => b.id === branchId)!;
  const cats = ["الكل", ...Array.from(new Set(data.products.map((p) => p.category)))];
  const [cat, setCat] = useState("الكل");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [pay, setPay] = useState<"CASH" | "CARD" | "WALLET">("CASH");
  const [paid, setPaid] = useState("");
  const [done, setDone] = useState<{ total: number; offline: boolean; code?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const returnKey = useRef("");
  const [queue, setQueue] = useState<QueuedSale[]>([]);
  const [mode, setMode] = useState<"sale" | "held" | "return">("sale");
  const [discountPct, setDiscountPct] = useState(0);
  const [managerPin, setManagerPin] = useState("");
  const [split, setSplit] = useState(false);
  const [splitAmts, setSplitAmts] = useState({ CASH: "", CARD: "", WALLET: "" });
  const [receipt, setReceipt] = useState<null | { code: string; lines: { name: string; qty: string; amount: number }[]; subtotal: number; discount: number; total: number; payments: { method: string; amount: number }[]; paid: number; change: number }>(null);
  const [retSaleId, setRetSaleId] = useState("");
  const [retQty, setRetQty] = useState<Record<string, number>>({});
  const [retReason, setRetReason] = useState("الزبون غيّر رأيه");
  const [retMethod, setRetMethod] = useState("CASH");
  const [online, setOnline] = useState(true);

  const syncQueue = useCallback(async (q: QueuedSale[]) => {
    if (!q.length) return;
    try {
      const res = await fetch("/api/sync", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ sales: q }),
      });
      const body = await res.json();
      if (!body.ok) return;
      const doneKeys = body.results.filter((r: { ok: boolean }) => r.ok).map((r: { idempotencyKey: string }) => r.idempotencyKey);
      const failed = body.results.filter((r: { ok: boolean }) => !r.ok);
      const left = dequeueSales(q, doneKeys);
      saveQueue(left); setQueue(left);
      if (doneKeys.length) { notify(`اتزامنت ${ar(doneKeys.length)} فاتورة أوفلاين`); refresh(); }
      if (failed.length) notify(`في ${ar(failed.length)} فاتورة ما اتزامنتش: ${failed[0].error}`, true);
    } catch { /* لسه أوفلاين — الطابور مستني */ }
  }, [notify, refresh]);

  useEffect(() => {
    const q = loadQueue(); setQueue(q); void deviceKey().catch(() => undefined);
    setOnline(navigator.onLine);
    if (navigator.onLine) void syncQueue(q);
    const on = () => { setOnline(true); void syncQueue(loadQueue()); };
    const off = () => setOnline(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, [syncQueue]);

  /* «الكل» = الأكثر مبيعًا: ٩ بلاطات في ٣ صفوف كاملة، وباقي الأصناف من تبويبات الأقسام */
  const shown = data.products.filter((p) => cat === "الكل" || p.category === cat);
  const visible = cat === "الكل" ? shown.slice(0, 9) : shown;
  const lines = useMemo(
    () => Object.entries(cart)
      .map(([id, qtyMilli]) => ({ p: data.products.find((x) => x.id === id)!, qtyMilli }))
      .filter((l) => l.p && l.qtyMilli > 0),
    [cart, data.products],
  );
  const subtotalPiasters = lines.reduce((a, l) => a + Math.round((l.qtyMilli / 1000) * l.p.pricePiasters), 0);
  const discountBps = Math.round(discountPct * 100);
  const discountPiasters = Math.round(subtotalPiasters * discountBps / 10000);
  const totalPiasters = subtotalPiasters - discountPiasters;
  const capPct = data.user.role === "OWNER" ? 50 : data.user.role === "ADMIN" ? 15 : 5;
  const needsManager = discountPct > capPct;
  const splitPayments = (["CASH", "CARD", "WALLET"] as const)
    .map((m) => ({ method: m, amountPiasters: Math.round(parseNum(splitAmts[m]) * 100) }))
    .filter((x) => x.amountPiasters > 0);
  const splitSum = splitPayments.reduce((a, x) => a + x.amountPiasters, 0);
  const paidPiasters = Math.round(parseNum(paid) * 100);
  const day = data.branchDay.find((b) => b.branchId === branchId);
  const shift = data.shifts.find((s) => s.branchId === branchId && s.status === "OPEN");

  useEffect(() => {
    if (voiceAdd) setCart((c) => ({ ...c, [voiceAdd.productId]: (c[voiceAdd.productId] ?? 0) + voiceAdd.qtyMilli }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceAdd?.nonce]);
  useEffect(() => {
    let buf = ""; let last = 0;
    const onKey = (e: KeyboardEvent) => {
      const now = Date.now(); if (now - last > 80) buf = ""; last = now;
      if (e.key === "Enter" && buf.length >= 4) {
        const p = data.products.find((x) => x.code === buf);
        if (p) { setCart((c) => ({ ...c, [p.id]: (c[p.id] ?? 0) + startOf(p.sellBy) })); notify(`اتضاف ${p.name} بالباركود`); }
        buf = "";
      } else if (e.key.length === 1) buf += e.key;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [data.products, notify]);
  const add = (id: string, sellBy: string) => {
    setDone(null);
    setCart((c) => ({ ...c, [id]: (c[id] ?? 0) + (c[id] ? stepOf(sellBy) : startOf(sellBy)) }));
  };
  const bump = (id: string, sellBy: string, dir: 1 | -1) =>
    setCart((c) => {
      const q = (c[id] ?? 0) + dir * stepOf(sellBy);
      const n = { ...c }; if (q <= 0) delete n[id]; else n[id] = q; return n;
    });

  const complete = async () => {
    if (!lines.length || busy) return;
    let discountToken: string | undefined;
    if (needsManager) {
      const v = await verifyManagerPinAction(managerPin);
      if (!v.ok) { notify(v.error, true); return; }
      discountToken = v.token;
    }
    const payments = split ? splitPayments : [{ method: pay, amountPiasters: totalPiasters }];
    const cashApplied = payments.find((x) => x.method === "CASH")?.amountPiasters ?? 0;
    const sale: QueuedSale & { discountToken?: string } = {
      idempotencyKey: crypto.randomUUID(), branchId,
      paymentMethod: split ? "SPLIT" : pay,
      paidPiasters: cashApplied ? Math.max(paidPiasters, cashApplied) : 0,
      clientCreatedAt: new Date().toISOString(), discountBps, payments, discountToken,
      lines: lines.map((l) => ({ productId: l.p.id, qtyMilli: l.qtyMilli, unitPricePiasters: l.p.pricePiasters })),
    };
    const receiptData = { code: "", lines: lines.map((l) => ({ name: l.p.name, qty: qtyLabel(l.qtyMilli, l.p.sellBy), amount: Math.round((l.qtyMilli / 1000) * l.p.pricePiasters) })),
      subtotal: subtotalPiasters, discount: discountPiasters, total: totalPiasters,
      payments: payments.map((x) => ({ method: x.method, amount: x.amountPiasters })),
      paid: sale.paidPiasters, change: Math.max(0, sale.paidPiasters - cashApplied) };
    setBusy(true);
    try {
      const res = await fetch("/api/sales", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sale),
      });
      const body = await res.json();
      if (!body.ok) { notify(body.error ?? "البيع ما اتسجلش", true); return; }
      setDone({ total: totalPiasters, offline: false, code: body.code });
      setReceipt({ ...receiptData, code: body.code });
      setCart({}); setPaid(""); setDiscountPct(0); setManagerPin(""); setSplitAmts({ CASH: "", CARD: "", WALLET: "" }); refresh();
    } catch {
      // الشبكة وقعت: الفاتورة بتتحفظ محليًا وبتتبعت أول ما النت يرجع
      const signed = await signQueuedSale(sale).catch(() => sale);
      const q = enqueueSale(loadQueue(), signed);
      saveQueue(q); setQueue(q);
      setDone({ total: totalPiasters, offline: true });
      setReceipt({ ...receiptData, code: "أوفلاين" });
      setCart({}); setPaid(""); setDiscountPct(0);
    } finally { setBusy(false); }
  };

  const methodLabel = (m: string) => m === "CASH" ? "كاش" : m === "CARD" ? "فيزا" : "محفظة";
  const printReceipt = (r: NonNullable<typeof receipt>) => {
    const rows = r.lines.map((l) => `<tr><td>${l.name}<br><small>${l.qty}</small></td><td>${egp(l.amount)} ج</td></tr>`).join("");
    const pays = r.payments.map((x) => `<tr><td>${methodLabel(x.method)}</td><td>${egp(x.amount)} ج</td></tr>`).join("");
    const w = window.open("", "_blank", "width=360,height=640");
    if (!w) { notify("المتصفح منع نافذة الطباعة", true); return; }
    w.document.write(`<html dir="rtl" lang="ar"><head><title>إيصال ${r.code}</title><style>
      @page{size:80mm auto;margin:4mm} body{font-family:"IBM Plex Sans Arabic",sans-serif;width:72mm;margin:0 auto;color:#2b141d}
      h1{font-size:22px;text-align:center;margin:4px 0;color:#7c2d43} .c{text-align:center;color:#7a5c68;font-size:13px}
      table{width:100%;border-collapse:collapse;font-size:15px} td{padding:5px 0;border-bottom:2px solid #ead9de} td:last-child{text-align:left;font-weight:700}
      .tot{font-size:20px;font-weight:800} small{color:#7a5c68}</style></head><body>
      <h1>حلواني الملكة</h1><p class="c">${branch.name} · ${ar(r.code)}<br>${new Date().toLocaleString("ar-EG")}</p>
      <table>${rows}
      <tr><td>المجموع</td><td>${egp(r.subtotal)} ج</td></tr>
      ${r.discount ? `<tr><td>خصم</td><td>−${egp(r.discount)} ج</td></tr>` : ""}
      <tr class="tot"><td>الإجمالي</td><td>${egp(r.total)} ج</td></tr>${pays}
      ${r.paid ? `<tr><td>المستلم كاش</td><td>${egp(r.paid)} ج</td></tr><tr><td>الباقي</td><td>${egp(r.change)} ج</td></tr>` : ""}
      </table><p class="c">نورتونا — الملكة</p>
      <script>window.onload=()=>window.print()<\/script></body></html>`);
    w.document.close();
    // أمر ESC/POS جاهز للطابعة الحرارية عند توصيلها (الدرج بيفتح مع الكاش)
    void escposReceipt([r.code, String(r.total)], r.payments.some((x) => x.method === "CASH"));
  };
  const hold = async () => {
    const r = await holdInvoiceAction({ branchId, cart, discountBps });
    if (!r.ok) { notify(r.error, true); return; }
    notify(r.message ?? "اتعلّقت"); setCart({}); setDiscountPct(0); refresh();
  };
  const recall = async (id: string) => {
    const h = data.heldInvoices.find((x) => x.id === id); if (!h) return;
    const r = await recallInvoiceAction(id);
    if (!r.ok) { notify(r.error, true); return; }
    setCart(h.cart); setDiscountPct(h.discountBps / 100); setMode("sale"); notify(r.message ?? "رجعت"); refresh();
  };
  const retSale = data.recentSales.find((x) => x.id === retSaleId);
  const submitReturn = async () => {
    if (!retSale) return;
    const rlines = Object.entries(retQty).filter(([, q]) => q > 0).map(([saleLineId, qtyMilli]) => ({ saleLineId, qtyMilli }));
    if (!rlines.length) { notify("اختار كمية ترجع", true); return; }
    if (!returnKey.current) returnKey.current = crypto.randomUUID();
    setBusy(true);
    const r = await saleReturnAction({ saleId: retSale.id, reason: retReason, refundMethod: retMethod, idempotencyKey: returnKey.current, lines: rlines });
    setBusy(false);
    if (!r.ok) { notify(r.error, true); return; }
    notify(r.message ?? "اتسجل المرتجع"); returnKey.current = ""; setRetQty({}); setRetSaleId(""); setMode("sale"); refresh();
  };

  const tileRows = Math.max(1, Math.ceil(visible.length / 3));
  const heldHere = data.heldInvoices.filter((h) => h.branchId === branchId);
  const retTotal = retSale
    ? retSale.lines.reduce((a, l) => a + Math.round(((retQty[l.id] ?? 0) / 1000) * l.unitPricePiasters), 0)
    : 0;

  return (
    <div className="flex-1 min-h-0 grid grid-cols-[1fr_520px] gap-5">
      {/* ===== الأصناف: تبويبات + حالة الوردية، و«الأكثر مبيعًا» ٣ صفوف كاملة ===== */}
      <Panel className="!bg-transparent !shadow-none">
        <div className="flex items-center gap-4 px-1 pt-1 pb-4 shrink-0 flex-wrap">
          <div className="flex gap-2 flex-wrap">
            {cats.map((c) => (
              <button key={c} onClick={() => setCat(c)}
                className={`h-[52px] px-7 rounded-full text-[18px] ${cat === c ? "bg-accent text-onaccent font-bold shadow-[0_3px_0_rgb(62_18_32)]" : "bg-panel2 font-semibold hover:text-accent"}`}>{c}</button>
            ))}
          </div>
          <span className="ms-auto flex items-center gap-3 flex-wrap">
            <span className="rounded-full px-6 h-[52px] inline-flex items-center bg-[#dce8d8] text-[#2f5d3a] font-semibold text-[18px]">{shift ? `الوردية مفتوحة · الدرج ${egp((day?.cashPiasters ?? 0) + (shift?.openingCashPiasters ?? 0))} ج` : "مفيش وردية مفتوحة"}</span>
            <span className="rounded-full px-6 h-[52px] inline-flex items-center bg-panel2 font-semibold text-[18px]">فواتير اليوم {ar(day?.invoices ?? 0)}</span>
            <span className="rounded-full px-6 h-[52px] inline-flex items-center bg-panel2 font-semibold text-[18px]">مبيعات اليوم {egp(day?.salesPiasters ?? 0)} ج</span>
          </span>
        </div>
        <h2 className="px-1 pb-4 text-[26px] font-bold shrink-0">{cat === "الكل" ? "الأكثر مبيعًا" : cat}</h2>
        {visible.length === 0 ? (
          <p className="text-grey text-[18px] px-6 pt-8">مفيش أصناف في القسم ده.</p>
        ) : (
          <div className="flex-1 min-h-0 grid grid-cols-3 gap-5 px-1 pb-1"
            style={{ gridTemplateRows: `repeat(${tileRows}, minmax(0, 1fr))` }}>
            {visible.map((p, i) => {
              const stock = p.stockByBranch[branchId] ?? 0;
              const low = stock < p.minStockQtyMilli;
              const out = stock <= 0;
              return (
                <button key={p.id} onClick={() => add(p.id, p.sellBy)} disabled={out}
                  className={`relative text-start h-full min-h-0 flex flex-col rounded-[26px] bg-panel overflow-hidden shadow-[0_2px_12px_rgb(60_30_35/.08)] active:translate-y-px ${cart[p.id] ? "ring-[3px] ring-accent" : ""} disabled:opacity-45`}>
                  <span className="relative block shrink-0 h-[42%] min-h-[76px] max-h-[150px] overflow-hidden" style={{ background: ["#c98a4b", "#e3c07a", "#b5763f", "#8a9a5b", "#dd9a52", "#9a6a55", "#641f31", "#d9b98c", "#6b4a3f"][i % 9] }}>
                    <i aria-hidden className="absolute -start-8 -top-10 w-32 h-32 rounded-full bg-white/20" />
                    <span className="absolute bottom-4 start-5 rounded-[12px] bg-[#21181b] text-white px-4 py-2 text-[18px] font-bold">{egp(p.pricePiasters)} ج / {unitLabel(p.sellBy)}</span>
                  </span>
                  <span className="flex items-center justify-between gap-4 px-6 py-4 w-full flex-1 min-h-0">
                    <span className="min-w-0">
                      <span className="block text-[23px] font-bold leading-snug">{p.name}</span>
                      <span className={`block mt-2.5 text-[17px] leading-relaxed ${low ? "text-danger font-semibold" : "text-grey"}`}>
                        {out ? "خلص من الفرع" : `باقي ${qtyLabel(stock, p.sellBy)}${low ? " — قرب يخلص" : ""}`}
                      </span>
                    </span>
                    <span className="shrink-0 w-[54px] h-[54px] rounded-full bg-accent text-onaccent grid place-items-center shadow-[0_3px_0_rgb(62_18_32)]"><Plus size={26} strokeWidth={2.4} /></span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </Panel>

      {/* ===== الفاتورة: لوح غامق، سطور كبيرة، إجمالي أبيض ضخم ===== */}
      <Panel className="invoice-dark !bg-[#21181b] text-white">
        <div className="flex gap-1.5 mx-8 mt-7 p-1.5 rounded-[18px] bg-white/10 shrink-0">
          {([["sale", "فاتورة"], ["held", `معلقة (${ar(heldHere.length)})`], ["return", "مرتجع"]] as const).map(([m, label]) => (
            <button key={m} onClick={() => setMode(m)} className={`flex-1 h-[52px] px-5 rounded-[14px] text-[18px] ${mode === m ? "bg-white text-accent font-bold" : "text-white/85 font-semibold hover:text-white"}`}>{label}</button>
          ))}
        </div>
        <div className="flex items-center justify-between gap-4 px-8 pt-6 pb-2 shrink-0">
          <h2 className="text-[28px] font-bold">{mode === "held" ? "فواتير معلقة" : mode === "return" ? "مرتجع" : "فاتورة جديدة"}</h2>
          <span className="flex items-center gap-3">
            {!online && <span className="inline-flex items-center gap-2 text-danger font-semibold text-[17px]"><WifiOff size={18} /> أوفلاين</span>}
            {queue.length > 0 && (
              <button onClick={() => void syncQueue(queue)} className="inline-flex items-center gap-2 h-[48px] px-5 rounded-[14px] bg-white/10 font-bold text-[17px] hover:bg-white/15">
                <RefreshCw size={17} /> {ar(queue.length)} مستنية مزامنة
              </button>
            )}
            <span className="rounded-full bg-white/12 px-5 py-2.5 font-semibold text-[17px]">{branch.name}</span>
          </span>
        </div>

        {mode === "held" ? (
          <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-8 pt-4 pb-8 space-y-4">
            <p className="text-[19px] font-semibold text-white/90 pb-1">كمّلها بضغطة — المعلقة بتتحفظ حتى لو قفلت الشاشة.</p>
            {heldHere.length === 0 && (
              <div className="bg-white/10 rounded-[24px] px-7 py-7">
                <div className="text-[22px] font-bold">مفيش فواتير معلقة</div>
                <p className="mt-2.5 text-grey text-[17px] leading-relaxed">علّق فاتورة من زرار «علّق» تحت الفاتورة، وارجع كمّلها من هنا.</p>
              </div>
            )}
            {heldHere.map((h) => (
              <div key={h.id} className="bg-white/10 rounded-[24px] px-7 py-6 flex items-center gap-4">
                <div className="flex-1 min-w-0">
                  <div className="text-[22px] font-bold">{h.label}</div>
                  <p className="mt-2 text-grey text-[17px] leading-relaxed">
                    {ar(h.items)} صنف · {new Date(h.createdAt).toLocaleTimeString("ar-EG", { hour: "numeric", minute: "2-digit" })}{h.discountBps ? ` · خصم ${ar(h.discountBps / 100)}٪` : ""}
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
          <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-8 pt-4 pb-8">
            {!retSale ? (<>
              <p className="text-[19px] font-semibold text-white/90 pb-4">اختار الفاتورة اللي هيرجع منها:</p>
              <div className="space-y-4">
                {data.recentSales.filter((x) => x.branchId === branchId).map((x, i) => (
                  <button key={x.id} onClick={() => { setRetSaleId(x.id); setRetQty({}); setRetMethod(x.payments[0]?.method ?? "CASH"); }}
                    className={`w-full text-start rounded-[24px] px-7 py-6 flex items-center justify-between gap-4 ${i === 0 ? "bg-accent text-white" : "bg-white/10 hover:bg-white/15"}`}>
                    <span className="min-w-0">
                      <span className="block text-[22px] font-bold">فاتورة {ar(x.code)} · {egp(x.totalPiasters)} ج</span>
                      <span className={`block mt-2 text-[17px] leading-relaxed ${i === 0 ? "text-white/75" : "text-grey"}`}>
                        {new Date(x.createdAt).toLocaleString("ar-EG", { day: "numeric", month: "numeric", hour: "numeric", minute: "2-digit" })} · {methodLabel(x.payments[0]?.method ?? "CASH")}
                      </span>
                    </span>
                    <span className={`shrink-0 h-[52px] px-6 rounded-[14px] inline-flex items-center font-bold text-[17px] ${i === 0 ? "bg-white text-accent" : "bg-white/10"}`}>اختار</span>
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
                    <div key={l.id} className="flex items-center gap-4 bg-white/10 rounded-[22px] px-6 py-5">
                      <div className="flex-1 min-w-0">
                        <div className="text-[20px] font-bold">{l.productName}</div>
                        <p className="mt-2 text-grey text-[17px] leading-relaxed">اتشرى {qtyLabel(l.qtyMilli, l.sellBy)}{l.returnedQtyMilli ? ` · رجع قبل كده ${qtyLabel(l.returnedQtyMilli, l.sellBy)}` : ""}</p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0 rounded-full bg-white p-1">
                        <button aria-label="قلل المرتجع" disabled={q <= 0} onClick={() => setRetQty((v) => ({ ...v, [l.id]: Math.max(0, q - stepOf(l.sellBy)) }))} className="w-11 h-11 rounded-full bg-accent text-white grid place-items-center disabled:opacity-40"><Minus size={18} /></button>
                        <span className="min-w-[64px] px-1 text-center text-[17px] font-bold text-[#21181b]">{ar(q / 1000)}</span>
                        <button aria-label="زوّد المرتجع" disabled={q >= left} onClick={() => setRetQty((v) => ({ ...v, [l.id]: Math.min(left, q + stepOf(l.sellBy)) }))} className="w-11 h-11 rounded-full bg-accent text-white grid place-items-center disabled:opacity-40"><Plus size={18} /></button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="text-[20px] font-bold pt-7 pb-3">السبب</div>
              <div className="flex flex-wrap gap-3">
                {["الزبون غيّر رأيه", "عيب في الصنف", "اتحسب غلط", "جودة مش عاجباه"].map((r) => (
                  <button key={r} onClick={() => setRetReason(r)}
                    className={`h-[52px] px-6 rounded-full font-bold text-[17px] ${retReason === r ? "bg-white text-accent" : "bg-white/10 text-white/85 hover:text-white"}`}>{r}</button>
                ))}
              </div>
              <div className="flex gap-1.5 p-1.5 rounded-[18px] bg-white/10 mt-6">
                {([["CASH", "رد كاش"], ["CARD", "رد فيزا"], ["WALLET", "رد محفظة"]] as const).map(([m, label]) => (
                  <button key={m} onClick={() => setRetMethod(m)}
                    className={`flex-1 h-[52px] rounded-[14px] text-[18px] ${retMethod === m ? "bg-white text-accent font-bold" : "text-white/85 font-semibold hover:text-white"}`}>{label}</button>
                ))}
              </div>
              <p className="pt-5 text-[18px] text-white/90">هيترد للزبون <b className="text-[22px]">{egp(retTotal)} ج</b> · الرد والمخزون والقيد لوحدهم</p>
              <button onClick={() => void submitReturn()} disabled={busy || retTotal <= 0}
                className="w-full h-[68px] mt-4 bg-white text-accent text-[22px] font-bold rounded-[18px] shadow-[0_3px_0_rgb(0_0_0/.35)] disabled:opacity-45">
                {busy ? "بيسجّل…" : "تسجيل المرتجع"}
              </button>
            </>)}
          </div>
        ) : done !== null ? (
          <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-8 pt-4 pb-8">
            <div className={`rounded-[24px] px-7 py-6 ${done.offline ? "bg-[#f3e3c2] text-[#5c4310]" : "bg-[#dce8d8] text-[#23402c]"}`}>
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
                        <p className="mt-1.5 text-grey text-[16px] leading-relaxed">{l.qty}</p>
                      </div>
                      <b className="text-[20px] shrink-0">{egp(l.amount)} ج</b>
                    </div>
                  ))}
                </div>
                <div className="flex items-end justify-between gap-4 pt-5">
                  <div>
                    <div className="text-[20px] font-bold">الإجمالي</div>
                    <p className="mt-2 text-grey text-[17px] leading-relaxed">
                      المجموع {egp(receipt.subtotal)} ج{receipt.discount ? ` · خصم −${egp(receipt.discount)} ج` : " · خصم مفيش"}
                      {" · "}{receipt.payments.map((x) => `${methodLabel(x.method)} ${egp(x.amount)}`).join(" · ")}
                      {receipt.paid ? ` · المستلم ${egp(receipt.paid)} ج · الباقي ${egp(receipt.change)} ج` : ""}
                    </p>
                  </div>
                  <b className="text-[52px] font-bold leading-none shrink-0">{egp(receipt.total)} <span className="text-[20px] text-grey">ج</span></b>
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
            <p className="pt-5 text-grey text-[16px] leading-relaxed">إيصال ٨٠مم على طابعة الكاشير، والدرج بيفتح مع الكاش.</p>
          </div>
        ) : (
          <>
            <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-8 pt-4">
              {lines.length === 0 && (
                <div className="bg-white/10 rounded-[24px] px-7 py-7">
                  <div className="text-[22px] font-bold">لسه مفيش أصناف</div>
                  <p className="mt-2.5 text-grey text-[17px] leading-relaxed">دوس على صنف من الأكثر مبيعًا، أو امسح باركود، أو قول «اتكلم».</p>
                </div>
              )}
              <div className="space-y-3.5 pb-2">
                {lines.map(({ p, qtyMilli }) => (
                  <div key={p.id} className="flex items-center gap-4 px-6 py-5 bg-white/10 rounded-[22px]">
                    <div className="flex-1 min-w-0">
                      <div className="text-[20px] font-bold leading-snug whitespace-nowrap">{p.name}</div>
                      <p className="mt-2 text-grey text-[16px] leading-relaxed">
                        {p.sellBy === "WEIGHT" ? `${ar(qtyMilli / 1000)} كجم` : qtyLabel(qtyMilli, p.sellBy)} · {egp(p.pricePiasters)} ج/{unitLabel(p.sellBy)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0 rounded-full bg-white p-1">
                      <button aria-label="قلل" onClick={() => bump(p.id, p.sellBy, -1)} className="w-11 h-11 rounded-full bg-accent text-white grid place-items-center"><Minus size={18} /></button>
                      <span className="min-w-[40px] px-0.5 text-center text-[17px] font-bold text-[#21181b]">{ar(qtyMilli / 1000)}</span>
                      <button aria-label="زوّد" onClick={() => bump(p.id, p.sellBy, 1)} className="w-11 h-11 rounded-full bg-accent text-white grid place-items-center"><Plus size={18} /></button>
                    </div>
                    <b className="text-end text-[23px] shrink-0 whitespace-nowrap w-[64px]">{egp(Math.round((qtyMilli / 1000) * p.pricePiasters))} <span className="text-[16px] text-grey">ج</span></b>
                  </div>
                ))}
              </div>
            </div>

            <div className="shrink-0 px-8 pb-7 pt-3 space-y-3">
              {/* الخصم شريط واحد + علّق على الطرف */}
              <div className="flex gap-3 items-stretch">
                <div className="flex-1 flex items-center gap-1.5 p-1.5 rounded-[18px] bg-white/10">
                  <span className="px-3 text-[17px] font-bold shrink-0">خصم</span>
                  {[0, 5, 10, 15].map((v) => (
                    <button key={v} onClick={() => setDiscountPct(v)}
                      className={`flex-1 h-[52px] rounded-[14px] text-[17px] ${discountPct === v ? "bg-white text-accent font-bold" : "text-white/85 font-semibold hover:text-white"}`}>
                      {v === 0 ? "مفيش" : `${ar(v)}٪`}
                    </button>
                  ))}
                </div>
                <button onClick={() => void hold()} disabled={!lines.length}
                  className="px-6 rounded-[18px] bg-white/10 font-bold text-[17px] inline-flex items-center gap-2 disabled:opacity-45 hover:bg-white/15">
                  <PauseCircle size={20} /> علّق
                </button>
              </div>
              {needsManager && (
                <label className="flex items-center gap-4 bg-white/10 rounded-[18px] px-6 h-[60px]">
                  <span className="text-[17px] font-bold shrink-0">رقم المدير للخصم</span>
                  <input value={managerPin} onChange={(e) => setManagerPin(e.target.value)} type="password" inputMode="numeric" placeholder="••••••"
                    className="bg-transparent outline-none text-[20px] font-bold w-full" />
                  <span className="text-grey text-[16px] shrink-0">حدّك {ar(capPct)}٪</span>
                </label>
              )}

              {split ? (
                <div className="space-y-3">
                  {([["CASH", "كاش", "اللي دخل الدرج"], ["CARD", "فيزا", "على الماكينة"], ["WALLET", "محفظة", "تحويل"]] as const).map(([m, label, sub]) => (
                    <label key={m} className="flex items-center justify-between gap-4 bg-white/10 rounded-[20px] px-6 py-4">
                      <span>
                        <span className="block text-[20px] font-bold">{label}</span>
                        <span className="block mt-1.5 text-grey text-[16px] leading-relaxed">{sub}</span>
                      </span>
                      <span className="flex items-baseline gap-2 shrink-0">
                        <input value={splitAmts[m]} onChange={(e) => setSplitAmts((v) => ({ ...v, [m]: e.target.value }))} inputMode="numeric" placeholder="٠"
                          className="bg-transparent outline-none text-[28px] font-bold w-[110px] text-end placeholder:text-white/35" />
                        <span className="text-grey text-[17px]">ج</span>
                      </span>
                    </label>
                  ))}
                  <p className={`text-[17px] font-semibold leading-relaxed ${splitSum === totalPiasters ? "text-white/90" : "text-danger"}`}>
                    الدفعات {egp(splitSum)} من {egp(totalPiasters)} ج{splitSum !== totalPiasters ? " — لازم يساووا الإجمالي" : " ✓ · الباقي بيتحسب من الكاش بس"}
                  </p>
                  <div className="grid grid-cols-[1fr_168px] gap-3 items-stretch">
                    <label className="flex items-center gap-3 bg-white/10 rounded-[18px] px-6 h-[60px] min-w-0">
                      <span className="text-[17px] text-grey font-semibold shrink-0">المستلم كاش</span>
                      <input value={paid} onChange={(e) => setPaid(e.target.value)} inputMode="numeric" placeholder="٠"
                        className="bg-transparent outline-none text-[24px] font-bold w-full placeholder:text-white/35" />
                      <span className="text-grey shrink-0">ج</span>
                    </label>
                    <div className="bg-white/10 rounded-[18px] px-5 h-[60px] flex items-center justify-between gap-2">
                      <span className="block text-grey text-[16px]">الباقي</span>
                      <b className="block mt-1 text-[28px] font-bold leading-none text-white">
                        {egp(Math.max(0, paidPiasters - (splitPayments.find((x) => x.method === "CASH")?.amountPiasters ?? 0)))} <span className="text-[17px] text-grey">ج</span>
                      </b>
                    </div>
                  </div>
                </div>
              ) : pay === "CASH" ? (
                <>
                  <div className="grid grid-cols-5 gap-2.5">
                    {[100, 200, 500, 1000].map((v) => (
                      <button key={v} onClick={() => setPaid(String(v))}
                        className="h-[48px] bg-white/10 rounded-[14px] text-[17px] font-semibold hover:bg-white/15">{money(v)} ج</button>
                    ))}
                    <button onClick={() => setPaid(String(Math.ceil(totalPiasters / 100)))}
                      className="h-[48px] bg-white/10 rounded-[14px] text-[17px] font-semibold hover:bg-white/15">بالظبط</button>
                  </div>
                  <div className="grid grid-cols-[1fr_168px] gap-3 items-stretch">
                    <label className="flex items-center gap-3 bg-white/10 rounded-[18px] px-6 h-[60px] min-w-0">
                      <span className="text-[17px] text-grey font-semibold shrink-0">المستلم كاش</span>
                      <input value={paid} onChange={(e) => setPaid(e.target.value)} inputMode="numeric" placeholder="٠"
                        className="bg-transparent outline-none text-[24px] font-bold w-full placeholder:text-white/35" />
                      <span className="text-grey shrink-0">ج</span>
                    </label>
                    <div className="bg-white/10 rounded-[18px] px-5 h-[60px] flex items-center justify-between gap-2">
                      <span className="block text-grey text-[16px]">الباقي</span>
                      <b className={`block mt-1 text-[28px] font-bold leading-none ${paid !== "" && paidPiasters < totalPiasters ? "text-danger" : "text-white"}`}>
                        {egp(Math.max(0, paidPiasters - totalPiasters))} <span className="text-[17px] text-grey">ج</span>
                      </b>
                    </div>
                  </div>
                </>
              ) : null}

              {/* سطر هادي + إجمالي أبيض ضخم */}
              <div className="flex items-end justify-between gap-4 pt-2">
                <div className="min-w-0">
                  <div className="text-[20px] font-bold">الإجمالي</div>
                  <p className="mt-2 text-grey text-[17px] leading-relaxed">
                    المجموع {egp(subtotalPiasters)} ج · خصم {discountPiasters ? `−${egp(discountPiasters)} ج` : "مفيش"}
                  </p>
                </div>
                <b className="text-[60px] font-bold leading-none text-white shrink-0 text-end min-w-[160px]">{egp(totalPiasters)} <span className="text-[20px] text-grey">ج</span></b>
              </div>

              {/* الدفع شريط واحد ملزق */}
              <div className="flex gap-1.5 p-1.5 rounded-[18px] bg-white/10">
                {([["CASH", "كاش"], ["CARD", "فيزا"], ["WALLET", "محفظة"]] as const).map(([m, label]) => (
                  <button key={m} onClick={() => { setPay(m); setSplit(false); }}
                    className={`flex-1 h-[56px] rounded-[14px] text-[18px] ${!split && pay === m ? "bg-white text-accent font-bold" : "text-white/85 font-semibold hover:text-white"}`}>{label}</button>
                ))}
                <button onClick={() => setSplit(true)}
                  className={`flex-1 h-[56px] rounded-[14px] text-[18px] ${split ? "bg-white text-accent font-bold" : "text-white/85 font-semibold hover:text-white"}`}>مقسم</button>
              </div>
              <button onClick={() => void complete()}
                disabled={busy || lines.length === 0 || (split && splitSum !== totalPiasters) || (needsManager && managerPin.length < 4) || (!split && pay === "CASH" && paid !== "" && paidPiasters < totalPiasters)}
                className="w-full h-[72px] bg-white text-accent text-[24px] font-bold rounded-[18px] shadow-[0_3px_0_rgb(0_0_0/.35)] disabled:opacity-45">
                {busy ? "بيسجّل…" : "إتمام البيع"}
              </button>
            </div>
          </>
        )}
      </Panel>
    </div>
  );
}
