/** أشكال البيانات اللي بتعدي من السيرفر للواجهة — كلها من قاعدة البيانات. */
export interface BranchDTO { id: string; code: string; name: string; kind: string; targetPiasters: number }
export interface ProductDTO {
  id: string; code: string; name: string; category: string; sellBy: string;
  pricePiasters: number; shelfLifeDays: number; minStockQtyMilli: number; active: boolean; tareGrams?: number;
  stockByBranch: Record<string, number>; nearestExpiryByBranch: Record<string, string | null>;
}
export interface RecipeDTO {
  id: string; productId: string; productName: string; sellBy: string; pricePiasters: number;
  batchLabel: string; yieldQtyMilli: number; labourPiasters: number; packagingPiasters: number;
  overheadPiasters: number; expectedWasteBps: number; shelfLifeDays: number; active: boolean; version: number;
  lines: { ingredientId: string; componentProductId?: string | null; name: string; baseUnit: string; qtyMilli: number; costPiastersPerUnit: number; stockQtyMilli: number }[];
  resourceUses?: { resourceId: string; name: string; qtyMilliPerBatch: number; capacityMilliPerDay: number | null }[];
}
export interface ProductionDTO {
  id: string; code: string; productName: string; batchCount: number;
  expectedQtyMilli: number; actualQtyMilli: number; wasteQtyMilli: number;
  wasteReason: string | null; totalCostPiasters: number; unitCostPiasters: number;
  status: string; createdAt: string; sellBy: string;
}
export interface TransferDTO {
  id: string; code: string; fromBranchId: string; toBranchId: string;
  fromName: string; toName: string; status: string;
  note: string | null; sentAt: string | null; createdAt: string;
  lines: { id: string; productName: string; sellBy: string; qtyMilli: number; receivedQtyMilli: number | null }[];
}
export interface CakeDTO {
  id: string; code: string; customerName: string; customerPhone: string; description: string;
  inscription: string | null; branchId: string; branchName: string; pickupAt: string;
  totalPiasters: number; depositPiasters: number; collectedPiasters: number; status: string;
  /** طريقة قبض العربون — الرد بيها حصرًا */
  depositMethod?: string;
  refundPiasters: number; cancelReason: string | null;
}
export interface ShiftDTO {
  id: string; branchId: string; branchName: string; userId: string; userName: string; status: string;
  openingCashPiasters: number; expectedCashPiasters: number | null;
  /** المتوقع في الدرج دلوقتي بنفس حساب القفل — null للكاشير في وردية مفتوحة (عدّ أعمى) */
  expectedNowPiasters: number | null;
  countedCashPiasters: number | null; variancePiasters: number | null;
  openedAt: string; closedAt: string | null; cashSalesPiasters: number; invoices: number;
}
export interface InventoryDTO {
  id: string; branchId: string; branchName: string; itemName: string; isIngredient: boolean;
  productId: string | null; ingredientId: string | null; sellBy: string; baseUnit: string | null;
  qtyMilli: number; minStockQtyMilli: number; unitCostPiasters: number;
  expiresAt: string | null; producedAt: string;
}
export interface UserDTO { id: string; name: string; role: string; branchId: string | null; branchName: string | null; active: boolean; mustChangePin: boolean }
export interface BranchDayDTO {
  branchId: string; salesPiasters: number; yesterdayPiasters: number; invoices: number;
  cashPiasters: number; wasteCostPiasters: number; wastePct: number;
  returnsTodayPiasters: number; returnsTodayCount: number;
}
export interface RecentSaleDTO { id:string; code:string; branchId:string; totalPiasters:number; subtotalPiasters:number; discountPiasters:number; paymentMethod:string; createdAt:string; payments:{method:string;amountPiasters:number}[]; lines:{id:string;productId:string;productName:string;sellBy:string;qtyMilli:number;returnedQtyMilli:number;unitPricePiasters:number;lineTotalPiasters:number}[] }
export interface HeldDTO { id:string; code:string; label:string; branchId:string; discountBps:number; createdAt:string; items:number; cart:Record<string,number> }
export interface WorkMessageDTO { id:string; channel:string; kind:string; priority:string; status:string; title:string; body:string; branchId:string|null; branchName:string|null; createdById:string; createdByName:string; assigneeId:string|null; assigneeName:string|null; ackedByName:string|null; createdAt:string; linkedType:string|null; linkedId:string|null; linkedLabel:string|null; attachmentName:string|null; /** مؤشر وجود بس — محتوى المرفق ما بيطلعش في الـsnapshot */
hasAttachment:boolean; escalatedAt:string|null; ackedByMe:boolean }
export interface OpsForecastDTO {
  productId: string; productName: string; sellBy: string; shelfLifeDays: number;
  forecastQtyMilli: number; dailyAvgQtyMilli: number; trendPct: number;
  stockQtyMilli: number; coverDays: number | null;
  recipeId: string | null; suggestedBatches: number | null;
  learnedWasteBps: number | null; expectedWasteBps: number | null; wasteRuns: number;
  branchNeed: { branchId: string; branchName: string; forecastQtyMilli: number; stockQtyMilli: number; needQtyMilli: number;
    /** نفاد الفرع نفسه (مش الإجمالي) — null لو مفيش σ للفرع */
    stockoutPct?: number | null; expectedShortageQtyMilli?: number | null }[];
  /** أسوأ فرع في خطر النفاد — الرقم الإجمالي كان بيخبي فرع بيخلص */
  worstBranchStockout?: { branchId: string; branchName: string; stockoutPct: number } | null;
  // بحوث عمليات موسعة (اختيارية لحد ما queries توصلها — غيابها = لسه ما اتحسبتش)
  forecastLoQtyMilli?: number | null; forecastHiQtyMilli?: number | null;
  sigmaQtyMilli?: number | null; forecastMethod?: "holt-weekday" | "sba";
  demandCategory?: "smooth" | "erratic" | "intermittent" | "lumpy";
  weekdayFactor?: number;
  backtestWapePct?: number | null; backtestBiasPct?: number | null;
  stockoutPct?: number | null; expectedShortageQtyMilli?: number | null;
  expectedExpiredQtyMilli?: number | null; expiryWastePct?: number | null;
  productionTargetQtyMilli?: number | null;
  cappedByShelfLife?: boolean; minBatchExceedsShelfCap?: boolean;
  learnedWasteCiLoBps?: number | null; learnedWasteCiHiBps?: number | null;
}
/* قرار بكرة الموحّد: طبقة فوق suggestedBatches بتحقق القيود المشتركة
   (خامات/طاقة/سيولة) وبتشرح الفرق. الكاشير ما بيوصلهوش أصلًا،
   والمصنع من غير إيراد/ربح (null) — تكلفة وخامات بس. */
