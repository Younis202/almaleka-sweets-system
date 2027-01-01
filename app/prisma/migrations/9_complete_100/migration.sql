-- ١٠٠: نفاد/تجاوز خطة/موارد/تقويم/جرد + تارة/تخفيض/مكوّن منتج/ملخص ذري
ALTER TABLE "Product" ADD COLUMN "tareGrams" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "RecipeLine" ADD COLUMN "componentProductId" TEXT;
CREATE INDEX "RecipeLine_componentProductId_idx" ON "RecipeLine"("componentProductId");
ALTER TABLE "ProductionBatch" ADD COLUMN "planChunkBatches" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "SaleLine" ADD COLUMN "tareGrams" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "SaleLine" ADD COLUMN "markdownBps" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "SaleLine" ADD COLUMN "markdownReason" TEXT;
ALTER TABLE "WorkMessage" ADD COLUMN "summaryKey" TEXT;
CREATE UNIQUE INDEX "WorkMessage_summaryKey_key" ON "WorkMessage"("summaryKey");
ALTER TABLE "DecisionPlan" ADD COLUMN "weightsJson" TEXT;
ALTER TABLE "DecisionPlanLine" ADD COLUMN "executedBatches" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "DecisionPlanShortfall" ADD COLUMN "skipReason" TEXT;
CREATE TABLE "StockoutEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "branchId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "qtyMilli" INTEGER NOT NULL DEFAULT 1000,
    "source" TEXT NOT NULL,
    "censored" BOOLEAN NOT NULL DEFAULT true,
    "actorId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StockoutEvent_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StockoutEvent_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "StockoutEvent_idempotencyKey_key" ON "StockoutEvent"("idempotencyKey");
CREATE INDEX "StockoutEvent_branchId_productId_createdAt_idx" ON "StockoutEvent"("branchId", "productId", "createdAt");
CREATE INDEX "StockoutEvent_productId_createdAt_idx" ON "StockoutEvent"("productId", "createdAt");
CREATE TABLE "PlanOverride" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "planId" TEXT,
    "planDate" TEXT NOT NULL,
    "scenario" TEXT,
    "productId" TEXT,
    "field" TEXT NOT NULL,
    "fromValue" TEXT,
    "toValue" TEXT,
    "reason" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlanOverride_planId_fkey" FOREIGN KEY ("planId") REFERENCES "DecisionPlan" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "PlanOverride_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "PlanOverride_planDate_createdAt_idx" ON "PlanOverride"("planDate", "createdAt");
CREATE INDEX "PlanOverride_planId_idx" ON "PlanOverride"("planId");
CREATE TABLE "Resource" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'OTHER',
    "branchId" TEXT,
    "capacityMilliPerDay" INTEGER,
    "unitLabel" TEXT NOT NULL DEFAULT 'وحدة',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Resource_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Resource_normalizedName_key" ON "Resource"("normalizedName");
CREATE INDEX "Resource_branchId_active_idx" ON "Resource"("branchId", "active");
CREATE TABLE "RecipeResourceUse" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "recipeId" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "qtyMilliPerBatch" INTEGER NOT NULL,
    CONSTRAINT "RecipeResourceUse_recipeId_fkey" FOREIGN KEY ("recipeId") REFERENCES "Recipe" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RecipeResourceUse_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "RecipeResourceUse_recipeId_resourceId_key" ON "RecipeResourceUse"("recipeId", "resourceId");
CREATE INDEX "RecipeResourceUse_resourceId_idx" ON "RecipeResourceUse"("resourceId");
CREATE TABLE "CalendarEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "dateKey" TEXT NOT NULL,
    "branchId" TEXT,
    "factorBps" INTEGER,
    "note" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CalendarEvent_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CalendarEvent_name_dateKey_branchId_key" ON "CalendarEvent"("name", "dateKey", "branchId");
CREATE INDEX "CalendarEvent_dateKey_active_idx" ON "CalendarEvent"("dateKey", "active");
CREATE TABLE "CountSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "snapshotAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CountSession_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CountSession_code_key" ON "CountSession"("code");
CREATE INDEX "CountSession_branchId_status_createdAt_idx" ON "CountSession"("branchId", "status", "createdAt");
CREATE TABLE "CountLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "productId" TEXT,
    "ingredientId" TEXT,
    "systemQtyMilli" INTEGER NOT NULL,
    "countedQtyMilli" INTEGER,
    "recountQtyMilli" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    CONSTRAINT "CountLine_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "CountSession" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CountLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "CountLine_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "Ingredient" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CountLine_sessionId_productId_key" ON "CountLine"("sessionId", "productId");
CREATE UNIQUE INDEX "CountLine_sessionId_ingredientId_key" ON "CountLine"("sessionId", "ingredientId");
CREATE INDEX "CountLine_sessionId_status_idx" ON "CountLine"("sessionId", "status");

-- مكوّن منتج XOR خامة: ingredientId بقى nullable (إعادة بناء SQLite)
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_RecipeLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "recipeId" TEXT NOT NULL,
    "ingredientId" TEXT,
    "componentProductId" TEXT,
    "qtyMilli" INTEGER NOT NULL,
    CONSTRAINT "RecipeLine_recipeId_fkey" FOREIGN KEY ("recipeId") REFERENCES "Recipe" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RecipeLine_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "Ingredient" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "RecipeLine_componentProductId_fkey" FOREIGN KEY ("componentProductId") REFERENCES "Product" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_RecipeLine" ("id","recipeId","ingredientId","componentProductId","qtyMilli")
  SELECT "id","recipeId","ingredientId","componentProductId","qtyMilli" FROM "RecipeLine";
DROP TABLE "RecipeLine";
ALTER TABLE "new_RecipeLine" RENAME TO "RecipeLine";
CREATE UNIQUE INDEX "RecipeLine_recipeId_ingredientId_key" ON "RecipeLine"("recipeId", "ingredientId");
CREATE UNIQUE INDEX "RecipeLine_recipeId_componentProductId_key" ON "RecipeLine"("recipeId", "componentProductId");
CREATE INDEX "RecipeLine_componentProductId_idx" ON "RecipeLine"("componentProductId");
PRAGMA foreign_keys=ON;
-- تقسيم مهمة خطة: دفعات متعددة لنفس السطر
DROP INDEX IF EXISTS "ProductionBatch_decisionPlanLineId_key";
CREATE INDEX "ProductionBatch_decisionPlanLineId_idx" ON "ProductionBatch"("decisionPlanLineId");
