ALTER TABLE "Review"
  ADD COLUMN "productHandle" TEXT,
  ADD COLUMN "mediaReminderSentAt" TIMESTAMP(3),
  ADD COLUMN "photoDiscountReminderSentAt" TIMESTAMP(3);

ALTER TABLE "ReviewRequest"
  ADD COLUMN "reminderSentAt" TIMESTAMP(3);

-- Prevent the first scheduled run from sending reminder emails for historic data.
UPDATE "Review"
SET "mediaReminderSentAt" = CURRENT_TIMESTAMP
WHERE "mediaUrls" = '[]';

UPDATE "Review"
SET "photoDiscountReminderSentAt" = CURRENT_TIMESTAMP
WHERE "mediaUrls" <> '[]';

UPDATE "ReviewRequest"
SET "reminderSentAt" = CURRENT_TIMESTAMP
WHERE "status" = 'SENT';
