CREATE TABLE "ReviewWidgetSettings" (
    "id" TEXT NOT NULL PRIMARY KEY,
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
    "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "ReviewWidgetSettings_shop_key" ON "ReviewWidgetSettings"("shop");
