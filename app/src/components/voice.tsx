"use client";
/** صوت الملكة — فوق شمال، اضغط واتكلم مصري أو إنجليزي. قراءة راجعة بالتفصيل
 *  (الصنف/التحويل/الطلب بعينه)، تأكيد شاشة، ورقم سري لأي فلوس/اعتماد.
 *  الغموض بيتحسم باختيارات كبيرة قبل التنفيذ، مش بأول نتيجة. وضع زبون واقف
 *  يمنع الأرقام الداخلية صوتًا وشاشة. الصوت لوحده ما ينفذش فلوس أبدًا. */
import { useEffect, useRef, useState } from "react";
import { Mic, X, Check } from "lucide-react";
import type { Snapshot } from "@/lib/types";
import { ar, egp, pct, qtyLabel } from "@/lib/format";
import {
  parseVoice, VOICE_EXAMPLES_BY_ROLE, customerSafe, roleCan,
  type VoiceIntent, type VoiceItem,
} from "@/lib/domain/voice";
import { verifyPinAction, productionAction, transferApproveAction, transferCreateAction, cakeAdvanceAction, messageCreateAction, transferReceiveAction, wasteAction, cakeCollectAction,
  approveDecisionPlanAction, createPurchaseOrderAction, receivePurchaseOrderAction,
  stockoutAction, countStartAction, countLineAction, countApproveAction,
  planOverrideAction, messageAckAction, messageDoneAction, attendanceMarkAction,
  deliveryAdvanceAction, expenseAction, executeDecisionPlanLineAction } from "@/app/actions";
export interface PosVoiceAction {
  type: "hold" | "recall" | "remove" | "discount" | "undo-add" | "markdown";
  heldId?: string; productId?: string; pct?: number; reason?: string;
  items?: { productId: string; qtyMilli: number }[];
}
import { useI18n, translateText } from "@/lib/i18n";
import { askRag, RagCitations } from "./rag-client";
import type { RagCitation } from "@/lib/domain/rag";
import { useIdempotencyKey } from "./shared";
import { erxActions, erxBrief, erxQueueSummary } from "@/lib/domain/erx";
import { milliOf, pinDigits, qtyOk } from "./money-input";

type SRAlt = { transcript: string };
type SRResult = ArrayLike<SRAlt> & { isFinal: boolean };
type SR = {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<SRResult> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
};
const speak = (text: string, en = false, onDone?: () => void) => {
  try {
    const clean = text.replace(/\[[٠-٩0-9]+\]/g, ""); // مراجع [١] ما تتقراش حرفيًا
    const u = new SpeechSynthesisUtterance(en ? translateText(clean) : clean);
    u.lang = en ? "en-US" : "ar-EG"; u.rate = 1.02;
    const v = speechSynthesis.getVoices().find((x) => x.lang.toLowerCase().startsWith(en ? "en" : "ar"));
    if (v) u.voice = v;
    if (onDone) { u.onend = onDone; u.onerror = onDone; }
    speechSynthesis.cancel(); speechSynthesis.speak(u);
    if (onDone) setTimeout(onDone, Math.min(12000, 1800 + text.length * 90)); // لو onend ما جاش
  } catch { onDone?.(); /* الصوت اختياري — الشاشة هي المرجع */ }
};
const stopSpeak = () => { try { speechSynthesis.cancel(); } catch { /* */ } };

interface Choice { label: string; sub?: string; run: () => void }
interface Resolved {
  detail: string; transferId?: string; cakeId?: string; recipeId?: string; branchId?: string;
  productId?: string; qtyMilli?: number; heldId?: string;
  posItems?: { productId: string; name: string; qtyMilli: number }[];
  entityId?: string; supplierId?: string;
  lines?: { ingredientId: string; qtyMilli: number }[];
}
/** شاشات كل دور — مراية تنقّل الهيكل، عشان الرفض يحصل قبل التأكيد مش بعده */
const SCREEN_ROLES: Record<string, string[] | null> = {
  today: null, pos: ["OWNER", "ADMIN", "CASHIER"], production: ["OWNER", "ADMIN", "FACTORY"],
  branches: null, cakes: null, inventory: null, shifts: ["OWNER", "ADMIN", "CASHIER"],
  executive: null, owner: ["OWNER", "ADMIN"], accounting: ["OWNER", "ADMIN"], settings: ["OWNER", "ADMIN"],
  catalog: ["OWNER", "ADMIN"], growth: ["OWNER", "ADMIN", "CASHIER"], simple: ["OWNER", "ADMIN"],
};
const CAKE_NEXT_LABEL: Record<string, string> = { NEW: "يبدأ التحضير", PREP: "تبقى جاهزة للاستلام" };

