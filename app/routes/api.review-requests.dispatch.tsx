import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { fillEmailTokens, getEmailTemplateSettings, sendConfiguredEmail } from "../email-templates.server";

const MAX_BATCH_SIZE = 25;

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

  return Response.json({ processed: due.length, sent, failed });
}

export async function loader({ request }: LoaderFunctionArgs) {
  return dispatchReviewRequests(request);
}

export async function action({ request }: ActionFunctionArgs) {
  return dispatchReviewRequests(request);
}
