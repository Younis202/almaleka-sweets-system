-- AlterTable
ALTER TABLE "ProductionBatch" ADD COLUMN     "decisionPlanLineId" TEXT;

-- AlterTable
ALTER TABLE "Transfer" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedById" TEXT,
ADD COLUMN     "decisionPlanId" TEXT,
ADD COLUMN     "neededBy" TIMESTAMP(3),
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'MANUAL';

-- AlterTable
ALTER TABLE "TransferLine" ADD COLUMN     "requestedQtyMilli" INTEGER;

-- AlterTable
ALTER TABLE "Supplier" ADD COLUMN     "paymentTermsDays" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Purchase" ADD COLUMN     "decisionPlanId" TEXT,
ADD COLUMN     "dueAt" TIMESTAMP(3),
ADD COLUMN     "expectedAt" TIMESTAMP(3),
ADD COLUMN     "note" TEXT,
ADD COLUMN     "orderedAt" TIMESTAMP(3),
ADD COLUMN     "orderedTotalPiasters" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "receivedAt" TIMESTAMP(3),
ADD COLUMN     "receivedById" TEXT,
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'MANUAL';

-- AlterTable
ALTER TABLE "PurchaseLine" ADD COLUMN     "receivedQtyMilli" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "DecisionPlan" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "planDate" TEXT NOT NULL,
    "scenario" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'APPROVED',
    "branchId" TEXT,
    "approvedById" TEXT NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "desiredBatches" INTEGER NOT NULL DEFAULT 0,
    "committedBatches" INTEGER NOT NULL DEFAULT 0,
    "allocatedBatches" INTEGER NOT NULL DEFAULT 0,
    "expectedRevenuePiasters" INTEGER,
    "expectedProfitPiasters" INTEGER,
    "cashOutPiasters" INTEGER NOT NULL DEFAULT 0,
    "capacitySet" BOOLEAN NOT NULL DEFAULT false,
    "cashLimitSet" BOOLEAN NOT NULL DEFAULT false,
    "bindingJson" TEXT,
    "conflictsJson" TEXT,
    "sourceHash" TEXT NOT NULL,
    "purchaseSkippedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DecisionPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DecisionPlanLine" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "recipeId" TEXT,
    "branchId" TEXT NOT NULL,
    "desiredBatches" INTEGER NOT NULL DEFAULT 0,
    "committedBatches" INTEGER NOT NULL DEFAULT 0,
    "allocatedBatches" INTEGER NOT NULL DEFAULT 0,
    "cutReasonKind" TEXT,
    "cutReasonIngredientName" TEXT,
    "expectedShortageQtyMilli" INTEGER NOT NULL DEFAULT 0,
    "expectedLeftoverQtyMilli" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DecisionPlanLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DecisionPlanShortfall" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "ingredientId" TEXT NOT NULL,
    "stockQtyMilli" INTEGER NOT NULL DEFAULT 0,
    "usedQtyMilli" INTEGER NOT NULL DEFAULT 0,
    "shortfallQtyMilli" INTEGER NOT NULL DEFAULT 0,
    "orderedQtyMilli" INTEGER NOT NULL DEFAULT 0,
    "unitCostPiasters" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DecisionPlanShortfall_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DecisionPlan_code_key" ON "DecisionPlan"("code");

-- CreateIndex
CREATE INDEX "DecisionPlan_planDate_status_idx" ON "DecisionPlan"("planDate", "status");

-- CreateIndex
CREATE UNIQUE INDEX "DecisionPlan_planDate_scenario_key" ON "DecisionPlan"("planDate", "scenario");

-- CreateIndex
CREATE INDEX "DecisionPlanLine_status_branchId_idx" ON "DecisionPlanLine"("status", "branchId");

-- CreateIndex
CREATE INDEX "DecisionPlanLine_productId_idx" ON "DecisionPlanLine"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "DecisionPlanLine_planId_productId_key" ON "DecisionPlanLine"("planId", "productId");

-- CreateIndex
CREATE INDEX "DecisionPlanShortfall_ingredientId_idx" ON "DecisionPlanShortfall"("ingredientId");

