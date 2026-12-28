ALTER TABLE "Review" ADD COLUMN "rewardCode" TEXT;

CREATE INDEX "Review_shop_rewardCode_idx" ON "Review"("shop", "rewardCode");
