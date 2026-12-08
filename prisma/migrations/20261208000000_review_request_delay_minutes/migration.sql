ALTER TABLE "ReviewRequestSettings"
ADD COLUMN "delayMinutes" INTEGER NOT NULL DEFAULT 10080;

UPDATE "ReviewRequestSettings"
SET "delayMinutes" = LEAST(86400, GREATEST(1, "delayDays" * 1440));
