CREATE TABLE "WidgetCustomization" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "widgetType" TEXT NOT NULL,
    "settings" TEXT NOT NULL DEFAULT '{}',
    "updatedAt" DATETIME NOT NULL
);

CREATE UNIQUE INDEX "WidgetCustomization_shop_widgetType_key" ON "WidgetCustomization"("shop", "widgetType");
CREATE INDEX "WidgetCustomization_shop_idx" ON "WidgetCustomization"("shop");
