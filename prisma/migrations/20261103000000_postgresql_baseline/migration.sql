-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "isOnline" BOOLEAN NOT NULL DEFAULT false,
    "scope" TEXT,
    "expires" TIMESTAMP(3),
    "accessToken" TEXT NOT NULL,
    "userId" BIGINT,
    "firstName" TEXT,
    "lastName" TEXT,
    "email" TEXT,
    "accountOwner" BOOLEAN NOT NULL DEFAULT false,
    "locale" TEXT,
    "collaborator" BOOLEAN DEFAULT false,
    "emailVerified" BOOLEAN DEFAULT false,
    "refreshToken" TEXT,
    "refreshTokenExpires" TIMESTAMP(3),

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Review" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "productTitle" TEXT,
    "reviewerName" TEXT NOT NULL,
    "reviewerEmail" TEXT,
    "rating" INTEGER NOT NULL,
    "title" TEXT,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reviewType" TEXT NOT NULL DEFAULT 'PRODUCT',
    "source" TEXT NOT NULL DEFAULT 'STOREFRONT',
    "topic" TEXT,
    "tags" TEXT NOT NULL DEFAULT '[]',
    "mediaUrls" TEXT NOT NULL DEFAULT '[]',
    "reply" TEXT,
    "verifiedPurchase" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Review_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewRequest" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT,
    "customerEmail" TEXT NOT NULL,
    "customerName" TEXT,
    "productId" TEXT NOT NULL,
    "productTitle" TEXT NOT NULL,
    "productHandle" TEXT,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "lastError" TEXT,
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReviewRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewRequestSettings" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "delayDays" INTEGER NOT NULL DEFAULT 7,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReviewRequestSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewWidgetSettings" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "layout" TEXT NOT NULL DEFAULT 'STANDARD',
    "accentColor" TEXT NOT NULL DEFAULT '#008060',
    "starColor" TEXT NOT NULL DEFAULT '#F5A623',
    "textColor" TEXT NOT NULL DEFAULT '#202223',
    "cardColor" TEXT NOT NULL DEFAULT '#FFFFFF',
    "heading" TEXT NOT NULL DEFAULT 'Customer reviews',
    "intro" TEXT NOT NULL DEFAULT 'Your feedback helps other shoppers make the right choice.',
    "formHeading" TEXT NOT NULL DEFAULT 'Share your experience',
    "submitLabel" TEXT NOT NULL DEFAULT 'Submit review',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReviewWidgetSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WidgetCustomization" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "widgetType" TEXT NOT NULL,
    "settings" TEXT NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WidgetCustomization_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Review_shop_status_idx" ON "Review"("shop", "status");

-- CreateIndex
CREATE INDEX "Review_shop_productId_idx" ON "Review"("shop", "productId");

-- CreateIndex
CREATE INDEX "Review_shop_createdAt_idx" ON "Review"("shop", "createdAt");

-- CreateIndex
CREATE INDEX "ReviewRequest_shop_status_scheduledAt_idx" ON "ReviewRequest"("shop", "status", "scheduledAt");

-- CreateIndex
CREATE INDEX "ReviewRequest_shop_customerId_idx" ON "ReviewRequest"("shop", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "ReviewRequest_shop_orderId_productId_key" ON "ReviewRequest"("shop", "orderId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX "ReviewRequestSettings_shop_key" ON "ReviewRequestSettings"("shop");

-- CreateIndex
CREATE UNIQUE INDEX "ReviewWidgetSettings_shop_key" ON "ReviewWidgetSettings"("shop");

-- CreateIndex
CREATE INDEX "WidgetCustomization_shop_idx" ON "WidgetCustomization"("shop");

-- CreateIndex
CREATE UNIQUE INDEX "WidgetCustomization_shop_widgetType_key" ON "WidgetCustomization"("shop", "widgetType");

