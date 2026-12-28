import db from "./db.server";
import { createHmac, timingSafeEqual } from "node:crypto";

export const EMAIL_TEMPLATE_KEYS = [
  "request",
  "requestReminder",
  "photoRequestReminder",
  "photoDiscountReminder",
  "productReviewThankyou",
  "storeReviewThankyou",
  "reviewReply",
] as const;

export const EMAIL_TEMPLATE_DEFAULTS = {
  requestSubject: "How are you enjoying {{ product_title }}?",
  requestHeading: "How was your purchase?",
  requestMessage: "We hope you’re enjoying {{ product_title }}. Would you take a moment to share your rating and review?",
  requestButton: "Rate and review",
  requestReminderSubject: "A quick reminder to review {{ product_title }}",
  requestReminderHeading: "Your review is still welcome",
  requestReminderMessage: "Hi {{ customer_name }}, if you have a moment, please share your experience with {{ product_title }}.",
  requestReminderButton: "Write a review",
  photoRequestReminderSubject: "Add a photo to your review of {{ product_title }}",
  photoRequestReminderHeading: "Show your product in action",
  photoRequestReminderMessage: "Hi {{ customer_name }}, add a photo or video to your review of {{ product_title }} to help other shoppers.",
  photoRequestReminderButton: "Add media to my review",
  photoDiscountReminderSubject: "Your photo review reward is waiting",
  photoDiscountReminderHeading: "Thanks for sharing a photo",
  photoDiscountReminderMessage: "Hi {{ customer_name }}, your discount for adding a photo to your review is ready to use.",
  photoDiscountReminderButton: "Shop now",
  productReviewThankyouSubject: "We received your review for {{ product_title }}",
  productReviewThankyouHeading: "Thanks for sharing your experience",
  productReviewThankyouMessage: "Hi {{ customer_name }}, we received your review for {{ product_title }}. It will appear on the store after the merchant approves it.",
  productReviewThankyouButton: "Continue shopping",
  storeReviewThankyouSubject: "Thanks for reviewing our store",
  storeReviewThankyouHeading: "Thank you for your feedback",
  storeReviewThankyouMessage: "Hi {{ customer_name }}, we received your review of our store. Thank you for helping us improve.",
  storeReviewThankyouButton: "Visit our store",
  reviewReplySubject: "The store replied to your review",
  reviewReplyHeading: "There’s a reply to your review",
  reviewReplyMessage: "Hi {{ customer_name }}, the store replied to your review about {{ product_title }}: {{ reply }}",
  reviewReplyButton: "View your review",
  storeReviewFallback: true,
  smartStyling: true,
  smartEmailTemplate: true,
  brandLogoUrl: "",
  reviewRequestEmail: true,
  reviewConfirmation: true,
  replyNotification: true,
  requestReminder: false,
  mediaReminder: false,
  photoReviewDiscountReminder: false,
  storeReviewConfirmation: false,
  qaNotification: true,
  couponEmail: false,
  couponReminder: false,
  referralEmail: false,
  referralReminder: false,
};

type Widen<T> = T extends boolean ? boolean : T extends string ? string : T;
export type EmailTemplateSettings = {
  [Key in keyof typeof EMAIL_TEMPLATE_DEFAULTS]: Widen<(typeof EMAIL_TEMPLATE_DEFAULTS)[Key]>;
};

export async function getEmailTemplateSettings(shop: string): Promise<EmailTemplateSettings> {
  const row = await db.widgetCustomization.findUnique({
    where: { shop_widgetType: { shop, widgetType: "emailTemplates" } },
    select: { settings: true },
  });
  if (!row?.settings) return { ...EMAIL_TEMPLATE_DEFAULTS };
  try {
    return { ...EMAIL_TEMPLATE_DEFAULTS, ...JSON.parse(row.settings) };
  } catch {
    return { ...EMAIL_TEMPLATE_DEFAULTS };
  }
}

export function escapeEmailHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]!);
}

export function fillEmailTokens(template: string, values: Record<string, string>) {
  return template.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_match, key: string) => values[key] || "");
}

