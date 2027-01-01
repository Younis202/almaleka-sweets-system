/**
 * بيانات عرض محاكاة متراكمة — مش بيانات الملكة الحقيقية ولا أسعارها المنشورة.
 *
 * الفرق عن بذرة «أرقام شكلها حلو»: هنا بنشغّل المحل يوم بيوم ٥٦ يوم كامل
 * + النهاردة لحد لحظة التشغيل بتوقيت القاهرة. كل رقم طالع من اللي قبله:
 * شراء خامات ← إنتاج يستهلك FEFO ← تحويل للفروع ← بيع يخصم من تشغيلات
 * حقيقية بسعر×كمية بالظبط ← مرتجع/هالك/صلاحية ← وردية تتقفل على نقدي
 * فواتيرها وعربوناتها ومصروفات درجها ← قيود متوازنة وتدقيق مربوط.
 * مفيش مبيعات في المستقبل، ومفيش تكلفة ثابتة ٦٨٪، ومفيش مخزون بيظهر
 * من العدم. نفس البذرة الحتمية = نفس التاريخ كل مرة (الوقت بس بيتحرك).
 * إعادة الزرع محروسة: من غير --force ما بيمسحش حاجة.
 */
import { makeClient } from "../src/lib/infra/db";
import { hashPin } from "../src/lib/infra/auth";
import { auditHash } from "../src/lib/domain/core";
import {
  ACC, saleJournal, splitSaleJournal, depositJournal, expenseJournal, purchaseJournal,
  wasteJournal, returnJournal, cakeDeliveryJournal, cakeCancelJournal,
  productionJournal, supplierPaymentJournal, payrollAdvanceJournal, payrollPaymentJournal,
  deliveryDispatchJournal, deliveryDeliveredJournal, loyaltyEarnJournal, loyaltyRedeemJournal,
  type JournalEntry,
} from "../src/lib/domain/accounting";
import {
  buildEtaPayload, cairoDateKey, cairoPeriodKey, etaPayloadHash, payrollNet,
  pointsForSpend, pointsValuePiasters, scheduledDaysInMonth, validateEtaDocument,
} from "../src/lib/domain/growth";
import { isDemoSeedBase, parseSeedArgs } from "../scripts/seed-guard.mjs";

// --- فصل الديمو عن الحقيقي: البذرة SQLite محلية موسومة ديمو بس ---
if (process.env.NODE_ENV === "production")
  throw new Error("بذرة العرض ممنوعة في الإنتاج — استعمل scripts/bootstrap-owner.ts");
const seedUrl = process.env.DATABASE_URL ?? "file:./prisma/dev.db";
if (/^postgres(ql)?:\/\//.test(seedUrl))
  throw new Error("بذرة العرض ممنوعة على Postgres نهائيًا — دي قاعدة الإنتاج المركزية");
if (!seedUrl.startsWith("file:"))
  throw new Error("بذرة العرض محتاجة DATABASE_URL بصيغة file: لقاعدة ديمو محلية");
const seedTarget = seedUrl.slice(5).split("?")[0];
// %-encoded targets are refused outright: the guard would judge one name
// while the SQLite adapter might open another.
if (seedTarget.includes("%"))
  throw new Error("هدف الزرع فيه ترميز % — اكتب المسار صريح من غير URL-encoding");
const seedBase = seedTarget.split(/[\\/]/).pop() ?? "";
if (!isDemoSeedBase(seedBase) && process.env.SEED_ALLOW_ANY_SQLITE !== "1")
  throw new Error(`هدف الزرع «${seedBase}» مش باين إنه ديمو — لازم dev/demo/test كلمة كاملة في الاسم وامتداد .db/.sqlite (latest.db وcontest.db مش ديمو) أو SEED_ALLOW_ANY_SQLITE=1 قصدًا`);
console.log(`هدف زرع الديمو: ${seedTarget}`);
const db = makeClient();

/* ---------- عشوائي حتمي بتوزيعات طبيعية ---------- */
let seedState = 20261229;
const arDigits = (v: number) => String(v).replace(/[0-9]/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);
const rnd = () => { seedState = (seedState * 1103515245 + 12345) % 2147483648; return seedState / 2147483648; };
const gauss = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const noise = (sd: number) => clamp(1 + gauss() * sd, 1 - 3 * sd, 1 + 3 * sd);
const pick = <T,>(arr: T[]) => arr[Math.floor(rnd() * arr.length)];
const chance = (p: number) => rnd() < p;
const egp = (v: number) => Math.round(v * 100);
const round5 = (piasters: number) => Math.max(500, Math.round(piasters / 500) * 500);

/* ---------- وقت القاهرة: المحاكاة بتقف عند «دلوقتي» بالظبط ---------- */
const CAIRO = "Africa/Cairo";
const cairoParts = (d: Date) => Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
  timeZone: CAIRO, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short",
}).formatToParts(d).map((p) => [p.type, p.value]));
const cairoOffsetMs = (d: Date) => {
  const p = cairoParts(d);
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(d.getTime() / 60000) * 60000;
};
const NOW = new Date();
const nowParts = cairoParts(NOW);
const nowHour = +nowParts.hour + +nowParts.minute / 60;
const at = (dayOffset: number, hour: number, minute = 0) => {
  const base = new Date(NOW.getTime() + dayOffset * 86400_000);
  const p = cairoParts(base);
  const guess = Date.UTC(+p.year, +p.month - 1, +p.day, Math.floor(hour), minute + Math.round((hour % 1) * 60));
  return new Date(guess - cairoOffsetMs(new Date(guess)));
};
const weekdayOf = (dayOffset: number) =>
  ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(cairoParts(at(dayOffset, 12)).weekday);
const HISTORY_DAYS = 56;
const OPEN_HOUR = 8, CLOSE_HOUR = 23;

type Row = Record<string, unknown>;
const rows = {
  inventoryBatch: [] as Row[], stockMovement: [] as Row[], productionBatch: [] as Row[],
  transfer: [] as Row[], transferLine: [] as Row[], transferLineAllocation: [] as Row[], shift: [] as Row[], sale: [] as Row[],
  saleLine: [] as Row[], salePayment: [] as Row[], saleReturn: [] as Row[], saleReturnLine: [] as Row[], saleReturnAllocation: [] as Row[],
  heldInvoice: [] as Row[], cakeOrder: [] as Row[], expense: [] as Row[], purchase: [] as Row[],
  purchaseLine: [] as Row[], supplierPayment: [] as Row[], workMessage: [] as Row[],
  journalEntry: [] as Row[], journalLine: [] as Row[], auditEvent: [] as Row[],
  syncDeadLetter: [] as Row[],
  attendanceRecord: [] as Row[], payrollAdvance: [] as Row[], payrollPayment: [] as Row[],
  customer: [] as Row[], loyaltyTransaction: [] as Row[],
  deliveryOrder: [] as Row[], deliveryLine: [] as Row[], etaDocument: [] as Row[],
};
let uidSeq = 0;
const uid = (p: string) => `${p}-${++uidSeq}`;
const auditQueue: { actorId: string; action: string; entity: string; entityId: string | null; summary: string; at: Date }[] = [];
const audit = (actorId: string, action: string, entity: string, entityId: string | null, summary: string, when: Date) =>
  auditQueue.push({ actorId, action, entity, entityId, summary, at: when });
let journalSeq = 0;
const journal = (e: JournalEntry, when: Date, actorId: string, sourceId: string | null = null) => {
  const id = `seed-journal-${++journalSeq}`;
  rows.journalEntry.push({ id, source: e.source, sourceId, summary: e.summary, createdById: actorId, createdAt: when });
  for (const l of e.lines) if (l.debitPiasters || l.creditPiasters)
    rows.journalLine.push({ id: uid("jl"), entryId: id, account: l.account, debitPiasters: l.debitPiasters, creditPiasters: l.creditPiasters });
};