export interface OpsDecisionScenarioDTO {
  id: string;
  items: { productId: string; productName: string; sellBy: string;
    desiredBatches: number; committedBatches: number; allocatedBatches: number;
    cutReason: { kind: string; ingredientName?: string; resourceName?: string } | null;
    expectedShortageQtyMilli: number; expectedLeftoverQtyMilli: number }[];
  ingredients: { ingredientId: string; name: string; baseUnit: string;
    stockQtyMilli: number; usedQtyMilli: number; remainingQtyMilli: number;
    utilizationPct: number; purchaseShortfallQtyMilli: number;
    purchaseShortfallCostPiasters: number;
    allocatedShortfallQtyMilli: number;
    allocatedShortfallCostPiasters: number }[];
  totals: { allocatedBatches: number; desiredBatches: number; committedBatches: number;
    expectedRevenuePiasters: number | null; expectedProfitPiasters: number | null;
    cashOutPiasters: number };
  resources?: { id: string; name: string; kind: string; unitLabel: string;
    usedMilli: number; capacityMilliPerDay: number | null;
    unconstrained: boolean; utilizationPct: number | null }[];
  bindingConstraints: { kind: string; ingredientName?: string; resourceName?: string;
    used: number; limit: number;
    /** سعر ظل تقريبي: ربح أول تشغيلة مقصوصة لكل وحدة من القيد
     *  (وحدة خامة/تشغيلة طاقة/جنيه سيولة) — null لو مفيش مقصوص */
    shadowPricePiastersPerUnit?: number | null }[];
  conflicts: { kind: string; ingredientName?: string; resourceName?: string;
    needed: number; available: number }[];
}
export interface OpsDecisionDTO {
  scenarios: OpsDecisionScenarioDTO[];
  capacitySet: boolean; cashLimitSet: boolean;
  /** حالة خطة معتمدة لو الفريق التاني وصلها — غيابها = لسه ما اتعتمدتش */
  planStatus?: "APPROVED" | "EXECUTED" | string | null;
  approvedScenarioId?: string | null;
  planTasks?: { id: string; productId: string; productName: string;
    allocatedBatches: number; executedBatches: number; status: string }[];
  ownerWeightsSet?: boolean;
  backtest?: { sampleLines: number; minLines: number; enough: boolean;
    censoredExcluded: number; actualProfitPiasters: number | null;
    oracleProfitPiasters: number | null; desiredProfitPiasters: number | null;
    zeroProfitPiasters: number | null; regretPiasters: number | null } | null;
  overrides?: { total: number; byField: Record<string, number>;
    byStage: Record<string, number>; avgDelta: number | null } | null;
  calendarEvents?: { id: string; name: string; dateKey: string;
    factorBps: number | null; measured: boolean }[];
  resources?: { id: string; name: string; kind: string; unitLabel: string;
    capacityMilliPerDay: number | null; branchId: string | null }[];
}
export interface OpsDTO {
  ready: boolean; daysOfHistory: number; activeDays: number;
  tomorrowLabel: string;
  tomorrowSalesPiasters: number | null; mapePct: number | null; mapeDays: number;
  mapeBasis?: "mape" | "wape-fallback" | null;
  forecast: OpsForecastDTO[];
  bestSellers: { productId: string; productName: string; qtyMilli: number; sellBy: string; revenuePiasters: number; sharePct: number }[];
  reorder: { ingredientId: string; name: string; baseUnit: string; stockQtyMilli: number; dailyUseQtyMilli: number; coverDays: number; reorderQtyMilli: number; costPiasters: number;
    reorderPointQtyMilli?: number | null; safetyStockQtyMilli?: number | null; eoqQtyMilli?: number | null;
    stockoutBeforeArrivalPct?: number | null; cappedByExpiry?: boolean; aboveReorderPoint?: boolean }[];
  transferSuggestions: { productName: string; sellBy: string; fromBranchName: string; toBranchName: string; qtyMilli: number;
    expiryAvoidedQtyMilli?: number; residualNeedQtyMilli?: number }[];
  expiryRisk: { productName: string; branchName: string; qtyMilli: number; sellBy: string; coverDays: number; shelfLifeDays: number;
    expectedExpiredQtyMilli?: number; expiryWastePct?: number | null }[];
  // دقة موسعة اختيارية (WAPE/انحياز/تغطية فترة ٨٠٪)
  wapePct?: number | null; biasPct?: number | null; coverage80Pct?: number | null;
  tomorrowLoPiasters?: number | null; tomorrowHiPiasters?: number | null;
  /** due سالب = رصيد قابل للاسترداد بس (مرتجع مدفوع)؛ الدفعة المقدمة
   *  على طلب لسه ما استلمش في advancePiasters ومش بتتعرض دائن */
  supplierBalances: { supplierId: string; name: string; purchasedPiasters: number; paidPiasters: number; duePiasters: number; receivablePiasters?: number; advancePiasters?: number; orderedPiasters?: number }[];
  /** قرار بكرة الموحّد — غيابه = الدور/النطاق ما بيحسبش قرار (كاشير/مدير مربوط) */
  decision?: OpsDecisionDTO | null;
}

