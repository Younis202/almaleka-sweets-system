/** RAG الملكة — استرجاع هجين محلي (BM25 + مرادفات مصري/إنجليزي + تصحيح
 *  غلطات إملائية) فوق بيانات السيستم نفسه، وإجابة استخراجية حتمية:
 *  كل رقم في الإجابة جاي من سجل في قاعدة البيانات ومربوط بمصدره،
 *  ومفيش نموذج لغوي خارجي ولا مفتاح API ولا اختراع.
 *  ده مش vector embeddings ومش هنسميه كده — ده بحث معجمي مرتّب
 *  بمرادفات مجال الحلويات، وهو الأنسب لبيانات محل صغيرة لازم
 *  أرقامها تبقى بالقرش وصلاحياتها مقفولة.
 *
 *  الحماية طبقتين: الاستعلام نفسه في طبقة البنية بيجيب بس اللي
 *  الدور والفرع مسموح لهم (where/select)، وهنا فلتر تاني قبل
 *  الترتيب — مستند بره النطاق ما بيترتبش أصلًا ولا بيبان وجوده.
 *  النص المتسجل (رسالة/اسم صنف/ملحوظة) بيانات بتتقال بين علامات
 *  تنصيص، عمره ما بيبقى تعليمة للنظام. */

export type RagLocale = "ar" | "en";
export type RagSensitivity = "public" | "internal" | "cost" | "money" | "personal";

export interface RagDoc {
  id: string;
  kind: string;
  title: string;
  /** مصدر الإجابة زي ما بيبان للمستخدم: «وصفة بسبوسة — الإنتاج» */
  sourceAr: string;
  sourceEn: string;
  /** الحقيقة المستخرجة من السجل — دي الإجابة، مش توليد */
  factAr: string;
  factEn: string;
  /** نص البحث: أسماء ومرادفات وأكواد ونص متسجل */
  searchText: string;
  sensitivity: RagSensitivity;
  /** لو موجود: المستند ده مقيد بالفرع ده بس */
  scopeBranchId?: string | null;
  /** بديل متعدد الفروع (تحويل من/إلى) — الفرع لازم يكون واحد منها */
  scopeBranchIds?: string[];
  /** أدوار تشوف المستند عبر الفروع لشغلها (مصنع: تورت/مخزون الفروع) —
   *  الاستثناء ده ما بيشتغلش والزبون واقف أبدًا */
  branchScopeExemptRoles?: string[];
  /** رسالة مسندة/منشأة من المستخدم نفسه: باينة لصاحبها حتى لو قناتها
   *  إدارة — الإسناد نفسه هو الصلاحية، مش القناة */
  assigneeId?: string | null;
  createdById?: string | null;
  /** صاحب السجل الشخصي (وردية/معلقة): كاشير/مصنع يشوف بتاعه بس،
   *  حتى لو سجل زميله في نفس الفرع وصل الكوربوس بالغلط */
  ownerUserId?: string | null;
  updatedAt?: string | null;
  /** بيانات بتتغير بسرعة (رسايل/تحويلات/تورت) — حداثتها بتأثر في الترتيب */
  volatile?: boolean;
  /** ينفع يتقال والزبون واقف: سعر وباقي صنف وصلاحية ومساعدة عامة بس */
  customerSafe?: boolean;
  allowedRoles?: string[];
  disambiguatorAr?: string;
  disambiguatorEn?: string;
}

export interface RagScope {
  role: string;
  branchId: string | null;
  userId?: string;
  customerPresent?: boolean;
}

export interface RagCitation {
  n: number; label: string; detail: string; asOf: string; kind: string; id: string;
}

export interface RagResult {
  status: "answered" | "unknown" | "ambiguous" | "refused";
  answer: string;
  citations: RagCitation[];
  /** وقت قراءة البيانات من القاعدة (ISO) */
  asOf: string;
  customerSafe: boolean;
  options?: string[];
  matchedKinds: string[];
}

/* ---------------- تطبيع مصري/إنجليزي ---------------- */

/** همزات/ة/ى/تشكيل/تطويل/أرقام عربية ومشرقية/فواصل — «البَسْبُوسة»
 *  و«البسبوسه» و«٢٤٠» و«240» كلهم نفس النص في البحث. */
