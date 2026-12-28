import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { createReviewMediaToken, fillEmailTokens, getEmailTemplateSettings, sendConfiguredEmail } from "../email-templates.server";

const MAX_BATCH_SIZE = 25;

async function dispatchReminderEmails(now: Date) {
  const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
  let sent = 0;
  let failed = 0;

  const reviewRequests = await db.reviewRequest.findMany({
    where: { status: "SENT", sentAt: { lte: threeDaysAgo }, reminderSentAt: null },
    orderBy: { sentAt: "asc" },
    take: MAX_BATCH_SIZE,
  });
  for (const item of reviewRequests) {
    try {
      const emailSettings = await getEmailTemplateSettings(item.shop);
      if (!emailSettings.requestReminder) continue;
      const reviewExists = await db.review.findFirst({
        where: { shop: item.shop, productId: item.productId, reviewerEmail: { equals: item.customerEmail, mode: "insensitive" }, reviewType: "PRODUCT" },
        select: { id: true },
      });
      if (reviewExists) {
        await db.reviewRequest.update({ where: { id: item.id }, data: { reminderSentAt: now } });
        continue;
      }
      if (!item.productHandle) {
        await db.reviewRequest.update({ where: { id: item.id }, data: { reminderSentAt: now } });
        continue;
      }
      const accepted = await sendConfiguredEmail({
        shop: item.shop,
        to: item.customerEmail,
        subject: fillEmailTokens(emailSettings.requestReminderSubject, { customer_name: item.customerName || "there", product_title: item.productTitle }),
        heading: fillEmailTokens(emailSettings.requestReminderHeading, { customer_name: item.customerName || "there", product_title: item.productTitle }),
        message: fillEmailTokens(emailSettings.requestReminderMessage, { customer_name: item.customerName || "there", product_title: item.productTitle }),
        buttonLabel: emailSettings.requestReminderButton,
        buttonUrl: `https://${item.shop}/products/${encodeURIComponent(item.productHandle || "")}?kr_review=1`,
        styled: emailSettings.smartStyling && emailSettings.smartEmailTemplate,
        idempotencyKey: `review-request-reminder-${item.id}`,
      });
      if (!accepted) throw new Error("Resend did not accept the review request reminder.");
      await db.reviewRequest.update({ where: { id: item.id }, data: { reminderSentAt: now } });
      sent++;
    } catch (error) {
      failed++;
      console.error("Review request reminder failed.", { requestId: item.id, error });
    }
  }

  const mediaReviews = await db.review.findMany({
    where: { reviewType: "PRODUCT", reviewerEmail: { not: null }, productHandle: { not: null }, mediaUrls: "[]", mediaReminderSentAt: null, createdAt: { lte: oneDayAgo }, status: { in: ["PENDING", "APPROVED"] } },
    orderBy: { createdAt: "asc" },
    take: MAX_BATCH_SIZE,
  });
  for (const review of mediaReviews) {
    try {
      const emailSettings = await getEmailTemplateSettings(review.shop);
      if (!emailSettings.mediaReminder || !review.reviewerEmail || !review.productHandle) continue;
      const token = createReviewMediaToken(review.id, new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000));
      const addMediaUrl = `https://${review.shop}/products/${encodeURIComponent(review.productHandle)}?kr_review_media=${encodeURIComponent(token)}`;
      const accepted = await sendConfiguredEmail({
        shop: review.shop,
        to: review.reviewerEmail,
        subject: fillEmailTokens(emailSettings.photoRequestReminderSubject, { customer_name: review.reviewerName, product_title: review.productTitle || "your product" }),
        heading: fillEmailTokens(emailSettings.photoRequestReminderHeading, { customer_name: review.reviewerName, product_title: review.productTitle || "your product" }),
        message: fillEmailTokens(emailSettings.photoRequestReminderMessage, { customer_name: review.reviewerName, product_title: review.productTitle || "your product" }),
        buttonLabel: emailSettings.photoRequestReminderButton,
        buttonUrl: addMediaUrl,
        styled: emailSettings.smartStyling && emailSettings.smartEmailTemplate,
        idempotencyKey: `photo-review-reminder-${review.id}`,
      });
      if (!accepted) throw new Error("Resend did not accept the photo request reminder.");
      await db.review.update({ where: { id: review.id }, data: { mediaReminderSentAt: now } });
      sent++;
    } catch (error) {
      failed++;
      console.error("Photo request reminder failed.", { reviewId: review.id, error });
    }
  }

  const photoReviews = await db.review.findMany({
    where: { reviewType: "PRODUCT", reviewerEmail: { not: null }, mediaUrls: { not: "[]" }, rewardCode: { not: null }, photoDiscountReminderSentAt: null, createdAt: { lte: oneDayAgo }, status: { in: ["PENDING", "APPROVED"] } },
    orderBy: { createdAt: "asc" },
    take: MAX_BATCH_SIZE,
  });
  for (const review of photoReviews) {
    try {
      const emailSettings = await getEmailTemplateSettings(review.shop);
      if (!emailSettings.photoReviewDiscountReminder || !review.reviewerEmail) continue;
      if (!review.rewardCode) continue;
      const discountUrl = `https://${review.shop}/discount/${encodeURIComponent(review.rewardCode)}?redirect=/`;
      const accepted = await sendConfiguredEmail({
        shop: review.shop,
        to: review.reviewerEmail,
        subject: fillEmailTokens(emailSettings.photoDiscountReminderSubject, { customer_name: review.reviewerName, product_title: review.productTitle || "your product" }),
        heading: fillEmailTokens(emailSettings.photoDiscountReminderHeading, { customer_name: review.reviewerName, product_title: review.productTitle || "your product" }),
        message: fillEmailTokens(emailSettings.photoDiscountReminderMessage, { customer_name: review.reviewerName, product_title: review.productTitle || "your product" }),
        buttonLabel: emailSettings.photoDiscountReminderButton,
        buttonUrl: discountUrl,
        styled: emailSettings.smartStyling && emailSettings.smartEmailTemplate,
        idempotencyKey: `photo-review-discount-reminder-${review.id}`,
      });
      if (!accepted) throw new Error("Resend did not accept the photo review discount reminder.");
      await db.review.update({ where: { id: review.id }, data: { photoDiscountReminderSentAt: now } });
      sent++;
    } catch (error) {
      failed++;
      console.error("Photo review discount reminder failed.", { reviewId: review.id, error });
    }
  }
  return { sent, failed };
}

