/** محرك صوت الملكة — قواعد مقيدة بمفردات الحلويات والمصنع، مصري + إنجليزي،
 *  قراءة راجعة قبل أي تنفيذ، وفلوس/اعتماد لا يتم بالصوت وحده أبدًا.
 *  المحرك نقي: لا يعرف أسماء الأصناف الحقيقية؛ الغموض (صنفان بنفس الاسم،
 *  تحويلان مستنيان…) تحسمه الواجهة من بيانات النظام قبل التأكيد. */
export type VoiceTopic =
  | "sales" | "waste" | "stock" | "cakes" | "shift" | "margin" | "expiry"
  | "messages" | "forecast" | "price" | "transfers" | "reorder"
  | "best-branch" | "target" | "decisions" | "briefing" | "expenses"
  | "weakest-branch" | "yesterday" | "suppliers" | "branch-needs"
  | "held" | "discount" | "returns" | "net-profit" | "month-sales" | "next-action"
  | "scenarios" | "plan-status" | "regret" | "delivery" | "eta" | "offline";
export interface VoiceItem { productQuery: string; qtyMilli: number; unit: "kg" | "g" | "piece" | "box" | null; explicitQty: boolean }
export type VoiceIntent =
  | { kind: "navigate"; screen: string; readback: string }
  | { kind: "pos-add"; productQuery: string; qtyMilli: number; items: VoiceItem[]; readback: string }
  | { kind: "query"; topic: VoiceTopic; productQuery?: string; readback: string }
  | { kind: "ask"; query: string; readback: string }
  | { kind: "production"; productQuery: string; batches: number; actualQtyMilli?: number; wasteReason?: string; readback: string; needsPin: true }
  | { kind: "transfer-approve"; branchQuery?: string; readback: string; needsPin: true }
  | { kind: "transfer-create"; productQuery: string; qtyMilli: number; unit: VoiceItem["unit"]; branchQuery?: string; readback: string }
  | { kind: "cake-advance"; nameQuery?: string; readback: string; needsPin: true }
  | { kind: "message-send"; text: string; scope: "all" | "branch" | "factory"; branchQuery?: string; readback: string }
  | { kind: "transfer-receive"; readback: string; needsPin: true }
  | { kind: "waste-record"; productQuery: string; qtyMilli: number; unit: VoiceItem["unit"]; reason: string; branchQuery?: string; readback: string; needsPin: true }
  | { kind: "cake-deliver"; nameQuery?: string; readback: string; needsPin: true }
  | { kind: "pos-hold"; readback: string }
  | { kind: "pos-recall"; readback: string }
  | { kind: "pos-remove"; productQuery: string; readback: string }
  | { kind: "pos-discount"; pct: number; readback: string }
  | { kind: "control"; action: "cancel" | "undo" | "repeat" | "help" | "confirm" | "customer-on" | "customer-off"; readback: string }
  | { kind: "ops-action"; action: "decision-approve" | "purchase-order" | "purchase-receive"
      | "stockout" | "count-start" | "count-line" | "count-approve" | "override"
      | "message-ack" | "message-done" | "attendance" | "delivery-advance" | "expense"
      | "markdown" | "plan-execute";
      productQuery?: string; qtyMilli?: number; unit?: VoiceItem["unit"];
      reason?: string; scenario?: string; nameQuery?: string;
      amountPiasters?: number; pct?: number; needsPin: boolean; readback: string }
  | { kind: "clarify"; code: "missing-product" | "bare-product" | "large-qty" | "large-batches" | "zero-qty" | "missing-target"; options: string[]; readback: string }
  | { kind: "unknown"; readback: string };

/** سياق متابعة قصير: «زود واحد كمان»، «خليه نص كيلو»، «والهامش؟» */
export interface VoiceContext { lastIntent?: VoiceIntent | null; lastProductQuery?: string }

