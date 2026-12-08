import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import db from "../db.server";

const MAX_BATCH_SIZE = 25;

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]!);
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
          productHandle: { not: null },
        },
        orderBy: { scheduledAt: "asc" },
        take: MAX_BATCH_SIZE,
      })
    : [];
  let sent = 0;
  let failed = 0;

  for (const item of due) {
    const productUrl = `https://${item.shop}/products/${encodeURIComponent(item.productHandle!)}?kr_review=1`;
    const safeName = escapeHtml(item.customerName || "there");
    const safeProduct = escapeHtml(item.productTitle);
    let response: Response;
    try {
      response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `review-request-${item.id}`,
        },
        body: JSON.stringify({
          from,
          to: [item.customerEmail],
          subject: `How are you enjoying ${item.productTitle}?`,
          html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#202223;line-height:1.6"><p>Hi ${safeName},</p><h1 style="font-size:24px">How was your purchase?</h1><p>We hope you’re enjoying <strong>${safeProduct}</strong>. Would you take a moment to share your rating and review?</p><p style="margin:28px 0"><a href="${productUrl}" style="background:#008060;color:#fff;text-decoration:none;padding:13px 22px;border-radius:6px;display:inline-block">Rate and review</a></p><p>Thanks for shopping with us.</p></div>`,
        }),
      });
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

    if (response.ok) {
      await db.reviewRequest.update({
        where: { id: item.id },
        data: { status: "SENT", sentAt: new Date() },
      });
      sent++;
    } else {
      const body = (await response.text()).slice(0, 500);
      console.error("Resend rejected a review request email.", response.status, body);
      await db.reviewRequest.update({
        where: { id: item.id },
        data: { status: "FAILED", lastError: body || `Resend returned HTTP ${response.status}.` },
      });
      failed++;
    }
  }

  return Response.json({ processed: due.length, sent, failed });
}

export async function loader({ request }: LoaderFunctionArgs) {
  return dispatchReviewRequests(request);
}

export async function action({ request }: ActionFunctionArgs) {
  return dispatchReviewRequests(request);
}