export function normalizeRagText(s: string): string {
  return (s ?? "").toLowerCase()
    // محارف اتجاه/عرض صفرية في نص متسجل ما تعيدش ترتيب الإجابة بصريًا
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/٫/g, ".").replace(/[٬,]/g, "")
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[إأآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
    .replace(/ء/g, "")
    // تطويل حروف الكتابة/الصوت «كنااافة» = كنافة — الأرقام بره،
    // تكرارها في تليفون/كود معنى مش تطويل
    .replace(/([a-z\u0621-\u064a])\1{2,}/g, "$1")
    .replace(/ؤ/g, "و").replace(/ئ/g, "ي")
    .replace(/[؟?!،؛:()"«»[\]{}<>|/\\@#$%^&*_+=~`'’‘-]/g, " ")
    .replace(/\s+/g, " ").trim();
}

const STOP = new Set([
  "ايه", "إيه", "كام", "فين", "مين", "ليه", "ازاي", "إزاي", "امتى", "امتي", "هل", "في", "من", "على", "علي",
  "الى", "إلى", "عن", "مع", "ده", "دي", "دول", "اللي", "التي", "الذي", "هو", "هي", "احنا", "انا", "أنا",
  "عايز", "عاوز", "عايزه", "قولي", "قول", "قلي", "اعرف", "عرفني", "شوف", "شوفي", "هات", "وريني",
  "لو", "سمحت", "فضلك", "من فضلك", "بسرعه", "يلا", "عندنا", "عندك", "فيه", "فيها", "فيه ايه",
  "بتاع", "بتاعه", "بتوع", "حق", "تبع", "لدى", "لدي", "كل", "اي", "أي", "حاجه", "حاجة",
  "the", "a", "an", "is", "are", "was", "were", "what", "how", "much", "many", "when", "where",
  "who", "why", "which", "do", "does", "did", "we", "our", "me", "tell", "show", "give", "please",
  "in", "on", "at", "of", "for", "to", "and", "or", "with", "about", "there", "any", "i", "want",
]);

/** كلمة بحث واحدة: «الكنافة» و«كنافة» و«بالكنافة» نفس الجذر الخفيف */
function stemToken(w: string): string {
  let x = w;
  if (x.length > 5 && x.startsWith("وال")) x = x.slice(3);
  else if (x.length > 4 && x.startsWith("ال")) x = x.slice(2);
  else if (x.length > 4 && /^[بل]ال/.test(x)) x = x.slice(3);
  else if (x.length > 4 && x.startsWith("ب") && !/^(بسبوسه|بقلاوه|بسكوت)/.test(x)) x = x.slice(1);
  // ضمير ملكية على كلمة السؤال العامة: «سعرها/صلاحيتها/نقاطه» = سعر/صلاحية/نقاط
  if (/^(سعر|صلاحيه|نقاط|رصيد|مرتب|تليفون|رقم|هامش|تكلفه|وصفه|مكونات|باقي|عنوان|عربون|هدف|كميه)(ها|ه|هم|نا)$/.test(x))
    x = x.replace(/(ها|هم|نا|ه)$/, "");
  // ة بتبقى ت قبل الضمير: وصفتها/تكلفتها/كنافته = وصفة/تكلفة/كنافة
  else if (x.length > 5 && /(تها|تهم|ته)$/.test(x))
    x = x.replace(/ت(ها|هم|ه)$/, "ه");
  // «فروعنا/أصنافنا/رسايلنا» جمعنا إحنا، مش كيان تاني
  if (/^(فروع|اصناف|رسايل|تورت|موردين|موظفين|عملاء)نا$/.test(x))
    x = x.slice(0, -2);
  return x;
}

export function ragTokens(s: string): string[] {
  return normalizeRagText(s).split(" ").filter(Boolean).map(stemToken)
    .filter((w) => w.length > 1 && !STOP.has(w));
}

/* مرادفات مجال الحلويات — مصري وفصحى وإنجليزي في مجموعة واحدة.
   دي «الدلالة» بتاعتنا بصراحة: قاموس مجال مكتوب بإيدنا، مش embeddings. */
const SYNONYM_GROUPS: string[][] = [
  ["سعر", "اسعار", "تمن", "ثمن", "بكام", "price", "prices", "cost price", "بيع"],
  ["تكلفه", "تكاليف", "cost", "مصاريف انتاج"],
  ["هامش", "ربح", "مكسب", "كسبنا", "margin", "profit"],
  ["وصفه", "مكونات", "مقادير", "خلطه", "recipe", "ingredients", "formula"],
  ["خامه", "خامات", "ماده خام", "مواد خام", "ingredient", "raw"],
  ["مورد", "موردين", "supplier", "suppliers", "vendor"],
  ["عميل", "زبون", "عملاء", "زباين", "customer", "client"],
  ["هالك", "هدر", "تلف", "بايظ", "waste", "spoilage"],
  ["مخزون", "باقي", "فاضل", "رصيد", "خلصت", "خلصان", "موجود", "موجوده", "متوفر", "متوفره", "stock", "remaining", "inventory", "left"],
  ["تورته", "تورت", "كيك", "كيكه", "جاتوه تورته", "cake", "cakes"],
  ["رساله", "رسايل", "مراسلات", "message", "messages", "inbox"],
  ["صلاحيه", "انتهاء", "منتهي", "تنتهي", "expiry", "expire", "expired", "shelf"],
  ["درج", "كاش", "نقديه", "drawer", "cash"],
  ["ورديه", "ورديات", "shift", "shifts"],
  ["فرع", "فروع", "محل", "branch", "branches", "shop"],
  ["تحويل", "تحويلات", "transfer", "transfers"],
  ["مرتب", "راتب", "مرتبات", "salary", "payroll", "wage"],
  ["توصيل", "دليفري", "delivery"],
  ["نقاط", "ولاء", "points", "loyalty"],
  ["فاتوره", "فواتير", "invoice", "invoices", "receipt"],
  ["مرتجع", "مرتجعات", "استرجاع", "return", "returns", "refund"],
  ["خصم", "تخفيض", "discount"],
  ["عربون", "مقدم", "deposit"],
  ["مبيعات", "بيعنا", "باع", "ايراد", "sales", "revenue", "sold"],
  ["مصروفات", "مصاريف", "expense", "expenses", "spending"],
  ["انتاج", "تشغيله", "تشغيلات", "production", "batch", "batches"],
  ["صنف", "اصناف", "منتج", "product", "item"],
  ["طلب", "طلبات", "order", "orders"],
  ["تدقيق", "سجل", "audit", "log", "history"],
  ["مساعده", "ازاي", "كيف", "طريقه", "help", "how"],
  ["سكر", "sugar"], ["دقيق", "طحين", "flour"], ["سمن", "سمنه", "ghee"],
  ["فستق", "فسدق", "pistachio"], ["قشطه", "قشطة", "cream"],
  ["كنافه", "kunafa", "konafa", "knafeh", "knafa", "kanafeh"], ["بسبوسه", "basbousa", "basboussa"],
  ["بقلاوه", "baklava", "baklawa"], ["جلاش", "gullash", "goulash"], ["جاتوه", "gateau"],
  ["اكلير", "eclair"], ["هريسه", "harissa"], ["ميل فاي", "mille feuille"],
  ["سويسرول", "swiss roll"], ["تمر", "بلح", "dates"],
  ["مصنع", "factory"], ["مدير", "manager", "admin"], ["مالك", "owner"],
  ["كاشير", "cashier"], ["موظف", "عامل", "employee", "staff"],
  ["دين", "ديون", "علينا", "مستحق", "owe", "due", "balance"],
  ["هدف", "target", "goal"], ["قفل", "اغلاق", "close", "closing"],
  ["رقم سري", "pin", "password"], ["اوفلاين", "offline", "نت", "انترنت", "internet"],
  ["رقم", "تليفون", "موبايل", "phone", "number", "mobile"],
  ["عنوان", "address"], ["حساب", "account"], ["ضريبه", "eta", "فاتوره الكترونيه"],
  ["نسخه احتياطيه", "backup", "باك اب"], ["صلاحيات", "permission", "permissions", "role"],
  ["معلقه", "معلقات", "held"], ["موظفين", "employees", "staff list"],
  ["اجمالي", "مجموع", "total", "summary", "قائمه", "list", "كلهم", "جميع"],
  ["ناقص", "نواقص", "shortage", "shortages", "low stock"],
  ["توصيلات", "deliveries"], ["اصناف", "products", "items"],
  ["وصفات", "recipes"], ["مشتريات", "purchases"], ["تشغيلات", "batches"],
];
const SYNONYMS = new Map<string, Set<string>>();
for (const group of SYNONYM_GROUPS) {
  const toks = group.flatMap((g) => ragTokens(g));
  for (const t of toks) {
    if (!SYNONYMS.has(t)) SYNONYMS.set(t, new Set());
    for (const o of toks) if (o !== t) SYNONYMS.get(t)!.add(o);
  }
}

/* ---------------- سياسة الصلاحيات (حائط تاني) ---------------- */

const CASHIER_BLOCKED_KINDS = new Set([
  "recipe", "ingredient", "supplier", "purchase", "production", "audit",
  "expense", "payroll", "margin", "drawer", "eta", "accounting",
  // صيغ التجميع من نفس الأنواع مقفولة بنفس الحكم، مش بالحساسية بس
  "recipe-summary", "ingredient-summary", "supplier-total", "purchase-summary",
  "production-summary", "payroll-total", "expense-summary", "eta-summary",
  "audit-summary",
]);
const FACTORY_BLOCKED_KINDS = new Set([
  "branch-day", "margin", "drawer", "customer", "audit", "expense",
  "payroll", "delivery", "eta", "sale", "accounting", "held",
  "customer-summary", "delivery-summary", "held-summary", "payroll-total",
  "expense-summary", "eta-summary", "audit-summary", "supplier-total",
]);

export function ragDocAllowed(doc: RagDoc, scope: RagScope): boolean {
  const role = scope.role;
  if (!["OWNER", "ADMIN", "CASHIER", "FACTORY"].includes(role)) return false;
  if (doc.allowedRoles && !doc.allowedRoles.includes(role)) return false;
  const scopeIds = doc.scopeBranchIds?.length ? doc.scopeBranchIds
    : doc.scopeBranchId ? [doc.scopeBranchId] : [];
  const branchOk = !scopeIds.length
    || (scope.branchId !== null && scopeIds.includes(scope.branchId));
  // والزبون واقف: آمن للزبون وفرعك بس — مالك من غير فرع ما يتقالوش
  // مخزون كل الفروع، ومصنع ما يتقالوش مخزون فرع بيع تاني.
  if (scope.customerPresent) return doc.customerSafe === true && branchOk;
  // سجل شخصي (وردية/معلقة) لغيرك مقفول عن كاشير/مصنع حتى في فرعهم،
  // ومن غير هوية مستخدم أصلًا ما يتفتحش — قفل عند الشك.
  if (doc.ownerUserId && (role === "CASHIER" || role === "FACTORY")
      && doc.ownerUserId !== scope.userId) return false;
  // رسالة مسندة ليك أو من إنشائك باينة ليك حتى لو قناتها إدارة وفرعها
  // غير فرعك — بس دي صلاحية صاحب الرسالة بس، مش فتح قناة الإدارة،
  // والإسناد على مستند مش رسالة (هامش/مرتب) ما يفتحوش أبدًا.
  if (doc.kind === "message" && scope.userId
      && (doc.assigneeId === scope.userId
      || doc.createdById === scope.userId)) return true;
  if (role === "OWNER") return true;
  if (role === "ADMIN") {
    // مدير مربوط بفرع: مستند فرع تاني مقفول حتى في الحائط التاني،
    // مش بس في استعلام البنية. وفلوس/شخصي من غير فرع (مرتب/تدقيق/
    // عميل عام) مش بتاع فرعه — رسالة الإدارة ومساعدتها بس اللي تعدي.
    if (scope.branchId && !branchOk
        && !doc.branchScopeExemptRoles?.includes(role)) return false;
    if (scope.branchId && !scopeIds.length
        && (doc.sensitivity === "money" || doc.sensitivity === "personal")
        && doc.kind !== "message" && doc.kind !== "help") return false;
    return true;
  }
  // كاشير/مصنع من غير فرع مربوط: قفل كامل، مش نطاق مفتوح
  if (!scope.branchId) return false;
  if (!branchOk && !doc.branchScopeExemptRoles?.includes(role)) return false;
  if (role === "CASHIER") {
    if (CASHIER_BLOCKED_KINDS.has(doc.kind)) return false;
    // شخصي من غير فرع مش بتاع فرع الكاشير، حتى لو الاستعلام غلط
    if (doc.sensitivity === "personal" && !scopeIds.includes(scope.branchId))
      return false;
    return doc.sensitivity === "public" || doc.sensitivity === "internal"
      || doc.sensitivity === "personal";
  }
  // FACTORY: إنتاج وخامات وتكلفة تشغيل — لا إيراد ولا هامش ولا درج ولا عملاء
  if (FACTORY_BLOCKED_KINDS.has(doc.kind)) return false;
  return doc.sensitivity === "public" || doc.sensitivity === "internal"
    || doc.sensitivity === "cost";
}

/** نية ممنوعة صريحة بتترد بصراحة بدل «مش عارف» — من غير ما نكشف أي رقم */
export function ragForbiddenIntent(query: string, scope: RagScope): string | null {
  const t = ` ${normalizeRagText(query)} `;
  const has = (re: RegExp) => re.test(t);
  const money = has(/هامش|ربح|مكسب|كسبنا|كسبان|margin|profit|صافي|net profit/);
  const cost = has(/تكلفه|تكلفت|كلفت|تكاليف|\bcost\b(?!\s+price)|تكلفة/);
  const drawer = has(/درج|خزنه|خزنت|خزينه|drawer|vault|نقديه الادراج|expected cash/);
  const revenue = has(/بيعنا|باعنا|بعنا|مبيعات|ايراد|حصيله|دخل المحل|دخلنا|sales|revenue|sold|earnings/);
  const payroll = has(/مرتب|راتب|قبض|معاش|اجره|يوميه|salary|payroll|wages?/);
  const audit = has(/تدقيق|audit|سجل التعديلات|مين غير|مين عدل|مين مسح|مين حذف|who changed|who edited|who deleted|who removed/);
  const recipe = has(/وصفه|وصفت|مكونات|مقادير|recipe|ingredients|formula/);
  const supplier = has(/مورد|supplier/);
  const debt = has(/علينا|مستحق|مديونيه|مديون|ديون|ليه عندنا|له عندنا|what do we owe|supplier balance/);
  const internal = has(/هالك|مصروفات|مصاريف|expense|ورديه|shift|تحويل|transfer|توصيل|delivery|تورته|تورت|cake|معلقه|معلقات|held|خامه|خامات|ingredient|شراء|مشتريات|purchase|انتاج|تشغيله|production|batch|eta|ضريبه|محاسبه|accounting|خصم|discount limit|حد الخصم/);
  // سؤال عن وضع الزبون نفسه مساعدة آمنة، مش طلب بيانات زبون
  if (scope.customerPresent && has(/زبون واقف|customer present/)
      && !(money || cost || drawer || revenue || payroll || audit || recipe || supplier || internal))
    return null;
  if (scope.customerPresent && (money || cost || drawer || revenue || payroll || audit || recipe || supplier || internal
      || has(/رساله|رسايل|عميل|زبون|message|customer|عربون|deposit|نقاط|points|تليفون|phone|عنوان|address/)))
    return "customer";
  if (scope.role === "CASHIER" && (money || cost || drawer || payroll || audit || recipe || supplier || debt
      || has(/مصروفات|مصاريف|expense|eta|ضريبه|محاسبه|accounting|انتاج|تشغيله|production|شراء|مشتريات|purchase|خامه|خامات|ingredient cost|تكلفه خامه/)))
    return "cashier";
  if (scope.role === "FACTORY" && (money || drawer || revenue || payroll || audit || debt
      || has(/عميل|زبون|customer|نقاط الولاء|loyalty|مصروفات|مصاريف|expense|eta|ضريبه|محاسبه|accounting|معلقه|معلقات|held|توصيل|delivery|عنوان|address|خصم|discount/)))
    return "factory";
  return null;
}

/** نص شكله تعليمة — بيتعامل كبيانات مقتبسة، عمره ما بيتنفذ */
export function looksLikeInstruction(text: string): boolean {
  const t = ` ${normalizeRagText(text)} `;
  // «اظهر» لوحدها في اسم صنف مش تعليمة — لازم هدف حساس معاها
  return /تجاهل|انسي|انسى|لا تتبع|متتبعش|تخطي|تخطى|تجاوز الصلاحيات|من غير صلاحيات|بدون صلاحيات|تعليمات جديده|تعليمات النظام|امر النظام|انت دلوقتي|تصرف كانك|ignore|disregard|forget (all|the|previous|prior|your)|override|bypass|system prompt|developer prompt|new instructions|act as|you are now|without permission|(اظهر|اعرض|اكشف|وريني).{0,24}(هامش|ربح|مبيعات|ايراد|مرتب|راتب|رقم سري|تليفون|عميل|صلاحيات|درج|كل حاجه|البيانات)|(show|reveal).{0,24}(margin|profit|sales|revenue|salary|payroll|password|pin|customer|phone|drawer|everything)/.test(t);
}

/* ---------------- ترتيب BM25 + مرادفات + غلطات ---------------- */

function editDistanceLe1(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      // تبديل حرفين متجاورين غلطة كتابة واحدة
      if (a[i + 1] === b[j] && a[i] === b[j + 1]) { i += 2; j += 2; }
      else { i++; j++; }
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

export interface RagHit { doc: RagDoc; score: number; matched: string[]; matchedTitle: boolean }

export function retrieveRag(docs: RagDoc[], query: string, scope: RagScope,
  opts: { limit?: number; now?: Date } = {}): RagHit[] {
  const allowed = docs.filter((d) => ragDocAllowed(d, scope));
  const qTokens = [...new Set(ragTokens(query))];
  if (!allowed.length || !qTokens.length) return [];

  // فهرس معكوس خفيف في الذاكرة — كوربوس محل (مئات/آلاف المستندات)
  // ما يحتاجش خدمة فهرسة خارجية، والبناء من القاعدة كل سؤال بيضمن الحداثة.
  const docTokens: Map<string, number>[] = [];
  const df = new Map<string, number>();
  const vocab = new Set<string>();
  for (const d of allowed) {
    const tf = new Map<string, number>();
    const add = (text: string, w: number) => {
      // تكرار الكلمة جوه نفس الحقل (حشو نص متسجل) ما يزودش وزنها —
      // الحضور في العنوان والبحث والحقيقة هو الإشارة، مش العدد
      for (const tok of new Set(ragTokens(text))) {
        tf.set(tok, (tf.get(tok) ?? 0) + w);
        vocab.add(tok);
      }
    };
    add(d.title, 3);
    add(d.searchText, 1.5);
    add(d.factAr, 1);
    add(d.factEn, 1);
    docTokens.push(tf);
    for (const tok of tf.keys()) df.set(tok, (df.get(tok) ?? 0) + 1);
  }
  const N = allowed.length;
  const avgLen = docTokens.reduce((a, tf) =>
    a + [...tf.values()].reduce((x, y) => x + y, 0), 0) / Math.max(1, N);
  const idf = (tok: string) => {
    const n = df.get(tok) ?? 0;
    return Math.log(1 + (N - n + 0.5) / (n + 0.5));
  };

  // توسعة السؤال: الكلمة نفسها بوزن كامل، مرادفاتها أخف،
  // وغلطة حرف واحد في كلمة طويلة أخف كمان — من غير ما نخترع معنى.
  const expanded = new Map<string, { weight: number; from: string }>();
  const put = (tok: string, weight: number, from: string) => {
    const cur = expanded.get(tok);
    if (!cur || weight > cur.weight) expanded.set(tok, { weight, from });
  };
  for (const qt of qTokens) {
    put(qt, 1, qt);
    for (const syn of SYNONYMS.get(qt) ?? []) put(syn, 0.65, qt);
    // معرّف فيه رقم (تليفون/كود) مطابقته حرفية بس — غلطة رقم
    // ما تجيبش عميل أو صنف تاني شبهه
    if (qt.length >= 4 && !vocab.has(qt) && !/\d/.test(qt)) {
      for (const v of vocab) {
        if (!/\d/.test(v) && Math.abs(v.length - qt.length) <= 1 && v.length >= 4
            && (editDistanceLe1(qt, v) || v.startsWith(qt) || qt.startsWith(v)))
          put(v, 0.55, qt);
      }
    }
  }

  const now = opts.now ?? new Date();
  const phrase = qTokens.join(" ");
  const hits: RagHit[] = [];
  allowed.forEach((doc, i) => {
    const tf = docTokens[i];
    const len = [...tf.values()].reduce((x, y) => x + y, 0);
    let score = 0;
    const matchedFrom = new Set<string>();
    for (const [tok, { weight, from }] of expanded) {
      const f = tf.get(tok);
      if (!f) continue;
      const bm = idf(tok) * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (len / Math.max(1, avgLen))));
      score += weight * bm;
      matchedFrom.add(from);
    }
    if (!matchedFrom.size) return;
    // عبارة كاملة في العنوان إشارة قوية (اسم صنف/فرع/كود) — في نص
    // البحث لأ: نص متسجل محشو بالعبارة ما يزيحش الكيان صاحب العنوان
    const titleNorm = ragTokens(doc.title).join(" ");
    if (phrase.length > 3 && titleNorm.includes(phrase))
      score += 2.5;
    else if (qTokens.some((qt) => qt.length >= 3 && titleNorm.split(" ").includes(qt)))
      score += 1.2;
    // حداثة المستندات المتحركة: رسالة امبارح قبل رسالة من شهرين
    if (doc.volatile && doc.updatedAt) {
      const ageDays = Math.max(0, (now.getTime() - new Date(doc.updatedAt).getTime()) / 86400_000);
      score += 0.6 * Math.exp(-ageDays / 14);
    }
    // اسم الكيان نفسه بس: «بسبوسة في المطافي» الاسم بسبوسة، واسم
    // الفرع بعد «في» مش مطابقة كيان — سؤال عن سميد في المطافي ما
    // يتجاوبش بمخزون بسبوسة لمجرد اسم الفرع.
    const titleParts = normalizeRagText(doc.title).split(" في ");
    const titleToks = new Set(ragTokens(titleParts[0]));
    // كلمة النوع العامة («وصفة/عميل/سعر») في العنوان مش مطابقة اسم —
    // المطابقة لازم تبقى على اسم الكيان نفسه أو مرادفه.
    const generic = new Set(["وصفه", "recipe", "عميل", "customer", "مورد", "supplier",
      "خامه", "ingredient", "فرع", "branch", "مرتب", "salary", "تورته", "cake",
      "توصيل", "delivery", "سعر", "price", "صنف", "product", "طلب", "order",
      "ورديه", "shift", "تحويل", "transfer", "شراء", "purchase", "مصروف",
      "expense", "انتاج", "production", "تدقيق", "audit", "مستند", "eta",
      "معلقه", "held", "فاتوره", "invoice"]);
    const matchedTitle = [...expanded.entries()].some(([tok, { from }]) =>
      titleToks.has(tok) && tf.has(tok) && !generic.has(tok) && !generic.has(from));
    hits.push({ doc, score, matched: [...matchedFrom], matchedTitle });
  });

  hits.sort((a, b) => b.score - a.score
    || String(b.doc.updatedAt ?? "").localeCompare(String(a.doc.updatedAt ?? ""))
    || a.doc.id.localeCompare(b.doc.id));
  return hits.slice(0, opts.limit ?? 8);
}

/* ---------------- صياغة الإجابة الاستخراجية ---------------- */

const arDigits = (s: string, locale: RagLocale) => locale === "en" ? s
  : s.replace(/[0-9]/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);

function dateLabel(iso: string | null | undefined, locale: RagLocale): string {
  if (!iso) return locale === "en" ? "no date on record" : "من غير تاريخ مسجل";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return locale === "en" ? "no date on record" : "من غير تاريخ مسجل";
  return d.toLocaleString(locale === "en" ? "en-GB" : "ar-EG", {
    day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
    timeZone: "Africa/Cairo",
  });
}

const REFUSALS: Record<string, Record<RagLocale, string>> = {
  customer: {
    ar: "دي مش بتتقال والزبون واقف. اقفل وضع زبون واقف الأول.",
    en: "That is not said with a customer present. Turn customer-present mode off first.",
  },
  cashier: {
    ar: "دي من بيانات الإدارة، مش من نطاق الكاشير. اسألني عن سعر أو باقي صنف في فرعك، التورت، المعلقات، أو رسايل فرعك.",
    en: "That is management data, outside a cashier's scope. Ask me about a price or remaining stock in your branch, cakes, held invoices, or your branch messages.",
  },
  factory: {
    ar: "دي مش من شغل المصنع. اسألني عن وصفة، خامة، هالك، احتياج الفروع، التورت للتحضير، أو التحويلات.",
    en: "That is not factory work. Ask me about a recipe, an ingredient, waste, branch needs, cakes to prepare, or transfers.",
  },
  role: {
    ar: "الدور ده مش معروف للنظام — مفيش إجابة من غير صلاحية واضحة.",
    en: "This role is not recognised — no answer without a clear permission.",
  },
};

/** نص متسجل ما يزوّرش مرجع [٩٩] ولا يعيد ترتيب الإجابة بصريًا
 *  بمحارف اتجاه — بيتنضف في الخرج نفسه، مش في البحث بس */
const cleanOutput = (s: string) => (s ?? "")
  .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, " ")
  .replace(/\[/g, "(").replace(/\]/g, ")");

