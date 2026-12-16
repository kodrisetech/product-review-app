import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

export async function getReviewRequestReadiness() {
  const envDelayMinutes = process.env.REVIEW_REQUEST_DELAY_MINUTES
    ? Number(process.env.REVIEW_REQUEST_DELAY_MINUTES)
    : Number(process.env.REVIEW_REQUEST_DELAY_DAYS ?? "7") * 24 * 60;
  const defaultDelayMinutes = Number.isInteger(envDelayMinutes)
    ? Math.min(60 * 24 * 60, Math.max(24 * 60, envDelayMinutes))
    : 7 * 24 * 60;
  const webhookEnv = process.env.SHOPIFY_FULFILLMENT_WEBHOOK_ENABLED?.trim().toLowerCase();
  let fulfillmentWebhookEnabled = webhookEnv === "true";
  if (!webhookEnv) {
    try {
      const appConfig = await readFile(resolve(process.cwd(), "shopify.app.toml"), "utf8");
      const topicLists = appConfig.match(/topics\s*=\s*\[[^\]]*\]/g) ?? [];
      fulfillmentWebhookEnabled = topicLists.some((topics) => topics.includes("orders/fulfilled"));
    } catch {
      // Keep the setup page useful when config files aren't included in a deployment.
    }
  }

  return {
    fulfillmentWebhookEnabled,
    resendApiKeyConfigured: Boolean(process.env.RESEND_API_KEY?.trim()),
    senderAddressConfigured: Boolean(process.env.REVIEW_REQUEST_FROM_EMAIL?.trim()),
    // Vercel Cron only sends CRON_SECRET as its Authorization bearer token.
    // The alternate variable is reserved for manual scheduler callers.
    cronSecretConfigured: Boolean(process.env.CRON_SECRET?.trim()),
    defaultDelayMinutes,
  };
}
