import db from "./db.server";
import { randomBytes } from "node:crypto";

export type ShopperRewardSettings = {
  enabled: boolean;
  discountType: "PERCENTAGE" | "FIXED_AMOUNT";
  discountValue: number;
  minimumOrderAmount: number;
  expiresAfterDays: number;
  code: string;
  message: string;
};

export const DEFAULT_REWARD_SETTINGS: ShopperRewardSettings = {
  enabled: false,
  discountType: "PERCENTAGE",
  discountValue: 10,
  minimumOrderAmount: 0,
  expiresAfterDays: 30,
  code: "KRPHOTO",
  message: "Thanks for sharing a photo or video! Here is a discount for your next order.",
};

export function parseRewardSettings(value: string | undefined | null): ShopperRewardSettings {
  try {
    const parsed = JSON.parse(value || "{}") as Partial<ShopperRewardSettings>;
    return {
      enabled: parsed.enabled === true,
      discountType: parsed.discountType === "FIXED_AMOUNT" ? "FIXED_AMOUNT" : "PERCENTAGE",
      discountValue: Number.isFinite(Number(parsed.discountValue)) && Number(parsed.discountValue) > 0
        ? Math.min(Number(parsed.discountValue), parsed.discountType === "FIXED_AMOUNT" ? 100000 : 100)
        : DEFAULT_REWARD_SETTINGS.discountValue,
      minimumOrderAmount: Number.isFinite(Number(parsed.minimumOrderAmount)) && Number(parsed.minimumOrderAmount) >= 0
        ? Math.min(Number(parsed.minimumOrderAmount), 100000)
        : 0,
      expiresAfterDays: Number.isInteger(Number(parsed.expiresAfterDays)) && Number(parsed.expiresAfterDays) > 0
        ? Math.min(Number(parsed.expiresAfterDays), 365)
        : DEFAULT_REWARD_SETTINGS.expiresAfterDays,
      code:
        typeof parsed.code === "string" &&
        /^[a-z\d_-]{1,20}$/i.test(parsed.code)
          ? parsed.code.toUpperCase()
          : DEFAULT_REWARD_SETTINGS.code,
      message:
        typeof parsed.message === "string" ? parsed.message.slice(0, 180) : "",
    };
  } catch {
    return DEFAULT_REWARD_SETTINGS;
  }
}

export async function loadRewardSettings(
  shop: string,
  widgetType: "coupon" | "referral",
) {
  if (!db.widgetCustomization?.findUnique) return DEFAULT_REWARD_SETTINGS;
  const row = await db.widgetCustomization.findUnique({
    where: { shop_widgetType: { shop, widgetType } },
  });
  return parseRewardSettings(row?.settings);
}

