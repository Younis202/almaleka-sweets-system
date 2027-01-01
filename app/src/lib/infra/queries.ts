import { db, dbReady } from "./db";
import type { SessionUser } from "./auth";
import type { GrowthDTO, Snapshot } from "@/lib/types";
import { advanceCarry, cairoPeriodKey, payrollFromRecords, DELIVERY_OPEN } from "@/lib/domain/growth";

/** نطاق الرسايل: القناة هي الحكم مش مجرد فرع الرسالة — MANAGEMENT
 *  بفرع ما توصلش لكاشير الفرع، والمسندة توصل لصاحبها أيًا كانت قناتها. */
const messageWhere = (user: SessionUser) => {
  const privileged = user.role === "OWNER" || user.role === "ADMIN";
  if (privileged && !user.branchId) return {};
  return { OR: [
    { channel: "ALL" },
    ...(user.role === "FACTORY" ? [{ channel: "FACTORY" }] : []),
    ...(user.branchId ? [{ channel: "BRANCH", branchId: user.branchId }] : []),
    ...(privileged ? [{ channel: "MANAGEMENT",
      OR: [{ branchId: null }, ...(user.branchId ? [{ branchId: user.branchId }] : [])] }] : []),
    { assigneeId: user.id }, { createdById: user.id },
  ] };
};
const messageVisible = (user: SessionUser,
  m: { channel: string; branchId: string | null; assigneeId: string | null; createdById: string }) => {
  const privileged = user.role === "OWNER" || user.role === "ADMIN";
  if (privileged && !user.branchId) return true;
  if (m.assigneeId === user.id || m.createdById === user.id) return true;
  if (m.channel === "ALL") return true;
  if (m.channel === "FACTORY") return user.role === "FACTORY";
  if (m.channel === "BRANCH") return !!m.branchId && m.branchId === user.branchId;
  if (m.channel === "MANAGEMENT")
    return privileged && (!m.branchId || m.branchId === user.branchId);
  return false;
};

const wastePctOf = (rows: { wasteQtyMilli: number; expectedQtyMilli: number; totalCostPiasters: number }[]) => {
  const cost = rows.reduce((a, b) => a + b.totalCostPiasters, 0);
  const waste = rows.reduce((a, b) => a + (b.expectedQtyMilli ? b.totalCostPiasters * b.wasteQtyMilli / b.expectedQtyMilli : 0), 0);
  return cost ? (waste / cost) * 100 : 0;
};
/** هالك فرع حقيقي: حركات هالك الفرع + نقص تحويلات وصلته، بالتكلفة. */
async function branchWasteCostPiasters(branchId: string, since: Date): Promise<number> {
  const [moves, diffs] = await Promise.all([
    db.stockMovement.findMany({
      where: { branchId, kind: "WASTE", createdAt: { gte: since } },
      include: { inventoryBatch: { select: { unitCostPiasters: true } } },
    }),
    db.transfer.findMany({
      where: { toBranchId: branchId, receivedAt: { gte: since } },
      include: { lines: true },
    }),
  ]);
  const moveCost = moves.reduce((a, m) =>
    a + Math.abs(m.qtyMilli) / 1000 * (m.inventoryBatch?.unitCostPiasters ?? 0), 0);
  const diffCost = diffs.reduce((a, t) => a + t.lines.reduce((x, l) =>
    x + Math.max(0, l.qtyMilli - (l.receivedQtyMilli ?? l.qtyMilli)) / 1000 * l.unitCostPiasters, 0), 0);
  return Math.round(moveCost + diffCost);
}
/** يوم المحل بتوقيت القاهرة مهما كان توقيت السيرفر — المالك بيفتح بعد نص الليل
 *  فيلاقي «النهاردة» هو يومه فعلًا، مش يوم UTC. */
const CAIRO = "Africa/Cairo";
const cairoParts = (d: Date) => Object.fromEntries(
  new Intl.DateTimeFormat("en-CA", { timeZone: CAIRO, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", weekday: "short" })
    .formatToParts(d).map(p => [p.type, p.value]));
const cairoOffsetMs = (d: Date) => {
  const p = cairoParts(d);
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(d.getTime() / 1000) * 1000;
};
const startOfDay = (offset = 0, base = new Date()) => {
  const shifted = new Date(base.getTime() + offset * 86400_000);
  const p = cairoParts(shifted);
  const guess = Date.UTC(+p.year, +p.month - 1, +p.day);
  return new Date(guess - cairoOffsetMs(new Date(guess)));
};
export const startOfCairoDay = startOfDay;
const cairoWeekday = (d: Date) =>
  ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].indexOf(cairoParts(d).weekday);

/** سقوف الـsnapshot معلنة مش صامتة: القوائم الطويلة ليها أقسام بصفحات
 *  (/api/snapshot?section=…&cursor=…) والسقف هنا للشاشة الأولى بس. */
export const SNAPSHOT_CAPS = { production: 40, transfers: 30, cakes: 60, shifts: 30,
  inventory: 400, messages: 80, recentSales: 30, held: 20, audit: 15, journals: 25, expenses: 20,
  growthEmployees: 100, growthDelivery: 40, growthCustomers: 60, growthEta: 30 } as const;

/** المفتوح/المستني الأول دايمًا، وبعده الأحدث — سقف القائمة ما يدفنش شغل
 *  مفتوح تحت تاريخ متراكم (تورت متسلمة قديمة كانت بتخبي الطلبات الجاية). */
const openFirst = <T extends { id: string }>(open: T[], recent: T[], cap: number): T[] => {
  const seen = new Set<string>(); const out: T[] = [];
  for (const row of [...open, ...recent]) {
    if (seen.has(row.id)) continue;
    seen.add(row.id); out.push(row);
    if (out.length >= cap) break;
  }
  return out;
};


/** صفوف مرتبات جاهزة للعرض من سجلات الفترة الحقيقية — مصدر واحد
 *  للـsnapshot وقسم الموظفين بصفحات/بحث، وحالة يوم حضور مطلوب
 *  (فاتت أو النهاردة) بتيجي من الخادم مش من ذاكرة الجلسة. */
type PayrollEmpRow = { id: string; name: string; role: string; branchId: string | null;
  branchName: string | null; monthlyPiasters: number; restWeekday: number; active: boolean;
  phone?: string | null };
/** فائض سلف مترحل لكل موظف من فتراته اللي فاتت — نفس حساب الخدمة. */
async function carriedByEmployee(employees: { id: string; monthlyPiasters: number; restWeekday: number }[],
  periodKey: string) {
  const out = new Map<string, { carriedPiasters: number; unsettledPiasters: number }>();
  if (!employees.length) return out;
  const ids = employees.map((e) => e.id);
  const [priorAdv, priorPay, priorRecords] = await Promise.all([
    db.payrollAdvance.groupBy({ by: ["employeeId", "periodKey"],
      where: { employeeId: { in: ids }, periodKey: { lt: periodKey } },
      _sum: { amountPiasters: true } }),
    db.payrollPayment.groupBy({ by: ["employeeId", "periodKey"],
      where: { employeeId: { in: ids }, periodKey: { lt: periodKey } },
      _sum: { advanceClearPiasters: true } }),
    db.attendanceRecord.findMany({ where: { employeeId: { in: ids },
      date: { lt: `${periodKey}-99` } },
      select: { employeeId: true, date: true, status: true, lateMinutes: true, overtimeMinutes: true } }),
  ]);
  for (const e of employees) {
    const periods = priorAdv.filter((a) => a.employeeId === e.id).map((a) => ({
      periodKey: a.periodKey, advancesPiasters: a._sum.amountPiasters ?? 0,
      clearedPiasters: priorPay.find((x) => x.employeeId === e.id && x.periodKey === a.periodKey)
        ?._sum.advanceClearPiasters ?? 0,
      grossPiasters: payrollFromRecords({ monthlyPiasters: e.monthlyPiasters,
        restWeekday: e.restWeekday, periodKey: a.periodKey,
        records: priorRecords.filter((r) => r.employeeId === e.id
          && r.date.startsWith(a.periodKey)), advancesPiasters: 0 }).grossPiasters,
    }));
    out.set(e.id, advanceCarry(periods, periodKey));
  }
  return out;
}
export async function payrollRows(employees: PayrollEmpRow[], periodKey: string,
  todayKey: string, attDate?: string | null) {
  if (!employees.length) return [];
  const ids = employees.map((e) => e.id);
  const [records, advances, payments] = await Promise.all([
    db.attendanceRecord.findMany({ where: { employeeId: { in: ids },
      OR: [{ date: { startsWith: periodKey } },
        ...(attDate ? [{ date: attDate }] : [])] },
      select: { employeeId: true, date: true, status: true, lateMinutes: true, overtimeMinutes: true } }),
    db.payrollAdvance.groupBy({ by: ["employeeId"],
      where: { employeeId: { in: ids }, periodKey }, _sum: { amountPiasters: true } }),
    db.payrollPayment.groupBy({ by: ["employeeId"],
      where: { employeeId: { in: ids }, periodKey }, _sum: { amountPiasters: true } }),
  ]);
  const advOf = new Map(advances.map((a) => [a.employeeId, a._sum.amountPiasters ?? 0]));
  const paidOf = new Map(payments.map((a) => [a.employeeId, a._sum.amountPiasters ?? 0]));
  const carryOf = await carriedByEmployee(employees, periodKey);
  return employees.map((e) => {
    const mine = records.filter((r) => r.employeeId === e.id
      && r.date.startsWith(periodKey));
    const carriedPiasters = carryOf.get(e.id)?.carriedPiasters ?? 0;
    const advancesPiasters = (advOf.get(e.id) ?? 0) + carriedPiasters;
    const net = payrollFromRecords({ monthlyPiasters: e.monthlyPiasters,
      restWeekday: e.restWeekday, periodKey, records: mine, advancesPiasters });
    const day = attDate
      ? records.find((r) => r.employeeId === e.id && r.date === attDate) : undefined;
    return { id: e.id, name: e.name, role: e.role, branchName: e.branchName,
      branchId: e.branchId, active: e.active,
      monthlyPiasters: e.monthlyPiasters,
      presentDays: net.presentDays + net.restWorkedDays, absentDays: net.absentDays,
      leaveDays: net.leaveDays, lateMinutes: net.lateMinutes,
      overtimeMinutes: net.overtimeMinutes, advancesPiasters,
      carriedPiasters, grossPiasters: net.grossPiasters,
      unsettledPiasters: carryOf.get(e.id)?.unsettledPiasters ?? 0,
      phone: e.phone ?? null, restWeekday: e.restWeekday,
      netPiasters: net.netPiasters, paidPiasters: paidOf.get(e.id) ?? 0,
      todayStatus: mine.find((r) => r.date === todayKey)?.status ?? "",
      attendanceStatus: day?.status ?? "",
      attendanceLateMinutes: day?.lateMinutes ?? 0,
      attendanceOvertimeMinutes: day?.overtimeMinutes ?? 0 };
  });
}
const empRowOf = (e: { id: string; name: string; role: string; branchId: string | null;
  monthlyPiasters: number; restWeekday: number; active: boolean; phone?: string | null;
  branch?: { name: string } | null }): PayrollEmpRow => ({
  id: e.id, name: e.name, role: e.role, branchId: e.branchId,
  branchName: e.branch?.name ?? null, monthlyPiasters: e.monthlyPiasters,
  restWeekday: e.restWeekday, active: e.active, phone: e.phone ?? null });

/** قسم النمو في الـsnapshot — نطاق صادق حسب الدور:
 *  المرتبات وETA للإدارة بس (رواتب وبيانات ضريبية)، التوصيل للكاشير
 *  في فرعه، والولاء للكاشير والإدارة، والمصنع ما يشوفش بيانات عملاء. */
async function loadGrowth(user: SessionUser, today: Date, tomorrow: Date): Promise<GrowthDTO> {
  const privileged = user.role === "OWNER" || user.role === "ADMIN";
  const isFactory = user.role === "FACTORY";
  const branchScope = user.branchId && user.role !== "OWNER" ? user.branchId : null;
  const periodKey = cairoPeriodKey(new Date());
  const tp = cairoParts(new Date());
  const todayKey = `${tp.year}-${tp.month}-${tp.day}`;
  const periodLabel = new Date().toLocaleDateString("ar-EG",
    { month: "long", year: "numeric", timeZone: CAIRO });

  const payroll = await (async (): Promise<GrowthDTO["payroll"]> => {
    if (!privileged) return { employees: [], periodLabel, totalNetPiasters: 0, totalPaidPiasters: 0,
      totalEmployees: 0, presentToday: 0, unmarkedToday: 0, totalDuePiasters: 0 };
    // مدير مربوط بفرع يشوف مرتبات فرعه بس؛ المالك يشوف الكل.
    const empScope = user.role === "ADMIN" && user.branchId ? { branchId: user.branchId } : {};
    const [employees, allEmployees, records, advances, payments] = await Promise.all([
      db.employee.findMany({ where: { active: true, ...empScope }, include: { branch: { select: { name: true } } },
        orderBy: [{ branchId: "asc" }, { createdAt: "asc" }, { id: "asc" }], take: SNAPSHOT_CAPS.growthEmployees }),
      // الإجماليات من الكل: النشطين + منتهية خدمتهم ولسه لهم مرتب أخير —
      // سقف القائمة ما يصغّرش رقم مرتبات ولا يدفن مستحق أخير.
      db.employee.findMany({ where: empScope,
        select: { id: true, monthlyPiasters: true, restWeekday: true, active: true } }),
      db.attendanceRecord.findMany({ where: { date: { startsWith: periodKey } },
        select: { employeeId: true, date: true, status: true, lateMinutes: true, overtimeMinutes: true } }),
      db.payrollAdvance.groupBy({ by: ["employeeId"], where: { periodKey }, _sum: { amountPiasters: true } }),
      db.payrollPayment.groupBy({ by: ["employeeId"], where: { periodKey }, _sum: { amountPiasters: true } }),
    ]);
    const advOf = new Map(advances.map((a) => [a.employeeId, a._sum.amountPiasters ?? 0]));
    const paidOf = new Map(payments.map((a) => [a.employeeId, a._sum.amountPiasters ?? 0]));
    const carryOf = await carriedByEmployee(allEmployees, periodKey);
    const netOf = (e: { id: string; monthlyPiasters: number; restWeekday: number }) => {
      const mine = records.filter((r) => r.employeeId === e.id);
      const net = payrollFromRecords({ monthlyPiasters: e.monthlyPiasters,
        restWeekday: e.restWeekday, periodKey, records: mine,
        advancesPiasters: (advOf.get(e.id) ?? 0) + (carryOf.get(e.id)?.carriedPiasters ?? 0) });
      return { net, mine };
    };
    const all = allEmployees.map((e) => ({ e, c: netOf(e) }));
    const activeAll = all.filter((x) => x.e.active);
    // منتهي الخدمة وله باقي مستحق: بيبان فوق سقف القائمة لحد ما يتصرف أخيره،
    // والباقي كله بيتجاب بقسم الموظفين (بحث/صفحات) مش بيضيع.
    const terminatedDueIds = all.filter((x) => !x.e.active
      && x.c.net.netPiasters - (paidOf.get(x.e.id) ?? 0) > 0).map((x) => x.e.id);
    const terminatedDue = terminatedDueIds.length
      ? await db.employee.findMany({ where: { id: { in: terminatedDueIds } },
          include: { branch: { select: { name: true } } },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }] })
      : [];
    const rows = await payrollRows(
      [...employees, ...terminatedDue].map(empRowOf), periodKey, todayKey, todayKey);
    const todayOf = (c: (typeof all)[number]["c"]) => c.mine.find((r) => r.date === todayKey)?.status ?? "";
    return { employees: rows, periodLabel,
      totalNetPiasters: all.reduce((a, x) => a + x.c.net.netPiasters, 0),
      totalPaidPiasters: all.reduce((a, x) => a + (paidOf.get(x.e.id) ?? 0), 0),
      totalEmployees: activeAll.length,
      presentToday: activeAll.filter((x) => ["PRESENT", "LATE"].includes(todayOf(x.c))).length,
      unmarkedToday: activeAll.filter((x) => !todayOf(x.c)).length,
      totalDuePiasters: all.reduce((a, x) =>
        a + Math.max(0, x.c.net.netPiasters - (paidOf.get(x.e.id) ?? 0)), 0) };
  })();

  const delivery = await (async (): Promise<GrowthDTO["delivery"]> => {
    if (isFactory) return { orders: [], openCount: 0, todayRevenuePiasters: 0, openValuePiasters: 0 };
    const scope = branchScope ? { branchId: branchScope } : {};
    const include = { branch: { select: { name: true } }, lines: { select: { id: true } } } as const;
    const [open, recent, openCount, todayAgg, openAgg] = await Promise.all([
      db.deliveryOrder.findMany({ where: { ...scope, status: { in: [...DELIVERY_OPEN] } },
        include, orderBy: { createdAt: "asc" }, take: SNAPSHOT_CAPS.growthDelivery }),
      db.deliveryOrder.findMany({ where: scope, include,
        orderBy: { createdAt: "desc" }, take: SNAPSHOT_CAPS.growthDelivery }),
      db.deliveryOrder.count({ where: { ...scope, status: { in: [...DELIVERY_OPEN] } } }),
      db.deliveryOrder.aggregate({ where: { ...scope, status: "DELIVERED",
        deliveredAt: { gte: today, lt: tomorrow } }, _sum: { totalPiasters: true } }),
      db.deliveryOrder.aggregate({ where: { ...scope, status: { in: [...DELIVERY_OPEN] } },
        _sum: { totalPiasters: true } }),
    ]);
    return {
      orders: openFirst(open, recent, SNAPSHOT_CAPS.growthDelivery).map((o) => ({
        id: o.id, code: o.code, customerName: o.customerName, phone: o.phone, address: o.address,
        branchId: o.branchId, customerId: o.customerId,
        branchName: o.branch.name, status: o.status, totalPiasters: o.totalPiasters,
        deliveryFeePiasters: o.deliveryFeePiasters, paymentMethod: o.paymentMethod,
        prepaidPiasters: o.prepaidPiasters, paidPiasters: o.paidPiasters,
        shortPiasters: o.shortPiasters,
        createdAt: o.createdAt.toISOString(), items: o.lines.length })),
      openCount, todayRevenuePiasters: todayAgg._sum.totalPiasters ?? 0,
      openValuePiasters: openAgg._sum.totalPiasters ?? 0 };
  })();

  const loyalty = await (async (): Promise<GrowthDTO["loyalty"]> => {
    if (isFactory) return { customers: [], pointsIssued: 0, pointsRedeemed: 0, customerCount: 0, pointsOut: 0 };
    // الكاشير والمدير المربوط بفرع يشوفوا عملاء فرعهم بس — أرقام
    // عملاء الفروع التانية مش بياناتهم.
    const custScope = branchScope ? { branchId: branchScope } : {};
    const txnScope = branchScope ? { customer: { branchId: branchScope } } : {};
    const [customers, earned, redeemed, custAgg] = await Promise.all([
      db.customer.findMany({ where: { active: true, ...custScope },
        orderBy: [{ points: "desc" }, { lastVisitAt: "desc" }],
        take: SNAPSHOT_CAPS.growthCustomers }),
      db.loyaltyTransaction.aggregate({ where: { kind: "EARN", ...txnScope }, _sum: { points: true } }),
      db.loyaltyTransaction.aggregate({ where: { kind: "REDEEM", ...txnScope }, _sum: { points: true } }),
      db.customer.aggregate({ where: { active: true, ...custScope },
        _count: true, _sum: { points: true } }),
    ]);
    return {
      customers: customers.map((c) => ({ id: c.id, name: c.name, phone: c.phone, points: c.points,
        creditPiasters: c.creditPiasters, branchId: c.branchId,
        visits: c.visits, spentPiasters: c.spentPiasters,
        lastVisitAt: c.lastVisitAt?.toISOString() ?? null })),
      pointsIssued: earned._sum.points ?? 0,
      pointsRedeemed: Math.abs(redeemed._sum.points ?? 0),
      customerCount: custAgg._count, pointsOut: custAgg._sum.points ?? 0 };
  })();

  const eta = await (async (): Promise<GrowthDTO["eta"]> => {
    if (!privileged) return { queued: 0, ready: 0, failed: 0, submitted: 0, documents: [] };
    const etaScope = user.role === "ADMIN" && user.branchId ? { branchId: user.branchId } : {};
    const [counts, documents] = await Promise.all([
      db.etaDocument.groupBy({ by: ["status"], where: etaScope, _count: true }),
      db.etaDocument.findMany({ where: etaScope, orderBy: { createdAt: "desc" }, take: SNAPSHOT_CAPS.growthEta }),
    ]);
    const countOf = (status: string) => counts.find((c) => c.status === status)?._count ?? 0;
    return { queued: countOf("QUEUED"), ready: countOf("READY"), failed: countOf("FAILED"),
      submitted: countOf("SUBMITTED"),
      documents: documents.map((d) => ({ id: d.id, code: d.code, kind: d.kind, status: d.status,
        totalPiasters: d.totalPiasters, createdAt: d.createdAt.toISOString(), error: d.lastError })) };
  })();

  return { payroll, delivery, loyalty, eta };
}