/* ---- النمو: مرتبات وحضور / توصيل / ولاء / ETA (عقد data.growth) ---- */
export interface GrowthPayrollEmployeeDTO {
  id: string; name: string; role: string; branchName: string | null;
  monthlyPiasters: number; presentDays: number; absentDays: number; leaveDays: number;
  lateMinutes: number; overtimeMinutes: number;
  advancesPiasters: number; netPiasters: number; paidPiasters: number;
  /** فائض سلف مترحل من فترات فاتت + مستحق قبل السلف + سلفة فترة سابقة لسه ما اتسوّتش */
  carriedPiasters?: number; grossPiasters?: number; unsettledPiasters?: number;
  phone?: string | null; restWeekday?: number;
  branchId?: string | null;
  /** false = منتهية خدمته ولسه له مرتب أخير مستحق */
  active?: boolean;
  /** حضور النهاردة: PRESENT/LATE/ABSENT أو فاضي لسه ما اتسجلش */
  todayStatus: string;
  /** حالة يوم الحضور المطلوب من الخادم (لليوم الفاتت) + دقائقه الحقيقية */
  attendanceStatus?: string; attendanceLateMinutes?: number; attendanceOvertimeMinutes?: number;
}
export interface GrowthDeliveryOrderDTO {
  id: string; code: string; customerName: string; phone: string; address: string;
  branchId?: string; customerId?: string | null;
  branchName: string; status: string; totalPiasters: number; deliveryFeePiasters: number;
  paymentMethod: string; createdAt: string;
  /** مقدم/مدفوع فعليًا/ناقص قبض مستحق عند العميل */
  prepaidPiasters?: number; paidPiasters?: number; shortPiasters?: number;
  /** عدد سطور الطلب (أصناف مختلفة) */
  items: number;
}
export interface GrowthLoyaltyCustomerDTO {
  id: string; name: string; phone: string; points: number; visits: number;
  spentPiasters: number; lastVisitAt: string | null;
  /** رصيد قسائم قابل للصرف في البيع + فرع تسجيل العميل */
  creditPiasters?: number; branchId?: string | null;
}
export interface GrowthEtaDocumentDTO {
  id: string; code: string; kind: string; status: string;
  totalPiasters: number; createdAt: string; error: string | null;
}
export interface GrowthDTO {
  payroll: {
    employees: GrowthPayrollEmployeeDTO[]; periodLabel: string;
    totalNetPiasters: number; totalPaidPiasters: number;
    /** إجماليات كل الموظفين — قائمة الصفوف مسقوفة وما تصغّرش قرار اليوم */
    totalEmployees: number; presentToday: number; unmarkedToday: number; totalDuePiasters: number;
  };
  delivery: {
    orders: GrowthDeliveryOrderDTO[]; openCount: number; todayRevenuePiasters: number;
    openValuePiasters: number;
  };
  loyalty: {
    customers: GrowthLoyaltyCustomerDTO[]; pointsIssued: number; pointsRedeemed: number;
    customerCount: number; pointsOut: number;
  };
  eta: {
    queued: number; ready: number; failed: number; submitted: number;
    documents: GrowthEtaDocumentDTO[];
  };
}