export async function saveRewardSettings(
  shop: string,
  widgetType: "coupon" | "referral",
  formData: FormData,
) {
  const rawCode = String(formData.get("code") || "").trim();
  const code = rawCode.toUpperCase();
  const discountType = formData.get("discountType") === "FIXED_AMOUNT" ? "FIXED_AMOUNT" : "PERCENTAGE";
  const discountValue = Number(formData.get("discountValue"));
  const minimumOrderAmount = Number(formData.get("minimumOrderAmount") || 0);
  const expiresAfterDays = Number(formData.get("expiresAfterDays") || 30);
  const message = String(formData.get("message") || "")
    .trim()
    .slice(0, 180);
  const enabled = formData.get("enabled") === "on";
  if (widgetType === "referral") {
    if (enabled && !/^[A-Z\d_-]{1,50}$/.test(code)) return { error: "Enter a valid Shopify discount code (letters, numbers, _ or -)." };
    if (!db.widgetCustomization?.upsert) return { error: "Shopper rewards storage is unavailable. Restart the app after generating the Prisma client." };
    await db.widgetCustomization.upsert({
      where: { shop_widgetType: { shop, widgetType } },
      create: { shop, widgetType, settings: JSON.stringify({ enabled, code, message }) },
      update: { settings: JSON.stringify({ enabled, code, message }), updatedAt: new Date() },
    });
    return { success: "Referral offer settings saved." };
  }
  if (enabled && !/^[A-Z\d_-]{1,20}$/.test(code)) {
    return { error: "Use a coupon prefix with 1–20 letters, numbers, underscores, or hyphens." };
  }
  if (!Number.isFinite(discountValue) || discountValue <= 0 || (discountType === "PERCENTAGE" && discountValue > 100)) {
    return { error: discountType === "PERCENTAGE" ? "Enter a percentage from 1 to 100." : "Enter a discount amount greater than zero." };
  }
  if (!Number.isFinite(minimumOrderAmount) || minimumOrderAmount < 0 || !Number.isInteger(expiresAfterDays) || expiresAfterDays < 1 || expiresAfterDays > 365) {
    return { error: "Enter a valid minimum order amount and an expiry from 1 to 365 days." };
  }
  if (!db.widgetCustomization?.upsert) {
    return {
      error:
        "Shopper rewards storage is unavailable. Restart the app after generating the Prisma client.",
    };
  }
  const settings = JSON.stringify({ enabled, discountType, discountValue, minimumOrderAmount, expiresAfterDays, code, message });
  await db.widgetCustomization.upsert({
    where: { shop_widgetType: { shop, widgetType } },
    create: { shop, widgetType, settings },
    update: { settings, updatedAt: new Date() },
  });
  return {
    success: `${widgetType === "coupon" ? "Review coupon" : "Referral offer"} settings saved.`,
  };
}

const CREATE_DISCOUNT_MUTATION = `#graphql
  mutation CreateKrReviewReward($basicCodeDiscount: DiscountCodeBasicInput!) {
    discountCodeBasicCreate(basicCodeDiscount: $basicCodeDiscount) {
      codeDiscountNode { id }
      userErrors { field message }
    }
  }
`;

export async function createMediaReviewDiscount(
  admin: { graphql: (query: string, options: { variables: Record<string, unknown> }) => Promise<Response> },
  settings: ShopperRewardSettings,
  reviewId: string,
) {
  const suffix = randomBytes(5).toString("hex").toUpperCase();
  const code = `${settings.code}-${suffix}`.slice(0, 50);
  const endsAt = new Date(Date.now() + settings.expiresAfterDays * 24 * 60 * 60 * 1000).toISOString();
  const value = settings.discountType === "PERCENTAGE"
    ? { percentage: settings.discountValue / 100 }
    : { discountAmount: { amount: settings.discountValue.toFixed(2), appliesOnEachItem: false } };
  const minimumRequirement = settings.minimumOrderAmount > 0
    ? { subtotal: { greaterThanOrEqualToSubtotal: settings.minimumOrderAmount.toFixed(2) } }
    : undefined;
  const response = await admin.graphql(CREATE_DISCOUNT_MUTATION, {
    variables: {
      basicCodeDiscount: {
        title: `KR photo review reward ${reviewId.slice(-8)}`,
        code,
        startsAt: new Date().toISOString(),
        endsAt,
        appliesOncePerCustomer: true,
        usageLimit: 1,
        context: { all: "ALL" },
        customerGets: { value, items: { all: true } },
        ...(minimumRequirement ? { minimumRequirement } : {}),
      },
    },
  });
  const payload = await response.json() as {
    errors?: Array<{ message?: string }>;
    data?: { discountCodeBasicCreate?: { codeDiscountNode?: { id?: string } | null; userErrors?: Array<{ message?: string }> } };
  };
  const result = payload.data?.discountCodeBasicCreate;
  const errors = [...(payload.errors || []), ...(result?.userErrors || [])];
  if (!response.ok || errors.length || !result?.codeDiscountNode?.id) {
    throw new Error(errors.map((error) => error.message || "Shopify discount creation failed.").join("; ") || "Shopify did not create the discount code.");
  }
  return code;
}