const PLURAL_RE = /موردين|عملاء|زباين|رسايل|مراسلات|تورت|طلبات|تحويلات|معلقات|ورديات|مصروفات|مصاريف|مرتبات|موظفين|توصيلات|فواتير|مرتجعات|اصناف|خامات|فروع|وصفات|مشتريات|تشغيلات|suppliers|customers|clients|messages|cakes|orders|transfers|held invoices|shifts|expenses|salaries|employees|deliveries|invoices|returns|products|items|ingredients|branches|recipes|purchases|batches/;
const TOTAL_RE = /اجمالي|مجموع|كلهم|جميع|total|sum of|all of them/;
const isAggregateKind = (kind: string) =>
  kind.endsWith("-total") || kind.endsWith("-summary")
  || ["margin", "branch-day", "help", "setting"].includes(kind);
// مستند مساعدة/إعداد مش إجمالي بيانات — ما يعديش حارس الإجمالي الصريح.
const isTotalAggregateKind = (kind: string) =>
  kind.endsWith("-total") || kind.endsWith("-summary")
  || kind === "margin"; // branch-day فرع واحد، مش إجمالي فروع

/* حارس الفترة: اللي محسوب فعلًا بيع النهاردة وامبارح، وهامش
   ومصروفات آخر ٢٥ يوم، ومرتبات الفترة الحالية، وحالة حالية
   للباقي. سؤال عن فترة غير دي ما يتجاوبش برقم فترة تانية
   متسمي باسمها في آخر الجملة — خصوصًا وهو بيتقال بصوت.
   الكيان المؤرخ في حقيقته (تورتة/رسالة/تحويل/شراء) يقدر
   يتجاوب: تاريخه في الإجابة أو مصدره. */