export default function VoiceControl({ data, go, posAdd, posAction, notify, refresh, screen, customerPresent, onCustomerPresent }: {
  data: Snapshot; dark: boolean; screen?: string; go: (s: string) => void;
  customerPresent?: boolean;
  onCustomerPresent?: (on: boolean) => void;
  posAdd: (productId: string, qtyMilli: number) => void;
  posAction: (a: PosVoiceAction) => void;
  notify: (m: string, e?: boolean) => void; refresh: () => void;
}) {
  const { locale } = useI18n(); const en = locale === "en";
  const L = (a: string, b: string) => (en ? b : a);
  const role = data.user.role;
  const isFactory = role === "FACTORY"; const isCashier = role === "CASHIER";
  const [open, setOpen] = useState(false); const [listening, setListening] = useState(false);
  const [text, setText] = useState(""); const [intent, setIntent] = useState<VoiceIntent | null>(null);
  const [resolved, setResolved] = useState<Resolved | null>(null);
  const [choices, setChoices] = useState<Choice[]>([]);
  const voiceKey = useIdempotencyKey();
  const [answer, setAnswer] = useState(""); const [pin, setPin] = useState("");
  const [citations, setCitations] = useState<RagCitation[]>([]);
  const [customerLocal, setCustomerLocal] = useState(isCashier);
  // حالة shell واحدة: صوت وبسيط وإشعارات على نفس المفتاح
  const customer = customerPresent ?? customerLocal;
  const setCustomer = (on: boolean) => {
    if (onCustomerPresent) onCustomerPresent(on); else setCustomerLocal(on);
  };
  const [supported, setSupported] = useState(false);
  const [micError, setMicError] = useState("");
  const [busy, setBusy] = useState(false);
  const [actualText, setActualText] = useState(""); const [wasteReason, setWasteReason] = useState("");
  const [recLang, setRecLang] = useState<"ar" | "en">(en ? "en" : "ar");
  const recRef = useRef<SR | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const pinRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastIntentRef = useRef<VoiceIntent | null>(null);
  const lastAnswerRef = useRef("");
  const lastAnswerSafeRef = useRef(false);
  const lastAddedRef = useRef<{ name: string; items: { productId: string; qtyMilli: number }[] } | null>(null);
  const voiceDrivenRef = useRef(false); // الأمر جه بصوت؟ يبقى التأكيد والاختيار بصوت كمان
  const openRef = useRef(false);
  const customerRef = useRef(customer);
  // جيل الإجابة: أي تبديل (قفل/فتح/زبون واقف) يبطل نتيجة async قديمة
  const genRef = useRef(0);
  const relistenTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const w = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
    setSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
  }, []);
  useEffect(() => { setRecLang(en ? "en" : "ar"); }, [en]);

  const clearStale = () => {
    genRef.current += 1;
    if (relistenTimer.current) clearTimeout(relistenTimer.current);
    recRef.current?.stop(); stopSpeak(); setPin(""); setListening(false);
    // إجابة/أمر قديم ما يستقبلش اللي يفتح اللوح بعدين — دي كذبة صامتة
    setAnswer(""); setCitations([]); setText(""); setIntent(null);
    setResolved(null); setChoices([]); setMicError("");
    setActualText(""); setWasteReason("");
    lastAnswerRef.current = ""; lastAnswerSafeRef.current = false;
  };
  const close = (focus = true) => {
    setOpen(false); openRef.current = false; voiceDrivenRef.current = false;
    clearStale();
    if (focus) triggerRef.current?.focus();
  };
  /** بعد القراءة الراجعة يسمع تاني لوحده: «أيوه / إلغاء / الأول» من غير لمس.
      ده الفرق بين ميزة صوت وإيدين حرة فعلًا لعامل المصنع. الـPIN بس اللي لمس. */
  const relisten = () => {
    if (!voiceDrivenRef.current || !supported) return;
    if (relistenTimer.current) clearTimeout(relistenTimer.current);
    relistenTimer.current = setTimeout(() => { if (openRef.current) listen(); }, 350);
  };
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); close(); }
      if (e.key === "Tab" && dialogRef.current) { // التنقل يفضل جوه لوح الصوت
        const els = dialogRef.current.querySelectorAll<HTMLElement>("button:not(:disabled),input:not(:disabled)");
        if (!els.length) return;
        const first = els[0], last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /* ---------- مطابقة أسماء بدرجات: الغامض ما يتحسمش بأول نتيجة ---------- */
  const normName = (s: string) => s.toLowerCase()
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[إأآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
    .replace(/ؤ/g, "و").replace(/ئ/g, "ي")
    .replace(/[؟?!،؛:()"«»]/g, " ").replace(/\s+/g, " ").trim();
  const tokens = (s: string) => normName(s).split(/\s+/).map((w) => w.replace(/^ال/, "").replace(/^ب(?=.{3,})/, "")).filter((w) => w.length > 1);
  const score = (name: string, q: string) => {
    const n = normName(name), qq = normName(q).replace(/^ال/, "");
    if (!qq) return 0;
    if (n === qq || n.replace(/^ال/, "") === qq) return 100;
    const qt = tokens(q), nt = tokens(name);
    if (qt.length && qt.every((w) => nt.includes(w))) return 80;
    if (n.includes(qq)) return 60;
    // كلمة واحدة مشتركة من اسم مركّب مش كفاية — «كنافة بالقشطة» ما تروحش
    // لكنافة مكسرات لمجرد كلمة كنافة؛ كلمة مميزة واحدة بس لو السؤال كلمة.
    if (qt.length === 1 && nt.includes(qt[0])) return 40;
    if (en) {
      const tr = translateText(name).toLowerCase();
      if (tr.includes(q.toLowerCase())) return 70;
      const qt2 = q.toLowerCase().split(/\s+/).filter((w) => w.length > 2 && !["the", "branch", "to"].includes(w));
      const hits = qt2.filter((w) => tr.includes(w)).length;
      if (qt2.length && hits === qt2.length) return 65;
      if (qt2.length === 1 && hits === 1) return 45;
    }
    return 0;
  };
  const match = <T extends { name: string }>(list: T[], q: string) => {
    const scored = list.map((x) => ({ x, s: score(x.name, q) })).filter((r) => r.s > 0)
      .sort((a, b) => b.s - a.s);
    if (!scored.length) return { kind: "none" as const, all: [] as T[] };
    const top = scored[0];
    const closeOnes = scored.filter((r) => r.s >= 40 && top.s - r.s < 20);
    // اسمان متطابقان تمامًا غموض حقيقي — ما نختارش أول واحد صامتًا
    if (closeOnes.length > 1)
      return { kind: "ambiguous" as const, all: closeOnes.slice(0, 4).map((r) => r.x) };
    return { kind: "one" as const, all: [top.x] };
  };
  const findProduct = (q: string) => match(data.products.filter((p) => p.active), q);
  const branchStock = (p: Snapshot["products"][number]) =>
    isCashier ? (p.stockByBranch[data.user.branchId ?? ""] ?? 0)
      : Object.values(p.stockByBranch).reduce((a, b) => a + b, 0);

  /* اللي مستني قرار الإدارة — نفس طابور ERX بتاع البسيط، بصوت،
   *  مرتّب بالأثر والاستعجال مش بترتيب الكود، وبالنطاق بالدور والفرع */
  const decisionLines = (): string[] =>
    erxActions(data).map((a) => `${a.text} — ${a.why}`);

  const shops = data.branches.filter((b) => b.kind === "SHOP");
  const factoryBranch = data.branches.find((b) => b.kind === "FACTORY");
  /** نقص الفروع الحقيقي: صنف تحت الحد في فرع بعينه، مش مجموع يخبي فرع فاضي */
  const branchShortages = () => shops.flatMap((b) => data.products
    .filter((prod) => prod.active && (prod.stockByBranch[b.id] ?? 0) < prod.minStockQtyMilli)
    .map((prod) => ({ branch: b, prod, have: prod.stockByBranch[b.id] ?? 0 })));
  const cakeTime = (iso: string) => new Date(iso).toLocaleTimeString("ar-EG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" });
  const prepQueue = () => data.cakes
    .filter((c) => c.status === "NEW" || c.status === "PREP")
    .sort((a, b) => a.pickupAt.localeCompare(b.pickupAt));
  /** اللي مستني تصرف المصنع هو — تورت ونقص وصلاحية وخامات، من غير فلوس إدارة */
  const factoryDecisionLines = (): string[] => {
    const out: string[] = [];
    const late = prepQueue().filter((c) => new Date(c.pickupAt).getTime() < Date.now());
    if (late.length) out.push(`${ar(late.length)} تورتة متأخرة عن ميعادها، أولها ${late[0].customerName} في ${late[0].branchName}`);
    const dueToday = prepQueue().filter((c) => new Date(c.pickupAt).getTime() >= Date.now()
      && new Date(c.pickupAt).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }) === new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }));
    if (dueToday.length) out.push(`${ar(dueToday.length)} تورتة تسليمها النهاردة لسه للتحضير، أقربها ${dueToday[0].customerName} الساعة ${cakeTime(dueToday[0].pickupAt)} في ${dueToday[0].branchName}`);
    const short = branchShortages();
    if (short.length) out.push(`${ar(short.length)} صنف تحت الحد في الفروع، أولهم ${short[0].prod.name} في ${short[0].branch.name}`);
    const exp = data.inventory.filter((i) => i.expiresAt && new Date(i.expiresAt).getTime() < Date.now() + 18 * 3600_000)
      .sort((a, b) => String(a.expiresAt).localeCompare(String(b.expiresAt)))[0];
    if (exp) out.push(new Date(exp.expiresAt!).getTime() <= Date.now()
      ? `${exp.itemName} صلاحيته انتهت في ${exp.branchName} — اعزله`
      : `${exp.itemName} صلاحيته بتخلص الليلة في ${exp.branchName}`);
    const reorder = data.ops.reorder[0];
    if (reorder && reorder.coverDays < 5) out.push(`${reorder.name} يكفي ${ar(Math.round(reorder.coverDays))} أيام بس — اطلب من بدري`);
    if (data.owner.wastePct > data.wasteLimitBps / 100)
      out.push(`هالك الفترة ${pct(data.owner.wastePct, 1)} فوق الحد ${pct(data.wasteLimitBps / 100)}`);
    const diff = data.transfers.filter((t) => t.status === "RECEIVED_DIFF");
    if (diff.length) out.push(`${ar(diff.length)} تحويل وصل بفرق ومستني المدير يقفله`);
    const urgent = data.messages.filter((m) => m.status !== "DONE" && m.priority === "URGENT");
    if (urgent.length) out.push(`${ar(urgent.length)} رسالة عاجلة مستنية: «${urgent[0].title}»`);
    return out;
  };

  /** اللي مستني تصرف الكاشير هو — تورت ومعلقات ونقص واستلام ورسايل، من غير هامش ولا درج */
  const cashierDecisionLines = (): string[] => {
    const out: string[] = [];
    const mine = data.cakes.filter((c) => c.branchId === data.user.branchId && c.status !== "DELIVERED" && c.status !== "CANCELLED");
    const late = mine.filter((c) => new Date(c.pickupAt).getTime() < Date.now());
    if (late.length) out.push(`${ar(late.length)} تورتة متأخرة عن ميعادها، أولها ${late[0].customerName}`);
    const ready = mine.filter((c) => c.status === "READY");
    if (ready.length) out.push(`${ar(ready.length)} تورتة جاهزة للاستلام، أولها ${ready[0].customerName} وباقيها ${egp(Math.max(0, ready[0].totalPiasters - ready[0].depositPiasters - ready[0].collectedPiasters))} جنيه`);
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
    const dueToday = mine.filter((c) => c.status !== "READY" && new Date(c.pickupAt).getTime() >= Date.now()
      && new Date(c.pickupAt).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }) === today)
      .sort((a, b) => a.pickupAt.localeCompare(b.pickupAt));
    if (dueToday.length) out.push(`${ar(dueToday.length)} تورتة تسليمها النهاردة لسه بتتحضّر، أقربها ${dueToday[0].customerName} الساعة ${cakeTime(dueToday[0].pickupAt)}`);
    const arriving = data.transfers.filter((t) => t.status === "IN_TRANSIT" && t.toBranchId === data.user.branchId);
    if (arriving.length) out.push(`${ar(arriving.length)} تحويل وصل فرعك ومستني تأكيد الاستلام: ${arriving.map((t) => t.code).join("، ")}`);
    const short = branchShortages().filter((x) => x.branch.id === data.user.branchId);
    if (short.length) out.push(`${ar(short.length)} صنف تحت الحد في فرعك، أولهم ${short[0].prod.name} باقي ${qtyLabel(short[0].have, short[0].prod.sellBy)} — اطلب تحويل`);
    const exp = data.inventory.filter((i) => !i.isIngredient && i.expiresAt && new Date(i.expiresAt).getTime() < Date.now() + 18 * 3600_000)
      .sort((a, b) => String(a.expiresAt).localeCompare(String(b.expiresAt)))[0];
    if (exp) out.push(new Date(exp.expiresAt!).getTime() <= Date.now()
      ? `${exp.itemName} صلاحيته انتهت — اعزله وسجّله هالك بسبب`
      : `${exp.itemName} صلاحيته بتخلص الليلة — بيّعه أو سجّله هالك بسبب`);
    if (data.heldInvoices.length) out.push(`${ar(data.heldInvoices.length)} فاتورة معلقة باسمك مستنية تكملها`);
    const urgent = data.messages.filter((m) => m.status !== "DONE" && m.priority === "URGENT");
    if (urgent.length) out.push(`${ar(urgent.length)} رسالة عاجلة مستنية: «${urgent[0].title}»`);
    if (!data.shifts.some((x) => x.status === "OPEN" && x.userId === data.user.id))
      out.push("مفيش وردية مفتوحة باسمك — افتح وردية قبل ما تبيع");
    return out;
  };

  /* ---------- إجابات الأسئلة، مقيدة بالدور ووضع الزبون ---------- */
  const answerQuery = (topic: string, q?: string): string => {
    const myDay = isCashier ? data.branchDay.filter((b) => b.branchId === data.user.branchId) : data.branchDay;
    const sales = myDay.reduce((a, b) => a + b.salesPiasters, 0);
    const inv = myDay.reduce((a, b) => a + b.invoices, 0);
    if (customer && !customerSafe(topic) && topic !== "cakes" && topic !== "messages")
      return "دي مش بتتقال والزبون واقف. اقفل وضع زبون واقف الأول.";
    switch (topic) {
      case "next-action": {
        const b = erxBrief(data);
        const q = erxQueueSummary(data);
        const queue = q.total
          ? `طابور التنفيذ ${ar(q.total)}: دلوقتي ${ar(q.lanes.now)}، النهاردة ${ar(q.lanes.today)}، خطة ${ar(q.lanes.plan)}${q.measuredImpactPiasters > 0 ? `، أثر مقاس ${egp(q.measuredImpactPiasters)} جنيه على المحك` : ""}${q.unmeasuredCount > 0 ? `، و${ar(q.unmeasuredCount)} أثره غير مقاس` : ""}.`
          : "طابور التنفيذ فاضي.";
        return b.top.length
          ? `${b.headline} وبعدها ${b.top.slice(1).map((x) => x.text).join("، ") || "مفيش"}. ${queue}`
          : `مفيش حاجة مستنية تنفيذ. ${queue}`;
      }
      case "decisions": {
        if (isCashier) {
          const d = cashierDecisionLines();
          return d.length
            ? `عندك ${ar(d.length)} حاجة مستنية تصرفك: ${d.slice(0, 4).join("؛ ")}.${d.length > 4 ? ` ولسه ${ar(d.length - 4)} غيرهم.` : ""}`
            : "مفيش حاجة مستنية تصرفك في فرعك. الدنيا ماشية.";
        }
        if (isFactory) {
          const d = factoryDecisionLines();
          return d.length
            ? `عندك ${ar(d.length)} حاجة مستنية تصرفك: ${d.slice(0, 4).join("؛ ")}.${d.length > 4 ? ` ولسه ${ar(d.length - 4)} غيرهم.` : ""}`
            : "مفيش حاجة مستنية تصرفك في المصنع. الدنيا ماشية.";
        }
        const d = decisionLines();
        return d.length
          ? `عندك ${ar(d.length)} قرار مستني: ${d.slice(0, 4).join("؛ ")}.${d.length > 4 ? ` ولسه ${ar(d.length - 4)} في البسيط.` : ""}`
          : "مفيش حاجة مستنية قرارك. الدنيا نضيفة.";
      }
      case "briefing": {
        if (isCashier) {
          const branch = data.branches.find((b) => b.id === data.user.branchId);
          const yest = myDay[0]?.yesterdayPiasters ?? 0;
          const targetPct = branch?.targetPiasters ? (sales / branch.targetPiasters) * 100 : 0;
          const mine = data.cakes.filter((c) => c.branchId === data.user.branchId && c.status !== "DELIVERED" && c.status !== "CANCELLED");
          const ready = mine.filter((c) => c.status === "READY").length;
          const d = cashierDecisionLines();
          return `النهاردة في فرعك: بيع ${egp(sales)} جنيه في ${ar(inv)} فاتورة${yest ? `، ${sales >= yest ? "أعلى" : "أقل"} من امبارح بـ${pct(Math.abs((sales - yest) / yest * 100), 1)}` : ""}، و${pct(targetPct)} من هدف اليوم. تورت مفتوحة ${ar(mine.length)} منهم ${ar(ready)} جاهز، ومعلقات باسمك ${ar(data.heldInvoices.length)}، وهالك فرعك ${pct(myDay[0]?.wastePct ?? 0, 1)} وحدّه ${pct(data.wasteLimitBps / 100)}.${d.length ? ` أول حاجة محتاجة تصرفك: ${d[0]}.` : " مفيش حاجة مستعجلة."}`;
        }
        if (isFactory) {
          const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
          const runs = data.production.filter((x) => new Date(x.createdAt).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }) === today);
          const queue = prepQueue();
          const short = branchShortages();
          const pending = data.transfers.filter((t) => t.status === "PENDING").length;
          const transit = data.transfers.filter((t) => t.status === "IN_TRANSIT").length;
          const d = factoryDecisionLines();
          return `النهاردة في المصنع: ${ar(runs.length)} تشغيلة اتسجلت، وهالك الفترة ${pct(data.owner.wastePct, 1)} وحدّه ${pct(data.wasteLimitBps / 100)}. تورت للتحضير ${ar(queue.length)}${queue.length ? `، أقربها ${queue[0].customerName} الساعة ${cakeTime(queue[0].pickupAt)} في ${queue[0].branchName}` : ""}. ${short.length ? `${ar(short.length)} صنف تحت الحد في الفروع.` : "مفيش صنف تحت الحد في الفروع."} تحويلات مستنية اعتماد المدير ${ar(pending)}، وفي الطريق ${ar(transit)}.${d.length ? ` أول حاجة محتاجة تصرفك: ${d[0]}.` : " مفيش حاجة مستعجلة."}`;
        }
        const yest = data.branchDay.reduce((a, b) => a + b.yesterdayPiasters, 0);
        const m = data.owner.monthSalesPiasters
          ? ((data.owner.monthSalesPiasters - data.owner.monthCostPiasters) / data.owner.monthSalesPiasters) * 100 : 0;
        const best = [...data.owner.rows].sort((a, b) => b.salesPiasters - a.salesPiasters)[0];
        const d = decisionLines();
        const openM = data.messages.filter((x) => x.status !== "DONE").length;
        return `${sales ? `بيعنا النهاردة ${egp(sales)} جنيه في ${ar(inv)} فاتورة${yest ? `، ${sales >= yest ? "أعلى" : "أقل"} من امبارح بـ${pct(Math.abs((sales - yest) / yest * 100), 1)}` : ""}` : `لسه مفيش بيع النهاردة، وامبارح بيعنا ${egp(yest)} جنيه`}. هامش الفترة ${pct(m, 1)}، والأدراج فيها ${egp(data.owner.drawerCashPiasters)} جنيه.${best ? ` أحسن فرع ${best.branchName} بـ${pct(best.targetPct)} من الهدف.` : ""} ${d.length ? `مستني قرارك ${ar(d.length)}، أولهم: ${d[0]}.` : "مفيش قرارات مستنية."}${openM ? ` ورسايل مفتوحة ${ar(openM)}.` : ""}`;
      }
      case "expenses": {
        const top = data.expenses.slice(0, 3);
        return `مصروفات الفترة ${egp(data.owner.monthExpensesPiasters)} جنيه.${top.length ? ` آخرها: ${top.map((e) => `${e.category} ${egp(e.amountPiasters)} جنيه`).join("، ")}.` : ""}`;
      }
      case "weakest-branch": {
        if (q === "today") {
          const d = [...myDay].sort((a, b) => a.salesPiasters - b.salesPiasters)[0];
          const name = data.branches.find((b) => b.id === d?.branchId)?.name;
          return d ? `أضعف فرع النهاردة ${name}: ${egp(d.salesPiasters)} جنيه في ${ar(d.invoices)} فاتورة.` : "لسه مفيش بيانات فروع.";
        }
        const rows = [...data.owner.rows].sort((a, b) => a.salesPiasters - b.salesPiasters);
        return rows.length ? `أضعف فرع آخر ٢٥ يوم ${rows[0].branchName}: ${egp(rows[0].salesPiasters)} جنيه، ${pct(rows[0].targetPct)} من الهدف، هامش ${pct(rows[0].marginPct)} وهالك ${pct(rows[0].wastePct, 1)}.` : "لسه مفيش بيانات فروع.";
      }
      case "yesterday": {
        const yest = isCashier ? (myDay[0]?.yesterdayPiasters ?? 0)
          : data.branchDay.reduce((a, b) => a + b.yesterdayPiasters, 0);
        return isCashier
          ? `بيع فرعك امبارح ${egp(yest)} جنيه، والنهاردة لحد دلوقتي ${egp(sales)} جنيه في ${ar(inv)} فاتورة.`
          : `بيعنا امبارح ${egp(yest)} جنيه، والنهاردة لحد دلوقتي ${egp(sales)} جنيه.`;
      }
      case "suppliers": {
        const due = data.ops.supplierBalances.filter((x) => x.duePiasters > 0)
          .sort((a, b) => b.duePiasters - a.duePiasters);
        const total = due.reduce((a, x) => a + x.duePiasters, 0);
        const credit = data.ops.supplierBalances.filter((x) => x.duePiasters < 0);
        const advance = data.ops.supplierBalances.filter((x) => (x.advancePiasters ?? 0) > 0);
        if (!due.length && !credit.length && !advance.length) return "مفيش مستحقات موردين مفتوحة. حساباتهم خالصة.";
        return `${due.length ? `علينا للموردين ${egp(total)} جنيه. أكبرهم: ${due.slice(0, 3).map((x) => `${x.name} ${egp(x.duePiasters)} جنيه`).join("، ")}.` : "مفيش مستحق موردين."}${credit.length ? ` ولينا عند ${credit.map((x) => `${x.name} ${egp(-x.duePiasters)} جنيه`).join("، ")} قابلة للاسترداد.` : ""}${advance.length ? ` ودفعات مقدمة على طلبات لسه ما استلمتش عند ${advance.map((x) => `${x.name} ${egp(x.advancePiasters ?? 0)} جنيه`).join("، ")}، دي مش رصيد للاسترداد.` : ""}`;
      }
      case "sales": return isCashier
        ? `بيع فرعك النهاردة ${egp(sales)} جنيه في ${ar(inv)} فاتورة.`
        : `بيعنا النهاردة ${egp(sales)} جنيه في ${ar(inv)} فاتورة.`;
      case "margin": {
        const m = data.owner.monthSalesPiasters
          ? ((data.owner.monthSalesPiasters - data.owner.monthCostPiasters) / data.owner.monthSalesPiasters) * 100 : 0;
        return `هامش آخر ٢٥ يوم ${pct(m, 1)}، مبيعات ${egp(data.owner.monthSalesPiasters)} جنيه، وبيع النهاردة ${egp(sales)} جنيه.`;
      }
      case "best-branch": {
        if (q === "today") {
          const d = [...myDay].sort((a, b) => b.salesPiasters - a.salesPiasters)[0];
          const name = data.branches.find((b) => b.id === d?.branchId)?.name;
          return d ? `أحسن فرع النهاردة ${name}: ${egp(d.salesPiasters)} جنيه في ${ar(d.invoices)} فاتورة.` : "لسه مفيش بيانات فروع.";
        }
        const rows = [...data.owner.rows].sort((a, b) => b.salesPiasters - a.salesPiasters);
        return rows.length ? `أحسن فرع آخر ٢٥ يوم ${rows[0].branchName}: ${egp(rows[0].salesPiasters)} جنيه، ${pct(rows[0].targetPct)} من الهدف.` : "لسه مفيش بيانات فروع.";
      }
      case "net-profit": {
        const net = data.owner.netProfitPiasters;
        if (net === null || net === undefined)
          return "الصافي العام مش محسوب لحساب مربوط بفرع — المحاسبة العامة للمالك.";
        const b = data.owner.netBreakdown;
        return `صافي حقيقي آخر ٢٥ يوم ${egp(net)} جنيه من القيود — إيراد ${egp(b?.revenuePiasters ?? 0)} ناقص تكلفة بضاعة ${egp(b?.cogsPiasters ?? 0)} ومرتبات ${egp(b?.payrollPiasters ?? 0)} وهالك ${egp(b?.wastePiasters ?? 0)} ومصروفات ${egp(b?.expensesPiasters ?? 0)} وولاء ${egp(b?.loyaltyPiasters ?? 0)} وفرق درج ${egp(b?.variancePiasters ?? 0)} جنيه.`;
      }
      case "month-sales":
        return `مبيعات آخر ٢٥ يوم ${egp(data.owner.monthSalesPiasters)} جنيه، وبيع النهاردة لحد دلوقتي ${egp(sales)} جنيه.`;
      case "target": {
        if (isCashier) {
          const branch = data.branches.find((b) => b.id === data.user.branchId);
          const targetPct = branch?.targetPiasters ? (sales / branch.targetPiasters) * 100 : 0;
          const left = Math.max(0, (branch?.targetPiasters ?? 0) - sales);
          return `فرعك ${pct(targetPct)} من هدف اليوم — بيع ${egp(sales)} جنيه من ${egp(branch?.targetPiasters ?? 0)}${left ? `، ولسه ${egp(left)} جنيه على الهدف` : "، الهدف اتحقق"}.`;
        }
        return data.owner.rows.length
          ? data.owner.rows.map((r) => `${r.branchName} ${pct(r.targetPct)} من الهدف`).join("، ") + "."
          : "لسه مفيش أهداف مسجلة.";
      }
      case "waste": {
        if (isCashier) return `هالك فرعك ${pct(myDay[0]?.wastePct ?? 0, 1)} وحدّه ${pct(data.wasteLimitBps / 100)}.`;
        const rows = isFactory
          ? shops.map((b) => `${b.name} ${pct(data.branchDay.find((x) => x.branchId === b.id)?.wastePct ?? 0, 1)}`)
          : data.owner.rows.map((r) => `${r.branchName} ${pct(r.wastePct, 1)}`);
        return `الهالك ${pct(data.owner.wastePct, 1)} وحدّه ${pct(data.wasteLimitBps / 100)}.${rows.length ? ` كل فرع: ${rows.join("، ")}.` : ""}`;
      }
      case "branch-needs": {
        const scope = isCashier ? shops.filter((b) => b.id === data.user.branchId) : shops;
        const short = branchShortages().filter((x) => scope.some((b) => b.id === x.branch.id));
        const tomorrow = data.ops.forecast.flatMap((f) => f.branchNeed
          .filter((n) => n.needQtyMilli > 0 && scope.some((b) => b.id === n.branchId))
          .map((n) => ({ f, n }))).slice(0, 3);
        if (!short.length && !tomorrow.length)
          return isCashier ? "فرعك مش ناقصه حاجة دلوقتي — كله فوق الحد ويكفي بكرة." : "الفروع مش ناقصها حاجة دلوقتي — كله فوق الحد ويكفي توقّع بكرة.";
        return `${short.length ? `تحت الحد دلوقتي: ${short.slice(0, 4).map((x) => `${x.prod.name} في ${x.branch.name} باقي ${qtyLabel(x.have, x.prod.sellBy)} والحد ${qtyLabel(x.prod.minStockQtyMilli, x.prod.sellBy)}`).join("، ")}${short.length > 4 ? `، ولسه ${ar(short.length - 4)} غيرهم` : ""}. ` : ""}${tomorrow.length ? `${short.length ? "وبكرة" : "بكرة"} ناقص: ${tomorrow.map(({ f, n }) => `${f.productName} ${qtyLabel(n.needQtyMilli, f.sellBy)} في ${n.branchName}`).join("، ")}.` : ""}`.trim();
      }
      case "expiry": {
        // والزبون واقف: صلاحية فرعك والمنتجات بس — لا فروع تانية ولا خامات
        if (customer && !data.user.branchId)
          return "دي مش بتتقال والزبون واقف من غير فرع بيع. اقفل وضع زبون واقف الأول.";
        const scoped = data.inventory.filter((i) => customer
          ? !i.isIngredient && i.branchId === data.user.branchId
          : isFactory || !i.isIngredient);
        const expired = scoped.filter((i) => i.expiresAt && new Date(i.expiresAt).getTime() <= Date.now())
          .sort((a, b) => String(a.expiresAt).localeCompare(String(b.expiresAt)));
        const soon = scoped.filter((i) => i.expiresAt && new Date(i.expiresAt).getTime() > Date.now()
          && new Date(i.expiresAt).getTime() < Date.now() + 86400_000)
          .sort((a, b) => String(a.expiresAt).localeCompare(String(b.expiresAt)));
        const capNote = data.meta.truncated.inventory ? " (قائمة التشغيلات مسقوفة — الأقرب انتهاءً هو اللي باين)" : "";
        if (expired.length || soon.length)
          return `${expired.length ? `منتهي واعزله: ${expired.slice(0, 3).map((i) => `${i.itemName} (${qtyLabel(i.qtyMilli, i.sellBy)}) في ${i.branchName}`).join("، ")}${expired.length > 3 ? `، ولسه ${ar(expired.length - 3)} غيرهم` : ""}. ` : ""}${soon.length ? `صلاحيتها بتخلص النهاردة: ${soon.slice(0, 3).map((i) => `${i.itemName} (${qtyLabel(i.qtyMilli, i.sellBy)}) في ${i.branchName}`).join("، ")}.` : ""}${capNote}`.trim();
        const nearest = scoped.filter((i) => i.expiresAt && new Date(i.expiresAt).getTime() > Date.now())
          .sort((a, b) => String(a.expiresAt).localeCompare(String(b.expiresAt)))[0];
        if (nearest?.expiresAt) {
          const days = Math.max(1, Math.ceil((new Date(nearest.expiresAt).getTime() - Date.now()) / 86400_000));
          return `مفيش حاجة منتهية ولا صلاحيتها بتخلص النهاردة. أقرب حاجة ${nearest.itemName} في ${nearest.branchName} تنتهي بعد ${ar(days)} ${days === 1 ? "يوم" : "أيام"}.${capNote}`;
        }
        return `مفيش تشغيلات بتاريخ صلاحية قريب.${capNote}`;
      }
      case "reorder": {
        const low = data.ops.reorder.filter((r) => r.coverDays < 7).slice(0, 3);
        if (!low.length) return "الخامات مكفية الأسبوع ده.";
        const expOf = (name: string) => {
          const batch = data.inventory.filter((i) => i.isIngredient && i.expiresAt && normName(i.itemName) === normName(name))
            .sort((a, b) => String(a.expiresAt).localeCompare(String(b.expiresAt)))[0];
          if (!batch?.expiresAt) return "";
          const days = Math.ceil((new Date(batch.expiresAt).getTime() - Date.now()) / 86400_000);
          return days > 0 ? ` وأقرب تشغيلة منه تنتهي بعد ${ar(days)} أيام` : " وفيه تشغيلة منه انتهت — اعزلها، ومش محسوبة في الباقي";
        };
        return `خامات قربت تخلص من المخزن: ${low.map((r) => `${r.name} يكفي ${ar(Math.round(r.coverDays))} يوم${expOf(r.name)}`).join("، ")}${data.meta.truncated.reorder ? "، ولسه خامات غيرها تحت" : ""}. اطلب من بدري.`;
      }
      case "price": case "stock": {
        const branchInQ = q ? match(data.branches.filter((b) => b.kind === "SHOP"), q) : { kind: "none" as const, all: [] };
        const branch = branchInQ.kind === "one" ? branchInQ.all[0] : null;
        const productQ = q && branch ? normName(q).replace(normName(branch.name), "").trim() : q;
        const m = productQ ? findProduct(productQ) : { kind: "none" as const, all: [] };
        if (topic === "stock" && m.all.length) {
          // فرع بره نطاق الـsnapshot مخزونه غايب مش صفر — الصفر هنا كذبة
          if (branch && !(branch.id in m.all[0].stockByBranch))
            return `مخزون ${branch.name} مش في نطاقك، فمش هقول رقم من عندي.`;
          // والزبون واقف: باقي فرعك بس، ومالك من غير فرع سعر بس
          if (customer && (!data.user.branchId || (branch && branch.id !== data.user.branchId)))
            return "دي مش بتتقال والزبون واقف. اقفل وضع زبون واقف الأول.";
        }
        if (m.all.length) return m.all.slice(0, 3).map((p) => topic === "price"
          ? `${p.name}${m.all.length > 1 ? ` (${p.category})` : ""}: ${egp(p.pricePiasters)} جنيه ${p.sellBy === "WEIGHT" ? "الكيلو" : p.sellBy === "BOX" ? "العلبة" : "القطعة"}.`
          : `باقي ${p.name}${m.all.length > 1 ? ` (${p.category})` : ""} ${qtyLabel(customer && data.user.branchId ? (p.stockByBranch[data.user.branchId] ?? 0) : branch ? (p.stockByBranch[branch.id] ?? 0) : branchStock(p), p.sellBy)} ${customer ? "في فرعك" : branch ? `في ${branch.name}` : isCashier ? "في فرعك" : "في كل الفروع"}.`).join(" ");
        if (topic === "price") return `مش لاقي صنف اسمه ${q ?? ""}.`;
        const short = branchShortages().filter((x) => customer
          ? x.branch.id === data.user.branchId
          : !isCashier || x.branch.id === data.user.branchId);
        if (short.length)
          return `تحت الحد دلوقتي: ${short.slice(0, 4).map((x) => `${x.prod.name} في ${x.branch.name} باقي ${qtyLabel(x.have, x.prod.sellBy)}`).join("، ")}${short.length > 4 ? `، ولسه ${ar(short.length - 4)} غيرهم` : ""}.`;
        const lowIng = isFactory && !customer ? data.ops.reorder.filter((r) => r.coverDays < 7)[0] : undefined;
        return lowIng
          ? `أصناف الفروع فوق الحد، بس ${lowIng.name} في المصنع يكفي ${ar(Math.round(lowIng.coverDays))} يوم بس.`
          : "المخزون فوق الحد الأدنى في كل فرع.";
      }
      case "cakes": {
        const mine = isCashier ? data.cakes.filter((c) => c.branchId === data.user.branchId) : data.cakes;
        const openC = mine.filter((c) => c.status !== "DELIVERED" && c.status !== "CANCELLED");
        const ready = openC.filter((c) => c.status === "READY").length;
        if (customer) {
          const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
          const due = openC.filter((c) => new Date(c.pickupAt).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }) === today).length;
          return `${ar(openC.length)} طلب تورتة مفتوح، منهم ${ar(due)} تسليمها النهاردة و${ar(ready)} جاهز للاستلام.`;
        }
        if (isFactory) {
          const queue = prepQueue();
          return `${ar(openC.length)} طلب تورتة مفتوح، منهم ${ar(queue.length)} لسه للتحضير. جاهز للاستلام ${ar(ready)}.${queue.length ? ` طابور التحضير: ${queue.slice(0, 3).map((c) => `${c.customerName} (${c.description}) تسليمها ${cakeTime(c.pickupAt)} في ${c.branchName}`).join("، ")}${queue.length > 3 ? `، ولسه ${ar(queue.length - 3)} بعدها` : ""}.` : ""}`;
        }
        const late = openC.filter((c) => new Date(c.pickupAt).getTime() < Date.now());
        const dep = openC.reduce((a, c) => a + Math.max(0, c.depositPiasters - c.collectedPiasters), 0);
        const bal = openC.reduce((a, c) => a + Math.max(0, c.totalPiasters - c.depositPiasters - c.collectedPiasters), 0);
        if (isCashier) {
          const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
          const due = openC.filter((c) => new Date(c.pickupAt).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }) === today)
            .sort((a, b) => a.pickupAt.localeCompare(b.pickupAt));
          const dueLine = due.length
            ? `تسليمها النهاردة: ${due.slice(0, 3).map((c) => `${c.customerName} الساعة ${cakeTime(c.pickupAt)} (${c.status === "READY" ? "جاهزة" : "لسه بتتحضّر"}، باقي ${egp(Math.max(0, c.totalPiasters - c.depositPiasters - c.collectedPiasters))} جنيه)`).join("، ")}${due.length > 3 ? `، ولسه ${ar(due.length - 3)} بعدها` : ""}. `
            : "مفيش تورت تسليمها النهاردة. ";
          return `${ar(openC.length)} طلب تورتة مفتوح في فرعك، منهم ${ar(ready)} جاهز${late.length ? ` و${ar(late.length)} متأخر عن ميعاده: ${late.slice(0, 3).map((c) => c.customerName).join("، ")}` : ""}. ${dueLine}عربونات ${egp(dep)} جنيه التزام، وباقي ${egp(bal)} عند الاستلام.`;
        }
        return `${ar(openC.length)} طلب تورتة مفتوح، منهم ${ar(ready)} جاهز${late.length ? ` و${ar(late.length)} متأخر عن ميعاده: ${late.slice(0, 3).map((c) => `${c.customerName} (${c.branchName})`).join("، ")}` : ""}، عربونات ${egp(dep)} جنيه التزام، وباقي ${egp(bal)} عند الاستلام.`;
      }
      case "transfers": {
        if (isCashier) {
          const arriving = data.transfers.filter((t) => t.status === "IN_TRANSIT" && t.toBranchId === data.user.branchId);
          const pendingMine = data.transfers.filter((t) => t.status === "PENDING");
          const diffMine = data.transfers.filter((t) => t.status === "RECEIVED_DIFF");
          if (!arriving.length && !pendingMine.length && !diffMine.length) return "مفيش تحويلات مستنية ولا في الطريق لفرعك.";
          return `${arriving.length ? `${ar(arriving.length)} تحويل في الطريق لفرعك ومستني تأكيد استلامك: ${arriving.map((t) => `${t.code} من ${t.fromName}`).join("، ")}. ` : ""}${pendingMine.length ? `${ar(pendingMine.length)} تحويل مستني اعتماد المدير: ${pendingMine.map((t) => `${t.code} من ${t.fromName} لـ${t.toName}`).join("؛ ")}. ` : ""}${diffMine.length ? `${ar(diffMine.length)} وصل بفرق ومستني المدير يقفله: ${diffMine.map((t) => t.code).join("، ")}.` : ""}`.trim();
        }
        const pending = data.transfers.filter((t) => t.status === "PENDING");
        const diff = data.transfers.filter((t) => t.status === "RECEIVED_DIFF");
        const transit = data.transfers.filter((t) => t.status === "IN_TRANSIT");
        if (!pending.length && !diff.length && !transit.length) return "مفيش تحويلات مستنية ولا في الطريق.";
        return `${pending.length ? `${ar(pending.length)} تحويل مستني ${isFactory || isCashier ? "اعتماد المدير" : "اعتمادك"}: ${pending.map((t) => `${t.code} من ${t.fromName} لـ${t.toName}`).join("؛ ")}. ` : ""}${diff.length ? `${ar(diff.length)} وصل بفرق ومستني ${isFactory || isCashier ? "المدير يقفله" : "تقفله"}: ${diff.map((t) => t.code).join("، ")}. ` : ""}${transit.length ? `${ar(transit.length)} تحويل في الطريق: ${transit.map((t) => `${t.code} لـ${t.toName}`).join("، ")}.` : ""}`.trim();
      }
      case "shift": {
        const openS = data.shifts.filter((s) => s.status === "OPEN");
        if (isCashier) {
          const open = openS.some((s) => s.userId === data.user.id);
          if (q === "drawer") return customer
            ? `رقم الدرج ما بيتقالش والزبون واقف. ${open ? "ورديتك مفتوحة." : "مفيش وردية مفتوحة باسمك."}`
            : `رقم الدرج ما بيبانش قبل العدّ الأعمى آخر اليوم — ده مقصود عشان العدّ يبقى نضيف. ${open ? "ورديتك مفتوحة." : "مفيش وردية مفتوحة باسمك — افتح وردية من شاشة الورديات."}`;
          return open
            ? "ورديتك مفتوحة. العدّ الأعمى آخر اليوم في شاشة الورديات."
            : "مفيش وردية مفتوحة باسمك — افتح وردية من شاشة الورديات.";
        }
        // والزبون واقف: عدد بس — لا أسماء ولا رقم درج، لأي دور
        if (customer) return openS.length
          ? `${ar(openS.length)} وردية لسه مفتوحة.`
          : "كل الورديات مقفولة.";
        return openS.length
          ? `${ar(openS.length)} وردية لسه ما اتقفلتش: ${openS.map((s) => `${s.userName} في ${s.branchName}`).join("، ")}. المتوقع في الأدراج ${egp(data.owner.drawerCashPiasters)} جنيه بنفس حساب القفل.`
          : "كل الورديات مقفولة. مفيش درج مفتوح.";
      }
      case "forecast": {
        const o = data.ops;
        if (!o.ready) return `لسه بنجمّع بيانات — خطة بكرة بتشتغل بعد سبع أيام بيع كاملة، وعندنا ${ar(o.activeDays)}.`;
        if (isCashier) {
          const need = o.forecast.filter((f) => f.branchNeed[0]?.needQtyMilli > 0).slice(0, 3);
          return need.length ? `بكرة فرعك ناقصه: ${need.map((f) => `${f.productName} ${qtyLabel(f.branchNeed[0].needQtyMilli, f.sellBy)}`).join("، ")}. اطلب تحويل من بدري.` : "مخزون فرعك يكفي توقّع بكرة.";
        }
        const top = o.forecast.filter((f) => f.suggestedBatches !== null && f.suggestedBatches > 0).slice(0, 3);
        const err = o.wapePct != null ? ` خطأ التوقّع الفعلي ${pct(o.wapePct, 1)}.` : "";
        const deficits = o.forecast.filter((f) => f.branchNeed.some((b) => b.needQtyMilli > 0)).slice(0, 3);
        const deficitLine = deficits.length
          ? ` وبكرة ناقص: ${deficits.map((f) => `${f.productName} ${qtyLabel(Math.max(...f.branchNeed.map((b) => b.needQtyMilli)), f.sellBy)}${f.recipeId ? "" : " (مفيش وصفة إنتاج ليها — تجهيز من المخزون)"}`).join("، ")}.` : "";
        if (top.length) return `خطة بكرة: ${top.map((f) => `${ar(f.suggestedBatches!)} تشغيلة ${f.productName}`).join("، ")}.${deficitLine}${err}`;
        if (o.transferSuggestions.length)
          return `مفيش تشغيلات إنتاج مقترحة بكرة، بس في تحويلات بدل إنتاج: ${o.transferSuggestions.slice(0, 3).map((t) => `${t.productName} ${qtyLabel(t.qtyMilli, t.sellBy)} من ${t.fromBranchName} لـ${t.toBranchName}`).join("، ")}.${deficitLine}${err}`;
        if (deficits.length)
          return `مفيش تشغيلات مقترحة.${deficitLine} راجع خطة بكرة.${err}`;
        return `المخزون الحالي يكفي توقّع بكرة — مفيش إنتاج مقترح.${err}`;
      }
      case "messages": {
        const openM = data.messages.filter((m) => m.status !== "DONE")
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        if (!openM.length) return "مفيش رسايل مفتوحة.";
        return customer
          ? `عندك ${ar(openM.length)} رسالة مفتوحة.`
          : `عندك ${ar(openM.length)} رسالة مفتوحة، أحدثهم: «${openM[openM.length - 1].title}»، وأقدمهم: «${openM[0].title}»${data.meta.truncated.messages ? " (القائمة مسقوفة)" : ""}.`;
      }
      case "held": {
        const held = data.heldInvoices;
        if (!held.length) return "مفيش فواتير معلقة باسمك.";
        if (customer) return `عندك ${ar(held.length)} فاتورة معلقة.`;
        return `عندك ${ar(held.length)} فاتورة معلقة: ${held.slice(0, 3).map((h) => `${h.label} (${ar(h.items)} صنف${h.discountBps ? `، خصم ${ar(h.discountBps / 100)}٪` : ""})`).join("، ")}${held.length > 3 ? `، ولسه ${ar(held.length - 3)} غيرها` : ""}. قول «رجع المعلقة» أو كمّلها من الكاشير.`;
      }
      case "discount": {
        const cap = role === "OWNER" ? 50 : role === "ADMIN" ? 15 : 5;
        return isCashier
          ? `حد الخصم بتاعك ${ar(cap)}٪ من غير مدير. فوق كده محتاج رقم المدير، ولازم يكون بدّل رقمه المؤقت والنت شغال.`
          : `حد الخصم لدورك ${ar(cap)}٪.`;
      }
      case "returns": {
        const count = myDay.reduce((a, b) => a + b.returnsTodayCount, 0);
        const value = myDay.reduce((a, b) => a + b.returnsTodayPiasters, 0);
        return count
          ? `مرتجعات النهاردة ${ar(count)} عملية رجوع، قيمتها ${egp(value)} جنيه بعد الخصم.`
          : "مفيش مرتجعات النهاردة لحد دلوقتي.";
      }
      case "scenarios": {
        const d = data.ops.decision;
        if (!d?.scenarios.length) return "قرار بكرة مش محسوب لدورك أو لسه مفيش بيانات.";
        return d.scenarios.map((sc) =>
          `${sc.id === "balanced" ? "متوازن" : sc.id === "margin" ? "هامش" : sc.id === "service-cash" ? "خدمة وسيولة" : "أوزان المالك"}: ${ar(sc.totals.allocatedBatches)} تشغيلة من ${ar(sc.totals.desiredBatches)} مرغوب، نقد خارج ${egp(sc.totals.cashOutPiasters)} جنيه${sc.bindingConstraints.length ? `، قيد ملزم: ${sc.bindingConstraints.map((b) => b.ingredientName ?? b.resourceName ?? b.kind).join("، ")}` : ""}`).join(". ") + ".";
      }
      case "plan-status": {
        const d = data.ops.decision;
        if (!d) return "قرار بكرة مش محسوب لدورك.";
        const tasks = d.planTasks ?? [];
        return d.planStatus
          ? `الخطة ${d.planStatus === "EXECUTED" ? "اتنفذت" : "معتمدة"}${tasks.length ? `، ولسه ${ar(tasks.length)} مهمة: ${tasks.slice(0, 3).map((t) => `${t.productName} ${ar(t.executedBatches)} من ${ar(t.allocatedBatches)}`).join("، ")}` : ""}.`
          : "مفيش خطة معتمدة لبكرة لسه — قول اعتمد قرار بكرة.";
      }
      case "regret": {
        const b = data.ops.decision?.backtest;
        if (!b) return "الندم للإدارة ولسه مش محسوب.";
        return b.enough
          ? `ندم الخطط اللي فاتت ${egp(b.regretPiasters ?? 0)} جنيه على عينة ${ar(b.sampleLines)} سطر، ومستبعد ${ar(b.censoredExcluded)} سطر نفاد مرقّب.`
          : `عينة الندم لسه صغيرة: ${ar(b.sampleLines)} من ${ar(b.minLines)} سطر على الأقل — مش هقول رقم ندم مخترع.`;
      }
      case "delivery": {
        const open = data.growth.delivery.orders.filter((o) => !["DELIVERED", "CANCELLED", "RETURNED"].includes(o.status));
        return open.length
          ? `${ar(open.length)} طلب توصيل مفتوح، أقربهم ${open[0].customerName} بحالة ${open[0].status}.`
          : "مفيش طلبات توصيل مفتوحة.";
      }
      case "eta": {
        const e = data.growth.eta;
        return `الفاتورة الإلكترونية غير مهيأة للإرسال الفعلي لسه. الطابور: منتظر ${ar(e.queued)}، جاهز ${ar(e.ready)}، فشل ${ar(e.failed)}، اتبعت ${ar(e.submitted)}.`;
      }
      case "offline": {
        try {
          const q = JSON.parse(localStorage.getItem("almaleka-offline-sales") ?? "[]") as unknown[];
          return q.length ? `في ${ar(q.length)} فاتورة لسه ما اتزامنتش على الجهاز ده.`
            : "مفيش فواتير أوفلاين مستنية على الجهاز ده.";
        } catch { return "مش قادر أقرأ طابور الأوفلاين على الجهاز ده."; }
      }
      default: return "";
    }
  };

  /* ---------- تحضير التنفيذ: حسم الغموض وتفصيل القراءة الراجعة ---------- */
  const prepare = (v: VoiceIntent): { resolved?: Resolved; choices?: Choice[]; blocked?: string } => {
    if (v.kind === "pos-add") {
      const items: Resolved["posItems"] = [];
      for (let i = 0; i < v.items.length; i++) {
        const it = v.items[i]; const m = findProduct(it.productQuery);
        if (m.kind === "none") return { blocked: `مش لاقي صنف اسمه «${it.productQuery}». قول الاسم زي ما هو في الكاشير.` };
        if (m.kind === "ambiguous") return {
          choices: m.all.map((p) => ({
            label: p.name, sub: `${egp(p.pricePiasters)} ج · باقي ${qtyLabel(branchStock(p), p.sellBy)}`,
            run: () => {
              const items2: VoiceItem[] = v.items.map((x, j) => j === i ? { ...x, productQuery: p.name } : x);
              present({ ...v, items: items2, productQuery: items2[0].productQuery, qtyMilli: items2[0].qtyMilli });
            },
          })),
        };
        const prod = m.all[0];
        if (prod.sellBy === "WEIGHT" && !it.explicitQty) return { blocked: L(
          `${prod.name} بيتباع بالكيلو — قول الكمية، زي: ضيف نص كيلو ${prod.name}.`,
          `${prod.name} is sold by weight — say the quantity, e.g. add half a kilo.`) };
        if (prod.sellBy === "WEIGHT" && it.explicitQty && !it.unit) return { blocked: L(
          `${prod.name} بيتباع بالكيلو — قصدك كيلو ولا جرام؟ قول: ضيف ${it.qtyMilli / 1000} كيلو ${prod.name}، أو بالجرام.`,
          `${prod.name} is sold by weight — kilos or grams? Say it with the unit.`) };
        const unitOk = !it.unit || (prod.sellBy === "WEIGHT" && (it.unit === "kg" || it.unit === "g"))
          || (prod.sellBy === "PIECE" && it.unit === "piece") || (prod.sellBy === "BOX" && it.unit === "box");
        if (!unitOk) return { blocked: L(
          `${prod.name} بيتباع ${prod.sellBy === "WEIGHT" ? "بالكيلو" : prod.sellBy === "BOX" ? "بالعلبة" : "بالقطعة"} — قول الكمية ${prod.sellBy === "WEIGHT" ? "بالكيلو أو الجرام" : prod.sellBy === "BOX" ? "بالعلبة" : "بالقطعة"} عشان ما أخمّنش.`,
          `${prod.name} is sold by ${prod.sellBy === "WEIGHT" ? "weight" : prod.sellBy === "BOX" ? "the box" : "the piece"} — say the quantity that way so I do not guess.`) };
        items.push({ productId: prod.id, name: prod.name, qtyMilli: it.qtyMilli });
      }
      const total = items.reduce((a, x) => {
        const p = data.products.find((y) => y.id === x.productId)!;
        return a + Math.round((p.pricePiasters * x.qtyMilli) / 1000);
      }, 0);
      const warn = isCashier ? items.filter((x) => {
        const p = data.products.find((y) => y.id === x.productId)!;
        return branchStock(p) < x.qtyMilli;
      }).map((x) => {
        const p = data.products.find((y) => y.id === x.productId)!;
        return `تنبيه: باقي ${x.name} في فرعك ${qtyLabel(branchStock(p), p.sellBy)} بس.`;
      }).join(" ") : "";
      return {
        resolved: {
          posItems: items,
          detail: `${items.map((x) => {
            const p = data.products.find((y) => y.id === x.productId)!;
            return `${qtyLabel(x.qtyMilli, p.sellBy)} ${x.name}`;
          }).join(L(" و", " and "))} — ${L("الإجمالي", "Total")} ${egp(total)} ${L("جنيه", "EGP")}.${warn ? " " + warn : ""}`,
        },
      };
    }
    if (v.kind === "production") {
      const recipes = data.recipes.filter((r) => r.active).map((r) => ({ ...r, name: r.productName }));
      const m = match(recipes, v.productQuery);
      if (m.kind === "none") return {
        blocked: L(`مش لاقي وصفة «${v.productQuery}» — قول اسم الوصفة زي ما هي في الإنتاج.`,
          `No recipe named “${v.productQuery}” — say the recipe name as listed.`),
      };
      if (m.kind === "ambiguous") return {
        choices: m.all.map((r) => ({
          label: r.productName, sub: L("وصفة إنتاج", "Production recipe"),
          run: () => present({ ...v, productQuery: r.productName }),
        })),
      };
      const r = m.all[0];
      const factory = data.branches.find((b) => b.kind === "FACTORY") ?? data.branches[0];
      const short = r.lines.filter((ln) => ln.stockQtyMilli < ln.qtyMilli * v.batches)
        .map((ln) => ln.name);
      return {
        resolved: {
          recipeId: r.id,
          detail: `${ar(v.batches)} تشغيلة ${r.productName} في ${factory?.name ?? "المصنع"} — المتوقع ${qtyLabel(r.yieldQtyMilli * v.batches, r.sellBy)}.${short.length ? ` تنبيه: خامات ناقصة: ${short.join("، ")}.` : ""}`,
        },
      };
    }
    if (v.kind === "transfer-approve") {
      let pending = data.transfers.filter((t) => t.status === "PENDING");
      if (v.branchQuery) {
        const q = normName(v.branchQuery);
        const f = pending.filter((t) => normName(t.fromName).includes(q) || normName(t.toName).includes(q));
        if (!f.length) return { blocked: L(`مفيش تحويل مستني لفرع «${v.branchQuery}» دلوقتي.`,
          `No pending transfer for “${v.branchQuery}” right now.`) };
        pending = f;
      }
      if (!pending.length) return { blocked: "مفيش تحويل مستني اعتماد دلوقتي." };
      const detailOf = (t: Snapshot["transfers"][number]) =>
        `تحويل ${t.code} من ${t.fromName} لـ${t.toName}: ${t.lines.map((ln) => `${qtyLabel(ln.qtyMilli, ln.sellBy)} ${ln.productName}`).join("، ")}.`;
      if (pending.length > 1) return {
        choices: pending.slice(0, 4).map((t) => ({
          label: `${t.code} · ${t.fromName} ← ${t.toName}`,
          sub: t.lines.map((ln) => `${qtyLabel(ln.qtyMilli, ln.sellBy)} ${ln.productName}`).join("، "),
          run: () => { setChoices([]); setResolved({ transferId: t.id, detail: detailOf(t) }); setAnswer(""); },
        })),
      };
      return { resolved: { transferId: pending[0].id, detail: detailOf(pending[0]) } };
    }
    if (v.kind === "cake-advance") {
      let cands = data.cakes.filter((c) => c.status === "NEW" || c.status === "PREP")
        .filter((c) => isFactory || !isCashier || c.branchId === data.user.branchId)
        .sort((a, b) => a.pickupAt.localeCompare(b.pickupAt));
      if (v.nameQuery) {
        const q = normName(v.nameQuery);
        const f = cands.filter((c) => normName(c.customerName).includes(q) || normName(c.description).includes(q));
        if (!f.length) return { blocked: L(`مفيش طلب تورتة باسم «${v.nameQuery}» في الطابور دلوقتي.`,
          `No cake order for “${v.nameQuery}” in the queue right now.`) };
        cands = f;
      }
      if (!cands.length) return { blocked: "مفيش طلب تورتة مستني تحضير دلوقتي." };
      const detailOf = (c: Snapshot["cakes"][number]) =>
        `طلب ${c.code} بتاع ${c.customerName} (${c.branchName}) — ${CAKE_NEXT_LABEL[c.status] ?? "يتقدم خطوة"}.`;
      if (cands.length > 1) return {
        choices: cands.slice(0, 4).map((c) => ({
          label: `${c.customerName} · ${c.code}`,
          sub: `${c.branchName} — ${CAKE_NEXT_LABEL[c.status] ?? ""}`,
          run: () => { setChoices([]); setResolved({ cakeId: c.id, detail: detailOf(c) }); setAnswer(""); },
        })),
      };
      return { resolved: { cakeId: cands[0].id, detail: detailOf(cands[0]) } };
    }
    if (v.kind === "transfer-create") {
      const m = findProduct(v.productQuery);
      if (m.kind === "none") return { blocked: `مش لاقي صنف اسمه «${v.productQuery}».` };
      if (m.kind === "ambiguous") return {
        choices: m.all.map((prod) => ({
          label: prod.name, sub: L("صنف التحويل", "Transfer item"),
          run: () => present({ ...v, productQuery: prod.name }),
        })),
      };
      const prod = m.all[0];
      const unitOk = !v.unit || (prod.sellBy === "WEIGHT" && (v.unit === "kg" || v.unit === "g"))
        || (prod.sellBy === "PIECE" && v.unit === "piece") || (prod.sellBy === "BOX" && v.unit === "box");
      if (!unitOk || (prod.sellBy === "WEIGHT" && !v.unit)) return { blocked: L(
        `${prod.name} بيتباع ${prod.sellBy === "WEIGHT" ? "بالكيلو" : prod.sellBy === "BOX" ? "بالعلبة" : "بالقطعة"} — قول كمية التحويل بنفس الوحدة عشان ما أخمّنش.`,
        `${prod.name} is sold by ${prod.sellBy === "WEIGHT" ? "weight" : prod.sellBy === "BOX" ? "the box" : "the piece"} — say the transfer quantity in that unit.`) };
      const from = isCashier ? factoryBranch : (factoryBranch ?? data.branches[0]);
      const targets = isCashier ? shops.filter((b) => b.id === data.user.branchId) : shops;
      let target = targets.length === 1 ? targets[0] : undefined;
      if (!target && v.branchQuery) {
        const bm = match(targets, v.branchQuery);
        if (bm.kind === "ambiguous") return {
          choices: bm.all.map((b) => ({
            label: b.name, sub: L("فرع الوصول", "Destination branch"),
            run: () => present({ ...v, branchQuery: b.name }),
          })),
        };
        if (bm.kind === "one") target = bm.all[0];
      }
      if (!target) return {
        choices: targets.map((b) => ({
          label: b.name, sub: L("حوّل لفرع ده", "Transfer to this branch"),
          run: () => present({ ...v, branchQuery: b.name }),
        })),
        blocked: "تحوّل لأنهي فرع؟ اختار:",
      };
      const have = prod.stockByBranch[from?.id ?? ""] ?? 0;
      const warn = have < v.qtyMilli ? ` تنبيه: باقي ${prod.name} في ${from?.name ?? "المصنع"} ${qtyLabel(have, prod.sellBy)} بس.` : "";
      return {
        resolved: {
          productId: prod.id, qtyMilli: v.qtyMilli, branchId: target.id,
          detail: `تحويل ${qtyLabel(v.qtyMilli, prod.sellBy)} ${prod.name} من ${from?.name ?? "المصنع"} لـ${target.name} — هيستنى اعتماد المدير قبل ما يتحرك.${warn}`,
        },
      };
    }
    if (v.kind === "message-send") {
      if (v.scope === "all") {
        if (role !== "OWNER" && role !== "ADMIN") return { blocked: "الإعلان العام من المالك أو المدير بس — ابعت لفرعك." };
        return { resolved: { detail: `إعلان للكل: «${v.text}»` } };
      }
      const branchMatch = v.scope === "branch" && v.branchQuery
        ? match(data.branches.filter((b) => b.kind === "SHOP"), v.branchQuery) : null;
      if (branchMatch?.kind === "ambiguous") return {
        choices: branchMatch.all.map((b) => ({
          label: b.name, sub: L("ابعت لفرع ده", "Send to this branch"),
          run: () => present({ ...v, branchQuery: b.name, scope: "branch" as const }),
        })),
        blocked: L("قصدك أنهي فرع؟ اختار:", "Which branch? Pick:"),
      };
      const target = v.scope === "factory"
        ? data.branches.find((b) => b.kind === "FACTORY")
        : branchMatch?.kind === "one" ? branchMatch.all[0] : undefined;
      if (target && isCashier && target.id !== data.user.branchId && target.kind !== "FACTORY")
        return { blocked: L("تقدر تبعت لفرعك أو للمصنع بس.", "You can message your branch or the factory only.") };
      if (!target) return {
        choices: (isCashier
          ? data.branches.filter((b) => b.id === data.user.branchId || b.kind === "FACTORY")
          : data.branches.filter((b) => b.kind === "SHOP")).map((b) => ({
          label: b.name, sub: L("ابعت لفرع ده", "Send to this branch"),
          run: () => present({ ...v, branchQuery: b.name, scope: b.kind === "FACTORY" ? "factory" as const : "branch" as const }),
        })),
        blocked: L("ابعت لأنهي فرع؟ اختار:", "Send to which branch? Pick:"),
      };
      return { resolved: { detail: `رسالة لـ${target.name}: «${v.text}»`, branchId: target.id } };
    }
    if (v.kind === "transfer-receive") {
      const arriving = data.transfers.filter((t) => t.status === "IN_TRANSIT"
        && (!isCashier || t.toBranchId === data.user.branchId));
      if (!arriving.length) return { blocked: L("مفيش تحويل في الطريق لفرعك مستني استلام دلوقتي.", "No transfer is on its way to your branch right now.") };
      const detailOf = (t: Snapshot["transfers"][number]) =>
        `استلام تحويل ${t.code} من ${t.fromName} لـ${t.toName} مطابق: ${t.lines.map((ln) => `${qtyLabel(ln.qtyMilli, ln.sellBy)} ${ln.productName}`).join("، ")}. لو وصل ناقص، أكّد الاستلام بالفرق من شاشة الفروع باللمس.`;
      if (arriving.length > 1) return {
        choices: arriving.slice(0, 4).map((t) => ({
          label: `${t.code} · من ${t.fromName}`,
          sub: t.lines.map((ln) => `${qtyLabel(ln.qtyMilli, ln.sellBy)} ${ln.productName}`).join("، "),
          run: () => { setChoices([]); setResolved({ transferId: t.id, detail: detailOf(t) }); setAnswer(""); },
        })),
      };
      return { resolved: { transferId: arriving[0].id, detail: detailOf(arriving[0]) } };
    }
    if (v.kind === "waste-record") {
      const m = findProduct(v.productQuery);
      if (m.kind === "none") return { blocked: L(`مش لاقي صنف اسمه «${v.productQuery}».`, `No item named “${v.productQuery}”.`) };
      if (m.kind === "ambiguous") return {
        choices: m.all.map((prod) => ({
          label: prod.name, sub: L("صنف الهالك", "Waste item"),
          run: () => present({ ...v, productQuery: prod.name }),
        })),
      };
      const prod = m.all[0];
      const unitOk = !v.unit || (prod.sellBy === "WEIGHT" && (v.unit === "kg" || v.unit === "g"))
        || (prod.sellBy === "PIECE" && v.unit === "piece") || (prod.sellBy === "BOX" && v.unit === "box");
      if (!unitOk) return { blocked: L(`${prod.name} بيتباع ${prod.sellBy === "WEIGHT" ? "بالكيلو" : prod.sellBy === "BOX" ? "بالعلبة" : "بالقطعة"} — قول كمية الهالك بنفس الوحدة.`,
        `${prod.name} is sold by ${prod.sellBy === "WEIGHT" ? "weight" : prod.sellBy === "BOX" ? "the box" : "the piece"} — say the waste quantity in that unit.`) };
      const wasteTargets = isCashier ? data.branches.filter((b) => b.id === data.user.branchId)
        : isFactory ? data.branches.filter((b) => b.kind === "FACTORY")
        : data.branches.filter((b) => b.kind === "SHOP");
      let wasteBranch = wasteTargets.length === 1 ? wasteTargets[0] : undefined;
      if (!wasteBranch && v.branchQuery) {
        const bm = match(wasteTargets, v.branchQuery);
        if (bm.kind === "ambiguous") return {
          choices: bm.all.map((b) => ({
            label: b.name, sub: L("هالك في الفرع ده", "Waste at this branch"),
            run: () => present({ ...v, branchQuery: b.name }),
          })),
          blocked: L("هالك أنهي فرع؟ اختار:", "Waste at which branch? Pick:"),
        };
        if (bm.kind === "one") wasteBranch = bm.all[0];
        else return { blocked: L(`مش لاقي فرع «${v.branchQuery}».`, `No branch named “${v.branchQuery}”.`) };
      }
      if (!wasteBranch) return {
        choices: wasteTargets.map((b) => ({
          label: b.name, sub: L("هالك في الفرع ده", "Waste at this branch"),
          run: () => present({ ...v, branchQuery: b.name }),
        })),
        blocked: L("هالك أنهي فرع؟ اختار:", "Waste at which branch? Pick:"),
      };
      const have = prod.stockByBranch[wasteBranch.id] ?? 0;
      const warn = have < v.qtyMilli ? ` تنبيه: باقي ${prod.name} في ${wasteBranch.name} ${qtyLabel(have, prod.sellBy)} بس.` : "";
      return { resolved: { productId: prod.id, qtyMilli: v.qtyMilli, branchId: wasteBranch.id,
        detail: `تسجيل هالك ${qtyLabel(v.qtyMilli, prod.sellBy)} ${prod.name} في ${wasteBranch.name} — السبب: ${v.reason}.${warn}` } };
    }
    if (v.kind === "cake-deliver") {
      let cands = data.cakes.filter((c) => c.status === "READY")
        .filter((c) => !isCashier || c.branchId === data.user.branchId)
        .sort((a, b) => a.pickupAt.localeCompare(b.pickupAt));
      if (v.nameQuery) {
        const q = normName(v.nameQuery);
        const f = cands.filter((c) => normName(c.customerName).includes(q) || normName(c.description).includes(q));
        if (!f.length) return { blocked: L(`مفيش طلب تورتة باسم «${v.nameQuery}» في الطابور دلوقتي.`,
          `No cake order for “${v.nameQuery}” in the queue right now.`) };
        cands = f;
      }
      if (!cands.length) return { blocked: L("مفيش تورتة جاهزة للاستلام في فرعك دلوقتي — التسليم بعد ما تبقى جاهزة.", "No cake is ready for pickup at your branch right now.") };
      const balanceOf = (c: Snapshot["cakes"][number]) => Math.max(0, c.totalPiasters - c.depositPiasters - c.collectedPiasters);
      const detailOf = (c: Snapshot["cakes"][number]) =>
        `تسليم طلب ${c.code} بتاع ${c.customerName} (${c.description}) وقبض الباقي ${egp(balanceOf(c))} جنيه.`;
      if (cands.length > 1) return {
        choices: cands.slice(0, 4).map((c) => ({
          label: `${c.customerName} · ${c.code}`,
          sub: `${c.description} — باقي ${egp(balanceOf(c))} ج`,
          run: () => { setChoices([]); setResolved({ cakeId: c.id, detail: detailOf(c) }); setAnswer(""); },
        })),
      };
      return { resolved: { cakeId: cands[0].id, detail: detailOf(cands[0]) } };
    }
    if (v.kind === "pos-hold") return { resolved: { detail: L("تعليق الفاتورة الحالية وبدء واحدة جديدة؟ المعلقة بتفضل باسمك.", "Hold the current invoice and start a new one? It stays under your name.") } };
    if (v.kind === "pos-recall") {
      const held = data.heldInvoices;
      if (!held.length) return { blocked: L("مفيش فواتير معلقة باسمك.", "You have no held invoices.") };
      if (held.length > 1) return {
        choices: held.slice(0, 4).map((h) => ({
          label: h.label, sub: `${ar(h.items)} صنف${h.discountBps ? ` · خصم ${ar(h.discountBps / 100)}٪` : ""}`,
          run: () => { setChoices([]); setResolved({ heldId: h.id, detail: `استرجاع ${h.label} (${ar(h.items)} صنف) للكاشير؟` }); setAnswer(""); },
        })),
      };
      return { resolved: { heldId: held[0].id, detail: `استرجاع ${held[0].label} (${ar(held[0].items)} صنف) للكاشير؟` } };
    }
    if (v.kind === "pos-remove") {
      const m = findProduct(v.productQuery);
      if (m.kind === "none") return { blocked: L(`مش لاقي صنف اسمه «${v.productQuery}».`, `No item named “${v.productQuery}”.`) };
      if (m.kind === "ambiguous") return {
        choices: m.all.map((prod) => ({
          label: prod.name, sub: L("شيل من الفاتورة", "Remove from invoice"),
          run: () => present({ ...v, productQuery: prod.name }),
        })),
      };
      return { resolved: { productId: m.all[0].id, detail: `شيل ${m.all[0].name} من الفاتورة الحالية؟` } };
    }
    if (v.kind === "pos-discount") {
      const cap = role === "OWNER" ? 50 : role === "ADMIN" ? 15 : 5;
      return { resolved: { detail: `خصم ${ar(v.pct)}٪ على الفاتورة الحالية؟${v.pct > cap ? ` ده فوق حدّك ${ar(cap)}٪ — إتمام البيع هيحتاج رقم المدير.` : ""}` } };
    }

    if (v.kind === "ops-action") {
      const factory = factoryBranch ?? data.branches[0];
      if (v.action === "decision-approve") {
        const d = data.ops.decision;
        const sc = d?.scenarios.find((x) => x.id === v.scenario) ?? d?.scenarios[0];
        if (!sc) return { blocked: "قرار بكرة مش محسوب دلوقتي." };
        if (d?.planStatus) return { blocked: "خطة بكرة معتمدة أصلًا." };
        const short = sc.ingredients.filter((g) => g.allocatedShortfallQtyMilli > 0);
        return { resolved: { entityId: sc.id,
          detail: `اعتماد قرار بكرة (${sc.id === "balanced" ? "متوازن" : sc.id}): ${ar(sc.totals.allocatedBatches)} تشغيلة مخصصة من ${ar(sc.totals.desiredBatches)} مرغوب، نقد خارج ${egp(sc.totals.cashOutPiasters)} جنيه${short.length ? `، نقص خامات هيتطلب: ${short.map((g) => g.name).join("، ")}` : ""}${sc.bindingConstraints.length ? `، قيود ملزمة: ${sc.bindingConstraints.map((b) => b.ingredientName ?? b.resourceName ?? b.kind).join("، ")}` : ""}.` } };
      }
      if (v.action === "purchase-order") {
        const sc = data.ops.decision?.scenarios[0];
        const lines = (sc?.ingredients ?? []).filter((g) => g.allocatedShortfallQtyMilli > 0)
          .map((g) => ({ ingredientId: g.ingredientId, qtyMilli: g.allocatedShortfallQtyMilli, name: g.name }));
        const useLines = lines.length ? lines
          : data.ops.reorder.map((r) => ({ ingredientId: r.ingredientId, qtyMilli: r.reorderQtyMilli, name: r.name }));
        if (!useLines.length) return { blocked: "مفيش نقص خامات ولا إعادة طلب دلوقتي." };
        const suppliers = data.suppliers.filter((x) => x.active);
        if (!suppliers.length) return { blocked: "مفيش مورد نشط — اعمل مورد الأول." };
        const pick = v.nameQuery
          ? suppliers.filter((x) => normName(x.name).includes(normName(v.nameQuery!))) : suppliers;
        if (pick.length !== 1) return { choices: (pick.length ? pick : suppliers).slice(0, 4).map((x) => ({
          label: x.name, sub: "مورد طلب الشراء",
          run: () => { setChoices([]); setResolved({ supplierId: x.id, branchId: factory.id,
            lines: useLines, detail: `طلب شراء من ${x.name}: ${useLines.map((l) => l.name).join("، ")}.` }); setAnswer(""); },
        })) };
        return { resolved: { supplierId: pick[0].id, branchId: factory.id, lines: useLines,
          detail: `طلب شراء من ${pick[0].name} للمصنع: ${useLines.map((l) => l.name).join("، ")}.` } };
      }
      if (v.action === "purchase-receive") {
        const open = data.purchases.filter((x) => ["ORDERED", "PARTIAL"].includes(x.status));
        if (!open.length) return { blocked: "مفيش طلب شراء مستني استلام." };
        const detailOf = (x: typeof open[number]) =>
          `استلام طلب ${x.code} من ${x.supplierName}: ${x.lines.map((l) => l.ingredientName).join("، ")} — إجمالي ${egp(x.totalPiasters)} جنيه.`;
        if (open.length > 1) return { choices: open.slice(0, 4).map((x) => ({
          label: `${x.code} · ${x.supplierName}`, sub: x.lines.map((l) => l.ingredientName).join("، "),
          run: () => { setChoices([]); setResolved({ entityId: x.id, detail: detailOf(x) }); setAnswer(""); },
        })) };
        return { resolved: { entityId: open[0].id, detail: detailOf(open[0]) } };
      }
      if (v.action === "stockout" || v.action === "count-line") {
        const m = findProduct(v.productQuery ?? "");
        if (m.kind === "none" && v.action === "count-line") {
          const line = data.countSession?.lines.find((l) =>
            normName(l.name).includes(normName(v.productQuery ?? "")));
          if (!line) return { blocked: "مش لاقي السطر ده في جلسة الجرد." };
          return { resolved: { entityId: line.id, detail: v.readback } };
        }
        if (m.kind !== "one") return { blocked: `مش لاقي صنف «${v.productQuery}» أو الاسم غامض — قول الاسم كامل.` };
        const prod = m.all[0];
        if (v.action === "count-line") {
          const line = data.countSession?.lines.find((l) => l.name === prod.name);
          if (!line) return { blocked: "مفيش جلسة جرد مفتوحة أو الصنف مش فيها." };
          return { resolved: { entityId: line.id, productId: prod.id, qtyMilli: v.qtyMilli, detail: v.readback } };
        }
        return { resolved: { productId: prod.id, branchId: data.user.branchId ?? factory.id,
          qtyMilli: v.qtyMilli, detail: `تسجيل نفاد ${prod.name} في فرعك؟` } };
      }
      if (v.action === "count-start")
        return { resolved: { branchId: data.user.branchId ?? factory.id, detail: v.readback } };
      if (v.action === "count-approve") {
        const cs = data.countSession;
        if (!cs) return { blocked: "مفيش جلسة جرد مفتوحة." };
        const uncounted = cs.lines.filter((l) => l.countedQtyMilli === null).length;
        if (uncounted) return { blocked: `في ${ar(uncounted)} سطر ما اتعدّش لسه.` };
        return { resolved: { entityId: cs.id,
          detail: `اعتماد جرد ${cs.code} وترحيل تسوياته؟` } };
      }
      if (v.action === "override")
        return { resolved: { detail: v.readback } };
      if (v.action === "message-ack" || v.action === "message-done") {
        const open = data.messages.filter((m) => m.status !== "DONE"
          && (v.action === "message-done" ? true : !m.ackedByMe));
        if (!open.length) return { blocked: "مفيش رسالة مفتوحة." };
        const detailOf = (m: typeof open[number]) => `${v.action === "message-done" ? "إنهاء" : "تأكيد شوفان"}: «${m.title}»؟`;
        if (open.length > 1) return { choices: open.slice(0, 4).map((m) => ({
          label: m.title, sub: m.priority === "URGENT" ? "عاجلة" : undefined,
          run: () => { setChoices([]); setResolved({ entityId: m.id, detail: detailOf(m) }); setAnswer(""); },
        })) };
        return { resolved: { entityId: open[0].id, detail: detailOf(open[0]) } };
      }
      if (v.action === "attendance") {
        const emps = data.growth.payroll.employees.filter((e) =>
          normName(e.name).includes(normName(v.nameQuery ?? "")));
        if (emps.length !== 1) return { blocked: emps.length
          ? "الاسم غامض — قول الاسم كامل." : `مش لاقي موظف «${v.nameQuery}».` };
        return { resolved: { entityId: emps[0].id,
          detail: `تسجيل ${emps[0].name} ${v.reason === "ABSENT" ? "غايب" : "حاضر"} النهاردة؟` } };
      }
      if (v.action === "delivery-advance") {
        const open = data.growth.delivery.orders.filter((o) =>
          !["DELIVERED", "CANCELLED", "RETURNED"].includes(o.status));
        if (!open.length) return { blocked: "مفيش طلب توصيل مفتوح." };
        const detailOf = (o: typeof open[number]) =>
          `تقديم توصيل ${o.code} بتاع ${o.customerName} — حالته ${o.status}، إجمالي ${egp(o.totalPiasters)} جنيه.`;
        if (open.length > 1) return { choices: open.slice(0, 4).map((o) => ({
          label: `${o.code} · ${o.customerName}`, sub: o.status,
          run: () => { setChoices([]); setResolved({ entityId: o.id, detail: detailOf(o) }); setAnswer(""); },
        })) };
        return { resolved: { entityId: open[0].id, detail: detailOf(open[0]) } };
      }
      if (v.action === "expense")
        return { resolved: { branchId: data.user.branchId ?? factory.id, detail: v.readback } };
      if (v.action === "markdown")
        return { resolved: { detail: v.readback } };
      if (v.action === "plan-execute") {
        const tasks = data.ops.decision?.planTasks ?? [];
        const f = v.productQuery
          ? tasks.filter((t) => normName(t.productName).includes(normName(v.productQuery!))) : tasks;
        if (!f.length) return { blocked: "مفيش مهمة خطة معتمدة مستنية تنفيذ بالاسم ده." };
        const detailOf = (t: typeof f[number]) =>
          `تنفيذ مهمة ${t.productName}: اتنفذ ${ar(t.executedBatches)} من ${ar(t.allocatedBatches)} تشغيلة. الفعلي هيتأكد من شاشة الإنتاج.`;
        if (f.length > 1) return { choices: f.slice(0, 4).map((t) => ({
          label: t.productName, sub: `${ar(t.executedBatches)} من ${ar(t.allocatedBatches)}`,
          run: () => { setChoices([]); setResolved({ entityId: t.id, detail: detailOf(t) }); setAnswer(""); },
        })) };
        return { resolved: { entityId: f[0].id, detail: detailOf(f[0]) } };
      }
      return {};
    }
    if (v.kind === "navigate") {
      const roles = SCREEN_ROLES[v.screen];
      if (roles && !roles.includes(role)) return { blocked: "الشاشة دي مش من صلاحيات دورك." };
      return { resolved: { detail: v.readback } };
    }
    return {};
  };

  const present = (v: VoiceIntent) => {
    // التنقّل خطوة قابلة للرجوع — تأكيدها بيخلي الصوت أبطأ من ضغطة أيقونة
    if (v.kind === "navigate") {
      const roles = SCREEN_ROLES[v.screen];
      if (roles && !roles.includes(role)) { setAnswer("الشاشة دي مش من صلاحيات دورك."); return; }
      // زبون واقف: التنقل لشاشات داخلية بيكشف أرقام — الكاشير بس
      if (customer && v.screen !== "pos") {
        setAnswer("ده شغل داخلي والزبون واقف. اقفل وضع زبون واقف الأول."); return;
      }
      go(v.screen); notify(v.readback); close(false); return; // من غير فوكس: Enter اللي نفّذ ما يرجعش يفتح اللوح
    }
    // أمر داخلي والزبون واقف: ما يتعرضش على الشاشة أصلًا، مش بس ما يتقالش
    const internalKind = (v.kind === "ops-action" && v.action !== "stockout" && v.action !== "markdown")
      || v.kind === "production" || v.kind === "transfer-approve" || v.kind === "transfer-create" || v.kind === "cake-advance" || v.kind === "message-send" || v.kind === "transfer-receive" || v.kind === "waste-record" || v.kind === "cake-deliver" || v.kind === "pos-recall";
    if (customer && internalKind) {
      setIntent(null); setResolved(null); setChoices([]);
      setAnswer("ده شغل داخلي والزبون واقف. اقفل وضع زبون واقف الأول.");
      return;
    }
    voiceKey.rotate(); // أمر جديد = مفتاح جديد؛ إعادة تأكيد نفس الأمر بنفس المفتاح
    setIntent(v); setPin(""); setChoices([]); setResolved(null); setAnswer("");
    if (v.kind === "production") {
      setActualText(v.actualQtyMilli ? String(v.actualQtyMilli / 1000) : "");
      setWasteReason(v.wasteReason ?? "");
    }
    const p = prepare(v);
    if (p.blocked && !p.choices?.length) { setIntent(null); setAnswer(p.blocked); lastAnswerRef.current = p.blocked; return; }
    if (p.blocked) setAnswer(p.blocked);
    if (p.choices?.length) {
      setChoices(p.choices);
      if (!p.blocked) setAnswer(L("قصدك أنهي واحد؟ قول الأول أو التاني، أو اختار:", "Which one? Say first or second, or pick:"));
      speak(L("قصدك أنهي واحد؟ قول الأول أو التاني.", "Which one? Say first or second."), en, relisten);
      return;
    }
    setResolved(p.resolved ?? null);
    lastIntentRef.current = v;
    // قراءة راجعة بالتفصيل، وبعدها سمع تاني للتأكيد بالصوت (الـPIN لمس بس)
    speak(p.resolved?.detail ?? v.readback, en, relisten);
    setTimeout(() => { if ("needsPin" in v && v.needsPin) pinRef.current?.focus(); }, 80);
  };

  const roleRefusal = (v: VoiceIntent) => isFactory
    ? L("دي مش من شغل المصنع. اسألني عن الهالك، خطة بكرة، احتياج الفروع، التورت للتحضير، أو سجّل إنتاج.",
        "That is not factory work. Ask me about waste, tomorrow's plan, branch needs, cakes to prepare, or record production.")
    : isCashier
      ? (v.kind === "production" ? L("الإنتاج من المصنع. اسألني عن باقي صنف أو التورت أو ورديتك.", "Production is the factory's job. Ask me about remaining stock, cakes, or your shift.")
        : v.kind === "transfer-approve" ? L("اعتماد التحويل من المدير أو المالك. طلبك مستني اعتمادهم.", "Transfer approval is for the manager or owner. Your request is awaiting them.")
        : v.kind === "cake-deliver" || v.kind === "transfer-receive" ? L("دي مش من صلاحيات دورك.", "That is not part of your role.")
        : L("دي من بيانات الإدارة. اسألني عن بيع فرعك، باقي صنف، التورت، المعلقات، أو الرسايل.", "That is management data. Ask me about your branch sales, remaining stock, cakes, held invoices, or messages."))
      : "الأمر ده مش متاح لدورك.";

  /* سؤال حر المحرك ما فهموش: RAG الخادم بيجاوب من بيانات المحل
     بمصادر، بنفس صلاحية الدور ووضع الزبون. لو مفيش دليل أو الشبكة
     واقعة، رسالة «مش فاهم» الأصلية هي اللي بتتقال — مفيش اختراع. */
  const ragFallback = async (trimmed: string, fallbackMsg: string) => {
    const gen = genRef.current;
    setBusy(true);
    try {
      const rag = await askRag(trimmed, en ? "en" : "ar", customerRef.current);
      // اتبدّل الوضع أثناء الانتظار: النتيجة القديمة ما تظهرش ولا تتقال
      if (gen !== genRef.current) return;
      if (rag && rag.status !== "unknown") {
        const a = en ? translateText(rag.answer) : rag.answer;
        setAnswer(a); setCitations(rag.citations);
        // غموض بخيارات قابلة اختيار لمسًا وصوتًا (الأول/التاني)
        setChoices(rag.status === "ambiguous" && rag.options?.length
          ? rag.options.map((o) => ({ label: o,
              run: () => { setChoices([]); void ragFallback(o, a); } }))
          : []);
        lastAnswerRef.current = a; lastAnswerSafeRef.current = rag.customerSafe;
        if (!(customerRef.current && !rag.customerSafe)) speak(a, en, relisten);
        return;
      }
      setAnswer(fallbackMsg); lastAnswerRef.current = fallbackMsg;
    } finally { setBusy(false); }
  };

  const handle = (raw: string) => {
    if (busy) return; // أمر جديد أثناء التنفيذ ما يتداسش ولا يتداس عليه في الـfinally
    const trimmed = raw.trim(); if (!trimmed) return;
    setText(trimmed); setCitations([]);
    // اختيار بالصوت: «الأول / التاني / ٢» بدل لمس الاختيارات وإيديه وسخة
    if (choices.length) {
      const ord: Record<string, number> = { "الأول": 0, "الاول": 0, "أول": 0, "first": 0, "١": 0, "1": 0,
        "التاني": 1, "الثاني": 1, "تاني": 1, "second": 1, "٢": 1, "2": 1,
        "التالت": 2, "الثالث": 2, "third": 2, "٣": 2, "3": 2,
        "الرابع": 3, "fourth": 3, "٤": 3, "4": 3 };
      const key = trimmed.replace(/[؟?.!]/g, "").trim().toLowerCase();
      if (key in ord && choices[ord[key]]) { choices[ord[key]].run(); return; }
    }
    // الفعلي وسبب الهالك بالصوت أثناء تأكيد إنتاج: «الفعلي ٤٨» / «السبب فرن سخن»
    if (intent?.kind === "production") {
      const act = trimmed.match(/(?:الفعلي|فعلي|actual)\s*([\d٠-٩]+(?:[.,٫][\d٠-٩]+)?)/i);
      const why = trimmed.match(/(?:السبب|سبب الهالك|because|reason)\s+(.+)/i);
      if (act || why) {
        if (act) setActualText(act[1].replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace("٫", "."));
        if (why) setWasteReason(why[1].trim());
        const msg = L("تمام، اتسجل. أكّد برقمك السري.", "Got it. Confirm with your PIN.");
        setAnswer(msg); speak(msg, en); pinRef.current?.focus(); return;
      }
    }
    // سؤال مركّب يتجاوب مركّب: «بيعنا كام والهامش كام؟» إجابتين مش واحدة
    const parts = trimmed.split(/\s+و(?=(?:الهامش|المبيعات|بيعنا|الهالك|المصروفات|الموردين|الدرج|التورت|الرسايل|خطة|أحسن|احسن|أضعف|اضعف|صافي|الهدف|الورديات|التحويلات|الصلاحية|باقي|سعر))|\s+and\s+(?=(?:the\s+)?(?:margin|sales|waste|expenses|suppliers|drawer|cakes|messages|forecast|best|weakest|net|target|shifts|transfers|stock|price))/i).map((s) => s.trim()).filter(Boolean);
    if (parts.length > 1) {
      const topics = parts.map((s) => parseVoice(s, { lastIntent: lastIntentRef.current }))
        .filter((x) => x.kind === "query") as Extract<VoiceIntent, { kind: "query" }>[];
      const uniq = [...new Map(topics.map((x) => [`${x.topic}:${x.productQuery ?? ""}`, x])).values()];
      if (uniq.length > 1 && uniq.every((x) => roleCan(role, x))) {
        setIntent(null); setResolved(null); setChoices([]);
        const a = uniq.map((x) => answerQuery(x.topic, x.productQuery)).join(" ");
        setAnswer(a); lastAnswerRef.current = a;
        lastAnswerSafeRef.current = uniq.every((x) => customerSafe(x.topic));
        if (!(customer && !lastAnswerSafeRef.current)) speak(a, en);
        return;
      }
    }
    const v = parseVoice(trimmed, { lastIntent: lastIntentRef.current });
    if (v.kind === "control") {
      if (v.action === "cancel") {
        setIntent(null); setResolved(null); setChoices([]); setPin(""); stopSpeak(); lastIntentRef.current = null;
        setAnswer(v.readback); lastAnswerRef.current = v.readback; return;
      }
      if (v.action === "undo") {
        if (intent) { setIntent(null); setResolved(null); setChoices([]); setPin(""); lastIntentRef.current = null; setAnswer("اتلغى الأمر قبل ما يتنفذ."); return; }
        if (lastAddedRef.current) {
          const added = lastAddedRef.current; lastAddedRef.current = null;
          posAction({ type: "undo-add", items: added.items });
          go("pos"); close(false);
          notify(L(`اتشالت ${added.name} من الفاتورة`, `Removed ${added.name} from the invoice`)); return;
        }
        setAnswer("مفيش حاجة أتراجع عنها."); return;
      }
      if (v.action === "repeat") {
        const last = lastAnswerRef.current || resolved?.detail || "";
        if (!last) { setAnswer("لسه ما قلتش حاجة أكررها."); return; }
        if (customer && !lastAnswerSafeRef.current) { setAnswer("مش هكرر أرقام داخلية والزبون واقف."); return; }
        setAnswer(last); speak(last, en); return;
      }
      if (v.action === "help") {
        const list = (VOICE_EXAMPLES_BY_ROLE[role] ?? VOICE_EXAMPLES_BY_ROLE.OWNER)
          .map((e) => `«${en ? e.commandEn : e.command}»`).join("، ");
        setAnswer(en ? `Try: ${list}. Say “cancel” or “undo” anytime.`
          : `جرّب: ${list}. وقول «إلغاء» أو «تراجع» في أي وقت.`);
        return;
      }
      if (v.action === "customer-off") {
        // قفل وضع الزبون بلمس/PIN بس — صوت الزبون نفسه ما يقفلوش
        const msg = L("قفل وضع زبون واقف باللمس والرقم السري بس، مش بالصوت.",
          "Customer-present mode is turned off by touch and PIN only, not by voice.");
        setAnswer(msg); lastAnswerRef.current = msg; return;
      }
      if (v.action === "customer-on") {
        const on = true;
        setCustomer(on); customerRef.current = on;
        if (on) clearStale();
        setAnswer(v.readback); lastAnswerRef.current = v.readback;
        lastAnswerSafeRef.current = true; speak(v.readback, en); return;
      }
      if (v.action === "confirm") {
        if (choices.length) { setAnswer("اختار الأول من الاختيارات اللي تحت."); return; }
        if (!intent) { setAnswer("مفيش أمر مستني تأكيد. قول أمرك الأول."); return; }
        if ("needsPin" in intent && intent.needsPin) {
          setAnswer("التأكيد الصوتي ما بيغنيش عن الرقم السري — اكتبه واضغط أكّد.");
          pinRef.current?.focus(); return;
        }
        void confirm(); return;
      }
    }
    if (!roleCan(role, v)) {
      setIntent(null); setResolved(null); setChoices([]);
      const msg = roleRefusal(v); setAnswer(msg); lastAnswerRef.current = msg; return;
    }
    if (v.kind === "ask") {
      setIntent(null); setResolved(null); setChoices([]);
      void ragFallback(v.query, L("دي مش موجودة في بيانات السيستم، فمش هخمن.",
        "That is not in the system data, so I won't guess."));
      return;
    }
    if (v.kind === "query") {
      setIntent(null); setResolved(null); setChoices([]);
      const a = answerQuery(v.topic, v.productQuery);
      // صنف مكتوب بغلطة إملائية: الـRAG بيصحح ويلاقيه بدل «مش لاقي»
      if (a.startsWith("مش لاقي صنف")) { void ragFallback(trimmed, a); return; }
      setAnswer(a); lastAnswerRef.current = a; lastAnswerSafeRef.current = customerSafe(v.topic) || v.topic === "cakes" || v.topic === "messages";
      if (!(customer && !customerSafe(v.topic) && v.topic !== "cakes" && v.topic !== "messages")) speak(a, en);
      return;
    }
    if (v.kind === "clarify") {
      setIntent(null); setResolved(null);
      const clarifyMsg = en
        ? (v.code === "bare-product" ? "Add it to the invoice, or ask how much is left? Pick below."
          : v.code === "large-qty" ? "That is a large quantity — grams or kilos for real? Pick below."
          : v.code === "zero-qty" ? "Quantity is zero — say a quantity above zero."
          : "I need a bit more detail — pick below or say it again with the item and quantity.")
        : v.readback;
      setAnswer(clarifyMsg); lastAnswerRef.current = clarifyMsg;
      if (false) {
        setChoices([]);
      } else {
        setChoices(v.options.map((o) => ({
          label: en ? o.replace(/^ضيف /, "Add ").replace(/^باقي /, "Remaining ").replace(/ كام$/, " — how much is left?") : o,
          run: () => handle(o),
        })));
      }
      speak(clarifyMsg, en, relisten); return;
    }
    if (v.kind === "unknown") {
      setIntent(null); setResolved(null); setChoices([]);
      const msg = !v.readback.startsWith("مش فاهم")
        ? L(v.readback, "There is no previous order to repeat. Say the item and quantity first.")
        : isFactory
        ? L("مش فاهم الأمر. جرّب: انتج تشغيلة بسبوسة، أو ننتج إيه بكرة، أو الفروع ناقصها إيه، أو الهالك كام.",
            "I did not understand. Try: produce a batch of basbousa, what should we produce tomorrow, what do the branches need, or what is the waste.")
        : isCashier
          ? L("مش فاهم الأمر. جرّب: ضيف نص كيلو كنافة، أو باقي البسبوسة كام، أو المعلقات إيه، أو التورت اللي تسليمها النهاردة إيه.",
              "I did not understand. Try: add half a kilo kunafa, how much basbousa is left, what held invoices do I have, or which cakes are due today.")
          : "مش فاهم الأمر. جرّب: كلمني عن النهاردة، أو إيه اللي مستني قراري، أو بيعنا كام والهامش كام، أو اعتمد التحويل اللي مستني.";
      if (v.readback.startsWith("مش فاهم")) { void ragFallback(trimmed, msg); return; }
      setAnswer(msg); lastAnswerRef.current = msg; return;
    }
    present(v);
  };

  /* ---------- ميكروفون: نتيجة نهائية بس، بدائل، أخطاء مفهومة ---------- */
  const listen = () => {
    const w = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) { setMicError(L("المتصفح ده ما فيهوش تعرّف صوت — اكتب الأمر تحت.", "This browser has no speech recognition — type the command below.")); inputRef.current?.focus(); return; }
    if (!window.isSecureContext) { setMicError(L("الميكروفون محتاج اتصال آمن — اكتب الأمر تحت.", "Microphone needs a secure connection — type below.")); return; }
    try { recRef.current?.abort(); } catch { /* */ }
    const rec = new Ctor();
    rec.lang = recLang === "en" ? "en-US" : "ar-EG";
    rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 3;
    rec.onresult = (e) => {
      const result = e.results[e.results.length - 1];
      const alts = Array.from({ length: result.length }, (_, i) => result[i].transcript);
      setText(alts[0] ?? "");
      if (!result.isFinal) return; // المؤقت للعرض بس — التنفيذ من النهائي
      voiceDrivenRef.current = true;
      setMicError("");
      // لو أول بديل مش مفهوم، جرّب البدائل قبل ما نقول مش فاهم
      const best = alts.find((a) => parseVoice(a, { lastIntent: lastIntentRef.current }).kind !== "unknown") ?? alts[0];
      if (best) handle(best);
    };
    rec.onerror = (e) => {
      setListening(false);
      if (e.error === "aborted") return;
      const msg = e.error === "not-allowed" || e.error === "service-not-allowed"
        ? L("الميكروفون مقفول للموقع ده. افتح إذن الميكروفون من المتصفح، أو اكتب الأمر تحت.", "Microphone is blocked for this site. Allow it in the browser, or type below.")
        : e.error === "no-speech"
          ? L("ما سمعتش حاجة. قرّب من الميكروفون وجرّب تاني، أو اكتب الأمر.", "I heard nothing. Move closer and retry, or type the command.")
          : e.error === "audio-capture"
            ? L("مفيش ميكروفون شغال على الجهاز — اكتب الأمر تحت.", "No working microphone on this device — type below.")
            : L("الصوت وقف. جرّب تاني أو اكتب الأمر تحت.", "Voice stopped. Retry or type below.");
      setMicError(msg); setAnswer(msg);
    };
    rec.onend = () => setListening(false);
    recRef.current = rec;
    try { setListening(true); rec.start(); }
    catch { setListening(false); setMicError(L("الصوت مش جاهز دلوقتي — اكتب الأمر تحت.", "Voice is not ready — type below.")); }
  };

  const confirm = async () => {
    if (!intent || busy || choices.length) return;
    if (customer && (["production", "transfer-approve", "transfer-create", "cake-advance",
      "message-send", "transfer-receive", "waste-record", "cake-deliver", "pos-recall"].includes(intent.kind)
      || (intent.kind === "ops-action" && intent.action !== "stockout" && intent.action !== "markdown"))) {
      setAnswer("ده شغل داخلي والزبون واقف. اقفل وضع زبون واقف الأول."); return;
    }
    setBusy(true);
    try {
      let stepUpToken: string | undefined;
      if ("needsPin" in intent && intent.needsPin) {
        const action = intent.kind === "ops-action"
          ? intent.action === "decision-approve" ? "decision-approve"
            : intent.action === "purchase-order" || intent.action === "purchase-receive" ? "purchase"
            : intent.action === "count-start" || intent.action === "count-approve" ? "count"
            : intent.action === "expense" ? "expense"
            : intent.action === "plan-execute" ? "production" : "voice"
          : intent.kind === "production" ? "production"
          : intent.kind === "transfer-approve" ? "transfer-approve"
          : intent.kind === "transfer-receive" ? "transfer-receive"
          : intent.kind === "waste-record" ? "waste-record"
          : intent.kind === "cake-deliver" ? "cake-deliver" : "cake-advance";
        const entityId = intent.kind === "ops-action"
          ? resolved?.entityId ?? resolved?.supplierId ?? resolved?.branchId
          : intent.kind === "production" ? resolved?.recipeId
          : intent.kind === "transfer-approve" || intent.kind === "transfer-receive" ? resolved?.transferId
          : intent.kind === "waste-record" ? resolved?.productId
          : resolved?.cakeId;
        const ok = await verifyPinAction(pin, action, entityId ? { entityId } : undefined);
        if (!ok.ok) { notify(ok.error, true); setPin(""); pinRef.current?.focus(); return; }
        stepUpToken = ok.token;
      }
      if (intent.kind === "navigate") { go(intent.screen); notify(intent.readback); close(false); }
      else if (intent.kind === "pos-add") {
        if (!resolved?.posItems?.length) { notify("اختار الصنف الأول", true); return; }
        go("pos");
        for (const x of resolved.posItems) posAdd(x.productId, x.qtyMilli);
        lastAddedRef.current = { name: resolved.posItems.map((x) => x.name).join(" و"),
          items: resolved.posItems.map((x) => ({ productId: x.productId, qtyMilli: x.qtyMilli })) };
        notify(L(`اتضافت ${lastAddedRef.current.name} للفاتورة — البيع بيتم من الشاشة`, `Added ${lastAddedRef.current.name} to the invoice — checkout stays on screen`));
        close(false);
      } else if (intent.kind === "production") {
        if (!resolved?.recipeId) { notify("اختار الوصفة الأول", true); return; }
        const factory = data.branches.find((b) => b.kind === "FACTORY") ?? data.branches[0];
        const r = data.recipes.find((x) => x.id === resolved.recipeId)!;
        const expected = r.yieldQtyMilli * intent.batches;
        // الفعلي لازم يتقال/يتكتب صراحة — افتراضه = المتوقع بيخفي الهالك
        if (!actualText.trim()) { notify(L("اكتب أو قول الناتج الفعلي اللي طلع فعلًا", "Enter or say the actual output"), true); return; }
        const actualQtyMilli = qtyOk(actualText) ? milliOf(actualText) : 0;
        if (!Number.isFinite(actualQtyMilli) || actualQtyMilli <= 0) { notify(L("اكتب الناتج الفعلي اللي طلع", "Enter the actual output"), true); return; }
        if (actualQtyMilli < expected && !wasteReason.trim()) { notify(L("الناتج أقل من المتوقع — اكتب سبب الهالك", "Output below expected — enter the waste reason"), true); return; }
        const res = await productionAction({
          recipeId: r.id, branchId: factory.id, batchCount: intent.batches,
          actualQtyMilli, wasteReason: wasteReason.trim() || undefined, stepUpToken,
          idempotencyKey: voiceKey.key,
        });
        if (!res.ok) { notify(res.error, true); return; }
        notify(res.message ?? "اتسجل الإنتاج"); refresh();
      } else if (intent.kind === "transfer-approve") {
        if (!resolved?.transferId) { notify("اختار التحويل الأول", true); return; }
        const res = await transferApproveAction(resolved.transferId, stepUpToken);
        if (!res.ok) { notify(res.error, true); return; }
        notify("اتعتمد التحويل"); refresh();
      } else if (intent.kind === "transfer-create") {
        if (!resolved?.productId || !resolved.branchId || !resolved.qtyMilli) { notify("اختار الصنف والفرع الأول", true); return; }
        const from = factoryBranch ?? data.branches[0];
        const res = await transferCreateAction({
          fromBranchId: from.id, toBranchId: resolved.branchId,
          lines: [{ productId: resolved.productId, qtyMilli: resolved.qtyMilli }],
          idempotencyKey: voiceKey.key,
        });
        if (!res.ok) { notify(res.error, true); return; }
        notify(res.message ?? "اتعمل التحويل ومستني اعتماد المدير"); refresh();
      } else if (intent.kind === "message-send") {
        const res = await messageCreateAction({
          kind: intent.scope === "all" ? "ANNOUNCE" : "TASK", priority: "NORMAL",
          title: intent.text.slice(0, 80), body: intent.text,
          branchId: intent.scope === "all" ? undefined : resolved?.branchId,
        });
        if (!res.ok) { notify(res.error, true); return; }
        notify("اتبعتت الرسالة جوه السيستم"); refresh();
      } else if (intent.kind === "transfer-receive") {
        if (!resolved?.transferId) { notify(L("اختار التحويل الأول", "Pick the transfer first"), true); return; }
        const res = await transferReceiveAction(resolved.transferId, undefined, stepUpToken);
        if (!res.ok) { notify(res.error, true); return; }
        notify(res.message ?? "اتستلم التحويل"); refresh();
      } else if (intent.kind === "waste-record") {
        const wasteBranchId = resolved?.branchId ?? data.user.branchId;
        if (!resolved?.productId || !resolved.qtyMilli || !wasteBranchId) { notify(L("اختار الصنف والفرع الأول", "Pick the item and branch first"), true); return; }
        const res = await wasteAction({ branchId: wasteBranchId, productId: resolved.productId, qtyMilli: resolved.qtyMilli, reason: intent.reason, stepUpToken, idempotencyKey: voiceKey.key });
        if (!res.ok) { notify(res.error, true); return; }
        notify(res.message ?? "اتسجل الهالك"); refresh();
      } else if (intent.kind === "cake-deliver") {
        if (!resolved?.cakeId) { notify(L("اختار الطلب الأول", "Pick the order first"), true); return; }
        const res = await cakeCollectAction(resolved.cakeId, stepUpToken, { idempotencyKey: voiceKey.key });
        if (!res.ok) { notify(res.error, true); return; }
        notify(res.message ?? "اتسلّم واتقبض الباقي"); refresh();
      } else if (intent.kind === "pos-hold") {
        posAction({ type: "hold" }); go("pos"); close(false);
      } else if (intent.kind === "pos-recall") {
        if (!resolved?.heldId) { notify(L("اختار المعلقة الأول", "Pick the held invoice first"), true); return; }
        posAction({ type: "recall", heldId: resolved.heldId }); go("pos"); close(false);
      } else if (intent.kind === "pos-remove") {
        if (!resolved?.productId) { notify(L("اختار الصنف الأول", "Pick the item first"), true); return; }
        posAction({ type: "remove", productId: resolved.productId }); go("pos"); close(false);
      } else if (intent.kind === "pos-discount") {
        posAction({ type: "discount", pct: intent.pct }); go("pos"); close(false);

      } else if (intent.kind === "ops-action") {
        const done = (res: { ok: boolean; error?: string; message?: string }, msg: string) => {
          if (!res.ok) { notify(res.error ?? "حصل خطأ", true); return false; }
          notify(res.message ?? msg); refresh(); return true;
        };
        if (intent.action === "decision-approve") {
          if (!done(await approveDecisionPlanAction(intent.scenario ?? "balanced",
            { idempotencyKey: voiceKey.key, stepUpToken }), "اتعتمد قرار بكرة")) return;
        } else if (intent.action === "purchase-order") {
          if (!resolved?.supplierId || !resolved.lines?.length) { notify("اختار المورد الأول", true); return; }
          if (!done(await createPurchaseOrderAction({ supplierId: resolved.supplierId,
            branchId: resolved.branchId ?? factoryBranch?.id ?? "",
            lines: resolved.lines, idempotencyKey: voiceKey.key, stepUpToken }),
            "اتعمل طلب الشراء")) return;
        } else if (intent.action === "purchase-receive") {
          if (!resolved?.entityId) { notify("اختار طلب الشراء الأول", true); return; }
          if (!done(await receivePurchaseOrderAction({ purchaseId: resolved.entityId,
            idempotencyKey: voiceKey.key, stepUpToken }), "اتستلم طلب الشراء")) return;
        } else if (intent.action === "stockout") {
          if (!resolved?.productId || !resolved.branchId) { notify("اختار الصنف الأول", true); return; }
          if (!done(await stockoutAction({ branchId: resolved.branchId,
            productId: resolved.productId, qtyMilli: intent.qtyMilli,
            idempotencyKey: voiceKey.key }), "اتسجل النفاد")) return;
        } else if (intent.action === "count-start") {
          if (!done(await countStartAction({ branchId: resolved?.branchId ?? data.user.branchId ?? "",
            stepUpToken }), "بدأ الجرد الأعمى")) return;
        } else if (intent.action === "count-line") {
          if (!resolved?.entityId || !data.countSession) { notify("مفيش جلسة جرد مفتوحة", true); return; }
          if (!done(await countLineAction({ sessionId: data.countSession.id,
            lineId: resolved.entityId, countedQtyMilli: intent.qtyMilli ?? 0,
            recount: intent.reason === "recount" }), "اتسجل العدّ")) return;
        } else if (intent.action === "count-approve") {
          if (!resolved?.entityId) { notify("مفيش جلسة جرد", true); return; }
          if (!done(await countApproveAction({ sessionId: resolved.entityId, stepUpToken }),
            "اتعتمد الجرد")) return;
        } else if (intent.action === "override") {
          const d = new Date(); const planDate = d.toISOString().slice(0, 10);
          if (!done(await planOverrideAction({ planDate, field: "voice",
            reason: intent.reason ?? "", stage: "EXECUTION" }), "اتسجل التجاوز")) return;
        } else if (intent.action === "message-ack") {
          if (!resolved?.entityId) { notify("اختار الرسالة الأول", true); return; }
          if (!done(await messageAckAction(resolved.entityId), "اتأكد شوفان الرسالة")) return;
        } else if (intent.action === "message-done") {
          if (!resolved?.entityId) { notify("اختار المهمة الأول", true); return; }
          if (!done(await messageDoneAction(resolved.entityId), "خلصت المهمة")) return;
        } else if (intent.action === "attendance") {
          if (!resolved?.entityId) { notify("اختار الموظف الأول", true); return; }
          if (!done(await attendanceMarkAction(resolved.entityId, intent.reason ?? "PRESENT"),
            "اتسجل الحضور")) return;
        } else if (intent.action === "delivery-advance") {
          if (!resolved?.entityId) { notify("اختار طلب التوصيل الأول", true); return; }
          if (!done(await deliveryAdvanceAction(resolved.entityId,
            { idempotencyKey: voiceKey.key }), "اتقدم طلب التوصيل")) return;
        } else if (intent.action === "expense") {
          if (!done(await expenseAction({ branchId: resolved?.branchId,
            category: "مصروف صوتي", amountPiasters: intent.amountPiasters ?? 0,
            note: intent.nameQuery, stepUpToken, idempotencyKey: voiceKey.key }),
            "اتسجل المصروف")) return;
        } else if (intent.action === "markdown") {
          posAction({ type: "markdown", pct: intent.pct, reason: intent.reason });
          go("pos"); close(false); return;
        } else if (intent.action === "plan-execute") {
          // الفعلي وسبب الهالك من شاشة الإنتاج — الصوت ما يخترعش ناتج
          go("production"); close(false);
          notify("افتح مهمة الخطة واكتب الفعلي اللي طلع فعلًا"); return;
        }
      } else if (intent.kind === "cake-advance") {
        if (!resolved?.cakeId) { notify("اختار الطلب الأول", true); return; }
        const cake = data.cakes.find((c) => c.id === resolved.cakeId);
        const res = await cakeAdvanceAction(resolved.cakeId, stepUpToken,
          { expectedStatus: cake?.status, idempotencyKey: voiceKey.key });
        if (!res.ok) { notify(res.error, true); return; }
        notify("اتقدم طلب التورتة"); refresh();
      }
      voiceKey.rotate();
      setIntent(null); setResolved(null); setText(""); setPin("");
    } catch (e) { notify(e instanceof Error ? e.message : "حصل خطأ", true); }
    finally { setBusy(false); }
  };

  const toggle = () => {
    const next = !open;
    clearStale();
    setOpen(next); openRef.current = next;
    if (next) setTimeout(() => { if (supported) listen(); else inputRef.current?.focus(); }, 80);
    else voiceDrivenRef.current = false;
  };
  const actionable = intent && intent.kind !== "query" && intent.kind !== "ask" && intent.kind !== "unknown" && intent.kind !== "clarify" && intent.kind !== "control";
  const needsPin = Boolean(actionable && intent && "needsPin" in intent && intent.needsPin);
  const status = listening ? L("الصوت بيسمعك… اتكلم", "Listening… speak now")
    : choices.length ? L("اختار واحد من اللي تحت", "Pick one below")
    : actionable ? L("راجع وأكّد، أو قول إلغاء", "Review and confirm, or say cancel")
    : answer ? "" : L("دوس واتكلم", "Tap and speak");
  const examples = VOICE_EXAMPLES_BY_ROLE[role] ?? VOICE_EXAMPLES_BY_ROLE.OWNER;

  /* ١٦ الصوت: لوح كبير من فوق الشمال — اسمع / أكد برقم سري / بيعمل إيه */
  return <div className="relative">
    <button ref={triggerRef} onClick={toggle} aria-label={L("اتكلم", "Speak")} title={L("اتكلم", "Speak")}
      aria-expanded={open} aria-haspopup="dialog" aria-controls="voice-dialog"
      className={`fixed ${screen === "pos" ? "bottom-44 lg:bottom-6" : "bottom-24 lg:bottom-6"} left-4 lg:left-6 z-50 w-14 h-14 rounded-full bg-accent text-onaccent ds-elev-pop grid place-items-center hover:bg-accentlight transition-transform hover:scale-105 active:scale-95 focus-visible:outline-4 focus-visible:outline-offset-2`}>
      <Mic size={24} /><span className="sr-only">{L("اتكلم", "Speak")}</span>
    </button>
    {open && <div aria-hidden onClick={() => close()} className="fixed inset-0 z-30 bg-black/45" />}
    {open && <div ref={dialogRef} id="voice-dialog" role="dialog" aria-modal="true" aria-label={L("الصوت", "Voice")}
      className="fixed inset-x-2.5 top-2.5 sm:inset-x-3 sm:top-6 lg:inset-x-auto lg:left-1/2 lg:-translate-x-1/2 lg:top-6 z-40 w-auto lg:w-[1160px] max-w-none lg:max-w-[calc(100vw-48px)] max-h-[calc(100dvh-20px)] sm:max-h-[calc(100dvh-120px)] lg:max-h-[calc(100dvh-120px)] overflow-y-auto scroll-thin bg-porcelain text-ink rounded-lg sm:rounded-lg ds-elev-modal p-3.5 sm:p-6">
      <div className="flex flex-wrap items-center px-3 pb-5 gap-x-4 gap-y-3">
        <span className="text-2xl font-bold whitespace-nowrap">{L("الصوت", "Voice")}</span>
        <div className="ms-auto flex items-center gap-2" role="group" aria-label={L("لغة الكلام", "Speech language")}>
          {(["ar", "en"] as const).map((lng) => (
            <button key={lng} aria-pressed={recLang === lng}
              onClick={() => { setRecLang(lng); recRef.current?.stop(); }}
              className={`min-h-[52px] px-4 sm:px-5 rounded-lg text-base font-bold whitespace-nowrap shrink-0 ${recLang === lng ? "bg-accent text-onaccent" : "bg-panel2 text-grey"}`}>
              {lng === "ar" ? <span data-no-i18n>مصري</span> : "English"}
            </button>))}
          <button aria-label={L("اقفل", "Close")} onClick={() => close()}
            className="w-[52px] h-[52px] shrink-0 grid place-items-center rounded-lg bg-panel2 text-grey hover:text-ink"><X size={24} /></button>
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] gap-3 items-start">
        {/* اسمع */}
        <section className="bg-panel rounded-lg px-5 sm:px-9 py-7 sm:py-9 flex flex-col items-center text-center">
          <p aria-live="polite" className="text-lg font-semibold text-grey min-h-[28px]">
            {supported ? status : L("المتصفح ده ما فيهوش تعرّف صوت — اكتب الأمر", "No speech recognition here — type the command")}</p>
          <button onClick={listening ? () => recRef.current?.stop() : listen} disabled={!supported || busy} title={(!supported || busy) ? "كمّل البيانات المطلوبة الأول" : undefined}
            aria-label={listening ? L("وقف السمع", "Stop listening") : L("اضغط واتكلم", "Tap and speak")}
            aria-pressed={listening}
            className={`mt-5 w-[92px] h-[92px] rounded-full ds-press-lg grid place-items-center text-onaccent bg-accent focus-visible:outline-4 focus-visible:outline-offset-4 ${listening ? "ring-8 ring-peachsoft animate-pulse" : ""}`}>
            {/* وهو بيسمع الأيقونة ميكروفون مفتوح نابض — علامة الكتم بتقول للعامل «مقفول» وهو شغال */}
            <Mic size={56} /></button>
          {micError && <p role="alert" className="mt-6 text-lg font-semibold text-danger">{micError}</p>}
          <div aria-live="polite" className="mt-7 w-full min-h-[118px] rounded-lg bg-panel2 px-5 sm:px-7 py-6 text-start flex items-center">
            {answer
              ? <div className="w-full">
                  <p className="text-2xl sm:text-3xl leading-[1.75] font-bold">{answer}</p>
                  <RagCitations citations={citations} locale={en ? "en" : "ar"} />
                </div>
              : text
                ? <p className="text-2xl sm:text-2xl leading-[1.7] font-semibold">«{text}»</p>
                : <p className="text-2xl leading-[1.7] text-grey font-semibold">{status}</p>}
          </div>
          <div className="mt-auto pt-9 w-full">
            <div className="flex items-center gap-3">
              <input ref={inputRef} value={text} disabled={busy} title={(busy) ? "بيتنفذ دلوقتي" : undefined} onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handle(text)}
                placeholder={L("أو اكتب الأمر…", "Or type the command…")} aria-label={L("اكتب الأمر", "Type the command")}
                className="flex-1 min-w-0 h-[64px] px-4 sm:px-6 rounded-lg bg-panel2 outline-none text-lg font-medium placeholder:text-grey focus-visible:ring-4" />
              <button onClick={() => handle(text)} disabled={busy} title={(busy) ? "بيتنفذ دلوقتي" : undefined} className="min-h-[64px] px-5 sm:px-7 rounded-lg bg-accent text-onaccent text-lg font-bold shrink-0 ds-press">{L("نفذ", "Go")}</button>
            </div>
            
          </div>
        </section>

        {/* التأكيد الغامق يظهر وقت التنفيذ بس — غير كده أمثلة شغل */}
        {(choices.length > 0 || actionable) ? <section className="bg-night text-nighttext rounded-lg px-5 sm:px-8 py-7 sm:py-8 flex flex-col">
          <span className="self-start px-5 py-2 rounded-lg bg-white/12 text-base font-semibold">{L("تأكيد قبل التنفيذ", "Confirm before it runs")}</span>
          {choices.length ? <>
            <p className="mt-8 text-3xl font-bold leading-snug">{answer || L("قصدك أنهي واحد؟", "Which one?")}</p>
            <div className="flex flex-col gap-3 mt-6">
              {choices.map((c) => (
                <button key={c.label} onClick={c.run} disabled={busy} title={(busy) ? "بيتنفذ دلوقتي" : undefined}
                  className="text-start min-h-[72px] rounded-lg bg-panel2 text-ink px-6 py-4 hover:bg-white focus-visible:outline-4">
                  <span data-no-i18n className="block text-2xl font-bold leading-snug">{c.label}</span>
                  {c.sub && <span className="block mt-1 text-base text-grey">{c.sub}</span>}
                </button>))}
              <button onClick={() => handle(L("إلغاء", "cancel"))}
                className="min-h-[64px] rounded-lg bg-white/12 text-white font-bold text-lg">{L("إلغاء", "Cancel")}</button>
            </div>
          </> : actionable && intent ? <>
            <p aria-live="polite" className="mt-8 text-3xl sm:text-3xl font-bold leading-snug">{resolved?.detail ?? intent.readback}</p>
            <p className="text-xl text-nightgrey mt-3">
              {needsPin ? L("أكد برقمك السري؟ الرقم لمرة واحدة وللعملية دي بس.", "Confirm with your PIN — one time, this action only.")
                : L("أكد على الشاشة قبل ما يتنفذ.", "Confirm on screen before it runs.")}</p>
            {intent.kind === "production" && resolved?.recipeId && (() => {
              const r = data.recipes.find((x) => x.id === resolved.recipeId);
              const expected = r ? r.yieldQtyMilli * intent.batches : 0;
              return <div className="mt-6 flex flex-col gap-3">
                <label className="text-lg font-semibold">{L(`الناتج الفعلي اللي طلع فعلًا (المتوقع ${qtyLabel(expected, r?.sellBy ?? "WEIGHT")}) — عدّله لو مختلف`, "Actual output — edit if it differs")}
                  <input value={actualText} onChange={(e) => setActualText(e.target.value)} inputMode="decimal"
                    placeholder={String(expected / 1000)} aria-label={L("الناتج الفعلي", "Actual output")}
                    className="mt-2 h-[64px] w-full px-6 rounded-lg bg-panel2 text-ink outline-none text-2xl font-bold placeholder:text-grey focus-visible:ring-4" /></label>
                <input value={wasteReason} onChange={(e) => setWasteReason(e.target.value)}
                  placeholder={L("سبب الهالك لو الناتج أقل…", "Waste reason if output is lower…")} aria-label={L("سبب الهالك", "Waste reason")}
                  className="h-[64px] w-full px-6 rounded-lg bg-panel2 text-ink outline-none text-lg placeholder:text-grey focus-visible:ring-4" />
              </div>; })()}
            {needsPin &&
              <input ref={pinRef} value={pin} autoComplete="off" maxLength={8}
                onChange={(e) => setPin(pinDigits(e.target.value))}
                onKeyDown={(e) => e.key === "Enter" && pin.length >= 4 && void confirm()}
                inputMode="numeric" type="password" placeholder="••••" aria-label={L("الرقم السري", "PIN")}
                className="mt-7 h-[76px] w-full px-6 rounded-lg bg-panel2 text-ink outline-none text-2xl font-bold text-center tracking-[.4em] placeholder:text-grey focus-visible:ring-4" />}
            <div className="flex gap-3 mt-6">
              <button onClick={() => void confirm()} disabled={busy || (needsPin && pin.length < 4)} title={(busy || (needsPin && pin.length < 4)) ? "كمّل البيانات المطلوبة الأول" : undefined}
                className="flex-1 min-h-[72px] rounded-lg bg-white text-brand font-bold text-2xl inline-flex items-center justify-center gap-2.5 focus-visible:outline-4">
                <Check size={24} /> {busy ? L("بيتنفذ…", "Working…") : L("أكّد", "Confirm")}</button>
              <button onClick={() => handle(L("إلغاء", "cancel"))} disabled={busy} title={(busy) ? "بيتنفذ دلوقتي" : undefined}
                className="flex-1 min-h-[72px] rounded-lg bg-panel2 text-ink font-bold text-2xl">{L("إلغاء", "Cancel")}</button>
            </div>
          </> : null}
        </section> : <section className="bg-panel rounded-lg px-5 sm:px-8 py-7 flex flex-col">
          <h2 className="text-2xl font-bold">{L("جرّب تقول", "Try saying")}</h2>
          <div className="flex flex-col gap-3 mt-5">
            {examples.map((e) => {
              const cmd = en ? e.commandEn : e.command;
              return <button key={e.label} onClick={() => handle(cmd)} disabled={busy} title={(busy) ? "بيتنفذ دلوقتي" : undefined}
                className="text-start min-h-[56px] rounded-lg bg-panel2 px-6 py-3 hover:text-accent focus-visible:outline-4">
                <span className="block text-xl font-bold leading-snug">{en ? e.labelEn : e.label}</span>
                <span className="block mt-2 text-base leading-relaxed text-grey">«{cmd}»</span>
              </button>;
            })}
          </div>
          {isCashier && <div className="pt-5">
            <div className="rounded-lg bg-brand text-white px-5 sm:px-6 py-6 flex flex-col min-[480px]:flex-row min-[480px]:items-center gap-4 min-[480px]:gap-3">
              <div className="flex-1 min-w-0">
                <b className="text-2xl block leading-snug">{L("وضع زبون واقف", "Customer present")}</b>
                <span className="block mt-2 text-base text-white/80">{L("الأرقام الداخلية ما تتقالش بصوت ولا تظهر.", "Internal numbers are neither spoken nor shown.")}</span>
              </div>
              <button role="switch" aria-checked={customer} aria-label={L("وضع زبون واقف", "Customer present")}
                onClick={() => { const on = !customer; setCustomer(on); customerRef.current = on;
                  if (on) clearStale(); }}
                className="min-h-[60px] px-6 rounded-lg bg-white text-brand font-bold text-lg shrink-0 w-full min-[480px]:w-auto focus-visible:outline-4">
                {customer ? L("شغّال", "On") : L("مقفول", "Off")}</button>
            </div>
          </div>}
        </section>}
      </div>
    </div>}
  </div>;
}
