/** أشكال البيانات اللي بتعدي من السيرفر للواجهة — كلها من قاعدة البيانات. */
export interface BranchDTO { id: string; code: string; name: string; kind: string; targetPiasters: number }
export interface ProductDTO {
  id: string; code: string; name: string; category: string; sellBy: string;
  pricePiasters: number; shelfLifeDays: number; minStockQtyMilli: number;
  stockByBranch: Record<string, number>; nearestExpiryByBranch: Record<string, string | null>;
}
export interface RecipeDTO {
  id: string; productId: string; productName: string; sellBy: string; pricePiasters: number;
  batchLabel: string; yieldQtyMilli: number; labourPiasters: number; packagingPiasters: number;
  overheadPiasters: number; expectedWasteBps: number; shelfLifeDays: number;
  lines: { ingredientId: string; name: string; baseUnit: string; qtyMilli: number; costPiastersPerUnit: number; stockQtyMilli: number }[];
}
export interface ProductionDTO {
  id: string; code: string; productName: string; batchCount: number;
  expectedQtyMilli: number; actualQtyMilli: number; wasteQtyMilli: number;
  wasteReason: string | null; totalCostPiasters: number; unitCostPiasters: number;
  status: string; createdAt: string; sellBy: string;
}
export interface TransferDTO {
  id: string; code: string; fromName: string; toName: string; status: string;
  note: string | null; sentAt: string | null; createdAt: string;
  lines: { id: string; productName: string; sellBy: string; qtyMilli: number; receivedQtyMilli: number | null }[];
}
export interface CakeDTO {
  id: string; code: string; customerName: string; customerPhone: string; description: string;
  inscription: string | null; branchId: string; branchName: string; pickupAt: string;
  totalPiasters: number; depositPiasters: number; collectedPiasters: number; status: string;
}
export interface ShiftDTO {
  id: string; branchId: string; branchName: string; userName: string; status: string;
  openingCashPiasters: number; expectedCashPiasters: number | null;
  countedCashPiasters: number | null; variancePiasters: number | null;
  openedAt: string; closedAt: string | null; cashSalesPiasters: number; invoices: number;
}
export interface InventoryDTO {
  id: string; branchId: string; branchName: string; itemName: string; isIngredient: boolean;
  productId: string | null; sellBy: string; baseUnit: string | null;
  qtyMilli: number; minStockQtyMilli: number; unitCostPiasters: number;
  expiresAt: string | null; producedAt: string;
}
export interface UserDTO { id: string; name: string; role: string; branchId: string | null; branchName: string | null; active: boolean; mustChangePin: boolean }
export interface BranchDayDTO {
  branchId: string; salesPiasters: number; yesterdayPiasters: number; invoices: number;
  cashPiasters: number; wasteCostPiasters: number; wastePct: number;
}
export interface RecentSaleDTO { id:string; code:string; branchId:string; totalPiasters:number; subtotalPiasters:number; discountPiasters:number; paymentMethod:string; createdAt:string; payments:{method:string;amountPiasters:number}[]; lines:{id:string;productId:string;productName:string;sellBy:string;qtyMilli:number;returnedQtyMilli:number;unitPricePiasters:number;lineTotalPiasters:number}[] }
export interface HeldDTO { id:string; code:string; label:string; branchId:string; discountBps:number; createdAt:string; items:number; cart:Record<string,number> }
export interface WorkMessageDTO { id:string; channel:string; kind:string; priority:string; status:string; title:string; body:string; branchId:string|null; branchName:string|null; createdById:string; createdByName:string; assigneeId:string|null; assigneeName:string|null; ackedByName:string|null; createdAt:string }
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
    rows: { branchId: string; branchName: string; salesPiasters: number; targetPct: number; wastePct: number; marginPct: number }[];
  };
  messages: WorkMessageDTO[];
  audit: { seq: number; action: string; summary: string; createdAt: string; hash: string }[];
  settings: { key: string; value: string }[];
  suppliers: { id: string; name: string; phone: string | null }[];
  expenses: { id: string; branchName: string | null; category: string; amountPiasters: number; createdAt: string }[];
  accounting: { trial: { account: string; debitPiasters: number; creditPiasters: number }[];
    journals: { id: string; source: string; summary: string; createdAt: string; totalPiasters: number }[] };
}