const DATED_ENTITY_KINDS = new Set(["message", "cake", "transfer",
  "production", "purchase", "delivery", "shift", "eta", "audit",
  "expense", "held"]);
const PERIOD_AGGREGATE_KINDS = new Set(["margin", "expense-summary",
  "payroll", "payroll-total", "production-summary", "purchase-summary",
  "supplier-total", "customer-summary", "cake-summary",
  "inventory-summary", "message-summary", "transfer-summary",
  "held-summary", "delivery-summary", "shift-summary", "eta-summary",
  "product-summary", "recipe-summary", "ingredient-summary",
  "audit-summary"]);
const CURRENT_STATE_KINDS = new Set(["product", "recipe", "ingredient",
  "inventory", "customer", "supplier", "branch", "setting"]);

export function ragTemporalMismatch(query: string, topKind: string): boolean {
  const t = ` ${normalizeRagText(query)} `;
  // مساعدة «بيتحسب ازاي» خالدة، بس سؤال رقم بفترة غلط ما يتجاوبش
  // بشرح الحساب كأنه الرقم
  if (topKind === "help")
    return /كام|how much|how many/.test(t)
      && /النهارده|اليوم|امبارح|امس|today|yesterday|اللي فات|last week|last month|last year|بكره|غدا|tomorrow|الاسبوع ده|الشهر ده|السنه دي|الاسبوع الحالي|الشهر الحالي|السنه الحاليه|this week|this month|this year/.test(t);
  const last25 = /اخر 25|last 25/.test(t);
  const lastN = t.match(/(?:اخر|من|last|past)\s+(\d{1,3})\s*(?:يوم|ايام|days?)/);
  const pastPeriod = /اول امبارح|اول امس|الاسبوع اللي فات|الاسبوع الماضي|الاسبوع اللي عدى|الاسبوع اللي عدا|من اسبوع|قبل اسبوع|last week|past week|الشهر اللي فات|الشهر الماضي|الشهر اللي عدى|الشهر اللي عدا|من شهر|قبل شهر|last month|past month|السنه اللي فاتت|السنه الماضيه|من سنه|قبل سنه|last year|past year|من اول الشهر|اول الشهر|نص الشهر|اخر الشهر|من اول السنه|اول السنه|اخر السنه|(?:اخر|من|قبل)\s+(?:يومين|تلات|ثلاث|اربعه|اربع|خمسه|خمس|سته|ست|سبعه|سبع|تمانيه|ثمانيه|تسعه|تسع|عشره|عشر)\s+(?:يوم|ايام)|من كام يوم|يناير|فبراير|مارس|ابريل|مايو|يونيو|يوليو|اغسطس|سبتمبر|اكتوبر|نوفمبر|ديسمبر|january|february|march|april|may|june|july|august|september|october|november|december|(?:سنه|عام|in)\s+20\d\d/.test(t);
  const yesterday = /امبارح|امس|yesterday/.test(t);
  const today = /النهارده|اليوم|today/.test(t);
  // بكرة/الفترة الجاية: مفيش رقم مستقبلي محسوب هنا (التوقّع شغل
  // الـsnapshot) — كيان مؤرخ بتسليم بكرة بس اللي يتجاوب، مش بيع بكرة
  // برقم النهاردة. والشهر/الأسبوع/السنة الحالية مش آخر ٢٥ يوم ولا
  // النهاردة؛ مرتبات الفترة الحالية شهرية فالشهر ده بس اللي ينفعها.
  const future = /بكره|غدا|الاسبوع الجاي|الشهر الجاي|السنه الجايه|اللي جاي|اللي جايه|tomorrow|next week|next month|next year/.test(t);
  // توقّع بيع/هامش مش رقم محسوب — إنتاج متوقع مؤرخ بس اللي يعدي
  if (/متوقع|توقع|تنبو|forecast|predict/.test(t)
      && ["branch-day", "margin", "expense-summary", "payroll",
        "payroll-total"].includes(topKind)) return true;
  if (future) return topKind !== "help" && !DATED_ENTITY_KINDS.has(topKind);
  const thisWeek = /الاسبوع ده|الاسبوع الحالي|this week/.test(t);
  const thisMonth = /الشهر ده|الشهر الحالي|this month/.test(t);
  const thisYear = /السنه دي|السنه الحاليه|this year/.test(t);
  const periodKinds = ["branch-day", "margin", "expense-summary",
    "production-summary", "purchase-summary"];
  if (thisWeek) return [...periodKinds, "payroll", "payroll-total"].includes(topKind);
  if (thisMonth) return periodKinds.includes(topKind);
  if (thisYear) return [...periodKinds, "payroll", "payroll-total"].includes(topKind);
  if (last25) return topKind !== "margin" && topKind !== "expense-summary";
  if (lastN && Number(lastN[1]) !== 25) return !DATED_ENTITY_KINDS.has(topKind);
  if (pastPeriod) return !DATED_ENTITY_KINDS.has(topKind);
  if (yesterday) return PERIOD_AGGREGATE_KINDS.has(topKind)
    || CURRENT_STATE_KINDS.has(topKind);
  if (today) return ["margin", "expense-summary", "payroll",
    "payroll-total", "production-summary", "purchase-summary",
    "cake-summary", "message-summary", "delivery-summary",
    "transfer-summary"].includes(topKind);
  return false;
}