-- CreateIndex
CREATE UNIQUE INDEX "DecisionPlanShortfall_planId_ingredientId_key" ON "DecisionPlanShortfall"("planId", "ingredientId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductionBatch_decisionPlanLineId_key" ON "ProductionBatch"("decisionPlanLineId");

-- CreateIndex
CREATE INDEX "ProductionBatch_productId_createdAt_idx" ON "ProductionBatch"("productId", "createdAt");

-- CreateIndex
CREATE INDEX "ProductionBatch_branchId_status_createdAt_idx" ON "ProductionBatch"("branchId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "StockMovement_ingredientId_kind_createdAt_idx" ON "StockMovement"("ingredientId", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "StockMovement_refType_refId_idx" ON "StockMovement"("refType", "refId");

-- CreateIndex
CREATE INDEX "StockMovement_kind_createdAt_idx" ON "StockMovement"("kind", "createdAt");

-- CreateIndex
CREATE INDEX "Transfer_status_neededBy_idx" ON "Transfer"("status", "neededBy");

-- CreateIndex
CREATE INDEX "Transfer_fromBranchId_status_idx" ON "Transfer"("fromBranchId", "status");

-- CreateIndex
CREATE INDEX "Transfer_toBranchId_status_idx" ON "Transfer"("toBranchId", "status");

-- CreateIndex
CREATE INDEX "Transfer_decisionPlanId_idx" ON "Transfer"("decisionPlanId");

-- CreateIndex
CREATE INDEX "TransferLine_transferId_idx" ON "TransferLine"("transferId");

-- CreateIndex
CREATE INDEX "TransferLine_productId_idx" ON "TransferLine"("productId");

-- CreateIndex
CREATE INDEX "CakeOrder_branchId_status_pickupAt_idx" ON "CakeOrder"("branchId", "status", "pickupAt");

-- CreateIndex
CREATE INDEX "CakeOrder_productId_status_pickupAt_idx" ON "CakeOrder"("productId", "status", "pickupAt");

-- CreateIndex
CREATE INDEX "CakeOrder_customerPhone_idx" ON "CakeOrder"("customerPhone");

-- CreateIndex
CREATE INDEX "SaleLine_saleId_idx" ON "SaleLine"("saleId");

-- CreateIndex
CREATE INDEX "SaleLine_productId_idx" ON "SaleLine"("productId");

-- CreateIndex
CREATE INDEX "Purchase_supplierId_status_idx" ON "Purchase"("supplierId", "status");

-- CreateIndex
CREATE INDEX "Purchase_branchId_status_createdAt_idx" ON "Purchase"("branchId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "Purchase_status_dueAt_idx" ON "Purchase"("status", "dueAt");

-- CreateIndex
CREATE INDEX "Purchase_status_expectedAt_idx" ON "Purchase"("status", "expectedAt");

-- CreateIndex
CREATE INDEX "Purchase_decisionPlanId_idx" ON "Purchase"("decisionPlanId");

-- CreateIndex
CREATE INDEX "PurchaseLine_purchaseId_idx" ON "PurchaseLine"("purchaseId");

-- CreateIndex
CREATE INDEX "PurchaseLine_ingredientId_idx" ON "PurchaseLine"("ingredientId");

-- CreateIndex
CREATE INDEX "JournalLine_entryId_idx" ON "JournalLine"("entryId");

-- CreateIndex
CREATE INDEX "JournalLine_account_idx" ON "JournalLine"("account");

-- AddForeignKey
ALTER TABLE "ProductionBatch" ADD CONSTRAINT "ProductionBatch_decisionPlanLineId_fkey" FOREIGN KEY ("decisionPlanLineId") REFERENCES "DecisionPlanLine"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transfer" ADD CONSTRAINT "Transfer_decisionPlanId_fkey" FOREIGN KEY ("decisionPlanId") REFERENCES "DecisionPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_decisionPlanId_fkey" FOREIGN KEY ("decisionPlanId") REFERENCES "DecisionPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionPlan" ADD CONSTRAINT "DecisionPlan_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionPlan" ADD CONSTRAINT "DecisionPlan_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionPlanLine" ADD CONSTRAINT "DecisionPlanLine_planId_fkey" FOREIGN KEY ("planId") REFERENCES "DecisionPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionPlanLine" ADD CONSTRAINT "DecisionPlanLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionPlanLine" ADD CONSTRAINT "DecisionPlanLine_recipeId_fkey" FOREIGN KEY ("recipeId") REFERENCES "Recipe"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionPlanLine" ADD CONSTRAINT "DecisionPlanLine_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionPlanShortfall" ADD CONSTRAINT "DecisionPlanShortfall_planId_fkey" FOREIGN KEY ("planId") REFERENCES "DecisionPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionPlanShortfall" ADD CONSTRAINT "DecisionPlanShortfall_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "Ingredient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill: طلبات قديمة مستلمة أصلًا، ومطلوب التحويل = كميته قبل القصّ
UPDATE "Purchase" SET "orderedTotalPiasters" = "totalPiasters" WHERE "orderedTotalPiasters" = 0;
UPDATE "PurchaseLine" SET "receivedQtyMilli" = "qtyMilli"
  WHERE "purchaseId" IN (SELECT "id" FROM "Purchase" WHERE "status" IN ('RECEIVED', 'RETURNED'));
UPDATE "TransferLine" SET "requestedQtyMilli" = "qtyMilli" WHERE "requestedQtyMilli" IS NULL;
