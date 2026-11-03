import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

export async function getReviewRequestReadiness() {
  const envDelay = Number(process.env.REVIEW_REQUEST_DELAY_DAYS ?? "7");
  const defaultDelayDays = Number.isInteger(envDelay)
    ? Math.min(60, Math.max(1, envDelay))
    : 7;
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
    cronSecretConfigured: Boolean(
      process.env.CRON_SECRET?.trim() ||
        process.env.REVIEW_REQUEST_CRON_SECRET?.trim(),
    ),
    defaultDelayDays,
  };
}
