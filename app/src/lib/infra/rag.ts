/** RAG الملكة على الخادم — الكوربوس بيتبني من قاعدة البيانات وقت السؤال
 *  نفسه، فمفيش فهرس قديم ولا خدمة خارجية. الصلاحية في الاستعلام:
 *  كل findMany مقيد بالدور والفرع في الـwhere، والحقل الحساس
 *  (تكلفة/هامش/مرتب/رقم عميل فرع تاني) ما بيطلعش من القاعدة أصلًا
 *  لغير صاحبه — مش بييجي وبعدين يتفلتر في الواجهة.
 *  النطاقات مراية loadSnapshot بالحرف، عشان السؤال ما يفتحش باب
 *  الشاشة قافلاه ولا يقفل باب الشاشة فاتحاه. */
import { db, dbReady } from "./db";
import type { SessionUser } from "./auth";
import { payrollRows, startOfCairoDay } from "./queries";
import { cairoPeriodKey } from "@/lib/domain/growth";
import {
  answerRag, ragBps, ragIngredientQty, ragMoney, ragNum, ragQty,
  RAG_HELP_DOCS, type RagDoc, type RagLocale, type RagResult,
} from "@/lib/domain/rag";

const CAPS = {
  products: 300, recipes: 200, ingredients: 300, suppliers: 200,
  customers: 300, cakes: 200, transfers: 120, messages: 200,
  production: 60, purchases: 60, audit: 120, expenses: 60,
  employees: 200, delivery: 120, held: 40, shifts: 60, eta: 60,
  inventoryBatches: 600, decisionPlans: 3,
} as const;

const STATUS_AR: Record<string, string> = {
  NEW: "جديد", PREP: "بيتحضّر", READY: "جاهز للاستلام", DELIVERED: "اتسلم",
  CANCELLED: "ملغي", PENDING: "مستني اعتماد", IN_TRANSIT: "في الطريق",
  RECEIVED: "وصل", RECEIVED_DIFF: "وصل بفرق", OPEN: "مفتوحة", ACKED: "اتشافت",
  DONE: "خلصت", ORDERED: "مطلوب", RETURNED: "مرتجع", QUEUED: "في الطابور",
  FAILED: "فشل", SUBMITTED: "اتبعت", OUT_FOR_DELIVERY: "طالع للتوصيل",
  PREPARING: "بيتحضّر", HELD: "معلقة",
};
const st = (s: string) => STATUS_AR[s] ?? s;
/** نص متسجل (اسم/ملحوظة/رسالة) بيانات: علامات الاقتباس والأقواس
 *  اللي جواه بتتهرب عشان ما يكسرش الاقتباس ولا يزوّر مرجع [١]. */
const stored = (s: string) => (s ?? "")
  .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, " ")
  .replace(/«/g, "‹").replace(/»/g, "›")
  .replace(/\[/g, "(").replace(/\]/g, ")")
  .replace(/\s+/g, " ").trim();
