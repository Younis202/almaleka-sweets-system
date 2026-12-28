import { db, dbReady } from "./db";
import type { SessionUser } from "./auth";
import type { Snapshot } from "@/lib/types";
import { cakeMoney } from "@/lib/domain/core";

const wastePctOf = (rows: { wasteQtyMilli: number; expectedQtyMilli: number; totalCostPiasters: number }[]) => {
  const cost = rows.reduce((a, b) => a + b.totalCostPiasters, 0);
  const waste = rows.reduce((a, b) => a + (b.expectedQtyMilli ? b.totalCostPiasters * b.wasteQtyMilli / b.expectedQtyMilli : 0), 0);
  return cost ? (waste / cost) * 100 : 0;
};
const startOfDay = (offset = 0) => { const d = new Date(); d.setDate(d.getDate() + offset); d.setHours(0, 0, 0, 0); return d; };

export async function loadSnapshot(user: SessionUser): Promise<Snapshot> {
  const privileged = user.role === "OWNER" || user.role === "ADMIN"; // هامش/تكلفة/محاسبة/تدقيق مش للكاشير والمصنع
  const branchScope = user.branchId && user.role !== "OWNER" ? user.branchId : null;
  await dbReady();
  const today = startOfDay(0), tomorrow = startOfDay(1), yesterday = startOfDay(-1);
  const monthStart = startOfDay(-24);

  const [branches, categories, products, recipes, production, transfers, cakes, shifts,
    invBatches, users, settings, suppliers, expenses, audit, trialRows, journalRows, workMessages] = await Promise.all([
    db.branch.findMany({ where: { active: true }, orderBy: { createdAt: "asc" } }),
    db.category.findMany({ orderBy: { sort: "asc" } }),
    db.product.findMany({ where: { active: true }, include: { category: true }, orderBy: { createdAt: "asc" } }),
    db.recipe.findMany({ where: { active: true }, include: { product: true, lines: { include: { ingredient: true } } } }),
    db.productionBatch.findMany({ include: { product: true }, orderBy: { createdAt: "desc" }, take: 40 }),
    db.transfer.findMany({ include: { fromBranch: true, toBranch: true, lines: { include: { product: true } } }, orderBy: { createdAt: "desc" }, take: 30 }),
    db.cakeOrder.findMany({ include: { branch: true }, orderBy: { pickupAt: "asc" }, take: 60 }),
    db.shift.findMany({ include: { branch: true, user: true }, orderBy: { openedAt: "desc" }, take: 30 }),
    db.inventoryBatch.findMany({
      where: { qtyMilli: { gt: 0 } },
      include: { branch: true, product: true, ingredient: true },
      orderBy: [{ expiresAt: "asc" }, { createdAt: "asc" }],
    }),
    db.user.findMany({ include: { branch: true }, orderBy: { createdAt: "asc" } }),
    db.setting.findMany(),
    db.supplier.findMany({ where: { active: true } }),
    db.expense.findMany({ include: { branch: true }, orderBy: { createdAt: "desc" }, take: 20 }),
    db.auditEvent.findMany({ orderBy: { seq: "desc" }, take: 15 }),
    db.journalLine.groupBy({ by: ["account"], _sum: { debitPiasters: true, creditPiasters: true } }),
    db.journalEntry.findMany({ include: { lines: true }, orderBy: { createdAt: "desc" }, take: 25 }),
    db.workMessage.findMany({ include: { branch: true }, orderBy: [{ status: "asc" }, { createdAt: "desc" }], take: 80 }),
  ]);

  const shops = branches.filter((b) => b.kind === "SHOP");
  const salesWhere = (from: Date, to: Date, branchId?: string) => ({
    createdAt: { gte: from, lt: to }, ...(branchId ? { branchId } : {}),
  });

  const branchDay = await Promise.all(shops.map(async (b) => {
    const [t, y, cash, waste] = await Promise.all([
      db.sale.aggregate({ where: salesWhere(today, tomorrow, b.id), _sum: { totalPiasters: true }, _count: true }),
      db.sale.aggregate({ where: salesWhere(yesterday, today, b.id), _sum: { totalPiasters: true } }),
      db.salePayment.aggregate({ where: { method: "CASH", sale: salesWhere(today, tomorrow, b.id) }, _sum: { amountPiasters: true } }),
      db.productionBatch.findMany({
        where: { createdAt: { gte: startOfDay(-6) } },
        select: { wasteQtyMilli: true, expectedQtyMilli: true, totalCostPiasters: true },
      }),
    ]);
    const sales = t._sum.totalPiasters ?? 0;
    // الهالك مرجّح بالتكلفة: كيلو بسبوسة وقطعة جاتوه ما يتجمعوش كميات
    const wasteCost = waste.reduce((a, b) => a + (b.expectedQtyMilli ? b.totalCostPiasters * b.wasteQtyMilli / b.expectedQtyMilli : 0), 0);
    const prodCost = waste.reduce((a, b) => a + b.totalCostPiasters, 0);
    const wastePct = prodCost ? (wasteCost / prodCost) * 100 : 0;
    return {
      branchId: b.id, salesPiasters: sales, yesterdayPiasters: y._sum.totalPiasters ?? 0,
      invoices: t._count, cashPiasters: cash._sum.amountPiasters ?? 0,
      wasteCostPiasters: Math.round(sales * wastePct / 100), wastePct,
    };
  }));

  // مبيعات بالساعة النهاردة (كل الفروع) + آخر ٧ أيام + سلسلة الشهر
  const todaySales = await db.sale.findMany({
    where: salesWhere(today, tomorrow), select: { createdAt: true, totalPiasters: true },
  });
  const hourly = Array.from({ length: 12 }, () => 0);
  for (const s of todaySales) {
    const h = s.createdAt.getHours();
    if (h >= 8 && h < 20) hourly[h - 8] += s.totalPiasters;
  }
  const week = await Promise.all(Array.from({ length: 7 }, async (_, i) => {
    const from = startOfDay(i - 6), to = startOfDay(i - 5);
    const agg = await db.sale.aggregate({ where: salesWhere(from, to), _sum: { totalPiasters: true } });
    return {
      label: i === 6 ? "اليوم" : from.toLocaleDateString("ar-EG", { weekday: "long" }),
      salesPiasters: agg._sum.totalPiasters ?? 0,
    };
  }));
  const daily = await Promise.all(Array.from({ length: 25 }, async (_, i) => {
    const agg = await db.sale.aggregate({
      where: salesWhere(startOfDay(i - 24), startOfDay(i - 23)), _sum: { totalPiasters: true },
    });
    return agg._sum.totalPiasters ?? 0;
  }));

  const [monthAgg, monthExpenses, wasteAgg] = await Promise.all([
    db.sale.aggregate({ where: { createdAt: { gte: monthStart } }, _sum: { totalPiasters: true, costPiasters: true } }),
    db.expense.aggregate({ where: { createdAt: { gte: monthStart } }, _sum: { amountPiasters: true } }),
    db.productionBatch.findMany({ where: { createdAt: { gte: monthStart } }, select: { wasteQtyMilli: true, expectedQtyMilli: true, totalCostPiasters: true } }),
  ]);
  const ownerRows = await Promise.all(shops.map(async (b) => {
    const agg = await db.sale.aggregate({
      where: { branchId: b.id, createdAt: { gte: monthStart } },
      _sum: { totalPiasters: true, costPiasters: true },
    });
    const sales = agg._sum.totalPiasters ?? 0, cost = agg._sum.costPiasters ?? 0;
    const target = b.dailyTargetPiasters * 25;
    const wp = wastePctOf(wasteAgg);
    return {
      branchId: b.id, branchName: b.name, salesPiasters: sales,
      targetPct: target > 0 ? (sales / target) * 100 : 0,
      wastePct: wp, marginPct: privileged && sales > 0 ? ((sales - cost) / sales) * 100 : 0,
    };
  }));

  const openCakes = cakes.filter((c) => c.status !== "DELIVERED" && c.status !== "CANCELLED");
  const depositLiability = openCakes.reduce((a, c) => a + cakeMoney(c).depositLiabilityPiasters, 0);
  const balanceDue = openCakes.reduce((a, c) => a + cakeMoney(c).balancePiasters, 0);
  const openShifts = shifts.filter((s) => s.status === "OPEN");
  const drawerCash = branchDay.reduce((a, b) => a + b.cashPiasters, 0)
    + openShifts.reduce((a, s) => a + s.openingCashPiasters, 0);

  const shiftCash = await Promise.all(shifts.map(async (s) => {
    const [pay, cnt, refunds] = await Promise.all([
      db.salePayment.aggregate({ where: { method: "CASH", sale: { shiftId: s.id } }, _sum: { amountPiasters: true } }),
      db.sale.count({ where: { shiftId: s.id } }),
      db.saleReturn.aggregate({ where: { shiftId: s.id, refundMethod: "CASH" }, _sum: { totalPiasters: true } }),
    ]);
    return { cash: (pay._sum.amountPiasters ?? 0) - (refunds._sum.totalPiasters ?? 0), invoices: cnt };
  }));

  const stockByProductBranch = new Map<string, number>();
  const expiryByProductBranch = new Map<string, string | null>();
  for (const inv of invBatches) {
    if (!inv.productId) continue;
    if (inv.expiresAt && inv.expiresAt <= new Date()) continue; // المنتهي مش متاح للبيع
    const k = `${inv.productId}:${inv.branchId}`;
    stockByProductBranch.set(k, (stockByProductBranch.get(k) ?? 0) + inv.qtyMilli);
    if (!expiryByProductBranch.has(k)) expiryByProductBranch.set(k, inv.expiresAt?.toISOString() ?? null);
  }
  const ingredientStock = new Map<string, number>();
  for (const inv of invBatches) {
    if (inv.ingredientId) ingredientStock.set(inv.ingredientId, (ingredientStock.get(inv.ingredientId) ?? 0) + inv.qtyMilli);
  }

  const setting = (k: string) => settings.find((s) => s.key === k)?.value;
  const cakesScoped = branchScope ? cakes.filter((c) => c.branchId === branchScope) : cakes;
  const shiftsScoped = branchScope ? shifts.filter((s) => s.branchId === branchScope) : shifts;
  const invScoped = branchScope ? invBatches.filter((i) => i.branchId === branchScope) : invBatches;
  const transfersScoped = branchScope ? transfers.filter((t) => t.fromBranchId === branchScope || t.toBranchId === branchScope) : transfers;
  void categories;

  const [recentSalesRaw, heldRaw] = await Promise.all([
    db.sale.findMany({ where: branchScope ? { branchId: branchScope } : {}, orderBy: { createdAt: "desc" }, take: 30,
      include: { payments: true, lines: { include: { product: true } } } }),
    db.heldInvoice.findMany({ where: { status: "HELD", ...(branchScope ? { branchId: branchScope } : {}) }, orderBy: { createdAt: "desc" }, take: 20 }),
  ]);
  return {
    recentSales: recentSalesRaw.map((s) => ({ id: s.id, code: s.code, branchId: s.branchId, totalPiasters: s.totalPiasters,
      subtotalPiasters: s.subtotalPiasters || s.totalPiasters + s.discountPiasters, discountPiasters: s.discountPiasters,
      paymentMethod: s.paymentMethod, createdAt: s.createdAt.toISOString(),
      payments: s.payments.map((x) => ({ method: x.method, amountPiasters: x.amountPiasters })),
      lines: s.lines.map((l) => ({ id: l.id, productId: l.productId, productName: l.product.name, sellBy: l.product.sellBy,
        qtyMilli: l.qtyMilli, returnedQtyMilli: l.returnedQtyMilli, unitPricePiasters: l.unitPricePiasters, lineTotalPiasters: l.lineTotalPiasters })) })),
    heldInvoices: heldRaw.map((h) => { const cart = JSON.parse(h.cartJson) as Record<string, number>;
      return { id: h.id, code: h.code, label: h.label, branchId: h.branchId, discountBps: h.discountBps, createdAt: h.createdAt.toISOString(), items: Object.keys(cart).length, cart }; }),
    user: { id: user.id, name: user.name, role: user.role, branchId: user.branchId },
    demoData: setting("demoData") === "1",
    wasteLimitBps: Number(setting("wasteLimitBps") ?? 300),
    todayLabel: new Date().toLocaleDateString("ar-EG", { day: "numeric", month: "long", year: "numeric" }),
    branches: branches.map((b) => ({ id: b.id, code: b.code, name: b.name, kind: b.kind, targetPiasters: b.dailyTargetPiasters })),
    products: products.map((p) => ({
      id: p.id, code: p.code, name: p.name, category: p.category.name, sellBy: p.sellBy,
      pricePiasters: p.pricePiasters, shelfLifeDays: p.shelfLifeDays, minStockQtyMilli: p.minStockQtyMilli,
      stockByBranch: Object.fromEntries(shops.map((b) => [b.id, stockByProductBranch.get(`${p.id}:${b.id}`) ?? 0])),
      nearestExpiryByBranch: Object.fromEntries(shops.map((b) => [b.id, expiryByProductBranch.get(`${p.id}:${b.id}`) ?? null])),
    })),
    recipes: recipes.map((r) => ({
      id: r.id, productId: r.productId, productName: r.product.name, sellBy: r.product.sellBy,
      pricePiasters: r.product.pricePiasters, batchLabel: r.batchLabel, yieldQtyMilli: r.yieldQtyMilli,
      labourPiasters: privileged || user.role === "FACTORY" ? r.labourPiasters : 0, packagingPiasters: privileged || user.role === "FACTORY" ? r.packagingPiasters : 0,
      overheadPiasters: privileged || user.role === "FACTORY" ? r.overheadPiasters : 0, expectedWasteBps: r.expectedWasteBps,
      shelfLifeDays: r.product.shelfLifeDays,
      lines: r.lines.map((l) => ({
        ingredientId: l.ingredientId, name: l.ingredient.name, baseUnit: l.ingredient.baseUnit,
        qtyMilli: l.qtyMilli, costPiastersPerUnit: privileged || user.role === "FACTORY" ? l.ingredient.costPiastersPerUnit : 0,
        stockQtyMilli: ingredientStock.get(l.ingredientId) ?? 0,
      })),
    })),
    production: (user.role === "CASHIER" ? [] : production).map((p) => ({
      id: p.id, code: p.code, productName: p.product.name, batchCount: p.batchCount,
      expectedQtyMilli: p.expectedQtyMilli, actualQtyMilli: p.actualQtyMilli,
      wasteQtyMilli: p.wasteQtyMilli, wasteReason: p.wasteReason,
      totalCostPiasters: privileged ? p.totalCostPiasters : 0, unitCostPiasters: privileged ? p.unitCostPiasters : 0,
      status: p.status, createdAt: p.createdAt.toISOString(), sellBy: p.product.sellBy,
    })),
    transfers: transfersScoped.map((t) => ({
      id: t.id, code: t.code, fromName: t.fromBranch.name, toName: t.toBranch.name,
      status: t.status, note: t.note, sentAt: t.sentAt?.toISOString() ?? null,
      createdAt: t.createdAt.toISOString(),
      lines: t.lines.map((l) => ({
        id: l.id, productName: l.product.name, sellBy: l.product.sellBy,
        qtyMilli: l.qtyMilli, receivedQtyMilli: l.receivedQtyMilli,
      })),
    })),
    cakes: cakesScoped.map((c) => ({
      id: c.id, code: c.code, customerName: c.customerName, customerPhone: c.customerPhone,
      description: c.description, inscription: c.inscription, branchId: c.branchId,
      branchName: c.branch.name, pickupAt: c.pickupAt.toISOString(),
      totalPiasters: c.totalPiasters, depositPiasters: c.depositPiasters,
      collectedPiasters: c.collectedPiasters, status: c.status,
    })),
    shifts: shifts.map((s, i) => ({ s, i })).filter(({ s }) => !branchScope || s.branchId === branchScope).map(({ s, i }) => ({
      id: s.id, branchId: s.branchId, branchName: s.branch.name, userName: s.user.name,
      status: s.status, openingCashPiasters: s.openingCashPiasters,
      expectedCashPiasters: s.expectedCashPiasters, countedCashPiasters: s.countedCashPiasters,
      variancePiasters: s.variancePiasters, openedAt: s.openedAt.toISOString(),
      closedAt: s.closedAt?.toISOString() ?? null,
      cashSalesPiasters: shiftCash[i].cash, invoices: shiftCash[i].invoices,
    })),
    inventory: invScoped.map((inv) => ({
      id: inv.id, branchId: inv.branchId, branchName: inv.branch.name,
      itemName: inv.product?.name ?? inv.ingredient?.name ?? "—",
      isIngredient: !!inv.ingredientId, productId: inv.productId,
      sellBy: inv.product?.sellBy ?? "WEIGHT", baseUnit: inv.ingredient?.baseUnit ?? null,
      qtyMilli: inv.qtyMilli,
      minStockQtyMilli: inv.product?.minStockQtyMilli ?? inv.ingredient?.minStockQtyMilli ?? 0,
      unitCostPiasters: privileged ? inv.unitCostPiasters : 0,
      expiresAt: inv.expiresAt?.toISOString() ?? null, producedAt: inv.producedAt.toISOString(),
    })),
    users: (privileged ? users : users.filter((u) => u.id === user.id)).map((u) => ({
      id: u.id, name: u.name, role: u.role, branchId: u.branchId,
      branchName: u.branch?.name ?? null, active: u.active, mustChangePin: u.mustChangePin,
    })),
    branchDay: branchScope ? branchDay.filter((b) => b.branchId === branchScope) : branchDay,
    hourly: privileged ? hourly : hourly.map(() => 0), week: privileged ? week : week.map((w) => ({ ...w, salesPiasters: 0 })),
    owner: {
      monthSalesPiasters: privileged ? (monthAgg._sum.totalPiasters ?? 0) : 0,
      monthCostPiasters: privileged ? (monthAgg._sum.costPiasters ?? 0) : 0,
      monthExpensesPiasters: privileged ? (monthExpenses._sum.amountPiasters ?? 0) : 0,
      daily: privileged ? daily : daily.map(() => 0),
      wastePct: wastePctOf(wasteAgg),
      depositLiabilityPiasters: privileged ? depositLiability : 0, balanceDuePiasters: privileged ? balanceDue : 0,
      drawerCashPiasters: privileged ? drawerCash : 0, rows: privileged ? ownerRows : ownerRows.filter((r) => r.branchId === branchScope),
    },
    messages: workMessages.filter((m) => privileged || m.channel === "ALL" || (!!m.branchId && m.branchId === user.branchId) || m.branchId === user.branchId || m.assigneeId === user.id || m.createdById === user.id).map((m) => ({
      id: m.id, channel: m.channel, kind: m.kind, priority: m.priority, status: m.status,
      title: m.title, body: m.body, branchId: m.branchId, branchName: m.branch?.name ?? null,
      createdById: m.createdById, createdByName: users.find((u) => u.id === m.createdById)?.name ?? "—",
      assigneeId: m.assigneeId, assigneeName: users.find((u) => u.id === m.assigneeId)?.name ?? null,
      ackedByName: users.find((u) => u.id === m.ackedById)?.name ?? null, createdAt: m.createdAt.toISOString(),
    })),
    audit: privileged ? audit.map((a) => ({
      seq: a.seq, action: a.action, summary: a.summary,
      createdAt: a.createdAt.toISOString(), hash: a.hash.slice(0, 10),
    })) : [],
    settings: settings.filter((s) => privileged || s.key === "wasteLimitBps" || s.key === "demoData").map((s) => ({ key: s.key, value: s.value })),
    suppliers: privileged ? suppliers.map((s) => ({ id: s.id, name: s.name, phone: s.phone })) : [],
    accounting: privileged ? {
      trial: trialRows.map((r) => ({ account: r.account, debitPiasters: r._sum.debitPiasters ?? 0, creditPiasters: r._sum.creditPiasters ?? 0 }))
        .sort((a,b)=>a.account.localeCompare(b.account,"ar")),
      journals: journalRows.map((j) => ({ id: j.id, source: j.source, summary: j.summary, createdAt: j.createdAt.toISOString(),
        totalPiasters: j.lines.reduce((a,l)=>a+l.debitPiasters,0) })),
    } : { trial: [], journals: [] },
    expenses: privileged ? expenses.map((e) => ({
      id: e.id, branchName: e.branch?.name ?? null, category: e.category,
      amountPiasters: e.amountPiasters, createdAt: e.createdAt.toISOString(),
    })) : [],
  };
}