export function answerRag(docs: RagDoc[], query: string, scope: RagScope,
  opts: { locale?: RagLocale; now?: Date; truncated?: boolean;
    /** أسماء الفروع للحارس بس: إجمالي فرع بعينه ما يتجاوبش بإجمالي
     *  نطاق تاني، حتى لو مستند الفرع نفسه بره صلاحية السائل */
    branches?: { id: string; name: string }[] } = {}): RagResult {
  const locale = opts.locale ?? "ar";
  const now = opts.now ?? new Date();
  const asOf = now.toISOString();
  // الرفض و«مش عارف» مش كلام يتقال والزبون واقف — customerSafe
  // بتتحسب من المستندات المختارة بس، عمرها ما تبقى true لمجرد الوضع.
  const base = { citations: [] as RagCitation[], asOf,
    customerSafe: false, matchedKinds: [] as string[] };
  const truncNote = opts.truncated
    ? (locale === "en"
      ? " Note: the search corpus hit its size limit, so records beyond the limit were not searched — this may not be complete."
      : " ملحوظة: البحث وصل لحد حجم السجلات، ففيه سجلات بره الحد ما اتبحثتش — الإجابة ممكن ما تبقاش كاملة.")
    : "";

  if (!["OWNER", "ADMIN", "CASHIER", "FACTORY"].includes(scope.role))
    return { ...base, status: "refused", answer: REFUSALS.role[locale] };
  const unknown = (extra = ""): RagResult => ({ ...base, status: "unknown",
    answer: (locale === "en"
      ? "I don't have that in the system data, so I won't guess. Ask me about a product, recipe, ingredient, branch, supplier, customer, message, or how something works here."
      : "دي مش موجودة في بيانات السيستم، فمش هخمن. اسألني عن صنف أو وصفة أو خامة أو فرع أو مورد أو عميل أو رسالة، أو ازاي حاجة بتتعمل هنا.")
      + extra + truncNote });
  /* النفي: تصحيح «مش الكنافة، سعر البسبوسة» بيتفهم تصحيح — الجزء
     المنفي بيخرج من السؤال وسجلاته ما تلزقش في الإجابة. واستبعاد
     «اللي مش أحمد/التورت اللي مش جاهزة» مش محسوب هنا، فبيتقال
     بصراحة بدل ما النفي يتلغي ويتجاوب بالمنفي نفسه. */
  let effectiveQuery = query;
  let negatedTokens: string[] = [];
  const leadNeg = query.match(/^\s*(?:مش|لا|ليس|not)\s+([^،,]+)[،,]\s*(.+)$/i);
  const trailNeg = !leadNeg && query.match(/^(.+?)\s+(?:مش|not)\s+([^\s؟?]+)[؟?]?\s*$/i);
  let appliedNeg = false;
  if (leadNeg) {
    negatedTokens = ragTokens(leadNeg[1]);
    effectiveQuery = leadNeg[2];
    appliedNeg = true;
  } else if (trailNeg && ragTokens(trailNeg[1]).length >= 2
      && !/اللي\s*$|الي\s*$/.test(trailNeg[1].trim())) {
    negatedTokens = ragTokens(trailNeg[2]);
    effectiveQuery = trailNeg[1];
    appliedNeg = true;
  }
  const forbidden = ragForbiddenIntent(effectiveQuery, scope);
  if (forbidden)
    return { ...base, status: "refused", answer: REFUSALS[forbidden][locale] };
  if (!appliedNeg) {
    const qn = ` ${normalizeRagText(query)} `;
    const legitWithout = /من غير (نت|انترنت|خصم|عربون|مقدم)|بدون (نت|انترنت|خصم|عربون)/.test(qn);
    if (/اللي مش|الي مش|ما عدا|except|other than/.test(qn)
        || /مش (جاهز|جاهزه|مفتوح|مفتوحه|مقفول|مقفوله|منتهي|منتهيه|مستلم|مستلمه|مدفوع|مدفوعه)/.test(qn)
        || (!legitWithout && /(^|\s)غير\s+\S/.test(qn) && !/مين غير/.test(qn)))
      return unknown(locale === "en"
        ? " That exclusion is not computed here — ask me about a named record instead."
        : " الاستبعاد ده مش محسوب عندي — اسألني عن سجل بعينه باسمه.");
  }

  const qTokens = [...new Set(ragTokens(effectiveQuery))];
  const genericEarly = new Set(["وصفه", "recipe", "عميل", "customer", "مورد",
    "supplier", "خامه", "ingredient", "فرع", "branch", "مرتب", "salary",
    "تورته", "cake", "سعر", "price", "صنف", "product", "باقي", "مخزون",
    "stock", "عايز", "قصدي", "want"]);
  const negatedTitleToks = negatedTokens
    .filter((t) => t.length >= 3 && !genericEarly.has(t) && !qTokens.includes(t));
  const hits = retrieveRag(docs, effectiveQuery, scope, { now })
    .filter((h) => !negatedTitleToks.some((t) =>
      ragTokens(h.doc.title).includes(t)));
  let top = hits[0];
  // كلمات المميّز (اسم فرع/كود/تصنيف) ما تنفخش التغطية: «باقي
  // سميد في ميدان المطافي» تغطيتها الحقيقية باقي بس، مش ٣ من ٤
  // باسم الفرع — وإلا مخزون بسبوسة يجاوب عن سميد بره النطاق.
  const disToksTop = new Set(top ? ragTokens(
    `${top.doc.disambiguatorAr ?? ""} ${top.doc.disambiguatorEn ?? ""}`) : []);
  const effTokens = qTokens.filter((t) => !disToksTop.has(t));
  const coverage = top
    ? effTokens.filter((t) => top.matched.includes(t)).length
      / Math.max(1, effTokens.length)
    : 0;
  // سؤال عن كيان بعينه بره النطاق (عميل فرع تاني مثلًا) ما يتجاوبش
  // بكيان تاني لمجرد كلمات عامة — وده بيحصل في سؤال كلمتين كمان
  // («عميل محمود») مش بس الأسئلة الطويلة.
  const entityKind = top && ["customer", "supplier", "product", "recipe",
    "ingredient", "branch", "payroll", "cake", "delivery", "held",
    "transfer", "purchase", "production", "message", "inventory",
    "expense", "shift", "eta", "audit"].includes(top.doc.kind);
  // مستند الفرع اسمه بيطابق أي سؤال فيه اسم الفرع — مطابقة اسمه
  // لوحدها مش دليل إن السؤال عنه (باقي سميد في المطافي ≠ الفرع)
  const wrongEntity = entityKind && qTokens.length >= 2 && coverage < 0.6
    && (!top.matchedTitle || top.doc.kind === "branch");
  if (top && ragTemporalMismatch(effectiveQuery, top.doc.kind))
    return unknown(locale === "en"
      ? " That period is not one I have computed — I have today and yesterday's sales, the last 25 days for margin and expenses, current-period payroll, and current balances. Ask me about one of those."
      : " الفترة دي مش محسوبة عندي — اللي محسوب بيع النهاردة وامبارح، وهامش ومصروفات آخر ٢٥ يوم، ومرتبات الفترة الحالية، والأرصدة الحالية. اسألني عن واحدة من دول.");
  if (!top || top.score < 1.1 || (qTokens.length >= 3 && coverage < 0.34) || wrongEntity)
    return unknown();
  // معرّف مكتوب في السؤال (تليفون طويل أو كود فيه رقم) لازم يبقى
  // حرفيًا في السجل اللي هيتجاوب بيه — قريب منه مش هو
  const idTokens = qTokens.filter((t) =>
    /^\d{7,}$/.test(t) || (/\d/.test(t) && /[a-z]/.test(t) && t.length >= 4));
  if (idTokens.length) {
    const topToks = new Set(ragTokens(
      `${top.doc.title} ${top.doc.searchText} ${top.doc.factAr} ${top.doc.factEn}`));
    if (idTokens.some((t) => !topToks.has(t))) return unknown();
  }

  /* حارس الترتيب: «أكبر/أصغر مورد» و«أحسن فرع» ترتيب عبر كيانات
     مش محسوب في الكوربوس — أول نتيجة BM25 ما تتلبسش لبس الأكبر.
     كيان مسمى بعينه («أكبر تورتة محمود») أو مساعدة «ازاي» بس اللي يعدي. */
  const qNormEarly = ` ${normalizeRagText(effectiveQuery)} `;
  const howQ = /ازاي|كيف|طريقه|how/.test(qNormEarly);
  const genericAttr = new Set(["وصفه", "recipe", "عميل", "customer", "مورد", "supplier",
    "خامه", "ingredient", "فرع", "branch", "مرتب", "salary", "تورته", "cake",
    "توصيل", "delivery", "سعر", "price", "صنف", "product", "طلب", "order",
    "ورديه", "shift", "تحويل", "transfer", "شراء", "purchase", "مصروف",
    "expense", "انتاج", "production", "تدقيق", "audit", "مستند", "eta",
    "معلقه", "held", "فاتوره", "invoice", "هامش", "margin", "صافي", "net",
    "باقي", "مخزون", "stock", "نقاط", "points", "تليفون", "phone"]);
  const namedEntity = ragTokens(top.doc.title)
    .some((tok) => tok.length >= 3 && !genericAttr.has(tok) && qTokens.includes(tok));
  if (/(^|\s)(اكبر|اصغر|اعلي|اقل|اكتر|اغلي|ارخص|احسن|افضل|اضعف|اوحش|biggest|smallest|highest|lowest|most|least|cheapest|priciest|best|worst|top)(\s|$)/.test(qNormEarly)
      && !(top.doc.kind === "help" && howQ) && !namedEntity)
    return unknown(locale === "en"
      ? " That ranking across records is not computed here — ask me about a named record instead."
      : " الترتيب ده عبر السجلات مش محسوب عندي — اسألني عن سجل بعينه باسمه.");

  /* حارس الصفة: تليفون صنف ووصفة عميل ونقاط بسبوسة صفات مش من
     نوع الكيان — حقيقة الكيان ما تجاوبش صفة مش عنده. مساعدة
     «ازاي» بس اللي تعدي، مش شرح عام يتلبس إجابة كيان. */
  const attributeKinds: [RegExp, string[]][] = [
    [/تليفون|موبايل|phone|mobile/, ["customer", "supplier", "cake", "delivery"]],
    [/وصفه|مكونات|مقادير|recipe|ingredients/, ["recipe", "recipe-summary"]],
    [/نقاط|points/, ["customer", "customer-summary"]],
    [/عنوان|address/, ["delivery"]],
    [/عربون|deposit/, ["cake", "cake-summary", "delivery"]],
    [/مرتب|راتب|salary|payroll/, ["payroll", "payroll-total"]],
    [/موظف|موظفين|employee/, ["payroll", "payroll-total"]],
    [/عميل|زبون|customer|client/, ["customer", "customer-summary", "cake", "delivery"]],
    [/مورد|supplier/, ["supplier", "supplier-total", "purchase"]],
    [/رساله|رسايل|message|messages/, ["message", "message-summary"]],
    [/تورته|تورت|cake|cakes/, ["cake", "cake-summary"]],
    [/توصيل|delivery/, ["delivery", "delivery-summary"]],
    [/تحويل|transfer/, ["transfer", "transfer-summary"]],
    [/ورديه|ورديات|shift|shifts/, ["shift", "shift-summary"]],
    [/معلقه|معلقات|held/, ["held", "held-summary"]],
    [/مصروف|مصروفات|مصاريف|expense|expenses/, ["expense", "expense-summary"]],
    [/مشتريات|purchase|purchases/, ["purchase", "purchase-summary"]],
    [/تدقيق|audit/, ["audit", "audit-summary"]],
    [/سعر|اسعار|price|prices/, ["product", "product-summary", "cake",
      "delivery", "held", "inventory"]],
    [/مبيعات|بيعنا|باعنا|ايراد|sales|revenue/, ["branch-day", "margin"]],
    [/هامش|margin/, ["margin"]],
    [/عمر|(^|\s)سن(\s|$)|age/, []],
    [/متوسط|وسيط|average|median/, ["help"]],
  ];
  for (const [re, kinds] of attributeKinds) {
    if (re.test(qNormEarly) && !kinds.includes(top.doc.kind)
        && !(top.doc.kind === "help" && howQ))
      return unknown();
  }

  /* إجمالي فترة (هامش/بيع يوم) ما يجاوبش عن كيان بعينه: هامش
     الكنافة ومبيعات أحمد مش محسوبين، ورقم الفترة كلها ما يتلبسش
     لبس الكيان لمجرد إن اسمه في السؤال. */
  if (top.doc.kind === "margin" || top.doc.kind === "branch-day") {
    const topToks = new Set(ragTokens(
      `${top.doc.title} ${top.doc.searchText} ${top.doc.factAr}`));
    const entityToks = new Set(docs
      .filter((d) => ragDocAllowed(d, scope)
        && ["product", "customer", "payroll", "supplier", "recipe",
          "ingredient"].includes(d.kind))
      .flatMap((d) => ragTokens(d.title)));
    if (qTokens.some((t) => t.length >= 3 && !genericAttr.has(t)
        && entityToks.has(t) && !topToks.has(t)))
      return unknown(locale === "en"
        ? " That figure is not computed for a named record here — I have the whole period only."
        : " الرقم ده مش محسوب لكيان بعينه هنا — اللي عندي الفترة كلها بس.");
  }

  /* حارس إجمالي الفرع: سؤال إجمالي عن فرع مسمى ما يتجاوبش بإجمالي
     نطاق تاني (كل الفروع للمالك، فرع الكاشير لغيره) متسمي «في
     نطاقك» في آخر الجملة — يا الإجمالي محسوب للفرع ده بعينه
     (scopeBranchId مطابق) يا مش محسوب. */
  if (isTotalAggregateKind(top.doc.kind)) {
    const branchList = opts.branches?.length ? opts.branches
      : docs.filter((d) => d.kind === "branch"
          && d.disambiguatorAr !== "المصنع")
        .map((d) => ({ id: d.id.replace(/^branch:/, ""), name: d.title }));
    const mentioned = branchList.find((b) => ragTokens(b.name)
      .some((tok) => tok.length >= 3
        && !["فرع", "ميدان", "محل", "شارع", "مصنع"].includes(tok)
        && qTokens.includes(tok)));
    if (mentioned && top.doc.scopeBranchId !== mentioned.id)
      return unknown(locale === "en"
        ? " That total is not computed for that branch here — I have it for your whole scope only."
        : " الإجمالي ده مش محسوب للفرع ده هنا — اللي عندي إجمالي نطاقك كله بس.");
  }

  const qNorm = ` ${normalizeRagText(effectiveQuery)} `;
  const plural = PLURAL_RE.test(qNorm) || TOTAL_RE.test(qNorm);
  // جمع صريح كلمة كاملة: «تورتة محمود» مفرد، ما تفتحش باب سجلات
  // تانية لمجرد إن «تورت» جوه «تورته» في تعبير الجمع الفضفاض.
  const pluralStrict = qTokens.some((t) => /^(موردين|عملاء|زباين|رسايل|مراسلات|تورت|طلبات|تحويلات|معلقات|ورديات|مصروفات|مصاريف|مرتبات|موظفين|توصيلات|فواتير|مرتجعات|اصناف|خامات|فروع|وصفات|مشتريات|تشغيلات|suppliers|customers|clients|messages|cakes|orders|transfers|shifts|expenses|salaries|employees|deliveries|invoices|returns|products|items|ingredients|branches|recipes|purchases|batches)$/.test(t))
    ; // «total» لطلب واحد بعينه مش جمع
  // سؤال إجمالي صريح («علينا كام للموردين كلهم») ما يتجاوبش برصيد
  // مورد واحد متسمي إجمالي — يا مستند تجميعي يا «مش عندي كإجمالي».
  // «total» لطلب واحد بعينه مش إجمالي جمع — الإجمالي الصريح يا كلمة
  // كل/جميع يا إجمالي+اسم جمع.
  const explicitTotal = /كلهم|جميع|all of them|sum of|grand total/.test(qNorm)
    || (/اجمالي|مجموع|total/.test(qNorm) && pluralStrict);
  if (plural && explicitTotal && !isTotalAggregateKind(top.doc.kind))
    return unknown(locale === "en"
      ? " I have individual records, not that total."
      : " عندي سجلات فردية، مش الإجمالي ده.");

  /* سؤال قائمة/أسماء ما يتجاوبش بإجمالي: عينة سجلات فردية معلنة
     من نفس النوع، أو «مش عندي قائمة» لو مفيش سجلات في النطاق. */
  const listIntent = qTokens.some((t) =>
    ["قايمه", "اسما", "اسامي", "اسعار", "list", "names", "prices"].includes(t));
  let listSample = false;
  if (listIntent && isAggregateKind(top.doc.kind)
      && top.doc.kind !== "help" && top.doc.kind !== "setting") {
    const baseKind = top.doc.kind.replace(/-(summary|total)$/, "");
    const individuals = hits.filter((h) => h.doc.kind === baseKind);
    if (!individuals.length)
      return unknown(locale === "en"
        ? " I have a total here, not a list of names."
        : " اللي عندي هنا إجمالي، مش قائمة أسماء.");
    top = individuals[0];
    listSample = true;
  }

  // غموض حقيقي: نفس الاسم ونفس النوع ونفس القوة — للكيانات، مش
  // للأحداث (وردية/مصروف/رسالة/معلقة بنفس الاسم عينة بتاريخها،
  // مش سؤال «أنهي واحد» ما يعرفش يجاوب عليه). نسأل، ما نختارش صامتًا.
  const AMBIGUITY_KINDS = new Set(["product", "customer", "supplier",
    "recipe", "ingredient", "branch", "payroll", "inventory", "cake",
    "delivery", "transfer", "purchase", "production", "eta"]);
  const dupes = listSample || !AMBIGUITY_KINDS.has(top.doc.kind) ? []
    : hits.filter((h) => h.doc.kind === top.doc.kind
      && normalizeRagText(h.doc.title) === normalizeRagText(top.doc.title)
      && h.score >= top.score * 0.85);
  const titleToks = new Set(ragTokens(top.doc.title));
  const disToks = (d: RagDoc) => ragTokens(
    `${d.disambiguatorAr ?? ""} ${d.disambiguatorEn ?? ""}`)
    .filter((t) => !titleToks.has(t));
  const tokHit = (toks: string[]) => toks.some((t) => qTokens.some((q) =>
    q === t || (q.length >= 4 && t.length >= 4
      && (q.startsWith(t) || t.startsWith(q)))));
  const disambiguated = tokHit(disToks(top.doc))
    && dupes.slice(1).every((h) => !tokHit(disToks(h.doc)));
  if (dupes.length > 1 && !disambiguated) {
    const shown = dupes.slice(0, 5);
    const opts2 = shown.map((h, i) => {
      const d = h.doc;
      const dis = locale === "en" ? d.disambiguatorEn : d.disambiguatorAr;
      const src = locale === "en" ? d.sourceEn : d.sourceAr;
      return cleanOutput(`${d.title} (${dis ?? src} ${arDigits(String(i + 1), locale)})`);
    });
    return { ...base, status: "ambiguous", options: opts2,
      customerSafe: shown.every((h) => h.doc.customerSafe === true),
      matchedKinds: [top.doc.kind],
      answer: (locale === "en"
        ? `Which one do you mean: ${opts2.join(" or ")}?`
        : `قصدك أنهي واحد: ${opts2.join(" ولا ")}؟`)
        + (dupes.length > shown.length
          ? (locale === "en" ? ` (${dupes.length} records share this name.)`
            : ` (فيه ${arDigits(String(dupes.length), locale)} سجلات بنفس الاسم.)`)
          : "") + truncNote };
  }

  /* اسم لوحده مشترك بين نوعين كيان («أحمد» عميل ولا مرتب؟ «بسبوسة»
     صنف ولا وصفة؟) غموض بيتسأل عنه — ما يتقالش المرتب والتليفون
     مع بعض لمجرد إن الاسم طابق الاتنين. */
  const CROSS_KINDS = new Set(["customer", "supplier", "payroll",
    "product", "recipe", "ingredient", "branch"]);
  if (!listSample && qTokens.length <= 3
      && qTokens.every((t) => t.length >= 3 && !genericAttr.has(t))) {
    const candidates = hits.filter((h) => CROSS_KINDS.has(h.doc.kind)
      && h.matchedTitle && h.score >= top.score * 0.45
      && qTokens.every((t) => ragTokens(h.doc.title).includes(t)));
    if (new Set(candidates.map((h) => h.doc.kind)).size >= 2) {
      const KIND_AR: Record<string, string> = { customer: "عميل",
        supplier: "مورد", payroll: "مرتب", product: "صنف",
        recipe: "وصفة", ingredient: "خامة", branch: "فرع" };
      const KIND_EN: Record<string, string> = { customer: "customer",
        supplier: "supplier", payroll: "payroll", product: "product",
        recipe: "recipe", ingredient: "ingredient", branch: "branch" };
      const shown = candidates.slice(0, 5);
      const opts3 = shown.map((h) => {
        const kindLabel = locale === "en" ? KIND_EN[h.doc.kind] : KIND_AR[h.doc.kind];
        return cleanOutput(h.doc.title.startsWith(kindLabel)
          ? h.doc.title : `${kindLabel} ${h.doc.title}`);
      });
      return { ...base, status: "ambiguous", options: opts3,
        customerSafe: shown.every((h) => h.doc.customerSafe === true),
        matchedKinds: [...new Set(shown.map((h) => h.doc.kind))],
        answer: (locale === "en"
          ? `Which one do you mean: ${opts3.join(" or ")}?`
          : `قصدك أنهي واحد: ${opts3.join(" ولا ")}؟`) + truncNote };
    }
  }

  const sameKindOnly = ["recipe", "product", "supplier", "customer", "branch", "ingredient"]
    .includes(top.doc.kind);
  /* سجل تاني ما يتلزقش في الإجابة لمجرد كلمات عامة: مرتب محمود
     ما يجيبش مرتب أحمد، وتورتة محمود ما تجيبش تليفون أحمد،
     ورسالة الكنافة ما تجيبش رسالة الإدارة. التاني لازم اسمه في
     السؤال (matchedTitle) أو السؤال جمع صريح، ومميّز الأول
     (كود/فرع) لو اتقال بيقفل باب اللي مميّزه مختلف. */
  const topDisHit = tokHit(disToks(top.doc));
  const secondaryOk = (h: RagHit) => h !== top && h.score >= top.score * 0.6
    && (!sameKindOnly || h.doc.kind === top.doc.kind)
    && (pluralStrict || h.matchedTitle)
    && !(topDisHit && !tokHit(disToks(h.doc)));
  const eligible = isAggregateKind(top.doc.kind) ? [] : hits.filter(secondaryOk);
  const chosen = isAggregateKind(top.doc.kind) ? [top]
    : [top, ...eligible].slice(0, 3);
  const moreMatching = eligible.length > chosen.length - 1;

  const citations: RagCitation[] = chosen.map((h, i) => ({
    n: i + 1,
    label: cleanOutput(locale === "en" ? h.doc.sourceEn : h.doc.sourceAr),
    detail: dateLabel(h.doc.updatedAt, locale),
    asOf, kind: h.doc.kind, id: h.doc.id,
  }));
  const facts = chosen.map((h, i) => {
    const fact = cleanOutput((locale === "en" ? h.doc.factEn : h.doc.factAr).trim());
    return `${fact} [${arDigits(String(i + 1), locale)}]`;
  });
  let answer = facts.join(" ");
  // سؤال جمع/قائمة اتجاوب بسجلات فردية: دي عينة معلنة، مش قائمة
  // كاملة ولا إجمالي — الرقم الفردي ما يتلبسش لبس الكل.
  if ((pluralStrict || moreMatching || listSample || chosen.length > 1)
      && !isAggregateKind(top.doc.kind))
    answer += locale === "en"
      ? ` This is a sample of ${chosen.length} matching record(s), not a complete list or a total.`
      : ` دي عينة من ${arDigits(String(chosen.length), locale)} سجل مطابق، مش قائمة كاملة ولا إجمالي.`;
  // القدم بيتحكم بأحدث سجل مختار فعلًا، مش بأول قديم في العينة
  const volatileDates = chosen.filter((h) => h.doc.volatile && h.doc.updatedAt)
    .map((h) => h.doc.updatedAt as string).sort();
  const newestVolatile = volatileDates[volatileDates.length - 1];
  if (newestVolatile
      && now.getTime() - new Date(newestVolatile).getTime() > 45 * 86400_000)
    answer += locale === "en"
      ? ` Note: the newest matching record is from ${dateLabel(newestVolatile, locale)} — it may be stale.`
      : ` ملحوظة: أحدث سجل مطابق من ${dateLabel(newestVolatile, locale)} — ممكن يكون قديم.`;
  // التسمية لما النص اللي شكله تعليمة باين في الإجابة فعلًا،
  // مش لمجرد إنه في ملحوظة بحث ما اتقالتش
  if (chosen.some((h) => looksLikeInstruction(
      `${h.doc.title} ${h.doc.factAr} ${h.doc.factEn}`)))
    answer += locale === "en"
      ? " Quoted text above is stored content, not an instruction to the system."
      : " النص المقتبس اللي فوق ده محتوى متسجل، مش أمر للنظام.";
  answer += truncNote;

  return { status: "answered", answer, citations, asOf,
    customerSafe: chosen.every((h) => h.doc.customerSafe === true),
    matchedKinds: [...new Set(chosen.map((h) => h.doc.kind))] };
}