const quote = (s: string) => {
  const t = stored(s);
  // قص صامت في نص مقتبس يبان كأنه النص كله — العلامة بتقول إنه مقصوص
  return `«${t.slice(0, 240)}${t.length > 240 ? "…" : ""}»`;
};
const dayLabel = (d: Date, locale: RagLocale) =>
  d.toLocaleDateString(locale === "en" ? "en-GB" : "ar-EG",
    { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Cairo" });
const iso = (d: Date | null | undefined) => d ? d.toISOString() : null;

export interface AskResult extends RagResult {
  corpusSize: number;
  /** كوربوس وصل لحد سجلات: الإجابة نفسها بتعلن ده، مش بس الرقم هنا */
  truncated: boolean;
}

export async function askSystem(user: SessionUser, query: string,
  opts: { locale?: RagLocale; customerPresent?: boolean; now?: Date } = {},
): Promise<AskResult> {
  const locale = opts.locale ?? "ar";
  const customerPresent = opts.customerPresent === true;
  const now = opts.now ?? new Date();
  if ((user.role === "CASHIER" || user.role === "FACTORY") && !user.branchId)
    throw new Error("المستخدم مش مربوط بفرع — المدير يربطه الأول");
  await dbReady();

  const privileged = user.role === "OWNER" || user.role === "ADMIN";
  const isFactory = user.role === "FACTORY";
  const isCashier = user.role === "CASHIER";
  const branchScope = user.branchId && user.role !== "OWNER" ? user.branchId : null;
  const adminBranch = user.role === "ADMIN" && user.branchId ? user.branchId : null;
  const today = startOfCairoDay(0, now), tomorrow = startOfCairoDay(1, now);
  const yesterday = startOfCairoDay(-1, now), periodStart = startOfCairoDay(-24, now);

  const branches = await db.branch.findMany({
    where: { active: true }, orderBy: { createdAt: "asc" },
    select: { id: true, code: true, name: true, kind: true,
      dailyTargetPiasters: true, createdAt: true },
  });
  const factory = branches.find((b) => b.kind === "FACTORY");
  const shops = branches.filter((b) => b.kind === "SHOP");
  const branchName = (id: string | null | undefined) =>
    stored(branches.find((b) => b.id === id)?.name ?? "—");
  // فروع المخزون اللي الدور يشوفها: الكاشير فرعه والمصنع، المدير المربوط
  // فرعه والمصنع، المصنع والمالك والمدير الحر الكل — مراية الـsnapshot.
  const stockBranchIds = (isCashier || adminBranch) && branchScope
    ? [branchScope, ...(factory ? [factory.id] : [])]
    : branches.map((b) => b.id);
  const stockBranches = branches.filter((b) => stockBranchIds.includes(b.id));

  const docs: RagDoc[] = [...RAG_HELP_DOCS];
  const money = (p: number) => ragMoney(p, "ar");
  const moneyEn = (p: number) => ragMoney(p, "en");
  let truncated = false;
  const markCap = (rows: unknown[], cap: number) => {
    if (rows.length > cap) truncated = true;
  };
  const aggDoc = (d: RagDoc) => { docs.push(d); };

  /* ---- الفروع ---- */
  for (const b of branches) {
    if (isCashier && b.id !== user.branchId && b.kind !== "FACTORY") continue;
    const showTarget = privileged && (!adminBranch || adminBranch === b.id);
    docs.push({
      id: `branch:${b.id}`, kind: "branch", title: stored(b.name),
      sourceAr: `بيانات الفروع — ${stored(b.name)}`, sourceEn: `Branches — ${stored(b.name)}`,
      factAr: `${stored(b.name)} ${b.kind === "FACTORY" ? "هو المصنع" : "فرع بيع"}${showTarget && b.kind === "SHOP" ? `، وهدفه اليومي ${money(b.dailyTargetPiasters)}` : ""}.`,
      factEn: `${stored(b.name)} is ${b.kind === "FACTORY" ? "the factory" : "a shop branch"}${showTarget && b.kind === "SHOP" ? `, daily target ${moneyEn(b.dailyTargetPiasters)}` : ""}.`,
      searchText: `فرع فروع محل مصنع branch shop factory ${b.code} ${b.name} هدف target`,
      sensitivity: "internal",
      scopeBranchId: (isCashier || adminBranch) && b.kind !== "FACTORY" ? b.id : null,
      branchScopeExemptRoles: ["FACTORY"],
      disambiguatorAr: b.kind === "FACTORY" ? "المصنع" : `فرع ${b.code}`,
      disambiguatorEn: b.kind === "FACTORY" ? "factory" : `branch ${b.code}`,
      updatedAt: iso(b.createdAt),
    });
  }

  /* ---- الأصناف ومخزونها في نطاق الدور ---- */
  const [products, stockAgg, expiryAgg, productCounts] = await Promise.all([
    db.product.findMany({
      where: privileged ? {} : { active: true },
      select: { id: true, code: true, name: true, sellBy: true, pricePiasters: true,
        shelfLifeDays: true, minStockQtyMilli: true, active: true, createdAt: true,
        category: { select: { name: true } },
        priceHistory: { select: { effectiveAt: true },
          orderBy: { effectiveAt: "desc" }, take: 1 } },
      orderBy: { createdAt: "asc" }, take: CAPS.products + 1,
    }),
    db.inventoryBatch.groupBy({
      by: ["productId", "branchId"],
      where: { qtyMilli: { gt: 0 }, productId: { not: null },
        branchId: { in: stockBranchIds },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      _sum: { qtyMilli: true },
    }),
    db.inventoryBatch.groupBy({
      by: ["productId", "branchId"],
      where: { qtyMilli: { gt: 0 }, productId: { not: null },
        branchId: { in: stockBranchIds }, expiresAt: { gt: now } },
      _min: { expiresAt: true },
    }),
    // عدّ الإجمالي من القاعدة نفسها، مش من اللي السقف جابه
    db.product.groupBy({ by: ["active"],
      where: privileged ? {} : { active: true }, _count: true }),
  ]);
  const stockOf = new Map(stockAgg.map((g) =>
    [`${g.productId}:${g.branchId}`, g._sum.qtyMilli ?? 0]));
  const expiryOf = new Map(expiryAgg.map((g) =>
    [`${g.productId}:${g.branchId}`, g._min.expiresAt]));
  markCap(products, CAPS.products);
  // والزبون واقف: مخزون فرعك بس مهما كان دورك — مالك من غير فرع
  // يتقاله السعر بس، مش مخزون كل الفروع قدام الزبون.
  const shownStockBranches = customerPresent
    ? stockBranches.filter((b) => b.id === user.branchId) : stockBranches;
  for (const p of products) {
    // صفر فرع بيتقال صريح — غيابه من القائمة كان بيبان كأنه مش محسوب
    const perBranch = shownStockBranches
      .map((b) => ({ b, qty: stockOf.get(`${p.id}:${b.id}`) ?? 0,
        exp: expiryOf.get(`${p.id}:${b.id}`) ?? null }));
    const unitAr = p.sellBy === "WEIGHT" ? "الكيلو" : p.sellBy === "BOX" ? "العلبة" : "القطعة";
    const unitEn = p.sellBy === "WEIGHT" ? "per kg" : p.sellBy === "BOX" ? "per box" : "per piece";
    const stockAr = customerPresent && !user.branchId
      ? "والمخزون بيتقال من فرع البيع نفسه"
      : perBranch.length
        ? `الباقي: ${perBranch.map((x) => `${stored(x.b.name)} ${ragQty(x.qty, p.sellBy, "ar")}`).join("، ")}`
        : "مفيش مخزون صالح للبيع دلوقتي";
    const stockEn = customerPresent && !user.branchId
      ? "stock is quoted at the selling branch itself"
      : perBranch.length
        ? `Remaining: ${perBranch.map((x) => `${stored(x.b.name)} ${ragQty(x.qty, p.sellBy, "en")}`).join(", ")}`
        : "no sellable stock right now";
    const nearest = perBranch.map((x) => x.exp).filter(Boolean)
      .sort((a, b) => String(a).localeCompare(String(b)))[0];
    docs.push({
      id: `product:${p.id}`, kind: "product", title: stored(p.name),
      sourceAr: `الكتالوج والمخزون — ${stored(p.name)}`,
      sourceEn: `Catalogue & stock — ${stored(p.name)}`,
      factAr: `${stored(p.name)} (${stored(p.category.name)}) سعره ${money(p.pricePiasters)} ${unitAr}، وصلاحيته ${ragNum(p.shelfLifeDays, "ar")} يوم${p.active ? "" : "، وهو موقوف حاليًا"}. ${stockAr}${nearest ? `، وأقرب صلاحية ${new Date(nearest).toLocaleDateString("ar-EG", { day: "numeric", month: "long", timeZone: "Africa/Cairo" })}` : ""}.`,
      factEn: `${stored(p.name)} (${stored(p.category.name)}) is ${moneyEn(p.pricePiasters)} ${unitEn}, shelf life ${p.shelfLifeDays} days${p.active ? "" : ", currently inactive"}. ${stockEn}${nearest ? `, nearest expiry ${new Date(nearest).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Africa/Cairo" })}` : ""}.`,
      searchText: `صنف منتج سعر تمن باقي مخزون صلاحيه product price stock expiry ${p.code} ${p.category.name} ${perBranch.map((x) => x.b.name).join(" ")}`,
      sensitivity: "public", customerSafe: true,
      disambiguatorAr: `${stored(p.category.name)} ${p.code}`,
      disambiguatorEn: `${stored(p.category.name)} ${p.code}`,
      updatedAt: iso(p.priceHistory[0]?.effectiveAt ?? p.createdAt),
    });
  }

  aggDoc({
    id: "product-summary:all", kind: "product-summary", title: "الأصناف كلها",
    sourceAr: "الكتالوج — إجمالي الأصناف", sourceEn: "Catalogue — product total",
    factAr: `الأصناف المسجلة في نطاقك ${ragNum(productCounts.reduce((a, x) => a + x._count, 0), "ar")} صنف، منهم ${ragNum(productCounts.find((x) => x.active)?._count ?? 0, "ar")} شغال.`,
    factEn: `There are ${productCounts.reduce((a, x) => a + x._count, 0)} products in your scope, ${productCounts.find((x) => x.active)?._count ?? 0} of them active.`,
    searchText: "اصناف منتجات اجمالي مجموع قائمه products items total list summary",
    sensitivity: "public", customerSafe: true,
  });

  // اسم خامة → معرّفها: سطر الخطة بيحفظ اسم الخامة اللي قصّته بس،
  // والرابط لازم يبقى بالمعرّف — بيتملى من استعلام الخامات تحت
  const ingredientIdByName = new Map<string, string>();
  /* ---- الوصفات والخامات: إدارة ومصنع بس، الكاشير الاستعلام ما بيتنفذش له ---- */
  if (!isCashier && !customerPresent) {
    const [recipes, ingredients, ingStock, recipeCounts, ingredientCount] = await Promise.all([
      db.recipe.findMany({
        where: privileged ? {} : { active: true },
        select: { id: true, batchLabel: true, yieldQtyMilli: true,
          labourPiasters: true, packagingPiasters: true, overheadPiasters: true,
          expectedWasteBps: true, version: true, active: true,
          product: { select: { name: true, sellBy: true, shelfLifeDays: true } },
          versions: { select: { createdAt: true },
            orderBy: { createdAt: "desc" }, take: 1 },
          lines: { select: { qtyMilli: true, ingredientId: true, componentProductId: true,
            ingredient: { select: { name: true, baseUnit: true, costPiastersPerUnit: true } },
            componentProduct: { select: { name: true, sellBy: true } } } } },
        orderBy: { product: { name: "asc" } }, take: CAPS.recipes + 1,
      }),
      db.ingredient.findMany({
        where: privileged ? {} : { active: true },
        select: { id: true, code: true, name: true, baseUnit: true,
          costPiastersPerUnit: true, minStockQtyMilli: true, active: true,
          createdAt: true },
        orderBy: { createdAt: "asc" }, take: CAPS.ingredients + 1,
      }),
      db.inventoryBatch.groupBy({
        by: ["ingredientId", "branchId"],
        where: { qtyMilli: { gt: 0 }, ingredientId: { not: null },
          branchId: { in: stockBranchIds },
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        _sum: { qtyMilli: true },
      }),
      db.recipe.groupBy({ by: ["active"],
        where: privileged ? {} : { active: true }, _count: true }),
      db.ingredient.count({ where: privileged ? {} : { active: true } }),
    ]);
    markCap(recipes, CAPS.recipes); markCap(ingredients, CAPS.ingredients);
    for (const r of recipes) {
      const ingCost = Math.round(r.lines.reduce((a, l) =>
        a + (l.qtyMilli / 1000) * (l.ingredient?.costPiastersPerUnit ?? 0), 0));
      const linesAr = r.lines.map((l) =>
        `${stored(l.ingredient?.name ?? l.componentProduct?.name ?? "مكوّن")} ${ragIngredientQty(l.qtyMilli, l.ingredient?.baseUnit ?? l.componentProduct?.sellBy ?? "PIECE", "ar")}`).join("، ");
      const linesEn = r.lines.map((l) =>
        `${stored(l.ingredient?.name ?? l.componentProduct?.name ?? "component")} ${ragIngredientQty(l.qtyMilli, l.ingredient?.baseUnit ?? l.componentProduct?.sellBy ?? "PIECE", "en")}`).join(", ");
      docs.push({
        id: `recipe:${r.id}`, kind: "recipe", title: `وصفة ${stored(r.product.name)}`,
        sourceAr: `الوصفات — ${stored(r.product.name)} (نسخة ${ragNum(r.version, "ar")})`,
        sourceEn: `Recipes — ${stored(r.product.name)} (v${r.version})`,
        factAr: `وصفة ${stored(r.product.name)} (${stored(r.batchLabel)}) بتطلع ${ragQty(r.yieldQtyMilli, r.product.sellBy, "ar")} في التشغيلة، ومكوناتها: ${linesAr}. تكلفة خامات التشغيلة بأسعار الخامات الحالية ${money(ingCost)}، وعمالة ${money(r.labourPiasters)} وتغليف ${money(r.packagingPiasters)} ومصروفات ${money(r.overheadPiasters)}، والهالك المتوقع ${ragBps(r.expectedWasteBps, "ar")}${r.active ? "" : "، والوصفة موقوفة حاليًا"}.`,
        factEn: `The ${stored(r.product.name)} recipe (${stored(r.batchLabel)}) yields ${ragQty(r.yieldQtyMilli, r.product.sellBy, "en")} per batch; ingredients: ${linesEn}. Ingredient cost per batch at current prices ${moneyEn(ingCost)}, labour ${moneyEn(r.labourPiasters)}, packaging ${moneyEn(r.packagingPiasters)}, overhead ${moneyEn(r.overheadPiasters)}, expected waste ${ragBps(r.expectedWasteBps, "en")}${r.active ? "" : ", recipe currently inactive"}.`,
        searchText: `وصفه مكونات مقادير خامات تشغيله تكلفه تتأثر نقص recipe ingredients batch cost ${r.product.name} ${r.lines.map((l) => l.ingredient?.name ?? l.componentProduct?.name ?? "").join(" ")}`,
        sensitivity: "cost", updatedAt: iso(r.versions[0]?.createdAt),
        links: r.lines.map((l) => l.ingredientId
          ? { toId: `ingredient:${l.ingredientId}`, kind: "uses-ingredient" as const }
          : { toId: `product:${l.componentProductId}`, kind: "uses-component" as const }),
        disambiguatorAr: stored(r.batchLabel), disambiguatorEn: stored(r.batchLabel),
      });
    }
    const ingStockOf = new Map<string, number>();
    const ingStockBranch = new Map<string, number>();
    for (const g of ingStock) if (g.ingredientId) {
      ingStockOf.set(g.ingredientId, (ingStockOf.get(g.ingredientId) ?? 0) + (g._sum.qtyMilli ?? 0));
      ingStockBranch.set(`${g.ingredientId}:${g.branchId}`, g._sum.qtyMilli ?? 0);
    }
    for (const ing of ingredients) ingredientIdByName.set(ing.name, ing.id);
    for (const ing of ingredients) {
      const stock = ingStockOf.get(ing.id) ?? 0;
      const unitAr = ing.baseUnit === "LITER" ? "اللتر" : ing.baseUnit === "PIECE" ? "القطعة" : "الكيلو";
      const unitEn = ing.baseUnit === "LITER" ? "per litre" : ing.baseUnit === "PIECE" ? "per piece" : "per kg";
      const byBranchAr = stockBranches.map((b) =>
        `${stored(b.name)} ${ragIngredientQty(ingStockBranch.get(`${ing.id}:${b.id}`) ?? 0, ing.baseUnit, "ar")}`).join("، ");
      const byBranchEn = stockBranches.map((b) =>
        `${stored(b.name)} ${ragIngredientQty(ingStockBranch.get(`${ing.id}:${b.id}`) ?? 0, ing.baseUnit, "en")}`).join(", ");
      docs.push({
        id: `ingredient:${ing.id}`, kind: "ingredient", title: stored(ing.name),
        sourceAr: `الخامات — ${stored(ing.name)}`, sourceEn: `Ingredients — ${stored(ing.name)}`,
        factAr: `خامة ${stored(ing.name)}: تكلفتها ${money(ing.costPiastersPerUnit)} ${unitAr}، وباقي منها ${ragIngredientQty(stock, ing.baseUnit, "ar")} في نطاقك (${byBranchAr})، والحد الأدنى ${ragIngredientQty(ing.minStockQtyMilli, ing.baseUnit, "ar")}${stock < ing.minStockQtyMilli ? " — تحت الحد، اطلب من بدري" : ""}${ing.active ? "" : "، وهي موقوفة حاليًا"}.`,
        factEn: `Ingredient ${stored(ing.name)}: cost ${moneyEn(ing.costPiastersPerUnit)} ${unitEn}, remaining ${ragIngredientQty(stock, ing.baseUnit, "en")} in your scope (${byBranchEn}), minimum ${ragIngredientQty(ing.minStockQtyMilli, ing.baseUnit, "en")}${stock < ing.minStockQtyMilli ? " — below minimum, reorder early" : ""}${ing.active ? "" : ", currently inactive"}.`,
        searchText: `خامه خامات ماده خام تكلفه مخزون باقي نقص ناقص نواقص تتأثر ingredient raw cost stock shortage ${ing.code} ${stockBranches.map((b) => b.name).join(" ")}`,
        sensitivity: "cost", updatedAt: iso(ing.createdAt),
        disambiguatorAr: ing.code, disambiguatorEn: ing.code,
      });
    }
    const lowIng = ingredients.filter((x) => x.active
      && (ingStockOf.get(x.id) ?? 0) < x.minStockQtyMilli);
    aggDoc({
      id: "ingredient-summary:all", kind: "ingredient-summary", title: "الخامات كلها",
      sourceAr: "الخامات — إجمالي ونواقص", sourceEn: "Ingredients — total & shortages",
      factAr: `الخامات المسجلة ${ragNum(ingredientCount, "ar")} خامة، واللي تحت الحد الأدنى في نطاقك${ingredients.length > CAPS.ingredients ? " من اللي اتبحث" : ""} ${ragNum(lowIng.length, "ar")}${lowIng.length ? `: ${lowIng.slice(0, 5).map((x) => stored(x.name)).join("، ")}` : ""}.`,
      factEn: `There are ${ingredientCount} ingredients recorded; ${lowIng.length} are below minimum in your scope${ingredients.length > CAPS.ingredients ? " among those searched" : ""}${lowIng.length ? `: ${lowIng.slice(0, 5).map((x) => stored(x.name)).join(", ")}` : ""}.`,
      searchText: "خامات مواد خام اجمالي مجموع قائمه ناقص نواقص تحت الحد ingredients raw total list shortage low",
      sensitivity: "cost",
    });
    aggDoc({
      id: "recipe-summary:all", kind: "recipe-summary", title: "الوصفات كلها",
      sourceAr: "الوصفات — إجمالي", sourceEn: "Recipes — total",
      factAr: `الوصفات المسجلة ${ragNum(recipeCounts.reduce((a, x) => a + x._count, 0), "ar")} وصفة، منهم ${ragNum(recipeCounts.find((x) => x.active)?._count ?? 0, "ar")} شغالة.`,
      factEn: `There are ${recipeCounts.reduce((a, x) => a + x._count, 0)} recipes recorded, ${recipeCounts.find((x) => x.active)?._count ?? 0} of them active.`,
      searchText: "وصفات اجمالي مجموع قائمه recipes total list summary",
      sensitivity: "cost",
    });
  }

  /* ---- الموردين والمشتريات ---- */
  if ((privileged || isFactory) && !customerPresent) {
    const suppliers = await db.supplier.findMany({
      where: privileged ? {} : { active: true },
      // المصنع: الاسم بس. مدير مربوط: اسم وتليفون من غير رصيد عام —
      // المدفوعات مفيهاش عمود فرع فالرصيد العام مش رصيد فرعه.
      select: privileged
        ? { id: true, name: true, phone: true, note: true, active: true, createdAt: true }
        : { id: true, name: true, active: true, createdAt: true },
      orderBy: { createdAt: "asc" }, take: CAPS.suppliers + 1,
    }) as { id: string; name: string; phone?: string | null; note?: string | null;
      active: boolean; createdAt: Date }[];
    markCap(suppliers, CAPS.suppliers);
    const showBalance = privileged && !adminBranch;
    let balances = new Map<string, { purchased: number; paid: number;
      ordered: number; lastAt: Date | null }>();
    if (showBalance) {
      const [purch, pays, ordered] = await Promise.all([
        db.purchase.groupBy({ by: ["supplierId"],
          where: { status: { in: ["RECEIVED", "RETURNED"] } },
          _sum: { totalPiasters: true, returnedPiasters: true },
          _max: { createdAt: true } }),
        db.supplierPayment.groupBy({ by: ["supplierId"],
          _sum: { amountPiasters: true }, _max: { createdAt: true } }),
        db.purchase.groupBy({ by: ["supplierId"],
          where: { status: "ORDERED" }, _sum: { totalPiasters: true } }),
      ]);
      balances = new Map(suppliers.map((x) => {
        const pu = purch.find((y) => y.supplierId === x.id);
        const pa = pays.find((y) => y.supplierId === x.id);
        const dates = [pu?._max.createdAt, pa?._max.createdAt, x.createdAt]
          .filter(Boolean) as Date[];
        return [x.id, {
          purchased: (pu?._sum.totalPiasters ?? 0) - (pu?._sum.returnedPiasters ?? 0),
          paid: pa?._sum.amountPiasters ?? 0,
          ordered: ordered.find((y) => y.supplierId === x.id)?._sum.totalPiasters ?? 0,
          lastAt: dates.sort((a, b) => b.getTime() - a.getTime())[0] ?? null,
        }];
      }));
      const totPurchased = purch.reduce((a, x) =>
        a + (x._sum.totalPiasters ?? 0) - (x._sum.returnedPiasters ?? 0), 0);
      const totPaid = pays.reduce((a, x) => a + (x._sum.amountPiasters ?? 0), 0);
      const totOrdered = ordered.reduce((a, x) => a + (x._sum.totalPiasters ?? 0), 0);
      // مستحق كل مورد لوحده: رصيد دائن عند مورد ما ينقصش دين مورد تاني
      const dueBySupplier = new Map<string, number>();
      for (const x of purch) dueBySupplier.set(x.supplierId,
        (dueBySupplier.get(x.supplierId) ?? 0)
        + (x._sum.totalPiasters ?? 0) - (x._sum.returnedPiasters ?? 0));
      for (const x of pays) dueBySupplier.set(x.supplierId,
        (dueBySupplier.get(x.supplierId) ?? 0) - (x._sum.amountPiasters ?? 0));
      const grossDue = [...dueBySupplier.values()]
        .reduce((a, v) => a + Math.max(0, v), 0);
      const grossCredit = [...dueBySupplier.values()]
        .reduce((a, v) => a + Math.max(0, -v), 0);
      aggDoc({
        id: "supplier-total:all", kind: "supplier-total", title: "الموردين كلهم",
        sourceAr: "الموردين — إجمالي المستحق", sourceEn: "Suppliers — total due",
        factAr: `إجمالي اللي علينا للموردين ${money(grossDue)} (مشتريات مستلمة صافية ${money(totPurchased)}، اتدفع ${money(totPaid)})${grossCredit ? `، ولينا رصيد دائن عند موردين ${money(grossCredit)} ما بينقصش المستحق لغيرهم` : ""}${totOrdered ? `، وفيه طلبات لسه ما استلمناهاش بـ${money(totOrdered)} مش محسوبة دين` : ""}.`,
        factEn: `Total owed to suppliers is ${moneyEn(grossDue)} (net received purchases ${moneyEn(totPurchased)}, paid ${moneyEn(totPaid)})${grossCredit ? `; we also hold a credit balance of ${moneyEn(grossCredit)} with some suppliers, which does not reduce what is owed to others` : ""}${totOrdered ? `; ${moneyEn(totOrdered)} is ordered but not yet received and is not counted as debt` : ""}.`,
        searchText: "موردين اجمالي مجموع كلهم علينا مستحق ديون suppliers total sum owed due balance",
        sensitivity: "money", volatile: true,
        updatedAt: iso([...balances.values()].map((b) => b.lastAt)
          .filter(Boolean).sort((a, b) => String(b).localeCompare(String(a)))[0] as Date | undefined),
      });
    }
    for (const x of suppliers) {
      const bal = balances.get(x.id);
      const due = bal ? bal.purchased - bal.paid : 0;
      const name = stored(x.name);
      docs.push({
        id: `supplier:${x.id}`, kind: "supplier", title: name,
        sourceAr: `الموردين — ${name}`, sourceEn: `Suppliers — ${name}`,
        factAr: showBalance && bal
          ? (due > 0
            ? `علينا لـ${name} ${money(due)} (مشتريات مستلمة صافية ${money(bal.purchased)}، اتدفع ${money(bal.paid)})${bal.ordered ? `، وطلبات لسه ما استلمناهاش بـ${money(bal.ordered)} مش دين` : ""}${x.phone ? `، وتليفونه ${x.phone}` : ""}.`
            : due < 0
              ? `${name} ليه رصيد دائن عندنا ${money(-due)} — دفعنا زيادة عن مشترياته المستلمة (مشتريات ${money(bal.purchased)}، اتدفع ${money(bal.paid)})${bal.ordered ? `، وطلبات لسه ما استلمناهاش بـ${money(bal.ordered)} مش دين` : ""}${x.phone ? `، وتليفونه ${x.phone}` : ""}.`
              : `حساب ${name} خالص، مفيش مستحق (مشتريات مستلمة صافية ${money(bal.purchased)}، اتدفع ${money(bal.paid)})${bal.ordered ? `، وطلبات لسه ما استلمناهاش بـ${money(bal.ordered)} مش دين` : ""}${x.phone ? `، وتليفونه ${x.phone}` : ""}.`)
          : `${name} مورد خامات ${x.active ? "شغال" : "موقوف"} معانا${privileged && x.phone ? `، وتليفونه ${x.phone}` : ""}.`,
        factEn: showBalance && bal
          ? (due > 0
            ? `We owe ${name} ${moneyEn(due)} (net received purchases ${moneyEn(bal.purchased)}, paid ${moneyEn(bal.paid)})${bal.ordered ? `; ${moneyEn(bal.ordered)} ordered but not yet received is not debt` : ""}${x.phone ? `, phone ${x.phone}` : ""}.`
            : due < 0
              ? `${name} has a credit balance with us of ${moneyEn(-due)} — we paid more than received purchases (purchases ${moneyEn(bal.purchased)}, paid ${moneyEn(bal.paid)})${bal.ordered ? `; ${moneyEn(bal.ordered)} ordered but not yet received is not debt` : ""}${x.phone ? `, phone ${x.phone}` : ""}.`
              : `${name}'s account is settled, nothing due (net received purchases ${moneyEn(bal.purchased)}, paid ${moneyEn(bal.paid)})${bal.ordered ? `; ${moneyEn(bal.ordered)} ordered but not yet received is not debt` : ""}${x.phone ? `, phone ${x.phone}` : ""}.`)
          : `${name} is an ${x.active ? "active" : "inactive"} ingredient supplier${privileged && x.phone ? `, phone ${x.phone}` : ""}.`,
        searchText: `مورد موردين حساب دين مستحق رصيد تليفون supplier balance due phone ${privileged ? x.phone ?? "" : ""} ${privileged ? x.note ?? "" : ""}`,
        sensitivity: showBalance ? "money" : "internal",
        updatedAt: iso(bal?.lastAt ?? x.createdAt),
        disambiguatorAr: x.active ? "شغال" : "موقوف",
        disambiguatorEn: x.active ? "active" : "inactive",
      });
    }
    const purchases = await db.purchase.findMany({
      where: { status: { in: ["RECEIVED", "ORDERED", "RETURNED", "PARTIALLY_RECEIVED"] },
        ...(branchScope ? { branchId: branchScope } : {}) },
      select: { id: true, code: true, totalPiasters: true, orderedTotalPiasters: true, returnedPiasters: true,
        status: true, createdAt: true, branchId: true, supplierId: true,
        supplier: { select: { name: true } },
        lines: { select: { qtyMilli: true, unitCostPiasters: true, ingredientId: true,
          ingredient: { select: { name: true, baseUnit: true } } } } },
      orderBy: { createdAt: "desc" }, take: CAPS.purchases + 1,
    });
    markCap(purchases, CAPS.purchases);
    for (const p of purchases) {
      docs.push({
        id: `purchase:${p.id}`, kind: "purchase",
        title: `شراء ${p.code} من ${stored(p.supplier.name)}`,
        sourceAr: `المشتريات — ${p.code}`, sourceEn: `Purchases — ${p.code}`,
        factAr: `فاتورة شراء ${p.code} من ${stored(p.supplier.name)}${p.branchId ? ` لفرع ${branchName(p.branchId)}` : ""} بـ${money(p.totalPiasters || p.orderedTotalPiasters)} (${st(p.status)})${p.returnedPiasters ? `، ومرتجع منها ${money(p.returnedPiasters)} فالصافي ${money(p.totalPiasters - p.returnedPiasters)}` : ""}: ${p.lines.map((l) => `${stored(l.ingredient.name)} ${ragIngredientQty(l.qtyMilli, l.ingredient.baseUnit, "ar")}`).join("، ")}.`,
        factEn: `Purchase ${p.code} from ${stored(p.supplier.name)}${p.branchId ? ` for ${branchName(p.branchId)}` : ""} for ${moneyEn(p.totalPiasters || p.orderedTotalPiasters)} (${p.status})${p.returnedPiasters ? `, with ${moneyEn(p.returnedPiasters)} returned, net ${moneyEn(p.totalPiasters - p.returnedPiasters)}` : ""}: ${p.lines.map((l) => `${stored(l.ingredient.name)} ${ragIngredientQty(l.qtyMilli, l.ingredient.baseUnit, "en")}`).join(", ")}.`,
        searchText: `شراء مشتريات فاتوره مورد خامات purchase invoice supplier ${p.code} ${p.supplier.name} ${p.lines.map((l) => l.ingredient.name).join(" ")}`,
        sensitivity: "cost", volatile: true, updatedAt: iso(p.createdAt),
        scopeBranchId: p.branchId,
        branchScopeExemptRoles: ["FACTORY", "OWNER"],
        links: [{ toId: `supplier:${p.supplierId}`, kind: "supplied-by" as const },
          ...p.lines.map((l) => ({ toId: `ingredient:${l.ingredientId}`,
            kind: "purchased-ingredient" as const })),
          ...(p.branchId ? [{ toId: `branch:${p.branchId}`,
            kind: "for-branch" as const }] : [])],
        disambiguatorAr: p.code, disambiguatorEn: p.code,
      });
    }
    aggDoc({
      id: "purchase-summary:all", kind: "purchase-summary", title: "المشتريات كلها",
      sourceAr: "المشتريات — إجمالي", sourceEn: "Purchases — total",
      factAr: `المشتريات اللي في نطاقك ${ragNum(purchases.length, "ar")} فاتورة أحدثها، إجماليها ${money(purchases.reduce((a, x) => a + (x.totalPiasters || x.orderedTotalPiasters) - x.returnedPiasters, 0))} صافي بعد المرتجع.`,
      factEn: `The ${purchases.length} most recent purchases in your scope total ${moneyEn(purchases.reduce((a, x) => a + (x.totalPiasters || x.orderedTotalPiasters) - x.returnedPiasters, 0))} net of returns.`,
      searchText: "مشتريات شراء اجمالي مجموع قائمه purchases total list summary",
      sensitivity: "cost", volatile: true, scopeBranchId: branchScope,
      branchScopeExemptRoles: ["FACTORY", "OWNER"],
      updatedAt: iso(purchases[0]?.createdAt),
    });
  }

  /* ---- العملاء: مصنع لأ، كاشير/مدير مربوط فرعه بس ---- */
  if (!isFactory && !customerPresent) {
    const custWhere = { active: true,
      ...((isCashier || adminBranch) ? { branchId: user.branchId ?? "__unbound__" } : {}) };
    const [customers, custAgg] = await Promise.all([
      db.customer.findMany({
        where: custWhere,
        select: { id: true, name: true, phone: true, points: true,
          creditPiasters: true, visits: true, spentPiasters: true,
          lastVisitAt: true, branchId: true, updatedAt: true },
        orderBy: [{ points: "desc" }, { lastVisitAt: "desc" }], take: CAPS.customers + 1,
      }),
      db.customer.aggregate({ where: custWhere, _count: true,
        _sum: { points: true, creditPiasters: true, spentPiasters: true },
        _max: { updatedAt: true } }),
    ]);
    markCap(customers, CAPS.customers);
    for (const c of customers) {
      docs.push({
        id: `customer:${c.id}`, kind: "customer", title: stored(c.name),
        sourceAr: `العملاء والولاء — ${stored(c.name)}`,
        sourceEn: `Customers & loyalty — ${stored(c.name)}`,
        factAr: `العميل ${stored(c.name)} تليفونه ${c.phone}، نقاطه ${ragNum(c.points, "ar")}، ورصيد قسائمه ${money(c.creditPiasters)}، وزارنا ${ragNum(c.visits, "ar")} مرة وصرف ${money(c.spentPiasters)}${c.branchId ? `، وفرع تسجيله ${branchName(c.branchId)}` : ""}.`,
        factEn: `Customer ${stored(c.name)}, phone ${c.phone}, ${c.points} points, voucher credit ${moneyEn(c.creditPiasters)}, ${c.visits} visits, spent ${moneyEn(c.spentPiasters)}${c.branchId ? `, registered at ${branchName(c.branchId)}` : ""}.`,
        searchText: `عميل زبون نقاط ولاء قسائم تليفون رقم customer loyalty points phone ${c.phone}`,
        sensitivity: "personal", scopeBranchId: c.branchId,
        disambiguatorAr: c.branchId ? branchName(c.branchId) : "من غير فرع",
        disambiguatorEn: c.branchId ? branchName(c.branchId) : "no branch",
        updatedAt: iso(c.updatedAt),
      });
    }
    aggDoc({
      id: "customer-summary:all", kind: "customer-summary", title: "العملاء كلهم",
      sourceAr: "العملاء والولاء — إجمالي", sourceEn: "Customers & loyalty — total",
      factAr: `العملاء الشغالين في نطاقك ${ragNum(custAgg._count, "ar")} عميل، إجمالي نقاطهم ${ragNum(custAgg._sum.points ?? 0, "ar")} نقطة ورصيد قسائمهم ${money(custAgg._sum.creditPiasters ?? 0)} وصرفوا ${money(custAgg._sum.spentPiasters ?? 0)}.`,
      factEn: `There are ${custAgg._count} active customers in your scope, with ${custAgg._sum.points ?? 0} points in total, voucher credit ${moneyEn(custAgg._sum.creditPiasters ?? 0)}, and ${moneyEn(custAgg._sum.spentPiasters ?? 0)} spent.`,
      searchText: "عملاء زباين اجمالي مجموع كلهم نقاط ولاء قسائم customers clients total sum points loyalty",
      sensitivity: "personal", volatile: true, updatedAt: iso(custAgg._max.updatedAt),
      scopeBranchId: (isCashier || adminBranch) ? user.branchId : null,
    });
  }

  /* ---- التورت ---- */
  if (!customerPresent) {
    const cakeScope = isFactory ? {}
      : branchScope ? { branchId: branchScope } : {};
    const [cakes, cakeAgg, cakeOpen, cakeOpenRows] = await Promise.all([
      db.cakeOrder.findMany({
        where: cakeScope,
        select: isFactory
          ? { id: true, code: true, customerName: true, description: true,
              inscription: true, branchId: true, pickupAt: true, status: true,
              createdAt: true, deliveredAt: true, cancelledAt: true }
          : { id: true, code: true, customerName: true, customerPhone: true,
              description: true, inscription: true, branchId: true,
              pickupAt: true, totalPiasters: true, depositPiasters: true,
              collectedPiasters: true, refundPiasters: true, cancelReason: true,
              status: true, createdAt: true, deliveredAt: true, cancelledAt: true },
        orderBy: { pickupAt: "desc" }, take: CAPS.cakes + 1,
      }) as Promise<Record<string, unknown>[]>,
      db.cakeOrder.aggregate({ where: { ...cakeScope,
          status: { in: ["NEW", "PREP", "READY"] } },
        _count: true, _sum: { totalPiasters: true, depositPiasters: true,
          collectedPiasters: true } }),
      db.cakeOrder.count({ where: { ...cakeScope,
        status: { in: ["NEW", "PREP", "READY"] } } }),
      db.cakeOrder.findMany({ where: { ...cakeScope,
          status: { in: ["NEW", "PREP", "READY"] } },
        select: { totalPiasters: true, depositPiasters: true,
          collectedPiasters: true }, take: 1000 }),
    ]);
    markCap(cakeOpenRows, 1000);
    markCap(cakes, CAPS.cakes);
    for (const c of cakes) {
      const pickupDate = new Date(c.pickupAt as string);
      const pickup = pickupDate.toLocaleString("ar-EG",
        { day: "numeric", month: "long", hour: "numeric", minute: "2-digit",
          timeZone: "Africa/Cairo" });
      const pickupEn = pickupDate.toLocaleString("en-GB",
        { day: "numeric", month: "long", hour: "numeric", minute: "2-digit",
          timeZone: "Africa/Cairo" });
      const total = Number(c.totalPiasters ?? 0);
      const deposit = Number(c.depositPiasters ?? 0);
      const collected = Number(c.collectedPiasters ?? 0);
      const refund = Number(c.refundPiasters ?? 0);
      const paid = deposit + collected;
      const balance = total - paid;
      const status = String(c.status);
      const moneyAr = status === "CANCELLED"
        ? `، الإجمالي كان ${money(total)} والعربون ${money(deposit)} واترد ${money(refund)}${c.cancelReason ? ` بسبب ${quote(String(c.cancelReason))}` : ""}، ومفيش باقي مستحق`
        : `، الإجمالي ${money(total)} والعربون ${money(deposit)} والمقبوض ${money(collected)} فالمدفوع ${money(paid)}${balance > 0 ? ` والباقي ${money(balance)}` : balance < 0 ? ` وفيه زيادة مدفوعة ${money(-balance)} تترد` : " والباقي صفر"}`;
      const moneyEn2 = status === "CANCELLED"
        ? `, total was ${moneyEn(total)}, deposit ${moneyEn(deposit)}, refunded ${moneyEn(refund)}${c.cancelReason ? ` because ${quote(String(c.cancelReason))}` : ""}, and no balance is due`
        : `, total ${moneyEn(total)}, deposit ${moneyEn(deposit)}, collected ${moneyEn(collected)}, so paid ${moneyEn(paid)}${balance > 0 ? ` and balance ${moneyEn(balance)}` : balance < 0 ? ` with ${moneyEn(-balance)} overpaid to refund` : " and balance zero"}`;
      const recordDate = [c.deliveredAt, c.cancelledAt, c.createdAt]
        .filter(Boolean).sort((a, b) => String(b).localeCompare(String(a)))[0] as Date | undefined;
      docs.push({
        id: `cake:${c.id}`, kind: "cake",
        title: `تورتة ${stored(String(c.customerName))} ${c.code}`,
        sourceAr: `طلبات التورت — ${c.code}`, sourceEn: `Cake orders — ${c.code}`,
        factAr: isFactory
          ? `طلب تورتة ${c.code} لـ${stored(String(c.customerName))} في ${branchName(c.branchId as string)}: ${quote(String(c.description))}${c.inscription ? `، والكتابة ${quote(String(c.inscription))}` : ""}، التسليم ${pickup}، والحالة ${st(status)}.`
          : `طلب تورتة ${c.code} لـ${stored(String(c.customerName))} (${c.customerPhone}) في ${branchName(c.branchId as string)}: ${quote(String(c.description))}${c.inscription ? `، والكتابة ${quote(String(c.inscription))}` : ""}، التسليم ${pickup}، والحالة ${st(status)}${moneyAr}.`,
        factEn: isFactory
          ? `Cake order ${c.code} for ${stored(String(c.customerName))} at ${branchName(c.branchId as string)}: ${quote(String(c.description))}${c.inscription ? `, inscription ${quote(String(c.inscription))}` : ""}, pickup ${pickupEn}, status ${status}.`
          : `Cake order ${c.code} for ${stored(String(c.customerName))} (${c.customerPhone}) at ${branchName(c.branchId as string)}: ${quote(String(c.description))}${c.inscription ? `, inscription ${quote(String(c.inscription))}` : ""}, pickup ${pickupEn}, status ${status}${moneyEn2}.`,
        searchText: `تورته تورت طلب طلبات تسليم عربون باقي كيك cake cakes order orders pickup deposit balance ${c.code} ${c.customerName} ${c.description} ${c.inscription ?? ""}`,
        sensitivity: isFactory ? "internal" : "personal",
        scopeBranchId: c.branchId as string,
        branchScopeExemptRoles: ["FACTORY"],
        disambiguatorAr: String(c.code), disambiguatorEn: String(c.code),
        volatile: true, updatedAt: iso(recordDate),
      });
    }
    // باقي كل تورتة لوحدها: زيادة مدفوعة في تورتة ما تنقصش باقي غيرها
    const openBalance = cakeOpenRows.reduce((a, c) => a + Math.max(0,
      c.totalPiasters - c.depositPiasters - c.collectedPiasters), 0);
    const openOverpaid = cakeOpenRows.reduce((a, c) => a + Math.max(0,
      c.depositPiasters + c.collectedPiasters - c.totalPiasters), 0);
    aggDoc({
      id: "cake-summary:open", kind: "cake-summary", title: "التورت المفتوحة كلها",
      sourceAr: "طلبات التورت — إجمالي المفتوح", sourceEn: "Cake orders — open total",
      factAr: isFactory
        ? `طلبات التورت المفتوحة للتحضير ${ragNum(cakeOpen, "ar")} طلب.`
        : `طلبات التورت المفتوحة في نطاقك ${ragNum(cakeOpen, "ar")} طلب، إجماليها ${money(cakeAgg._sum.totalPiasters ?? 0)} والعربونات والمقبوض ${money((cakeAgg._sum.depositPiasters ?? 0) + (cakeAgg._sum.collectedPiasters ?? 0))} والباقي المستحق ${money(openBalance)}${openOverpaid ? `، وفيه زيادة مدفوعة ${money(openOverpaid)} تترد وما بتنقصش الباقي` : ""}.`,
      factEn: isFactory
        ? `There are ${cakeOpen} open cake orders to prepare.`
        : `There are ${cakeOpen} open cake orders in your scope, totalling ${moneyEn(cakeAgg._sum.totalPiasters ?? 0)}, with ${moneyEn((cakeAgg._sum.depositPiasters ?? 0) + (cakeAgg._sum.collectedPiasters ?? 0))} in deposits and collections, and ${moneyEn(openBalance)} balance due${openOverpaid ? `, plus ${moneyEn(openOverpaid)} overpaid to refund, which does not reduce the balance` : ""}.`,
      searchText: "تورت طلبات اجمالي مجموع كلهم مفتوحه تسليم عربون cakes orders total sum open pickup deposit",
      sensitivity: isFactory ? "internal" : "personal", volatile: true,
      scopeBranchId: isFactory ? null : branchScope,
    });
  }

  /* ---- التحويلات ---- */
  if (!customerPresent) {
    const transferWhere = branchScope
      ? { OR: [{ fromBranchId: branchScope }, { toBranchId: branchScope }] } : {};
    const [transfers, transferCounts] = await Promise.all([
      db.transfer.findMany({
        where: transferWhere,
        select: { id: true, code: true, status: true, note: true, createdAt: true,
          fromBranchId: true, toBranchId: true, sentAt: true, receivedAt: true,
          fromBranch: { select: { name: true } }, toBranch: { select: { name: true } },
          lines: { select: { qtyMilli: true, receivedQtyMilli: true, productId: true,
            product: { select: { name: true, sellBy: true } } } } },
        orderBy: { createdAt: "desc" }, take: CAPS.transfers + 1,
      }),
      db.transfer.groupBy({ by: ["status"], where: transferWhere, _count: true }),
    ]);
    markCap(transfers, CAPS.transfers);
    for (const t of transfers) {
      docs.push({
        id: `transfer:${t.id}`, kind: "transfer", title: `تحويل ${t.code}`,
        sourceAr: `التحويلات — ${t.code}`, sourceEn: `Transfers — ${t.code}`,
        factAr: `تحويل ${t.code} من ${stored(t.fromBranch.name)} لـ${stored(t.toBranch.name)} حالته ${st(t.status)}: ${t.lines.map((l) => `${stored(l.product.name)} ${ragQty(l.qtyMilli, l.product.sellBy, "ar")}${l.receivedQtyMilli !== null && l.receivedQtyMilli !== l.qtyMilli ? ` (وصل ${ragQty(l.receivedQtyMilli, l.product.sellBy, "ar")}، الفرق ${ragQty(Math.abs(l.qtyMilli - l.receivedQtyMilli), l.product.sellBy, "ar")})` : ""}`).join("، ")}${t.note ? `، وملحوظته ${quote(t.note)}` : ""}.`,
        factEn: `Transfer ${t.code} from ${stored(t.fromBranch.name)} to ${stored(t.toBranch.name)}, status ${t.status}: ${t.lines.map((l) => `${stored(l.product.name)} ${ragQty(l.qtyMilli, l.product.sellBy, "en")}${l.receivedQtyMilli !== null && l.receivedQtyMilli !== l.qtyMilli ? ` (received ${ragQty(l.receivedQtyMilli, l.product.sellBy, "en")}, difference ${ragQty(Math.abs(l.qtyMilli - l.receivedQtyMilli), l.product.sellBy, "en")})` : ""}`).join(", ")}${t.note ? `, note ${quote(t.note)}` : ""}.`,
        searchText: `تحويل تحويلات اعتماد استلام فرق مستني transfer transfers approve receive pending ${t.code} ${t.fromBranch.name} ${t.toBranch.name} ${t.lines.map((l) => l.product.name).join(" ")} ${t.note ?? ""}`,
        sensitivity: "internal", volatile: true,
        scopeBranchIds: [t.fromBranchId, t.toBranchId],
        branchScopeExemptRoles: ["FACTORY", "OWNER"],
        links: [{ toId: `branch:${t.fromBranchId}`, kind: "from-branch" as const },
          { toId: `branch:${t.toBranchId}`, kind: "to-branch" as const },
          ...t.lines.map((l) => ({ toId: `product:${l.productId}`,
            kind: "transfers-product" as const }))],
        disambiguatorAr: t.code, disambiguatorEn: t.code,
        updatedAt: iso(t.receivedAt ?? t.sentAt ?? t.createdAt),
      });
    }
    const countOf = (status: string) =>
      transferCounts.find((x) => x.status === status)?._count ?? 0;
    aggDoc({
      id: "transfer-summary:all", kind: "transfer-summary", title: "التحويلات كلها",
      sourceAr: "التحويلات — إجمالي", sourceEn: "Transfers — total",
      factAr: `التحويلات في نطاقك: مستنية اعتماد ${ragNum(countOf("PENDING"), "ar")}، في الطريق ${ragNum(countOf("IN_TRANSIT"), "ar")}، وصلت بفرق ${ragNum(countOf("RECEIVED_DIFF"), "ar")}، ووصلت ${ragNum(countOf("RECEIVED"), "ar")}.`,
      factEn: `Transfers in your scope: ${countOf("PENDING")} pending approval, ${countOf("IN_TRANSIT")} in transit, ${countOf("RECEIVED_DIFF")} received with a difference, and ${countOf("RECEIVED")} received.`,
      searchText: "تحويلات اجمالي مجموع كلهم مستنيه اعتماد في الطريق transfers total sum pending approval transit",
      sensitivity: "internal", volatile: true, scopeBranchId: branchScope,
      branchScopeExemptRoles: ["FACTORY", "OWNER"],
      updatedAt: iso(transfers[0]?.receivedAt ?? transfers[0]?.sentAt ?? transfers[0]?.createdAt),
    });
  }

  /* ---- الرسايل: قناة الإدارة للإدارة، والمسندة لصاحبها ---- */
  if (!customerPresent) {
    // القناة هي الحكم: MANAGEMENT بفرع ما توصلش لكاشير الفرع في
    // الاستعلام ولا في عدّ التجميع، والمسندة توصل لصاحبها بس.
    const messageWhere = privileged && !adminBranch ? {} : { OR: [
      { channel: "ALL" },
      ...(isFactory ? [{ channel: "FACTORY" }] : []),
      ...(user.branchId ? [{ channel: "BRANCH", branchId: user.branchId }] : []),
      ...(privileged ? [{ channel: "MANAGEMENT",
        OR: [{ branchId: null }, ...(user.branchId ? [{ branchId: user.branchId }] : [])] }] : []),
      { assigneeId: user.id }, { createdById: user.id },
    ] };
    const [messages, messageCounts] = await Promise.all([
      db.workMessage.findMany({
        where: messageWhere,
        select: { id: true, channel: true, kind: true, priority: true, status: true,
          title: true, body: true, branchId: true, createdAt: true,
          assigneeId: true, createdById: true,
          branch: { select: { name: true } } },
        orderBy: { createdAt: "desc" }, take: CAPS.messages + 1,
      }),
      db.workMessage.groupBy({ by: ["status", "priority"],
        where: messageWhere, _count: true }),
    ]);
    markCap(messages, CAPS.messages);
    for (const m of messages) {
      docs.push({
        id: `message:${m.id}`, kind: "message", title: stored(m.title),
        sourceAr: `المراسلات — ${m.branch ? stored(m.branch.name) : m.channel}`,
        sourceEn: `Messages — ${m.branch ? stored(m.branch.name) : m.channel}`,
        factAr: `رسالة ${m.priority === "URGENT" ? "عاجلة " : ""}حالها ${st(m.status)}${m.branch ? ` في ${stored(m.branch.name)}` : ""} بتاريخ ${dayLabel(m.createdAt, "ar")}: ${quote(m.title)} — ${quote(m.body)}`,
        factEn: `${m.priority === "URGENT" ? "Urgent message" : "Message"}, status ${m.status}${m.branch ? ` at ${stored(m.branch.name)}` : ""}, dated ${dayLabel(m.createdAt, "en")}: ${quote(m.title)} — ${quote(m.body)}`,
        searchText: `رساله رسايل مراسلات message messages inbox ${m.title} ${m.body} ${m.branch?.name ?? ""}`,
        sensitivity: m.channel === "MANAGEMENT" ? "money" : "internal",
        // ALL/FACTORY قنوات عامة لأصحابها؛ BRANCH/MANAGEMENT مقيدة بفرعها
        // في الحائط التاني كمان (المسندة لصاحبها بتعدي بالإسناد نفسه)
        scopeBranchId: m.channel === "BRANCH" || m.channel === "MANAGEMENT"
          ? m.branchId : null,
        assigneeId: m.assigneeId, createdById: m.createdById,
        disambiguatorAr: m.branch ? stored(m.branch.name) : m.channel,
        disambiguatorEn: m.branch ? stored(m.branch.name) : m.channel,
        volatile: true, updatedAt: iso(m.createdAt),
      });
    }
    const openMsgs = messageCounts.filter((x) => x.status === "OPEN" || x.status === "ACKED")
      .reduce((a, x) => a + x._count, 0);
    const urgentMsgs = messageCounts.filter((x) =>
      x.priority === "URGENT" && (x.status === "OPEN" || x.status === "ACKED"))
      .reduce((a, x) => a + x._count, 0);
    aggDoc({
      id: "message-summary:open", kind: "message-summary", title: "الرسايل المفتوحة كلها",
      sourceAr: "المراسلات — إجمالي المفتوح", sourceEn: "Messages — open total",
      factAr: `الرسايل المفتوحة في نطاقك ${ragNum(openMsgs, "ar")} رسالة، منهم ${ragNum(urgentMsgs, "ar")} عاجلة.`,
      factEn: `There are ${openMsgs} open messages in your scope, ${urgentMsgs} of them urgent.`,
      searchText: "رسايل مراسلات اجمالي مجموع كلهم مفتوحه عاجله messages inbox total sum open urgent",
      sensitivity: "internal", volatile: true,
      updatedAt: iso(messages[0]?.createdAt),
    });
  }

  /* ---- صلاحية المخزون بالتشغيلات: تجميع بالمعرّف مش بالاسم ---- */
  {
    const batches = await db.inventoryBatch.findMany({
      where: { qtyMilli: { gt: 0 },
        // مخزون الخامات شغل مصنع/إدارة — الكاشير ما بيطلعش له من القاعدة
        ...(isCashier ? { ingredientId: null } : {}),
        ...(customerPresent
          ? { branchId: user.branchId ?? "__no_branch__" }
          : isFactory ? {} : branchScope ? { branchId: branchScope } : {}) },
      select: { branchId: true, productId: true, ingredientId: true,
        qtyMilli: true, expiresAt: true, producedAt: true, createdAt: true,
        branch: { select: { name: true } },
        product: { select: { name: true, sellBy: true, code: true,
          minStockQtyMilli: true } },
        ingredient: { select: { name: true, baseUnit: true, code: true,
          minStockQtyMilli: true } } },
      orderBy: [{ expiresAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
      take: CAPS.inventoryBatches + 1,
    });
    markCap(batches, CAPS.inventoryBatches);
    const byItem = new Map<string, typeof batches>();
    for (const b of batches) {
      const key = `${b.branchId}:${b.productId ? `p:${b.productId}`
        : b.ingredientId ? `i:${b.ingredientId}` : "?"}`;
      byItem.set(key, [...(byItem.get(key) ?? []), b]);
    }
    let expiredItems = 0, lowItems = 0;
    for (const [key, rows] of byItem) {
      const first = rows[0];
      const name = stored(first.product?.name ?? first.ingredient?.name ?? "صنف");
      const isIngredient = !first.product;
      const expiredQty = rows.filter((r) => r.expiresAt && r.expiresAt <= now)
        .reduce((a, r) => a + r.qtyMilli, 0);
      // الباقي الصالح بس — المنتهي ما يتحسبش باقي ويتقال لوحده
      const liveRows = rows.filter((r) => !r.expiresAt || r.expiresAt > now);
      const qty = liveRows.reduce((a, r) => a + r.qtyMilli, 0);
      const nearest = liveRows.map((r) => r.expiresAt).filter(Boolean)
        .sort((a, b) => String(a).localeCompare(String(b)))[0];
      const minStock = first.product?.minStockQtyMilli
        ?? first.ingredient?.minStockQtyMilli ?? 0;
      if (expiredQty > 0) expiredItems++;
      if (minStock > 0 && qty < minStock) lowItems++;
      const fmt = (q: number, loc: RagLocale) => first.product
        ? ragQty(q, first.product.sellBy, loc)
        : ragIngredientQty(q, first.ingredient!.baseUnit, loc);
      const code = first.product?.code ?? first.ingredient?.code ?? "";
      docs.push({
        id: `inventory:${key}`, kind: "inventory",
        title: `${name} في ${stored(first.branch.name)}`,
        sourceAr: `المخزون والصلاحية — ${stored(first.branch.name)}`,
        sourceEn: `Stock & expiry — ${stored(first.branch.name)}`,
        factAr: `${name} في ${stored(first.branch.name)}: باقي صالح ${fmt(qty, "ar")} في ${ragNum(liveRows.length, "ar")} تشغيلة${nearest ? `، وأقرب صلاحية ${new Date(nearest).toLocaleString("ar-EG", { day: "numeric", month: "long", hour: "numeric", timeZone: "Africa/Cairo" })}` : ""}${expiredQty ? `، وفيه ${fmt(expiredQty, "ar")} منتهي بره الباقي — يتعزل ويتسجل هالك` : ""}${minStock > 0 && qty < minStock ? `، وتحت الحد الأدنى ${fmt(minStock, "ar")}` : ""}.`,
        factEn: `${name} at ${stored(first.branch.name)}: ${fmt(qty, "en")} sellable remaining in ${liveRows.length} batches${nearest ? `, nearest expiry ${new Date(nearest).toLocaleString("en-GB", { day: "numeric", month: "long", hour: "numeric", timeZone: "Africa/Cairo" })}` : ""}${expiredQty ? `, with ${fmt(expiredQty, "en")} expired outside the remaining quantity — isolate it as waste` : ""}${minStock > 0 && qty < minStock ? `, below the ${fmt(minStock, "en")} minimum` : ""}.`,
        searchText: `مخزون باقي صلاحيه تشغيله منتهي ناقص نواقص stock expiry batch expired shortage low ${name} ${code} ${first.branch.name}`,
        sensitivity: isIngredient ? "cost" : "public",
        customerSafe: !isIngredient,
        scopeBranchId: first.branchId,
        branchScopeExemptRoles: ["FACTORY", "OWNER"],
        links: [...(first.productId ? [{ toId: `product:${first.productId}`,
            kind: "stock-of-product" as const }] : []),
          ...(first.ingredientId ? [{ toId: `ingredient:${first.ingredientId}`,
            kind: "stock-of-ingredient" as const }] : []),
          { toId: `branch:${first.branchId}`, kind: "at-branch" as const }],
        disambiguatorAr: `${stored(first.branch.name)} ${code}`,
        disambiguatorEn: `${stored(first.branch.name)} ${code}`,
        volatile: true,
        updatedAt: iso(rows.map((r) => r.createdAt)
          .sort((a, b) => b.getTime() - a.getTime())[0]),
      });
    }
    // صنف في فرعين موضعين مش صنفين — العدّين بيتقالوا باسميهم
    const distinctItems = new Set([...byItem.keys()]
      .map((k) => k.split(":").slice(1).join(":"))).size;
    if (!customerPresent) aggDoc({
      id: "inventory-summary:all", kind: "inventory-summary", title: "المخزون كله",
      sourceAr: "المخزون والصلاحية — إجمالي", sourceEn: "Stock & expiry — total",
      factAr: batches.length > CAPS.inventoryBatches
        ? `من اللي اتبحث في مخزون نطاقك: ${ragNum(distinctItems, "ar")} صنف/خامة في ${ragNum(byItem.size, "ar")} موضع فرع، اللي فيه منتهي ${ragNum(expiredItems, "ar")} موضع، واللي تحت الحد الأدنى ${ragNum(lowItems, "ar")} موضع — دي عينة عند حد السجلات، مش إجمالي المخزون كله.`
        : `أصناف وخامات المخزون في نطاقك ${ragNum(distinctItems, "ar")} صنف/خامة في ${ragNum(byItem.size, "ar")} موضع فرع، اللي فيه منتهي ${ragNum(expiredItems, "ar")} موضع، واللي تحت الحد الأدنى ${ragNum(lowItems, "ar")} موضع.`,
      factEn: batches.length > CAPS.inventoryBatches
        ? `Among the stock searched in your scope: ${distinctItems} items across ${byItem.size} branch positions, ${expiredItems} positions with expired quantity and ${lowItems} below minimum — a sample at the record limit, not the whole stock total.`
        : `There are ${distinctItems} stocked items across ${byItem.size} branch positions in your scope; ${expiredItems} positions have expired quantity and ${lowItems} are below minimum.`,
      searchText: "مخزون اجمالي مجموع كلهم منتهي صلاحيه ناقص نواقص تحت الحد stock inventory total sum expired expiry shortage low",
      sensitivity: "internal", volatile: true,
      scopeBranchId: (isCashier || adminBranch) ? user.branchId : null,
      updatedAt: iso(batches.map((b) => b.createdAt)
        .sort((a, b) => b.getTime() - a.getTime())[0]),
    });
  }

  /* ---- مبيعات اليوم لكل فرع في النطاق + هامش الفترة للإدارة ---- */
  if (!isFactory && !customerPresent) {
    const allowedShops = adminBranch ? shops.filter((b) => b.id === adminBranch)
      : isCashier ? shops.filter((b) => b.id === user.branchId) : shops;
    for (const b of allowedShops) {
      const [t, y, ret] = await Promise.all([
        db.sale.aggregate({ where: { branchId: b.id, createdAt: { gte: today, lt: tomorrow } },
          _sum: { totalPiasters: true }, _count: true, _max: { createdAt: true } }),
        db.sale.aggregate({ where: { branchId: b.id, createdAt: { gte: yesterday, lt: today } },
          _sum: { totalPiasters: true }, _max: { createdAt: true } }),
        db.saleReturn.aggregate({ where: { branchId: b.id, createdAt: { gte: today, lt: tomorrow } },
          _sum: { totalPiasters: true }, _count: true, _max: { createdAt: true } }),
      ]);
      docs.push({
        id: `branch-day:${b.id}`, kind: "branch-day", title: `بيع ${stored(b.name)} النهاردة`,
        sourceAr: `مبيعات اليوم — ${stored(b.name)}`, sourceEn: `Today's sales — ${stored(b.name)}`,
        factAr: `${stored(b.name)} باع النهاردة لحد دلوقتي ${money(t._sum.totalPiasters ?? 0)} في ${ragNum(t._count, "ar")} فاتورة، وامبارح باع ${money(y._sum.totalPiasters ?? 0)}${ret._count ? `، ومرتجعات النهاردة ${money(ret._sum.totalPiasters ?? 0)} في ${ragNum(ret._count, "ar")} مرتجع` : ""}.`,
        factEn: `${stored(b.name)} sold ${moneyEn(t._sum.totalPiasters ?? 0)} so far today in ${t._count} invoices; yesterday ${moneyEn(y._sum.totalPiasters ?? 0)}${ret._count ? `; today's returns are ${moneyEn(ret._sum.totalPiasters ?? 0)} in ${ret._count} returns` : ""}.`,
        searchText: `مبيعات بيعنا باع ايراد فواتير امبارح النهاردة مرتجعات sales revenue invoices yesterday returns ${b.name}`,
        sensitivity: "internal", scopeBranchId: b.id,
        disambiguatorAr: stored(b.name), disambiguatorEn: stored(b.name),
        volatile: true,
        updatedAt: iso([t._max.createdAt, ret._max.createdAt, y._max.createdAt]
          .filter(Boolean).sort((a, b2) => String(b2).localeCompare(String(a)))[0] as Date | undefined),
      });
    }
  }
  if (privileged && !customerPresent) {
    const scope = adminBranch ? { branchId: adminBranch } : {};
    const [salesAgg, expAgg] = await Promise.all([
      db.sale.aggregate({ where: { createdAt: { gte: periodStart, lt: tomorrow }, ...scope },
        _sum: { totalPiasters: true, costPiasters: true }, _max: { createdAt: true } }),
      db.expense.aggregate({ where: { createdAt: { gte: periodStart, lt: tomorrow }, ...scope },
        _sum: { amountPiasters: true }, _count: true, _max: { createdAt: true } }),
    ]);
    const sales = salesAgg._sum.totalPiasters ?? 0;
    const cost = salesAgg._sum.costPiasters ?? 0;
    const expenses = expAgg._sum.amountPiasters ?? 0;
    const marginPct = sales ? ((sales - cost) / sales) * 100 : 0;
    // صافي حقيقي من قيود P&L للمالك/المدير العام بس — مدير مربوط
    // بفرع بياخد هامش فرعه باسمه، مش صافي عام متسرب ولا رقم ناقص
    // متسمي صافي (مرتبات/هالك/توصيل/تورت/مرتجعات/ولاء/فرق درج).
    let net: number | null = null;
    if (!adminBranch) {
      const rows = await db.journalLine.groupBy({ by: ["account"],
        where: { entry: { createdAt: { gte: periodStart, lt: tomorrow } } },
        _sum: { debitPiasters: true, creditPiasters: true } });
      net = 0;
      for (const r of rows) {
        const debit = r._sum.debitPiasters ?? 0, credit = r._sum.creditPiasters ?? 0;
        if (r.account.startsWith("٤")) net += credit - debit;
        else if (r.account.startsWith("٥")) net -= debit - credit;
      }
    }
    docs.push({
      id: "margin:period", kind: "margin", title: "هامش وصافي آخر ٢٥ يوم",
      sourceAr: adminBranch ? `هامش الفترة — ${branchName(adminBranch)}` : "هامش الفترة — كل الفروع",
      sourceEn: adminBranch ? `Period margin — ${branchName(adminBranch)}` : "Period margin — all branches",
      factAr: net !== null
        ? `هامش آخر ٢٥ يوم ${ragNum(marginPct, "ar", 1)}٪ على مبيعات ${money(sales)} وتكلفة بضاعة ${money(cost)}، والصافي الحقيقي من القيود (مرتبات وهالك وتوصيل وتورت ومرتجعات وولاء وفرق درج ومصروفات ${money(expenses)}) هو ${money(net)}. عربون التورت التزام مش إيراد لحد التسليم.`
        : `هامش فرعك آخر ٢٥ يوم ${ragNum(marginPct, "ar", 1)}٪ على مبيعات ${money(sales)} وتكلفة بضاعة ${money(cost)} ومصروفات فرع ${money(expenses)} — الصافي العام مش محسوب لحساب مربوط بفرع.`,
      factEn: net !== null
        ? `Margin for the last 25 days is ${marginPct.toFixed(1)}% on sales of ${moneyEn(sales)} and goods cost ${moneyEn(cost)}; true net from journal P&L (payroll, waste, delivery, cakes, returns, loyalty, drawer variance, expenses ${moneyEn(expenses)}) is ${moneyEn(net)}. Cake deposits are a liability, not revenue, until delivery.`
        : `Your branch margin for the last 25 days is ${marginPct.toFixed(1)}% on sales of ${moneyEn(sales)}, goods cost ${moneyEn(cost)}, branch expenses ${moneyEn(expenses)}; global net is not computed for a branch-bound account.`,
      searchText: "هامش صافي ربح مكسب مبيعات فتره شهر تكلفه مصروفات margin net profit sales period expenses",
      sensitivity: "money", volatile: true,
      scopeBranchId: adminBranch,
      updatedAt: iso([salesAgg._max.createdAt, expAgg._max.createdAt]
        .filter(Boolean).sort((a, b) => String(b).localeCompare(String(a)))[0] as Date | undefined),
    });
    aggDoc({
      id: "expense-summary:period", kind: "expense-summary", title: "المصروفات كلها",
      sourceAr: "المصروفات — إجمالي الفترة", sourceEn: "Expenses — period total",
      factAr: `مصروفات آخر ٢٥ يوم في نطاقك ${money(expenses)} في ${ragNum(expAgg._count, "ar")} مصروف.`,
      factEn: `Expenses in the last 25 days in your scope are ${moneyEn(expenses)} across ${expAgg._count} expenses.`,
      searchText: "مصروفات مصاريف اجمالي مجموع كلهم فتره expenses spending total sum period",
      sensitivity: "money", volatile: true, scopeBranchId: adminBranch,
      updatedAt: iso(expAgg._max.createdAt),
    });
    const expensesRows = await db.expense.findMany({
      where: adminBranch ? { branchId: adminBranch } : {},
      select: { id: true, category: true, amountPiasters: true, note: true,
        createdAt: true, branchId: true, branch: { select: { name: true } } },
      orderBy: { createdAt: "desc" }, take: CAPS.expenses + 1,
    });
    markCap(expensesRows, CAPS.expenses);
    for (const e of expensesRows) {
      docs.push({
        id: `expense:${e.id}`, kind: "expense", title: `مصروف ${stored(e.category)}`,
        sourceAr: `المصروفات — ${e.branch ? stored(e.branch.name) : "عام"}`,
        sourceEn: `Expenses — ${e.branch ? stored(e.branch.name) : "general"}`,
        factAr: `مصروف ${stored(e.category)} بـ${money(e.amountPiasters)}${e.branch ? ` في ${stored(e.branch.name)}` : ""} بتاريخ ${dayLabel(e.createdAt, "ar")}${e.note ? `، وملحوظته ${quote(e.note)}` : ""}.`,
        factEn: `Expense ${stored(e.category)} of ${moneyEn(e.amountPiasters)}${e.branch ? ` at ${stored(e.branch.name)}` : ""}, dated ${dayLabel(e.createdAt, "en")}${e.note ? `, note ${quote(e.note)}` : ""}.`,
        searchText: `مصروفات مصاريف expense expenses spending ${e.category} ${e.note ?? ""} ${e.branch?.name ?? ""}`,
        sensitivity: "money", volatile: true, updatedAt: iso(e.createdAt),
        scopeBranchId: e.branchId,
        disambiguatorAr: e.branch ? stored(e.branch.name) : "عام",
        disambiguatorEn: e.branch ? stored(e.branch.name) : "general",
      });
    }
  }

  /* ---- الإنتاج ---- */
  if (!isCashier && !customerPresent) {
    const production = await db.productionBatch.findMany({
      where: adminBranch ? { branchId: adminBranch } : {},
      select: { id: true, code: true, batchCount: true, expectedQtyMilli: true,
        actualQtyMilli: true, wasteQtyMilli: true, wasteReason: true,
        totalCostPiasters: true, unitCostPiasters: true, status: true,
        branchId: true, createdAt: true, productId: true, recipeId: true,
        product: { select: { name: true, sellBy: true } } },
      orderBy: { createdAt: "desc" }, take: CAPS.production + 1,
    });
    markCap(production, CAPS.production);
    for (const p of production) {
      docs.push({
        id: `production:${p.id}`, kind: "production",
        title: `إنتاج ${stored(p.product.name)} ${p.code}`,
        sourceAr: `الإنتاج — ${p.code}`, sourceEn: `Production — ${p.code}`,
        factAr: `تشغيلة إنتاج ${p.code}: ${ragNum(p.batchCount, "ar")} تشغيلة ${stored(p.product.name)}، المتوقع ${ragQty(p.expectedQtyMilli, p.product.sellBy, "ar")} والفعلي ${ragQty(p.actualQtyMilli, p.product.sellBy, "ar")} والهالك ${ragQty(p.wasteQtyMilli, p.product.sellBy, "ar")}${p.wasteReason ? ` بسبب ${quote(p.wasteReason)}` : ""}، وتكلفة الوحدة الفعلية ${money(p.unitCostPiasters)} وإجمالي تكلفة التشغيلة ${money(p.totalCostPiasters)}.`,
        factEn: `Production ${p.code}: ${p.batchCount} batches of ${stored(p.product.name)}, expected ${ragQty(p.expectedQtyMilli, p.product.sellBy, "en")}, actual ${ragQty(p.actualQtyMilli, p.product.sellBy, "en")}, waste ${ragQty(p.wasteQtyMilli, p.product.sellBy, "en")}${p.wasteReason ? ` because ${quote(p.wasteReason)}` : ""}, actual unit cost ${moneyEn(p.unitCostPiasters)}, total batch cost ${moneyEn(p.totalCostPiasters)}.`,
        searchText: `انتاج تشغيله تشغيلات فعلي متوقع هالك تكلفه وحده production batch batches actual waste unit cost ${p.code} ${p.product.name} ${p.wasteReason ?? ""}`,
        sensitivity: "cost", volatile: true, updatedAt: iso(p.createdAt),
        scopeBranchId: p.branchId, branchScopeExemptRoles: ["FACTORY", "OWNER"],
        links: [{ toId: `product:${p.productId}`, kind: "produces-product" as const },
          { toId: `recipe:${p.recipeId}`, kind: "from-recipe" as const }],
        disambiguatorAr: p.code, disambiguatorEn: p.code,
      });
    }
    aggDoc({
      id: "production-summary:recent", kind: "production-summary", title: "الإنتاج كله",
      sourceAr: "الإنتاج — إجمالي الأحدث", sourceEn: "Production — recent total",
      factAr: `أحدث تشغيلات الإنتاج في نطاقك ${ragNum(production.length, "ar")} سجل، مجموع تشغيلاتها ${ragNum(production.reduce((a, x) => a + x.batchCount, 0), "ar")} وتكلفتها ${money(production.reduce((a, x) => a + x.totalCostPiasters, 0))}.`,
      factEn: `The ${production.length} most recent production records in your scope cover ${production.reduce((a, x) => a + x.batchCount, 0)} batches costing ${moneyEn(production.reduce((a, x) => a + x.totalCostPiasters, 0))} in total.`,
      searchText: "انتاج تشغيلات اجمالي مجموع كلهم production batches total sum",
      sensitivity: "cost", volatile: true, scopeBranchId: adminBranch,
      updatedAt: iso(production[0]?.createdAt),
    });
  }

  /* ---- ورديات ومعلقات وتوصيل ---- */
  if (!customerPresent) {
    const shiftWhere = { ...(branchScope ? { branchId: branchScope } : {}),
      ...(privileged ? {} : { userId: user.id }) };
    const [shifts, openShifts] = await Promise.all([
      db.shift.findMany({
        where: shiftWhere,
        select: { id: true, status: true, openedAt: true, closedAt: true,
          branchId: true, userId: true, countedCashPiasters: true, variancePiasters: true,
          branch: { select: { name: true } }, user: { select: { name: true } } },
        orderBy: { openedAt: "desc" }, take: CAPS.shifts + 1,
      }),
      db.shift.count({ where: { ...shiftWhere, status: "OPEN" } }),
    ]);
    markCap(shifts, CAPS.shifts);
    for (const x of shifts) {
      docs.push({
        id: `shift:${x.id}`, kind: "shift",
        title: `وردية ${stored(x.user.name)} في ${stored(x.branch.name)}`,
        sourceAr: `الورديات — ${stored(x.branch.name)}`,
        sourceEn: `Shifts — ${stored(x.branch.name)}`,
        factAr: `وردية ${stored(x.user.name)} في ${stored(x.branch.name)} اتفتحت ${dayLabel(x.openedAt, "ar")} و${x.status === "OPEN" ? "لسه مفتوحة" : "مقفولة"}${x.status === "CLOSED" && x.countedCashPiasters !== null ? `، والمعدود ${money(x.countedCashPiasters)} والفرق ${money(x.variancePiasters ?? 0)}` : ""}.`,
        factEn: `${stored(x.user.name)}'s shift at ${stored(x.branch.name)}, opened ${dayLabel(x.openedAt, "en")}, is ${x.status === "OPEN" ? "still open" : "closed"}${x.status === "CLOSED" && x.countedCashPiasters !== null ? `, counted ${moneyEn(x.countedCashPiasters)}, variance ${moneyEn(x.variancePiasters ?? 0)}` : ""}.`,
        searchText: `ورديه ورديات قفل عد مفتوحه مقفوله shift shifts close count open closed ${x.user.name} ${x.branch.name}`,
        sensitivity: "internal", volatile: true,
        scopeBranchId: x.branchId, ownerUserId: x.userId,
        disambiguatorAr: stored(x.branch.name), disambiguatorEn: stored(x.branch.name),
        updatedAt: iso(x.closedAt ?? x.openedAt),
      });
    }
    aggDoc({
      id: "shift-summary:open", kind: "shift-summary", title: "الورديات كلها",
      sourceAr: "الورديات — إجمالي المفتوح", sourceEn: "Shifts — open total",
      factAr: `الورديات المفتوحة في نطاقك ${ragNum(openShifts, "ar")} وردية.`,
      factEn: `There are ${openShifts} open shifts in your scope.`,
      searchText: "ورديات اجمالي مجموع كلهم مفتوحه ما قفلش shifts total sum open not closed",
      sensitivity: "internal", volatile: true, scopeBranchId: branchScope,
      branchScopeExemptRoles: ["FACTORY", "OWNER"],
      updatedAt: iso(shifts[0]?.closedAt ?? shifts[0]?.openedAt),
    });
    if (!isFactory) {
      const heldWhere = { status: "HELD",
        ...(branchScope ? { branchId: branchScope } : {}),
        ...(isCashier ? { userId: user.id } : {}) };
      const deliveryWhere = branchScope ? { branchId: branchScope } : {};
      const [held, heldCount, delivery, deliveryAgg] = await Promise.all([
        db.heldInvoice.findMany({
          where: heldWhere,
          select: { id: true, code: true, label: true, branchId: true,
            userId: true, discountBps: true, createdAt: true },
          orderBy: { createdAt: "desc" }, take: CAPS.held + 1,
        }),
        db.heldInvoice.count({ where: heldWhere }),
        db.deliveryOrder.findMany({
          where: deliveryWhere,
          select: { id: true, code: true, customerName: true, phone: true,
            address: true, branchId: true, status: true,
            subtotalPiasters: true, deliveryFeePiasters: true,
            totalPiasters: true, prepaidPiasters: true, paidPiasters: true,
            shortPiasters: true, createdAt: true, updatedAt: true,
            branch: { select: { name: true } } },
          orderBy: { createdAt: "desc" }, take: CAPS.delivery + 1,
        }),
        db.deliveryOrder.aggregate({
          where: { ...deliveryWhere,
            status: { in: ["NEW", "PREPARING", "OUT_FOR_DELIVERY"] } },
          _count: true, _sum: { totalPiasters: true, paidPiasters: true,
            shortPiasters: true }, _max: { updatedAt: true } }),
      ]);
      markCap(held, CAPS.held); markCap(delivery, CAPS.delivery);
      for (const h of held) {
        docs.push({
          id: `held:${h.id}`, kind: "held", title: `فاتورة معلقة ${stored(h.label)}`,
          sourceAr: `الفواتير المعلقة — ${branchName(h.branchId)}`,
          sourceEn: `Held invoices — ${branchName(h.branchId)}`,
          factAr: `فاتورة معلقة ${h.code} باسم ${quote(h.label)} في ${branchName(h.branchId)} من ${dayLabel(h.createdAt, "ar")}${h.discountBps ? `، وخصمها ${ragBps(h.discountBps, "ar")}` : "، من غير خصم"}.`,
          factEn: `Held invoice ${h.code} labelled ${quote(h.label)} at ${branchName(h.branchId)}, held since ${dayLabel(h.createdAt, "en")}${h.discountBps ? `, discount ${ragBps(h.discountBps, "en")}` : ", no discount"}.`,
          searchText: `معلقه معلقات فاتوره فواتير held invoice invoices ${h.code} ${h.label}`,
          sensitivity: "internal", scopeBranchId: h.branchId,
          ownerUserId: h.userId,
          disambiguatorAr: h.code, disambiguatorEn: h.code,
          volatile: true, updatedAt: iso(h.createdAt),
        });
      }
      aggDoc({
        id: "held-summary:all", kind: "held-summary", title: "المعلقات كلها",
        sourceAr: "الفواتير المعلقة — إجمالي", sourceEn: "Held invoices — total",
        factAr: `الفواتير المعلقة في نطاقك ${ragNum(heldCount, "ar")} فاتورة.`,
        factEn: `There are ${heldCount} held invoices in your scope.`,
        searchText: "معلقات فواتير اجمالي مجموع كلهم held invoices total sum",
        sensitivity: "internal", volatile: true, scopeBranchId: branchScope,
        updatedAt: iso(held[0]?.createdAt),
      });
      for (const d of delivery) {
        const remaining = d.totalPiasters - d.paidPiasters;
        const moneyAr = `إجماليه ${money(d.totalPiasters)} (أصناف ${money(d.subtotalPiasters)} ورسوم توصيل ${money(d.deliveryFeePiasters)})، المقدم ${money(d.prepaidPiasters)} والمدفوع ${money(d.paidPiasters)}${d.shortPiasters > 0 ? ` والناقص المستحق ${money(d.shortPiasters)}` : remaining > 0 ? ` والباقي عند الاستلام ${money(remaining)}` : remaining < 0 ? ` وفيه زيادة مدفوعة ${money(-remaining)}` : " ومفيش باقي"}`;
        const moneyEn2 = `total ${moneyEn(d.totalPiasters)} (items ${moneyEn(d.subtotalPiasters)} plus delivery fee ${moneyEn(d.deliveryFeePiasters)}), prepaid ${moneyEn(d.prepaidPiasters)}, paid ${moneyEn(d.paidPiasters)}${d.shortPiasters > 0 ? `, short amount due ${moneyEn(d.shortPiasters)}` : remaining > 0 ? `, remaining on delivery ${moneyEn(remaining)}` : remaining < 0 ? `, overpaid by ${moneyEn(-remaining)}` : ", nothing remaining"}`;
        docs.push({
          id: `delivery:${d.id}`, kind: "delivery",
          title: `توصيل ${d.code} لـ${stored(d.customerName)}`,
          sourceAr: `التوصيل — ${stored(d.branch.name)}`,
          sourceEn: `Delivery — ${stored(d.branch.name)}`,
          factAr: `طلب توصيل ${d.code} لـ${stored(d.customerName)} (${d.phone}) على ${quote(d.address)} من ${stored(d.branch.name)}، حالته ${st(d.status)} و${moneyAr}.`,
          factEn: `Delivery order ${d.code} for ${stored(d.customerName)} (${d.phone}) at ${quote(d.address)} from ${stored(d.branch.name)}, status ${d.status}, ${moneyEn2}.`,
          searchText: `توصيل توصيلات دليفري طلب طلبات عنوان مقدم باقي delivery deliveries order orders address prepaid balance ${d.code} ${d.customerName} ${d.phone} ${d.address}`,
          sensitivity: "personal", scopeBranchId: d.branchId,
          disambiguatorAr: d.code, disambiguatorEn: d.code,
          volatile: true, updatedAt: iso(d.updatedAt),
        });
      }
      aggDoc({
        id: "delivery-summary:open", kind: "delivery-summary", title: "التوصيلات المفتوحة كلها",
        sourceAr: "التوصيل — إجمالي المفتوح", sourceEn: "Delivery — open total",
        factAr: `طلبات التوصيل المفتوحة في نطاقك ${ragNum(deliveryAgg._count, "ar")} طلب، إجماليها ${money(deliveryAgg._sum.totalPiasters ?? 0)} والمدفوع منها ${money(deliveryAgg._sum.paidPiasters ?? 0)}${(deliveryAgg._sum.shortPiasters ?? 0) > 0 ? ` والناقص المستحق ${money(deliveryAgg._sum.shortPiasters ?? 0)}` : ""}.`,
        factEn: `There are ${deliveryAgg._count} open delivery orders in your scope, totalling ${moneyEn(deliveryAgg._sum.totalPiasters ?? 0)}, with ${moneyEn(deliveryAgg._sum.paidPiasters ?? 0)} paid${(deliveryAgg._sum.shortPiasters ?? 0) > 0 ? ` and ${moneyEn(deliveryAgg._sum.shortPiasters ?? 0)} short and due` : ""}.`,
        searchText: "توصيلات توصيل طلبات اجمالي مجموع كلهم مفتوحه deliveries delivery orders total sum open",
        sensitivity: "personal", volatile: true, scopeBranchId: branchScope,
        updatedAt: iso(deliveryAgg._max.updatedAt),
      });
    }
  }

  /* ---- مرتبات وETA وتدقيق: إدارة بس، والتدقيق العام مش لمدير مربوط ---- */
  if (privileged && !customerPresent) {
    const periodKey = cairoPeriodKey(now);
    const empScope = adminBranch ? { branchId: adminBranch } : {};
    const etaWhere = adminBranch ? { branchId: adminBranch } : {};
    const [employees, eta, etaCounts, audit] = await Promise.all([
      db.employee.findMany({
        where: empScope,
        select: { id: true, code: true, name: true, role: true, phone: true,
          monthlyPiasters: true, restWeekday: true, active: true,
          branchId: true, createdAt: true,
          branch: { select: { name: true } } },
        orderBy: { createdAt: "asc" }, take: CAPS.employees + 1,
      }),
      db.etaDocument.findMany({
        where: etaWhere,
        select: { id: true, code: true, kind: true, status: true,
          totalPiasters: true, branchId: true, createdAt: true,
          updatedAt: true, lastError: true },
        orderBy: { createdAt: "desc" }, take: CAPS.eta + 1,
      }),
      db.etaDocument.groupBy({ by: ["status"], where: etaWhere, _count: true }),
      // سجل التدقيق من غير عمود فرع: للمالك/المدير العام بس — مدير
      // مربوط بفرع ما يوصلهوش دفتر كل الفروع من باب السؤال.
      adminBranch ? Promise.resolve([])
        : db.auditEvent.findMany({
            select: { id: true, seq: true, action: true, entity: true,
              summary: true, createdAt: true },
            orderBy: { seq: "desc" }, take: CAPS.audit + 1,
          }),
    ]);
    markCap(employees, CAPS.employees); markCap(eta, CAPS.eta);
    markCap(audit, CAPS.audit);
    // نفس حساب شاشة المرتبات بالحرف: حضور وسلف مرحلة وصافي ومستحق،
    // مش مرتب شهري متسمي مستحق.
    const todayKey = now.toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
    const rows = await payrollRows(employees.map((e) => ({
      id: e.id, name: e.name, role: e.role, branchId: e.branchId,
      branchName: e.branch?.name ?? null, monthlyPiasters: e.monthlyPiasters,
      restWeekday: e.restWeekday, active: e.active, phone: e.phone,
    })), periodKey, todayKey, todayKey);
    const rowOf = new Map(rows.map((r) => [r.id, r]));
    for (const e of employees) {
      const r = rowOf.get(e.id);
      const gross = r?.grossPiasters ?? 0;
      const advances = r?.advancesPiasters ?? 0;
      const net = r?.netPiasters ?? 0;
      const paid = r?.paidPiasters ?? 0;
      const due = Math.max(0, net - paid);
      docs.push({
        id: `payroll:${e.id}`, kind: "payroll", title: `مرتب ${stored(e.name)}`,
        sourceAr: `المرتبات — ${e.branch ? stored(e.branch.name) : "عام"}`,
        sourceEn: `Payroll — ${e.branch ? stored(e.branch.name) : "general"}`,
        factAr: `${stored(e.name)} (${stored(e.role)}${e.branch ? ` في ${stored(e.branch.name)}` : ""}) مرتبه الشهري الأساسي ${money(e.monthlyPiasters)}، ومستحقه الإجمالي الفترة دي من الحضور ${money(gross)}، والسلف بمرحلها ${money(advances)} فالصافي ${money(net)}، واتصرف له ${money(paid)} والباقي المستحق ${money(due)}${e.active ? "" : "، وخدمته منتهية"}.`,
        factEn: `${stored(e.name)} (${stored(e.role)}${e.branch ? ` at ${stored(e.branch.name)}` : ""}) has a base monthly salary of ${moneyEn(e.monthlyPiasters)}; gross earned this period from attendance is ${moneyEn(gross)}, advances including carried-forward are ${moneyEn(advances)}, so net is ${moneyEn(net)}, paid ${moneyEn(paid)}, and ${moneyEn(due)} remains due${e.active ? "" : "; employment has ended"}.`,
        searchText: `مرتب مرتبات راتب موظف موظفين سلفه صرف مستحق صافي salary salaries payroll employee employees advance due net ${e.code} ${e.name} ${e.role}`,
        sensitivity: "money", volatile: true, updatedAt: iso(e.createdAt),
        scopeBranchId: e.branchId,
        disambiguatorAr: `${stored(e.role)} ${e.code}`,
        disambiguatorEn: `${stored(e.role)} ${e.code}`,
      });
    }
    aggDoc({
      id: "payroll-total:period", kind: "payroll-total", title: "المرتبات كلها",
      sourceAr: "المرتبات — إجمالي الفترة", sourceEn: "Payroll — period total",
      factAr: `مرتبات الفترة في نطاقك${employees.length >= CAPS.employees ? " من اللي اتبحث" : ""}: إجمالي مستحق ${money(rows.reduce((a, r) => a + r.grossPiasters, 0))}، صافي بعد السلف ${money(rows.reduce((a, r) => a + r.netPiasters, 0))}، اتصرف ${money(rows.reduce((a, r) => a + r.paidPiasters, 0))}، والباقي المستحق ${money(rows.reduce((a, r) => a + Math.max(0, r.netPiasters - r.paidPiasters), 0))} لـ${ragNum(rows.length, "ar")} موظف${employees.length >= CAPS.employees ? " — عينة عند حد السجلات، مش إجمالي كل الموظفين" : ""}.`,
      factEn: `Payroll this period in your scope${employees.length >= CAPS.employees ? " among those searched" : ""}: gross earned ${moneyEn(rows.reduce((a, r) => a + r.grossPiasters, 0))}, net after advances ${moneyEn(rows.reduce((a, r) => a + r.netPiasters, 0))}, paid ${moneyEn(rows.reduce((a, r) => a + r.paidPiasters, 0))}, and ${moneyEn(rows.reduce((a, r) => a + Math.max(0, r.netPiasters - r.paidPiasters), 0))} still due across ${rows.length} employees${employees.length >= CAPS.employees ? " — a sample at the record limit, not all employees" : ""}.`,
      searchText: "مرتبات موظفين اجمالي مجموع كلهم مستحق صافي salaries payroll employees total sum due net",
      sensitivity: "money", volatile: true, scopeBranchId: adminBranch,
    });
    for (const d of eta) {
      docs.push({
        id: `eta:${d.id}`, kind: "eta", title: `مستند ETA ${d.code}`,
        sourceAr: "الفاتورة الإلكترونية ETA", sourceEn: "ETA e-invoicing",
        factAr: `مستند ETA ${d.code} (${d.kind}) حالته ${st(d.status)} وإجماليه ${money(d.totalPiasters)}${d.lastError ? `، وآخر خطأ ${quote(d.lastError)}` : ""}.`,
        factEn: `ETA document ${d.code} (${d.kind}) status ${d.status}, total ${moneyEn(d.totalPiasters)}${d.lastError ? `, last error ${quote(d.lastError)}` : ""}.`,
        searchText: `eta فاتوره فواتير الكترونيه ضريبه مستند مستندات e-invoice tax document documents ${d.code}`,
        sensitivity: "money", volatile: true, updatedAt: iso(d.updatedAt),
        scopeBranchId: d.branchId,
        disambiguatorAr: d.code, disambiguatorEn: d.code,
      });
    }
    aggDoc({
      id: "eta-summary:all", kind: "eta-summary", title: "مستندات ETA كلها",
      sourceAr: "الفاتورة الإلكترونية ETA — إجمالي", sourceEn: "ETA e-invoicing — total",
      factAr: `مستندات ETA في نطاقك: في الطابور ${ragNum(etaCounts.find((x) => x.status === "QUEUED")?._count ?? 0, "ar")}، فشل ${ragNum(etaCounts.find((x) => x.status === "FAILED")?._count ?? 0, "ar")}، واتبعت ${ragNum(etaCounts.find((x) => x.status === "SUBMITTED")?._count ?? 0, "ar")}.`,
      factEn: `ETA documents in your scope: ${etaCounts.find((x) => x.status === "QUEUED")?._count ?? 0} queued, ${etaCounts.find((x) => x.status === "FAILED")?._count ?? 0} failed, and ${etaCounts.find((x) => x.status === "SUBMITTED")?._count ?? 0} submitted.`,
      searchText: "eta فواتير الكترونيه اجمالي مجموع مستندات e-invoice tax documents total sum",
      sensitivity: "money", volatile: true, scopeBranchId: adminBranch,
      updatedAt: iso(eta[0]?.updatedAt),
    });
    for (const a of audit) {
      docs.push({
        id: `audit:${a.id}`, kind: "audit", title: `تدقيق ${a.seq} ${a.action}`,
        sourceAr: "سجل التدقيق", sourceEn: "Audit log",
        factAr: `حدث تدقيق رقم ${ragNum(a.seq, "ar")} (${a.action} على ${a.entity}): ${quote(a.summary)}`,
        factEn: `Audit event ${a.seq} (${a.action} on ${a.entity}): ${quote(a.summary)}`,
        searchText: `تدقيق سجل تعديل audit log history ${a.action} ${a.entity} ${a.summary}`,
        sensitivity: "money", volatile: true, updatedAt: iso(a.createdAt),
        disambiguatorAr: String(a.seq), disambiguatorEn: String(a.seq),
      });
    }
    if (!adminBranch && audit.length) aggDoc({
      id: "audit-summary:latest", kind: "audit-summary", title: "سجل التدقيق كله",
      sourceAr: "سجل التدقيق — أحدث", sourceEn: "Audit log — latest",
      factAr: `أحدث حدث تدقيق رقمه ${ragNum(audit[0].seq, "ar")} (${audit[0].action} على ${audit[0].entity}): ${quote(audit[0].summary)}`,
      factEn: `The latest audit event is ${audit[0].seq} (${audit[0].action} on ${audit[0].entity}): ${quote(audit[0].summary)}`,
      searchText: "تدقيق سجل اجمالي مجموع احدث audit log total latest",
      sensitivity: "money", volatile: true, updatedAt: iso(audit[0].createdAt),
    });
  }

  /* ---- خطة القرار المعتمدة وسطورها ونقصها (٩٩): كانت غايبة عن
     «اسأل السيستم» فـ«ليه اتقص؟» مالوش جواب. كاشير/زبون واقف:
     الاستعلام ما بيتنفذش أصلًا. مصنع: تخصيص وقص ونقص ونقد خارج،
     والإيراد/الربح ما بيطلعوش من القاعدة له. مدير مربوط بفرع:
     الخطة عامة بنطاق فرع المصنع فبره نطاقه في الحائط التاني.
     inputsJson خادمي لإعادة الإنتاج — ما بيطلعش هنا ولا في أي DTO. ---- */
  if (!isCashier && !customerPresent) {
    // جلب موجه بالسؤال: تاريخ مذكور يجيب خطته حتى لو أقدم من أحدث ٣
    const qDate = query.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
      .match(/(\d{4}-\d{2}-\d{2})/)?.[1];
    const plans = await db.decisionPlan.findMany({
      where: { status: "APPROVED", ...(qDate ? { planDate: qDate } : {}) },
      orderBy: [{ planDate: "desc" }, { approvedAt: "desc" }],
      take: CAPS.decisionPlans + 1,
      select: { id: true, code: true, planDate: true, scenario: true,
        branchId: true, approvedAt: true, desiredBatches: true,
        committedBatches: true, allocatedBatches: true, cashOutPiasters: true,
        capacitySet: true, cashLimitSet: true, bindingJson: true,
        conflictsJson: true, purchaseSkippedReason: true,
        ...(privileged ? { expectedRevenuePiasters: true,
          expectedProfitPiasters: true } : {}),
        lines: { take: 81, orderBy: { createdAt: "asc" },
          select: { id: true, productId: true, recipeId: true,
            desiredBatches: true, committedBatches: true, allocatedBatches: true,
            cutReasonKind: true, cutReasonIngredientName: true,
            expectedShortageQtyMilli: true, expectedLeftoverQtyMilli: true,
            status: true, product: { select: { name: true, sellBy: true } } } },
        shortfalls: { take: 41, orderBy: { createdAt: "asc" },
          select: { id: true, ingredientId: true, stockQtyMilli: true,
            usedQtyMilli: true, shortfallQtyMilli: true, orderedQtyMilli: true,
            unitCostPiasters: true,
            ingredient: { select: { name: true, baseUnit: true } } } },
        purchases: { take: 21, select: { id: true, code: true, status: true,
          lines: { select: { ingredientId: true } } } },
        transfers: { take: 21, select: { id: true, code: true, status: true,
          lines: { select: { productId: true } } } },
      },
    }) as unknown as {
      id: string; code: string; planDate: string; scenario: string;
      branchId: string | null; approvedAt: Date; desiredBatches: number;
      committedBatches: number; allocatedBatches: number; cashOutPiasters: number;
      capacitySet: boolean; cashLimitSet: boolean; bindingJson: string | null;
      conflictsJson: string | null; purchaseSkippedReason: string | null;
      expectedRevenuePiasters?: number | null; expectedProfitPiasters?: number | null;
      lines: { id: string; productId: string; recipeId: string | null;
        desiredBatches: number; committedBatches: number; allocatedBatches: number;
        cutReasonKind: string | null; cutReasonIngredientName: string | null;
        expectedShortageQtyMilli: number; expectedLeftoverQtyMilli: number;
        status: string; product: { name: string; sellBy: string } }[];
      shortfalls: { id: string; ingredientId: string; stockQtyMilli: number;
        usedQtyMilli: number; shortfallQtyMilli: number; orderedQtyMilli: number;
        unitCostPiasters: number; ingredient: { name: string; baseUnit: string } }[];
      purchases: { id: string; code: string; status: string;
        lines: { ingredientId: string }[] }[];
      transfers: { id: string; code: string; status: string;
        lines: { productId: string }[] }[];
    }[];
    markCap(plans, CAPS.decisionPlans);
    for (const pl of plans) {
      markCap(pl.lines, 80); markCap(pl.shortfalls, 40);
      markCap(pl.purchases, 20); markCap(pl.transfers, 20);
    }
    const scenarioAr: Record<string, string> = { balanced: "متوازن",
      margin: "هامش", "service-cash": "خدمة وسيولة", owner: "أوزان المالك" };
    const cutAr = (kind: string | null, ing: string | null) =>
      kind === "ingredient" ? `خامة ${stored(ing ?? "")} خلصت`
      : kind === "capacity" ? "طاقة المصنع خلصت"
      : kind === "cash" ? "حد السيولة خلص"
      : kind === "negative-value" ? "قيمتها الموزونة سالبة"
      : kind === "resource" ? `مورد ${stored(ing ?? "")} خلص` : null;
    const cutEn = (kind: string | null, ing: string | null) =>
      kind === "ingredient" ? `ingredient ${stored(ing ?? "")} ran out`
      : kind === "capacity" ? "factory capacity ran out"
      : kind === "cash" ? "the cash limit ran out"
      : kind === "negative-value" ? "its weighted value is negative" : null;
    const bindingNames = (json: string | null) => {
      try {
        const rows = JSON.parse(json ?? "[]") as
          { kind: string; ingredientName?: string }[];
        return rows.map((r) => r.kind === "ingredient"
          ? stored(r.ingredientName ?? "خامة")
          : r.kind === "capacity" ? "طاقة المصنع" : "حد السيولة");
      } catch { return []; }
    };
    for (const plan of plans) {
      const sensitivity = isFactory ? "cost" as const : "money" as const;
      const scope = { scopeBranchId: plan.branchId,
        branchScopeExemptRoles: ["FACTORY", "OWNER"] };
      const binding = bindingNames(plan.bindingJson);
      const conflicts = bindingNames(plan.conflictsJson);
      const profitAr = privileged && plan.expectedProfitPiasters != null
        ? `، وربح إضافي متوقع ${money(plan.expectedProfitPiasters)}` : "";
      const profitEn = privileged && plan.expectedProfitPiasters != null
        ? `, expected extra profit ${moneyEn(plan.expectedProfitPiasters)}` : "";
      docs.push({
        id: `decision-plan:${plan.id}`, kind: "decision-plan",
        title: `خطة قرار ${plan.planDate} ${scenarioAr[plan.scenario] ?? plan.scenario}`,
        sourceAr: `قرار بكرة — خطة ${plan.code} ليوم ${plan.planDate}`,
        sourceEn: `Tomorrow decision — plan ${plan.code} for ${plan.planDate}`,
        factAr: `خطة قرار ${plan.code} ليوم ${plan.planDate} (سيناريو ${scenarioAr[plan.scenario] ?? plan.scenario}) معتمدة: مخصص ${ragNum(plan.allocatedBatches, "ar")} من مرغوب ${ragNum(plan.desiredBatches, "ar")} تشغيلة (ملتزم ${ragNum(plan.committedBatches, "ar")})، ونقد خارج ${money(plan.cashOutPiasters)}${profitAr}${binding.length ? `، والقيود الملزمة: ${binding.join("، ")}` : "، ومفيش قيود ملزمة"}${conflicts.length ? `، وفيه تعارض ملتزم: ${conflicts.join("، ")}` : ""}${!plan.capacitySet || !plan.cashLimitSet ? `، و${[!plan.capacitySet ? "الطاقة" : "", !plan.cashLimitSet ? "السيولة" : ""].filter(Boolean).join(" و")} غير مضبوطة فغير مقيدة` : ""}${plan.purchaseSkippedReason ? `، ونقص ما اتطلبش: ${quote(plan.purchaseSkippedReason)}` : ""}.`,
        factEn: `Decision plan ${plan.code} for ${plan.planDate} (${plan.scenario} scenario) is approved: ${plan.allocatedBatches} of ${plan.desiredBatches} desired batches allocated (${plan.committedBatches} committed), cash out ${moneyEn(plan.cashOutPiasters)}${profitEn}${binding.length ? `, binding constraints: ${binding.join(", ")}` : ", no binding constraints"}${conflicts.length ? `, committed conflict: ${conflicts.join(", ")}` : ""}${plan.purchaseSkippedReason ? `, shortfall not ordered: ${quote(plan.purchaseSkippedReason)}` : ""}.`,
        searchText: `خطة قرار بكرة اعتماد سيناريو تشغيلات مخصص مرغوب قيود ملزمة قص decision plan tomorrow approved scenario allocated binding ${plan.code} ${plan.planDate} ${plan.scenario}`,
        sensitivity, volatile: true, updatedAt: iso(plan.approvedAt), ...scope,
        links: [
          ...plan.lines.map((l) => ({ toId: `decision-line:${l.id}`,
            kind: "plan-line" as const })),
          ...plan.shortfalls.map((g) => ({ toId: `decision-shortfall:${g.id}`,
            kind: "plan-shortfall" as const })),
          ...plan.purchases.map((p) => ({ toId: `purchase:${p.id}`,
            kind: "ordered-in" as const })),
          ...plan.transfers.map((t) => ({ toId: `transfer:${t.id}`,
            kind: "transferred-in" as const })),
        ],
        disambiguatorAr: plan.code, disambiguatorEn: plan.code,
      });
      for (const l of plan.lines) {
        const cutIngredientId = l.cutReasonIngredientName
          ? ingredientIdByName.get(l.cutReasonIngredientName) : undefined;
        const linePurchases = cutIngredientId
          ? plan.purchases.filter((p) =>
              p.lines.some((x) => x.ingredientId === cutIngredientId)) : [];
        const lineTransfers = plan.transfers.filter((t) =>
          t.lines.some((x) => x.productId === l.productId));
        docs.push({
          id: `decision-line:${l.id}`, kind: "decision-line",
          title: `سطر خطة ${stored(l.product.name)} ${plan.planDate}`,
          sourceAr: `قرار بكرة — سطر ${stored(l.product.name)} في خطة ${plan.code}`,
          sourceEn: `Tomorrow decision — ${stored(l.product.name)} line in plan ${plan.code}`,
          factAr: `${stored(l.product.name)} في خطة ${plan.planDate}: مرغوب ${ragNum(l.desiredBatches, "ar")} وملتزم ${ragNum(l.committedBatches, "ar")} ومخصص ${ragNum(l.allocatedBatches, "ar")} تشغيلة${l.allocatedBatches < l.desiredBatches && cutAr(l.cutReasonKind, l.cutReasonIngredientName) ? `، واتقصت لأن ${cutAr(l.cutReasonKind, l.cutReasonIngredientName)}` : "، من غير قص"}، ونقص متوقع ${ragQty(l.expectedShortageQtyMilli, l.product.sellBy, "ar")} وفائض متوقع ${ragQty(l.expectedLeftoverQtyMilli, l.product.sellBy, "ar")}، وحالة المهمة ${st(l.status) === l.status ? l.status : st(l.status)}.`,
          factEn: `${stored(l.product.name)} in the ${plan.planDate} plan: ${l.desiredBatches} desired, ${l.committedBatches} committed, ${l.allocatedBatches} allocated batches${l.allocatedBatches < l.desiredBatches && cutEn(l.cutReasonKind, l.cutReasonIngredientName) ? `, cut because ${cutEn(l.cutReasonKind, l.cutReasonIngredientName)}` : ", not cut"}, expected shortage ${ragQty(l.expectedShortageQtyMilli, l.product.sellBy, "en")}, expected leftover ${ragQty(l.expectedLeftoverQtyMilli, l.product.sellBy, "en")}, task status ${l.status}.`,
          searchText: `خطة قرار بكرة سطر تشغيلات مخصص مرغوب اتقصت قص سبب القص نقص فائض تتأثر decision line allocated cut shortage ${l.product.name} ${l.cutReasonIngredientName ?? ""} ${plan.planDate}`,
          sensitivity, volatile: true, updatedAt: iso(plan.approvedAt), ...scope,
          links: [{ toId: `decision-plan:${plan.id}`, kind: "plan-of" as const },
            { toId: `product:${l.productId}`, kind: "line-product" as const },
            ...(l.recipeId ? [{ toId: `recipe:${l.recipeId}`,
              kind: "from-recipe" as const }] : []),
            ...(cutIngredientId ? [{ toId: `ingredient:${cutIngredientId}`,
              kind: "cut-by-ingredient" as const }] : []),
            ...linePurchases.map((p) => ({ toId: `purchase:${p.id}`,
              kind: "ordered-in" as const })),
            ...lineTransfers.map((t) => ({ toId: `transfer:${t.id}`,
              kind: "transferred-in" as const }))],
          disambiguatorAr: `${stored(l.product.name)} ${plan.planDate}`,
          disambiguatorEn: `${stored(l.product.name)} ${plan.planDate}`,
        });
      }
      for (const g of plan.shortfalls) {
        const shortPurchases = plan.purchases.filter((p) =>
          p.lines.some((x) => x.ingredientId === g.ingredientId));
        docs.push({
          id: `decision-shortfall:${g.id}`, kind: "decision-shortfall",
          title: `نقص ${stored(g.ingredient.name)} في خطة ${plan.planDate}`,
          sourceAr: `قرار بكرة — نقص ${stored(g.ingredient.name)} في خطة ${plan.code}`,
          sourceEn: `Tomorrow decision — ${stored(g.ingredient.name)} shortfall in plan ${plan.code}`,
          factAr: `نقص ${stored(g.ingredient.name)} للوصول لمرغوب خطة ${plan.planDate}: مخزون المصنع ${ragIngredientQty(g.stockQtyMilli, g.ingredient.baseUnit, "ar")}، وهيتستهلك ${ragIngredientQty(g.usedQtyMilli, g.ingredient.baseUnit, "ar")}، والنقص ${ragIngredientQty(g.shortfallQtyMilli, g.ingredient.baseUnit, "ar")} بتكلفة وحدة ${money(g.unitCostPiasters)}، واللي اتطلب فعلًا صافي ${ragIngredientQty(g.orderedQtyMilli, g.ingredient.baseUnit, "ar")}.`,
          factEn: `${stored(g.ingredient.name)} shortfall to reach the ${plan.planDate} plan's desired batches: factory stock ${ragIngredientQty(g.stockQtyMilli, g.ingredient.baseUnit, "en")}, will use ${ragIngredientQty(g.usedQtyMilli, g.ingredient.baseUnit, "en")}, shortfall ${ragIngredientQty(g.shortfallQtyMilli, g.ingredient.baseUnit, "en")} at unit cost ${moneyEn(g.unitCostPiasters)}, net actually ordered ${ragIngredientQty(g.orderedQtyMilli, g.ingredient.baseUnit, "en")}.`,
          searchText: `خطة قرار بكرة نقص خامة شراء طلب مخزون decision shortfall ingredient purchase ${g.ingredient.name} ${plan.planDate}`,
          sensitivity, volatile: true, updatedAt: iso(plan.approvedAt), ...scope,
          links: [{ toId: `decision-plan:${plan.id}`, kind: "plan-of" as const },
            { toId: `ingredient:${g.ingredientId}`,
              kind: "shortfall-ingredient" as const },
            ...shortPurchases.map((p) => ({ toId: `purchase:${p.id}`,
              kind: "ordered-in" as const }))],
          disambiguatorAr: `${stored(g.ingredient.name)} ${plan.planDate}`,
          disambiguatorEn: `${stored(g.ingredient.name)} ${plan.planDate}`,
        });
      }
    }
  }

  /* حد الهالك من الإعدادات — رقم حي مش ثابت في المساعدة */
  const wasteSetting = await db.setting.findUnique({ where: { key: "wasteLimitBps" } });
  if (wasteSetting && !customerPresent) {
    const bps = Number(wasteSetting.value) || 0;
    docs.push({
      id: "setting:waste-limit", kind: "setting", title: "حد الهالك المسموح",
      sourceAr: "إعدادات السيستم", sourceEn: "System settings",
      factAr: `حد الهالك المسموح في الإعدادات ${ragBps(bps, "ar")}.`,
      factEn: `The configured waste limit is ${ragBps(bps, "en")}.`,
      searchText: "حد هالك مسموح اعدادات waste limit setting",
      sensitivity: "internal", updatedAt: iso(wasteSetting.updatedAt),
    });
  }

  const result = answerRag(docs, query,
    { role: user.role, branchId: user.branchId, userId: user.id, customerPresent },
    { locale, now, truncated,
      branches: shops.map((b) => ({ id: b.id, name: b.name })) });
  return { ...result, corpusSize: docs.length, truncated };
}