/** مدخلات قرار بكرة الخام — خادمية فقط، ما بتطلعش في DTO ولا RAG.
 *  الباني ده مصدر واحد: snapshot بيحسب بيه السيناريوهات، والاعتماد
 *  بياخد نفس الحزمة من نفس حساب loadSnapshot مرة واحدة (capture تحت)
 *  وبيحفظها inputsJson عشان التخصيص يتعاد إنتاجه بالحرف. */
export interface DecisionInputsBundle {
  items: import("@/lib/domain/decision").DecisionItemInput[];
  ingredients: import("@/lib/domain/decision").DecisionIngredientInput[];
  constraints: import("@/lib/domain/decision").DecisionConstraints;
  resources?: import("@/lib/domain/decision").DecisionResourceInput[];
  ownerWeights?: import("@/lib/domain/decision").DecisionWeights | null;
  branchNeeds?: { productId: string;
    needs: { branchId: string; needQtyMilli: number }[] }[];
}
export function buildDecisionInputs(args: {
  items: DecisionInputsBundle["items"];
  ingredients: { id: string; name: string; baseUnit: string;
    costPiastersPerUnit: number }[];
  factoryStockByIngredient: Map<string, number>;
  factoryBatchesPerDay?: number | null;
  planCashLimitPiasters?: number | null;
  resources?: DecisionInputsBundle["resources"];
  ownerWeights?: DecisionInputsBundle["ownerWeights"];
  branchNeeds?: DecisionInputsBundle["branchNeeds"];
}): DecisionInputsBundle {
  return {
    items: args.items,
    ingredients: args.ingredients.map((ing) => ({
      id: ing.id, name: ing.name, baseUnit: ing.baseUnit,
      stockQtyMilli: args.factoryStockByIngredient.get(ing.id) ?? 0,
      costPiastersPerUnit: ing.costPiastersPerUnit })),
    constraints: {
      factoryBatchesPerDay: args.factoryBatchesPerDay ?? null,
      planCashLimitPiasters: args.planCashLimitPiasters ?? null },
    resources: args.resources, ownerWeights: args.ownerWeights,
    branchNeeds: args.branchNeeds,
  };
}

