/**
 * بيانات تجريبية للعرض فقط — كل الأسعار والكميات والمبيعات محاكاة.
 * البحث (research/01) لم يجد أسعارًا منشورة لهذه السلسلة؛ أسماء الفروع
 * والأصناف من منشورات العلامة، والأرقام ليست بيانات العميل الحقيقية.
 * إعادة الزرع محروسة: من غير --force ما بيمسحش حاجة.
 */
import { makeClient } from "../src/lib/infra/db";
import { hashPin } from "../src/lib/infra/auth";
import { saleJournal, depositJournal, expenseJournal, purchaseJournal } from "../src/lib/domain/accounting";
import { writeAudit } from "../src/lib/infra/audit";
import path from "node:path";

// بذرة عرض بس: ممنوعة في إنتاج حقيقي إلا بتصريح صريح (أرقام دخول معروفة).
if (process.env.NODE_ENV === "production" && process.env.ALMALEKA_ALLOW_DEMO_SEED !== "1")
  throw new Error("بذرة العرض ممنوعة في الإنتاج — استعمل scripts/bootstrap-owner.ts");
const db = makeClient();

// عشوائي حتمي: نفس البذرة = نفس البيانات كل مرة
let seedState = 20261225;
const rnd = () => { seedState = (seedState * 1103515245 + 12345) % 2147483648; return seedState / 2147483648; };
const pick = <T,>(arr: T[]) => arr[Math.floor(rnd() * arr.length)];
const egp = (v: number) => Math.round(v * 100);
const day = (offset: number, hour = 12, min = 0) => {
  const d = new Date(); d.setDate(d.getDate() + offset); d.setHours(hour, min, 0, 0); return d;
};