async function main() {
  const { force, confirm: confirmArg } = parseSeedArgs(process.argv.slice(2));
  const confirm = confirmArg ?? process.env.SEED_CONFIRM_FORCE;
  if (force && confirm !== seedBase)
    throw new Error(`--force بيمسح كل حاجة في ${seedTarget} — أكّد بـ --confirm-force=${seedBase}`);
  // No .catch(() => null): a missing Setting table / unreadable DB must fail
  // loud here, not read as "unmarked, go ahead".
  const demoSetting = await db.setting.findUnique({ where: { key: "demoData" } });
  if (demoSetting?.value === "0")
    throw new Error("القاعدة موسومة تشغيل حقيقي (demoData=0) — الزرع مرفوض حتى مع --force");
  const existing = (await db.branch.count()) + (await db.user.count());
  if (existing > 0 && demoSetting?.value !== "1")
    throw new Error("القاعدة فيها بيانات ومش موسومة ديمو (demoData=1) — الزرع والمسح مرفوضين حتى مع --force. لو دي ديمو فعلًا امسح الملف وازرع من الصفر.");
  if (existing > 0 && !force) {
    console.log("القاعدة فيها بيانات أصلًا — إعادة الزرع محتاجة --force --confirm-force=" + seedBase + " (بيمسح الكل).");
    return;
  }
  // وسم الديمو من أول لحظة + علامة زرع جارٍ: لو وقع في النص، dev:demo
  // وverify-seed يرفضوا البيانات الناقصة بدل ما يعرضوها كأنها كاملة.
  await db.setting.upsert({ where: { key: "demoData" }, create: { key: "demoData", value: "1" }, update: { value: "1" } });
  await db.setting.upsert({ where: { key: "seedInProgress" }, create: { key: "seedInProgress", value: new Date().toISOString() }, update: { value: new Date().toISOString() } });
  if (force) {
    // ترتيب حذف يحترم FK: التخصيصات والسطور قبل آبائها، والمخزون قبل
    // التشغيلات/المنتجات/الخامات، والتدقيق/الجلسات قبل المستخدمين.
    for (const m of ["etaDocument", "deliveryLine", "deliveryOrder", "loyaltyTransaction", "customer",
      "payrollPayment", "payrollAdvance", "attendanceRecord", "employee",
      "saleReturnAllocation", "saleReturnLine", "saleReturn", "salePayment", "heldInvoice", "workMessage",
      "journalLine", "journalEntry", "syncDeadLetter", "deviceKey", "stepUpGrant", "rateLimit",
      "saleLine", "sale", "stockMovement", "transferLineAllocation", "transferLine", "transfer", "cakeOrder",
      "shift", "expense", "purchaseLine", "purchase", "supplierPayment", "supplier", "inventoryBatch",
      "productionBatch", "recipeLine", "recipe", "product", "category", "ingredient",
      "auditEvent", "session", "user", "branch"] as const)
      await (db as unknown as Record<string, { deleteMany: () => Promise<unknown> }>)[m].deleteMany();
    await db.setting.deleteMany({ where: { key: { notIn: ["demoData", "seedInProgress"] } } });
  }
  const bornAt = at(-HISTORY_DAYS - 30, 10);

  const branches = await Promise.all([
    db.branch.create({ data: { code: "matafi", name: "ميدان المطافي", dailyTargetPiasters: egp(21000), createdAt: bornAt } }),
    db.branch.create({ data: { code: "jarhi", name: "سيراميك الجارحي", dailyTargetPiasters: egp(19000), createdAt: bornAt } }),
    db.branch.create({ data: { code: "abdulalim", name: "مسجد الشيخ عبد العليم", dailyTargetPiasters: egp(15500), createdAt: bornAt } }),
    db.branch.create({ data: { code: "factory", name: "المصنع", kind: "FACTORY", dailyTargetPiasters: 0, createdAt: bornAt } }),
  ]);
  const [matafi, jarhi, abdulalim, factory] = branches;
  const shops = [matafi, jarhi, abdulalim];
  const branchBase: Record<string, number> = { matafi: 20200, jarhi: 18300, abdulalim: 14900 }; // إيراد يوم عادي

  // طاقم حقيقي الشكل: ورديتين لكل فرع + إجازات، مصنع بمسؤول واتنين معاه
  const userDefs: [string, string, string, string | null, string][] = [
    ["المالك", "owner", "OWNER", null, "123456"],
    ["مدير التشغيل", "admin", "ADMIN", null, "222222"],
    ["مسؤول المصنع", "factory", "FACTORY", factory.id, "3333"],
    ["عمرو الشيف", "factory2", "FACTORY", factory.id, "3434"],
    ["سامي التجهيز", "factory3", "FACTORY", factory.id, "3535"],
    ["محمود س.", "matafi1", "CASHIER", matafi.id, "4444"],
    ["يوسف م.", "matafi2", "CASHIER", matafi.id, "4545"],
    ["أحمد ر.", "jarhi1", "CASHIER", jarhi.id, "5555"],
    ["خالد ن.", "jarhi2", "CASHIER", jarhi.id, "5656"],
    ["كريم ع.", "abdulalim1", "CASHIER", abdulalim.id, "6666"],
    ["إسلام ف.", "abdulalim2", "CASHIER", abdulalim.id, "6767"],
  ];
  const users = await Promise.all(userDefs.map(([name, loginCode, role, branchId, pin]) =>
    db.user.create({ data: { name, loginCode, role, branchId, pinHash: hashPin(pin), mustChangePin: true, createdAt: bornAt } })));
  const [owner, manager, factoryLead, factoryChef, factoryPrep] = users;
  const cashiersByBranch = new Map(shops.map((b) => [b.id, users.filter((u) => u.branchId === b.id)]));
  const factoryCrew = [factoryLead, factoryChef, factoryPrep];

  // موظفو المرتبات: اللي ليهم حساب نظام + سائقين ونظافة وخدمة عملاء من غير حساب.
  // مرتبات شهرية واقعية لحلواني في الفيوم، ويوم راحة أسبوعي مختلف لكل واحد.
  const employeeDefs: [string, string, string | null, string | null, number, number][] = [
    // name, role, branchId, userId, monthly EGP, restWeekday
    ["مدير التشغيل", "مدير تشغيل", null, manager.id, 18000, 5],
    ["مسؤول المصنع", "مسؤول مصنع", factory.id, factoryLead.id, 14000, 5],
    ["عمرو الشيف", "شيف حلواني", factory.id, factoryChef.id, 12500, 0],
    ["سامي التجهيز", "مساعد تجهيز", factory.id, factoryPrep.id, 8500, 2],
    ["محمود س.", "كاشير", matafi.id, users[5].id, 9000, 0],
    ["يوسف م.", "كاشير", matafi.id, users[6].id, 8200, 3],
    ["أحمد ر.", "كاشير", jarhi.id, users[7].id, 8800, 2],
    ["خالد ن.", "كاشير", jarhi.id, users[8].id, 8000, 5],
    ["كريم ع.", "كاشير", abdulalim.id, users[9].id, 8500, 1],
    ["إسلام ف.", "كاشير", abdulalim.id, users[10].id, 7800, 4],
    ["حسن محمود", "سائق توصيل", matafi.id, null, 7500, 1],
    ["علي السيد", "سائق توصيل", jarhi.id, null, 7200, 3],
    ["مصطفى حسن", "سائق توصيل", abdulalim.id, null, 7000, 5],
    ["أم سامي", "عاملة نظافة", factory.id, null, 5500, 5],
    ["نورهان ع.", "خدمة عملاء وتوصيل", matafi.id, null, 8000, 6],
  ];
  const employees = await Promise.all(employeeDefs.map(([name, role, branchId, userId, monthly, restWeekday], i) =>
    db.employee.create({ data: { code: `emp-${i + 1}`, name, role, branchId, userId,
      phone: `01000000${String(100 + i)}`, monthlyPiasters: egp(monthly), restWeekday,
      hiredAt: at(-HISTORY_DAYS - 20 - i * 3, 10), createdAt: bornAt } })));

  const cats = await Promise.all(["شرقي", "غربي", "تورت وعلب"].map((name, i) =>
    db.category.create({ data: { name, sort: i } })));
  const catOf = (n: string) => cats.find((c) => c.name === n)!.id;

  // share = حصة إيراد تقريبية، qty = كميات شراء معتادة (milli)
  const productDefs: [string, string, string, string, number, number, number, number, number[]][] = [
    ["basbousa", "بسبوسة سمن بلدي", "شرقي", "WEIGHT", 240, 4, 8000, 0.135, [250, 500, 500, 750, 1000]],
    ["kunafa", "كنافة بالقشطة", "شرقي", "WEIGHT", 300, 2, 5000, 0.115, [250, 500, 500, 1000]],
    ["gullash", "جلاش مكسرات", "شرقي", "WEIGHT", 360, 4, 4000, 0.055, [250, 500, 500]],
    ["harissa", "هريسة بندق", "شرقي", "WEIGHT", 260, 5, 3500, 0.045, [250, 500, 750]],
    ["meshabek", "مشبك", "شرقي", "WEIGHT", 170, 6, 2500, 0.025, [250, 500, 500]],
    ["baklava", "بقلاوة فستق", "شرقي", "WEIGHT", 560, 7, 3000, 0.04, [250, 250, 500]],
    ["gateau-choc", "جاتوه شوكولاتة", "غربي", "PIECE", 45, 3, 48000, 0.095, [1000, 2000, 3000, 4000, 6000]],
    ["gateau-fruit", "جاتوه فواكه", "غربي", "PIECE", 50, 2, 36000, 0.07, [1000, 2000, 3000, 6000]],
    ["eclair", "إكلير", "غربي", "PIECE", 40, 2, 24000, 0.045, [1000, 2000, 3000]],
    ["mille", "ميل فاي", "غربي", "PIECE", 48, 3, 18000, 0.035, [1000, 2000, 3000]],
    ["swiss", "سويسرول", "غربي", "PIECE", 38, 3, 18000, 0.03, [1000, 2000, 4000]],
    ["tart", "تارت فواكه", "غربي", "PIECE", 55, 2, 16000, 0.03, [1000, 2000, 2000]],
    ["mixed-box", "علبة مشكل شرقي ١ كجم", "تورت وعلب", "BOX", 330, 7, 12000, 0.085, [1000, 1000, 2000]],
    ["mixed-half", "علبة مشكل شرقي ½ كجم", "تورت وعلب", "BOX", 175, 7, 12000, 0.05, [1000, 1000, 2000]],
    ["bonboniere", "بونبونيرة شوكولاتة", "تورت وعلب", "BOX", 295, 21, 8000, 0.035, [1000, 1000, 2000]],
    ["dates", "تمر بالشوكولاتة", "تورت وعلب", "BOX", 210, 14, 8000, 0.03, [1000, 1000, 2000]],
    ["cake-small", "تورتة جاهزة صغيرة", "تورت وعلب", "PIECE", 340, 2, 3000, 0.045, [1000]],
    ["cake-med", "تورتة جاهزة وسط", "تورت وعلب", "PIECE", 520, 2, 2000, 0.035, [1000]],
  ];
  const products = await Promise.all(productDefs.map(([code, name, cat, sellBy, price, shelf, min]) =>
    db.product.create({ data: { code, name, categoryId: catOf(cat), sellBy, pricePiasters: egp(price),
      shelfLifeDays: shelf, minStockQtyMilli: min, createdAt: bornAt } })));
  const prod = (code: string) => products.find((p) => p.code === code)!;
  const shareOf = new Map(productDefs.map((d) => [d[0], d[7]]));
  // حصة الطلب الفعلية (كمية×سعر) أعلى من حصة اختيار السلة للأصناف اللي
  // بتتاخد إضافة فوق الفاتورة — الإنتاج والتحويل على الطلب، مش على الاختيار.
  const demandShareOf = new Map<string, number>([
    ["mixed-box", 0.15], ["basbousa", 0.122], ["kunafa", 0.092], ["bonboniere", 0.08],
    ["gateau-choc", 0.072], ["mixed-half", 0.061], ["dates", 0.054], ["baklava", 0.053],
    ["gullash", 0.049], ["gateau-fruit", 0.045], ["harissa", 0.043], ["cake-small", 0.036],
    ["cake-med", 0.028], ["mille", 0.023], ["eclair", 0.021], ["swiss", 0.018],
    ["tart", 0.018], ["meshabek", 0.015],
  ]);
  const qtyChoices = new Map(productDefs.map((d) => [d[0], d[8]]));
  // سعر تاريخي: زيادتين صغيرين خلال الفترة — السطر بسعره يومها
  const priceAt = (p: (typeof products)[number], dayOffset: number) =>
    round5(p.pricePiasters * (dayOffset < -38 ? 0.93 : dayOffset < -14 ? 0.965 : 1));

  const ingredientDefs: [string, string, string, number, number, number][] = [
    // code, name, unit, cost EGP, min milli, shelfDays
    ["semolina", "سميد", "KG", 36, 60000, 90], ["ghee", "سمن بلدي", "KG", 480, 25000, 60],
    ["sugar", "سكر", "KG", 38, 120000, 120], ["oil", "زيت", "LITER", 95, 40000, 90],
    ["flour", "دقيق", "KG", 25, 90000, 60], ["milk", "لبن", "LITER", 40, 25000, 4],
    ["coconut", "جوز هند", "KG", 192, 10000, 60], ["hazelnut", "بندق", "KG", 600, 8000, 90],
    ["kunafa-dough", "كنافة شعر", "KG", 80, 18000, 7], ["qashta", "قشطة بلدي", "KG", 220, 12000, 4],
    ["pistachio", "فستق", "KG", 1100, 4000, 90], ["egg", "بيض", "PIECE", 5.5, 240000, 14],
    ["cocoa", "كاكاو", "KG", 400, 8000, 120], ["cream", "كريمة خفق", "LITER", 180, 18000, 7],
    ["chocolate", "شوكولاتة خام", "KG", 400, 15000, 90], ["butter", "زبدة", "KG", 420, 15000, 45],
    ["syrup", "شربات", "KG", 37, 30000, 30], ["nuts-mix", "مكسرات مشكلة", "KG", 650, 10000, 90],
    ["fruit", "فواكه طازة", "KG", 95, 12000, 4], ["dates-raw", "تمر محشي جاهز", "KG", 260, 10000, 45],
    ["box-pack", "علب وتغليف", "PIECE", 14, 200000, 180], ["filo", "رقاق جلاش", "KG", 65, 12000, 14],
  ];
  const ingredients = await Promise.all(ingredientDefs.map(([code, name, baseUnit, cost, min]) =>
    db.ingredient.create({ data: { code, name, baseUnit, costPiastersPerUnit: egp(cost), minStockQtyMilli: min, createdAt: bornAt } })));
  const ing = (code: string) => ingredients.find((i) => i.code === code)!;
  const ingShelf = new Map(ingredientDefs.map((d) => [d[0], d[5]]));
  const ingCostNow = new Map(ingredients.map((i) => [i.id, i.costPiastersPerUnit]));

  // وصفة لكل صنف — التكلفة طالعة من خاماتها، مش نسبة من سعر البيع
  const recipeDefs: { product: string; label: string; yieldMilli: number; labour: number; packaging: number;
    overhead: number; wasteBps: number; lines: [string, number][] }[] = [
    { product: "basbousa", label: "صاج ٤٠×٦٠", yieldMilli: 6000, labour: 90, packaging: 30, overhead: 45, wasteBps: 240,
      lines: [["semolina", 2100], ["ghee", 520], ["sugar", 1050], ["milk", 700], ["coconut", 220], ["hazelnut", 90], ["syrup", 1250]] },
    { product: "kunafa", label: "صاج ٤٠×٦٠", yieldMilli: 5200, labour: 115, packaging: 30, overhead: 45, wasteBps: 310,
      lines: [["kunafa-dough", 1650], ["ghee", 430], ["qashta", 850], ["milk", 450], ["sugar", 320], ["pistachio", 45], ["syrup", 950]] },
    { product: "gullash", label: "صاج ٤٠×٦٠", yieldMilli: 4800, labour: 100, packaging: 30, overhead: 45, wasteBps: 200,
      lines: [["filo", 1100], ["ghee", 420], ["nuts-mix", 430], ["sugar", 350], ["syrup", 850], ["oil", 120]] },
    { product: "harissa", label: "صاج ٤٠×٦٠", yieldMilli: 5800, labour: 85, packaging: 30, overhead: 45, wasteBps: 220,
      lines: [["semolina", 2000], ["ghee", 460], ["sugar", 980], ["milk", 550], ["hazelnut", 160], ["syrup", 1150]] },
    { product: "meshabek", label: "طاسة قلي", yieldMilli: 5000, labour: 70, packaging: 25, overhead: 40, wasteBps: 180,
      lines: [["flour", 1500], ["oil", 650], ["sugar", 500], ["syrup", 1600]] },
    { product: "baklava", label: "صاج ٤٠×٦٠", yieldMilli: 4600, labour: 130, packaging: 35, overhead: 50, wasteBps: 190,
      lines: [["filo", 1200], ["ghee", 520], ["pistachio", 520], ["sugar", 380], ["syrup", 900]] },
    { product: "gateau-choc", label: "تشغيلة ٨٠ قطعة", yieldMilli: 80000, labour: 190, packaging: 80, overhead: 70, wasteBps: 460,
      lines: [["flour", 1200], ["egg", 40000], ["sugar", 1100], ["cocoa", 320], ["cream", 1500], ["chocolate", 700], ["butter", 450]] },
    { product: "gateau-fruit", label: "تشغيلة ٦٠ قطعة", yieldMilli: 60000, labour: 170, packaging: 65, overhead: 70, wasteBps: 520,
      lines: [["flour", 1000], ["egg", 30000], ["sugar", 850], ["cream", 1650], ["fruit", 1400], ["butter", 380]] },
    { product: "eclair", label: "تشغيلة ٦٠ قطعة", yieldMilli: 60000, labour: 150, packaging: 55, overhead: 60, wasteBps: 430,
      lines: [["flour", 850], ["egg", 36000], ["milk", 1100], ["butter", 420], ["chocolate", 480], ["cream", 700], ["sugar", 420]] },
    { product: "mille", label: "تشغيلة ٤٨ قطعة", yieldMilli: 48000, labour: 145, packaging: 50, overhead: 60, wasteBps: 390,
      lines: [["filo", 900], ["butter", 520], ["cream", 1300], ["milk", 700], ["sugar", 480], ["egg", 12000]] },
    { product: "swiss", label: "تشغيلة ٦٠ قطعة", yieldMilli: 60000, labour: 120, packaging: 50, overhead: 55, wasteBps: 350,
      lines: [["flour", 950], ["egg", 34000], ["sugar", 800], ["cream", 950], ["cocoa", 180], ["butter", 300]] },
    { product: "tart", label: "تشغيلة ٤٠ قطعة", yieldMilli: 40000, labour: 140, packaging: 55, overhead: 60, wasteBps: 480,
      lines: [["flour", 800], ["butter", 480], ["egg", 16000], ["cream", 800], ["fruit", 1500], ["sugar", 420]] },
    { product: "mixed-box", label: "تجهيز ٢٤ علبة", yieldMilli: 24000, labour: 120, packaging: 0, overhead: 40, wasteBps: 120,
      lines: [["semolina", 7000], ["ghee", 2800], ["sugar", 4500], ["nuts-mix", 1800], ["syrup", 5000], ["box-pack", 24000]] },
    { product: "mixed-half", label: "تجهيز ٢٤ علبة", yieldMilli: 24000, labour: 100, packaging: 0, overhead: 40, wasteBps: 120,
      lines: [["semolina", 3600], ["ghee", 1450], ["sugar", 2300], ["nuts-mix", 900], ["syrup", 2600], ["box-pack", 24000]] },
    { product: "bonboniere", label: "تجهيز ٢٠ علبة", yieldMilli: 20000, labour: 110, packaging: 0, overhead: 40, wasteBps: 100,
      lines: [["chocolate", 5200], ["hazelnut", 900], ["coconut", 700], ["box-pack", 20000]] },
    { product: "dates", label: "تجهيز ٢٤ علبة", yieldMilli: 24000, labour: 90, packaging: 0, overhead: 35, wasteBps: 90,
      lines: [["dates-raw", 6500], ["chocolate", 1600], ["pistachio", 300], ["box-pack", 24000]] },
    { product: "cake-small", label: "تشغيلة ١٢ تورتة", yieldMilli: 12000, labour: 260, packaging: 140, overhead: 80, wasteBps: 300,
      lines: [["flour", 1800], ["egg", 48000], ["sugar", 1500], ["cream", 2600], ["chocolate", 900], ["butter", 600], ["box-pack", 12000]] },
    { product: "cake-med", label: "تشغيلة ٨ تورتات", yieldMilli: 8000, labour: 280, packaging: 120, overhead: 80, wasteBps: 300,
      lines: [["flour", 1900], ["egg", 48000], ["sugar", 1600], ["cream", 3000], ["fruit", 1200], ["butter", 650], ["box-pack", 8000]] },
  ];
  const recipes: Awaited<ReturnType<typeof db.recipe.create>>[] = [];
  for (const r of recipeDefs) recipes.push(await db.recipe.create({ data: {
    productId: prod(r.product).id, batchLabel: r.label, yieldQtyMilli: r.yieldMilli,
    labourPiasters: egp(r.labour), packagingPiasters: egp(r.packaging), overheadPiasters: egp(r.overhead),
    expectedWasteBps: r.wasteBps,
    lines: { create: r.lines.map(([code, qtyMilli]) => ({ ingredientId: ing(code).id, qtyMilli })) },
  } }));
  const recipeOf = new Map(recipeDefs.map((r, i) => [r.product, { def: r, row: recipes[i] }]));

  const suppliers = await Promise.all([
    db.supplier.create({ data: { name: "مورد خامات الفيوم", phone: "٠١٠٠•••٠٠٠١", note: "سكر وسميد ودقيق — سداد أسبوعي", createdAt: bornAt } }),
    db.supplier.create({ data: { name: "ألبان وقشطة البلد", phone: "٠١١١•••٠٠٠٢", note: "لبن وقشطة وكريمة — توصيل يومي تقريبًا", createdAt: bornAt } }),
    db.supplier.create({ data: { name: "مكسرات وشوكولاتة", phone: "٠١٢٢•••٠٠٠٣", note: "فستق وبندق وشوكولاتة — سداد نصف شهري", createdAt: bornAt } }),
    db.supplier.create({ data: { name: "سمن وزبدة وبيض", phone: "٠١٠٩•••٠٠٠٤", note: "سداد عند الاستلام غالبًا", createdAt: bornAt } }),
    db.supplier.create({ data: { name: "فواكه وتغليف", phone: "٠١٥٥•••٠٠٠٥", note: "فواكه طازة وعلب — سداد أسبوعي", createdAt: bornAt } }),
  ]);
  const supplierOf = (code: string) =>
    ["semolina", "sugar", "flour", "oil", "syrup", "kunafa-dough", "filo"].includes(code) ? suppliers[0]
    : ["milk", "qashta", "cream"].includes(code) ? suppliers[1]
    : ["hazelnut", "pistachio", "cocoa", "chocolate", "nuts-mix", "coconut", "dates-raw"].includes(code) ? suppliers[2]
    : ["ghee", "butter", "egg"].includes(code) ? suppliers[3] : suppliers[4];
  const supplierDue = new Map(suppliers.map((s) => [s.id, 0]));

  /* ---------- مخزون حي في الذاكرة: تشغيلات بصلاحية وتكلفة ---------- */
  interface Batch { id: string; branchId: string; productId: string | null; ingredientId: string | null;
    productionBatchId: string | null; qtyMilli: number; unitCostPiasters: number;
    producedAt: Date; expiresAt: Date | null }
  const batches: Batch[] = [];
  const batchIndex = new Map<string, Batch[]>();
  const batchKey = (branchId: string, productId: string | null, ingredientId: string | null) =>
    `${branchId}|${productId ?? ""}|${ingredientId ?? ""}`;
  const addBatch = (b: Omit<Batch, "id">): Batch => {
    const row = { ...b, id: uid("batch") }; batches.push(row);
    const k = batchKey(b.branchId, b.productId, b.ingredientId);
    if (!batchIndex.has(k)) batchIndex.set(k, []);
    batchIndex.get(k)!.push(row); return row;
  };
  const move = (branchId: string, batch: Batch, kind: string, qtyMilli: number,
    refType: string, refId: string, actorId: string, when: Date, reason: string | null = null) => {
    rows.stockMovement.push({ id: uid("move"), branchId, inventoryBatchId: batch.id,
      productId: batch.productId, ingredientId: batch.ingredientId, kind, qtyMilli,
      refType, refId, reason, actorId, createdAt: when });
  };
  const stockOf = (branchId: string, productId: string | null, ingredientId: string | null = null) =>
    (batchIndex.get(batchKey(branchId, productId, ingredientId)) ?? []).reduce((a, b) => a + b.qtyMilli, 0);
  /** خصم FEFO فعلي: بيرجع التكلفة والتوزيع، وما بيخترعش مخزون. */
  const deduct = (branchId: string, productId: string | null, ingredientId: string | null,
    need: number, kind: string, refType: string, refId: string, actorId: string, when: Date,
    reason: string | null = null) => {
    const avail = (batchIndex.get(batchKey(branchId, productId, ingredientId)) ?? [])
      .filter((b) => b.qtyMilli > 0 && (!b.expiresAt || b.expiresAt > when))
      .sort((a, b) => (a.expiresAt?.getTime() ?? Infinity) - (b.expiresAt?.getTime() ?? Infinity));
    let left = need, cost = 0; const alloc: { batch: Batch; qtyMilli: number; costPiasters: number }[] = [];
    for (const b of avail) {
      if (left <= 0) break;
      const take = Math.min(b.qtyMilli, left);
      b.qtyMilli -= take; left -= take;
      const c = Math.round((take / 1000) * b.unitCostPiasters); cost += c;
      alloc.push({ batch: b, qtyMilli: take, costPiasters: c });
      move(branchId, b, kind, -take, refType, refId, actorId, when, reason);
    }
    return { taken: need - left, cost, alloc };
  };
  const recipeUnitCost = (code: string) => {
    const { def } = recipeOf.get(code)!;
    const total = def.lines.reduce((a, [c, q]) => a + (q / 1000) * ing(c).costPiastersPerUnit, 0)
      + egp(def.labour + def.packaging + def.overhead);
    return Math.round((total * 1000) / def.yieldMilli);
  };

  /* ---------- أرصدة افتتاحية قبل أول يوم محاكاة ---------- */
  const startDay = -HISTORY_DAYS;
  let openingRaw = 0, openingFinished = 0;
  for (const i of ingredients) {
    const qty = Math.round(i.minStockQtyMilli * (2.2 + rnd() * 1.6));
    const b = addBatch({ branchId: factory.id, productId: null, ingredientId: i.id, productionBatchId: null,
      qtyMilli: qty, unitCostPiasters: i.costPiastersPerUnit,
      producedAt: at(startDay - 2, 9), expiresAt: at(startDay + Math.min(ingShelf.get(i.code)!, 12), 22) });
    openingRaw += Math.round((qty / 1000) * i.costPiastersPerUnit);
    move(factory.id, b, "PURCHASE_IN", qty, "Opening", "opening", factoryLead.id, at(startDay - 1, 18), "رصيد افتتاحي");
  }
  for (const branch of [...shops, factory]) for (const p of products) {
    const dailyQty = (branchBase[branch.code] ?? 52000) * demandShareOf.get(p.code)! * 100 / p.pricePiasters * 1000;
    const qty = Math.round(dailyQty * (branch.kind === "FACTORY" ? 0.55 : 0.8) / (p.sellBy === "WEIGHT" ? 250 : 1000))
      * (p.sellBy === "WEIGHT" ? 250 : 1000);
    if (qty <= 0) continue;
    const unit = recipeUnitCost(p.code);
    const b = addBatch({ branchId: branch.id, productId: p.id, ingredientId: null, productionBatchId: null,
      qtyMilli: qty, unitCostPiasters: unit, producedAt: at(startDay - 1, 7),
      expiresAt: at(startDay - 1 + p.shelfLifeDays, 22) });
    openingFinished += Math.round((qty / 1000) * unit);
    move(branch.id, b, "PRODUCTION_IN", qty, "Opening", "opening", factoryLead.id, at(startDay - 1, 19), "رصيد افتتاحي");
  }
  const openingCash = egp(42000), openingBank = egp(185000);
  journal({ source: "opening", summary: "أرصدة افتتاحية — نقدية وبنك وخامات ومنتج نهائي", lines: [
    { account: ACC.cash, debitPiasters: openingCash, creditPiasters: 0 },
    { account: ACC.card, debitPiasters: openingBank, creditPiasters: 0 },
    { account: ACC.raw, debitPiasters: openingRaw, creditPiasters: 0 },
    { account: ACC.inventory, debitPiasters: openingFinished, creditPiasters: 0 },
    { account: "٣٠١٠ رأس مال وأرصدة افتتاحية", debitPiasters: 0,
      creditPiasters: openingCash + openingBank + openingRaw + openingFinished },
  ] }, at(startDay - 1, 20), owner.id, "opening");
  audit(owner.id, "seed.opening", "System", null, "أرصدة افتتاحية لبيانات العرض المتراكمة", at(startDay - 1, 20));

  /* ---------- عدّادات وأحداث مجدولة ---------- */
  let saleSeq = 0, prodSeq = 0, transferSeq = 0, cakeSeq = 0, purchaseSeq = 0, returnSeq = 0, heldSeq = 0;
  const weekdayFactor = [0.94, 0.88, 0.9, 0.96, 1.12, 1.34, 1.22]; // أحد..سبت — الجمعة ذروة
  const dayDemand = (dayOffset: number, branchCode: string) => {
    const trend = 1 + (dayOffset + HISTORY_DAYS) * 0.0016; // نمو بطيء متراكم
    const payday = [0, 1, 2].includes(((dayOffset % 30) + 30) % 30) ? 1.07 : 1;
    const shock = chance(0.05) ? 0.82 + rnd() * 0.1 : chance(0.05) ? 1.14 + rnd() * 0.12 : 1;
    return branchBase[branchCode] * weekdayFactor[weekdayOf(dayOffset)] * trend * payday * shock * noise(0.055);
  };
  const productDemandQty = (dayOffset: number, branchCode: string, code: string, revenue: number) => {
    const p = prod(code);
    const branchTaste = 1 + ((code.length * 7 + branchCode.length * 13) % 11 - 5) * 0.018;
    return revenue * demandShareOf.get(code)! * branchTaste * noise(0.09) * 100 / priceAt(p, dayOffset) * 1000;
  };
  interface CakeState { id: string; code: string; branchId: string; total: number; deposit: number;
    pickupAt: Date; pickupDay: number; status: string; createdById: string; createdAt: Date }
  const cakeStates: CakeState[] = [];
  const customerNames = ["أم يوسف", "أستاذ سامح", "أم فريدة", "كابتن هاني", "أم نور", "الحاج رضا", "أم كريم",
    "أستاذ وليد", "أم سليم", "دكتورة منى", "أم آدم", "أستاذ طارق", "أم ليان", "الحاجة سعاد", "أم عمر",
    "أستاذ حسام", "أم جودي", "أم ريان", "أستاذ عماد", "أم تاليا"];
  const cakeDescs = ["تورتة شوكولاتة وسط · حشو موس", "تورتة على كيفك — ٤ نكهات كبيرة",
    "تورتة قلب نص شوكولاتة نص فواكه", "تورتة ٣D ملعب كورة — كبيرة", "تورتة لوتس صغيرة",
    "تورتة فواكه كبيرة + ٢٤ جاتوه", "تورتة فراولة وسط", "تورتة شوكولاتة كبيرة + بونبونيرة",
    "تورتة مانجو وسط", "تورتة فستق وورد صغيرة", "تورتة أوريو كبيرة", "تورتة تيراميسو وسط"];
  const inscriptions = ["كل سنة وانت طيب", "مبروك النجاح", "عيد جواز سعيد", "بطل الدوري", "نور عيني",
    "ألف مبروك الخطوبة", "أحلى يوم في الدنيا", "مبروك الترقية", "سنة حلوة يا بطل", "ربنا يخليك لينا"];
  const message = (when: Date, channel: string, kind: string, priority: string, title: string, body: string,
    branchId: string | null, createdById: string, assigneeId: string | null, doneAfterHours: number | null) => {
    const doneAt = doneAfterHours !== null && when.getTime() + doneAfterHours * 3600_000 < NOW.getTime()
      ? new Date(when.getTime() + doneAfterHours * 3600_000) : null;
    const acked = doneAt || when.getTime() + 2 * 3600_000 < NOW.getTime();
    rows.workMessage.push({ id: uid("msg"), channel, kind, priority,
      status: doneAt ? "DONE" : acked ? "ACKED" : "OPEN", title, body, branchId, createdById, assigneeId,
      ackedById: acked ? assigneeId ?? createdById : null,
      ackedAt: acked ? new Date(when.getTime() + (0.4 + rnd() * 1.8) * 3600_000) : null,
      doneAt, createdAt: when });
  };
  const expense = (when: Date, branchId: string | null, category: string, amountEgp: number,
    actorId: string, note: string | null = null, journalIt = true) => {
    const id = uid("exp");
    rows.expense.push({ id, branchId, category, amountPiasters: egp(amountEgp), note, createdById: actorId, createdAt: when });
    if (journalIt) journal(expenseJournal(egp(amountEgp), category), when, actorId, id);
    return id;
  };
  // مصروفات درج الوردية بتتجمع عشان قفل الوردية يطابقها
  const drawerExpenses = new Map<string, number>();

  /* عملاء توصيل/ولاء بيتراكموا مع الطلبات: أول طلب = إنشاء العميل،
   * وكل تسليم = زيارة ومصروف ونقاط، والاستبدال لما الرصيد يكبر. */
  interface CustomerState { id: string; name: string; phone: string; address: string;
    points: number; visits: number; spent: number; lastVisitAt: Date | null; createdAt: Date }
  const customerStates: CustomerState[] = [];
  const custTitles = ["أم", "أستاذ", "الحاج", "الحاجة", "دكتورة", "كابتن", "أستاذة", "الحاج"];
  const custNames = ["يوسف", "سامح", "فريدة", "هاني", "نور", "رضا", "كريم", "وليد", "سليم",
    "منى", "آدم", "طارق", "ليان", "سعاد", "عمر", "حسام", "جودي", "ريان", "عماد", "تاليا",
    "مازن", "بهاء", "سارة", "محمود", "زياد", "رامي", "حبيبة", "فارس", "شريف", "دينا",
    "سيف", "هبة", "علاء", "رنا", "تامر", "إيمان", "وائل", "نهى", "أشرف", "ريم"];
  const custNameOf = (i: number) =>
    `${custTitles[i % custTitles.length]} ${custNames[Math.floor(i / custTitles.length) % custNames.length]}`;
  const custAreas = ["شارع الجمهورية", "حي الجامعة", "المسلة", "الكيمان", "حي الصوفي",
    "شارع بطل السلام", "دلة", "حي باغوص", "شارع النبوي المهندس", "العرضي", "حي الحواتم",
    "شارع سعد زغلول"];
  let deliverySeq = 0;
  const newCustomer = (when: Date): CustomerState => {
    const i = customerStates.length;
    const c: CustomerState = { id: uid("cust"),
      name: custNameOf(i),
      phone: `0100000${String(1000 + i)}`,
      address: `${pick(custAreas)}، عمارة ${1 + Math.floor(rnd() * 40)}، شقة ${1 + Math.floor(rnd() * 20)}`,
      points: 0, visits: 0, spent: 0, lastVisitAt: null, createdAt: when };
    customerStates.push(c); return c;
  };

  for (let dayOffset = startDay; dayOffset <= 0; dayOffset++) {
    const isToday = dayOffset === 0;
    const elapsed = isToday ? clamp((nowHour - OPEN_HOUR) / (CLOSE_HOUR - OPEN_HOUR), 0, 1) : 1;
    const operating = !isToday || nowHour >= OPEN_HOUR;
    const revenueByBranch = new Map(shops.map((b) => [b.id, dayDemand(dayOffset, b.code)]));
    const totalRevenue = [...revenueByBranch.values()].reduce((a, b) => a + b, 0);

    /* ----- شراء خامات: مرتين أسبوعيًا + طوارئ قصيرة الصلاحية ----- */
    const buyDay = [1, 4].includes(weekdayOf(dayOffset)) || dayOffset === startDay;
    if (buyDay && (!isToday || nowHour >= 9)) {
      const bySupplier = new Map<string, { code: string; qty: number; unit: number }[]>();
      for (const i of ingredients) {
        const dailyUse = recipeDefs.reduce((a, r) => {
          const line = r.lines.find(([c]) => c === i.code); if (!line) return a;
          const dailyQty = totalRevenue * demandShareOf.get(r.product)! * 100 / prod(r.product).pricePiasters * 1000;
          return a + line[1] * (dailyQty / r.yieldMilli);
        }, 0) + (["cream", "flour", "egg", "sugar", "chocolate"].includes(i.code) ? i.minStockQtyMilli * 0.04 : 0);
        const coverDays = ingShelf.get(i.code)! <= 7 ? 4 : ingShelf.get(i.code)! <= 14 ? 8 : 13;
        const have = stockOf(factory.id, null, i.id);
        const need = dailyUse * coverDays * noise(0.08) - have;
        if (need <= i.minStockQtyMilli * 0.15) continue;
        const pack = i.baseUnit === "PIECE" ? (i.code === "egg" ? 30000 : 100000) : 5000;
        const qty = Math.ceil(need / pack) * pack;
        // سعر الشراء بيتحرك حوالين سعر الكتالوج، وآخر سعر بيبقى سعر الخامة
        const unit = Math.round(i.costPiastersPerUnit * clamp(1 + (dayOffset + HISTORY_DAYS) * 0.0007 + gauss() * 0.012, 0.94, 1.1));
        ingCostNow.set(i.id, unit);
        const sup = supplierOf(i.code);
        if (!bySupplier.has(sup.id)) bySupplier.set(sup.id, []);
        bySupplier.get(sup.id)!.push({ code: i.code, qty, unit });
      }
      for (const [supplierId, lines] of bySupplier) {
        if (!lines.length) continue;
        const when = at(dayOffset, 9 + rnd() * 2, Math.floor(rnd() * 60));
        const id = uid("pur"); const code = `شراء-${++purchaseSeq}`;
        let total = 0;
        for (const l of lines) {
          const lineTotal = Math.round((l.qty / 1000) * l.unit); total += lineTotal;
          rows.purchaseLine.push({ id: uid("pl"), purchaseId: id, ingredientId: ing(l.code).id,
            qtyMilli: l.qty, unitCostPiasters: l.unit, lineTotalPiasters: lineTotal });
          const b = addBatch({ branchId: factory.id, productId: null, ingredientId: ing(l.code).id,
            productionBatchId: null, qtyMilli: l.qty, unitCostPiasters: l.unit, producedAt: when,
            expiresAt: at(dayOffset + ingShelf.get(l.code)!, 22) });
          move(factory.id, b, "PURCHASE_IN", l.qty, "Purchase", id, factoryLead.id, when);
        }
        rows.purchase.push({ id, code, supplierId, totalPiasters: total, status: "RECEIVED",
          createdById: factoryLead.id, createdAt: when });
        supplierDue.set(supplierId, (supplierDue.get(supplierId) ?? 0) + total);
        journal(purchaseJournal(total), when, factoryLead.id, id);
        audit(factoryLead.id, "purchase.create", "Purchase", id, `${code} إجمالي ${Math.round(total / 100)} ج`, when);
      }
    }
    // سداد موردين كل خميس: أغلب المستحق، ويفضل رصيد آجل منطقي
    if (weekdayOf(dayOffset) === 4 && dayOffset > startDay && (!isToday || nowHour >= 12)) {
      for (const s of suppliers) {
        const due = supplierDue.get(s.id) ?? 0; if (due < egp(3000)) continue;
        const pay = Math.round(due * (0.78 + rnd() * 0.18));
        const when = at(dayOffset, 12 + rnd() * 3);
        const id = uid("suppay");
        rows.supplierPayment.push({ id, supplierId: s.id, amountPiasters: pay,
          method: chance(0.7) ? "BANK" : "CASH", note: "سداد أسبوعي", createdById: manager.id, createdAt: when });
        supplierDue.set(s.id, due - pay);
        journal(supplierPaymentJournal(pay, "BANK"), when, manager.id, id);
        audit(manager.id, "supplier.pay", "Supplier", s.id, `دفع ${Math.round(pay / 100)} ج لـ${s.name}`, when);
      }
    }

    /* ----- إنتاج الصبح: على قد طلب اليوم والمخزون، بتشغيلات صحيحة ----- */
    const productionToday: { code: string; actual: number; unitCost: number; batchId: string }[] = [];
    let dayRawCost = 0, dayConversion = 0;
    for (const r of recipeDefs) {
      const p = prod(r.product);
      const demandQty = totalRevenue * demandShareOf.get(r.product)! * 100 / priceAt(p, dayOffset) * 1000;
      const usable = [...shops, factory].reduce((a, b) => a + stockOf(b.id, p.id), 0);
      const cover = p.shelfLifeDays <= 2 ? 1.05 : p.shelfLifeDays <= 4 ? 1.4 : p.shelfLifeDays <= 7 ? 2.3 : 3.6;
      const gap = demandQty * cover * noise(0.05) - usable;
      if (gap <= r.yieldMilli * 0.25) continue;
      // النهاردة قبل الفجر: تجهيز جزئي بس، مش إنتاج اليوم كله في المستقبل
      const todayShare = isToday ? clamp((nowHour - 5) / 4, 0, 1) : 1;
      if (todayShare <= 0) continue;
      let batchCount = clamp(Math.round((gap / r.yieldMilli) * todayShare), 1, 40);
      // الإنتاج ما بيخترعش خامة: التشغيلات تتسقف على المتاح فعلًا
      for (const [ingCode, q] of r.lines)
        batchCount = Math.min(batchCount, Math.floor(stockOf(factory.id, null, ing(ingCode).id) / q));
      if (batchCount < 1) continue;
      const expected = r.yieldMilli * batchCount;
      const wasteRate = clamp((r.wasteBps / 10000) * noise(0.32) + (chance(0.04) ? 0.035 : 0), 0.002, 0.14);
      const wasteUnit = p.sellBy === "WEIGHT" ? 50 : 1000;
      const wasteExact = expected * wasteRate / wasteUnit;
      const waste = (Math.floor(wasteExact) + (chance(wasteExact % 1) ? 1 : 0)) * wasteUnit;
      const actual = expected - waste;
      const when = at(dayOffset, 5.6 + rnd() * 2.6, Math.floor(rnd() * 60));
      if (isToday && when > NOW) continue;
      const id = uid("prod"); const code = `إنت-${++prodSeq}`;
      let rawCost = 0;
      for (const [ingCode, q] of r.lines) {
        const d = deduct(factory.id, null, ing(ingCode).id, q * batchCount,
          "PRODUCTION_CONSUME", "ProductionBatch", id, factoryCrew[prodSeq % 3].id, when);
        rawCost += d.cost;
      }
      const conversion = egp(r.labour + r.packaging + r.overhead) * batchCount;
      const totalCost = rawCost + conversion;
      const unitCost = Math.round((totalCost * 1000) / Math.max(1, actual));
      dayRawCost += rawCost; dayConversion += conversion;
      rows.productionBatch.push({ id, code, recipeId: recipeOf.get(r.product)!.row.id, productId: p.id,
        branchId: factory.id, createdById: factoryCrew[prodSeq % 3].id, batchCount,
        expectedQtyMilli: expected, actualQtyMilli: actual, wasteQtyMilli: waste,
        wasteReason: waste > 0 ? pick(["حواف صاج", "مكسور في النقل", "تذوق وعينات", "فرن سخن زيادة", "تقطيع مش مظبوط"]) : null,
        ingredientCostPiasters: rawCost, totalCostPiasters: totalCost, unitCostPiasters: unitCost,
        status: "DONE", plannedFor: at(dayOffset, 6), createdAt: when });
      const b = addBatch({ branchId: factory.id, productId: p.id, ingredientId: null, productionBatchId: id,
        qtyMilli: actual, unitCostPiasters: unitCost, producedAt: when, expiresAt: at(dayOffset + p.shelfLifeDays, 22) });
      move(factory.id, b, "PRODUCTION_IN", actual, "ProductionBatch", id, factoryCrew[prodSeq % 3].id, when);
      productionToday.push({ code: r.product, actual, unitCost, batchId: id });
      if (wasteRate > 0.075)
        message(when, "FACTORY", "ALERT", "NORMAL", `هالك ${p.name} عالي النهاردة`,
          `الهالك عدّى المعتاد في تشغيلة ${code} — راجع حرارة الفرن والتقطيع.`,
          factory.id, factoryLead.id, factoryChef.id, 30);
    }
    if (dayRawCost + dayConversion > 0)
      journal(productionJournal(dayRawCost, dayConversion), at(dayOffset, 9), factoryLead.id);

    /* ----- تحويلات الصبح من المصنع: كل فرع على قد عجزه ----- */
    for (const branch of shops) {
      const lines: { productId: string; qtyMilli: number; unitCost: number; expiresAt: Date | null;
        segments: { batch: Batch; qtyMilli: number }[] }[] = [];
      for (const p of products) {
        const demandQty = productDemandQty(dayOffset, branch.code, p.code, revenueByBranch.get(branch.id)!);
        const have = stockOf(branch.id, p.id);
        const need = Math.round((demandQty * (p.shelfLifeDays <= 2 ? 1.05 : p.shelfLifeDays <= 4 ? 1.35 : p.shelfLifeDays <= 7 ? 2.2 : 3.4) - have) / (p.sellBy === "WEIGHT" ? 250 : 1000))
          * (p.sellBy === "WEIGHT" ? 250 : 1000);
        if (need <= 0) continue;
        const factoryAvail = (batchIndex.get(batchKey(factory.id, p.id, null)) ?? []).filter((b) => b.qtyMilli > 0)
          .sort((a, b) => (a.expiresAt?.getTime() ?? Infinity) - (b.expiresAt?.getTime() ?? Infinity));
        let left = Math.min(need, factoryAvail.reduce((a, b) => a + b.qtyMilli, 0));
        if (left <= 0) continue;
        const segments: { batch: Batch; qtyMilli: number }[] = [];
        let costQty = 0, costSum = 0;
        for (const b of factoryAvail) {
          if (left <= 0) break;
          const take = Math.min(b.qtyMilli, left);
          segments.push({ batch: b, qtyMilli: take }); left -= take;
          costQty += take; costSum += (take / 1000) * b.unitCostPiasters;
        }
        lines.push({ productId: p.id, qtyMilli: costQty,
          unitCost: Math.round(costSum * 1000 / Math.max(1, costQty)),
          expiresAt: segments[0]?.batch.expiresAt ?? null, segments });
      }
      if (!lines.length) continue;
      const created = isToday && nowHour < 7.4 ? at(-1, 21.4 + rnd() * 0.7) : at(dayOffset, 7.4 + rnd() * 0.7);
      const id = uid("tr"); const code = `تح-${++transferSeq}`;
      // حالة النهاردة على قد الساعة: قبل الاعتماد / في الطريق / وصل
      // فرق قديم اتقفل واتقبل من زمان — المفتوح بس آخر يومين
      const status = !isToday ? (chance(0.035) && dayOffset >= -2 ? "RECEIVED_DIFF" : "RECEIVED")
        : nowHour < 8.2 ? "PENDING" : nowHour < 9.6 ? "IN_TRANSIT" : chance(0.04) ? "RECEIVED_DIFF" : "RECEIVED";
      const sentAt = status === "PENDING" ? null : at(dayOffset, 8.2 + rnd() * 0.8);
      const receivedAt = status.startsWith("RECEIVED") ? at(dayOffset, 9.4 + rnd() * 1.2) : null;
      rows.transfer.push({ id, code, fromBranchId: factory.id, toBranchId: branch.id, status,
        note: status === "PENDING" ? "مستني اعتماد المدير" : status === "IN_TRANSIT" ? "العربية طلعت من المصنع"
          : status === "RECEIVED_DIFF" ? "وصل بفرق — بلاغ مفتوح" : "وصل مطابق",
        createdById: factoryLead.id, sentAt, receivedAt, createdAt: created });
      audit(factoryLead.id, "transfer.create", "Transfer", id, `${code} من المصنع لـ${branch.name}`, created);
      if (status !== "PENDING") audit(manager.id, "transfer.approve", "Transfer", id, `${code} اتعتمد واتحرّك`, sentAt!);
      for (const l of lines) {
        const diff = status.startsWith("RECEIVED") && chance(0.012)
          ? Math.min(l.qtyMilli, (prod(products.find((p) => p.id === l.productId)!.code).sellBy === "WEIGHT" ? 500 : 2000)) : 0;
        const trLineId = uid("trl");
        rows.transferLine.push({ id: trLineId, transferId: id, productId: l.productId, qtyMilli: l.qtyMilli,
          receivedQtyMilli: status.startsWith("RECEIVED") ? l.qtyMilli - diff : null,
          unitCostPiasters: l.unitCost, expiresAt: l.expiresAt });
        if (status === "PENDING") continue; // لسه ما اتحركش من المصنع
        let toReceive = l.qtyMilli - diff;
        for (const seg of l.segments) {
          rows.transferLineAllocation.push({ id: uid("tralloc"), transferLineId: trLineId,
            qtyMilli: seg.qtyMilli,
            receivedQtyMilli: status.startsWith("RECEIVED") ? Math.min(seg.qtyMilli, Math.max(0, toReceive)) : null,
            unitCostPiasters: seg.batch.unitCostPiasters, expiresAt: seg.batch.expiresAt });
          seg.batch.qtyMilli -= seg.qtyMilli;
          move(factory.id, seg.batch, "TRANSFER_OUT", -seg.qtyMilli, "Transfer", id, factoryLead.id, sentAt!);
          if (status.startsWith("RECEIVED") && toReceive > 0) {
            const got = Math.min(seg.qtyMilli, toReceive); toReceive -= got;
            const nb = addBatch({ branchId: branch.id, productId: l.productId, ingredientId: null,
              productionBatchId: seg.batch.productionBatchId, qtyMilli: got,
              unitCostPiasters: seg.batch.unitCostPiasters, producedAt: seg.batch.producedAt,
              expiresAt: seg.batch.expiresAt });
            move(branch.id, nb, "TRANSFER_IN", got, "Transfer", id, cashiersByBranch.get(branch.id)![0].id, receivedAt!);
          }
        }
        if (diff > 0) {
          const wasteCost = Math.round((diff / 1000) * l.unitCost);
          journal(wasteJournal(wasteCost), receivedAt!, manager.id, id);
          message(receivedAt!, "BRANCH", "ALERT", "URGENT", `فرق تحويل ${code}`,
            `وصل ناقص في ${branch.name} — الفرق متسجل ومستني قرار المدير.`,
            branch.id, cashiersByBranch.get(branch.id)![0].id, manager.id, isToday ? null : 26);
        }
      }
    }

    /* ----- طلبات تورت: بتتولد، تتحضر، تتسلم أو تتلغي ----- */
    let dayDeposits = 0;
    const newCakes = isToday && nowHour < 10 ? 0 : 2 + Math.floor(rnd() * 3) + (weekdayOf(dayOffset) === 4 ? 2 : 0);
    for (let i = 0; i < newCakes; i++) {
      const branch = pick(shops);
      const created = at(dayOffset, 10 + rnd() * 11, Math.floor(rnd() * 60));
      if (isToday && created > NOW) continue;
      const leadDays = pick([0, 1, 1, 2, 2, 3, 4]);
      const pickupDay = dayOffset + leadDays;
      const pickupAt = at(pickupDay, pick([16, 17, 18, 19, 20, 21]));
      const total = egp(pick([650, 720, 780, 850, 950, 1100, 1400, 1750, 1980, 2200]) * noise(0.04));
      const deposit = Math.min(total, Math.floor(total * pick([0.4, 0.5, 0.5, 0.6, 1]) / 500) * 500);
      const id = uid("cake"); const code = `طلب-${++cakeSeq}`;
      const row: Row = { id, code, customerName: pick(customerNames),
        customerPhone: `٠١${pick(["٠", "١", "٢", "٥"])}${Math.floor(rnd() * 10)}•••${1000 + Math.floor(rnd() * 9000)}`,
        description: pick(cakeDescs), inscription: pick(inscriptions), branchId: branch.id,
        pickupAt, totalPiasters: total, depositPiasters: deposit, collectedPiasters: 0,
        status: "NEW", createdById: pick(cashiersByBranch.get(branch.id)!).id,
        deliveredAt: null, refundPiasters: 0, cancelReason: null, cancelledAt: null, createdAt: created };
      rows.cakeOrder.push(row);
      cakeStates.push({ id, code, branchId: branch.id, total, deposit, pickupAt, pickupDay,
        status: "NEW", createdById: row.createdById as string, createdAt: created });
      dayDeposits += deposit;
      audit(row.createdById as string, "cake.create", "CakeOrder", id, `${code} عربون ${Math.round(deposit / 100)} ج`, created);
    }
    if (dayDeposits > 0) journal(depositJournal(dayDeposits), at(dayOffset, 21), manager.id);
    // دورة حياة الطلبات اللي ميعادها النهاردة أو فات
    let dayCakeBalance = 0, dayCakeDepositDone = 0;
    for (const c of cakeStates) {
      if (["DELIVERED", "CANCELLED"].includes(c.status)) continue;
      const row = rows.cakeOrder.find((r) => r.id === c.id)!;
      if (c.pickupDay < dayOffset || (c.pickupDay === dayOffset && (!isToday || c.pickupAt <= NOW))) {
        if (chance(0.045)) { // إلغاء متأخر: رد أغلب العربون
          const refund = Math.round(c.deposit * 0.8 / 500) * 500;
          const when = at(dayOffset, 12 + rnd() * 4);
          c.status = "CANCELLED"; row.status = "CANCELLED"; row.refundPiasters = refund;
          row.cancelReason = pick(["العميل لغى المناسبة", "غيّر الميعاد وطلب الاسترداد", "ظرف عائلي"]);
          row.cancelledAt = when;
          journal(cakeCancelJournal(c.deposit, refund), when, manager.id, c.id);
          audit(manager.id, "cake.cancel", "CakeOrder", c.id, `${c.code} اتلغت واترد ${Math.round(refund / 100)} ج`, when);
        } else {
          const when = c.pickupAt;
          c.status = "DELIVERED"; row.status = "DELIVERED"; row.deliveredAt = when;
          row.collectedPiasters = c.total - c.deposit;
          dayCakeBalance += c.total - c.deposit; dayCakeDepositDone += c.deposit;
          // خامات التورتة المخصوصة بتتخصم من المصنع بتكلفة تقديرية من وصفات حقيقية
          const costTarget = Math.round(c.total * 0.42);
          let spent = 0;
          for (const code of ["cream", "flour", "egg", "sugar", "chocolate"]) {
            if (spent >= costTarget) break;
            const want = Math.round(((costTarget - spent) / ing(code).costPiastersPerUnit) * 1000 * 0.45);
            const d = deduct(factory.id, null, ing(code).id, Math.max(1000, want),
              "CAKE", "CakeOrder", c.id, factoryChef.id, at(c.pickupDay, 10));
            spent += d.cost;
          }
          if (spent > 0) journal({ source: "cake-cost", summary: `خامات ${c.code}`, lines: [
            { account: ACC.cogs, debitPiasters: spent, creditPiasters: 0 },
            { account: ACC.raw, debitPiasters: 0, creditPiasters: spent }] }, when, factoryLead.id, c.id);
          audit(pick(cashiersByBranch.get(c.branchId)!).id, "cake.advance", "CakeOrder", c.id, `${c.code} اتسلمت`, when);
        }
      } else if (c.pickupDay === dayOffset) {
        c.status = isToday && nowHour >= 13 ? "READY" : "PREP"; row.status = c.status;
      } else if (c.pickupDay === dayOffset + 1) {
        c.status = "PREP"; row.status = "PREP";
      }
    }
    if (dayCakeBalance + dayCakeDepositDone > 0)
      journal(cakeDeliveryJournal(dayCakeDepositDone, dayCakeBalance), at(dayOffset, 20), manager.id);

    /* ----- ورديات ومبيعات: فاتورة فاتورة على مخزون حقيقي ----- */
    const hourWeights = [0.55, 0.8, 1.05, 1.25, 1.1, 0.75, 0.7, 0.9, 1.15, 1.35, 1.5, 1.45, 1.2, 0.9, 0.65]; // ٨..٢٢
    const cumElapsed = (() => {
      if (!isToday) return 1;
      const totalW = hourWeights.reduce((a, b) => a + b, 0);
      let acc = 0;
      for (let h = 0; h < hourWeights.length; h++) {
        const hourStart = OPEN_HOUR + h;
        if (nowHour >= hourStart + 1) acc += hourWeights[h];
        else if (nowHour > hourStart) acc += hourWeights[h] * (nowHour - hourStart);
      }
      return clamp(acc / totalW, 0, 1);
    })();
    const pickHour = () => {
      let x = rnd() * hourWeights.reduce((a, b) => a + b, 0);
      for (let h = 0; h < hourWeights.length; h++) { x -= hourWeights[h]; if (x <= 0) return OPEN_HOUR + h + rnd(); }
      return 22.5;
    };
    interface ShiftState { id: string; branchId: string; userId: string; from: number; to: number;
      opening: number; cashSales: number; cashRefunds: number; cakeCash: number; drawerExp: number; row: Row }
    const dayShifts: ShiftState[] = [];
    if (operating) for (const branch of shops) {
      const crew = cashiersByBranch.get(branch.id)!;
      const rotation = Math.abs(dayOffset) % 2;
      const spans: [number, number, number][] = isToday && nowHour < 15.5
        ? [[OPEN_HOUR, 15.5, rotation]] : [[OPEN_HOUR, 15.5, rotation], [15.5, CLOSE_HOUR, 1 - rotation]];
      for (const [from, to, who] of spans) {
        if (isToday && nowHour < from) continue;
        const id = uid("shift");
        const row: Row = { id, branchId: branch.id, userId: crew[who].id, status: "OPEN",
          openingCashPiasters: egp(1000), expectedCashPiasters: null, countedCashPiasters: null,
          variancePiasters: null, openedAt: at(dayOffset, from), closedAt: null, note: null };
        rows.shift.push(row);
        dayShifts.push({ id, branchId: branch.id, userId: crew[who].id, from, to,
          opening: egp(1000), cashSales: 0, cashRefunds: 0, cakeCash: 0, drawerExp: 0, row });
        audit(crew[who].id, "shift.open", "Shift", id, `وردية ${branch.name} اتفتحت بعهدة ١٠٠٠ ج`, at(dayOffset, from));
      }
    }
    const shiftFor = (branchId: string, hour: number) =>
      dayShifts.find((s) => s.branchId === branchId && hour >= s.from && hour < s.to)
      ?? dayShifts.filter((s) => s.branchId === branchId).at(-1);
    // نقدي التورت داخل الورديات (عربون/باقي/رد) على ساعة حدوثه
    for (const r of rows.cakeOrder) {
      const created = r.createdAt as Date;
      if (Math.round((at(dayOffset, 12).getTime() - created.getTime()) / 86400_000) === 0) {
        const h = +cairoParts(created).hour + +cairoParts(created).minute / 60;
        const s = shiftFor(r.branchId as string, h); if (s) s.cakeCash += r.depositPiasters as number;
      }
      const delivered = r.deliveredAt as Date | null;
      if (delivered && Math.round((at(dayOffset, 12).getTime() - delivered.getTime()) / 86400_000) === 0) {
        const h = +cairoParts(delivered).hour;
        const s = shiftFor(r.branchId as string, h); if (s) s.cakeCash += r.collectedPiasters as number;
      }
      const cancelled = r.cancelledAt as Date | null;
      if (cancelled && Math.round((at(dayOffset, 12).getTime() - cancelled.getTime()) / 86400_000) === 0) {
        const h = +cairoParts(cancelled).hour;
        const s = shiftFor(r.branchId as string, h); if (s) s.cakeCash -= r.refundPiasters as number;
      }
    }

    const weightedProduct = (branchCode: string) => {
      let x = rnd();
      for (const p of products) {
        x -= shareOf.get(p.code)! * (1 + ((p.code.length + branchCode.length) % 5 - 2) * 0.05);
        if (x <= 0) return p;
      }
      return products[0];
    };
    interface SaleState { id: string; branchId: string; shiftId: string; when: Date;
      lines: { id: string; productId: string; qtyMilli: number; lineTotal: number; lineCost: number; returned: number }[];
      total: number; paymentMethod: string }
    const daySales: SaleState[] = [];
    let daySubtotal = 0, dayDiscount = 0, dayCost = 0;
    const dayPayments = new Map<string, number>();
    if (operating && cumElapsed > 0) for (const branch of shops) {
      const revenue = revenueByBranch.get(branch.id)! * cumElapsed;
      const invoices = Math.max(1, Math.round(revenue / (268 * noise(0.05))));
      for (let s = 0; s < invoices; s++) {
        let hour = pickHour();
        if (isToday) { // ما نولّدش فاتورة بعد دلوقتي
          let guard = 0;
          while (hour > nowHour && guard++ < 12) hour = pickHour();
          if (hour > nowHour) hour = Math.max(OPEN_HOUR, nowHour - rnd() * 0.4);
        }
        const when = at(dayOffset, hour, Math.floor(rnd() * 60));
        const shift = shiftFor(branch.id, hour); if (!shift) continue;
        const basket = new Map<string, number>();
        const primary = weightedProduct(branch.code);
        basket.set(primary.code, pick(qtyChoices.get(primary.code)!));
        const addOns = chance(0.52) ? 1 : chance(0.2) ? 2 : 0;
        for (let a = 0; a < addOns; a++) {
          const p = chance(0.55) ? pick(products.filter((x) => x.categoryId === primary.categoryId)) : weightedProduct(branch.code);
          basket.set(p.code, (basket.get(p.code) ?? 0) + pick(qtyChoices.get(p.code)!));
        }
        const saleId = uid("sale"); const code = `فاتورة-${++saleSeq}`;
        const lines: SaleState["lines"] = [];
        let subtotal = 0, cost = 0;
        for (const [pCode, wantQty] of basket) {
          const p = prod(pCode);
          const d = deduct(branch.id, p.id, null, wantQty, "SALE", "Sale", saleId, shift.userId, when);
          if (d.taken <= 0) continue;
          const unitPrice = priceAt(p, dayOffset);
          const lineTotal = Math.round((d.taken / 1000) * unitPrice);
          const lineId = uid("sline");
          lines.push({ id: lineId, productId: p.id, qtyMilli: d.taken, lineTotal, lineCost: d.cost, returned: 0 });
          rows.saleLine.push({ id: lineId, saleId, productId: p.id, qtyMilli: d.taken,
            unitPricePiasters: unitPrice, lineTotalPiasters: lineTotal, lineCostPiasters: d.cost, returnedQtyMilli: 0 });
          subtotal += lineTotal; cost += d.cost;
        }
        if (!lines.length || subtotal <= 0) continue;
        const discountBps = chance(0.055) ? 500 : chance(0.022) ? 1000 : 0;
        const discount = Math.round(subtotal * discountBps / 10000);
        const total = subtotal - discount;
        const payRoll = rnd();
        const payments: { method: string; amountPiasters: number }[] =
          payRoll < 0.6 ? [{ method: "CASH", amountPiasters: total }]
          : payRoll < 0.82 ? [{ method: "CARD", amountPiasters: total }]
          : payRoll < 0.93 ? [{ method: "WALLET", amountPiasters: total }]
          : [{ method: "CASH", amountPiasters: Math.round(total * (0.35 + rnd() * 0.4) / 100) * 100 },
             { method: "CARD", amountPiasters: 0 }];
        if (payments.length > 1) payments[1].amountPiasters = total - payments[0].amountPiasters;
        const cashPart = payments.filter((p) => p.method === "CASH").reduce((a, p) => a + p.amountPiasters, 0);
        const tendered = cashPart > 0 ? Math.ceil(cashPart / egp(50)) * egp(50) : total;
        const offline = chance(0.018);
        rows.sale.push({ id: saleId, code, branchId: branch.id, userId: shift.userId, shiftId: shift.id,
          paymentMethod: payments.length > 1 ? "SPLIT" : payments[0].method,
          subtotalPiasters: subtotal, discountPiasters: discount, discountBps,
          discountById: discount ? (discountBps > 500 ? manager.id : shift.userId) : null,
          totalPiasters: total, costPiasters: cost,
          paidPiasters: payments.length > 1 ? total : tendered,
          changePiasters: payments.length > 1 ? 0 : Math.max(0, tendered - total),
          idempotencyKey: `seed-sale-${saleSeq}`, offline,
          clientCreatedAt: offline ? new Date(when.getTime() - (8 + rnd() * 40) * 60000) : null,
          createdAt: when });
        for (const p of payments) {
          rows.salePayment.push({ id: uid("pay"), saleId, method: p.method, amountPiasters: p.amountPiasters });
          dayPayments.set(p.method, (dayPayments.get(p.method) ?? 0) + p.amountPiasters);
        }
        shift.cashSales += cashPart;
        daySubtotal += subtotal; dayDiscount += discount; dayCost += cost;
        daySales.push({ id: saleId, branchId: branch.id, shiftId: shift.id, when, lines, total,
          paymentMethod: payments.length > 1 ? "SPLIT" : payments[0].method });
        audit(shift.userId, offline ? "sale.sync" : "sale.create", "Sale", saleId,
          `${code} إجمالي ${Math.round(total / 100)} ج${offline ? " (أوفلاين)" : ""}`, when);
      }
    }
    if (daySubtotal > 0) {
      journal(splitSaleJournal(daySubtotal, dayDiscount, dayCost,
        [...dayPayments.entries()].map(([method, amountPiasters]) => ({ method, amountPiasters }))),
        at(dayOffset, 23), manager.id);
      // النقدية ما بتتراكمش في الدرج ٥٦ يوم: إيداع بنكي شبه يومي
      const cashIn = dayPayments.get("CASH") ?? 0;
      const deposit = Math.round(cashIn * 0.96);
      if (deposit > 0 && !isToday) journal({ source: "cash-deposit", summary: "إيداع نقدية الفروع في البنك", lines: [
        { account: ACC.card, debitPiasters: deposit, creditPiasters: 0 },
        { account: ACC.cash, debitPiasters: 0, creditPiasters: deposit }] }, at(dayOffset, 23.2), manager.id);
    }
    /* ----- توصيل وأونلاين: طلبات يومية من مخزون الفرع نفسه -----
     * المفتوح حجز بس، الخروج بيخصم FEFO، والتسليم إيراد ونقاط ولاء.
     * نقدي التوصيل مع السائق بره درج الوردية. */
    if (operating && cumElapsed > 0) for (const branch of shops) {
      const base = branch.code === "matafi" ? 7 : branch.code === "jarhi" ? 6 : 5;
      const count = Math.max(0, Math.round(base * weekdayFactor[weekdayOf(dayOffset)] * cumElapsed * noise(0.22)));
      for (let oi = 0; oi < count; oi++) {
        const hour = isToday ? Math.min(nowHour - rnd() * 3.5, 11 + rnd() * 11) : 11 + rnd() * 11;
        if (hour < OPEN_HOUR) continue;
        const when = at(dayOffset, hour, Math.floor(rnd() * 60));
        if (when > NOW) continue;
        const cust = customerStates.length && chance(0.78) ? pick(customerStates) : newCustomer(when);
        const basket = new Map<string, number>();
        const primary = weightedProduct(branch.code);
        basket.set(primary.code, pick(qtyChoices.get(primary.code)!));
        if (chance(0.45)) { const p2 = weightedProduct(branch.code);
          basket.set(p2.code, (basket.get(p2.code) ?? 0) + pick(qtyChoices.get(p2.code)!)); }
        const ageHours = (NOW.getTime() - when.getTime()) / 3600_000;
        const status = !isToday ? (chance(0.04) ? "CANCELLED" : "DELIVERED")
          : ageHours > 2.5 ? "DELIVERED" : ageHours > 1 ? "OUT_FOR_DELIVERY"
          : ageHours > 0.4 ? "PREPARING" : "NEW";
        const orderId = uid("del"); const code = `توصيل-${++deliverySeq}`;
        const dispatched = status === "OUT_FOR_DELIVERY" || status === "DELIVERED";
        const cashierId = cashiersByBranch.get(branch.id)![0].id;
        let subtotal = 0, cost = 0; const lineRows: Row[] = [];
        for (const [pCode, wantQty] of basket) {
          const p = prod(pCode);
          let qty = wantQty, lineCost = 0;
          if (dispatched) {
            const d = deduct(branch.id, p.id, null, wantQty, "DELIVERY", "DeliveryOrder", orderId, cashierId, when);
            qty = d.taken; lineCost = d.cost;
            if (qty <= 0) continue;
          }
          const unitPrice = priceAt(p, dayOffset);
          const lineTotal = Math.round((qty / 1000) * unitPrice);
          subtotal += lineTotal; cost += lineCost;
          lineRows.push({ id: uid("dell"), orderId, productId: p.id, qtyMilli: qty,
            unitPricePiasters: unitPrice, lineTotalPiasters: lineTotal, lineCostPiasters: lineCost });
        }
        if (!lineRows.length || subtotal <= 0) continue;
        const fee = subtotal >= egp(600) ? 0 : egp(pick([20, 25, 25, 30]));
        const total = subtotal + fee;
        const payRoll = rnd();
        const paymentMethod = payRoll < 0.7 ? "CASH" : payRoll < 0.9 ? "CARD" : "WALLET";
        const channel = chance(0.15) ? "ONLINE" : chance(0.35) ? "WHATSAPP" : "PHONE";
        const deliveredAt = status === "DELIVERED"
          ? new Date(Math.min(NOW.getTime(), when.getTime() + (0.7 + rnd() * 0.9) * 3600_000)) : null;
        rows.deliveryOrder.push({ id: orderId, code, customerId: cust.id, customerName: cust.name,
          phone: cust.phone, address: cust.address, branchId: branch.id, channel, status,
          subtotalPiasters: subtotal, deliveryFeePiasters: fee, totalPiasters: total,
          costPiasters: dispatched ? cost : 0, paymentMethod,
          paidPiasters: status === "DELIVERED" ? total : 0, idempotencyKey: `seed-delivery-${deliverySeq}`,
          note: channel === "ONLINE" ? "طلب أونلاين" : null, createdById: cashierId,
          dispatchedAt: dispatched ? new Date(when.getTime() + 0.4 * 3600_000) : null,
          deliveredAt, cancelledAt: status === "CANCELLED" ? new Date(when.getTime() + 3600_000) : null,
          cancelReason: status === "CANCELLED" ? pick(["العميل لغى", "العنوان مش واضح", "مفيش رد على التليفون"]) : null,
          createdAt: when, updatedAt: deliveredAt ?? when });
        rows.deliveryLine.push(...lineRows);
        audit(cashierId, "delivery.create", "DeliveryOrder", orderId,
          `${code} توصيل إجمالي ${Math.round(total / 100)} ج`, when);
        if (dispatched && cost > 0) journal(deliveryDispatchJournal(cost), when, cashierId, orderId);
        if (status === "DELIVERED" && deliveredAt) {
          journal(deliveryDeliveredJournal(subtotal, fee, cost, paymentMethod), deliveredAt, cashierId, orderId);
          const points = pointsForSpend(total);
          cust.points += points; cust.visits += 1; cust.spent += total; cust.lastVisitAt = deliveredAt;
          if (points > 0) {
            rows.loyaltyTransaction.push({ id: uid("loy"), customerId: cust.id, kind: "EARN", points,
              valuePiasters: pointsValuePiasters(points), refType: "DeliveryOrder", refId: orderId,
              note: null, createdById: cashierId, createdAt: deliveredAt });
            journal(loyaltyEarnJournal(pointsValuePiasters(points)), deliveredAt, cashierId, orderId);
          }
          // استبدال أحيانًا لما الرصيد يكبر — قسيمة رصيد، مش كاش
          if (cust.points >= 200 && chance(0.3)) {
            const redeem = cust.points >= 300 && chance(0.5) ? 200 : 100;
            cust.points -= redeem;
            rows.loyaltyTransaction.push({ id: uid("loy"), customerId: cust.id, kind: "REDEEM",
              points: -redeem, valuePiasters: pointsValuePiasters(redeem),
              refType: null, refId: null, note: "استبدال برصيد عميل",
              createdById: cashierId, createdAt: deliveredAt });
            journal(loyaltyRedeemJournal(pointsValuePiasters(redeem)), deliveredAt, cashierId, cust.id);
          }
          audit(cashierId, "delivery.advance", "DeliveryOrder", orderId,
            `${code} اتسلّم واتقبض ${Math.round(total / 100)} ج`, deliveredAt);
        }
      }
    }
    if (weekdayOf(dayOffset) === 0 && dayOffset > startDay && (!isToday || nowHour >= 13)) {
      const drawing = egp(72000 + Math.round(rnd() * 24000));
      journal({ source: "owner-drawing", summary: "مسحوبات مالك أسبوعية", lines: [
        { account: "٣٠٢٠ مسحوبات مالك", debitPiasters: drawing, creditPiasters: 0 },
        { account: ACC.card, debitPiasters: 0, creditPiasters: drawing }] }, at(dayOffset, 13), owner.id);
      audit(owner.id, "owner.drawing", "System", null, `مسحوبات مالك ${Math.round(drawing / 100)} ج`, at(dayOffset, 13));
    }

    /* ----- مرتجعات وهالك ومصروفات درج ----- */
    for (const sale of daySales) {
      if (!chance(0.0075)) continue;
      const line = pick(sale.lines);
      const p = products.find((x) => x.id === line.productId)!;
      const qty = Math.min(line.qtyMilli, p.sellBy === "WEIGHT" ? 250 : 1000);
      if (qty <= 0) continue;
      const when = new Date(Math.min(NOW.getTime(), sale.when.getTime() + (1 + rnd() * 7) * 3600_000));
      const amount = Math.round(line.lineTotal * qty / line.qtyMilli);
      const lineCost = Math.round(line.lineCost * qty / line.qtyMilli);
      const restock = p.shelfLifeDays >= 3 && chance(0.7);
      const id = uid("ret"); const code = `مرتجع-${++returnSeq}`;
      const shift = dayShifts.find((s) => s.id === sale.shiftId);
      rows.saleReturn.push({ id, code, saleId: sale.id, branchId: sale.branchId, shiftId: sale.shiftId,
        refundMethod: sale.paymentMethod === "SPLIT" ? "CASH" : sale.paymentMethod,
        totalPiasters: amount, costPiasters: lineCost, restockedCostPiasters: restock ? lineCost : 0,
        reason: pick(["العميل غيّر رأيه", "صنف غلط في الفاتورة", "الطعم مش عاجبه", "زيادة عن الطلب"]),
        idempotencyKey: `seed-return-${returnSeq}`, createdById: shift?.userId ?? manager.id, createdAt: when });
      const retLineId = uid("retline");
      rows.saleReturnLine.push({ id: retLineId, returnId: id, saleLineId: line.id, productId: p.id,
        qtyMilli: qty, amountPiasters: amount, costPiasters: lineCost, restockedQtyMilli: restock ? qty : 0 });
      rows.saleReturnAllocation.push({ id: uid("retalloc"), returnLineId: retLineId, inventoryBatchId: null,
        qtyMilli: qty, restocked: restock, unitCostPiasters: Math.round(lineCost * 1000 / qty) });
      const saleLineRow = rows.saleLine.find((r) => r.id === line.id)!;
      saleLineRow.returnedQtyMilli = (saleLineRow.returnedQtyMilli as number) + qty;
      if (restock) {
        const b = addBatch({ branchId: sale.branchId, productId: p.id, ingredientId: null, productionBatchId: null,
          qtyMilli: qty, unitCostPiasters: Math.round(lineCost * 1000 / qty),
          producedAt: sale.when, expiresAt: at(dayOffset + Math.max(1, p.shelfLifeDays - 1), 22) });
        move(sale.branchId, b, "ADJUST", qty, "SaleReturn", id, shift?.userId ?? manager.id, when, "مرتجع رجع للعرض");
      }
      if (shift && (sale.paymentMethod === "CASH" || sale.paymentMethod === "SPLIT")) shift.cashRefunds += amount;
      journal(returnJournal(amount, restock ? lineCost : 0, lineCost,
        sale.paymentMethod === "SPLIT" ? "CASH" : sale.paymentMethod), when, manager.id, id);
      audit(shift?.userId ?? manager.id, "sale.return", "SaleReturn", id, `${code} رد ${Math.round(amount / 100)} ج`, when);
    }
    // هالك نهاية اليوم: صلاحية خلصت + تلف عرض، من التشغيلات نفسها
    if (!isToday || nowHour >= 22) {
      let wasteCostDay = 0, rawWasteCostDay = 0;
      for (const branch of shops) for (const p of products) {
        const expiring = batches.filter((b) => b.branchId === branch.id && b.productId === p.id
          && b.qtyMilli > 0 && b.expiresAt && b.expiresAt <= at(dayOffset, 23));
        for (const b of expiring) {
          const qty = b.qtyMilli; if (qty <= 0) continue;
          const cost = Math.round((qty / 1000) * b.unitCostPiasters);
          b.qtyMilli = 0; wasteCostDay += cost;
          move(branch.id, b, "WASTE", -qty, "Waste", `waste-${dayOffset}`, cashiersByBranch.get(branch.id)![1].id,
            at(dayOffset, 22.6), "صلاحية خلصت");
        }
        if (chance(0.16)) {
          const qty = p.sellBy === "WEIGHT" ? pick([250, 500]) : pick([1000, 2000, 3000]);
          const d = deduct(branch.id, p.id, null, qty, "WASTE", "Waste", `waste-${dayOffset}`,
            cashiersByBranch.get(branch.id)![0].id, at(dayOffset, 21.5),
            pick(["مكسور في العرض", "بايت آخر اليوم", "وقع في النقل الداخلي"]));
          wasteCostDay += d.cost;
        }
      }
      // خامات قصيرة الصلاحية خلصت في المصنع
      for (const b of batches.filter((x) => x.branchId === factory.id && x.ingredientId && x.qtyMilli > 0
        && x.expiresAt && x.expiresAt <= at(dayOffset, 23))) {
        const qty = b.qtyMilli; const cost = Math.round((qty / 1000) * b.unitCostPiasters);
        b.qtyMilli = 0; rawWasteCostDay += cost;
        move(factory.id, b, "WASTE", -qty, "Waste", `waste-${dayOffset}`, factoryPrep.id, at(dayOffset, 18), "صلاحية خامة خلصت");
      }
      if (wasteCostDay > 0) journal(wasteJournal(wasteCostDay), at(dayOffset, 22.8), manager.id);
      if (rawWasteCostDay > 0) journal({ source: "waste", summary: "هالك خامات منتهية الصلاحية", lines: [
        { account: ACC.waste, debitPiasters: rawWasteCostDay, creditPiasters: 0 },
        { account: ACC.raw, debitPiasters: 0, creditPiasters: rawWasteCostDay }] }, at(dayOffset, 22.8), factoryLead.id);
    }
    // مصروف درج صغير في وردية من كل فرع أحيانًا
    if (operating && cumElapsed > 0.25) for (const branch of shops) {
      if (!chance(0.4)) continue;
      const shift = pick(dayShifts.filter((s) => s.branchId === branch.id));
      if (!shift) continue;
      const amount = pick([60, 85, 120, 150, 220, 300]);
      const when = at(dayOffset, Math.min(shift.to - 0.5, shift.from + 2 + rnd() * 4));
      if (isToday && when > NOW) continue;
      expense(when, branch.id, pick(["مواصلات", "أكياس وتغليف طارئ", "صيانة بسيطة", "ضيافة"]),
        amount, shift.userId, "من درج الوردية");
      shift.drawerExp += egp(amount);
      drawerExpenses.set(shift.id, (drawerExpenses.get(shift.id) ?? 0) + egp(amount));
    }
    // قفل الورديات اللي خلصت: عدّ أعمى حوالين المتوقع الحقيقي
    for (const shift of dayShifts) {
      const ended = !isToday || nowHour >= shift.to;
      if (!ended) continue;
      const expected = shift.opening + shift.cashSales - shift.cashRefunds + shift.cakeCash - shift.drawerExp;
      const variance = chance(0.62) ? 0 : Math.round(gauss() * 28) * 100;
      shift.row.status = "CLOSED";
      shift.row.expectedCashPiasters = expected;
      shift.row.countedCashPiasters = expected + variance;
      shift.row.variancePiasters = variance;
      shift.row.closedAt = at(dayOffset, shift.to);
      shift.row.note = variance === 0 ? "مطابق" : variance < 0 ? "عجز بسيط — اتراجع مع المدير" : "زيادة — غالبًا باقي ما اتسلمش";
      audit(shift.userId, "shift.close", "Shift", shift.id,
        `وردية اتقفلت فرق ${Math.round(variance / 100)} ج`, at(dayOffset, shift.to));
      if (Math.abs(variance) >= egp(60))
        message(at(dayOffset, shift.to), "MANAGEMENT", "ALERT", "NORMAL", "فرق درج يستاهل نظرة",
          `فرق ${Math.round(variance / 100)} ج في وردية ${shops.find((b) => b.id === shift.branchId)!.name}.`,
          shift.branchId, shift.userId, manager.id, isToday ? null : 40);
    }

    /* ----- مصروفات دورية ومراسلات تشغيل ----- */
    const dayOfMonth = +cairoParts(at(dayOffset, 12)).day;
    if (dayOfMonth === 1 && (!isToday || nowHour >= 11)) {
      expense(at(dayOffset, 11), matafi.id, "إيجار", 18500, owner.id, "إيجار الشهر");
      expense(at(dayOffset, 11.2), jarhi.id, "إيجار", 15200, owner.id, "إيجار الشهر");
      expense(at(dayOffset, 11.4), abdulalim.id, "إيجار", 12400, owner.id, "إيجار الشهر");
      expense(at(dayOffset, 11.6), factory.id, "إيجار", 9800, owner.id, "إيجار المصنع");
    }
    if ([1, 15].includes(dayOfMonth) && (!isToday || nowHour >= 14)) {
      // أجور وتحويل إنتاج مستحق — سداد التزام التحويل مش مصروف مكرر
      const amount = egp(dayOfMonth === 1 ? 58500 : 51200);
      const id = uid("exp");
      rows.expense.push({ id, branchId: null, category: "مرتبات وأجور", amountPiasters: amount,
        note: dayOfMonth === 1 ? "مرتبات الشهر" : "سلفة نصف شهر", createdById: owner.id, createdAt: at(dayOffset, 14) });
      journal({ source: "conversion-pay", summary: "سداد أجور وتحويل إنتاج مستحق", lines: [
        { account: ACC.payable, debitPiasters: amount, creditPiasters: 0 },
        { account: ACC.card, debitPiasters: 0, creditPiasters: amount }] }, at(dayOffset, 14), owner.id, id);
    }
    if (dayOfMonth === 8 && (!isToday || nowHour >= 12)) {
      expense(at(dayOffset, 12), factory.id, "كهرباء وغاز", 9400 + Math.round(rnd() * 1600), manager.id, "فاتورة الشهر");
      for (const b of shops) expense(at(dayOffset, 12.3), b.id, "كهرباء ومياه", 2100 + Math.round(rnd() * 700), manager.id);
    }
    if (chance(0.1) && (!isToday || nowHour >= 13))
      expense(at(dayOffset, 13), pick([...shops, factory]).id, "صيانة",
        pick([450, 700, 1150, 1800, 2600]), manager.id, pick(["صيانة تلاجة عرض", "إصلاح فرن", "سباكة وكهرباء", "صيانة ميزان"]));
    if (weekdayOf(dayOffset) === 6 && (!isToday || nowHour >= 10))
      message(at(dayOffset, 10), "ALL", "ANNOUNCE", "NORMAL", "ترتيب أسبوع جديد",
        "راجعوا صلاحيات العرض قبل ذروة الجمعة، وأي صنف قرب يخلص يطلب من المصنع بدري.",
        null, manager.id, null, 72);
    if (chance(0.22) && operating && (!isToday || nowHour >= 12)) {
      const branch = pick(shops);
      message(at(dayOffset, Math.min(9 + rnd() * 8, isToday ? nowHour - 0.2 : 17)), "BRANCH", pick(["TASK", "REQUEST", "NOTE"]), chance(0.15) ? "URGENT" : "NORMAL",
        pick(["راجع علب المشكل", "تورتة النهاردة محتاجة متابعة", "نقص أكياس تغليف", "راجع صلاحية الجاتوه"]),
        pick(["العلب اللي قربت صلاحيتها تتحط قدام في العرض.", "كلم العميل أكد ميعاد الاستلام.",
          "ابعت طلب للمصنع قبل الضهر.", "اللي صلاحيته النهاردة يتعرض الأول."]),
        branch.id, manager.id, pick(cashiersByBranch.get(branch.id)!).id, isToday ? null : 20 + rnd() * 30);
    }
    if (chance(0.14) && operating && (!isToday || nowHour >= 10))
      message(at(dayOffset, Math.min(8 + rnd() * 6, isToday ? nowHour - 0.2 : 14)), "FACTORY", "REQUEST", "NORMAL", "طلب خامة قبل ما تخلص",
        "راجع القشطة والكريمة — الاستهلاك أعلى من المعتاد اليومين دول.",
        factory.id, factoryLead.id, manager.id, isToday ? null : 30);
    // فواتير معلقة تاريخية: اتستدعيت أو اتلغت، مش معلقة للأبد
    if (chance(0.3) && operating && cumElapsed > 0.3) {
      const branch = pick(shops);
      const cashier = pick(cashiersByBranch.get(branch.id)!);
      const p = weightedProduct(branch.code);
      const created = at(dayOffset, 12 + rnd() * 8);
      if (!isToday || created < NOW) rows.heldInvoice.push({ id: uid("held"), code: `معلقة-${++heldSeq}`,
        branchId: branch.id, userId: cashier.id, label: pick(["زبون راجع", "طلب تليفون", "عيلة بتختار"]),
        cartJson: JSON.stringify({ [p.id]: pick(qtyChoices.get(p.code)!) }), discountBps: 0,
        status: chance(0.75) ? "RECALLED" : "CANCELLED", createdAt: created,
        recalledAt: new Date(created.getTime() + (0.3 + rnd() * 2) * 3600_000) });
    }
  } // نهاية حلقة الأيام

  /* ----- حضور متراكم: ٧٥ يوم يغطوا الشهر اللي فات والحالي كاملين ----- */
  for (const emp of employees) {
    for (let dayOffset = -75; dayOffset <= 0; dayOffset++) {
      if (weekdayOf(dayOffset) === emp.restWeekday) continue; // يوم الراحة ما بيتسجلش
      if (dayOffset === 0 && (nowHour < OPEN_HOUR || chance(0.3))) continue; // لسه ما اتسجلش
      const roll = rnd();
      const status = roll < 0.03 ? "ABSENT" : roll < 0.05 ? "LEAVE" : roll < 0.14 ? "LATE" : "PRESENT";
      const when = at(dayOffset, 9, Math.floor(rnd() * 50));
      if (when > NOW) continue;
      rows.attendanceRecord.push({ id: uid("att"), employeeId: emp.id, branchId: emp.branchId,
        date: cairoDateKey(at(dayOffset, 12)), status,
        lateMinutes: status === "LATE" ? 10 + Math.floor(rnd() * 36) : 0,
        overtimeMinutes: status !== "ABSENT" && chance(0.18) ? 30 + Math.floor(rnd() * 91) : 0,
        note: status === "LEAVE" ? "إجازة مدفوعة" : null, markedById: manager.id,
        createdAt: when, updatedAt: when });
    }
  }
  /* مرتبات: سلف في نص الشهر، الشهر اللي فات اتصرف كامل أول الشهر،
   * والحالي دفعة جزئية لجزء من الفريق لو عدّى يوم ٢٠ — الباقي مستحق. */
  const periodOf = (key: string, delta: number) => {
    const [y, m] = key.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  };
  const dateAt = (dateKey: string, hour: number) => {
    for (let o = -80; o <= 1; o++) if (cairoDateKey(at(o, 12)) === dateKey) return at(o, hour);
    return null;
  };
  const currentPeriod = cairoPeriodKey(NOW);
  for (const emp of employees) {
    for (const [period, isCurrent] of [[periodOf(currentPeriod, -1), false], [currentPeriod, true]] as const) {
      const mine = rows.attendanceRecord.filter((r) =>
        r.employeeId === emp.id && String(r.date).startsWith(period));
      if (!mine.length) continue;
      let advances = 0;
      const advanceAt = dateAt(`${period}-12`, 12);
      if (advanceAt && advanceAt <= NOW && chance(0.42)) {
        advances = egp(pick([1000, 1500, 2000, 2500, 3000]));
        const id = uid("adv");
        rows.payrollAdvance.push({ id, employeeId: emp.id, periodKey: period,
          amountPiasters: advances, note: "سلفة نصف شهر", createdById: manager.id, createdAt: advanceAt });
        journal(payrollAdvanceJournal(advances), advanceAt, manager.id, id);
        audit(manager.id, "payroll.advance", "Employee", emp.id,
          `سلفة ${emp.name} ${Math.round(advances / 100)} ج`, advanceAt);
      }
      const net = payrollNet({ monthlyPiasters: emp.monthlyPiasters,
        paidDays: mine.filter((r) => r.status !== "ABSENT").length,
        absentDays: mine.filter((r) => r.status === "ABSENT").length,
        lateMinutes: mine.reduce((a, r) => a + (r.lateMinutes as number), 0),
        overtimeMinutes: mine.reduce((a, r) => a + (r.overtimeMinutes as number), 0),
        advancesPiasters: advances, scheduledDays: scheduledDaysInMonth(period, emp.restWeekday) });
      const payAt = isCurrent ? dateAt(`${period}-20`, 14) : dateAt(`${currentPeriod}-01`, 14);
      const shouldPay = payAt && payAt <= NOW && (!isCurrent || chance(0.55));
      if (!shouldPay || net.netPiasters <= 0) continue;
      const amount = isCurrent ? Math.round(net.netPiasters * 0.4 / 100) * 100 : net.netPiasters;
      const advanceClear = isCurrent ? Math.round(advances * 0.4) : advances;
      const id = uid("payroll");
      rows.payrollPayment.push({ id, employeeId: emp.id, periodKey: period, amountPiasters: amount,
        advanceClearPiasters: advanceClear, method: chance(0.6) ? "BANK" : "CASH",
        note: isCurrent ? "دفعة جزئية" : "مرتب الشهر كامل", createdById: manager.id, createdAt: payAt });
      rows.expense.push({ id: uid("exp"), branchId: emp.branchId, category: "مرتبات وأجور",
        amountPiasters: amount, note: `مرتب ${emp.name} ${period}`, createdById: manager.id, createdAt: payAt });
      journal(payrollPaymentJournal(amount, advanceClear, "BANK"), payAt, manager.id, id);
      audit(manager.id, "payroll.pay", "Employee", emp.id,
        `مرتب ${emp.name} ${period}: اتدفع ${Math.round(amount / 100)} ج`, payAt);
    }
  }

  /* ----- طابور ETA: مستندات آخر ١٠ أيام مجهّزة ومستنية بيانات التسجيل -----
   * بصدق: مفيش SUBMITTED في البذرة، وكم فاتورة شركة من غير رقم ضريبي
   * للمستلم واقعة FAILED لحد ما تتصلح. */
  {
    const cfg = { taxId: null, branchCode: null, activityCode: null, certificateReady: false };
    const linesBySale = new Map<string, Row[]>();
    for (const l of rows.saleLine) {
      if (!linesBySale.has(l.saleId as string)) linesBySale.set(l.saleId as string, []);
      linesBySale.get(l.saleId as string)!.push(l);
    }
    const etaDocs: Row[] = [];
    const recentSales = rows.sale.filter((x) => (x.createdAt as Date) >= at(-10, 0))
      .sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime());
    const stride = Math.max(1, Math.floor(recentSales.length / 220));
    recentSales.filter((_, i) => i % stride === 0).slice(0, 220).forEach((sale, i) => {
      const kind = i % 37 === 36 ? "INVOICE" : "RECEIPT";
      const doc = { kind, internalId: sale.code as string, issuedAt: sale.createdAt as Date,
        totalPiasters: sale.totalPiasters as number, discountPiasters: sale.discountPiasters as number,
        receiverName: kind === "INVOICE" ? "شركة مناسبات الفيوم" : null, receiverTaxId: null,
        lines: (linesBySale.get(sale.id as string) ?? []).map((l) => {
          const p = products.find((x) => x.id === l.productId)!;
          return { description: p.name, itemCode: p.code, unitType: p.sellBy === "WEIGHT" ? "KGM" : "EA",
            qtyMilli: l.qtyMilli as number, unitPricePiasters: l.unitPricePiasters as number,
            lineTotalPiasters: l.lineTotalPiasters as number };
        }) };
      const payload = buildEtaPayload(cfg, doc);
      const verdict = validateEtaDocument(cfg, doc);
      const createdAt = new Date(Math.min(NOW.getTime(), (sale.createdAt as Date).getTime() + 3600_000));
      etaDocs.push({ id: uid("eta"), code: "", kind, saleId: sale.id, deliveryOrderId: null,
        branchId: sale.branchId, internalId: doc.internalId, status: verdict.status,
        totalPiasters: doc.totalPiasters, payloadJson: JSON.stringify(payload),
        payloadHash: etaPayloadHash(payload), attempts: 1 + Math.floor(rnd() * 3),
        lastError: verdict.error, nextRetryAt: new Date(NOW.getTime() + (2 + rnd() * 20) * 3600_000),
        etaUuid: null, submittedAt: null, createdById: manager.id, createdAt, updatedAt: createdAt });
    });
    const deliveredOrders = rows.deliveryOrder.filter((x) => x.status === "DELIVERED"
      && (x.deliveredAt as Date) >= at(-10, 0))
      .sort((a, b) => (b.deliveredAt as Date).getTime() - (a.deliveredAt as Date).getTime());
    const dStride = Math.max(1, Math.floor(deliveredOrders.length / 40));
    deliveredOrders.filter((_, i) => i % dStride === 0).slice(0, 40).forEach((order) => {
      const doc = { kind: "RECEIPT", internalId: order.code as string,
        issuedAt: order.deliveredAt as Date, totalPiasters: order.totalPiasters as number,
        deliveryFeePiasters: order.deliveryFeePiasters as number,
        receiverName: order.customerName as string, receiverTaxId: null,
        lines: rows.deliveryLine.filter((l) => l.orderId === order.id).map((l) => {
          const p = products.find((x) => x.id === l.productId)!;
          return { description: p.name, itemCode: p.code, unitType: p.sellBy === "WEIGHT" ? "KGM" : "EA",
            qtyMilli: l.qtyMilli as number, unitPricePiasters: l.unitPricePiasters as number,
            lineTotalPiasters: l.lineTotalPiasters as number };
        }) };
      const payload = buildEtaPayload(cfg, doc);
      const verdict = validateEtaDocument(cfg, doc);
      const createdAt = new Date(Math.min(NOW.getTime(), (order.deliveredAt as Date).getTime() + 3600_000));
      etaDocs.push({ id: uid("eta"), code: "", kind: "RECEIPT", saleId: null, deliveryOrderId: order.id,
        branchId: order.branchId, internalId: doc.internalId, status: verdict.status,
        totalPiasters: doc.totalPiasters, payloadJson: JSON.stringify(payload),
        payloadHash: etaPayloadHash(payload), attempts: 1 + Math.floor(rnd() * 3),
        lastError: verdict.error, nextRetryAt: new Date(NOW.getTime() + (2 + rnd() * 20) * 3600_000),
        etaUuid: null, submittedAt: null, createdById: manager.id, createdAt, updatedAt: createdAt });
    });
    etaDocs.sort((a, b) => (a.createdAt as Date).getTime() - (b.createdAt as Date).getTime());
    etaDocs.forEach((d, i) => { d.code = `ETA-${i + 1}`; });
    rows.etaDocument.push(...etaDocs);
  }
  for (const c of customerStates)
    rows.customer.push({ id: c.id, name: c.name, phone: c.phone, address: c.address,
      points: c.points, visits: c.visits, spentPiasters: c.spent, lastVisitAt: c.lastVisitAt,
      active: true, createdAt: c.createdAt, updatedAt: c.lastVisitAt ?? c.createdAt });

  /* ----- الحالة الحالية: اللي مستني تصرف فعلًا دلوقتي ----- */
  if (nowHour >= OPEN_HOUR && nowHour < CLOSE_HOUR) for (const branch of shops.slice(0, 2)) {
    const cashier = cashiersByBranch.get(branch.id)![Math.abs(0) % 2];
    const p = prod(branch.code === "matafi" ? "mixed-box" : "gateau-choc");
    rows.heldInvoice.push({ id: uid("held"), code: `معلقة-${++heldSeq}`, branchId: branch.id,
      userId: cashier.id, label: branch.code === "matafi" ? "أم يوسف — راجعة" : "طلب تليفون",
      cartJson: JSON.stringify({ [p.id]: branch.code === "matafi" ? 2000 : 6000 }),
      discountBps: 0, status: "HELD", createdAt: new Date(NOW.getTime() - 18 * 60000), recalledAt: null });
  }
  // تنبيهات طالعة من المخزون الحي نفسه
  for (const branch of shops) for (const p of products) {
    const stock = stockOf(branch.id, p.id);
    if (stock > 0 && stock < p.minStockQtyMilli * 0.55) {
      message(new Date(NOW.getTime() - 50 * 60000), "BRANCH", "ALERT", "URGENT",
        `${p.name} قرب يخلص في ${branch.name}`,
        `الباقي أقل من حد الأمان — اطلب تحويل من المصنع أو وازن من فرع تاني.`,
        branch.id, manager.id, cashiersByBranch.get(branch.id)![0].id, null);
      break;
    }
  }
  const dueToday = cakeStates.filter((c) => c.pickupDay === 0 && !["DELIVERED", "CANCELLED"].includes(c.status));
  if (dueToday.length) message(new Date(NOW.getTime() - 35 * 60000), "FACTORY", "TASK", "URGENT",
    `تورت النهاردة: ${arDigits(dueToday.length)}`, "راجع الكتابة والميعاد لكل طلب قبل ما يطلع للفرع.",
    factory.id, manager.id, factoryLead.id, null);
  // فاتورة أوفلاين مرفوضة واحدة مستنية مراجعة + اتنين اتحسموا قبل كده
  const dlCashier = cashiersByBranch.get(jarhi.id)![0];
  rows.syncDeadLetter.push(
    { id: uid("dl"), idempotencyKey: "seed-deadletter-open", userId: dlCashier.id, branchId: jarhi.id,
      deviceKeyId: null, queueHash: null,
      payloadJson: JSON.stringify({ branchId: jarhi.id, lines: [{ productId: prod("kunafa").id, qtyMilli: 500 }],
        paidPiasters: egp(150), paymentMethod: "CASH", idempotencyKey: "seed-deadletter-open",
        clientCreatedAt: new Date(NOW.getTime() - 26 * 3600_000).toISOString() }),
      error: "المخزون مش كفاية للكمية دي — مراجعة بشرية", status: "OPEN", attempts: 2,
      firstSeenAt: new Date(NOW.getTime() - 25 * 3600_000), lastSeenAt: new Date(NOW.getTime() - 3 * 3600_000),
      resolvedById: null, resolvedAt: null, resolutionNote: null },
    { id: uid("dl"), idempotencyKey: "seed-deadletter-done", userId: dlCashier.id, branchId: jarhi.id,
      deviceKeyId: null, queueHash: null, payloadJson: "{}",
      error: "سلسلة طابور الأوفلاين مقطوعة — مراجعة بشرية", status: "DISCARDED", attempts: 1,
      firstSeenAt: at(-6, 21), lastSeenAt: at(-6, 21), resolvedById: manager.id,
      resolvedAt: at(-5, 11), resolutionNote: "استبعدها المدير بعد المراجعة — فاتورة مكررة" },
  );

  /* ---------- الحفظ بترتيب العلاقات ---------- */
  for (const b of batches) rows.inventoryBatch.push({ id: b.id, branchId: b.branchId,
    productId: b.productId, ingredientId: b.ingredientId, productionBatchId: b.productionBatchId,
    qtyMilli: b.qtyMilli, unitCostPiasters: b.unitCostPiasters, producedAt: b.producedAt,
    expiresAt: b.expiresAt, createdAt: b.producedAt });
  // تدقيق مربوط بالسلسلة بنفس حساب النظام
  const AR = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
  const arabize = (s: string) => s.replace(/[0-9]/g, (d) => AR[Number(d)]);
  for (const e of auditQueue) if (e.at > NOW) e.at = NOW; // مفيش تدقيق في المستقبل
