
-- Backend hardening: idempotency records, cash drawer ledger, price
-- history, recipe versions, per-user message acks, PIN fingerprint,
-- normalized-name uniques, step-up binding, device thumbprint,
-- cake payment methods/COGS link, purchase branch/return/cancel,
-- held-invoice price snapshot, session idle tracking, batch residual cost.
ALTER TABLE "Branch" ADD COLUMN "normalizedName" TEXT;
ALTER TABLE "User" ADD COLUMN "pinFingerprint" TEXT;
ALTER TABLE "User" ADD COLUMN "normalizedName" TEXT;
ALTER TABLE "Session" ADD COLUMN "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Product" ADD COLUMN "normalizedName" TEXT;
ALTER TABLE "Ingredient" ADD COLUMN "normalizedName" TEXT;
ALTER TABLE "Recipe" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "InventoryBatch" ADD COLUMN "totalCostPiasters" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "InventoryBatch" ADD COLUMN "consumedCostPiasters" INTEGER NOT NULL DEFAULT 0;
UPDATE "InventoryBatch" SET "totalCostPiasters" = CAST(ROUND("qtyMilli" * "unitCostPiasters" / 1000.0) AS INTEGER);
ALTER TABLE "CakeOrder" ADD COLUMN "depositMethod" TEXT NOT NULL DEFAULT 'CASH';
ALTER TABLE "CakeOrder" ADD COLUMN "collectedMethod" TEXT;
ALTER TABLE "CakeOrder" ADD COLUMN "refundMethod" TEXT;
ALTER TABLE "CakeOrder" ADD COLUMN "productId" TEXT;
ALTER TABLE "CakeOrder" ADD COLUMN "qtyMilli" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "CakeOrder" ADD COLUMN "costPiasters" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "CakeOrder" ADD COLUMN "depositShiftId" TEXT;
ALTER TABLE "CakeOrder" ADD COLUMN "collectedShiftId" TEXT;
ALTER TABLE "HeldInvoice" ADD COLUMN "priceSnapshotJson" TEXT;
ALTER TABLE "HeldInvoice" ADD COLUMN "expiresAt" TIMESTAMP(3);
ALTER TABLE "Supplier" ADD COLUMN "normalizedName" TEXT;
ALTER TABLE "Purchase" ADD COLUMN "branchId" TEXT;
ALTER TABLE "Purchase" ADD COLUMN "returnedPiasters" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Purchase" ADD COLUMN "cancelledAt" TIMESTAMP(3);
ALTER TABLE "Purchase" ADD COLUMN "cancelReason" TEXT;
ALTER TABLE "DeviceKey" ADD COLUMN "thumbprint" TEXT;
ALTER TABLE "StepUpGrant" ADD COLUMN "payloadHash" TEXT;
ALTER TABLE "StepUpGrant" ADD COLUMN "amountPiasters" INTEGER;
ALTER TABLE "StepUpGrant" ADD COLUMN "entityId" TEXT;
ALTER TABLE "StepUpGrant" ADD COLUMN "sessionId" TEXT;
ALTER TABLE "WorkMessage" ADD COLUMN "doneById" TEXT;
CREATE UNIQUE INDEX "Branch_normalizedName_key" ON "Branch"("normalizedName");
CREATE UNIQUE INDEX "User_pinFingerprint_key" ON "User"("pinFingerprint");
CREATE UNIQUE INDEX "User_normalizedName_key" ON "User"("normalizedName");
CREATE UNIQUE INDEX "Product_normalizedName_key" ON "Product"("normalizedName");
CREATE UNIQUE INDEX "Ingredient_normalizedName_key" ON "Ingredient"("normalizedName");
CREATE UNIQUE INDEX "Supplier_normalizedName_key" ON "Supplier"("normalizedName");
CREATE UNIQUE INDEX "DeviceKey_thumbprint_key" ON "DeviceKey"("thumbprint");
CREATE TABLE "IdempotencyRecord" (
    "id" TEXT NOT NULL PRIMARY KEY, "actorId" TEXT NOT NULL, "operation" TEXT NOT NULL,
    "key" TEXT NOT NULL, "payloadHash" TEXT NOT NULL, "entityId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "IdempotencyRecord_actorId_operation_key_key" ON "IdempotencyRecord"("actorId", "operation", "key");
CREATE INDEX "IdempotencyRecord_createdAt_idx" ON "IdempotencyRecord"("createdAt");
CREATE TABLE "CashMovement" (
    "id" TEXT NOT NULL PRIMARY KEY, "branchId" TEXT NOT NULL, "shiftId" TEXT,
    "kind" TEXT NOT NULL, "amountPiasters" INTEGER NOT NULL, "method" TEXT NOT NULL DEFAULT 'CASH',
    "refType" TEXT, "refId" TEXT, "note" TEXT, "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CashMovement_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "CashMovement_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "CashMovement_branchId_createdAt_idx" ON "CashMovement"("branchId", "createdAt");
CREATE INDEX "CashMovement_shiftId_createdAt_idx" ON "CashMovement"("shiftId", "createdAt");
CREATE TABLE "ProductPriceHistory" (
    "id" TEXT NOT NULL PRIMARY KEY, "productId" TEXT NOT NULL, "pricePiasters" INTEGER NOT NULL,
    "effectiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "createdById" TEXT,
    CONSTRAINT "ProductPriceHistory_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ProductPriceHistory_productId_effectiveAt_idx" ON "ProductPriceHistory"("productId", "effectiveAt");
-- Seed price history from current catalog so offline sales price-check
-- against a real effective price from migration time onward.
INSERT INTO "ProductPriceHistory" ("id", "productId", "pricePiasters", "effectiveAt")
SELECT 'price-seed-' || "id", "id", "pricePiasters", CURRENT_TIMESTAMP FROM "Product";
CREATE TABLE "RecipeVersion" (
    "id" TEXT NOT NULL PRIMARY KEY, "recipeId" TEXT NOT NULL, "version" INTEGER NOT NULL,
    "snapshotJson" TEXT NOT NULL, "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RecipeVersion_recipeId_fkey" FOREIGN KEY ("recipeId") REFERENCES "Recipe" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "RecipeVersion_recipeId_version_key" ON "RecipeVersion"("recipeId", "version");
CREATE TABLE "MessageAck" (
    "id" TEXT NOT NULL PRIMARY KEY, "messageId" TEXT NOT NULL, "userId" TEXT NOT NULL,
    "ackedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MessageAck_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "WorkMessage" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "MessageAck_messageId_userId_key" ON "MessageAck"("messageId", "userId");
CREATE INDEX "MessageAck_userId_ackedAt_idx" ON "MessageAck"("userId", "ackedAt");
-- FK fixes for columns added in 2_backend_fixes without constraints.
UPDATE "Customer" SET "branchId" = NULL WHERE "branchId" IS NOT NULL AND "branchId" NOT IN (SELECT "id" FROM "Branch");
UPDATE "Sale" SET "customerId" = NULL WHERE "customerId" IS NOT NULL AND "customerId" NOT IN (SELECT "id" FROM "Customer");
UPDATE "DeliveryOrder" SET "shiftId" = NULL WHERE "shiftId" IS NOT NULL AND "shiftId" NOT IN (SELECT "id" FROM "Shift");
UPDATE "EtaDocument" SET "saleReturnId" = NULL WHERE "saleReturnId" IS NOT NULL AND "saleReturnId" NOT IN (SELECT "id" FROM "SaleReturn");
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Sale" ADD CONSTRAINT "Sale_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "DeliveryOrder" ADD CONSTRAINT "DeliveryOrder_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "EtaDocument" ADD CONSTRAINT "EtaDocument_saleReturnId_fkey" FOREIGN KEY ("saleReturnId") REFERENCES "SaleReturn"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CakeOrder" ADD CONSTRAINT "CakeOrder_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
