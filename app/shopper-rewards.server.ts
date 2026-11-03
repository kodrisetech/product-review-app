import db from "./db.server";

export type ShopperRewardSettings = {
  enabled: boolean;
  code: string;
  message: string;
};

export const DEFAULT_REWARD_SETTINGS: ShopperRewardSettings = {
  enabled: false,
  code: "",
  message: "",
};

export function parseRewardSettings(value: string | undefined | null) {
  try {
    const parsed = JSON.parse(value || "{}") as Partial<ShopperRewardSettings>;
    return {
      enabled: parsed.enabled === true,
      code:
        typeof parsed.code === "string" &&
        /^[a-z\d_-]{1,50}$/i.test(parsed.code)
          ? parsed.code.toUpperCase()
          : "",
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
  const message = String(formData.get("message") || "")
    .trim()
    .slice(0, 180);
  const enabled = formData.get("enabled") === "on";
  if (enabled && !/^[A-Z\d_-]{1,50}$/.test(code)) {
    return {
      error: "Enter a valid Shopify discount code (letters, numbers, _ or -).",
    };
  }
  if (!db.widgetCustomization?.upsert) {
    return {
      error:
        "Shopper rewards storage is unavailable. Restart the app after generating the Prisma client.",
    };
  }
  const settings = JSON.stringify({ enabled, code, message });
  await db.widgetCustomization.upsert({
    where: { shop_widgetType: { shop, widgetType } },
    create: { shop, widgetType, settings },
    update: { settings, updatedAt: new Date() },
  });
  return {
    success: `${widgetType === "coupon" ? "Review coupon" : "Referral offer"} settings saved.`,
  };
}