async function main() {
  const force = process.argv.includes("--force");
  const existing = await db.branch.count();
  if (existing > 0 && !force) {
    console.log("القاعدة فيها بيانات أصلًا — إعادة الزرع محتاجة --force (بيمسح الكل).");
    return;
  }
  if (force) {
    for (const m of ["saleReturnLine", "saleReturn", "salePayment", "heldInvoice", "workMessage",
      "journalLine", "journalEntry", "syncDeadLetter", "deviceKey", "stepUpGrant", "rateLimit",
      "saleLine", "sale", "stockMovement", "transferLine", "transfer", "cakeOrder",
      "shift", "expense", "purchaseLine", "purchase", "supplierPayment", "supplier", "inventoryBatch",
      "productionBatch", "recipeLine", "recipe", "product", "category", "ingredient",
      "auditEvent", "session", "user", "branch", "setting"] as const) {
      await (db as unknown as Record<string, { deleteMany: () => Promise<unknown> }>)[m].deleteMany();
    }
  }

  const branches = await Promise.all([
    db.branch.create({ data: { code: "matafi", name: "ميدان المطافي", dailyTargetPiasters: egp(22000) } }),
    db.branch.create({ data: { code: "jarhi", name: "سيراميك الجارحي", dailyTargetPiasters: egp(20000) } }),
    db.branch.create({ data: { code: "abdulalim", name: "مسجد الشيخ عبد العليم", dailyTargetPiasters: egp(16000) } }),
    db.branch.create({ data: { code: "factory", name: "المصنع", kind: "FACTORY", dailyTargetPiasters: egp(12000) } }),
  ]);
  const [matafi, jarhi, abdulalim, factory] = branches;
  const shops = [matafi, jarhi, abdulalim];

  // مستخدمون تجريبيون — الأرقام دي للعرض بس، وكلها mustChangePin
  const users = await Promise.all([
    db.user.create({ data: { name: "المالك", loginCode: "owner", role: "OWNER", pinHash: hashPin("123456"), mustChangePin: true } }),
    db.user.create({ data: { name: "مدير التشغيل", loginCode: "admin", role: "ADMIN", pinHash: hashPin("222222"), mustChangePin: true } }),
    db.user.create({ data: { name: "مسؤول المصنع", loginCode: "factory", role: "FACTORY", branchId: factory.id, pinHash: hashPin("3333"), mustChangePin: true } }),
    db.user.create({ data: { name: "محمود س.", loginCode: "matafi1", role: "CASHIER", branchId: matafi.id, pinHash: hashPin("4444"), mustChangePin: true } }),
    db.user.create({ data: { name: "أحمد ر.", loginCode: "jarhi1", role: "CASHIER", branchId: jarhi.id, pinHash: hashPin("5555"), mustChangePin: true } }),
    db.user.create({ data: { name: "كريم ع.", loginCode: "abdulalim1", role: "CASHIER", branchId: abdulalim.id, pinHash: hashPin("6666"), mustChangePin: true } }),
  ]);
  const [owner, , factoryUser, ...cashiers] = users;

  const cats = await Promise.all(["شرقي", "غربي", "تورت وعلب"].map((name, i) =>
    db.category.create({ data: { name, sort: i } })));
  const catOf = (n: string) => cats.find((c) => c.name === n)!.id;

  // أصناف وأسعار تجريبية (مش أسعار الملكة الحقيقية)
  const productDefs: [string, string, string, string, number, number, number][] = [
    // code, name, cat, sellBy, price EGP, shelfDays, minStockQtyMilli
    ["basbousa", "بسبوسة سمن بلدي", "شرقي", "WEIGHT", 220, 4, 10000],
    ["kunafa", "كنافة بالقشطة", "شرقي", "WEIGHT", 260, 2, 6000],
    ["gullash", "جلاش مكسرات", "شرقي", "WEIGHT", 340, 4, 5000],
    ["harissa", "هريسة بندق", "شرقي", "WEIGHT", 240, 5, 4000],
    ["meshabek", "مشبك", "شرقي", "WEIGHT", 160, 6, 3000],
    ["baklava", "بقلاوة فستق", "شرقي", "WEIGHT", 520, 7, 4000],
    ["gateau-choc", "جاتوه شوكولاتة", "غربي", "PIECE", 45, 3, 60000],
    ["gateau-fruit", "جاتوه فواكه", "غربي", "PIECE", 50, 2, 40000],
    ["eclair", "إكلير", "غربي", "PIECE", 40, 2, 30000],
    ["mille", "ميل فاي", "غربي", "PIECE", 48, 3, 20000],
    ["swiss", "سويسرول", "غربي", "PIECE", 38, 3, 20000],
    ["tart", "تارت فواكه", "غربي", "PIECE", 55, 2, 20000],
    ["mixed-box", "علبة مشكل شرقي ١ كجم", "تورت وعلب", "BOX", 310, 7, 15000],
    ["mixed-half", "علبة مشكل شرقي ½ كجم", "تورت وعلب", "BOX", 165, 7, 15000],
    ["bonboniere", "بونبونيرة شوكولاتة", "تورت وعلب", "BOX", 280, 21, 10000],
    ["dates", "تمر بالشوكولاتة", "تورت وعلب", "BOX", 195, 14, 10000],
    ["cake-small", "تورتة جاهزة صغيرة", "تورت وعلب", "PIECE", 320, 2, 4000],
    ["cake-med", "تورتة جاهزة وسط", "تورت وعلب", "PIECE", 480, 2, 3000],
  ];
  const products = await Promise.all(productDefs.map(([code, name, cat, sellBy, price, shelf, min]) =>
    db.product.create({
      data: { code, name, categoryId: catOf(cat), sellBy, pricePiasters: egp(price), shelfLifeDays: shelf, minStockQtyMilli: min },
    })));
  const prod = (code: string) => products.find((p) => p.code === code)!;

  const ingredientDefs: [string, string, string, number, number][] = [
    // code, name, baseUnit, cost EGP/unit, minStockQtyMilli
    ["semolina", "سميد", "KG", 36, 50000], ["ghee", "سمن بلدي", "KG", 480, 30000],
    ["sugar", "سكر", "KG", 38, 100000], ["oil", "زيت", "LITER", 95, 40000],
    ["flour", "دقيق", "KG", 25, 80000], ["milk", "لبن", "LITER", 40, 30000],
    ["coconut", "جوز هند", "KG", 192, 10000], ["hazelnut", "بندق", "KG", 600, 8000],
    ["kunafa-dough", "كنافة شعر", "KG", 80, 20000], ["qashta", "قشطة بلدي", "KG", 220, 15000],
    ["pistachio", "فستق", "KG", 1100, 5000], ["egg", "بيض", "PIECE", 5.5, 300000],
    ["cocoa", "كاكاو", "KG", 400, 8000], ["cream", "كريمة خفق", "LITER", 180, 20000],
    ["chocolate", "شوكولاتة خام", "KG", 400, 15000], ["butter", "زبدة", "KG", 420, 15000],
    ["syrup", "شربات", "KG", 37, 30000], ["nuts-mix", "مكسرات مشكلة", "KG", 650, 10000],
  ];
  const ingredients = await Promise.all(ingredientDefs.map(([code, name, baseUnit, cost, min]) =>
    db.ingredient.create({ data: { code, name, baseUnit, costPiastersPerUnit: egp(cost), minStockQtyMilli: min } })));
  const ing = (code: string) => ingredients.find((i) => i.code === code)!;

  const recipeDefs: {
    product: string; label: string; yieldMilli: number; labour: number; packaging: number;
    overhead: number; wasteBps: number; lines: [string, number][];
  }[] = [
    { product: "basbousa", label: "صاج ٤٠×٦٠", yieldMilli: 4200, labour: 85, packaging: 36, overhead: 44, wasteBps: 240,
      lines: [["semolina", 1600], ["ghee", 550], ["sugar", 900], ["milk", 600], ["coconut", 250], ["hazelnut", 120], ["syrup", 1100]] },
    { product: "kunafa", label: "صاج ٤٠×٦٠", yieldMilli: 3800, labour: 110, packaging: 36, overhead: 44, wasteBps: 310,
      lines: [["kunafa-dough", 1400], ["ghee", 500], ["qashta", 900], ["milk", 500], ["sugar", 350], ["pistachio", 60], ["syrup", 900]] },
    { product: "gateau-choc", label: "تشغيلة ٨٠ قطعة", yieldMilli: 80000, labour: 190, packaging: 95, overhead: 70, wasteBps: 460,
      lines: [["flour", 1200], ["egg", 40000], ["sugar", 1100], ["cocoa", 350], ["cream", 1600], ["chocolate", 800], ["butter", 500]] },
    { product: "gullash", label: "صاج ٤٠×٦٠", yieldMilli: 3800, labour: 95, packaging: 36, overhead: 44, wasteBps: 200,
      lines: [["flour", 900], ["ghee", 450], ["nuts-mix", 500], ["sugar", 400], ["syrup", 800], ["oil", 150]] },
    { product: "harissa", label: "صاج ٤٠×٦٠", yieldMilli: 4200, labour: 80, packaging: 36, overhead: 44, wasteBps: 220,
      lines: [["semolina", 1500], ["ghee", 500], ["sugar", 850], ["milk", 500], ["hazelnut", 200], ["syrup", 1000]] },
    { product: "gateau-fruit", label: "تشغيلة ٦٠ قطعة", yieldMilli: 60000, labour: 170, packaging: 80, overhead: 70, wasteBps: 520,
      lines: [["flour", 1000], ["egg", 30000], ["sugar", 900], ["cream", 1800], ["milk", 400], ["butter", 400]] },
  ];
  const recipes = [];
  for (const r of recipeDefs) {
    recipes.push(await db.recipe.create({
      data: {
        productId: prod(r.product).id, batchLabel: r.label, yieldQtyMilli: r.yieldMilli,
        labourPiasters: egp(r.labour), packagingPiasters: egp(r.packaging),
        overheadPiasters: egp(r.overhead), expectedWasteBps: r.wasteBps,
        lines: { create: r.lines.map(([code, qtyMilli]) => ({ ingredientId: ing(code).id, qtyMilli })) },
      },
    }));
  }

  // مخزون خامات المصنع
  await db.inventoryBatch.createMany({
    data: ingredients.map((i) => ({
      branchId: factory.id, ingredientId: i.id,
      qtyMilli: i.minStockQtyMilli * (3 + Math.floor(rnd() * 4)),
      unitCostPiasters: i.costPiastersPerUnit, producedAt: day(-3), expiresAt: day(20 + Math.floor(rnd() * 30)),
    })),
  });
  // مخزون منتجات الفروع: تشغيلة قربت تنتهي + تشغيلة أجدد (FEFO له معنى)
  const unitCostOf = (p: (typeof products)[number]) => Math.round(p.pricePiasters * 0.68);
  const invRows = [];
  for (const b of shops) {
    for (const p of products) {
      const base = p.sellBy === "WEIGHT" ? 6000 + Math.floor(rnd() * 9000)
        : p.code.startsWith("cake") ? 3000 + Math.floor(rnd() * 4000)
        : p.sellBy === "BOX" ? 12000 + Math.floor(rnd() * 20000)
        : 30000 + Math.floor(rnd() * 60000);
      invRows.push({
        branchId: b.id, productId: p.id, qtyMilli: Math.round(base * 0.35),
        unitCostPiasters: unitCostOf(p), producedAt: day(-1, 18),
        expiresAt: p.code === "gateau-fruit" && b.code === "jarhi" ? day(0, 23) : day(Math.max(1, p.shelfLifeDays - 1), 23),
      });
      invRows.push({
        branchId: b.id, productId: p.id, qtyMilli: base,
        unitCostPiasters: unitCostOf(p), producedAt: day(0, 7), expiresAt: day(p.shelfLifeDays, 23),
      });
    }
  }
  // كنافة عبد العليم قليلة فعلًا (تنبيه حقيقي من البيانات)
  for (const row of invRows) {
    if (row.branchId === abdulalim.id && row.productId === prod("kunafa").id) row.qtyMilli = Math.round(row.qtyMilli * 0.12);
  }
  await db.inventoryBatch.createMany({ data: invRows });

  // هالك فروع حقيقي آخر أسبوع (حركات + خصم من التشغيلة) — كل فرع برقمه
  const wasteDefs: [string, string, number, string][] = [
    ["matafi", "basbousa", 2000, "بايت آخر اليوم"], ["matafi", "gateau-choc", 12000, "مكسور في العرض"],
    ["jarhi", "gateau-fruit", 30000, "صلاحية خلصت"], ["jarhi", "kunafa", 1500, "بايت آخر اليوم"],
    ["abdulalim", "kunafa", 1000, "حواف صاج"], ["abdulalim", "eclair", 20000, "صلاحية خلصت"],
  ];
  for (const [bCode, pCode, qty, reason] of wasteDefs) {
    const batch = await db.inventoryBatch.findFirst({
      where: { branchId: branches.find((x) => x.code === bCode)!.id, productId: prod(pCode).id, qtyMilli: { gt: qty } },
      orderBy: { expiresAt: "asc" },
    });
    if (!batch) continue;
    await db.inventoryBatch.update({ where: { id: batch.id }, data: { qtyMilli: batch.qtyMilli - qty } });
    await db.stockMovement.create({ data: {
      branchId: batch.branchId, inventoryBatchId: batch.id, productId: batch.productId,
      kind: "WASTE", qtyMilli: -qty, refType: "Waste", reason, createdAt: day(-2, 22),
    } });
  }

  // ورديات: مفتوحة النهاردة + مقفولة أمس بفرق
  const openShifts = [];
  for (let i = 0; i < shops.length; i++) {
    openShifts.push(await db.shift.create({
      data: { branchId: shops[i].id, userId: cashiers[i].id, openingCashPiasters: egp(1000), openedAt: day(0, 8) },
    }));
    await db.shift.create({
      data: {
        branchId: shops[i].id, userId: cashiers[i].id, status: "CLOSED",
        openingCashPiasters: egp(1000), expectedCashPiasters: egp(11230 - i * 1600),
        countedCashPiasters: egp(11230 - i * 1600) + (i === 1 ? egp(-45) : egp(10)),
        variancePiasters: i === 1 ? egp(-45) : egp(10),
        openedAt: day(-1, 8), closedAt: day(-1, 23),
      },
    });
  }

  for (let d = 2; d <= 7; d++) {
    for (let i = 0; i < shops.length; i++) {
      const expected = egp(9000 + Math.floor(rnd() * 3500));
      const variance = pick([0, 0, egp(-30), egp(15), egp(-60), egp(5)]);
      await db.shift.create({
        data: {
          branchId: shops[i].id, userId: cashiers[i].id, status: "CLOSED",
          openingCashPiasters: egp(1000), expectedCashPiasters: expected,
          countedCashPiasters: expected + variance, variancePiasters: variance,
          openedAt: day(-d, 8), closedAt: day(-d, 23),
        },
      });
    }
  }

  // مبيعات ٢٥ يوم (النهاردة على الورديات المفتوحة)
  const saleRows = [], lineRows = [], paymentRows = [];
  let saleSeq = 0;
  const sellable = products.filter((p) => !p.code.startsWith("cake"));
  for (let d = 24; d >= 0; d--) {
    for (let bi = 0; bi < shops.length; bi++) {
      const target = shops[bi].dailyTargetPiasters / 100;
      const invoices = d === 0 ? 150 + Math.floor(rnd() * 60) : 110 + Math.floor(rnd() * 70);
      const dayFactor = (0.72 + rnd() * 0.34) * (d === 0 ? 0.92 : 1);
      const avg = (target * dayFactor) / invoices;
      for (let s = 0; s < invoices; s++) {
        saleSeq++;
        const id = `seed-sale-${saleSeq}`;
        const nLines = 1 + Math.floor(rnd() * 3);
        let total = 0, cost = 0;
        for (let li = 0; li < nLines; li++) {
          const p = pick(sellable);
          const qtyMilli = p.sellBy === "WEIGHT" ? pick([250, 500, 500, 750, 1000]) : pick([1000, 1000, 2000, 3000, 6000]);
          const lineTotal = Math.round((qtyMilli / 1000) * p.pricePiasters * (avg / 720));
          const lineCost = Math.round(lineTotal * 0.68);
          total += lineTotal; cost += lineCost;
          lineRows.push({
            id: `seed-line-${saleSeq}-${li}`, saleId: id, productId: p.id, qtyMilli,
            unitPricePiasters: p.pricePiasters, lineTotalPiasters: lineTotal, lineCostPiasters: lineCost,
          });
        }
        const pay = rnd();
        saleRows.push({
          id, code: `فاتورة-${saleSeq}`, branchId: shops[bi].id, userId: cashiers[bi].id,
          shiftId: d === 0 ? openShifts[bi].id : null,
          paymentMethod: pay < 0.62 ? "CASH" : pay < 0.85 ? "CARD" : "WALLET",
          totalPiasters: total, costPiasters: cost, paidPiasters: total, changePiasters: 0,
          idempotencyKey: `seed-${saleSeq}`, offline: false,
          createdAt: day(-d, 8 + Math.floor(rnd() * 14), Math.floor(rnd() * 60)),
        });
        paymentRows.push({ id: `seed-pay-${saleSeq}`, saleId: id, method: pay < 0.62 ? "CASH" : pay < 0.85 ? "CARD" : "WALLET", amountPiasters: total });
      }
    }
  }
  for (let i = 0; i < saleRows.length; i += 1000) await db.sale.createMany({ data: saleRows.slice(i, i + 1000) });
  for (let i = 0; i < paymentRows.length; i += 1000) await db.salePayment.createMany({ data: paymentRows.slice(i, i + 1000) });
  for (let i = 0; i < lineRows.length; i += 1000) await db.saleLine.createMany({ data: lineRows.slice(i, i + 1000) });

  // تشغيلات إنتاج: النهاردة + هالك آخر أسبوعين
  let prodSeq = 0;
  const wasteReasons = ["بايت آخر اليوم", "حواف صاج", "مكسور في النقل", "تذوق وعينات", "زيادة إنتاج"];
  for (let d = 13; d >= 0; d--) {
    for (const r of recipes.slice(0, d === 0 ? recipes.length : 3)) {
      prodSeq++;
      const p = products.find((x) => x.id === r.productId)!;
      const batchCount = 2 + Math.floor(rnd() * 4);
      const expected = r.yieldQtyMilli * batchCount;
      const wastePct = (r.expectedWasteBps / 100) * (0.45 + rnd() * 0.75);
      const waste = Math.round(expected * wastePct / 100);
      const totalCost = Math.round(expected / 1000 * unitCostOf(p));
      await db.productionBatch.create({
        data: {
          code: `إنت-${prodSeq}`, recipeId: r.id, productId: p.id, branchId: factory.id,
          createdById: factoryUser.id, batchCount, expectedQtyMilli: expected,
          actualQtyMilli: expected - waste, wasteQtyMilli: waste,
          wasteReason: pick(wasteReasons), ingredientCostPiasters: Math.round(totalCost * 0.82),
          totalCostPiasters: totalCost,
          unitCostPiasters: Math.round(totalCost * 1000 / Math.max(1, expected - waste)),
          status: "DONE", createdAt: day(-d, 6 + Math.floor(rnd() * 6)),
        },
      });
    }
  }

  // تحويلات بحالات مختلفة
  const transferDefs: [string, string, string, [string, number][], string | null][] = [
    ["factory", "matafi", "RECEIVED", [["basbousa", 8000], ["gateau-choc", 60000]], "مطابق — بدون فرق"],
    ["factory", "jarhi", "IN_TRANSIT", [["kunafa", 6000], ["gullash", 4000]], "متوقع يوصل خلال ساعة"],
    ["matafi", "abdulalim", "PENDING", [["kunafa", 3000]], "موازنة قرب انتهاء — طلبها مدير الفرع"],
    ["jarhi", "factory", "RECEIVED", [["gateau-fruit", 24000]], "مرتجع بايت — اتحوّل هالك"],
    ["factory", "abdulalim", "RECEIVED_DIFF", [["mixed-box", 20000], ["bonboniere", 10000]], "ناقص علبتين — بلاغ فرق مفتوح"],
  ];
  const branchOf = (code: string) => branches.find((b) => b.code === code)!;
  for (let i = 0; i < transferDefs.length; i++) {
    const [from, to, status, lines, note] = transferDefs[i];
    await db.transfer.create({
      data: {
        code: `تح-${i + 1}`, fromBranchId: branchOf(from).id, toBranchId: branchOf(to).id,
        status, note, createdById: factoryUser.id,
        sentAt: status === "PENDING" ? null : day(0, 8 + i),
        receivedAt: status.startsWith("RECEIVED") ? day(0, 10 + i) : null,
        lines: {
          create: lines.map(([code, qtyMilli]) => ({
            productId: prod(code).id, qtyMilli, unitCostPiasters: unitCostOf(prod(code)),
            receivedQtyMilli: status === "RECEIVED_DIFF" && code === "mixed-box" ? qtyMilli - 2000
              : status.startsWith("RECEIVED") ? qtyMilli : null,
            expiresAt: day(prod(code).shelfLifeDays, 23),
          })),
        },
      },
    });
  }

  // طلبات تورت
  const cakeDefs: [string, string, string, string, string, number, number, number, number, string][] = [
    ["أم يوسف", "٠١٠٠•••٤٤٩٢", "تورتة شوكولاتة وسط · حشو موس", "كل سنة وانت طيب يا يوسف", "matafi", 0, 19, 850, 400, "PREP"],
    ["أستاذ سامح", "٠١١١•••٢٠٨٤", "تورتة على كيفك — ٤ نكهات كبيرة", "مبروك النجاح يا مريم", "jarhi", 0, 20, 1400, 700, "PREP"],
    ["أم فريدة", "٠١٢٢•••٩١٣٠", "تورتة قلب نص شوكولاتة نص فواكه", "عيد جواز سعيد", "abdulalim", 0, 18, 950, 950, "READY"],
    ["كابتن هاني", "٠١٠٩•••٥٥٧١", "تورتة ٣D ملعب كورة — كبيرة", "بطل الدوري", "matafi", 1, 17, 2200, 1000, "NEW"],
    ["أم نور", "٠١٥٥•••٣٣٤٨", "تورتة لوتس صغيرة", "نور عيني", "jarhi", 1, 16, 650, 300, "NEW"],
    ["الحاج رضا", "٠١٠٠•••٧٧٦٥", "تورتة فواكه كبيرة + ٢٤ جاتوه", "ألف مبروك الخطوبة", "matafi", 2, 19, 1750, 900, "PREP"],
    ["أم كريم", "٠١٢٠•••١٨٤٧", "تورتة فراولة وسط", "أحلى كريم في الدنيا", "jarhi", 2, 18, 720, 360, "NEW"],
    ["أستاذ وليد", "٠١٠٦•••٩٤٢١", "تورتة شوكولاتة كبيرة + بونبونيرة", "مبروك الترقية", "abdulalim", 3, 19, 1980, 1000, "NEW"],
    ["أم سليم", "٠١١٤•••٦٠٢٩", "تورتة مانجو وسط", "سنة حلوة يا سليم", "abdulalim", -1, 20, 780, 780, "DELIVERED"],
  ];
  for (let i = 0; i < cakeDefs.length; i++) {
    const [name, phone, desc, text, branch, dOff, hour, total, deposit, status] = cakeDefs[i];
    await db.cakeOrder.create({
      data: {
        code: `طلب-${i + 1}`, customerName: name, customerPhone: phone, description: desc,
        inscription: text, branchId: branchOf(branch).id, pickupAt: day(dOff, hour),
        totalPiasters: egp(total), depositPiasters: egp(deposit),
        collectedPiasters: status === "DELIVERED" ? egp(total - deposit) : 0,
        status, createdById: cashiers[0].id,
        deliveredAt: status === "DELIVERED" ? day(-1, 20) : null, createdAt: day(-1, 12),
      },
    });
  }

  // مصروفات وموردين ومشتريات
  const suppliers = await Promise.all([
    db.supplier.create({ data: { name: "مورد خامات الفيوم (تجريبي)", phone: "٠١٠٠•••٠٠٠١" } }),
    db.supplier.create({ data: { name: "شركة ألبان وقشطة (تجريبي)", phone: "٠١١١•••٠٠٠٢" } }),
    db.supplier.create({ data: { name: "مكسرات وشوكولاتة (تجريبي)", phone: "٠١٢٢•••٠٠٠٣" } }),
  ]);
  await db.purchase.create({
    data: {
      code: "شراء-1", supplierId: suppliers[0].id, totalPiasters: egp(48200), createdById: factoryUser.id,
      createdAt: day(-4, 10),
      lines: { create: [
        { ingredientId: ing("sugar").id, qtyMilli: 500000, unitCostPiasters: egp(38), lineTotalPiasters: egp(19000) },
        { ingredientId: ing("ghee").id, qtyMilli: 60000, unitCostPiasters: egp(480), lineTotalPiasters: egp(28800) },
        { ingredientId: ing("oil").id, qtyMilli: 4000, unitCostPiasters: egp(95), lineTotalPiasters: egp(400) },
      ] },
    },
  });
  await db.expense.createMany({
    data: [
      { branchId: matafi.id, category: "إيجار", amountPiasters: egp(18000), createdAt: day(-20), createdById: owner.id },
      { branchId: jarhi.id, category: "إيجار", amountPiasters: egp(15000), createdAt: day(-20), createdById: owner.id },
      { branchId: abdulalim.id, category: "إيجار", amountPiasters: egp(12000), createdAt: day(-20), createdById: owner.id },
      { branchId: factory.id, category: "كهرباء وغاز", amountPiasters: egp(9400), createdAt: day(-6), createdById: owner.id },
      { branchId: null, category: "مرتبات", amountPiasters: egp(86000), createdAt: day(-10), createdById: owner.id },
      { branchId: matafi.id, category: "صيانة", amountPiasters: egp(2300), createdAt: day(-2), createdById: owner.id },
    ],
  });

  // قيود افتتاحية مجمعة من أحداث البذرة نفسها — ميزان المراجعة يعكس الفترة
  const [salesAgg, expAgg, purAgg, cakeAgg] = await Promise.all([
    db.sale.aggregate({ _sum: { totalPiasters: true, costPiasters: true } }),
    db.expense.aggregate({ _sum: { amountPiasters: true } }),
    db.purchase.aggregate({ _sum: { totalPiasters: true } }),
    db.cakeOrder.aggregate({ where: { status: { notIn: ["DELIVERED", "CANCELLED"] } }, _sum: { depositPiasters: true } }),
  ]);
  for (const e of [
    saleJournal(salesAgg._sum.totalPiasters ?? 0, salesAgg._sum.costPiasters ?? 0, "CASH"),
    expenseJournal(expAgg._sum.amountPiasters ?? 0, "تشغيل"),
    purchaseJournal(purAgg._sum.totalPiasters ?? 0),
    depositJournal(cakeAgg._sum.depositPiasters ?? 0),
  ]) {
    await db.journalEntry.create({ data: {
      source: "opening-" + e.source, summary: e.summary + " (افتتاحي من بيانات العرض)",
      createdAt: day(-1, 23), lines: { create: e.lines },
    } });
  }

  await db.setting.createMany({
    data: [
      { key: "shopName", value: "حلواني الملكة" },
      { key: "demoData", value: "1" },
      { key: "wasteLimitBps", value: "300" },
    ],
  });

  await db.$transaction(async (tx) => {
    await writeAudit(tx as never, {
      actorId: owner.id, action: "seed.demo", entity: "System",
      summary: "زرع بيانات تجريبية للعرض — مش بيانات عميل حقيقية",
    });
  });

  console.log(`اتزرع: ${branches.length} فروع/مصنع، ${products.length} صنف، ${saleRows.length} فاتورة، ${prodSeq} تشغيلة إنتاج.`);
  console.log("أرقام تجريبية: المالك 123456 · مدير 222222 · مصنع 3333 · كاشير 4444/5555/6666");
}

main().finally(() => db.$disconnect());