export interface Snapshot {
  user: { id: string; name: string; role: string; branchId: string | null };
  demoData: boolean; wasteLimitBps: number; todayLabel: string;
  branches: BranchDTO[]; products: ProductDTO[]; recipes: RecipeDTO[];
  production: ProductionDTO[]; transfers: TransferDTO[]; cakes: CakeDTO[];
  shifts: ShiftDTO[]; inventory: InventoryDTO[]; users: UserDTO[];
  branchDay: BranchDayDTO[]; recentSales: RecentSaleDTO[]; heldInvoices: HeldDTO[];
  hourly: number[]; week: { label: string; salesPiasters: number }[];
  owner: {
    monthSalesPiasters: number; monthCostPiasters: number; monthExpensesPiasters: number;
    daily: number[]; wastePct: number; depositLiabilityPiasters: number; balanceDuePiasters: number;
    drawerCashPiasters: number;
    /** حساب كاش الفرع (خزنة) — حركات كاش إدارية بره وردية، محسوبة مش يتيمة */
    branchCashPiasters?: number;
    /** صافي حقيقي من قيود P&L للفترة — null لمدير مربوط بفرع (المحاسبة عامة) */
    netProfitPiasters?: number | null;
    netBreakdown?: { revenuePiasters: number; cogsPiasters: number; wastePiasters: number;
      payrollPiasters: number; expensesPiasters: number; loyaltyPiasters: number;
      variancePiasters: number } | null;
    rows: { branchId: string; branchName: string; salesPiasters: number; targetPct: number; wastePct: number; marginPct: number }[];
  };
  messages: WorkMessageDTO[];
  growth: GrowthDTO;
  ops: OpsDTO;
  categories: string[];
  ingredients: { id: string; name: string; baseUnit: string; active: boolean;
    costPiastersPerUnit: number; minStockQtyMilli: number }[];
  purchases: { id: string; code: string; supplierId: string; supplierName: string;
    branchId: string; branchName: string; status: string; totalPiasters: number;
    returnedPiasters: number; createdAt: string;
    lines: { id: string; ingredientId: string; ingredientName: string; baseUnit: string;
      qtyMilli: number; returnedQtyMilli: number; unitCostPiasters: number }[] }[];
  conversionAccrualPiasters: number;
  audit: { seq: number; action: string; summary: string; createdAt: string; hash: string }[];
  settings: { key: string; value: string }[];
  suppliers: { id: string; name: string; phone: string | null; active: boolean }[];
  expenses: { id: string; branchName: string | null; category: string; amountPiasters: number; createdAt: string }[];
  deadLetters: { id: string; error: string; attempts: number; userName: string; branchName: string | null; firstSeenAt: string; totalPiasters: number }[];
  meta: { generatedAt: string; caps: Record<string, number>; truncated: Record<string, boolean> };
  countSession?: { id: string; code: string; branchId: string; status: string;
    lines: { id: string; name: string; sellBy: string; status: string;
      countedQtyMilli: number | null; recountQtyMilli: number | null }[] } | null;
  accounting: { trial: { account: string; debitPiasters: number; creditPiasters: number }[];
    journals: { id: string; source: string; summary: string; createdAt: string; totalPiasters: number }[]; journalCount: number };
}