async function dispatchReviewRequests(request: Request) {
  if (request.method !== "POST" && request.method !== "GET") {
    return Response.json({ error: "Method not allowed." }, { status: 405 });
  }

  const secret =
    process.env.CRON_SECRET || process.env.REVIEW_REQUEST_CRON_SECRET;
  const authorization = request.headers.get("Authorization");
  if (!secret || authorization !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.REVIEW_REQUEST_FROM_EMAIL;
  if (!apiKey || !from) {
    return Response.json(
      { error: "RESEND_API_KEY and REVIEW_REQUEST_FROM_EMAIL must be configured." },
      { status: 503 },
    );
  }

  const now = new Date();
  const enabledShops = await db.reviewRequestSettings.findMany({
    where: { enabled: true },
    select: { shop: true },
  });
  const due = enabledShops.length
    ? await db.reviewRequest.findMany({
        where: {
          shop: { in: enabledShops.map((settings) => settings.shop) },
          status: "QUEUED",
          scheduledAt: { lte: now },
        },
        orderBy: { scheduledAt: "asc" },
        take: MAX_BATCH_SIZE,
      })
    : [];
  let sent = 0;
  let failed = 0;

  for (const item of due) {
    const emailSettings = await getEmailTemplateSettings(item.shop);
    if (!emailSettings.reviewRequestEmail) continue;
    const productUrl = item.productHandle
      ? `https://${item.shop}/products/${encodeURIComponent(item.productHandle)}?kr_review=1`
      : emailSettings.storeReviewFallback ? `https://${item.shop}` : null;
    if (!productUrl) {
      await db.reviewRequest.update({ where: { id: item.id }, data: { status: "FAILED", lastError: "Product link is unavailable and store review fallback is disabled." } });
      failed++;
      continue;
    }
    try {
      const accepted = await sendConfiguredEmail({
        shop: item.shop,
        to: item.customerEmail,
        subject: fillEmailTokens(emailSettings.requestSubject, { customer_name: item.customerName || "there", product_title: item.productTitle }),
        heading: emailSettings.requestHeading,
        message: fillEmailTokens(emailSettings.requestMessage, { customer_name: item.customerName || "there", product_title: item.productTitle }),
        buttonLabel: emailSettings.requestButton,
        buttonUrl: productUrl,
        styled: emailSettings.smartStyling && emailSettings.smartEmailTemplate,
        idempotencyKey: `review-request-${item.id}`,
      });
      if (!accepted) throw new Error("Resend is not configured or did not accept the message.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Network error.";
      await db.reviewRequest.update({
        where: { id: item.id },
        data: { status: "FAILED", lastError: message.slice(0, 500) },
      });
      console.error("Resend delivery failed before returning a response.", error);
      failed++;
      continue;
    }
    await db.reviewRequest.update({ where: { id: item.id }, data: { status: "SENT", sentAt: new Date() } });
    sent++;
  }

  const reminders = await dispatchReminderEmails(now);
  return Response.json({ processed: due.length, sent, failed, reminders });
}

export async function loader({ request }: LoaderFunctionArgs) {
  return dispatchReviewRequests(request);
}

export async function action({ request }: ActionFunctionArgs) {
  return dispatchReviewRequests(request);
}
