CREATE TABLE "CustomerQuestion" (
  "id" TEXT NOT NULL,
  "shop" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "productTitle" TEXT,
  "customerName" TEXT NOT NULL,
  "customerEmail" TEXT,
  "question" TEXT NOT NULL,
  "answer" TEXT,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "answeredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CustomerQuestion_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CustomerQuestion_shop_status_idx" ON "CustomerQuestion"("shop", "status");
CREATE INDEX "CustomerQuestion_shop_productId_idx" ON "CustomerQuestion"("shop", "productId");
CREATE INDEX "CustomerQuestion_shop_createdAt_idx" ON "CustomerQuestion"("shop", "createdAt");
