import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

type FulfilledOrderPayload = {
  id?: string | number;
  contact_email?: string;
  email?: string;
  customer?: {
    id?: string | number;
    first_name?: string;
    last_name?: string;
  } | null;
  source_name?: string;
  shipping_address?: { country_code?: string | null } | null;
  line_items?: Array<{
    product_id?: string | number | null;
    title?: string;
  }>;
};

function getPositiveId(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const id = String(value);
  return /^\d{1,20}$/.test(id) ? id : null;
}

export async function action({ request }: ActionFunctionArgs) {
  const { shop, payload, admin } = await authenticate.webhook(request);
  const order = payload as FulfilledOrderPayload;
  const orderId = getPositiveId(order.id);
  const email = (order.contact_email || order.email || "").trim().toLowerCase();

  if (!orderId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.warn("Fulfilled order lacked an order ID or usable contact email.", { shop });
    return new Response();
  }

  const [requestSettings, scheduleRow] = await Promise.all([
    db.reviewRequestSettings.findUnique({ where: { shop } }),
    db.widgetCustomization.findUnique({
      where: { shop_widgetType: { shop, widgetType: "reviewRequestSchedule" } },
      select: { settings: true },
    }),
  ]);
  // Require explicit merchant opt-in; an absent settings row is disabled.
  if (!requestSettings?.enabled) return new Response();

  const items = new Map<string, string>();
  for (const item of order.line_items ?? []) {
    const productId = getPositiveId(item.product_id);
    if (productId) items.set(productId, item.title?.trim() || "Your purchase");
  }
  if (!items.size) return new Response();

  const productHandles = new Map<string, string>();
  if (admin) {
    await Promise.all([...items.keys()].map(async (productId) => {
      try {
        const response = await admin.graphql(
          `#graphql
            query ReviewRequestProduct($id: ID!) {
              product(id: $id) { handle }
            }
          `,
          { variables: { id: `gid://shopify/Product/${productId}` } },
        );
        if (response.ok) {
          const result = (await response.json()) as {
            data?: { product?: { handle?: string } | null };
          };
          const handle = result.data?.product?.handle;
          if (handle) productHandles.set(productId, handle);
        }
      } catch (error) {
        console.error("Could not look up product handle for review request.", error);
      }
    }));
  }

  const customerName = [order.customer?.first_name, order.customer?.last_name]
    .filter(Boolean)
    .join(" ") || null;
  const envDelayMinutes = process.env.REVIEW_REQUEST_DELAY_MINUTES
    ? Number(process.env.REVIEW_REQUEST_DELAY_MINUTES)
    : Number(process.env.REVIEW_REQUEST_DELAY_DAYS ?? "7") * 24 * 60;
  let schedule = {
    domesticCountryCode: "US",
    domesticDelayDays: Math.ceil((requestSettings?.delayMinutes ?? envDelayMinutes) / 1440),
    internationalDelayDays: Math.ceil((requestSettings?.delayMinutes ?? envDelayMinutes) / 1440),
    posDelayDays: Math.ceil((requestSettings?.delayMinutes ?? envDelayMinutes) / 1440),
  };
  try {
    schedule = { ...schedule, ...(scheduleRow?.settings ? JSON.parse(scheduleRow.settings) : {}) };
  } catch { /* use the current shared delay when a stored schedule is invalid */ }
  const isPos = /pos/i.test(order.source_name || "");
  const countryCode = order.shipping_address?.country_code?.toUpperCase();
  const selectedDelayDays = isPos
    ? schedule.posDelayDays
    : countryCode && countryCode !== schedule.domesticCountryCode
      ? schedule.internationalDelayDays
      : schedule.domesticDelayDays;
  const configuredDelayMinutes = Number(selectedDelayDays) * 1440;
  const delayMinutes = Number.isFinite(configuredDelayMinutes)
    ? Math.min(60 * 24 * 60, Math.max(24 * 60, Math.floor(configuredDelayMinutes)))
    : 7 * 24 * 60;
  const scheduledAt = new Date(Date.now() + delayMinutes * 60 * 1000);

  await Promise.all([...items].map(([productId, productTitle]) =>
    db.reviewRequest.upsert({
      where: { shop_orderId_productId: { shop, orderId, productId } },
      create: {
        shop,
        orderId,
        customerId: getPositiveId(order.customer?.id),
        customerEmail: email,
        customerName,
        productId,
        productTitle,
        productHandle: productHandles.get(productId) ?? null,
        status: productHandles.has(productId) ? "QUEUED" : "FAILED",
        lastError: productHandles.has(productId) ? null : "Could not resolve the product page URL.",
        scheduledAt,
      },
      update: {},
    }),
  ));

  return new Response();
}