export function createReviewMediaToken(reviewId: string, expiresAt: Date) {
  const secret = process.env.SHOPIFY_API_SECRET;
  if (!secret) throw new Error("SHOPIFY_API_SECRET is required to create secure media links.");
  const payload = Buffer.from(JSON.stringify({ reviewId, expiresAt: expiresAt.getTime() })).toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function verifyReviewMediaToken(token: unknown) {
  if (typeof token !== "string" || token.length > 1024) return null;
  const [payload, signature, extra] = token.split(".");
  const secret = process.env.SHOPIFY_API_SECRET;
  if (!payload || !signature || extra || !secret) return null;
  const expected = createHmac("sha256", secret).update(payload).digest();
  let provided: Buffer;
  try { provided = Buffer.from(signature, "base64url"); } catch { return null; }
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { reviewId?: unknown; expiresAt?: unknown };
    if (typeof decoded.reviewId !== "string" || typeof decoded.expiresAt !== "number" || decoded.expiresAt < Date.now()) return null;
    return decoded.reviewId;
  } catch { return null; }
}

export async function sendConfiguredEmail(input: {
  shop: string;
  to: string;
  subject: string;
  heading: string;
  message: string;
  buttonLabel?: string;
  buttonUrl?: string;
  styled?: boolean;
  idempotencyKey?: string;
}) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.REVIEW_REQUEST_FROM_EMAIL?.trim();
  if (!apiKey || !from) return false;
  const [brandRow, templateRow] = await Promise.all([
    db.widgetCustomization.findUnique({ where: { shop_widgetType: { shop: input.shop, widgetType: "branding" } }, select: { settings: true } }),
    db.widgetCustomization.findUnique({ where: { shop_widgetType: { shop: input.shop, widgetType: "emailTemplates" } }, select: { settings: true } }),
  ]);
  let brand: { primaryColor?: string; storeHomeUrl?: string } = {};
  let emailStyle: { brandLogoUrl?: string } = {};
  try { if (brandRow?.settings) brand = JSON.parse(brandRow.settings); } catch { /* use defaults */ }
  try { if (templateRow?.settings) emailStyle = JSON.parse(templateRow.settings); } catch { /* use defaults */ }
  const primaryColor = /^#[0-9a-f]{6}$/i.test(brand.primaryColor || "") ? brand.primaryColor! : "#108474";
  let buttonUrl = input.buttonUrl;
  if (buttonUrl && brand.storeHomeUrl) {
    try {
      const target = new URL(buttonUrl);
      if (target.pathname === "/" && target.hostname.endsWith("myshopify.com")) buttonUrl = brand.storeHomeUrl;
    } catch { /* retain supplied destination */ }
  }
  let logo = "";
  try {
    const url = new URL(emailStyle.brandLogoUrl || "");
    if (url.protocol === "https:") logo = `<img src="${escapeEmailHtml(url.toString())}" alt="Store logo" style="max-width:180px;max-height:64px;object-fit:contain;margin:0 0 20px">`;
  } catch { /* optional logo */ }
  const safeHeading = escapeEmailHtml(input.heading);
  const safeMessage = escapeEmailHtml(input.message).replace(/\n/g, "<br>");
  const button = input.buttonLabel && buttonUrl
    ? `<p${input.styled === false ? "" : ' style="margin:28px 0"'}><a href="${escapeEmailHtml(buttonUrl)}"${input.styled === false ? "" : ` style="background:${primaryColor};color:#fff;text-decoration:none;padding:13px 22px;border-radius:6px;display:inline-block"`}>${escapeEmailHtml(input.buttonLabel)}</a></p>`
    : "";
  const html = input.styled === false
    ? `${logo}<h1>${safeHeading}</h1><p>${safeMessage}</p>${button}<p>Thanks,<br>KR Reviews</p>`
    : `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#202223;line-height:1.6">${logo}<h1 style="font-size:24px">${safeHeading}</h1><p>${safeMessage}</p>${button}<p>Thanks,<br>KR Reviews</p></div>`;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}),
    },
    body: JSON.stringify({
      from,
      to: [input.to],
      subject: input.subject,
      html,
    }),
  });
  if (!response.ok) {
    console.error("Resend rejected a KR Reviews email.", response.status, (await response.text()).slice(0, 500));
    return false;
  }
  return true;
}
