-- Backend fixes: customer credit/branch, idempotency payload hashes,
-- return/transfer FEFO allocations, ETA credit notes, shift actor attribution.
ALTER TABLE "CakeOrder" ADD COLUMN "collectedById" TEXT;
ALTER TABLE "CakeOrder" ADD COLUMN "cancelledById" TEXT;
ALTER TABLE "Sale" ADD COLUMN "customerId" TEXT;
ALTER TABLE "Sale" ADD COLUMN "payloadHash" TEXT;
ALTER TABLE "SaleReturn" ADD COLUMN "payloadHash" TEXT;
ALTER TABLE "PurchaseLine" ADD COLUMN "expiresAt" TIMESTAMP(3);
ALTER TABLE "StepUpGrant" ADD COLUMN "approvedById" TEXT;
ALTER TABLE "Customer" ADD COLUMN "creditPiasters" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Customer" ADD COLUMN "branchId" TEXT;
ALTER TABLE "DeliveryOrder" ADD COLUMN "payloadHash" TEXT;
ALTER TABLE "DeliveryOrder" ADD COLUMN "deliveredById" TEXT;
ALTER TABLE "DeliveryOrder" ADD COLUMN "cancelledById" TEXT;
ALTER TABLE "DeliveryOrder" ADD COLUMN "shiftId" TEXT;
ALTER TABLE "EtaDocument" ADD COLUMN "saleReturnId" TEXT;
CREATE TABLE "TransferLineAllocation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "transferLineId" TEXT NOT NULL,
    "qtyMilli" INTEGER NOT NULL,
    "receivedQtyMilli" INTEGER,
    "unitCostPiasters" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3),
    CONSTRAINT "TransferLineAllocation_transferLineId_fkey" FOREIGN KEY ("transferLineId") REFERENCES "TransferLine" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "TransferLineAllocation_transferLineId_idx" ON "TransferLineAllocation"("transferLineId");
CREATE TABLE "SaleReturnAllocation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "returnLineId" TEXT NOT NULL,
    "inventoryBatchId" TEXT,
    "qtyMilli" INTEGER NOT NULL,
    "restocked" BOOLEAN NOT NULL DEFAULT false,
    "unitCostPiasters" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "SaleReturnAllocation_returnLineId_fkey" FOREIGN KEY ("returnLineId") REFERENCES "SaleReturnLine" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "SaleReturnAllocation_returnLineId_idx" ON "SaleReturnAllocation"("returnLineId");
-- A sale may now carry its receipt/invoice plus credit notes for returns.
DROP INDEX "EtaDocument_saleId_key";
DROP INDEX "EtaDocument_deliveryOrderId_key";
CREATE INDEX "EtaDocument_saleId_idx" ON "EtaDocument"("saleId");
CREATE INDEX "EtaDocument_deliveryOrderId_idx" ON "EtaDocument"("deliveryOrderId");
CREATE UNIQUE INDEX "EtaDocument_saleReturnId_key" ON "EtaDocument"("saleReturnId");