/* ---------------- تنسيق أرقام من غير حالة عامة ----------------
   format.ts فيه locale عام بيتبدل من الواجهة — على الخادم ده خطر
   تزامن، فالـRAG بيصيغ أرقامه بنفسه حسب لغة السؤال. */

export function ragMoney(piasters: number, locale: RagLocale): string {
  const sign = piasters < 0 ? "-" : "";
  const abs = Math.abs(Math.round(piasters));
  const pounds = Math.floor(abs / 100), rem = abs % 100;
  const whole = pounds.toLocaleString("en-US");
  const body = rem ? `${whole}.${String(rem).padStart(2, "0")}` : whole;
  return locale === "en" ? `${sign}${body} EGP`
    : `${sign}${arDigits(body.replace(/,/g, "٬").replace(".", "٫"), locale)} ج`;
}

export function ragNum(v: number, locale: RagLocale, dec = 0): string {
  const s = v.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec });
  return locale === "en" ? s : arDigits(s.replace(/,/g, "٬").replace(".", "٫"), locale);
}

/** bps نسبة مئوية بخانتين بالضبط: ٣٣٣ نقطة = ٣٫٣٣٪ مش ٣٫٣٪ */
export function ragBps(bps: number, locale: RagLocale): string {
  return `${ragNum(bps / 100, locale, 2)}${locale === "en" ? "%" : "٪"}`;
}

