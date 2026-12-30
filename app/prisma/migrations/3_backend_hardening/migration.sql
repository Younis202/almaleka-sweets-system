
-- Backend hardening: idempotency records, cash drawer ledger, price
-- history, recipe versions, per-user message acks, PIN fingerprint,
-- normalized-name uniques, step-up binding, device thumbprint,
-- cake payment methods/COGS link, purchase branch/return/cancel,
-- held-invoice price snapshot, session idle tracking, batch residual cost.
ALTER TABLE "Branch" ADD COLUMN "normalizedName" TEXT;
ALTER TABLE "User" ADD COLUMN "pinFingerprint" TEXT;
ALTER TABLE "User" ADD COLUMN "normalizedName" TEXT;
ALTER TABLE "Session" ADD COLUMN "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Product" ADD COLUMN "normalizedName" TEXT;
ALTER TABLE "Ingredient" ADD COLUMN "normalizedName" TEXT;
ALTER TABLE "Recipe" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "InventoryBatch" ADD COLUMN "totalCostPiasters" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "InventoryBatch" ADD COLUMN "consumedCostPiasters" INTEGER NOT NULL DEFAULT 0;
UPDATE "InventoryBatch" SET "totalCostPiasters" = CAST(ROUND("qtyMilli" * "unitCostPiasters" / 1000.0) AS INTEGER);
ALTER TABLE "CakeOrder" ADD COLUMN "depositMethod" TEXT NOT NULL DEFAULT 'CASH';
ALTER TABLE "CakeOrder" ADD COLUMN "collectedMethod" TEXT;
ALTER TABLE "CakeOrder" ADD COLUMN "refundMethod" TEXT;
ALTER TABLE "CakeOrder" ADD COLUMN "productId" TEXT REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CakeOrder" ADD COLUMN "qtyMilli" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "CakeOrder" ADD COLUMN "costPiasters" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "CakeOrder" ADD COLUMN "depositShiftId" TEXT;
ALTER TABLE "CakeOrder" ADD COLUMN "collectedShiftId" TEXT;
ALTER TABLE "HeldInvoice" ADD COLUMN "priceSnapshotJson" TEXT;
ALTER TABLE "HeldInvoice" ADD COLUMN "expiresAt" DATETIME;
ALTER TABLE "Supplier" ADD COLUMN "normalizedName" TEXT;
ALTER TABLE "Purchase" ADD COLUMN "branchId" TEXT REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Purchase" ADD COLUMN "returnedPiasters" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Purchase" ADD COLUMN "cancelledAt" DATETIME;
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
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "IdempotencyRecord_actorId_operation_key_key" ON "IdempotencyRecord"("actorId", "operation", "key");
CREATE INDEX "IdempotencyRecord_createdAt_idx" ON "IdempotencyRecord"("createdAt");
CREATE TABLE "CashMovement" (
    "id" TEXT NOT NULL PRIMARY KEY, "branchId" TEXT NOT NULL, "shiftId" TEXT,
    "kind" TEXT NOT NULL, "amountPiasters" INTEGER NOT NULL, "method" TEXT NOT NULL DEFAULT 'CASH',
    "refType" TEXT, "refId" TEXT, "note" TEXT, "actorId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CashMovement_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "CashMovement_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "CashMovement_branchId_createdAt_idx" ON "CashMovement"("branchId", "createdAt");
CREATE INDEX "CashMovement_shiftId_createdAt_idx" ON "CashMovement"("shiftId", "createdAt");
CREATE TABLE "ProductPriceHistory" (
    "id" TEXT NOT NULL PRIMARY KEY, "productId" TEXT NOT NULL, "pricePiasters" INTEGER NOT NULL,
    "effectiveAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "createdById" TEXT,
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
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RecipeVersion_recipeId_fkey" FOREIGN KEY ("recipeId") REFERENCES "Recipe" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "RecipeVersion_recipeId_version_key" ON "RecipeVersion"("recipeId", "version");
CREATE TABLE "MessageAck" (
    "id" TEXT NOT NULL PRIMARY KEY, "messageId" TEXT NOT NULL, "userId" TEXT NOT NULL,
    "ackedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MessageAck_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "WorkMessage" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "MessageAck_messageId_userId_key" ON "MessageAck"("messageId", "userId");
CREATE INDEX "MessageAck_userId_ackedAt_idx" ON "MessageAck"("userId", "ackedAt");
-- FK fixes for columns added in 2_backend_fixes without constraints:
-- clean orphans, then rebuild the four tables with real FKs.
UPDATE "Customer" SET "branchId" = NULL WHERE "branchId" IS NOT NULL AND "branchId" NOT IN (SELECT "id" FROM "Branch");
UPDATE "Sale" SET "customerId" = NULL WHERE "customerId" IS NOT NULL AND "customerId" NOT IN (SELECT "id" FROM "Customer");
UPDATE "DeliveryOrder" SET "shiftId" = NULL WHERE "shiftId" IS NOT NULL AND "shiftId" NOT IN (SELECT "id" FROM "Shift");
UPDATE "EtaDocument" SET "saleReturnId" = NULL WHERE "saleReturnId" IS NOT NULL AND "saleReturnId" NOT IN (SELECT "id" FROM "SaleReturn");
CREATE TABLE "new_Customer" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "address" TEXT,
    "points" INTEGER NOT NULL DEFAULT 0,
    "creditPiasters" INTEGER NOT NULL DEFAULT 0,
    "branchId" TEXT,
    "visits" INTEGER NOT NULL DEFAULT 0,
    "spentPiasters" INTEGER NOT NULL DEFAULT 0,
    "lastVisitAt" DATETIME,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Customer_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Customer" ("id", "name", "phone", "address", "points", "creditPiasters", "branchId", "visits", "spentPiasters", "lastVisitAt", "active", "createdAt", "updatedAt") SELECT "id", "name", "phone", "address", "points", "creditPiasters", "branchId", "visits", "spentPiasters", "lastVisitAt", "active", "createdAt", "updatedAt" FROM "Customer";
DROP TABLE "Customer";
ALTER TABLE "new_Customer" RENAME TO "Customer";
CREATE UNIQUE INDEX "Customer_phone_key" ON "Customer"("phone");
CREATE TABLE "new_Sale" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "userId" TEXT,
    "shiftId" TEXT,
    "paymentMethod" TEXT NOT NULL DEFAULT 'CASH',
    "subtotalPiasters" INTEGER NOT NULL DEFAULT 0,
    "discountPiasters" INTEGER NOT NULL DEFAULT 0,
    "discountBps" INTEGER NOT NULL DEFAULT 0,
    "discountById" TEXT,
    "customerId" TEXT,
    "payloadHash" TEXT,
    "totalPiasters" INTEGER NOT NULL,
    "costPiasters" INTEGER NOT NULL DEFAULT 0,
    "paidPiasters" INTEGER NOT NULL DEFAULT 0,
    "changePiasters" INTEGER NOT NULL DEFAULT 0,
    "idempotencyKey" TEXT NOT NULL,
    "offline" BOOLEAN NOT NULL DEFAULT false,
    "clientCreatedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Sale_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Sale_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Sale_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Sale_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Sale" ("id", "code", "branchId", "userId", "shiftId", "paymentMethod", "subtotalPiasters", "discountPiasters", "discountBps", "discountById", "customerId", "payloadHash", "totalPiasters", "costPiasters", "paidPiasters", "changePiasters", "idempotencyKey", "offline", "clientCreatedAt", "createdAt") SELECT "id", "code", "branchId", "userId", "shiftId", "paymentMethod", "subtotalPiasters", "discountPiasters", "discountBps", "discountById", "customerId", "payloadHash", "totalPiasters", "costPiasters", "paidPiasters", "changePiasters", "idempotencyKey", "offline", "clientCreatedAt", "createdAt" FROM "Sale";
DROP TABLE "Sale";
ALTER TABLE "new_Sale" RENAME TO "Sale";
CREATE UNIQUE INDEX "Sale_code_key" ON "Sale"("code");
CREATE UNIQUE INDEX "Sale_idempotencyKey_key" ON "Sale"("idempotencyKey");
CREATE INDEX "Sale_branchId_createdAt_idx" ON "Sale"("branchId", "createdAt");
CREATE TABLE "new_DeliveryOrder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "customerId" TEXT,
    "customerName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'PHONE',
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "subtotalPiasters" INTEGER NOT NULL DEFAULT 0,
    "deliveryFeePiasters" INTEGER NOT NULL DEFAULT 0,
    "totalPiasters" INTEGER NOT NULL,
    "costPiasters" INTEGER NOT NULL DEFAULT 0,
    "paymentMethod" TEXT NOT NULL DEFAULT 'CASH',
    "paidPiasters" INTEGER NOT NULL DEFAULT 0,
    "payloadHash" TEXT,
    "deliveredById" TEXT,
    "cancelledById" TEXT,
    "shiftId" TEXT,
    "idempotencyKey" TEXT,
    "note" TEXT,
    "createdById" TEXT,
    "dispatchedAt" DATETIME,
    "deliveredAt" DATETIME,
    "cancelledAt" DATETIME,
    "cancelReason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "DeliveryOrder_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "DeliveryOrder_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "DeliveryOrder_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_DeliveryOrder" ("id", "code", "customerId", "customerName", "phone", "address", "branchId", "channel", "status", "subtotalPiasters", "deliveryFeePiasters", "totalPiasters", "costPiasters", "paymentMethod", "paidPiasters", "payloadHash", "deliveredById", "cancelledById", "shiftId", "idempotencyKey", "note", "createdById", "dispatchedAt", "deliveredAt", "cancelledAt", "cancelReason", "createdAt", "updatedAt") SELECT "id", "code", "customerId", "customerName", "phone", "address", "branchId", "channel", "status", "subtotalPiasters", "deliveryFeePiasters", "totalPiasters", "costPiasters", "paymentMethod", "paidPiasters", "payloadHash", "deliveredById", "cancelledById", "shiftId", "idempotencyKey", "note", "createdById", "dispatchedAt", "deliveredAt", "cancelledAt", "cancelReason", "createdAt", "updatedAt" FROM "DeliveryOrder";
DROP TABLE "DeliveryOrder";
ALTER TABLE "new_DeliveryOrder" RENAME TO "DeliveryOrder";
CREATE UNIQUE INDEX "DeliveryOrder_code_key" ON "DeliveryOrder"("code");
CREATE UNIQUE INDEX "DeliveryOrder_idempotencyKey_key" ON "DeliveryOrder"("idempotencyKey");
CREATE INDEX "DeliveryOrder_branchId_status_createdAt_idx" ON "DeliveryOrder"("branchId", "status", "createdAt");
CREATE INDEX "DeliveryOrder_createdAt_idx" ON "DeliveryOrder"("createdAt");
CREATE TABLE "new_EtaDocument" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'RECEIPT',
    "saleId" TEXT,
    "saleReturnId" TEXT,
    "deliveryOrderId" TEXT,
    "branchId" TEXT,
    "internalId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "totalPiasters" INTEGER NOT NULL,
    "payloadJson" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "nextRetryAt" DATETIME,
    "etaUuid" TEXT,
    "submittedAt" DATETIME,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "EtaDocument_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "EtaDocument_saleReturnId_fkey" FOREIGN KEY ("saleReturnId") REFERENCES "SaleReturn" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "EtaDocument_deliveryOrderId_fkey" FOREIGN KEY ("deliveryOrderId") REFERENCES "DeliveryOrder" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "EtaDocument_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_EtaDocument" ("id", "code", "kind", "saleId", "saleReturnId", "deliveryOrderId", "branchId", "internalId", "status", "totalPiasters", "payloadJson", "payloadHash", "attempts", "lastError", "nextRetryAt", "etaUuid", "submittedAt", "createdById", "createdAt", "updatedAt") SELECT "id", "code", "kind", "saleId", "saleReturnId", "deliveryOrderId", "branchId", "internalId", "status", "totalPiasters", "payloadJson", "payloadHash", "attempts", "lastError", "nextRetryAt", "etaUuid", "submittedAt", "createdById", "createdAt", "updatedAt" FROM "EtaDocument";
DROP TABLE "EtaDocument";
ALTER TABLE "new_EtaDocument" RENAME TO "EtaDocument";
CREATE UNIQUE INDEX "EtaDocument_code_key" ON "EtaDocument"("code");
CREATE UNIQUE INDEX "EtaDocument_saleReturnId_key" ON "EtaDocument"("saleReturnId");
CREATE UNIQUE INDEX "EtaDocument_internalId_key" ON "EtaDocument"("internalId");
CREATE INDEX "EtaDocument_status_createdAt_idx" ON "EtaDocument"("status", "createdAt");
CREATE INDEX "EtaDocument_saleId_idx" ON "EtaDocument"("saleId");
CREATE INDEX "EtaDocument_deliveryOrderId_idx" ON "EtaDocument"("deliveryOrderId");