auditQueue.sort((a, b) => a.at.getTime() - b.at.getTime());
  let prevHash = "GENESIS";
  auditQueue.forEach((e, i) => {
    const seq = i + 1; const summary = arabize(e.summary);
    const hash = auditHash({ seq, prevHash, actorId: e.actorId, action: e.action, entity: e.entity,
      entityId: e.entityId, summary, createdAt: e.at });
    rows.auditEvent.push({ id: uid("audit"), seq, actorId: e.actorId, action: e.action, entity: e.entity,
      entityId: e.entityId, summary, prevHash, hash, hashVersion: 1, createdAt: e.at });
    prevHash = hash;
  });
  const insert = async (model: string, data: Row[]) => {
    for (let i = 0; i < data.length; i += 800)
      await (db as unknown as Record<string, { createMany: (a: { data: Row[] }) => Promise<unknown> }>)[model]
        .createMany({ data: data.slice(i, i + 800) });
  };
  await insert("productionBatch", rows.productionBatch);
  await insert("inventoryBatch", rows.inventoryBatch);
  await insert("transfer", rows.transfer);
  await insert("transferLine", rows.transferLine);
  await insert("transferLineAllocation", rows.transferLineAllocation);
  await insert("shift", rows.shift);
  await insert("sale", rows.sale);
  await insert("saleLine", rows.saleLine);
  await insert("salePayment", rows.salePayment);
  await insert("saleReturn", rows.saleReturn);
  await insert("saleReturnLine", rows.saleReturnLine);
  await insert("saleReturnAllocation", rows.saleReturnAllocation);
  await insert("heldInvoice", rows.heldInvoice);
  await insert("cakeOrder", rows.cakeOrder);
  await insert("expense", rows.expense);
  await insert("purchase", rows.purchase);
  await insert("purchaseLine", rows.purchaseLine);
  await insert("supplierPayment", rows.supplierPayment);
  await insert("workMessage", rows.workMessage);
  await insert("journalEntry", rows.journalEntry);
  await insert("journalLine", rows.journalLine);
  await insert("stockMovement", rows.stockMovement);
  await insert("auditEvent", rows.auditEvent);
  await insert("syncDeadLetter", rows.syncDeadLetter);
  await insert("attendanceRecord", rows.attendanceRecord);
  await insert("payrollAdvance", rows.payrollAdvance);
  await insert("payrollPayment", rows.payrollPayment);
  await insert("customer", rows.customer);
  await insert("deliveryOrder", rows.deliveryOrder);
  await insert("deliveryLine", rows.deliveryLine);
  await insert("loyaltyTransaction", rows.loyaltyTransaction);
  await insert("etaDocument", rows.etaDocument);
  for (const i of ingredients)
    await db.ingredient.update({ where: { id: i.id }, data: { costPiastersPerUnit: ingCostNow.get(i.id) } });
  for (const [key, value] of [["shopName", "حلواني الملكة"], ["demoData", "1"], ["wasteLimitBps", "300"]] as const)
    await db.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
  await db.setting.deleteMany({ where: { key: "seedInProgress" } }); // اكتمل الزرع

  const salesTotal = rows.sale.reduce((a, s) => a + (s.totalPiasters as number), 0);
  console.log(`اتزرع تاريخ متراكم ${HISTORY_DAYS} يوم + النهاردة لحد ${nowParts.hour}:${nowParts.minute} قاهرة:`);
  console.log(`${rows.sale.length} فاتورة (${Math.round(salesTotal / 100).toLocaleString("en")} ج) · ` +
    `${rows.productionBatch.length} تشغيلة · ${rows.transfer.length} تحويل · ${rows.cakeOrder.length} طلب تورتة · ` +
    `${rows.purchase.length} شراء خامات · ${rows.shift.length} وردية · ${rows.saleReturn.length} مرتجع · ` +
    `${rows.workMessage.length} رسالة · ${rows.journalEntry.length} قيد · ${rows.auditEvent.length} حدث تدقيق`);
  console.log(`نمو: ${employees.length} موظف · ${rows.attendanceRecord.length} سجل حضور · ` +
    `${rows.deliveryOrder.length} طلب توصيل · ${rows.customer.length} عميل ولاء · ` +
    `${rows.etaDocument.length} مستند ETA في الطابور (ولا واحد اتبعت)`);
  console.log("أرقام تجريبية: المالك 123456 · مدير 222222 · مصنع 3333 · كاشير 4444/5555/6666");
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => db.$disconnect());