const norm = (s: string) => s.toLowerCase()
  .replace(/½/g, " نص ").replace(/¼/g, " ربع ").replace(/¾/g, " تلات ارباع ")
  .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
  .replace(/٫/g, ".").replace(/٬/g, "")
  .replace(/[ً-ٰٟـ]/g, "")
  .replace(/[إأآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
  .replace(/ؤ/g, "و").replace(/ئ/g, "ي")
  .replace(/[؟?!،؛:()"«»]/g, " ")
  .replace(/\s+/g, " ").trim();

const NUM: Record<string, number> = {
  صفر: 0, واحد: 1, واحده: 1, وحده: 1, اتنين: 2, اثنين: 2, تنين: 2, تلاته: 3, ثلاثه: 3, تلات: 3, ثلاث: 3,
  اربعه: 4, اربع: 4, خمسه: 5, خمس: 5, سته: 6, ست: 6, سبعه: 7, سبع: 7, تمانيه: 8, ثمانيه: 8, تمان: 8, ثمان: 8,
  تسعه: 9, تسع: 9, عشره: 10, عشر: 10, حداشر: 11, احداشر: 11, اتناشر: 12, اثناشر: 12, تلاتاشر: 13,
  اربعتاشر: 14, خمستاشر: 15, ستاشر: 16, سبعتاشر: 17, تمنتاشر: 18, تسعتاشر: 19, عشرين: 20, تلاتين: 30,
  اربعين: 40, خمسين: 50, ستين: 60, سبعين: 70, تمانين: 80, تسعين: 90,
  ميه: 100, مائه: 100, ميتين: 200, متين: 200, تلتميه: 300, تلاتميه: 300, اربعميه: 400,
  خمسوميه: 500, خمسميه: 500, ستميه: 600, سبعميه: 700, تمنميه: 800, ثمانميه: 800, تسعميه: 900,
  الف: 1000, الفين: 2000, الاف: 1000,
  نص: 0.5, نصف: 0.5, ربع: 0.25, تلت: 1 / 3, ثلث: 1 / 3, ثمن: 0.125,
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, dozen: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000,
  half: 0.5, quarter: 0.25, third: 1 / 3,
};
/** أرقام مصري/إنجليزي منطوقة: «مية وخمسين» ١٥٠، «خمس مية» ٥٠٠،
 *  «اتنين إلا ربع» ١٫٧٥، «اتناشر ونص» ١٢٫٥، "two and a half" ٢٫٥. */
export function parseMasriNumber(text: string): number | null {
  const t = norm(text);
  const frac = t.match(/(\d+)\s*\/\s*(\d+)/);
  if (frac && Number(frac[2]) !== 0) return Number(frac[1]) / Number(frac[2]);
  // سلم مية/ألف: «one hundred» ١٠٠ مش ١٠١، و«one thousand five
  // hundred» ١٥٠٠، و«خمس مية» ٥٠٠، و«مية ألف» ١٠٠٠٠٠.
  // رقم وكلمة مكررين من التعرف الصوتي («5 خمسة») بيتحسبوا مرة واحدة.
  let total = 0, current = 0, found = false, subtract = false;
  let prev: { value: number; digit: boolean } | null = null;
  for (const raw of t.split(" ")) {
    if (!raw) continue;
    if (raw === "الا" || raw === "minus" || raw === "less") { subtract = true; continue; }
    if (raw === "a" || raw === "an" || raw === "and" || raw === "و") continue;
    const digitTok = /^\d+(?:\.\d+)?$/.test(raw);
    const w = !digitTok && raw.startsWith("و") && NUM[raw.slice(1)] != null
      ? raw.slice(1) : raw;
    const v = digitTok ? Number(raw) : NUM[w];
    if (v == null) { prev = null; continue; }
    if (prev && prev.digit !== digitTok && prev.value === v && !subtract) continue;
    found = true;
    if (subtract) { current -= v; subtract = false; prev = { value: v, digit: digitTok }; continue; }
    if (v === 100) current = (current === 0 ? 1 : current) * 100;
    else if (v === 1000) { total += (current === 0 ? 1 : current) * 1000; current = 0; }
    else current += v;
    prev = { value: v, digit: digitTok };
  }
  return found ? Math.round((total + current) * 1000) / 1000 : null;
}

const arNum = (n: number) => String(Math.round(n * 1000) / 1000)
  .replace(/[0-9]/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]).replace(".", "٫");

const FILLER = /(^|\s)(من فضلك|لو سمحت|بعد اذنك|بسرعه|يلا|علي الفاتوره|للفاتوره|في الفاتوره|علي الحساب|please|for me|to the invoice|on the invoice)(?=\s|$)/g;
const QTY_WORDS = new Set([...Object.keys(NUM), "كيلو", "كيلوين", "كجم", "جرام", "جم", "علبه", "علبتين", "علب", "قطعه", "قطعتين", "قطع", "واحده", "kilo", "kilos", "kg", "gram", "grams", "g", "box", "boxes", "piece", "pieces", "الا", "و", "and", "a", "an", "of"]);
const isQtyToken = (w: string) => QTY_WORDS.has(w) || /^\d+(?:\.\d+)?$/.test(w) || w === "تمن" || (w.startsWith("و") && QTY_WORDS.has(w.slice(1)));
function cleanProduct(seg: string): string {
  // كلمات العدد جوه اسم الصنف («بسبوسة خمس نجوم») جزء من الاسم مش كمية —
  // بنشيل عبارة الكمية من الأول أو الآخر بس، مش من النص.
  const toks = seg.split(" ").filter(Boolean);
  let a = 0, b = toks.length;
  while (a < b && isQtyToken(toks[a])) a++;
  while (b > a && isQtyToken(toks[b - 1])) b--;
  return toks.slice(a, b).join(" ").trim();
}
/** تقسيم أصناف مركّبة: «و» بتفصل صنف جديد بس لو اللي قبلها فيه اسم
 *  صنف فعلًا — «خمسة وعشرين كيلو» و«اتنين كيلو ونص» كمية واحدة. */
function splitItems(rest: string): string[] {
  const toks = rest.split(" ").filter(Boolean);
  const segs: string[] = []; let cur: string[] = [];
  const hasProduct = () => cur.some((w) => !isQtyToken(w) && !/^(ضيف|حط|زود|add|put)$/.test(w));
  for (let i = 0; i < toks.length; i++) {
    const w = toks[i];
    const next = toks[i + 1] ?? "";
    const wQty = w.startsWith("و") && w.length > 1 && isQtyToken(w.slice(1));
    if (cur.length && hasProduct() && (wQty || ((w === "و" || w === "and") && isQtyToken(next)))) {
      segs.push(cur.join(" "));
      cur = wQty ? [w.slice(1)] : [];
      continue;
    }
    cur.push(w);
  }
  if (cur.length) segs.push(cur.join(" "));
  return segs.map((x) => x.replace(/^(ضيف|حط|زود|add|put)\s*/, "")).filter(Boolean);
}

/** كمية شريحة واحدة: «نص كيلو»، «كيلو إلا ربع»، «٢٥٠ جرام»، «علبتين»، "half a kilo". */
function parseItem(segRaw: string): VoiceItem {
  const seg = norm(segRaw).replace(FILLER, " ").replace(/\s+/g, " ").trim();
  const n = parseMasriNumber(seg);
  let qtyMilli: number; let unit: VoiceItem["unit"] = null; let explicit = n != null;
  // «تمن كيلو» = ثُمن كيلو في سياق كمية — مش تمنية ومش سعر
  if (/(^|\s)(تمن|ثمن)(\s|$)/.test(seg) && /(كيلو|كجم|kg|kilo)/.test(seg) || /^تمن\s/.test(seg)) {
    return { productQuery: cleanProduct(seg), qtyMilli: 125, unit: "kg", explicitQty: true };
  }
  if (/كيلوين|two kilos/.test(seg)) { qtyMilli = 2000; unit = "kg"; explicit = true; }
  else if (/علبتين|two boxes/.test(seg)) { qtyMilli = 2000; unit = "box"; explicit = true; }
  else if (/قطعتين|two pieces/.test(seg)) { qtyMilli = 2000; unit = "piece"; explicit = true; }
  else if (/جرام|(^|\s)جم(\s|$)|grams?\b|\bg\b/.test(seg)) { qtyMilli = Math.round(n ?? 0); unit = "g"; }
  else if (/كيلو|كجم|kilos?\b|\bkg\b/.test(seg)) {
    unit = "kg";
    // «كيلو ونص» بلا عدد قبلها = ١٫٥ مش ٠٫٥؛ «نص كيلو» = ٠٫٥
    const base = n == null ? 1
      : (/^كيلو\s+و/.test(seg) || (/كيلو\s+و(نص|ربع|تلت)/.test(seg) && n < 1) || n < 0 ? 1 + n : n);
    qtyMilli = Math.round(base * 1000); explicit = true;
  } else if (/علبه|علب|boxes?\b/.test(seg)) { qtyMilli = Math.round((n ?? 1) * 1000); unit = "box"; explicit = true; }
  else if (/قطعه|قطع|pieces?\b/.test(seg)) { qtyMilli = Math.round((n ?? 1) * 1000); unit = "piece"; explicit = true; }
  else qtyMilli = Math.round((n ?? 1) * 1000);
  return { productQuery: cleanProduct(seg), qtyMilli, unit, explicitQty: explicit };
}

const itemLabel = (it: VoiceItem) => {
  const q = it.unit === "g" ? `${arNum(it.qtyMilli)} جرام`
    : it.unit === "kg" ? `${arNum(it.qtyMilli / 1000)} كيلو`
    : it.unit === "box" ? `${arNum(it.qtyMilli / 1000)} علبة`
    : it.unit === "piece" ? `${arNum(it.qtyMilli / 1000)} قطعة`
    : arNum(it.qtyMilli / 1000);
  return `${q} ${it.productQuery}`;
};

/** حارس كمية كبيرة لكل الأوامر بنفس المنطق — والبديل جرام للوزن بس،
 *  مش لقطع وعلب («٥٠ قطعة قصدك جرام؟» كانت كذبة واجهة). */
function largeQtyClarify(it: VoiceItem, confirmOption: string, gramOption?: string): VoiceIntent | null {
  if (it.qtyMilli <= 30000) return null;
  return {
    kind: "clarify", code: "large-qty",
    options: gramOption ? [gramOption, confirmOption] : [confirmOption],
    readback: `${itemLabel(it)} كمية كبيرة — ${gramOption ? "قصدك جرام ولا كيلو فعلًا؟" : "متأكد من العدد ده؟"}`,
  };
}

const SCREENS: [string, string[]][] = [
  ["executive", ["مراسلات", "رسايل", "messages", "inbox"]],
  ["pos", ["كاشير", "نقطه البيع", "cashier", "pos"]],
  ["production", ["انتاج", "وصفات", "مصنع", "production", "recipes", "factory"]],
  ["branches", ["فروع", "تحويلات", "branches", "transfers"]],
  ["cakes", ["تورت", "طلبات التورت", "cakes", "cake orders"]],
  ["inventory", ["مخزون", "صلاحيه", "inventory", "stock screen"]],
  ["shifts", ["ورديات", "قفل اليوم", "shifts"]],
  ["owner", ["تقارير المالك", "تقارير", "owner reports", "reports"]],
  ["accounting", ["محاسبه", "اجهزه", "accounting", "devices"]],
  ["catalog", ["اصناف واسعار", "الاصناف", "اسعار الاصناف", "كتالوج", "items and prices", "catalog"]],
  ["growth", ["ناس وتوصيل", "مرتبات", "توصيل", "people and delivery", "payroll", "delivery screen"]],
  ["settings", ["اعدادات", "مستخدمين", "settings", "users"]],
  ["today", ["حاله اليوم", "الرئيسيه", "today", "home", "dashboard"]],
  ["simple", ["البسيط", "الشاشه البسيطه", "simple"]],
];

const EN_PRODUCT: [RegExp, string][] = [
  [/\bbasbousa\b/g, "بسبوسه"], [/\bkunafa\b|\bkonafa\b/g, "كنافه"], [/\bbaklava\b/g, "بقلاوه"],
  [/\bgateau\b/g, "جاتوه"], [/\beclair\b/g, "اكلير"], [/\bgullash\b|\bgoulash\b/g, "جلاش"],
  [/\bharissa\b/g, "هريسه"], [/\bmille[ -]?feuille\b/g, "ميل فاي"], [/\bswiss ?roll\b/g, "سويسرول"],
  [/\btart\b/g, "تارت"], [/\bmixed box\b/g, "علبه مشكل"], [/\bdates\b/g, "تمر"],
];

export function parseVoice(rawInput: string, ctx: VoiceContext = {}): VoiceIntent {
  let raw = rawInput ?? "";
  for (const [re, r] of EN_PRODUCT) raw = raw.replace(re, r);
  const t = norm(raw).replace(FILLER, " ").replace(/\s+/g, " ").trim();
  const sure = /متاكد|اكيد|\bconfirmed\b/.test(t);
  const body = t.replace(/متاكد|اكيد|\bconfirmed\b/g, "").replace(/\s+/g, " ").trim();
  if (!body) return { kind: "unknown", readback: "ما سمعتش أمر. قول: ضيف نص كيلو كنافة، أو باقي البسبوسة كام." };
  /* نفي صريح ما يتنفذش ولا يتفسر كطلب: «ما تضيفش/مش عايز كنافة» */
  if (/^(ما|لا|مش|بلاش|اوعي|اوعى)\s/.test(body) && /(تضيف|ضيف|تعمل|تنتج|تحول|تبعت|تسجل|تخصم|تشيل|عايز|عاوز|هنتج|هنحول)/.test(body)
      || /^(مش عايز|مش عاوز|لا شكرا|no thanks|don'?t add|do not add)/.test(body))
    return { kind: "control", action: "cancel", readback: "تمام، ما نفذتش حاجة. لو عايز تشيل صنف من الفاتورة قول: شيل الكنافة." };

  /* ---- تحكم: إلغاء/تراجع/تكرار/تأكيد صوتي (لا ينفذ فلوس وحده) ---- */
  if (/^(لا|لأ|الغاء|الغي|بلاش|وقف|سيبك|خلاص بلاش|cancel|stop|never ?mind|no)$/.test(body) || /^(الغي|الغاء) (الامر|ده|كده)/.test(body))
    return { kind: "control", action: "cancel", readback: "اتلغى الأمر، ما اتنفذش حاجة." };
  if (/تراجع|رجع اللي|شيل اللي ضفته|undo|take it back/.test(body))
    return { kind: "control", action: "undo", readback: "تراجع" };
  if (/^(قول تاني|كرر|عيد|repeat|say it again)$/.test(body))
    return { kind: "control", action: "repeat", readback: "تكرار" };
  if (/بتعمل ايه|ساعدني|مساعده|اوامر الصوت|help|what can you do/.test(body))
    return { kind: "control", action: "help", readback: "أوامر الصوت" };
  if (/زبون واقف|في زبون|customer (is )?here|customer present/.test(body) && !/مشي|خلص|مفيش|no customer|customer left/.test(body))
    return { kind: "control", action: "customer-on", readback: "وضع زبون واقف شغال — الأرقام الداخلية مش هتتقال بصوت." };
  if (/الزبون مشي|مفيش زبون|اقفل وضع الزبون|customer left|no customer/.test(body))
    return { kind: "control", action: "customer-off", readback: "وضع زبون واقف اتقفل." };
  if (/^(ايوه|اه|تمام|اكد|موافق|نفذ|yes|confirm|ok|okay|go ahead)$/.test(body))
    return { kind: "control", action: "confirm", readback: "تأكيد" };

  /* ---- متابعة على آخر أمر ---- */
  const last = ctx.lastIntent;
  if (/زود واحد كمان|واحد كمان|نفسه تاني|نفس الطلب|كرر نفس|same again|one more/.test(body) && last?.kind === "pos-add")
    return { ...last, readback: `تاني: ${last.items.map(itemLabel).join(" و")} للفاتورة؟` };
  if (/^(خليه|خليها|غيره|make it)(\s|$)/.test(body) && last?.kind === "pos-add" && last.items.length === 1) {
    const it = parseItem(`${body.replace(/^(خليه|خليها|غيره|make it)\s*/, "")} ${last.items[0].productQuery}`);
    if (it.qtyMilli > 0) return { kind: "pos-add", productQuery: it.productQuery, qtyMilli: it.qtyMilli, items: [it], readback: `تبقى ${itemLabel(it)} للفاتورة؟` };
  }

  if (/واحد كمان|نفسه تاني|نفس الطلب|same again|one more/.test(body))
    return { kind: "unknown", readback: "مفيش طلب قبل كده أكرره. قول الصنف والكمية الأول." };

  /* ---- شغل الكاشير في الطابور: علّق/رجّع/شيل/خصم من غير ما يسيب الزبون ---- */
  if (/^(علق|علقي|hold)(\s|$)/.test(body) && /(فاتوره|invoice|دي|this)/.test(body))
    return { kind: "pos-hold", readback: "تعليق الفاتورة الحالية وبدء واحدة جديدة؟" };
  if (/^(رجع|هات|كملي|كمل|recall|bring back)(\s|$)/.test(body) && /(معلقه|المعلقه|held)/.test(body))
    return { kind: "pos-recall", readback: "استرجاع فاتورة معلقة؟" };
  if (/^(شيل|احذف|remove|take off)(\s|$)/.test(body) && !/اللي ضفته/.test(body)) {
    const q = cleanProduct(body.replace(/^(شيل|احذف|remove|take off)\s*/, "")
      .replace(/من الفاتوره|from the invoice/g, " "));
    if (q) return { kind: "pos-remove", productQuery: q, readback: `شيل ${q} من الفاتورة؟` };
  }
  if (/(خصم|discount)/.test(body) && !/(حد|كام|اقدر|limit|how much)/.test(body)) {
    const n = parseMasriNumber(body);
    if (n != null && n > 0 && n <= 50 && (/(في الميه|٪|%|percent|خصم\s+\d|discount\s+\d)/.test(body) || /^(اعمل|اديني|حط|give|apply)/.test(body)))
      return { kind: "pos-discount", pct: n, readback: `خصم ${arNum(n)}٪ على الفاتورة؟` };
  }
  /* استلام تحويل وصل فرعه — برقم سري، والفرق باللمس بس */
  if (/(استلمت|استلام|اكد استلام|receive|confirm receipt)/.test(body) && /(تحويل|transfer)/.test(body))
    return { kind: "transfer-receive", needsPin: true, readback: "تأكيد استلام التحويل اللي وصل فرعك مطابق؟ هراجعه معاك قبل الرقم السري." };
  /* تسليم تورتة جاهزة وقبض الباقي — شغلانة الكاشير مش تقديم تحضير */
  if (/^(سلم|تسليم|deliver|hand over)(\s|$)/.test(body) && /(تورته|تورت|طلب|cake)/.test(body)) {
    const nameQuery = body.replace(/^(سلم|تسليم|deliver|hand over)\s*/, "")
      .replace(/طلب\s*/, "").replace(/التورته|تورته|التورت|تورت|cake|ready|the/g, "")
      .replace(/بتاعه|بتاع/g, "").trim() || undefined;
    return { kind: "cake-deliver", nameQuery, needsPin: true, readback: "تسليم تورتة جاهزة وقبض الباقي؟ هراجع معاك الطلب والباقي قبل الرقم السري." };
  }
  /* هالك آخر اليوم بصوت: «سجل هالك نص كيلو كنافة عشان صلاحيتها خلصت» */
  if (/^(سجل|سجلي|record)(\s|$)/.test(body) && /(هالك|waste)/.test(body)) {
    const rest = body.replace(/^(سجل|سجلي|record)\s*/, "").replace(/^(هالك|waste)\s*/, "");
    const reasonSplit = rest.split(/\s+(?:عشان|بسبب|لأن|لان|because|reason)\s+/);
    const branchSplit = reasonSplit[0].split(/\s+(?:في فرع|لفرع|في|at branch|at)\s+/);
    const wasteBranchQuery = branchSplit.length > 1 ? branchSplit.slice(1).join(" ").trim() || undefined : undefined;
    const item = parseItem(branchSplit[0]);
    const reason = (reasonSplit[1] ?? "").trim();
    if (!item.productQuery)
      return { kind: "clarify", code: "missing-product", options: [], readback: "هالك إيه؟ قول: سجل هالك نص كيلو كنافة عشان صلاحيتها خلصت." };
    if (!item.explicitQty)
      return { kind: "clarify", code: "missing-product", options: [], readback: `هالك قد إيه ${item.productQuery}؟ قول الكمية والسبب.` };
    if (item.qtyMilli <= 0)
      return { kind: "clarify", code: "zero-qty", options: [], readback: "الكمية صفر — قول كمية أكبر من صفر." };
    if (!reason)
      return { kind: "clarify", code: "missing-target",
        options: [`سجل هالك ${itemLabel(item)} عشان صلاحيتها خلصت`, `سجل هالك ${itemLabel(item)} عشان تلف`, `سجل هالك ${itemLabel(item)} عشان وقع`],
        readback: "سبب الهالك إيه؟ اختار أو قول: سجل هالك … عشان …" };
    const bigWaste = largeQtyClarify(item,
      `سجل هالك ${itemLabel(item)}${wasteBranchQuery ? ` في فرع ${wasteBranchQuery}` : ""} عشان ${reason} متأكد`,
      item.unit === "kg" ? `سجل هالك ${item.qtyMilli} جرام ${item.productQuery} عشان ${reason}` : undefined);
    if (bigWaste && !sure) return bigWaste;
    return { kind: "waste-record", productQuery: item.productQuery, qtyMilli: item.qtyMilli, unit: item.unit,
      reason, branchQuery: wasteBranchQuery, needsPin: true, readback: `تسجيل هالك ${itemLabel(item)}${wasteBranchQuery ? ` في فرع ${wasteBranchQuery}` : ""} — السبب: ${reason}؟` };
  }
  /* قفل الوردية ومصروف الدرج: عدّ وفلوس باللمس — الصوت يودّي للشاشة بصراحة */
  if (/^(اقفل|قفل|close)(\s|$)/.test(body) && /(ورديه|ورديتي|shift)/.test(body))
    return { kind: "navigate", screen: "shifts", readback: "قفل الوردية بعدّ أعمى في شاشة الورديات — العدّ باللمس مش بالصوت" };
  if (/(مصروف|expense)/.test(body) && /(درج|drawer|كاش|cash)/.test(body))
    return { kind: "navigate", screen: "shifts", readback: "مصروف الدرج بيتسجل من شاشة الورديات بالمبلغ والفئة" };

  /* ---- اعتماد تحويل / تقديم تورتة (رقم سري دايمًا) ---- */
  if (/(اعتمد|وافق علي|مرر|approve)/.test(body) && /(تحويل|transfer)/.test(body)) {
    const branchQuery = body.replace(/.*?(?:تحويل|transfer)\s*/, "")
      .replace(/اللي مستني|المستني|مستني|pending|اللي جاي|بتاع/g, "").trim() || undefined;
    return { kind: "transfer-approve", branchQuery, needsPin: true, readback: "اعتماد تحويل مستني؟ هراجع معاك التحويل بعينه قبل الرقم السري." };
  }
  /* ---- إنشاء تحويل من المصنع لفرع: شغلانة مسؤول المصنع اليومية ---- */
  if (/^(حول|ابعت|ودي|transfer|send)(\s|$)/.test(body) && /(لفرع|للمطافي|للجارحي|لعبد العليم|to\s|branch)/.test(body)
      && !/(رساله|message)/.test(body)) {
    const toSplit = body.split(/\s+(?:لفرع|الى فرع|ل|to)\s+/);
    const branchQuery = toSplit.length > 1 ? toSplit.slice(1).join(" ").replace(/^فرع\s*/, "").trim() || undefined : undefined;
    const item = parseItem(toSplit[0].replace(/^(حول|ابعت|ودي|transfer|send)\s*/, ""));
    if (!item.productQuery)
      return { kind: "clarify", code: "missing-product", options: [], readback: "تحوّل إيه؟ قول: حوّل خمسة كيلو بسبوسة لفرع ميدان المطافي." };
    if (item.qtyMilli <= 0)
      return { kind: "clarify", code: "zero-qty", options: [], readback: "الكمية صفر — قول كمية أكبر من صفر." };
    if (!item.explicitQty)
      return { kind: "clarify", code: "missing-product", options: [], readback: `تحوّل قد إيه ${item.productQuery}؟ قول الكمية، زي: حوّل خمسة كيلو ${item.productQuery} لفرع ميدان المطافي.` };
    const bigTransfer = largeQtyClarify(item,
      `حول ${itemLabel(item)} لفرع ${branchQuery ?? ""} متأكد`,
      item.unit === "kg" ? `حول ${item.qtyMilli} جرام ${item.productQuery} لفرع ${branchQuery ?? ""}` : undefined);
    if (bigTransfer && !sure) return bigTransfer;
    return { kind: "transfer-create", productQuery: item.productQuery, qtyMilli: item.qtyMilli, unit: item.unit,
      branchQuery, readback: `تحويل ${itemLabel(item)} من المصنع${branchQuery ? ` لفرع ${branchQuery}` : ""}؟ هيستنى اعتماد المدير.` };
  }
  if (/(جهز|خلص|قدم|advance|mark)/.test(body) && /(تورته|تورت|طلب|cake)/.test(body) && !/كام|ايه اللي|what/.test(body)) {
    const nameQuery = body.replace(/^(جهز|خلص|قدم|advance|mark)\s*/, "")
      .replace(/طلب\s*/, "").replace(/التورته|تورته|التورت|تورت|cake|ready|done/g, "")
      .replace(/بتاعه|بتاع|لـ|لل/g, "").trim() || undefined;
    return { kind: "cake-advance", nameQuery, needsPin: true, readback: "تقديم طلب تورتة للخطوة اللي بعدها؟ هراجع معاك الطلب بعينه قبل الرقم السري." };
  }

  if (/^(اطلب|عايز|request|order)(\s|$)/.test(body) && /(من المصنع|from the factory|تحويل|transfer)/.test(body)
      && !/(رساله|message)/.test(body)) {
    const rest = body.replace(/^(اطلب|عايز|request|order)\s*/, "")
      .replace(/^تحويل\s*/, "").replace(/\s+(?:من المصنع|from the factory)\s*$/, "");
    const item = parseItem(rest);
    if (!item.productQuery)
      return { kind: "clarify", code: "missing-product", options: [], readback: "تطلب إيه من المصنع؟ قول: اطلب خمسة كيلو بسبوسة من المصنع." };
    if (!item.explicitQty)
      return { kind: "clarify", code: "missing-product", options: [], readback: `تطلب قد إيه ${item.productQuery}؟ قول الكمية، زي: اطلب خمسة كيلو ${item.productQuery} من المصنع.` };
    if (item.qtyMilli <= 0)
      return { kind: "clarify", code: "zero-qty", options: [], readback: "الكمية صفر — قول كمية أكبر من صفر." };
    const bigRequest = largeQtyClarify(item,
      `اطلب ${itemLabel(item)} من المصنع متأكد`,
      item.unit === "kg" ? `اطلب ${item.qtyMilli} جرام ${item.productQuery} من المصنع` : undefined);
    if (bigRequest && !sure) return bigRequest;
    return { kind: "transfer-create", productQuery: item.productQuery, qtyMilli: item.qtyMilli, unit: item.unit,
      readback: `طلب تحويل ${itemLabel(item)} من المصنع لفرعك؟ هيستنى اعتماد المدير.` };
  }

  /* ---- إرسال رسالة جوه السيستم: شغل المدير اليومي بدل واتساب ---- */
  if (/^(ابعت|ارسل|ابعتي|send)(\s|$)/.test(body) && /(رساله|رسايل|message|announcement|اعلان)/.test(body)) {
    const scope = /(للكل|لكل الفروع|all branches|everyone|announcement|اعلان)/.test(body) ? "all" as const
      : /(للمصنع|factory)/.test(body) ? "factory" as const : "branch" as const;
    const branchQuery = scope === "branch"
      ? body.replace(/^(ابعت|ارسل|ابعتي|send)\s*/, "").replace(/(رساله|message)\s*/, "")
          .replace(/^(لفرع|ل|to)\s*/, "").split(/\s+(ان|إن|that)\s+/)[0].trim() || undefined
      : undefined;
    const textMatch = rawInput.match(/(?:^|\s)(?:إن|ان|that)\s+(.+)$/i) ?? rawInput.match(/[:：]\s*(.+)$/);
    const text = (textMatch?.[1] ?? "").trim().replace(/[؟?]+$/, "");
    if (text.length < 3)
      return { kind: "clarify", code: "missing-target", options: [], readback: "ابعت إيه؟ قول: ابعت رسالة للكل إن فيه اجتماع بكرة." };
    return { kind: "message-send", text, scope, branchQuery,
      readback: `رسالة ${scope === "all" ? "للكل" : scope === "factory" ? "للمصنع" : "لفرع"}: «${text}»؟` };
  }

  if (/^(افتح|روح|وديني|شاشه|open|go to|take me)(\s|$)/.test(body)) {
    for (const [screen, words] of SCREENS)
      if (words.some((w) => body.includes(norm(w))))
        return { kind: "navigate", screen, readback: `فتح ${words[0]}` };
  }


  /* ---- ١٠١: قرار/شراء/نفاد/جرد/تجاوز — شغل إيدين مشغولة ---- */
  if (/(اعتمد|approve)/.test(body) && /(قرار|خطه بكره|decision|plan)/.test(body)) {
    const scenario = /هامش|margin/.test(body) ? "margin"
      : /خدمه|سيوله|service/.test(body) ? "service-cash"
      : /اوزان|وزني|owner/.test(body) ? "owner" : "balanced";
    return { kind: "ops-action", action: "decision-approve", scenario, needsPin: true,
      readback: "اعتماد قرار بكرة؟ هراجع معاك التشغيلات والتحويلات وطلبات الشراء والنقد قبل الرقم السري." };
  }
  if (/قارن سيناريوهات|سيناريوهات بكره|ليه .*اتقص|سبب القص|compare scenarios|why.*cut/.test(body))
    return { kind: "query", topic: "scenarios", productQuery: body, readback: "سيناريوهات بكرة وسبب القص" };
  if (/خطه النهاردة المعتمده|الخطه المعتمده وصلت|نقص لسه ما اتطلبش|approved plan/.test(body))
    return { kind: "query", topic: "plan-status", readback: "حالة الخطة المعتمدة" };
  if (/ندم|backtest|تجاوزات الخطة/.test(body))
    return { kind: "query", topic: "regret", readback: "ندم الخطط والتجاوزات" };
  if (/توصيلات مفتوحه|طلبات التوصيل|delivery orders/.test(body))
    return { kind: "query", topic: "delivery", readback: "طلبات التوصيل المفتوحة" };
  if (/فاتوره الكترونيه|الكترونيه|eta/.test(body) && /حاله|كام|فين|status/.test(body))
    return { kind: "query", topic: "eta", readback: "حالة الفاتورة الإلكترونية" };
  if (/ما اتزامنتش|اوفلاين|offline|sync/.test(body))
    return { kind: "query", topic: "offline", readback: "فواتير لسه ما اتزامنتش" };
  if (/(اعمل|انشئ|create)/.test(body) && /(طلب شراء|purchase order)/.test(body))
    return { kind: "ops-action", action: "purchase-order", needsPin: true,
      nameQuery: body.replace(/.*?(?:من مورد|from supplier)\s*/, "").trim() || undefined,
      readback: "عمل طلب شراء بنقص المخصص؟ هراجع المورد والسطور والتكلفة قبل الرقم السري." };
  if (/(استلمت|استلام|receive)/.test(body) && /(طلب شراء|purchase order)/.test(body))
    return { kind: "ops-action", action: "purchase-receive", needsPin: true,
      nameQuery: body, readback: "استلام طلب شراء؟ هراجع الكود والسطور قبل الرقم السري." };
  if (/(سجل|record)/.test(body) && /(نفاد|stockout)/.test(body)) {
    const item = parseItem(body.replace(/^(سجل|record)\s*/, "").replace(/^(نفاد|stockout)\s*/, ""));
    if (!item.productQuery) return { kind: "clarify", code: "missing-product", options: [], readback: "نفاد إيه؟ قول: سجل نفاد الكنافة." };
    return { kind: "ops-action", action: "stockout", productQuery: item.productQuery,
      qtyMilli: item.explicitQty ? item.qtyMilli : undefined, unit: item.unit, needsPin: false,
      readback: `تسجيل نفاد ${item.productQuery} في فرعك؟` };
  }
  if (/(ابدأ|ابدا|start)/.test(body) && /(جرد|count)/.test(body))
    return { kind: "ops-action", action: "count-start", needsPin: true,
      readback: "بدء جرد أعمى لفرعك؟ المتوقع مش هيظهر للعادّ." };
  if (/(اعتمد|approve)/.test(body) && /(جرد|count)/.test(body))
    return { kind: "ops-action", action: "count-approve", needsPin: true,
      readback: "اعتماد الجرد وترحيل التسويات؟ هراجع عددها قبل الرقم السري." };
  if (/^(عديت|عدّيت|اعاده عد|counted|recount)(\s|$)/.test(body)) {
    const recount = /اعاده|recount/.test(body);
    const item = parseItem(body.replace(/^(عديت|عدّيت|اعاده عد|counted|recount)\s*/, ""));
    if (!item.productQuery || !item.explicitQty)
      return { kind: "clarify", code: "missing-product", options: [], readback: "عدّيت إيه وكام؟ قول: عديت البسبوسة ١٢ كيلو." };
    return { kind: "ops-action", action: "count-line", productQuery: item.productQuery,
      qtyMilli: item.qtyMilli, unit: item.unit, reason: recount ? "recount" : undefined,
      needsPin: false, readback: `${recount ? "إعادة عدّ" : "عدّ"} ${itemLabel(item)}؟` };
  }
  if (/(سجل|record)/.test(body) && /(تجاوز|override)/.test(body)) {
    const reason = body.split(/\s+(?:عشان|بسبب|because)\s+/)[1]?.trim();
    if (!reason) return { kind: "clarify", code: "missing-target", options: [],
      readback: "سبب التجاوز إيه؟ قول: سجل تجاوز عشان الفرن عطل." };
    return { kind: "ops-action", action: "override", reason, nameQuery: body, needsPin: false,
      readback: `تسجيل تجاوز خطة — السبب: ${reason}؟` };
  }
  if (/(نفذ|execute)/.test(body) && /(مهمه|خطة|خطه|plan)/.test(body)) {
    const item = parseItem(body.replace(/^(نفذ|execute)\s*/, "").replace(/مهمه|من خطة النهاردة|من الخطه|plan/g, " "));
    return { kind: "ops-action", action: "plan-execute", productQuery: item.productQuery || undefined,
      needsPin: true, readback: "تنفيذ مهمة من الخطة المعتمدة؟ هراجع المهمة والفعلي قبل الرقم السري." };
  }
  if (/^(شفت|شوفت|seen|ack)(\s|$)/.test(body) && /(رساله|message)/.test(body))
    return { kind: "ops-action", action: "message-ack", nameQuery: body, needsPin: false,
      readback: "تأكيد إنك شفت الرسالة؟" };
  if (/^(خلصت|انهيت|done|finished)(\s|$)/.test(body) && /(مهمه|رساله|task|message)/.test(body))
    return { kind: "ops-action", action: "message-done", nameQuery: body, needsPin: false,
      readback: "إنهاء المهمة؟" };
  if (/(سجل|record)/.test(body) && /(حاضر|غايب|حضور|present|absent)/.test(body)) {
    const absent = /غايب|absent/.test(body);
    const nameQuery = body.replace(/^(سجل|record)\s*/, "").replace(/حاضر|غايب|حضور|present|absent/g, "").trim();
    if (!nameQuery) return { kind: "clarify", code: "missing-target", options: [], readback: "حضور مين؟" };
    return { kind: "ops-action", action: "attendance", nameQuery,
      reason: absent ? "ABSENT" : "PRESENT", needsPin: false,
      readback: `تسجيل ${nameQuery} ${absent ? "غايب" : "حاضر"} النهاردة؟` };
  }
  if (/(طلع|قدم|advance|dispatch)/.test(body) && /(توصيل|delivery)/.test(body))
    return { kind: "ops-action", action: "delivery-advance", nameQuery: body, needsPin: false,
      readback: "تقديم طلب توصيل للخطوة اللي بعدها؟" };
  if (/(سجل|record)/.test(body) && /(مصروف|expense)/.test(body) && !/درج|drawer/.test(body)) {
    const n = parseMasriNumber(body);
    if (!n || n <= 0) return { kind: "clarify", code: "missing-target", options: [],
      readback: "مصروف كام وإيه؟ قول: سجل مصروف كهربا ٥٠٠." };
    return { kind: "ops-action", action: "expense", amountPiasters: Math.round(n * 100),
      nameQuery: body, needsPin: true, readback: `تسجيل مصروف ${arNum(n)} جنيه؟` };
  }
  if (/(تخفيض اخر يوم|markdown)/.test(body)) {
    const n = parseMasriNumber(body.replace(/[٪%]/g, " "));
    const reason = body.split(/\s+(?:عشان|بسبب|because)\s+/)[1]?.trim();
    if (!n || n <= 0 || n > 90 || !reason)
      return { kind: "clarify", code: "missing-target", options: [],
        readback: "تخفيض كام في المية وعشان إيه؟ قول: تخفيض آخر يوم ٢٠٪ عشان الصلاحية." };
    return { kind: "ops-action", action: "markdown", pct: n, reason, needsPin: false,
      readback: `تخفيض آخر يوم ${arNum(n)}٪ على الفاتورة — السبب: ${reason}؟` };
  }

  /* ---- احتياج الفروع: سؤال المصنع الأول قبل ما ينتج أو يحوّل ---- */
  if (/(فروع|فرع|branches?)/.test(body) && /(ناقص|محتاج|احتياج|needs?|short)/.test(body) && !/^(حول|ابعت|transfer|send)/.test(body))
    return { kind: "query", topic: "branch-needs", readback: "احتياج الفروع" };

  /* ---- خطة بكرة قبل الإنتاج: «ننتج إيه بكرة؟» سؤال مش أمر إنتاج ---- */
  if (/بكره|خطه بكره|ننتج ايه|توقع|المقترح|forecast|tomorrow|produce tomorrow/.test(body))
    return { kind: "query", topic: "forecast", readback: "خطة بكرة" };

  /* ---- إنتاج ---- */
  if (/^(انتج|شغل|اعمل|جهز|produce|make|run)(\s|$)/.test(body) && /(تشغيل|انتاج|batch|batches)/.test(body)
      || /^(انتج|produce)(\s|$)/.test(body) || /تشغيلتين|تشغيلات|تشغيله/.test(body) && /^(تشغيل|اعمل|شغل)/.test(body)) {
    // «فعلي ٤٨» ناتج مش عدد تشغيلات — بيتنزع قبل حساب التشغيلات
    // «فعلي تمانية وأربعين» ناتج مش عدد تشغيلات — عبارة العدد كلها
    // بتتنزع قبل حساب التشغيلات واسم الصنف، بالأرقام أو بالكلام.
    const reasonMatch = body.match(/(?:سبب الهالك|السبب|because|reason)\s+(.+)$/);
    let actualQtyMilli: number | undefined;
    let prodBody = body.replace(/(?:سبب الهالك|السبب|because|reason)\s+.+$/, " ");
    const actualAt = prodBody.search(/(?:^|\s)(?:الفعلي|فعلي|actual)(?:\s|$)/);
    if (actualAt >= 0) {
      const toks = prodBody.slice(actualAt).trim().split(" ").filter(Boolean);
      const numToks: string[] = [];
      for (const tok of toks.slice(1)) {
        const bare = tok.startsWith("و") && NUM[tok.slice(1)] != null ? tok.slice(1) : tok;
        if (/^\d+(?:\.\d+)?$/.test(tok) || NUM[bare] != null
            || tok === "و" || tok === "and" || tok === "الا" || tok === "a" || tok === "an")
          numToks.push(tok);
        else break;
      }
      const actual = numToks.length ? parseMasriNumber(numToks.join(" ")) : null;
      if (actual !== null && actual > 0) actualQtyMilli = Math.round(actual * 1000);
      prodBody = `${prodBody.slice(0, actualAt)} ${toks.slice(1 + numToks.length).join(" ")}`
        .replace(/\s+/g, " ").trim();
    }
    const batches = /تشغيلتين|two batches/.test(prodBody) ? 2 : Math.round(parseMasriNumber(prodBody) ?? 1);
    const product = cleanProduct(prodBody
      .replace(/^(انتج|شغل|اعمل|جهز|produce|make|run)\s*/, "")
      .replace(/تشغيلتين|تشغيلات|تشغيله|batches|batch|من/g, " "));
    if (!product) return { kind: "clarify", code: "missing-product", options: [], readback: "تنتج إيه؟ اختار وصفة من اللي تحت أو قول اسمها." };
    if (batches <= 0) return { kind: "clarify", code: "zero-qty", options: [], readback: "عدد التشغيلات صفر — قول عدد أكبر من صفر." };
    if (batches > 20 && !sure) return { kind: "clarify", code: "large-batches", options: [`انتج ${batches} تشغيلة ${product} متأكد`], readback: `${arNum(batches)} تشغيلة ${product} عدد كبير — متأكد؟` };
    return { kind: "production", productQuery: product, batches, actualQtyMilli,
      wasteReason: reasonMatch?.[1]?.trim() || undefined, needsPin: true,
      readback: `تسجيل ${arNum(batches)} تشغيلة ${product}${actualQtyMilli ? `، الفعلي ${arNum(actualQtyMilli / 1000)}` : ""}؟ أكد بالرقم السري.` };
  }

  /* ---- أسئلة الشغل التقيل ---- */
  if (/اهم حاجه|اعمل ايه دلوقتي|ايه الاهم|تميز التشغيل|what matters most|next action|operations excellence|excellence score/.test(body))
    return { kind: "query", topic: "next-action", readback: "أهم حاجة دلوقتي" };
  if (/مستني قراري|مستنيه قراري|قراراتي|محتاج قراري|قرارات مستنيه|مستني تصرفي|محتاج تصرفي|تصرفي دلوقتي|what needs my decision|my decisions|decisions waiting|what needs my action/.test(body))
    return { kind: "query", topic: "decisions", readback: "اللي مستني قرارك" };
  if (/كلمني عن النهارده|ملخص النهارده|ملخص اليوم|ايه اخبار النهارده|اخبار الشغل|briefing|summary of today|how is today/.test(body))
    return { kind: "query", topic: "briefing", readback: "ملخص النهاردة" };
  if (/مصروفات|مصاريف|expenses?|spending/.test(body))
    return { kind: "query", topic: "expenses", readback: "المصروفات" };
  if (/اضعف فرع|اقل فرع|اوحش فرع|weakest branch|worst branch|lowest branch/.test(body))
    return { kind: "query", topic: "weakest-branch", productQuery: /النهارده|today/.test(body) ? "today" : undefined, readback: "أضعف فرع" };
  if (/موردين|ديون|علينا كام|مديونيه|suppliers?|what do we owe|owed/.test(body))
    return { kind: "query", topic: "suppliers", readback: "الموردين والديون" };
  if (/(امبارح|امس|yesterday)/.test(body) && /(بيعنا|بعنا|مبيعات|ايراد|sales|sold|sell|revenue)/.test(body))
    return { kind: "query", topic: "yesterday", readback: "مبيعات امبارح" };
  if (/احسن فرع|افضل فرع|best branch|top branch/.test(body))
    return { kind: "query", topic: "best-branch", productQuery: /النهارده|today/.test(body) ? "today" : undefined, readback: "أحسن فرع" };
  if (/هدف|target|goal/.test(body) && /كام|وصلنا|فين|how|progress/.test(body))
    return { kind: "query", topic: "target", readback: "الهدف وصلنا لفين" };
  if (/صافي|net profit/.test(body))
    return { kind: "query", topic: "net-profit", readback: "صافي الربح" };
  if (/(مبيعات|بيعنا|ايراد|sales|revenue)/.test(body) && /(الشهر|الفتره|period|month)/.test(body))
    return { kind: "query", topic: "month-sales", readback: "مبيعات الفترة" };
  if (/هامش|كسبنا|ربحنا|margin|profit/.test(body))
    return { kind: "query", topic: "margin", readback: "الهامش" };
  if (/بيعنا|بعنا|مبيعات|ايراد|sales|revenue|how much did we sell|sold today/.test(body))
    return { kind: "query", topic: "sales", readback: "مبيعات النهاردة" };
  if (/هالك|هدر|waste/.test(body))
    return { kind: "query", topic: "waste", readback: "الهالك" };
  if (/(خامات|مواد خام|ingredients?|reorder)/.test(body) && /(قرب|يخلص|نطلب|running low|order)/.test(body))
    return { kind: "query", topic: "reorder", readback: "خامات قربت تخلص" };
  if (/صلاحي|هيخلص|قرب يخلص|قربت تخلص|منتهي|expir|running low/.test(body))
    return { kind: "query", topic: "expiry", readback: "اللي قربت صلاحيته تخلص" };
  if (/تحويلات|التحويل|transfers?/.test(body) && /مستني|وصل|فين|كام|pending|status/.test(body))
    return { kind: "query", topic: "transfers", readback: "حالة التحويلات" };
  // سعر بس بصيغة سعر صريحة — «ضيف تمن كيلو» كمية ثُمن، مش سؤال سعر
  if (!/^(ضيف|حط|زود|هات|بيع|اديني|add|put|get me|sell)(\s|$)/.test(body)
      && (/بكام|price|how much is/.test(body) || /^(سعر|تمن)\s/.test(body)
        || /(سعر|تمن)/.test(body) && /كام/.test(body))) {
    const q = cleanProduct(body.replace(/بكام|سعر|تمن|الكيلو|كام|price|how much is/g, " "));
    if (q) return { kind: "query", topic: "price", productQuery: q, readback: `سعر ${q}` };
  }
  if (/تورت|طلبات|تسليم|cakes?/.test(body) && !/^(افتح|روح|open|go)/.test(body))
    return { kind: "query", topic: "cakes", readback: "طلبات التورت والتسليمات" };
  if (/ورديه|ورديتي|ورديات|درج|قفلنا|ما قفل|مقفلش|قفلش|لسه مفتوحه|النقديه|drawer|shift|cash|not closed/.test(body))
    return { kind: "query", topic: "shift", productQuery: /درج|drawer/.test(body) ? "drawer" : undefined, readback: "حالة الوردية والدرج" };
  if (/معلقات|معلقه|held invoices?|held/.test(body))
    return { kind: "query", topic: "held", readback: "الفواتير المعلقة" };
  if (/(خصم|discount)/.test(body) && /(حد|كام|اقدر|limit|how much)/.test(body))
    return { kind: "query", topic: "discount", readback: "حد الخصم بتاعك" };
  if (/مرتجعات|مرتجع|returns?/.test(body) && /(كام|النهارده|ايه|today|how)/.test(body))
    return { kind: "query", topic: "returns", readback: "مرتجعات النهاردة" };
  if (/رسايل|مراسلات|رساله|messages?|inbox/.test(body) && !/^(افتح|روح|open|go)/.test(body))
    return { kind: "query", topic: "messages", readback: "الرسايل المفتوحة" };
  if (/^(عندنا|فيه|do we have|is there)(\s|$)/.test(body)) {
    const q = cleanProduct(body.replace(/^(عندنا|فيه|do we have|is there)\s*/, ""));
    if (q) return { kind: "query", topic: "stock", productQuery: q, readback: `باقي ${q}` };
  }
  if (/باقي|مخزون|عندنا كام|فاضل|stock|left|how many|how much.*have/.test(body)) {
    const q = cleanProduct(body.replace(/باقي|مخزون|عندنا|فاضل|في الفرع|في الفروع|كام|ايه|stock|left|how many|how much|have|we|do/g, " "));
    return { kind: "query", topic: "stock", productQuery: q || ctx.lastProductQuery, readback: q ? `باقي ${q}` : "حالة المخزون" };
  }

  /* ---- إضافة للفاتورة: فعل صريح أو اختصار كاشير «نص كيلو كنافة» ---- */
  const posVerb = /^(ضيف|حط|زود|هات|بيع|اديني|add|put|get me|sell)(\s|$)/.test(body);
  const shorthand = /^(تمن|نص|ربع|تلت|كيلو|كيلوين|علبه|علبتين|قطعه|قطعتين|\d|واحد|اتنين|تلاته|اربعه|خمسه|half|quarter|one|two|three)(\s|$)/.test(body)
    && /(كيلو|جرام|علبه|قطعه|kilo|kg|gram|box|piece)/.test(body);
  if (posVerb || shorthand) {
    const rest = body.replace(/^(ضيف|حط|زود|هات|بيع|اديني|add|put|get me|sell)\s*/, "");
    const segs = splitItems(rest);
    const items = segs.map(parseItem);
    if (!items.length || items.some((i) => !i.productQuery))
      return { kind: "clarify", code: "missing-product", options: [], readback: "تضيف إيه للفاتورة؟ قول الصنف والكمية، زي: ضيف نص كيلو كنافة." };
    if (items.some((i) => i.qtyMilli <= 0))
      return { kind: "clarify", code: "zero-qty", options: [], readback: "الكمية صفر — قول كمية أكبر من صفر." };
    const big = items.find((i) => i.qtyMilli > 30000);
    if (big && !sure) return largeQtyClarify(big, `${body} متأكد`,
      big.unit === "kg" || big.unit === null ? `ضيف ${big.qtyMilli} جرام ${big.productQuery}` : undefined)!;
    return {
      kind: "pos-add", productQuery: items[0].productQuery, qtyMilli: items[0].qtyMilli, items,
      readback: `إضافة ${items.map(itemLabel).join(" و")} للفاتورة؟`,
    };
  }

  /* ---- تنقل ---- */
  const navVerb = /^(افتح|روح|وديني|هات|شاشه|open|go to|show|take me)/.test(body);
  for (const [screen, words] of SCREENS) {
    if (words.some((w) => body === norm(w) || body === `ال${norm(w)}` || (navVerb && body.includes(norm(w)))))
      return { kind: "navigate", screen, readback: `فتح ${words[0]}` };
  }

  /* ---- سؤال حر للـRAG: وصفة/مكونات/ازاي حاجة بتتعمل — الخادم
     بيجاوب من بيانات المحل بمصادر وبصلاحية الدور، مش من هنا ---- */
  if (/ازاي|إزاي|كيف|وصفه|مكونات|مقادير|recipe|ingredients|how do|how does|how to/.test(body))
    return { kind: "ask", query: rawInput.trim(), readback: "سؤال للسيستم" };

  /* ---- اسم صنف لوحده غامض: إضافة ولا سؤال مخزون؟ ---- */
  if (body.split(" ").length <= 3 && !/كام|ايه|فين|ليه|ازاي|النهارده|اوي|حلو|الجو/.test(body))
    return {
      kind: "clarify", code: "bare-product",
      options: [`ضيف ${body}`, `باقي ${body} كام`],
      readback: `«${body}» — تضيفها للفاتورة ولا تسأل باقي منها كام؟`,
    };
  return { kind: "unknown", readback: "مش فاهم الأمر. جرّب: ضيف نص كيلو كنافة، أو باقي البسبوسة كام، أو بيعنا كام النهاردة." };
}

/** وضع زبون واقف: اللي يتقال بصوت قدامه بس — سعر وباقي صنف وصلاحية.
 *  مبيعات/هامش/هالك/درج/رسايل/عربونات/خطة إنتاج ما تتقالش ولا تظهر أرقامها. */
export const customerSafe = (topic: string) =>
  topic === "stock" || topic === "expiry" || topic === "price" || topic === "shift" || topic === "held";

/** صلاحية الدور قبل القراءة الراجعة أصلًا — مش بعد ما يوصل للتأكيد. */
export function roleCan(role: string, intent: VoiceIntent): boolean {
  const known = ["OWNER", "ADMIN", "CASHIER", "FACTORY"].includes(role);
  if (!known) return false; // دور مش معروف = رفض، مش سماح افتراضي
  const owner = role === "OWNER" || role === "ADMIN";
  switch (intent.kind) {
    case "control": case "clarify": case "unknown": case "ask": return true;
    case "navigate": {
      const screens: Record<string, string[] | null> = {
        today: null, branches: null, cakes: null, inventory: null, executive: null,
        pos: ["OWNER", "ADMIN", "CASHIER"], shifts: ["OWNER", "ADMIN", "CASHIER"],
        production: ["OWNER", "ADMIN", "FACTORY"],
        owner: ["OWNER", "ADMIN"], accounting: ["OWNER", "ADMIN"], settings: ["OWNER", "ADMIN"],
        catalog: ["OWNER", "ADMIN"], growth: ["OWNER", "ADMIN", "CASHIER"], simple: ["OWNER", "ADMIN"],
      };
      if (!(intent.screen in screens)) return false;
      const roles = screens[intent.screen];
      return roles === null || roles.includes(role);
    }
    case "pos-add": case "pos-hold": case "pos-recall": case "pos-remove": case "pos-discount":
    case "cake-deliver": case "transfer-receive":
      return role !== "FACTORY";
    case "production": return owner || role === "FACTORY";
    case "transfer-approve": return owner;
    case "transfer-create": case "cake-advance": case "waste-record": return true;
    case "message-send": return intent.scope === "all" ? owner : true;
    case "ops-action": {
      if (intent.action === "decision-approve" || intent.action === "purchase-order"
        || intent.action === "purchase-receive" || intent.action === "plan-execute"
        || intent.action === "count-approve" || intent.action === "override")
        return owner || role === "FACTORY";
      if (intent.action === "attendance" || intent.action === "expense") return owner;
      return true;
    }
    case "query": {
      if (owner) return true;
      if (role === "FACTORY") return ["waste", "stock", "cakes", "expiry", "messages", "forecast", "transfers", "reorder", "price", "branch-needs", "briefing", "decisions", "next-action", "scenarios", "plan-status", "delivery"].includes(intent.topic);
      if (role === "CASHIER") return ["sales", "waste", "stock", "cakes", "shift", "expiry", "messages", "forecast", "price", "transfers", "branch-needs", "briefing", "decisions", "next-action", "target", "yesterday", "held", "discount", "returns", "delivery", "offline"].includes(intent.topic);
      return false;
    }
    default: return false;
  }
}

export interface VoiceExample { label: string; labelEn: string; command: string; commandEn: string }
const ex = (label: string, labelEn: string, command: string, commandEn: string): VoiceExample =>
  ({ label, labelEn, command, commandEn });

/** أوامر شغل تقيل لكل دور — مش أسئلة تافهة، دي اللي بتتقال وسط الشغل. */
export const VOICE_EXAMPLES_BY_ROLE: Record<string, VoiceExample[]> = {
  CASHIER: [
    ex("ضيف للفاتورة", "Add to invoice", "ضيف نص كيلو كنافة وربع كيلو بسبوسة", "add half a kilo kunafa and a quarter kilo basbousa"),
    ex("باقي صنف", "Stock left", "باقي البسبوسة كام في الفرع؟", "how much basbousa is left?"),
    ex("تورت وتسليمات", "Cakes due", "طلبات التورت اللي تسليمها النهاردة إيه؟", "which cakes are due today?"),
    ex("صلاحية قربت", "Expiring soon", "إيه اللي قربت صلاحيته تخلص؟", "what is expiring soon?"),
    ex("فواتير معلقة", "Held invoices", "المعلقات إيه؟", "what held invoices do I have?"),
    ex("رسايل مفتوحة", "Open messages", "الرسايل المفتوحة إيه؟", "what messages are open?"),
    ex("اسأل السيستم", "Ask the system", "ازاي أعمل مرتجع؟", "how do I make a return?"),
  ],
  FACTORY: [
    ex("سجّل إنتاج", "Record production", "انتج تلات تشغيلات بسبوسة", "produce three batches of basbousa"),
    ex("خطة بكرة", "Tomorrow's plan", "ننتج إيه بكرة؟", "what should we produce tomorrow?"),
    ex("هالك", "Waste", "الهالك كام النهاردة؟", "what is the waste today?"),
    ex("تورت للتحضير", "Cakes to prepare", "التورت اللي للتحضير كام؟", "how many cakes to prepare?"),
    ex("خامات قربت", "Ingredients low", "الخامات اللي قربت تخلص إيه؟", "which ingredients are running low?"),
    ex("احتياج الفروع", "Branch needs", "الفروع ناقصها إيه؟", "what do the branches need?"),
    ex("حوّل لفرع", "Transfer to a branch", "حوّل خمسة كيلو بسبوسة لفرع ميدان المطافي", "transfer five kilos of basbousa to the Fire Station branch"),
    ex("اسأل السيستم", "Ask the system", "وصفة البسبوسة فيها إيه؟", "what is in the basbousa recipe?"),
  ],
  OWNER: [
    ex("ملخص النهاردة", "Today's briefing", "كلمني عن النهاردة", "give me today's briefing"),
    ex("اللي مستني قرارك", "Needs your decision", "إيه اللي مستني قراري؟", "what needs my decision?"),
    ex("بيع وهامش", "Sales & margin", "بيعنا كام النهاردة والهامش كام؟", "how much did we sell today, and the margin?"),
    ex("خطة بكرة", "Tomorrow's plan", "ننتج إيه بكرة؟", "what should we produce tomorrow?"),
    ex("اعتماد تحويل", "Approve transfer", "اعتمد التحويل اللي مستني", "approve the pending transfer"),
    ex("هالك وصلاحية", "Waste & expiry", "الهالك كام وإيه اللي قرب يخلص؟", "what is the waste?"),
    ex("اسأل السيستم", "Ask the system", "وصفة البسبوسة فيها إيه؟", "what is in the basbousa recipe?"),
  ],
};
VOICE_EXAMPLES_BY_ROLE.ADMIN = [
  ex("اللي مستني قرارك", "Needs your decision", "إيه اللي مستني قراري؟", "what needs my decision?"),
  ex("مين ما قفلش", "Who has not closed", "مين ما قفلش ورديته؟", "who has not closed their shift?"),
  ex("اعتماد تحويل", "Approve transfer", "اعتمد التحويل اللي مستني", "approve the pending transfer"),
  ex("ابعت رسالة", "Send a message", "ابعت رسالة للكل إن فيه اجتماع بكرة", "send a message to everyone that there is a meeting tomorrow"),
  ex("تحويلات مستنية", "Pending transfers", "التحويلات المستنية فين؟", "what transfers are pending?"),
  ex("هالك وصلاحية", "Waste & expiry", "الهالك كام وإيه اللي قرب يخلص؟", "what is the waste?"),
  ex("اسأل السيستم", "Ask the system", "آخر رسالة عن الكنافة إيه؟", "what is the latest message about kunafa?"),
];
export const VOICE_EXAMPLES = VOICE_EXAMPLES_BY_ROLE.OWNER.map((e) => e.command);