export async function loadSnapshot(user: SessionUser,
  opts?: { /** خادمي فقط: يسلّم مدخلات القرار من نفس الحساب لحظة
             الاعتماد — الـDTO الراجع ما فيهوش المدخلات أبدًا */
    captureDecisionInputs?: (bundle: DecisionInputsBundle) => void;
    /** شاشة العرض: أقسام تقيلة مش لازمة لها بتتقلّص قبل ما تطلع للعميل */
    screen?: string },
): Promise<Snapshot> {
  // كاشير/مصنع من غير فرع: قفل كامل مش نطاق مفتوح — المدير يربطه الأول.
  if ((user.role === "CASHIER" || user.role === "FACTORY") && !user.branchId)
    throw new Error("المستخدم مش مربوط بفرع — المدير يربطه الأول");
  const privileged = user.role === "OWNER" || user.role === "ADMIN"; // هامش/محاسبة/تدقيق للإدارة بس
  const isFactory = user.role === "FACTORY"; // المصنع: تكلفة إنتاج وخامات وموردين، من غير هامش/مبيعات/أدراج
  const branchScope = user.branchId && user.role !== "OWNER" ? user.branchId : null;
  // مدير مربوط بفرع: مجاميع المبيعات/المصروفات/العربونات لفرعه بس،
  // مش كل الفروع (المحاسبة العامة بلا عمود فرع وبتفضل للإدارة).
  const adminBranch = user.role === "ADMIN" && user.branchId ? user.branchId : null;
  await dbReady();
  const today = startOfDay(0), tomorrow = startOfDay(1), yesterday = startOfDay(-1);
  const monthStart = startOfDay(-24);

  const cashierBranch = user.role === "CASHIER" ? branchScope : null;
  const [branches, categories, products, recipes, production, transfers, cakes, shifts,
    invBatches, invTotal, stockAgg, expiryRows, ingredientAgg, users, settings, suppliers,
    expenses, audit, trialRows, journalRows, journalCount, workMessages, deadLetters] = await Promise.all([
    db.branch.findMany({ where: { active: true }, orderBy: { createdAt: "asc" } }),
    db.category.findMany({ orderBy: { sort: "asc" } }),
    db.product.findMany({ where: privileged ? {} : { active: true }, include: { category: true }, orderBy: { createdAt: "asc" } }),
    user.role === "CASHIER" ? Promise.resolve([]) :
      db.recipe.findMany({ where: privileged ? {} : { active: true }, include: { product: true, lines: { include: { ingredient: true, componentProduct: true } }, resourceUses: { include: { resource: true } } } }),
    user.role === "CASHIER" ? Promise.resolve([]) :
      db.productionBatch.findMany({ where: adminBranch ? { branchId: adminBranch } : {}, include: { product: true }, orderBy: { createdAt: "desc" }, take: SNAPSHOT_CAPS.production }),
    (async () => { const scope = branchScope ? { OR: [{ fromBranchId: branchScope }, { toBranchId: branchScope }] } : {};
      const include = { fromBranch: true, toBranch: true, lines: { include: { product: true } } } as const;
      const [open, recent] = await Promise.all([
        db.transfer.findMany({ where: { ...scope, status: { in: ["PENDING", "IN_TRANSIT", "RECEIVED_DIFF"] } }, include, orderBy: { createdAt: "asc" }, take: SNAPSHOT_CAPS.transfers }),
        db.transfer.findMany({ where: scope, include, orderBy: { createdAt: "desc" }, take: SNAPSHOT_CAPS.transfers })]);
      return openFirst(open, recent, SNAPSHOT_CAPS.transfers); })(),
    (async () => { const scope = user.role !== "FACTORY" && branchScope ? { branchId: branchScope } : {};
      const [open, recent] = await Promise.all([
        db.cakeOrder.findMany({ where: { ...scope, status: { in: ["NEW", "PREP", "READY"] } }, include: { branch: true }, orderBy: { pickupAt: "asc" }, take: SNAPSHOT_CAPS.cakes }),
        db.cakeOrder.findMany({ where: scope, include: { branch: true }, orderBy: { pickupAt: "desc" }, take: SNAPSHOT_CAPS.cakes })]);
      return openFirst(open, recent, SNAPSHOT_CAPS.cakes); })(),
    (async () => { const scope = { ...(branchScope ? { branchId: branchScope } : {}),
        // ورديات غيرك (عدّها وفرقها) مش بياناتك — الإدارة بس تشوف الكل.
        ...(privileged ? {} : { userId: user.id }) };
      const include = { branch: true, user: true } as const;
      const [open, recent] = await Promise.all([
        db.shift.findMany({ where: { ...scope, status: "OPEN" }, include, orderBy: { openedAt: "asc" }, take: SNAPSHOT_CAPS.shifts }),
        db.shift.findMany({ where: scope, include, orderBy: { openedAt: "desc" }, take: SNAPSHOT_CAPS.shifts })]);
      return openFirst(open, recent, SNAPSHOT_CAPS.shifts); })(),
    db.inventoryBatch.findMany({
      where: { qtyMilli: { gt: 0 }, ...(user.role !== "FACTORY" && branchScope ? { branchId: branchScope } : {}) },
      include: { branch: true, product: true, ingredient: true },
      orderBy: [{ expiresAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }], take: SNAPSHOT_CAPS.inventory,
    }),
    db.inventoryBatch.count({ where: { qtyMilli: { gt: 0 }, ...(user.role !== "FACTORY" && branchScope ? { branchId: branchScope } : {}) } }),
    // المخزون الحقيقي تجميع من القاعدة، مش من قائمة مسقوفة — السقف ما يكسرش رقم.
    db.inventoryBatch.groupBy({ by: ["productId", "branchId"], where: { qtyMilli: { gt: 0 }, productId: { not: null },
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, _sum: { qtyMilli: true } }),
    // أقرب صلاحية = أقرب انتهاء مستقبلي لسه صالح، مش تشغيلة منتهية
    db.inventoryBatch.groupBy({ by: ["productId", "branchId"], where: { qtyMilli: { gt: 0 }, productId: { not: null },
      expiresAt: { gt: new Date() } }, _min: { expiresAt: true } }),
    db.inventoryBatch.groupBy({ by: ["ingredientId", "branchId"], where: { qtyMilli: { gt: 0 }, ingredientId: { not: null },
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, _sum: { qtyMilli: true } }),
    db.user.findMany({ select: { id: true, name: true, role: true, branchId: true, active: true, mustChangePin: true,
      branch: { select: { name: true } } }, orderBy: { createdAt: "asc" } }),
    db.setting.findMany(),
    privileged || isFactory ? db.supplier.findMany({ where: privileged ? {} : { active: true } }) : Promise.resolve([]),
    privileged ? db.expense.findMany({ where: adminBranch ? { branchId: adminBranch } : {}, include: { branch: true }, orderBy: { createdAt: "desc" }, take: SNAPSHOT_CAPS.expenses }) : Promise.resolve([]),
    // التدقيق والمحاسبة من غير عمود فرع: للمالك/المدير العام بس —
    // المدير المربوط بفرع ما يشوفش دفتر كل الفروع ويسميه فرعه.
    privileged && !adminBranch ? db.auditEvent.findMany({ orderBy: { seq: "desc" }, take: SNAPSHOT_CAPS.audit }) : Promise.resolve([]),
    privileged && !adminBranch ? db.journalLine.groupBy({ by: ["account"], _sum: { debitPiasters: true, creditPiasters: true } }) : Promise.resolve([]),
    privileged && !adminBranch ? db.journalEntry.findMany({ include: { lines: true }, orderBy: { createdAt: "desc" }, take: SNAPSHOT_CAPS.journals }) : Promise.resolve([]),
    privileged && !adminBranch ? db.journalEntry.count() : Promise.resolve(0),
    (async () => { const scope = messageWhere(user);
      // attachmentData بره الاستعلام أصلًا: صورة لحد ٤٥٠KB في كل رسالة
      // كانت بتتحمل في كل snapshot — مؤشر وجود بس، والمحتوى عند الطلب.
      const select = { id: true, channel: true, kind: true, priority: true, status: true,
        title: true, body: true, branchId: true, createdById: true, assigneeId: true,
        ackedById: true, createdAt: true, linkedType: true, linkedId: true,
        linkedLabel: true, attachmentName: true, escalatedAt: true,
        branch: { select: { name: true } },
        acks: { where: { userId: user.id }, select: { id: true } } } as const;
      const [open, recent, urgentUnread] = await Promise.all([
        db.workMessage.findMany({ where: { ...scope, status: { in: ["OPEN", "ACKED"] } }, select, orderBy: { createdAt: "asc" }, take: SNAPSHOT_CAPS.messages }),
        db.workMessage.findMany({ where: scope, select, orderBy: { createdAt: "desc" }, take: SNAPSHOT_CAPS.messages }),
        // عاجل غير مقروء بره سقف ٨٠: سقف القائمة ما يدفنش عاجل
        db.workMessage.findMany({ where: { ...scope, priority: "URGENT",
          status: { not: "DONE" }, acks: { none: { userId: user.id } } },
          select, orderBy: { createdAt: "asc" }, take: 50 })]);
      const merged = openFirst(open, recent, SNAPSHOT_CAPS.messages);
      const seen = new Set(merged.map((m) => m.id));
      return [...merged, ...urgentUnread.filter((m) => !seen.has(m.id))]; })(),
    privileged ? db.syncDeadLetter.findMany({ where: { status: "OPEN", ...(adminBranch ? { branchId: adminBranch } : {}) }, orderBy: { firstSeenAt: "asc" }, take: 50 }) : Promise.resolve([]),
  ]);

  const shops = branches.filter((b) => b.kind === "SHOP");
  const salesWhere = (from: Date, to: Date, branchId?: string) => ({
    createdAt: { gte: from, lt: to }, ...(branchId ? { branchId } : {}),
  });

  const branchDay = await Promise.all(shops.map(async (b) => {
    const [t, y, cash, wasteCost, weekSales, returnsToday] = await Promise.all([
      db.sale.aggregate({ where: salesWhere(today, tomorrow, b.id), _sum: { totalPiasters: true }, _count: true }),
      db.sale.aggregate({ where: salesWhere(yesterday, today, b.id), _sum: { totalPiasters: true } }),
      db.salePayment.aggregate({ where: { method: "CASH", sale: salesWhere(today, tomorrow, b.id) }, _sum: { amountPiasters: true } }),
      branchWasteCostPiasters(b.id, startOfDay(-6)),
      db.sale.aggregate({ where: { branchId: b.id, createdAt: { gte: startOfDay(-6) } }, _sum: { totalPiasters: true } }),
      db.saleReturn.aggregate({ where: { branchId: b.id, createdAt: { gte: today, lt: tomorrow } }, _sum: { totalPiasters: true }, _count: true }),
    ]);
    const sales = t._sum.totalPiasters ?? 0;
    // هالك الفرع نفسه (حركات + فرق تحويل) كنسبة من مبيعات أسبوعه
    const weekTotal = weekSales._sum.totalPiasters ?? 0;
    const wastePct = weekTotal ? (wasteCost / weekTotal) * 100 : 0;
    return {
      branchId: b.id, salesPiasters: sales, yesterdayPiasters: y._sum.totalPiasters ?? 0,
      invoices: t._count, cashPiasters: cash._sum.amountPiasters ?? 0,
      wasteCostPiasters: wasteCost, wastePct,
      returnsTodayPiasters: returnsToday._sum.totalPiasters ?? 0, returnsTodayCount: returnsToday._count,
    };
  }));

  // مبيعات بالساعة النهاردة (كل الفروع) + آخر ٧ أيام + سلسلة الشهر
  const todaySales = await db.sale.findMany({
    where: salesWhere(today, tomorrow, adminBranch ?? undefined), select: { createdAt: true, totalPiasters: true },
  });
  const hourly = Array.from({ length: 12 }, () => 0);
  for (const s of todaySales) {
    const h = Number(cairoParts(s.createdAt).hour);
    if (h >= 8 && h < 20) hourly[h - 8] += s.totalPiasters;
  }
  const week = await Promise.all(Array.from({ length: 7 }, async (_, i) => {
    const from = startOfDay(i - 6), to = startOfDay(i - 5);
    const agg = await db.sale.aggregate({ where: salesWhere(from, to, adminBranch ?? undefined), _sum: { totalPiasters: true } });
    return {
      label: i === 6 ? "اليوم" : from.toLocaleDateString("ar-EG", { weekday: "long", timeZone: CAIRO }),
      salesPiasters: agg._sum.totalPiasters ?? 0,
    };
  }));
  const daily = await Promise.all(Array.from({ length: 25 }, async (_, i) => {
    const agg = await db.sale.aggregate({
      where: salesWhere(startOfDay(i - 24), startOfDay(i - 23), adminBranch ?? undefined), _sum: { totalPiasters: true },
    });
    return agg._sum.totalPiasters ?? 0;
  }));

  const [monthAgg, monthExpenses, wasteAgg] = await Promise.all([
    db.sale.aggregate({ where: { createdAt: { gte: monthStart }, ...(adminBranch ? { branchId: adminBranch } : {}) }, _sum: { totalPiasters: true, costPiasters: true } }),
    db.expense.aggregate({ where: { createdAt: { gte: monthStart }, ...(adminBranch ? { branchId: adminBranch } : {}) }, _sum: { amountPiasters: true } }),
    // هالك مدير مربوط بفرع = إنتاج فرعه بس، مش هالك كل الفروع متسمي هالكه
    db.productionBatch.findMany({ where: { createdAt: { gte: monthStart },
      ...(adminBranch ? { branchId: adminBranch } : {}) },
      select: { wasteQtyMilli: true, expectedQtyMilli: true, totalCostPiasters: true } }),
  ]);
  const ownerRows = await Promise.all(shops.map(async (b) => {
    const agg = await db.sale.aggregate({
      where: { branchId: b.id, createdAt: { gte: monthStart } },
      _sum: { totalPiasters: true, costPiasters: true },
    });
    const sales = agg._sum.totalPiasters ?? 0, cost = agg._sum.costPiasters ?? 0;
    const target = b.dailyTargetPiasters * 25;
    const wp = sales ? (await branchWasteCostPiasters(b.id, monthStart) / sales) * 100 : 0;
    return {
      branchId: b.id, branchName: b.name, salesPiasters: sales,
      targetPct: target > 0 ? (sales / target) * 100 : 0,
      wastePct: wp, marginPct: privileged && sales > 0 ? ((sales - cost) / sales) * 100 : 0,
    };
  }));

  // التزام العربون والباقي المستحق تجميع من كل الطلبات المفتوحة في القاعدة —
  // قائمة التورت المسقوفة للشاشة ما تصغّرش رقم التزام.
  const openCakeAgg = await db.cakeOrder.aggregate({
    where: { status: { in: ["NEW", "PREP", "READY"] }, ...(adminBranch ? { branchId: adminBranch } : {}) },
    _sum: { depositPiasters: true, totalPiasters: true, collectedPiasters: true } });
  // التزام التورت المفتوحة = كل فلوس العميل اللي في إيدينا لسه ما
  // بقيتش إيراد: العربون + أي جزء باقي اتقبض مقدمًا. الباقي المستحق
  // = الإجمالي ناقص الالتزام ده مرة واحدة، مش خصم مزدوج.
  const depositLiability = (openCakeAgg._sum.depositPiasters ?? 0)
    + (openCakeAgg._sum.collectedPiasters ?? 0);
  const balanceDue = Math.max(0, (openCakeAgg._sum.totalPiasters ?? 0) - depositLiability);

  const shiftCash = await Promise.all(shifts.map(async (s) => {
    const [pay, cnt, refunds] = await Promise.all([
      db.salePayment.aggregate({ where: { method: "CASH", sale: { shiftId: s.id } }, _sum: { amountPiasters: true } }),
      db.sale.count({ where: { shiftId: s.id } }),
      db.saleReturn.aggregate({ where: { shiftId: s.id, refundMethod: "CASH" }, _sum: { totalPiasters: true } }),
    ]);
    return { cash: (pay._sum.amountPiasters ?? 0) - (refunds._sum.totalPiasters ?? 0), invoices: cnt };
  }));
  // الدرج حقيقة واحدة في كل الأسطح: المتوقع دلوقتي من دفتر حركات
  // الدرج نفسه اللي قفل الوردية بيحسب منه (عهدة وبيع ومرتجع وعربون
  // ومصروف وإيداع ومسحوبات ومرتبات وموردين) — مش صيغة نوافذ قديمة
  // بتعدّ الكارت كاش وبتفقد الإيداع والمسحوبات. الوردية القديمة من
  // غير دفتر بس بتتحسب بالنوافذ زي قفلها.
  const shiftExpectedNow = await Promise.all(shifts.map(async (s, i) => {
    if (s.status !== "OPEN") return s.expectedCashPiasters;
    const ledger = await db.cashMovement.aggregate({
      where: { shiftId: s.id }, _sum: { amountPiasters: true }, _count: { id: true } });
    if (ledger._count.id > 0) return ledger._sum.amountPiasters ?? 0;
    const now = new Date();
    const [deposits, balances, expenses, cakeRefunds, deliveryCash] = await Promise.all([
      db.cakeOrder.aggregate({ where: { branchId: s.branchId, createdById: s.userId, depositMethod: "CASH", createdAt: { gte: s.openedAt, lte: now } }, _sum: { depositPiasters: true } }),
      db.cakeOrder.aggregate({ where: { branchId: s.branchId, collectedById: s.userId, collectedMethod: "CASH", deliveredAt: { gte: s.openedAt, lte: now } }, _sum: { collectedPiasters: true } }),
      db.expense.aggregate({ where: { branchId: s.branchId, createdById: s.userId, createdAt: { gte: s.openedAt, lte: now } }, _sum: { amountPiasters: true } }),
      db.cakeOrder.aggregate({ where: { branchId: s.branchId, cancelledById: s.userId, refundMethod: "CASH", cancelledAt: { gte: s.openedAt, lte: now } }, _sum: { refundPiasters: true } }),
      db.deliveryOrder.aggregate({ where: { shiftId: s.id, status: "DELIVERED", paymentMethod: "CASH" }, _sum: { totalPiasters: true } }),
    ]);
    const cakeCash = (deposits._sum.depositPiasters ?? 0) + (balances._sum.collectedPiasters ?? 0)
      - (expenses._sum.amountPiasters ?? 0) - (cakeRefunds._sum.refundPiasters ?? 0)
      + (deliveryCash._sum.totalPiasters ?? 0);
    return s.openingCashPiasters + shiftCash[i].cash + cakeCash;
  }));
  const openDrawerCash = shifts.reduce((a, s, i) => a + (s.status === "OPEN" ? (shiftExpectedNow[i] ?? 0) : 0), 0);
  // حساب كاش الفرع: حركات كاش إدارية بره وردية (مورد/سلفة/مرتب/مصروف
  // إدارة) متسجلة shiftId=null وبتتحسب هنا لوحدها — مش يتيمة ومش
  // ملزوقة في درج كاشير. الإجمالي = أدراج مفتوحة + حساب الفرع.
  const branchCashAgg = privileged ? await db.cashMovement.aggregate({
    where: { shiftId: null, ...(adminBranch ? { branchId: adminBranch } : {}) },
    _sum: { amountPiasters: true } }) : null;
  const branchCash = branchCashAgg?._sum.amountPiasters ?? 0;
  const drawerCash = openDrawerCash + branchCash;
  // صافي حقيقي من قيود الأرباح والخسائر (حسابات ٤ إيراد و٥ مصروف)
  // للفترة: مرتبات وهالك وتوصيل وتورت ومرتجعات وولاء وفرق درج كلها
  // جوه القيود، والعربون التزام ما بيتحسبش إيراد. مدير مربوط بفرع:
  // المحاسبة من غير عمود فرع فالصافي null بصدق مش رقم عام متسرب.
  const netProfit = await (async () => {
    if (!privileged || adminBranch) return null;
    const rows = await db.journalLine.groupBy({ by: ["account"],
      where: { entry: { createdAt: { gte: monthStart } } },
      _sum: { debitPiasters: true, creditPiasters: true } });
    let revenue = 0, expense = 0;
    const part = { cogsPiasters: 0, wastePiasters: 0, payrollPiasters: 0,
      expensesPiasters: 0, loyaltyPiasters: 0, variancePiasters: 0 };
    for (const r of rows) {
      const debit = r._sum.debitPiasters ?? 0, credit = r._sum.creditPiasters ?? 0;
      if (r.account.startsWith("٤")) revenue += credit - debit;
      else if (r.account.startsWith("٥")) {
        const net = debit - credit; expense += net;
        if (r.account.includes("تكلفة مبيعات")) part.cogsPiasters += net;
        else if (r.account.includes("فرق درج")) part.variancePiasters += net;
        else if (r.account.includes("هالك")) part.wastePiasters += net;
        else if (r.account.includes("مرتبات")) part.payrollPiasters += net;
        else if (r.account.includes("نقاط ولاء")) part.loyaltyPiasters += net;
        else if (r.account.includes("مصروفات")) part.expensesPiasters += net;
      }
    }
    return { netPiasters: revenue - expense,
      breakdown: { revenuePiasters: revenue, ...part } };
  })();

  // كاشير/مدير مربوط: مخزون فرعه والمصنع بس يدخل الخرائط أصلًا —
  // تجميع كل الفروع وبعدين إخفاء في العرض كان بيخلي أرقام OR تتسرب.
  const stockAllowedBranchIds = (user.role === "CASHIER" || adminBranch) && branchScope
    ? new Set([branchScope, ...branches.filter((b) => b.kind === "FACTORY").map((b) => b.id)])
    : null;
  const stockByProductBranch = new Map<string, number>();
  for (const g of stockAgg) if (g.productId
      && (!stockAllowedBranchIds || stockAllowedBranchIds.has(g.branchId)))
    stockByProductBranch.set(`${g.productId}:${g.branchId}`, g._sum.qtyMilli ?? 0);
  const expiryByProductBranch = new Map<string, string | null>();
  for (const e of expiryRows) if (e.productId
      && (!stockAllowedBranchIds || stockAllowedBranchIds.has(e.branchId)))
    expiryByProductBranch.set(`${e.productId}:${e.branchId}`, e._min.expiresAt?.toISOString() ?? null);
  const ingredientStock = new Map<string, number>();
  for (const g of ingredientAgg) if (g.ingredientId
      && (!stockAllowedBranchIds || stockAllowedBranchIds.has(g.branchId)))
    ingredientStock.set(g.ingredientId,
      (ingredientStock.get(g.ingredientId) ?? 0) + (g._sum.qtyMilli ?? 0));

  const setting = (k: string) => settings.find((s) => s.key === k)?.value;
  const cakesScoped = branchScope && user.role === "CASHIER" ? cakes.filter((c) => c.branchId === branchScope) : cakes; // المصنع يشوف كل التورت للتحضير
  const shiftsScoped = branchScope ? shifts.filter((s) => s.branchId === branchScope) : shifts;
  // المصنع يشوف مخزون الفروع عشان يقرر التحويلات؛ الكاشير فرعه بس.
  const invScoped = branchScope && user.role === "CASHIER" ? invBatches.filter((i) => i.branchId === branchScope) : invBatches;
  const transfersScoped = branchScope ? transfers.filter((t) => t.fromBranchId === branchScope || t.toBranchId === branchScope) : transfers;


  /* ===== بحوث العمليات: من بيع ٢٨ يوم كامل + إنتاج فعلي + مخزون حي ===== */
  const opsTruncated: Record<string, boolean> = {};
  const ops = await (async (): Promise<Snapshot["ops"]> => {
    const { forecastTomorrow, forecastHorizon, backtestMape, learnedWasteDetail, suggestedBatches, reorderPlan, coverDays, stockoutRisk, batchExpiryRisk, transferVsProduce, usablePlanStockQtyMilli, calendarAdjust, learnedSalvageBps, explodeComponentNeed } =
      await import("@/lib/domain/ops");
    const DAYS = 28;
    const from = startOfDay(-DAYS);
    const weekdays = Array.from({ length: DAYS }, (_, i) => cairoWeekday(startOfDay(i - DAYS)));
    const tomorrowWd = cairoWeekday(startOfDay(1));
    const dayIdx = (d: Date) => Math.round((startOfDay(0, new Date(d)).getTime() - from.getTime()) / 86400_000);
    /* أفق التوقّع بدل μ بكرة×أيام: يوم جمعة ذروة وبعده أيام هادية كان
       بيضخّم سقف الصلاحية/التغطية/الانتهاء كأن كل يوم جمعة. */
    const futureWeekdays = (n: number) =>
      Array.from({ length: Math.max(0, Math.ceil(n)) }, (_, i) => cairoWeekday(startOfDay(1 + i)));
    /** سلسلة الصنف من يوم إنشائه: أصفار قبل وجوده مش طلب صفري — بس
     *  طلب فعلي قبل تاريخ الإنشاء (استيراد/بيانات قديمة اتعملت النهاردة)
     *  ما يترميش: البداية أول يوم فيه طلب لو أبدر من الإنشاء. */
    const sliceFromCreation = (series: number[] | undefined, createdAt: Date) => {
      if (!series) return { xs: undefined as number[] | undefined, wd: weekdays };
      const createdIdx = Math.min(DAYS, Math.max(0, dayIdx(createdAt)));
      const firstDemand = series.findIndex((v) => v !== 0);
      const start = firstDemand >= 0 ? Math.min(createdIdx, firstDemand) : createdIdx;
      return { xs: series.slice(start), wd: weekdays.slice(start) };
    };
    /** طلب تراكمي متوقع لأفق أيام + σ التراكمية — null لو مفيش توقّع. */
    const horizonDemand = (xs: number[] | undefined, wd: number[], days: number) => {
      if (!xs || !(days > 0)) return null;
      const h = forecastHorizon(xs, wd, futureWeekdays(days));
      if (!h || !h.length) return null;
      const whole = Math.floor(days), frac = days - whole;
      let qty = h.slice(0, whole).reduce((a, x) => a + x.qty, 0);
      if (frac > 0 && h[whole]) qty += h[whole].qty * frac;
      else if (whole === 0) qty = h[0].qty * days;
      return { qty, sigma: h[Math.min(h.length, Math.max(1, Math.ceil(days))) - 1].sigmaQty,
        daily: h.map((x) => x.qty) };
    };
    /** تغطية بالأفق: كام يوم لحد ما الطلب التراكمي يخلّص المخزون،
     *  بسقف الصلاحية — مش مخزون÷μ بكرة. */
    const horizonCoverDays = (stock: number, xs: number[] | undefined, wd: number[],
      shelfLifeDays: number) => {
      const h = horizonDemand(xs, wd, Math.max(1, shelfLifeDays));
      if (!h) return null;
      let cum = 0;
      for (let i = 0; i < h.daily.length; i++) {
        if (h.daily[i] <= 0) continue;
        if (cum + h.daily[i] >= stock)
          return Math.round((i + (stock - cum) / h.daily[i]) * 10) / 10;
        cum += h.daily[i];
      }
      return Math.min(shelfLifeDays, h.daily.length);
    };
    // الطلب الحقيقي من كل القنوات وبتاريخ حدوثه: بيع POS بتاريخه
    // الفعلي (أوفلاين = وقت الجهاز مش المزامنة)، مرتجع بيخصم في يوم
    // المرتجع مش بيعيد كتابة يوم البيع، توصيل في يوم التسليم ومرتجعه
    // في يوم الرد، وتورتة مربوطة بصنف في يوم تسليمها. تجميع في
    // القاعدة (يوم×صنف×فرع) بدل سحب كل سطر.
    const isPg = (process.env.DATABASE_URL ?? "").startsWith("postgres");
    type AggRow = { productId: string; branchId: string; d: string | Date; qty: number | bigint; rev: number | bigint; kind?: string };
    // SQLite ما يعرفش مناطق زمنية: بنقسم النافذة عند لحظة تغيّر توقيت
    // القاهرة (صيفي/شتوي) وكل جزء بإزاحته التاريخية الصح — إزاحة
    // النهاردة على الشهر اللي فات كانت بتحط بيع نص الليل في يوم غلط.
    const segments: { from: Date; to: Date; offsetH: number }[] = (() => {
      if (isPg) return [{ from, to: today, offsetH: 0 }];
      const offAt = (d: Date) => Math.round(cairoOffsetMs(d) / 3600_000);
      const o1 = offAt(from), o2 = offAt(new Date(today.getTime() - 1));
      if (o1 === o2) return [{ from, to: today, offsetH: o1 }];
      let lo = from.getTime(), hi = today.getTime();
      while (hi - lo > 60_000) {
        const mid = Math.floor((lo + hi) / 2);
        if (offAt(new Date(mid)) === o1) lo = mid; else hi = mid;
      }
      const cut = new Date(hi);
      return [{ from, to: cut, offsetH: o1 }, { from: cut, to: today, offsetH: o2 }];
    })();
    const dayExpr = (col: string, offsetH: number) => isPg
      ? `date_trunc('day', ${col} AT TIME ZONE 'Africa/Cairo')`
      : `date(${col}, '${offsetH >= 0 ? "+" : ""}${offsetH} hours')`;
    const aggQuery = async (select: string, fromJoin: string, dateCol: string,
      extraWhere = ""): Promise<AggRow[]> => {
      const out: AggRow[] = [];
      for (const seg of segments) {
        const ph = isPg ? ["$1", "$2"] : ["?", "?"];
        out.push(...await db.$queryRawUnsafe<AggRow[]>(
          `SELECT ${select}, ${dayExpr(dateCol, seg.offsetH)} AS d
           FROM ${fromJoin}
           WHERE ${dateCol} >= ${ph[0]} AND ${dateCol} < ${ph[1]} ${extraWhere}
           GROUP BY 1, 2, ${dayExpr(dateCol, seg.offsetH)}`,
          isPg ? seg.from : seg.from.toISOString(),
          isPg ? seg.to : seg.to.toISOString()));
      }
      return out;
    };
    const demandRows = async (): Promise<AggRow[]> => {
      const [sales, returns, delivery, deliveryReturns, cakes] = await Promise.all([
        aggQuery(`l."productId" AS "productId", s."branchId" AS "branchId",
           SUM(l."qtyMilli") AS qty,
           SUM(l."lineTotalPiasters" * (1.0 - CASE WHEN s."subtotalPiasters" > 0
             THEN 1.0 * s."discountPiasters" / s."subtotalPiasters" ELSE 0 END)) AS rev`,
          `"SaleLine" l JOIN "Sale" s ON s.id = l."saleId"`,
          `COALESCE(s."clientCreatedAt", s."createdAt")`),
        aggQuery(`l."productId" AS "productId", r."branchId" AS "branchId",
           SUM(-l."qtyMilli") AS qty, SUM(-l."amountPiasters") AS rev`,
          `"SaleReturnLine" l JOIN "SaleReturn" r ON r.id = l."returnId"`,
          `r."createdAt"`),
        aggQuery(`l."productId" AS "productId", o."branchId" AS "branchId",
           SUM(l."qtyMilli") AS qty, SUM(l."lineTotalPiasters") AS rev`,
          `"DeliveryLine" l JOIN "DeliveryOrder" o ON o.id = l."orderId"`,
          `o."deliveredAt"`, `AND o."status" IN ('DELIVERED', 'RETURNED')`),
        aggQuery(`l."productId" AS "productId", o."branchId" AS "branchId",
           SUM(-l."qtyMilli") AS qty, SUM(-l."lineTotalPiasters") AS rev`,
          `"DeliveryLine" l JOIN "DeliveryOrder" o ON o.id = l."orderId"`,
          `o."cancelledAt"`, `AND o."status" = 'RETURNED'`),
        aggQuery(`c."productId" AS "productId", c."branchId" AS "branchId",
           SUM(c."qtyMilli") AS qty, SUM(c."totalPiasters") AS rev`,
          `"CakeOrder" c`, `c."deliveredAt"`,
          `AND c."status" = 'DELIVERED' AND c."productId" IS NOT NULL AND c."qtyMilli" > 0`),
      ]);
      return [...sales, ...returns, ...delivery, ...deliveryReturns,
        ...cakes.map((c) => ({ ...c, kind: "cake" }))];
    };
    // نطاق OR من أول الاستعلام: كاشير/مدير مربوط ما توصلهوش تشغيلات
    // ولا تحويلات ولا تشغيلات مخزون فروع تانية أصلًا.
    const myBranch = user.role === "CASHIER" ? branchScope : adminBranch;
    const [aggRows, prodRuns, purchases, orderedPurchases, payments, allIngredients, openTransferLines, productBatches, onOrderLines, tomorrowCakes, ingredientBatches, stockoutRows, calendarRows, resourceRows, markdownRows] = await Promise.all([
      demandRows(),

      db.productionBatch.findMany({
        where: { createdAt: { gte: from },
          ...(myBranch ? { branchId: myBranch } : {}) },
        include: { recipe: { include: { lines: true } } },
      }),
      // مستحق المورد من مشتريات مستلمة/مرتجعة بس — المطلوب لسه ما بقاش دين
      db.purchase.groupBy({ by: ["supplierId"],
        where: { status: { in: ["RECEIVED", "RETURNED"] } },
        _sum: { totalPiasters: true, returnedPiasters: true } }),
      // طلبات لسه ما استلمتش: الدفعة عليها مقدمة مش رصيد للاسترداد
      db.purchase.groupBy({ by: ["supplierId"],
        where: { status: "ORDERED" }, _sum: { totalPiasters: true } }),
      db.supplierPayment.groupBy({ by: ["supplierId"], _sum: { amountPiasters: true } }),
      db.ingredient.findMany({ where: { active: true } }),
      // تحويلات مفتوحة من القاعدة مش من قائمة مسقوفة — السقف ما يكسرش حساب
      db.transferLine.findMany({
        where: { transfer: { status: { in: ["PENDING", "IN_TRANSIT"] },
          ...(myBranch ? { OR: [{ fromBranchId: myBranch },
            { toBranchId: myBranch }] } : {}) } },
        select: { productId: true, qtyMilli: true,
          transfer: { select: { status: true, fromBranchId: true, toBranchId: true } } },
      }),
      // تشغيلات مخزون الأصناف بتجميع (صنف×فرع×انتهاء) — الصلاحية من التشغيلة
      db.inventoryBatch.groupBy({ by: ["productId", "branchId", "expiresAt"],
        where: { qtyMilli: { gt: 0 }, productId: { not: null },
          ...(myBranch ? { branchId: myBranch } : {}) },
        _sum: { qtyMilli: true } }),
      db.purchaseLine.groupBy({ by: ["ingredientId"],
        where: { purchase: { status: "ORDERED" } }, _sum: { qtyMilli: true } }),
      // طلبات تورتة معروفة مستحقة بكرة بصنف جاهز: طلب مؤكد مش توقّع —
      // تجاهلها كان بيقترح إنتاج أقل من التزام متباع أصلًا.
      db.cakeOrder.groupBy({ by: ["productId", "branchId"],
        where: { status: { in: ["NEW", "PREP", "READY"] },
          pickupAt: { gte: tomorrow, lt: startOfDay(2) },
          productId: { not: null }, qtyMilli: { gt: 0 },
          ...(myBranch ? { branchId: myBranch } : {}) },
        _sum: { qtyMilli: true } }),
      // تشغيلات خامات بانتهائها لحساب المركز الفعّال FEFO في إعادة الطلب
      db.inventoryBatch.groupBy({ by: ["ingredientId", "branchId", "expiresAt"],
        where: { qtyMilli: { gt: 0 }, ingredientId: { not: null },
          ...(myBranch ? { branchId: myBranch } : {}) },
        _sum: { qtyMilli: true } }),
      // نفاد مسجل: طلب مرقّب يدخل السلسلة بعلم رقابة (مش مبيعات)
      db.stockoutEvent.findMany({ where: { createdAt: { gte: from },
        ...(myBranch ? { branchId: myBranch } : {}) },
        select: { productId: true, branchId: true, qtyMilli: true, createdAt: true } })
        .catch(() => []),
      db.calendarEvent.findMany({ where: { active: true,
        dateKey: { gte: cairoParts(today).year + "-" + cairoParts(today).month + "-" + cairoParts(today).day } },
        orderBy: { dateKey: "asc" }, take: 30 }).catch(() => []),
      db.resource.findMany({ where: { active: true },
        orderBy: { createdAt: "asc" } }).catch(() => []),
      db.saleLine.findMany({ where: { markdownBps: { gt: 0 },
        sale: { createdAt: { gte: startOfDay(-30) } } },
        select: { productId: true, qtyMilli: true, lineTotalPiasters: true,
          markdownBps: true } }).catch(() => []),
    ]);
    const scopedLines = (myBranch ? aggRows.filter((l) => l.branchId === myBranch) : aggRows)
      .map((l) => ({ productId: l.productId, branchId: l.branchId, kind: l.kind,
        createdAt: new Date(l.d), netQty: Number(l.qty), netRev: Math.round(Number(l.rev)) }));
    // سلسلة فلوس يومية (للتوقّع والـbacktest) — المصنع مالوش فلوس مبيعات
    const moneySeries = Array(DAYS).fill(0) as number[];
    const qtyByProduct = new Map<string, number[]>();
    const qtyByProductBranch = new Map<string, number[]>();
    const cakeQtyByProductBranch = new Map<string, number[]>();
    const rev14 = new Map<string, { qty: number; rev: number }>();
    for (const l of scopedLines) {
      const i = dayIdx(l.createdAt); if (i < 0 || i >= DAYS) continue;
      const netQty = l.netQty, netRev = l.netRev;
      moneySeries[i] += netRev;
      if (!qtyByProduct.has(l.productId)) qtyByProduct.set(l.productId, Array(DAYS).fill(0));
      qtyByProduct.get(l.productId)![i] += netQty;
      const bk = `${l.productId}:${l.branchId}`;
      if (!qtyByProductBranch.has(bk)) qtyByProductBranch.set(bk, Array(DAYS).fill(0));
      qtyByProductBranch.get(bk)![i] += netQty;
      if (l.kind === "cake") {
        if (!cakeQtyByProductBranch.has(bk)) cakeQtyByProductBranch.set(bk, Array(DAYS).fill(0));
        cakeQtyByProductBranch.get(bk)![i] += netQty;
      }
      if (i >= DAYS - 14) {
        const cur = rev14.get(l.productId) ?? { qty: 0, rev: 0 };
        cur.qty += netQty; cur.rev += netRev; rev14.set(l.productId, cur);
      }
    }
    // النفاد طلب حقيقي ما اتباعش: يزود سلسلة الطلب (مرقّب) من غير فلوس
    for (const so of stockoutRows) {
      const i = dayIdx(so.createdAt); if (i < 0 || i >= DAYS) continue;
      if (!qtyByProduct.has(so.productId)) qtyByProduct.set(so.productId, Array(DAYS).fill(0));
      qtyByProduct.get(so.productId)![i] += so.qtyMilli;
      const bk = `${so.productId}:${so.branchId}`;
      if (!qtyByProductBranch.has(bk)) qtyByProductBranch.set(bk, Array(DAYS).fill(0));
      qtyByProductBranch.get(bk)![i] += so.qtyMilli;
    }
    const activeDays = moneySeries.filter((v) => v > 0).length;
    const moneyForecast = isFactory ? null : forecastTomorrow(moneySeries, weekdays, tomorrowWd);
    const bt = isFactory ? null : backtestMape(moneySeries, weekdays);
    const recipeByProduct = new Map(recipes.filter((r) => r.active).map((r) => [r.productId, r]));
    const runsByProduct = new Map<string, typeof prodRuns>();
    for (const r of prodRuns) {
      if (!runsByProduct.has(r.productId)) runsByProduct.set(r.productId, []);
      runsByProduct.get(r.productId)!.push(r);
    }
    // PENDING لسه عند المرسل (مخزونه محسوب) — اللي في الطريق فعلًا
    // IN_TRANSIT بس، وإلا الكمية بتتحسب مرتين وبيقل الإنتاج المقترح كذبًا.
    const inTransit = new Map<string, number>();
    const incomingPlanned = new Map<string, number>(); // صنف:فرع — معلّق+في الطريق
    const outgoingPending = new Map<string, number>();
    for (const l of openTransferLines) {
      const t = l.transfer;
      if (t.status === "IN_TRANSIT")
        inTransit.set(l.productId, (inTransit.get(l.productId) ?? 0) + l.qtyMilli);
      const ik = `${l.productId}:${t.toBranchId}`;
      incomingPlanned.set(ik, (incomingPlanned.get(ik) ?? 0) + l.qtyMilli);
      if (t.status === "PENDING") {
        const ok = `${l.productId}:${t.fromBranchId}`;
        outgoingPending.set(ok, (outgoingPending.get(ok) ?? 0) + l.qtyMilli);
      }
    }
    const batchesByProductBranch = new Map<string, { qtyMilli: number; daysToExpiry: number }[]>();
    const nowMs = Date.now();
    for (const b of productBatches) {
      if (!b.productId) continue;
      const k = `${b.productId}:${b.branchId}`;
      if (!batchesByProductBranch.has(k)) batchesByProductBranch.set(k, []);
      batchesByProductBranch.get(k)!.push({
        qtyMilli: b._sum.qtyMilli ?? 0,
        daysToExpiry: b.expiresAt ? (b.expiresAt.getTime() - nowMs) / 86400_000 : Number.POSITIVE_INFINITY,
      });
    }

    // مخزون صالح لبكرة: تشغيلة بتنتهي النهاردة (قبل بداية بكرة) مش
    // تغطية لبكرة مهما كانت لسه حية دلوقتي — احتياج/تحويل/إنتاج/
    // نفاد كانوا بيتحسبوا عليها فيختفي الاحتياج الحقيقي.
    const usableTomorrowByProductBranch = new Map<string, number>();
    for (const b of productBatches) {
      if (!b.productId) continue;
      if (b.expiresAt && b.expiresAt.getTime() < tomorrow.getTime()) continue;
      const k = `${b.productId}:${b.branchId}`;
      usableTomorrowByProductBranch.set(k,
        (usableTomorrowByProductBranch.get(k) ?? 0) + (b._sum.qtyMilli ?? 0));
    }
    const knownCakeByProductBranch = new Map<string, number>();
    for (const c of tomorrowCakes) {
      if (!c.productId) continue;
      knownCakeByProductBranch.set(`${c.productId}:${c.branchId}`, c._sum.qtyMilli ?? 0);
    }
    const branchTargetByProductBranch = new Map<string, number>();
    const cakeExcessByProduct = new Map<string, number>();
    const deterministicFloorByProduct = new Map<string, number>();
    // ملتزم القرار = تورتة معروفة متباعة بس؛ الحد الأدنى سياسة مخزون
    // مش التزام متباع، فما يدخلش committed ويتعارض كأنه طلب مؤكد.
    const committedFloorByProduct = new Map<string, number>();
    const ingredientBatchesById = new Map<string, { qtyMilli: number; daysToExpiry: number }[]>();
    for (const b of ingredientBatches) {
      if (!b.ingredientId) continue;
      if (!ingredientBatchesById.has(b.ingredientId)) ingredientBatchesById.set(b.ingredientId, []);
      ingredientBatchesById.get(b.ingredientId)!.push({
        qtyMilli: b._sum.qtyMilli ?? 0,
        daysToExpiry: b.expiresAt ? (b.expiresAt.getTime() - nowMs) / 86400_000
          : Number.POSITIVE_INFINITY });
    }

    const forecast: Snapshot["ops"]["forecast"] = [];
    // مدخلات قرار بكرة الموحّد بتتجمع من نفس حساب الخطة — القرار طبقة
    // فوق suggestedBatches مش بديلها، وبيشرح الفرق بالقيود المشتركة.
    const decisionItems: import("@/lib/domain/decision").DecisionItemInput[] = [];
    const transferPlanByProduct = new Map<string, ReturnType<typeof transferVsProduce>>();
    const branchSigma = new Map<string, number | null>();
    const branchForecast = new Map<string, number | null>();
    const expiryRowsCalc: Snapshot["ops"]["expiryRisk"] = [];
    const tomorrowKey = (() => { const tp = cairoParts(startOfDay(1));
      return `${tp.year}-${tp.month}-${tp.day}`; })();
    const tomorrowEvent = calendarRows.find((e) => e.dateKey === tomorrowKey
      && !e.branchId) ?? null;
    // تكلفة مكوّن منتج من وصفته (تكراري بحد دورات)
    const recipeMapForExplode = new Map(recipes.filter((r) => r.active)
      .map((r) => [r.productId, { yieldQtyMilli: r.yieldQtyMilli,
        lines: r.lines.map((l) => ({ ingredientId: l.ingredientId,
          componentProductId: l.componentProductId, qtyMilli: l.qtyMilli })) }]));
    const compCostMemo = new Map<string, number>();
    const compUnitCost = (productId: string, path = new Set<string>()): number => {
      const memo = compCostMemo.get(productId);
      if (memo !== undefined) return memo;
      if (path.has(productId)) return 0; // دورة: صفر معلن في الاقتصاديات الناقصة
      const r = recipes.find((x) => x.productId === productId && x.active);
      if (!r || r.yieldQtyMilli <= 0) { compCostMemo.set(productId, 0); return 0; }
      path.add(productId);
      const batch = r.lines.reduce((a, l) => a + (l.qtyMilli / 1000)
        * (l.ingredient?.costPiastersPerUnit
          ?? compUnitCost(l.componentProductId!, path)), 0)
        + r.labourPiasters + r.packagingPiasters + r.overheadPiasters;
      path.delete(productId);
      const unit = Math.round(batch / (r.yieldQtyMilli / 1000));
      compCostMemo.set(productId, unit);
      return unit;
    };
    const lineUnitCost = (l: { ingredient?: { costPiastersPerUnit: number } | null;
      componentProductId?: string | null }) =>
      l.ingredient?.costPiastersPerUnit
      ?? (l.componentProductId ? compUnitCost(l.componentProductId) : 0);
    for (const p of products) {
      const pSlice = sliceFromCreation(qtyByProduct.get(p.id), p.createdAt);
      const series = pSlice.xs;
      const fRaw = series ? forecastTomorrow(series, pSlice.wd, tomorrowWd) : null;
      // حدث تقويم بكرة: عامل مالك يضرب μ/σ، غيابه علم غير مقاس يوسّع σ
      const f = fRaw && tomorrowEvent ? (() => {
        const adj = calendarAdjust(fRaw.qty, fRaw.sigmaQty ?? 0, tomorrowEvent);
        return { ...fRaw, qty: adj.muQtyMilli,
          sigmaQty: adj.sigmaQtyMilli,
          loQty: Math.round((fRaw.loQty ?? fRaw.qty) * (fRaw.qty > 0 ? adj.muQtyMilli / fRaw.qty : 1)),
          hiQty: Math.round((fRaw.hiQty ?? fRaw.qty) * (fRaw.qty > 0 ? adj.muQtyMilli / fRaw.qty : 1)) };
      })() : fRaw;
      const branchNeed = shops
        .filter((b) => !myBranch || b.id === myBranch)
        .map((b) => {
          const bSlice = sliceFromCreation(qtyByProductBranch.get(`${p.id}:${b.id}`), p.createdAt);
          const bf = bSlice.xs ? forecastTomorrow(bSlice.xs, bSlice.wd, tomorrowWd) : null;
          branchSigma.set(`${p.id}:${b.id}`, bf?.sigmaQty ?? null);
          branchForecast.set(`${p.id}:${b.id}`, bf ? bf.qty : null);
          const stock = stockByProductBranch.get(`${p.id}:${b.id}`) ?? 0;
          const fq = bf?.qty ?? 0;
          const incoming = incomingPlanned.get(`${p.id}:${b.id}`) ?? 0;
          const outgoing = outgoingPending.get(`${p.id}:${b.id}`) ?? 0;
          // الاحتياج صافي بعد اللي جاي معلّق/في الطريق وبعد اللي وعدنا
          // بيه فرع تاني معلّق، وبحد أدنى المخزون وطلبات تورتة بكرة
          // المعروفة، وعلى المخزون الصالح لبكرة بس — صنف تحت الحد من
          // غير توقّع لسه احتياج حقيقي، والموقوف مالوش احتياج أصلًا.
          const usable = usableTomorrowByProductBranch.get(`${p.id}:${b.id}`) ?? 0;
          // تورتة بكرة المعروفة طلب مؤكد فوق البيع العادي، مش بديل
          // عنه: max(توقّع، تورتة) كان بيخلي فرع بيبيع ١٠٠٠٠ وعنده
          // تورتة ١٠٠٠٠ بكرة احتياجه ١٠٠٠٠ بس. التوقّع شايل متوسط
          // مكوّن التورت التاريخي، فاللي يزود هو فائض المعروف عن
          // المتوقع من التورت (من غير تاريخ تورت = المعروف كله زيادة).
          const cakeSlice = sliceFromCreation(cakeQtyByProductBranch.get(`${p.id}:${b.id}`), p.createdAt);
          const cakeSeries = cakeSlice.xs;
          const expectedCake = cakeSeries
            ? (forecastTomorrow(cakeSeries, cakeSlice.wd, tomorrowWd)?.qty
              ?? Math.round(cakeSeries.reduce((a, v) => a + v, 0)
                / Math.max(1, cakeSeries.length))) : 0;
          const knownCake = knownCakeByProductBranch.get(`${p.id}:${b.id}`) ?? 0;
          const cakeExcess = Math.max(0, knownCake - expectedCake);
          cakeExcessByProduct.set(p.id, (cakeExcessByProduct.get(p.id) ?? 0) + cakeExcess);
          deterministicFloorByProduct.set(p.id, (deterministicFloorByProduct.get(p.id) ?? 0)
            + (p.active ? Math.max(p.minStockQtyMilli, knownCake) : 0));
          committedFloorByProduct.set(p.id, (committedFloorByProduct.get(p.id) ?? 0)
            + (p.active ? knownCake : 0));
          const target = p.active ? Math.max(fq + cakeExcess, p.minStockQtyMilli, knownCake) : 0;
          branchTargetByProductBranch.set(`${p.id}:${b.id}`, target);
          // نفاد الفرع نفسه: مركز الفرع الفعلي مقابل توقّعه هو، مش
          // إجمالي بيخبي فرع بيخلص ورا فائض فرع تاني.
          const branchRisk = bf && bf.qty > 0 && bf.sigmaQty !== null
            ? stockoutRisk({ stockQtyMilli: Math.max(0, usable - outgoing) + incoming,
                forecastQtyMilli: bf.qty + cakeExcess, sigmaQtyMilli: bf.sigmaQty }) : null;
          return { branchId: b.id, branchName: b.name, forecastQtyMilli: fq, stockQtyMilli: stock,
            needQtyMilli: Math.max(0, target - (usable - outgoing) - incoming),
            stockoutPct: branchRisk?.stockoutPct ?? null,
            expectedShortageQtyMilli: branchRisk?.expectedShortageQtyMilli ?? null };
        });
      const stockTotal = myBranch
        ? (stockByProductBranch.get(`${p.id}:${myBranch}`) ?? 0)
        : branches.reduce((a, b) => a + (stockByProductBranch.get(`${p.id}:${b.id}`) ?? 0), 0);
      const totalNeed = branchNeed.reduce((a, b) => a + b.needQtyMilli, 0);
      const usableTotal = myBranch
        ? (usableTomorrowByProductBranch.get(`${p.id}:${myBranch}`) ?? 0)
        : branches.reduce((a, b) => a + (usableTomorrowByProductBranch.get(`${p.id}:${b.id}`) ?? 0), 0);
      const branchTargetSum = branchNeed.reduce((a, b) =>
        a + (branchTargetByProductBranch.get(`${p.id}:${b.branchId}`) ?? 0), 0);
      // انتهاء من التشغيلات لكل فرع بطلب الفرع نفسه
      let expectedExpired = 0, batchTotal = 0;
      for (const b of branchNeed) {
        const batches = (batchesByProductBranch.get(`${p.id}:${b.branchId}`) ?? [])
          .filter((x) => Number.isFinite(x.daysToExpiry));
        if (!batches.length) continue;
        // μ فعّالة من أفق الانتهاء نفسه (طلب تراكمي ÷ أيام) بدل μ بكرة
        // ثابتة على كل الأيام — ذروة بكرة ما تتعممش على عمر التشغيلة.
        const maxDays = Math.max(...batches.map((x) => x.daysToExpiry));
        const bSlice2 = sliceFromCreation(qtyByProductBranch.get(`${p.id}:${b.branchId}`), p.createdAt);
        const hz = maxDays > 0 ? horizonDemand(bSlice2.xs, bSlice2.wd, maxDays) : null;
        // مفيش توقّع للفرع = null مش صفر: المنتهي فعلًا بس المؤكد
        const risk = batchExpiryRisk({ batches,
          forecastDailyQtyMilli: hz ? hz.qty / maxDays
            : branchForecast.get(`${p.id}:${b.branchId}`) ?? null,
          sigmaDailyQtyMilli: hz?.sigma != null ? hz.sigma / Math.sqrt(maxDays)
            : branchSigma.get(`${p.id}:${b.branchId}`) ?? undefined });
        expectedExpired += risk.expectedExpiredQtyMilli;
        const branchBatchTotal = batches.reduce((a, x) => a + x.qtyMilli, 0);
        batchTotal += branchBatchTotal;
        if (risk.expectedExpiredQtyMilli > 0) expiryRowsCalc.push({
          productName: p.name, branchName: b.branchName, qtyMilli: risk.atRiskQtyMilli,
          sellBy: p.sellBy,
          // تغطية بأفق الطلب بسقف الصلاحية — ٩٩٩ يوم كانت كذبة عرض
          coverDays: horizonCoverDays(b.stockQtyMilli, bSlice2.xs, bSlice2.wd, p.shelfLifeDays)
            ?? coverDays(b.stockQtyMilli, b.forecastQtyMilli, p.shelfLifeDays) ?? 0,
          shelfLifeDays: p.shelfLifeDays,
          expectedExpiredQtyMilli: risk.expectedExpiredQtyMilli,
          expiryWastePct: branchBatchTotal > 0
            ? Math.round((risk.expectedExpiredQtyMilli / branchBatchTotal) * 1000) / 10
            : null,
        });
      }
      if ((!f || f.qty <= 0) && stockTotal <= 0 && totalNeed <= 0 && expectedExpired <= 0) continue;
      const recipe = recipeByProduct.get(p.id);
      const runs = runsByProduct.get(p.id) ?? [];
      const learnedDetail = learnedWasteDetail(
        runs.map((r) => ({ expectedQtyMilli: r.expectedQtyMilli, wasteQtyMilli: r.wasteQtyMilli,
          ageDays: Math.max(0, (today.getTime() - r.createdAt.getTime()) / 86400_000) })),
        recipe ? { priorBps: recipe.expectedWasteBps } : undefined);
      const learned = learnedDetail?.bps ?? null;
      const wasteBps = learned ?? recipe?.expectedWasteBps ?? 300;
      // تكلفة الوحدة القابلة للبيع صافية بعد الهالك: تكلفة التشغيلة
      // على العائد الإجمالي كانت بتقلل Co في newsvendor، وصنف هالكه
      // ٩٠٪ يبان رابح وهو بيخسر على كل وحدة صالحة.
      const recipeUnitCost = recipe && recipe.yieldQtyMilli > 0 && wasteBps < 10000 ? Math.round(
        (recipe.lines.reduce((a, l) => a + (l.qtyMilli / 1000) * lineUnitCost(l), 0)
          + recipe.labourPiasters + recipe.packagingPiasters + recipe.overheadPiasters)
        / ((recipe.yieldQtyMilli / 1000) * (1 - wasteBps / 10000))) : undefined;
      // تحويل مقابل إنتاج الأول: الخطة لازم تعرف اللي التحويل هيغطيه
      // قبل ما تقترح تشغيلات — وإلا نفس العجز بيتحل مرتين.
      if (!myBranch) transferPlanByProduct.set(p.id, transferVsProduce({
        branches: branchNeed.map((b) => ({
          branchId: b.branchId,
          forecastQtyMilli: branchTargetByProductBranch.get(`${p.id}:${b.branchId}`) ?? b.forecastQtyMilli,
          // σ على الجزء العشوائي بس: هدف الفرع شايل تورتة معروفة/
          // حد أدنى حتمي، ورفع خدمي عليه كان بيضخّم الاحتفاظ والعجز.
          sigmaQtyMilli: (() => { const sg = branchSigma.get(`${p.id}:${b.branchId}`);
            const tgt = branchTargetByProductBranch.get(`${p.id}:${b.branchId}`) ?? 0;
            return sg === null || sg === undefined ? undefined
              : Math.round(sg * Math.min(1, b.forecastQtyMilli / Math.max(1, tgt))); })(),
          stockQtyMilli: usableTomorrowByProductBranch.get(`${p.id}:${b.branchId}`) ?? 0,
          pendingOutQtyMilli: outgoingPending.get(`${p.id}:${b.branchId}`) ?? 0,
          pendingInQtyMilli: incomingPlanned.get(`${p.id}:${b.branchId}`) ?? 0,
          shelfLifeDays: p.shelfLifeDays, serviceLevel: 0.85 })),
        minTransferQtyMilli: Math.max(2000, (f?.qty ?? 0) * 0.15) }));
      // مركز فعلي بالمعلّق: فرع ناقص اللي وعد بيه وزايد اللي جايله،
      // والمصنع ناقص معلّقه الصادر وزايد اللي جايله — مرة واحدة بس،
      // زائد اللي التحويل المقترح هينقله من فائض لعجز.
      // خطة حتى من غير توقّع لو فيه هدف صريح (حد أدنى/تورتة معروفة):
      // غياب التوقّع كان بيخفي تشغيلات لازمة لالتزام معروف.
      // اقتصاديات كاملة = هدف newsvendor يحكم فعلًا: أرضية مجموع
      // أهداف الفروع كانت بتلغي أي قرار اقتصادي بالنقصان — منتج
      // خاسر (هدف NV صفر) كان بيتنتج له تشغيلات عشان أرضية التوقّع،
      // والاقتصاديات ما تعرفش غير تزود. الأرضية مع اقتصاديات =
      // التزامات حتمية بس (حد أدنى/تورتة معروفة)، وفائض التورتة
      // المعروف بيتحرك مع μ نفسه. من غير اقتصاديات الأرضية زي ما هي.
      const econComplete = p.pricePiasters > 0 && (recipeUnitCost ?? 0) > 0;
      const planStockQtyMilli = usablePlanStockQtyMilli({
          branches: branchNeed.map((b) => ({
            effectiveQtyMilli: (usableTomorrowByProductBranch.get(`${p.id}:${b.branchId}`) ?? 0)
              - (outgoingPending.get(`${p.id}:${b.branchId}`) ?? 0)
              + (incomingPlanned.get(`${p.id}:${b.branchId}`) ?? 0),
            capQtyMilli: branchTargetByProductBranch.get(`${p.id}:${b.branchId}`) ?? 0 })),
          transferAllocationsQtyMilli: (transferPlanByProduct.get(p.id)?.allocations ?? [])
            .reduce((a, x) => a + x.qtyMilli, 0),
          factoryEffectiveQtyMilli: branches.filter((b) => b.kind === "FACTORY")
            .reduce((a, b) => a + Math.max(0,
              (usableTomorrowByProductBranch.get(`${p.id}:${b.id}`) ?? 0)
              - (outgoingPending.get(`${p.id}:${b.id}`) ?? 0)
              + (incomingPlanned.get(`${p.id}:${b.id}`) ?? 0)), 0) });
      const plan = (myBranch || !recipe || !p.active || (!f && branchTargetSum <= 0)) ? null : suggestedBatches({
        forecastQtyMilli: (f?.qty ?? 0) + (cakeExcessByProduct.get(p.id) ?? 0),
        minTargetQtyMilli: econComplete
          ? (deterministicFloorByProduct.get(p.id) ?? 0) : branchTargetSum,
        stockQtyMilli: planStockQtyMilli,
        inTransitQtyMilli: 0, yieldQtyMilli: recipe.yieldQtyMilli, wasteBps,
        // σ مش متاحة = غياب صادق: صفر كان يقين كاذب بيخلي
        // newsvendor ينتج للمتوسط بثقة ١٠٠٪. من غيرها الهدف
        // متوسط خام وeconomicsIncomplete بيبان.
        sigmaQtyMilli: f?.sigmaQty ?? undefined,
        pricePiasters: p.pricePiasters, unitCostPiasters: recipeUnitCost,
        // قيمة إنقاذ متعلمة من بيع التخفيض الفعلي (عينة كافية بس)
        salvagePiasters: (() => {
          const rows = markdownRows.filter((m) => m.productId === p.id)
            .map((m) => ({ qtyMilli: m.qtyMilli,
              unitPricePiasters: p.pricePiasters,
              revenuePiasters: m.lineTotalPiasters }));
          const bps = learnedSalvageBps(rows)?.bps ?? null;
          return bps !== null && recipeUnitCost
            ? Math.round(recipeUnitCost * bps / 10000) : undefined;
        })(),
        // سقف الصلاحية بأفق الطلب: أيام فعّالة = طلب عمر الصلاحية
        // التراكمي ÷ μ بكرة، فالسقف جوه suggestedBatches يبقى طلب
        // الأفق الحقيقي مش μ بكرة×أيام (ذروة بكرة ما تتعممش).
        shelfLifeDays: (() => {
          const mu = (f?.qty ?? 0) + (cakeExcessByProduct.get(p.id) ?? 0);
          const hz = horizonDemand(series, pSlice.wd, p.shelfLifeDays);
          if (!hz || mu <= 0) return p.shelfLifeDays;
          return Math.min(p.shelfLifeDays * 2, Math.max(0.25, hz.qty / mu));
        })() });
      // قرار موحّد: مرغوب = خطة الصنف، ملتزم = تشغيلات الأرضية الحتمية
      // (حد أدنى/تورتة معروفة) فوق المخزون الصالح — منفصلة عشان ما
      // تتقصش بصمت. الكاشير بره أصلًا (myBranch)، فلا هامش ولا تكلفة له.
      if (plan && recipe && user.role !== "CASHIER") {
        const netYieldQtyMilli = recipe.yieldQtyMilli * (1 - wasteBps / 10000);
        // ملتزم = تورتة معروفة بس — الحد الأدنى مش التزام متباع
        const floorQtyMilli = committedFloorByProduct.get(p.id) ?? 0;
        decisionItems.push({
          id: p.id, name: p.name, sellBy: p.sellBy,
          desiredBatches: plan.batches,
          committedBatches: netYieldQtyMilli > 0
            ? Math.ceil(Math.max(0, floorQtyMilli - planStockQtyMilli) / netYieldQtyMilli) : 0,
          netYieldQtyMilli,
          forecastQtyMilli: (f?.qty ?? 0) + (cakeExcessByProduct.get(p.id) ?? 0),
          sigmaQtyMilli: f?.sigmaQty ?? null,
          stockQtyMilli: planStockQtyMilli,
          pricePiasters: p.pricePiasters,
          unitCostPiasters: recipeUnitCost ?? 0,
          batchCashPiasters: Math.round(
            recipe.lines.reduce((a, l) => a + (l.qtyMilli / 1000) * lineUnitCost(l), 0)
            + recipe.labourPiasters + recipe.packagingPiasters + recipe.overheadPiasters),
          ingredients: (() => {
            // مكوّن منتج يتفجر لخاماته — القرار يشوف الاحتياج الحقيقي
            try {
              const exploded = explodeComponentNeed({ productId: p.id,
                qtyMilli: recipe.yieldQtyMilli, recipes: recipeMapForExplode });
              return [...exploded.ingredients.entries()].map(
                ([ingredientId, qtyMilliPerBatch]) => ({
                  ingredientId, qtyMilliPerBatch: Math.round(qtyMilliPerBatch) }));
            } catch {
              return recipe.lines.filter((l) => l.ingredientId).map((l) => ({
                ingredientId: l.ingredientId!, qtyMilliPerBatch: l.qtyMilli }));
            }
          })(),
          resourceUses: (recipe.resourceUses ?? []).map((u) => ({
            resourceId: u.resourceId, qtyMilliPerBatch: u.qtyMilliPerBatch })),
        });
      }
      // نفاد لكل فرع وأسوأ فرع هو الرقم المعروض؛ النقص المتوقع مجموع
      // الفروع. الإجمالي القديم كان بيخبي فرع بيخلص ورا فائض غيره.
      const branchRisks = branchNeed.filter((b) => b.stockoutPct != null);
      const worstBranch = branchRisks.length
        ? branchRisks.reduce((a, b) => (b.stockoutPct! > a.stockoutPct! ? b : a)) : null;
      const soRisk = worstBranch ? {
        stockoutPct: worstBranch.stockoutPct!,
        expectedShortageQtyMilli: branchRisks.reduce((a, b) =>
          a + (b.expectedShortageQtyMilli ?? 0), 0),
      } : (f && f.qty > 0 && f.sigmaQty !== null
        ? stockoutRisk({ stockQtyMilli: usableTotal + (inTransit.get(p.id) ?? 0),
            forecastQtyMilli: f.qty, sigmaQtyMilli: f.sigmaQty }) : null);
      forecast.push({
        productId: p.id, productName: p.name, sellBy: p.sellBy, shelfLifeDays: p.shelfLifeDays,
        forecastQtyMilli: f?.qty ?? 0, dailyAvgQtyMilli: f?.dailyAvg ?? 0,
        trendPct: f ? Math.round(f.trendPct * 10) / 10 : 0,
        stockQtyMilli: stockTotal,
        coverDays: f ? (horizonCoverDays(usableTotal, series, pSlice.wd, p.shelfLifeDays)
          ?? coverDays(usableTotal, f.qty, p.shelfLifeDays)) : null,
        worstBranchStockout: worstBranch ? { branchId: worstBranch.branchId,
          branchName: worstBranch.branchName, stockoutPct: worstBranch.stockoutPct! } : null,
        recipeId: recipe?.id ?? null,
        suggestedBatches: plan ? plan.batches : null,
        learnedWasteBps: myBranch ? null : learned,
        expectedWasteBps: myBranch ? null : (recipe?.expectedWasteBps ?? null),
        wasteRuns: runs.length, branchNeed,
        forecastLoQtyMilli: f?.loQty ?? null, forecastHiQtyMilli: f?.hiQty ?? null,
        sigmaQtyMilli: f?.sigmaQty ?? null, forecastMethod: f?.method, demandCategory: f?.category,
        weekdayFactor: f ? Math.round(f.weekdayFactor * 100) / 100 : 1,
        stockoutPct: soRisk?.stockoutPct ?? null,
        expectedShortageQtyMilli: soRisk?.expectedShortageQtyMilli ?? null,
        expectedExpiredQtyMilli: expectedExpired > 0 ? expectedExpired : null,
        expiryWastePct: batchTotal > 0 && expectedExpired > 0
          ? Math.round((expectedExpired / batchTotal) * 1000) / 10 : null,
        productionTargetQtyMilli: plan?.targetQtyMilli ?? null,
        cappedByShelfLife: plan?.cappedByShelfLife ?? false,
        minBatchExceedsShelfCap: plan?.minBatchExceedsShelfCap ?? false,
        learnedWasteCiLoBps: myBranch ? null : (learnedDetail?.ciLoBps ?? null),
        learnedWasteCiHiBps: myBranch ? null : (learnedDetail?.ciHiBps ?? null),
      });
    }
    // الاحتياج والخطر قبل الإيراد — سقف القائمة ما يدفنش صنف ناقص رخيص
    const urgency = (x: Snapshot["ops"]["forecast"][number]) => {
      const price = products.find((p) => p.id === x.productId)?.pricePiasters ?? 0;
      const needValue = x.branchNeed.reduce((a, b) => a + b.needQtyMilli, 0) * price / 1000;
      const expiryValue = (x.expectedExpiredQtyMilli ?? 0) * price / 1000;
      return needValue + expiryValue + (x.suggestedBatches ?? 0) * 1000;
    };
    forecast.sort((a, b) => urgency(b) - urgency(a)
      || b.forecastQtyMilli * (products.find((p) => p.id === b.productId)?.pricePiasters ?? 0)
        - a.forecastQtyMilli * (products.find((p) => p.id === a.productId)?.pricePiasters ?? 0));
    opsTruncated.forecast = forecast.length > 12;

    const totalRev14 = [...rev14.values()].reduce((a, v) => a + v.rev, 0);
    // صنف اتوقف بعد ما باع آخر ١٤ يوم مش في قائمة الكاشير/المصنع —
    // بيخرج من الترتيب بهدوء بدل ما يوقع الـsnapshot كله.
    const bestSellersAll = [...rev14.entries()]
      .flatMap(([pid, v]) => { const p = products.find((x) => x.id === pid);
        if (!p || v.qty <= 0) return [];
        return [{ productId: pid, productName: p.name, qtyMilli: v.qty, sellBy: p.sellBy,
          revenuePiasters: v.rev, sharePct: totalRev14 ? Math.round((v.rev / totalRev14) * 1000) / 10 : 0 }]; })
      .sort((a, b) => b.revenuePiasters - a.revenuePiasters);
    const bestSellers = bestSellersAll.slice(0, 9);
    opsTruncated.bestSellers = bestSellersAll.length > 9;

    // إعادة طلب خامات: استهلاك فعلي + اللي مطلوب فعلًا (ORDERED) في المركز.
    // مهلة/EOQ من إعدادات صريحة بس (ops.leadDays إلخ) — مفيش رقم مخترع؛
    // من غيرها التغطية بس ونقطة الطلب null بصدق.
    const usedByIngredient = new Map<string, number>();
    const dailyUseByIngredient = new Map<string, number[]>();
    // الاستهلاك الفعلي من حركات المخزون — وصفة اتعدلت النهاردة ما
    // تعيدش كتابة استهلاك الشهر اللي فات بمقاديرها الجديدة.
    const consumeMoves = await db.stockMovement.findMany({
      where: { kind: "PRODUCTION_CONSUME", ingredientId: { not: null }, createdAt: { gte: from } },
      select: { ingredientId: true, qtyMilli: true, createdAt: true } });
    for (const m of consumeMoves) {
      if (!m.ingredientId) continue;
      const used = Math.abs(m.qtyMilli);
      usedByIngredient.set(m.ingredientId, (usedByIngredient.get(m.ingredientId) ?? 0) + used);
      const di = dayIdx(m.createdAt);
      if (di >= 0 && di < DAYS) {
        if (!dailyUseByIngredient.has(m.ingredientId)) dailyUseByIngredient.set(m.ingredientId, Array(DAYS).fill(0));
        dailyUseByIngredient.get(m.ingredientId)![di] += used;
      }
    }
    const numSetting = (k: string) => {
      const v = Number(setting(k));
      return Number.isFinite(v) && v > 0 ? v : undefined;
    };
    const onOrderByIngredient = new Map(onOrderLines.map((l) => [l.ingredientId, l._sum.qtyMilli ?? 0]));
    const reorderAll = (myBranch ? [] : allIngredients.flatMap((ing) => {
      const plan = reorderPlan({ stockQtyMilli: ingredientStock.get(ing.id) ?? 0,
        usedQtyMilli28d: usedByIngredient.get(ing.id) ?? 0, minStockQtyMilli: ing.minStockQtyMilli,
        // خامة اتعملت جوه النافذة: أيام قبل وجودها مش استهلاك صفري
        dailyUseSeriesQtyMilli: (() => { const series = dailyUseByIngredient.get(ing.id);
          if (!series || ing.createdAt <= from) return series;
          const createdIdx = Math.max(0, Math.min(DAYS, dayIdx(ing.createdAt)));
          const firstUse = series.findIndex((v) => v !== 0);
          return series.slice(firstUse >= 0 ? Math.min(createdIdx, firstUse) : createdIdx); })(),
        leadDays: numSetting("ops.leadDays"), leadSigmaDays: numSetting("ops.leadSigmaDays"),
        serviceLevel: (() => { const v = numSetting("ops.serviceLevel"); return v !== undefined && v > 1 && v <= 100 ? v / 100 : v; })(),
        onOrderQtyMilli: onOrderByIngredient.get(ing.id) ?? 0,
        orderCostPiasters: numSetting("ops.orderCostPiasters"),
        unitCostPiasters: ing.costPiastersPerUnit > 0 ? ing.costPiastersPerUnit : undefined,
        holdingRateBpsPerYear: numSetting("ops.holdingRateBpsPerYear"),
        shelfLifeDays: numSetting("ops.ingredientShelfLifeDays"),
        packQtyMilli: numSetting("ops.packQtyMilli"),
        stockBatches: ingredientBatchesById.get(ing.id) });
      if (!plan || plan.reorderQtyMilli <= 0) return [];
      return [{ ingredientId: ing.id, name: ing.name, baseUnit: ing.baseUnit,
        stockQtyMilli: ingredientStock.get(ing.id) ?? 0, dailyUseQtyMilli: plan.dailyUseQtyMilli,
        coverDays: plan.coverDays, reorderQtyMilli: plan.reorderQtyMilli,
        costPiasters: Math.round((plan.reorderQtyMilli / 1000) * ing.costPiastersPerUnit),
        reorderPointQtyMilli: plan.reorderPointQtyMilli, safetyStockQtyMilli: plan.safetyStockQtyMilli,
        eoqQtyMilli: plan.eoqQtyMilli, stockoutBeforeArrivalPct: plan.stockoutBeforeArrivalPct,
        cappedByExpiry: plan.cappedByExpiry, aboveReorderPoint: plan.aboveReorderPoint }];
    })).sort((a, b) => a.coverDays - b.coverDays);
    const reorder = reorderAll.slice(0, 8);
    opsTruncated.reorder = reorderAll.length > 8;

    // تحويل مقابل إنتاج بمخزون فعّال: المانح ناقص المعلّق الصادر،
    // والمستقبل زائد المعلّق/الواصل — ما نقترحش تحويل مكرر.
    const transferSuggestions: Snapshot["ops"]["transferSuggestions"] = [];
    let transferTotal = 0;
    if (!myBranch) for (const f of forecast) {
      const tp = transferPlanByProduct.get(f.productId);
      if (!tp) continue;
      transferTotal += tp.allocations.length;
      for (const a of tp.allocations) {
        if (transferSuggestions.length >= 4) break;
        transferSuggestions.push({ productName: f.productName, sellBy: f.sellBy,
          fromBranchName: shops.find((b) => b.id === a.fromBranchId)?.name ?? "",
          toBranchName: shops.find((b) => b.id === a.toBranchId)?.name ?? "",
          qtyMilli: a.qtyMilli, expiryAvoidedQtyMilli: a.expiryAvoidedQtyMilli,
          residualNeedQtyMilli: tp.residualNeedQtyMilli });
      }
    }
    opsTruncated.transferSuggestions = transferTotal > transferSuggestions.length;

    const expiryRisk = expiryRowsCalc
      .sort((a, b) => (b.expectedExpiredQtyMilli ?? 0) - (a.expectedExpiredQtyMilli ?? 0));
    opsTruncated.expiryRisk = expiryRisk.length > 5;

    // رصيد مورد عام من غير عمود فرع للمدفوعات: مدير مربوط ما يشوفش
    // مستحق كل الفروع متسمي مستحقه (زي الصافي والتدقيق بالضبط)
    const supplierBalances = privileged && !adminBranch ? suppliers.map((s) => {
      const agg = purchases.find((x) => x.supplierId === s.id)?._sum;
      const purchased = (agg?.totalPiasters ?? 0) - (agg?.returnedPiasters ?? 0);
      const paid = payments.find((x) => x.supplierId === s.id)?._sum.amountPiasters ?? 0;
      const ordered = orderedPurchases.find((x) => x.supplierId === s.id)?._sum.totalPiasters ?? 0;
      // فائض الدفع بيتقسم: لحد قيمة طلبات لسه ما استلمتش = دفعة مقدمة
      // (مش رصيد دائن للاسترداد)، واللي فوقها بس قابل للاسترداد
      // (مرتجع اتدفع تمنه). due السالب = القابل للاسترداد حصرًا.
      const excess = Math.max(0, paid - purchased);
      const advance = Math.min(excess, ordered);
      const receivable = excess - advance;
      return { supplierId: s.id, name: s.name, purchasedPiasters: purchased,
        paidPiasters: paid, duePiasters: purchased - paid + advance,
        receivablePiasters: receivable, advancePiasters: advance,
        orderedPiasters: ordered };
    }) : [];

    /* قرار بكرة الموحّد: نفس مدخلات الخطة + مخزون خامات المصنع.
       نطاق مخزون الخامات: تشغيلات المصنع الصالحة لبكرة بس (منتهية
       قبل بكرة بره) — خامة قاعدة في فرع بيع مش متاحة لتشغيلة بكرة
       في المصنع، وحسابها كان بيخفي نقص حقيقي. إعادة الطلب أساسها
       أوسع (كل الفروع) وده مقصود ومختلف. طاقة/سيولة من إعدادات صريحة بس؛
       غيابها = غير مقيد ومُعلن في الواجهة، ممنوع رقم مخترع.
       الكاشير/المدير المربوط: myBranch بيمنع الخطة أصلًا فالقرار null
       ولا هامش ولا تكلفة بيوصلوا. المصنع: تخصيص وخامات ونقد خارج،
       والإيراد/الربح null — مفيش هامش للمصنع. */
    const decision: Snapshot["ops"]["decision"] = decisionItems.length
      && user.role !== "CASHIER" ? await (async () => {
      const { decideScenarios, planExecutionStatus } = await import("@/lib/domain/decision");
      const factoryIds = new Set(branches.filter((b) => b.kind === "FACTORY").map((b) => b.id));
      const factoryUsableTomorrow = new Map<string, number>();
      for (const b of ingredientBatches) {
        if (!b.ingredientId || !factoryIds.has(b.branchId)) continue;
        if (b.expiresAt && b.expiresAt.getTime() < tomorrow.getTime()) continue;
        factoryUsableTomorrow.set(b.ingredientId,
          (factoryUsableTomorrow.get(b.ingredientId) ?? 0) + (b._sum.qtyMilli ?? 0));
      }
      const { ownerWeightsFromSettings } = await import("./services");
      const ownerWeights = ownerWeightsFromSettings((k) => setting(k));
      const decisionInputs = buildDecisionInputs({
        items: decisionItems,
        ingredients: allIngredients,
        factoryStockByIngredient: factoryUsableTomorrow,
        factoryBatchesPerDay: numSetting("ops.factoryBatchesPerDay") ?? null,
        planCashLimitPiasters: numSetting("ops.planCashLimitPiasters") ?? null,
        resources: resourceRows.map((r) => ({ id: r.id, name: r.name,
          kind: r.kind, unitLabel: r.unitLabel,
          capacityMilliPerDay: r.capacityMilliPerDay })),
        ownerWeights,
        // احتياج فروع كل الأصناف للاعتماد — forecast العرض مقصوص ١٢
        branchNeeds: forecast.map((f) => ({ productId: f.productId,
          needs: f.branchNeed.map((b) => ({ branchId: b.branchId,
            needQtyMilli: b.needQtyMilli })) })),
      });
      opts?.captureDecisionInputs?.(decisionInputs);
      const scenarios = decideScenarios(decisionInputs, ownerWeights);
      // حالة خطة بكرة المعتمدة لو موجودة — منفذة لما كل سطورها غير
      // المتخطاة (SKIPPED: مخصص صفر) DONE وفيه سطر منفذ واحد على الأقل؛
      // خطة كلها SKIPPED ما اتنفذتش، وسطر متخطى ما يمنعش EXECUTED
      const planRow = await (async () => {
        try {
          const tp = cairoParts(startOfDay(1));
          return await db.decisionPlan.findFirst({
            where: { planDate: `${tp.year}-${tp.month}-${tp.day}`, status: "APPROVED" },
            include: { lines: { select: { status: true } } } });
        } catch { return null; }
      })();
      const planTasks = await (async () => {
        try {
          const rows = await db.decisionPlanLine.findMany({
            where: { plan: { status: "APPROVED" },
              status: { in: ["PLANNED", "PARTIAL"] }, allocatedBatches: { gt: 0 } },
            include: { product: { select: { name: true } } },
            orderBy: { createdAt: "desc" }, take: 30 });
          return rows.map((l) => ({ id: l.id, productId: l.productId,
            productName: l.product.name, allocatedBatches: l.allocatedBatches,
            executedBatches: l.executedBatches, status: l.status }));
        } catch { return []; }
      })();
      return {
        planTasks,
        capacitySet: scenarios[0].result.capacitySet,
        cashLimitSet: scenarios[0].result.cashLimitSet,
        planStatus: !planRow ? null : planExecutionStatus(planRow.lines),
        approvedScenarioId: planRow?.scenario ?? null,
        ownerWeightsSet: !!ownerWeights,
        calendarEvents: calendarRows.map((e) => ({ id: e.id, name: e.name,
          dateKey: e.dateKey, factorBps: e.factorBps,
          measured: e.factorBps !== null })),
        resources: resourceRows.map((r) => ({ id: r.id, name: r.name,
          kind: r.kind, unitLabel: r.unitLabel,
          capacityMilliPerDay: r.capacityMilliPerDay, branchId: r.branchId })),
        backtest: privileged && !adminBranch ? await (async () => {
          try {
            const { decisionBacktest } = await import("./services");
            const bt2 = await decisionBacktest(db, user);
            return { sampleLines: bt2.sampleLines, minLines: bt2.minLines,
              enough: bt2.enough, censoredExcluded: bt2.censoredExcluded,
              actualProfitPiasters: bt2.enough ? bt2.actualProfitPiasters : null,
              oracleProfitPiasters: bt2.enough ? bt2.oracleProfitPiasters : null,
              desiredProfitPiasters: bt2.enough ? bt2.desiredProfitPiasters : null,
              zeroProfitPiasters: bt2.enough ? bt2.zeroProfitPiasters : null,
              regretPiasters: bt2.enough ? bt2.regretPiasters : null };
          } catch { return null; }
        })() : null,
        overrides: privileged && !adminBranch ? await (async () => {
          try {
            const { overrideReport } = await import("./services");
            return await overrideReport(db, user);
          } catch { return null; }
        })() : null,
        scenarios: scenarios.map(({ id, result }) => ({
          id,
          items: result.items.map((r) => ({
            productId: r.id, productName: r.name, sellBy: r.sellBy,
            desiredBatches: r.desiredBatches, committedBatches: r.committedBatches,
            allocatedBatches: r.allocatedBatches,
            cutReason: r.cutReason ? { kind: r.cutReason.kind,
              ingredientName: r.cutReason.ingredientName,
              resourceName: r.cutReason.resourceName } : null,
            expectedShortageQtyMilli: r.expectedShortageQtyMilli,
            expectedLeftoverQtyMilli: r.expectedLeftoverQtyMilli })),
          ingredients: result.ingredients.map((g) => ({
            ingredientId: g.id, name: g.name, baseUnit: g.baseUnit,
            stockQtyMilli: g.stockQtyMilli, usedQtyMilli: g.usedQtyMilli,
            remainingQtyMilli: g.remainingQtyMilli,
            utilizationPct: g.utilizationPct,
            purchaseShortfallQtyMilli: g.purchaseShortfallQtyMilli,
            purchaseShortfallCostPiasters: g.purchaseShortfallCostPiasters,
            allocatedShortfallQtyMilli: g.allocatedShortfallQtyMilli,
            allocatedShortfallCostPiasters: g.allocatedShortfallCostPiasters })),
          resources: result.resources,
          totals: { ...result.totals,
            expectedRevenuePiasters: isFactory ? null : result.totals.expectedRevenuePiasters,
            expectedProfitPiasters: isFactory ? null : result.totals.expectedProfitPiasters },
          bindingConstraints: result.bindingConstraints.map((b) => {
            // سعر ظل تقريبي من أول تشغيلة مقصوصة بسبب القيد ده:
            // ربح التشغيلة الحدّي ÷ استهلاكها من القيد (وحدة خامة /
            // تشغيلة طاقة / جنيه سيولة). تقريبي ومعلن كده في العرض.
            const cut = result.items.find((r) => r.allocatedBatches < r.desiredBatches
              && r.cutReason?.kind === b.kind
              && (b.kind !== "ingredient"
                || r.cutReason?.ingredientName === b.ingredientName));
            const src = cut ? decisionItems.find((d) => d.id === cut.id) : undefined;
            let shadow: number | null = null;
            if (cut && src) {
              const batchProfit = (src.netYieldQtyMilli / 1000)
                * (src.pricePiasters - src.unitCostPiasters);
              const perUnit = b.kind === "ingredient"
                ? (() => { const line = src.ingredients.find((l) =>
                    allIngredients.find((g) => g.id === l.ingredientId)?.name === b.ingredientName);
                    return line && line.qtyMilliPerBatch > 0
                      ? batchProfit / (line.qtyMilliPerBatch / 1000) : null; })()
                : b.kind === "capacity" ? batchProfit
                : (src.batchCashPiasters ?? 0) > 0
                  ? batchProfit / ((src.batchCashPiasters ?? 1) / 100) : null;
              shadow = perUnit !== null && Number.isFinite(perUnit)
                ? Math.round(perUnit) : null;
            }
            return { kind: b.kind, ingredientName: b.ingredientName,
              resourceName: b.resourceName,
              used: b.used, limit: b.limit,
              // سعر الظل ربحي — محجوب عن المصنع
              shadowPricePiastersPerUnit: isFactory ? null : shadow };
          }),
          conflicts: result.conflicts.map((c) => ({
            kind: c.kind, ingredientName: c.ingredientName,
            resourceName: c.resourceName,
            needed: c.needed, available: c.available })),
        })),
      };
    })() : null;

    return {
      ready: activeDays >= 7, daysOfHistory: DAYS, activeDays,
      tomorrowLabel: startOfDay(1).toLocaleDateString("ar-EG", { weekday: "long", timeZone: CAIRO }),
      tomorrowSalesPiasters: moneyForecast?.qty ?? null,
      mapePct: bt ? Math.round(bt.mapePct * 10) / 10 : null, mapeDays: bt?.days ?? 0,
      mapeBasis: bt?.mapeBasis ?? null,
      wapePct: bt ? Math.round(bt.wapePct * 10) / 10 : null,
      biasPct: bt ? Math.round(bt.biasPct * 10) / 10 : null,
      coverage80Pct: bt?.coverage80Pct ?? null,
      tomorrowLoPiasters: moneyForecast?.loQty ?? null,
      tomorrowHiPiasters: moneyForecast?.hiQty ?? null,
      forecast: forecast.slice(0, 12),
      bestSellers: isFactory ? [] : bestSellers,
      reorder, transferSuggestions, expiryRisk: expiryRisk.slice(0, 5),
      supplierBalances, decision,
    };
  })();

  const growth = await loadGrowth(user, today, tomorrow);
  // مشتريات حديثة لمرتجع/إلغاء الشراء — إدارة ومصنع بس، بنطاق الفرع.
  const purchaseRows = privileged || isFactory ? await db.purchase.findMany({
    where: { status: { in: ["RECEIVED", "ORDERED", "RETURNED", "PARTIALLY_RECEIVED"] },
      ...(branchScope ? { branchId: branchScope } : {}) },
    include: { supplier: { select: { name: true } }, branch: { select: { name: true } },
      lines: { include: { ingredient: { select: { name: true, baseUnit: true } } } } },
    orderBy: { createdAt: "desc" }, take: 30 }) : [];
  const purchaseReturns = purchaseRows.length ? await db.stockMovement.groupBy({
    by: ["refId", "ingredientId"],
    where: { kind: "PURCHASE_RETURN", refType: "Purchase",
      refId: { in: purchaseRows.map((x) => x.id) } },
    _sum: { qtyMilli: true } }) : [];
  const returnedQtyOf = (purchaseId: string, ingredientId: string) =>
    Math.abs(purchaseReturns.find((x) => x.refId === purchaseId && x.ingredientId === ingredientId)?._sum.qtyMilli ?? 0);
  // تكاليف إنتاج مستحقة (حساب ٢٠٢٠) — للإدارة بس.
  const conversionAccrualPiasters = privileged && !adminBranch ? await (async () => {
    const agg = await db.journalLine.aggregate({ where: { account: "٢٠٢٠ تكاليف إنتاج مستحقة (عمالة وتغليف)" },
      _sum: { debitPiasters: true, creditPiasters: true } });
    return (agg._sum.creditPiasters ?? 0) - (agg._sum.debitPiasters ?? 0);
  })() : 0;
  const [recentSalesRaw, heldRaw] = await Promise.all([
    isFactory ? Promise.resolve([]) :
      db.sale.findMany({ where: branchScope ? { branchId: branchScope } : {}, orderBy: { createdAt: "desc" }, take: 30,
        include: { payments: true, lines: { include: { product: true } } } }),
    isFactory ? Promise.resolve([]) :
      // المعلقات أقدم أولًا: اللي مستنية من بدري هي اللي بتتنسى
      db.heldInvoice.findMany({ where: { status: "HELD", ...(branchScope ? { branchId: branchScope } : {}), ...(user.role === "CASHIER" ? { userId: user.id } : {}) }, orderBy: { createdAt: "asc" }, take: 20 }),
  ]);
  const snapshot: Snapshot = {
    recentSales: recentSalesRaw.map((s) => ({ id: s.id, code: s.code, branchId: s.branchId, totalPiasters: s.totalPiasters,
      subtotalPiasters: s.subtotalPiasters || s.totalPiasters + s.discountPiasters, discountPiasters: s.discountPiasters,
      paymentMethod: s.paymentMethod, createdAt: s.createdAt.toISOString(),
      payments: s.payments.map((x) => ({ method: x.method,
        amountPiasters: user.role === "CASHIER" && x.method === "CASH" ? 0 : x.amountPiasters })),
      lines: s.lines.map((l) => ({ id: l.id, productId: l.productId, productName: l.product.name, sellBy: l.product.sellBy,
        qtyMilli: l.qtyMilli, returnedQtyMilli: l.returnedQtyMilli, unitPricePiasters: l.unitPricePiasters, lineTotalPiasters: l.lineTotalPiasters })) })),
    heldInvoices: heldRaw.map((h) => { const cart = JSON.parse(h.cartJson) as Record<string, number>;
      return { id: h.id, code: h.code, label: h.label, branchId: h.branchId, discountBps: h.discountBps, createdAt: h.createdAt.toISOString(), items: Object.keys(cart).length, cart }; }),
    user: { id: user.id, name: user.name, role: user.role, branchId: user.branchId },
    demoData: setting("demoData") === "1",
    wasteLimitBps: Number(setting("wasteLimitBps") ?? 300),
    todayLabel: new Date().toLocaleDateString("ar-EG", { day: "numeric", month: "long", year: "numeric", timeZone: CAIRO }),
    branches: branches.map((b) => ({ id: b.id, code: b.code, name: b.name, kind: b.kind, targetPiasters: b.dailyTargetPiasters })),
    products: products.map((p) => ({
      id: p.id, code: p.code, name: p.name, category: p.category.name, sellBy: p.sellBy,
      pricePiasters: p.pricePiasters, shelfLifeDays: p.shelfLifeDays, minStockQtyMilli: p.minStockQtyMilli, active: p.active, tareGrams: p.tareGrams,
      // الكاشير يشوف مخزون فرعه بس — مخزون الفروع التانية مش بياناته.
      stockByBranch: Object.fromEntries(((user.role === "CASHIER" || adminBranch) && branchScope
        ? branches.filter((b) => b.id === branchScope || b.kind === "FACTORY") : branches)
        .map((b) => [b.id, stockByProductBranch.get(`${p.id}:${b.id}`) ?? 0])),
      nearestExpiryByBranch: Object.fromEntries(((user.role === "CASHIER" || adminBranch) && branchScope
        ? branches.filter((b) => b.id === branchScope || b.kind === "FACTORY") : branches)
        .map((b) => [b.id, expiryByProductBranch.get(`${p.id}:${b.id}`) ?? null])),
    })),
    recipes: (user.role === "CASHIER" ? [] : recipes).map((r) => ({
      id: r.id, productId: r.productId, productName: r.product.name, sellBy: r.product.sellBy,
      pricePiasters: r.product.pricePiasters, batchLabel: r.batchLabel, yieldQtyMilli: r.yieldQtyMilli,
      labourPiasters: privileged || user.role === "FACTORY" ? r.labourPiasters : 0, packagingPiasters: privileged || user.role === "FACTORY" ? r.packagingPiasters : 0,
      overheadPiasters: privileged || user.role === "FACTORY" ? r.overheadPiasters : 0, expectedWasteBps: r.expectedWasteBps,
      shelfLifeDays: r.product.shelfLifeDays, active: r.active, version: r.version,
      lines: r.lines.map((l) => ({
        ingredientId: l.ingredientId ?? `comp:${l.componentProductId}`,
        componentProductId: l.componentProductId,
        name: l.ingredient?.name ?? l.componentProduct?.name ?? "مكوّن",
        baseUnit: l.ingredient?.baseUnit ?? l.componentProduct?.sellBy ?? "PIECE",
        qtyMilli: l.qtyMilli,
        costPiastersPerUnit: privileged || user.role === "FACTORY"
          ? (l.ingredient?.costPiastersPerUnit ?? 0) : 0,
        stockQtyMilli: l.ingredientId
          ? ingredientStock.get(l.ingredientId) ?? 0 : 0,
      })),
      resourceUses: (r.resourceUses ?? []).map((u) => ({
        resourceId: u.resourceId, name: u.resource.name,
        qtyMilliPerBatch: u.qtyMilliPerBatch,
        capacityMilliPerDay: u.resource.capacityMilliPerDay })),
    })),
    production: (user.role === "CASHIER" ? [] : production).map((p) => ({
      id: p.id, code: p.code, productName: p.product.name, batchCount: p.batchCount,
      expectedQtyMilli: p.expectedQtyMilli, actualQtyMilli: p.actualQtyMilli,
      wasteQtyMilli: p.wasteQtyMilli, wasteReason: p.wasteReason,
      totalCostPiasters: privileged || isFactory ? p.totalCostPiasters : 0,
      unitCostPiasters: privileged || isFactory ? p.unitCostPiasters : 0,
      status: p.status, createdAt: p.createdAt.toISOString(), sellBy: p.product.sellBy,
    })),
    transfers: transfersScoped.map((t) => ({
      id: t.id, code: t.code, fromBranchId: t.fromBranchId, toBranchId: t.toBranchId,
      fromName: t.fromBranch.name, toName: t.toBranch.name,
      status: t.status, note: t.note, sentAt: t.sentAt?.toISOString() ?? null,
      createdAt: t.createdAt.toISOString(),
      lines: t.lines.map((l) => ({
        id: l.id, productName: l.product.name, sellBy: l.product.sellBy,
        qtyMilli: l.qtyMilli, receivedQtyMilli: l.receivedQtyMilli,
      })),
    })),
    // المصنع بيحضّر: الوصف والكتابة والميعاد والفرع — من غير موبايل الزبون ولا فلوس الطلب.
    cakes: cakesScoped.map((c) => ({
      id: c.id, code: c.code, customerName: c.customerName,
      customerPhone: isFactory ? "" : c.customerPhone,
      description: c.description, inscription: c.inscription, branchId: c.branchId,
      branchName: c.branch.name, pickupAt: c.pickupAt.toISOString(),
      totalPiasters: isFactory ? 0 : c.totalPiasters,
      depositPiasters: isFactory ? 0 : c.depositPiasters,
      collectedPiasters: isFactory ? 0 : c.collectedPiasters, status: c.status,
      depositMethod: isFactory ? "CASH" : (c.depositMethod || "CASH"),
      refundPiasters: isFactory ? 0 : c.refundPiasters, cancelReason: c.cancelReason,
    })),
    shifts: shifts.map((s, i) => ({ s, i })).filter(({ s }) => !branchScope || s.branchId === branchScope).map(({ s, i }) => ({
      id: s.id, branchId: s.branchId, branchName: s.branch.name, userId: s.userId, userName: s.user.name,
      status: s.status, openingCashPiasters: s.openingCashPiasters,
      expectedCashPiasters: s.expectedCashPiasters, countedCashPiasters: s.countedCashPiasters,
      variancePiasters: s.variancePiasters, openedAt: s.openedAt.toISOString(),
      closedAt: s.closedAt?.toISOString() ?? null,
      // عدّ أعمى في الـDTO نفسه: كاشير وردية مفتوحة ما يوصلهوش نقدي
      // المبيعات أصلًا — إخفاؤه في الشاشة بس كان تسريب من البيانات.
      cashSalesPiasters: user.role === "CASHIER" && s.status === "OPEN" ? 0 : shiftCash[i].cash,
      invoices: shiftCash[i].invoices,
      expectedNowPiasters: user.role === "CASHIER" && s.status === "OPEN" ? null : shiftExpectedNow[i],
    })),
    inventory: invScoped.map((inv) => ({
      id: inv.id, branchId: inv.branchId, branchName: inv.branch.name,
      itemName: inv.product?.name ?? inv.ingredient?.name ?? "—",
      isIngredient: !!inv.ingredientId, productId: inv.productId, ingredientId: inv.ingredientId,
      sellBy: inv.product?.sellBy ?? "WEIGHT", baseUnit: inv.ingredient?.baseUnit ?? null,
      qtyMilli: inv.qtyMilli,
      minStockQtyMilli: inv.product?.minStockQtyMilli ?? inv.ingredient?.minStockQtyMilli ?? 0,
      unitCostPiasters: privileged || isFactory ? inv.unitCostPiasters : 0,
      expiresAt: inv.expiresAt?.toISOString() ?? null, producedAt: inv.producedAt.toISOString(),
    })),
    // أسماء الفريق للإسناد في المراسلات بنطاق آمن: فرعك + الإدارة
    // العامة/المالك، مش قائمة كل مستخدمي كل الفروع لأي حد.
    users: users.filter((u) => !branchScope || u.id === user.id
      || u.branchId === branchScope || u.role === "OWNER"
      || (u.role === "ADMIN" && !u.branchId)).map((u) => ({
      id: u.id, name: u.name, role: u.role, branchId: u.branchId,
      branchName: u.branch?.name ?? null, active: u.active,
      mustChangePin: privileged && (!adminBranch || u.branchId === adminBranch)
        ? u.mustChangePin : false,
    })),
    // مبيعات وفواتير وأدراج الفروع مش بيانات مصنع — هالك الفرع بس اللي يخصه.
    branchDay: (branchScope && (user.role === "CASHIER" || adminBranch) ? branchDay.filter((b) => b.branchId === branchScope) : branchDay)
      // المصنع مالوش مبيعات/أدراج. هالك٪ الفرع = تكلفة هالك ÷ مبيعات
      // الأسبوع، وتكلفة الهالك باينة له — النسبة كانت بتسرّب مبيعات
      // الفرع بالقسمة العكسية، فبتتصفر له (التكلفة نفسها شغله).
      .map((b) => isFactory ? { ...b, salesPiasters: 0, yesterdayPiasters: 0, invoices: 0, cashPiasters: 0, wastePct: 0, returnsTodayPiasters: 0, returnsTodayCount: 0 }
        : user.role === "CASHIER" ? { ...b, cashPiasters: 0, wastePct: 0 } : b),
    hourly: privileged ? hourly : hourly.map(() => 0), week: privileged ? week : week.map((w) => ({ ...w, salesPiasters: 0 })),
    owner: {
      monthSalesPiasters: privileged ? (monthAgg._sum.totalPiasters ?? 0) : 0,
      monthCostPiasters: privileged ? (monthAgg._sum.costPiasters ?? 0) : 0,
      monthExpensesPiasters: privileged ? (monthExpenses._sum.amountPiasters ?? 0) : 0,
      daily: privileged ? daily : daily.map(() => 0),
      wastePct: privileged || isFactory ? wastePctOf(wasteAgg) : 0,
      depositLiabilityPiasters: privileged ? depositLiability : 0, balanceDuePiasters: privileged ? balanceDue : 0,
      drawerCashPiasters: privileged ? drawerCash : 0,
      branchCashPiasters: privileged ? branchCash : 0,
      netProfitPiasters: netProfit?.netPiasters ?? null,
      netBreakdown: netProfit?.breakdown ?? null,
      rows: privileged && !adminBranch ? ownerRows : user.role === "CASHIER" ? []
        : ownerRows.filter((r) => r.branchId === branchScope),
    },
    ops,
    growth,
    categories: categories.map((c) => c.name),
    ingredients: privileged || isFactory ? (await db.ingredient.findMany({
      where: privileged ? {} : { active: true },
      select: { id: true, name: true, baseUnit: true, active: true, costPiastersPerUnit: true, minStockQtyMilli: true },
      orderBy: { createdAt: "asc" } })) : [],
    messages: workMessages.filter((m) => messageVisible(user, m)).map((m) => ({
      id: m.id, channel: m.channel, kind: m.kind, priority: m.priority, status: m.status,
      title: m.title, body: m.body, branchId: m.branchId, branchName: m.branch?.name ?? null,
      createdById: m.createdById, createdByName: users.find((u) => u.id === m.createdById)?.name ?? "—",
      assigneeId: m.assigneeId, assigneeName: users.find((u) => u.id === m.assigneeId)?.name ?? null,
      ackedByName: users.find((u) => u.id === m.ackedById)?.name ?? null, createdAt: m.createdAt.toISOString(),
      linkedType: m.linkedType, linkedId: m.linkedId, linkedLabel: m.linkedLabel,
      attachmentName: m.attachmentName, hasAttachment: !!m.attachmentName,
      escalatedAt: m.escalatedAt?.toISOString() ?? null,
      ackedByMe: m.acks.length > 0,
    })),
    audit: privileged && !adminBranch ? audit.map((a) => ({
      seq: a.seq, action: a.action, summary: a.summary,
      createdAt: a.createdAt.toISOString(), hash: "",
    })) : [],
    // قائمة بيضاء صريحة: أي إعداد مستقبلي ما يتسربش بالغلط لغير الإدارة،
    // وبيانات ETA الضريبية للإدارة بس.
    settings: settings
      .filter((s) => privileged
        ? ["wasteLimitBps", "demoData", "eta.taxId", "eta.branchCode", "eta.activityCode", "eta.cert", "eta.itemCodes",
          "eta.governate", "eta.regionCity",
          "ops.leadDays", "ops.leadSigmaDays", "ops.serviceLevel", "ops.orderCostPiasters",
          "ops.holdingRateBpsPerYear", "ops.ingredientShelfLifeDays", "ops.packQtyMilli",
          "ops.factoryBatchesPerDay", "ops.planCashLimitPiasters",
          "ops.markdown.maxBps", "ops.markdown.startHourCairo", "ops.countRecountBps",
          "ops.summaryHourCairo", "ops.closeHourCairo"].includes(s.key)
          || (/^eta\.(branchCode|governate|regionCity)\./.test(s.key)
            && (!adminBranch || s.key.endsWith(`.${adminBranch}`)))
        : s.key === "wasteLimitBps")
      .map((s) => ({ key: s.key, value: s.value })),
    // المصنع بيشتري الخامات فلازم الموردين يبانوا له (الاسم بس).
    suppliers: privileged || isFactory
      ? suppliers.map((s) => ({ id: s.id, name: s.name, phone: privileged ? s.phone : null, active: s.active })) : [],
    purchases: purchaseRows.map((x) => ({ id: x.id, code: x.code, supplierId: x.supplierId,
      supplierName: x.supplier.name, branchId: x.branchId ?? "", branchName: x.branch?.name ?? "—",
      status: x.status, totalPiasters: x.totalPiasters, returnedPiasters: x.returnedPiasters,
      createdAt: x.createdAt.toISOString(),
      lines: x.lines.map((l) => ({ id: l.id, ingredientId: l.ingredientId,
        ingredientName: l.ingredient.name, baseUnit: l.ingredient.baseUnit,
        qtyMilli: l.qtyMilli, returnedQtyMilli: returnedQtyOf(x.id, l.ingredientId),
        unitCostPiasters: l.unitCostPiasters })) })),
    conversionAccrualPiasters,
    accounting: privileged && !adminBranch ? {
      // ميزان مراجعة بأرصدة صافية، مش إجمالي حركات مدين/دائن طول التاريخ.
      trial: trialRows.map((r) => { const net = (r._sum.debitPiasters ?? 0) - (r._sum.creditPiasters ?? 0);
        return { account: r.account, debitPiasters: Math.max(net, 0), creditPiasters: Math.max(-net, 0) }; })
        .sort((a,b)=>a.account.localeCompare(b.account,"ar")),
      journals: journalRows.map((j) => ({ id: j.id, source: j.source, summary: j.summary, createdAt: j.createdAt.toISOString(),
        totalPiasters: j.lines.reduce((a,l)=>a+l.debitPiasters,0) })),
      journalCount,
    } : { trial: [], journals: [], journalCount: 0 },
    deadLetters: deadLetters.map((d) => ({ id: d.id, error: d.error, attempts: d.attempts,
      userName: users.find((u) => u.id === d.userId)?.name ?? "—",
      branchName: branches.find((b) => b.id === d.branchId)?.name ?? null,
      firstSeenAt: d.firstSeenAt.toISOString(),
      totalPiasters: (() => { try { const x = JSON.parse(d.payloadJson) as { paidPiasters?: number }; return x.paidPiasters ?? 0; } catch { return 0; } })() })),
    meta: { generatedAt: new Date().toISOString(), caps: { ...SNAPSHOT_CAPS },
      truncated: { inventory: invTotal > invBatches.length, ...opsTruncated,
        transfers: transfers.length >= SNAPSHOT_CAPS.transfers,
        cakes: cakes.length >= SNAPSHOT_CAPS.cakes,
        shifts: shifts.length >= SNAPSHOT_CAPS.shifts,
        messages: workMessages.length >= SNAPSHOT_CAPS.messages,
        production: production.length >= SNAPSHOT_CAPS.production } },
    // جلسة جرد مفتوحة: عدّ أعمى — لقطة النظام ما بتطلعش للعادّ
    countSession: await (async () => {
      try {
        const cs = await db.countSession.findFirst({
          where: { status: { in: ["OPEN", "RECOUNT"] },
            ...(branchScope ? { branchId: branchScope } : {}) },
          orderBy: { createdAt: "desc" },
          include: { lines: { include: {
            product: { select: { name: true, sellBy: true } },
            ingredient: { select: { name: true, baseUnit: true } } } } } });
        if (!cs) return null;
        return { id: cs.id, code: cs.code, branchId: cs.branchId,
          status: cs.status,
          lines: cs.lines.map((l) => ({ id: l.id,
            name: l.product?.name ?? l.ingredient?.name ?? "—",
            sellBy: l.product?.sellBy ?? l.ingredient?.baseUnit ?? "PIECE",
            status: l.status, countedQtyMilli: l.countedQtyMilli,
            recountQtyMilli: l.recountQtyMilli })) };
      } catch { return null; }
    })(),
    expenses: privileged ? expenses.map((e) => ({
      id: e.id, branchName: e.branch?.name ?? null, category: e.category,
      amountPiasters: e.amountPiasters, createdAt: e.createdAt.toISOString(),
    })) : [],
  };
  /* تقليل حسب الشاشة (١٠١): نفس الأرقام والصلاحيات، قوائم تقيلة
     مش لازمة للشاشة دي ما بتسافرش. الصوت والبحث بيشتغلوا من
     الملخصات والأقسام المفتوحة اللي فضلت. */
  const screen = opts?.screen;
  if (screen) {
    if (!["accounting", "settings"].includes(screen)) {
      snapshot.audit = [];
      snapshot.accounting = { trial: [], journals: [], journalCount: snapshot.accounting.journalCount };
    }
    if (!["inventory", "accounting", "production"].includes(screen))
      snapshot.purchases = snapshot.purchases.filter((x) => ["ORDERED", "PARTIAL"].includes(x.status));
    if (screen !== "inventory")
      snapshot.inventory = snapshot.inventory.slice(0, 120);
    if (screen !== "messages" && screen !== "simple")
      snapshot.messages = snapshot.messages.map((m) => ({ ...m, body: m.body.slice(0, 240) }));
    if (screen !== "cakes")
      snapshot.cakes = snapshot.cakes.filter((c) => ["NEW", "PREP", "READY"].includes(c.status));
    if (!["production", "today"].includes(screen))
      snapshot.production = snapshot.production.slice(0, 10);
    if (!["people", "growth"].includes(screen)) {
      snapshot.growth.payroll.employees = snapshot.growth.payroll.employees.slice(0, 30);
      snapshot.growth.loyalty.customers = snapshot.growth.loyalty.customers.slice(0, 30);
      snapshot.growth.eta.documents = snapshot.growth.eta.documents.slice(0, 10);
    }
    if (!["accounting", "settings", "shifts", "inventory"].includes(screen)) {
      snapshot.expenses = [];
      snapshot.deadLetters = [];
    }
    if (screen !== "pos") snapshot.recentSales = snapshot.recentSales.slice(0, 10);
    if (!["production", "today", "simple", "owner"].includes(screen)) {
      snapshot.ops.forecast = snapshot.ops.forecast.slice(0, 12);
      if (snapshot.ops.decision)
        snapshot.ops.decision.scenarios = snapshot.ops.decision.scenarios.map((sc) => ({
          ...sc, items: sc.items.slice(0, 8),
          ingredients: sc.ingredients.filter((g) => g.allocatedShortfallQtyMilli > 0) }));
    }
    if (!["production", "catalog"].includes(screen))
      snapshot.recipes = snapshot.recipes.map((r) => ({ ...r, lines: [], resourceUses: [] }));
    if (!["people", "growth"].includes(screen))
      snapshot.growth.delivery.orders = snapshot.growth.delivery.orders
        .filter((o) => !["DELIVERED", "CANCELLED", "RETURNED"].includes(o.status));
  }
  return snapshot;

}


/** أقسام الـsnapshot بصفحات (cursor = آخر id): القوائم الطويلة ما بتتحملش
 *  كلها في الشاشة الأولى. نفس نطاق الدور/الفرع بتاع loadSnapshot. */
export const SNAPSHOT_SECTIONS = ["sales", "messages", "audit", "journals", "inventory", "production", "transfers", "cakes", "employees"] as const;
export type SnapshotSection = typeof SNAPSHOT_SECTIONS[number];

export async function loadSnapshotSection(user: SessionUser, section: SnapshotSection,
  cursor?: string | null, limit = 50,
  opts?: { q?: string | null; date?: string | null }) {
  await dbReady();
  if ((user.role === "CASHIER" || user.role === "FACTORY") && !user.branchId)
    throw new Error("المستخدم مش مربوط بفرع — المدير يربطه الأول");
  const privileged = user.role === "OWNER" || user.role === "ADMIN";
  const branchScope = user.branchId && user.role !== "OWNER" ? user.branchId : null;
  const take = Math.min(Math.max(limit, 1), 200);
  const page = <T extends { id: string }>(rows: T[]) => ({
    items: rows.slice(0, take),
    nextCursor: rows.length > take ? rows[take - 1].id : null,
  });
  switch (section) {
    case "sales": {
      if (user.role === "FACTORY") throw new Error("المبيعات مش للمصنع");
      const rows = await db.sale.findMany({ where: branchScope ? { branchId: branchScope } : {},
        orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: take + 1, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true, code: true, branchId: true, totalPiasters: true, paymentMethod: true, createdAt: true, offline: true } });
      const p = page(rows);
      return { ...p, items: p.items.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })) };
    }
    case "messages": {
      const rows = await db.workMessage.findMany({ where: messageWhere(user),
        orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: take + 1, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true, channel: true, kind: true, priority: true, status: true, title: true, branchId: true, createdAt: true } });
      const p = page(rows);
      return { ...p, items: p.items.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })) };
    }
    case "audit": {
      if (!privileged || (user.role === "ADMIN" && user.branchId))
        throw new Error("التدقيق العام للمالك/المدير العام بس");
      const rows = await db.auditEvent.findMany({ orderBy: [{ seq: "desc" }, { id: "desc" }], take: take + 1, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true, seq: true, action: true, summary: true, createdAt: true } });
      const p = page(rows);
      return { ...p, items: p.items.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })) };
    }
    case "journals": {
      if (!privileged || (user.role === "ADMIN" && user.branchId))
        throw new Error("المحاسبة العامة للمالك/المدير العام بس");
      const rows = await db.journalEntry.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: take + 1, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        include: { lines: { select: { debitPiasters: true } } } });
      const p = page(rows);
      return { ...p, items: p.items.map((r) => ({ id: r.id, source: r.source, summary: r.summary,
        createdAt: r.createdAt.toISOString(), totalPiasters: r.lines.reduce((a, l) => a + l.debitPiasters, 0) })) };
    }
    case "inventory": {
      const invScope = user.role !== "FACTORY" ? branchScope : null;
      const rows = await db.inventoryBatch.findMany({ where: { qtyMilli: { gt: 0 },
        ...(invScope ? { branchId: invScope } : {}) },
        orderBy: [{ expiresAt: { sort: "asc", nulls: "last" } }, { id: "asc" }], take: take + 1, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        include: { branch: { select: { name: true } }, product: { select: { name: true, sellBy: true } },
          ingredient: { select: { name: true, baseUnit: true } } } });
      const p = page(rows);
      return { ...p, items: p.items.map((r) => ({ id: r.id, branchId: r.branchId, branchName: r.branch.name,
        itemName: r.product?.name ?? r.ingredient?.name ?? "—", qtyMilli: r.qtyMilli,
        expiresAt: r.expiresAt?.toISOString() ?? null })) };
    }
    case "production": {
      if (user.role === "CASHIER") throw new Error("الإنتاج مش للكاشير");
      const rows = await db.productionBatch.findMany({ where: user.role === "ADMIN" && branchScope ? { branchId: branchScope } : {}, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: take + 1, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        include: { product: { select: { name: true, sellBy: true } } } });
      const p = page(rows);
      return { ...p, items: p.items.map((r) => ({ id: r.id, code: r.code, productName: r.product.name,
        actualQtyMilli: r.actualQtyMilli, wasteQtyMilli: r.wasteQtyMilli, createdAt: r.createdAt.toISOString() })) };
    }
    case "transfers": {
      const rows = await db.transfer.findMany({ where: branchScope ? { OR: [{ fromBranchId: branchScope }, { toBranchId: branchScope }] } : {},
        orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: take + 1, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true, code: true, fromBranchId: true, toBranchId: true, status: true, createdAt: true } });
      const p = page(rows);
      return { ...p, items: p.items.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })) };
    }
    case "employees": {
      // المرتبات للإدارة بس، وبنطاق فرع المدير المربوط — زي الـsnapshot.
      if (!privileged) throw new Error("المرتبات للإدارة بس");
      const q = (opts?.q ?? "").trim().slice(0, 80);
      const date = opts?.date ?? null;
      if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date)
          || Number.isNaN(new Date(`${date}T12:00:00Z`).getTime())
          || new Date(`${date}T12:00:00Z`).toISOString().slice(0, 10) !== date))
        throw new Error("تاريخ الحضور مش سليم");
      const tp = cairoParts(new Date());
      const todayKey = `${tp.year}-${tp.month}-${tp.day}`;
      if (date && date > todayKey) throw new Error("ما ينفعش حضور في المستقبل");
      const empScope = user.role === "ADMIN" && user.branchId ? { branchId: user.branchId } : {};
      const where = { ...empScope, ...(q ? { OR: [
        { name: { contains: q } }, { role: { contains: q } },
        { branch: { name: { contains: q } } }] } : {}) };
      const [rows, total] = await Promise.all([
        db.employee.findMany({ where, include: { branch: { select: { name: true } } },
          orderBy: [{ active: "desc" }, { branchId: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          take: take + 1, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) }),
        db.employee.count({ where }),
      ]);
      const p = page(rows);
      const items = await payrollRows(p.items.map(empRowOf),
        cairoPeriodKey(new Date()), todayKey, date ?? todayKey);
      return { items, nextCursor: p.nextCursor, total };
    }
    case "cakes": {
      const cakeScope = user.role !== "FACTORY" ? branchScope : null;
      const rows = await db.cakeOrder.findMany({ where: cakeScope ? { branchId: cakeScope } : {},
        orderBy: [{ pickupAt: "asc" }, { id: "asc" }], take: take + 1, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true, code: true, branchId: true, status: true, pickupAt: true } });
      const p = page(rows);
      return { ...p, items: p.items.map((r) => ({ ...r, pickupAt: r.pickupAt.toISOString() })) };
    }
  }
}
