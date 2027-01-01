-- AlterTable
ALTER TABLE "TransferLine" ADD COLUMN "requestedQtyMilli" INTEGER;

-- CreateTable
CREATE TABLE "DecisionPlan" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "planDate" TEXT NOT NULL,
    "scenario" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'APPROVED',
    "branchId" TEXT,
    "approvedById" TEXT NOT NULL,
    "approvedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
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
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DecisionPlan_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "DecisionPlan_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DecisionPlanLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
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
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DecisionPlanLine_planId_fkey" FOREIGN KEY ("planId") REFERENCES "DecisionPlan" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "DecisionPlanLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "DecisionPlanLine_recipeId_fkey" FOREIGN KEY ("recipeId") REFERENCES "Recipe" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "DecisionPlanLine_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DecisionPlanShortfall" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "planId" TEXT NOT NULL,
    "ingredientId" TEXT NOT NULL,
    "stockQtyMilli" INTEGER NOT NULL DEFAULT 0,
    "usedQtyMilli" INTEGER NOT NULL DEFAULT 0,
    "shortfallQtyMilli" INTEGER NOT NULL DEFAULT 0,
    "orderedQtyMilli" INTEGER NOT NULL DEFAULT 0,
    "unitCostPiasters" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DecisionPlanShortfall_planId_fkey" FOREIGN KEY ("planId") REFERENCES "DecisionPlan" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "DecisionPlanShortfall_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "Ingredient" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ProductionBatch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "recipeId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "createdById" TEXT,
    "batchCount" INTEGER NOT NULL DEFAULT 1,
    "expectedQtyMilli" INTEGER NOT NULL,
    "actualQtyMilli" INTEGER NOT NULL,
    "wasteQtyMilli" INTEGER NOT NULL DEFAULT 0,
    "wasteReason" TEXT,
    "ingredientCostPiasters" INTEGER NOT NULL DEFAULT 0,
    "totalCostPiasters" INTEGER NOT NULL DEFAULT 0,
    "unitCostPiasters" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'DONE',
    "plannedFor" DATETIME,
    "decisionPlanLineId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProductionBatch_recipeId_fkey" FOREIGN KEY ("recipeId") REFERENCES "Recipe" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ProductionBatch_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ProductionBatch_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ProductionBatch_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ProductionBatch_decisionPlanLineId_fkey" FOREIGN KEY ("decisionPlanLineId") REFERENCES "DecisionPlanLine" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_ProductionBatch" ("actualQtyMilli", "batchCount", "branchId", "code", "createdAt", "createdById", "expectedQtyMilli", "id", "ingredientCostPiasters", "plannedFor", "productId", "recipeId", "status", "totalCostPiasters", "unitCostPiasters", "wasteQtyMilli", "wasteReason") SELECT "actualQtyMilli", "batchCount", "branchId", "code", "createdAt", "createdById", "expectedQtyMilli", "id", "ingredientCostPiasters", "plannedFor", "productId", "recipeId", "status", "totalCostPiasters", "unitCostPiasters", "wasteQtyMilli", "wasteReason" FROM "ProductionBatch";
DROP TABLE "ProductionBatch";
ALTER TABLE "new_ProductionBatch" RENAME TO "ProductionBatch";
CREATE UNIQUE INDEX "ProductionBatch_code_key" ON "ProductionBatch"("code");
CREATE UNIQUE INDEX "ProductionBatch_decisionPlanLineId_key" ON "ProductionBatch"("decisionPlanLineId");
CREATE INDEX "ProductionBatch_createdAt_idx" ON "ProductionBatch"("createdAt");
CREATE INDEX "ProductionBatch_productId_createdAt_idx" ON "ProductionBatch"("productId", "createdAt");
CREATE INDEX "ProductionBatch_branchId_status_createdAt_idx" ON "ProductionBatch"("branchId", "status", "createdAt");
CREATE TABLE "new_Transfer" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "fromBranchId" TEXT NOT NULL,
    "toBranchId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "neededBy" DATETIME,
    "decisionPlanId" TEXT,
    "createdById" TEXT,
    "approvedById" TEXT,
    "approvedAt" DATETIME,
    "sentAt" DATETIME,
    "receivedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Transfer_fromBranchId_fkey" FOREIGN KEY ("fromBranchId") REFERENCES "Branch" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Transfer_toBranchId_fkey" FOREIGN KEY ("toBranchId") REFERENCES "Branch" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Transfer_decisionPlanId_fkey" FOREIGN KEY ("decisionPlanId") REFERENCES "DecisionPlan" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Transfer_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Transfer" ("code", "createdAt", "createdById", "fromBranchId", "id", "note", "receivedAt", "sentAt", "status", "toBranchId") SELECT "code", "createdAt", "createdById", "fromBranchId", "id", "note", "receivedAt", "sentAt", "status", "toBranchId" FROM "Transfer";
