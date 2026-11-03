CREATE TABLE "ReviewRequest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT,
    "customerEmail" TEXT NOT NULL,
    "customerName" TEXT,
    "productId" TEXT NOT NULL,
    "productTitle" TEXT NOT NULL,
    "productHandle" TEXT,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "scheduledAt" DATETIME NOT NULL,
    "sentAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE UNIQUE INDEX "ReviewRequest_shop_orderId_productId_key" ON "ReviewRequest"("shop", "orderId", "productId");
CREATE INDEX "ReviewRequest_shop_status_scheduledAt_idx" ON "ReviewRequest"("shop", "status", "scheduledAt");
CREATE INDEX "ReviewRequest_shop_customerId_idx" ON "ReviewRequest"("shop", "customerId");