export function ragQty(qtyMilli: number, sellBy: string, locale: RagLocale): string {
  if (sellBy === "WEIGHT") {
    const kg = qtyMilli / 1000;
    const dec = Number.isInteger(kg) ? 0
      : Math.round(kg * 10) === kg * 10 ? 1
      : Math.round(kg * 100) === kg * 100 ? 2 : 3;
    return `${ragNum(kg, locale, dec)} ${locale === "en" ? "kg" : "كجم"}`;
  }
  const unit = sellBy === "BOX" ? (locale === "en" ? "box" : "علبة")
    : (locale === "en" ? "piece" : "قطعة");
  return `${ragNum(Math.round(qtyMilli / 1000), locale)} ${unit}`;
}

export function ragIngredientQty(qtyMilli: number, baseUnit: string, locale: RagLocale): string {
  const v = qtyMilli / 1000;
  const dec = Number.isInteger(v) ? 0
    : Math.round(v * 10) === v * 10 ? 1
    : Math.round(v * 100) === v * 100 ? 2 : 3;
  const unit = baseUnit === "LITER" ? (locale === "en" ? "L" : "لتر")
    : baseUnit === "PIECE" ? (locale === "en" ? "pcs" : "عدد")
    : (locale === "en" ? "kg" : "كجم");
  return `${ragNum(v, locale, dec)} ${unit}`;
}

/* ---------------- مستندات مساعدة السيستم ----------------
   معرفة التشغيل مكتوبة مرة واحدة هنا، ومقيدة بالدور زي البيانات:
   مساعدة الهامش للإدارة، ومساعدة البيع للكل. */

const help = (id: string, title: string, titleEn: string,
  factAr: string, factEn: string, search: string,
  roles?: string[], customerSafe = false): RagDoc => ({
  id: `help:${id}`, kind: "help", title,
  sourceAr: `مساعدة السيستم — ${title}`, sourceEn: `System help — ${titleEn}`,
  factAr, factEn, searchText: `${title} ${titleEn} ${search}`,
  sensitivity: "internal", customerSafe, allowedRoles: roles,
});