DROP TABLE "Transfer";
ALTER TABLE "new_Transfer" RENAME TO "Transfer";
CREATE UNIQUE INDEX "Transfer_code_key" ON "Transfer"("code");
CREATE INDEX "Transfer_status_neededBy_idx" ON "Transfer"("status", "neededBy");
CREATE INDEX "Transfer_fromBranchId_status_idx" ON "Transfer"("fromBranchId", "status");
CREATE INDEX "Transfer_toBranchId_status_idx" ON "Transfer"("toBranchId", "status");
CREATE INDEX "Transfer_decisionPlanId_idx" ON "Transfer"("decisionPlanId");
CREATE TABLE "new_Supplier" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT,
    "phone" TEXT,
    "note" TEXT,
    "paymentTermsDays" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "new_Supplier" ("active", "createdAt", "id", "name", "normalizedName", "note", "phone") SELECT "active", "createdAt", "id", "name", "normalizedName", "note", "phone" FROM "Supplier";
DROP TABLE "Supplier";
ALTER TABLE "new_Supplier" RENAME TO "Supplier";
CREATE UNIQUE INDEX "Supplier_normalizedName_key" ON "Supplier"("normalizedName");
CREATE TABLE "new_Purchase" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "branchId" TEXT,
    "totalPiasters" INTEGER NOT NULL DEFAULT 0,
    "orderedTotalPiasters" INTEGER NOT NULL DEFAULT 0,
    "returnedPiasters" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "decisionPlanId" TEXT,
    "note" TEXT,
    "orderedAt" DATETIME,
    "expectedAt" DATETIME,
    "receivedAt" DATETIME,
    "receivedById" TEXT,
    "dueAt" DATETIME,
    "cancelledAt" DATETIME,
    "cancelReason" TEXT,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Purchase_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Purchase_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Purchase_decisionPlanId_fkey" FOREIGN KEY ("decisionPlanId") REFERENCES "DecisionPlan" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Purchase_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Purchase" ("branchId", "cancelReason", "cancelledAt", "code", "createdAt", "createdById", "id", "returnedPiasters", "status", "supplierId", "totalPiasters") SELECT "branchId", "cancelReason", "cancelledAt", "code", "createdAt", "createdById", "id", "returnedPiasters", "status", "supplierId", "totalPiasters" FROM "Purchase";
DROP TABLE "Purchase";
ALTER TABLE "new_Purchase" RENAME TO "Purchase";
CREATE UNIQUE INDEX "Purchase_code_key" ON "Purchase"("code");
CREATE INDEX "Purchase_supplierId_status_idx" ON "Purchase"("supplierId", "status");
CREATE INDEX "Purchase_branchId_status_createdAt_idx" ON "Purchase"("branchId", "status", "createdAt");
CREATE INDEX "Purchase_status_dueAt_idx" ON "Purchase"("status", "dueAt");
CREATE INDEX "Purchase_status_expectedAt_idx" ON "Purchase"("status", "expectedAt");
CREATE INDEX "Purchase_decisionPlanId_idx" ON "Purchase"("decisionPlanId");
CREATE TABLE "new_PurchaseLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "purchaseId" TEXT NOT NULL,
    "ingredientId" TEXT NOT NULL,
    "qtyMilli" INTEGER NOT NULL,
    "receivedQtyMilli" INTEGER NOT NULL DEFAULT 0,
    "unitCostPiasters" INTEGER NOT NULL,
    "lineTotalPiasters" INTEGER NOT NULL,
    "expiresAt" DATETIME,
    CONSTRAINT "PurchaseLine_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PurchaseLine_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "Ingredient" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_PurchaseLine" ("expiresAt", "id", "ingredientId", "lineTotalPiasters", "purchaseId", "qtyMilli", "unitCostPiasters") SELECT "expiresAt", "id", "ingredientId", "lineTotalPiasters", "purchaseId", "qtyMilli", "unitCostPiasters" FROM "PurchaseLine";
DROP TABLE "PurchaseLine";
ALTER TABLE "new_PurchaseLine" RENAME TO "PurchaseLine";
CREATE INDEX "PurchaseLine_purchaseId_idx" ON "PurchaseLine"("purchaseId");
CREATE INDEX "PurchaseLine_ingredientId_idx" ON "PurchaseLine"("ingredientId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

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
CREATE INDEX "StockMovement_ingredientId_kind_createdAt_idx" ON "StockMovement"("ingredientId", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "StockMovement_refType_refId_idx" ON "StockMovement"("refType", "refId");

-- CreateIndex
CREATE INDEX "StockMovement_kind_createdAt_idx" ON "StockMovement"("kind", "createdAt");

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
CREATE INDEX "JournalLine_entryId_idx" ON "JournalLine"("entryId");

-- CreateIndex
CREATE INDEX "JournalLine_account_idx" ON "JournalLine"("account");

-- Backfill: طلبات قديمة مستلمة أصلًا، ومطلوب التحويل = كميته قبل القصّ
UPDATE "Purchase" SET "orderedTotalPiasters" = "totalPiasters" WHERE "orderedTotalPiasters" = 0;
UPDATE "PurchaseLine" SET "receivedQtyMilli" = "qtyMilli"
  WHERE "purchaseId" IN (SELECT "id" FROM "Purchase" WHERE "status" IN ('RECEIVED', 'RETURNED'));
UPDATE "TransferLine" SET "requestedQtyMilli" = "qtyMilli" WHERE "requestedQtyMilli" IS NULL;