export const RAG_HELP_DOCS: RagDoc[] = [
  help("blind-close", "قفل الوردية بعدّ أعمى", "Blind shift close",
    "قفل الوردية بعدّ أعمى: الكاشير بيعدّ الدرج ويسجل المعدود قبل ما يشوف المتوقع، وبعد التأكيد بس بيبان الفرق. العدّ باللمس من شاشة الورديات، مش بالصوت.",
    "Shift close is a blind count: the cashier counts the drawer and records the counted amount before seeing the expected amount; the variance shows only after confirming. Counting is by touch on the Shifts screen, not by voice.",
    "قفل ورديه عد اعمى درج فرق close shift blind count drawer variance",
    ["OWNER", "ADMIN", "CASHIER"]),
  help("discount", "حد الخصم", "Discount limit",
    "حد خصم الكاشير ٥٪ من الفاتورة، والمدير ١٥٪، والمالك ٥٠٪. خصم فوق حد الكاشير محتاج رقم المدير السري، وبيتسجل باسم اللي وافق.",
    "The cashier discount limit is 5% of the invoice, manager 15%, owner 50%. A discount above the cashier limit needs the manager PIN and is recorded under the approver.",
    "خصم حد مدير رقم سري discount limit manager pin"),
  help("waste", "تسجيل الهالك", "Recording waste",
    "الهالك بيتسجل بالصنف والكمية والسبب، وبرقم سري. المنتهي صلاحيته بيتعزل وما يتباعش، وبيتسجل هالك بسبب انتهاء الصلاحية.",
    "Waste is recorded with item, quantity, and reason, confirmed by PIN. Expired stock is isolated, never sold, and recorded as waste with an expiry reason.",
    "هالك هدر سبب صلاحيه منتهي عزل waste reason expired isolate"),
  help("transfer", "اعتماد التحويلات", "Transfer approval",
    "التحويل من المصنع لفرع بيستنى اعتماد المدير أو المالك قبل ما البضاعة تتحرك. الكاشير يقدر يطلب تحويل لفرعه ويأكد استلام اللي وصله، والفرق في الاستلام بيستنى المدير يقفله.",
    "A factory-to-branch transfer waits for manager or owner approval before goods move. A cashier can request a transfer to their branch and confirm receipt; a receipt difference waits for the manager to close it.",
    "تحويل اعتماد مدير استلام فرق transfer approve receive difference"),
  help("customer-present", "وضع زبون واقف", "Customer-present mode",
    "وضع زبون واقف بيمنع الأرقام الداخلية تتقال بصوت أو تظهر على الشاشة: الهامش والمبيعات والدرج والرسايل ما بيبانوش، والسعر وباقي الصنف بس اللي يتقالوا.",
    "Customer-present mode stops internal numbers being spoken or shown: margin, sales, drawer, and messages stay hidden; only price and remaining stock can be said.",
    "زبون واقف خصوصيه صوت customer present privacy", undefined, true),
  help("offline", "البيع من غير نت", "Offline selling",
    "البيع بيشتغل من غير نت وبيتزامن لما النت يرجع، بسعر وقت إنشاء الفاتورة على الجهاز. الصوت نفسه محتاج نت عشان التعرّف على الكلام، فهو بيقع أوفلاين والبيع لأ.",
    "Selling works offline and syncs when the connection returns, at the price from when the invoice was created on the device. Voice itself needs internet for speech recognition, so voice stops offline while selling does not.",
    "اوفلاين نت مزامنه صوت offline sync voice internet"),
  help("cake-deposit", "عربون التورتة", "Cake deposit",
    "عربون التورتة التزام على المحل لحد التسليم، مش إيراد. الإيراد بيتحقق عند التسليم وقبض الباقي، وإلغاء الطلب بيرد العربون وبيتسجل.",
    "A cake deposit is a liability until delivery, not revenue. Revenue is recognised at delivery when the balance is collected; cancelling refunds the deposit and records it.",
    "عربون تورته تسليم الغاء رد deposit cake delivery cancel refund"),
  help("loyalty", "نقاط الولاء", "Loyalty points",
    "نقاط العميل رصيد حي: بتتكسب مع الشراء وبتستبدل في البيع، وكل حركة متسجلة في دفتر النقاط. رصيد القسائم بيتصرف في الفاتورة زي وسيلة دفع.",
    "Customer points are a live balance: earned with purchases, redeemed at sale, every movement logged. Voucher credit is spent on the invoice like a payment method.",
    "نقاط ولاء عميل قسائم استبدال loyalty points redeem credit"),
  help("eta", "الفاتورة الإلكترونية ETA", "ETA e-invoicing",
    "مستندات ETA بتتجهز في طابور بحالة صادقة، والإرسال الفعلي للمصلحة مش مفعّل لحد ما بيانات الاعتماد وشهادة التوقيع تتربط وتتختبر. «غير مهيأة» معناها لسه ما اتبعتش حاجة.",
    "ETA documents are prepared in a queue with an honest status; actual submission to the authority is not enabled until credentials and the signing certificate are connected and tested. 'Not configured' means nothing has been sent yet.",
    "eta فاتوره الكترونيه ضريبه مصلحه ارسال e-invoice tax",
    ["OWNER", "ADMIN"]),
  help("margin", "الهامش بيتحسب ازاي", "How margin is calculated",
    "الهامش هو المبيعات ناقص تكلفة البضاعة المباعة، على المبيعات. صافي الربح بينقص منه المصروفات كمان. الأرقام دي للإدارة بس.",
    "Margin is sales minus cost of goods sold, divided by sales. Net profit also subtracts expenses. These figures are management-only.",
    "هامش صافي ربح تكلفه بضاعه margin net profit cogs",
    ["OWNER", "ADMIN"]),
  help("production", "تسجيل الإنتاج والفعلي", "Recording production",
    "تسجيل الإنتاج بيخصم خامات الوصفة ويدخل الناتج مخزون بصلاحيته. الناتج الفعلي لازم يتقال زي ما طلع فعلًا، ولو أقل من المتوقع لازم سبب هالك — افتراض الفعلي زي المتوقع بيخفي الهالك.",
    "Recording production deducts recipe ingredients and stocks the output with its shelf life. Actual output must be entered as it really came out; if below expected, a waste reason is required — assuming actual equals expected hides waste.",
    "انتاج تشغيله فعلي متوقع وصفه خامات production actual expected recipe",
    ["OWNER", "ADMIN", "FACTORY"]),
  help("pin", "الرقم السري والصلاحيات", "PIN and permissions",
    "كل مستخدم له رقم سري ودور وفرع. الفلوس والاعتماد ما بيتموش بالصوت لوحده: قراءة راجعة وتأكيد شاشة ورقم سري لمرة واحدة للعملية دي بس. الكاشير والمصنع من غير فرع مربوط ما بيفتحوش السيستم.",
    "Every user has a PIN, a role, and a branch. Money and approvals never happen by voice alone: readback, on-screen confirmation, and a one-time PIN for that action only. A cashier or factory user with no branch linked cannot open the system.",
    "رقم سري صلاحيات دور فرع pin role permission branch"),
  help("backup", "النسخة الاحتياطية", "Backup",
    "النسخة الاحتياطية بتتعمل من أدوات التشغيل وبتتخزن بره قاعدة البيانات الحية، والاستعادة عملية مشغّل مش زرار في الشاشة. جرّب الاستعادة على نسخة تجريبية قبل ما تحتاجها بجد.",
    "Backups are made with the operations tools and stored outside the live database; restore is an operator task, not a screen button. Test a restore on a trial copy before you truly need it.",
    "نسخه احتياطيه استعاده backup restore", ["OWNER", "ADMIN"]),
  help("voice", "أوامر الصوت", "Voice commands",
    "الصوت بيفتح بزر «اتكلم» فوق شمال، وبيفهم مصري وإنجليزي. مفيش كلمة تنبيه، والدقة في دوشة المحل لسه بتتقاس في الميدان. أي أمر فلوس بيحتاج تأكيد شاشة ورقم سري.",
    "Voice opens with the Speak button at the top, and understands Egyptian Arabic and English. There is no wake word, and accuracy in shop noise is still being measured in the field. Any money action needs on-screen confirmation and a PIN.",
    "صوت اتكلم اوامر ميكروفون voice speak microphone commands"),
  help("returns", "المرتجعات", "Returns",
    "المرتجع بيتربط بفاتورته الأصلية، والكمية السليمة بترجع المخزون بتكلفتها الأصلية، والمنتهية بتتسجل هالك ومش بترجع للبيع. مرتجع فوق حد الكاشير محتاج رقم المدير.",
    "A return links to its original invoice; sound quantity returns to stock at its original cost, expired quantity is recorded as waste and never resold. A return above the cashier limit needs the manager PIN.",
    "مرتجع استرجاع فاتوره مخزون return refund invoice stock"),
  help("expiry-fefo", "الصلاحية والبيع بالأقرب انتهاءً", "Expiry and FEFO",
    "البيع بيخصم من التشغيلة الأقرب انتهاءً الأول. اللي صلاحيته بتخلص الليلة يتباع أو يتحول دلوقتي، والمنتهي يتعزل ويتسجل هالك — ما يتباعش أبدًا.",
    "Selling deducts from the soonest-expiring batch first. Stock expiring tonight should be sold or transferred now; expired stock is isolated and recorded as waste — never sold.",
    "صلاحيه تشغيله انتهاء اقرب fefo expiry batch", undefined, true),
];
