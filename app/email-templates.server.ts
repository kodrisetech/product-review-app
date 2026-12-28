import db from "./db.server";

export const EMAIL_TEMPLATE_DEFAULTS = {
  requestSubject: "How are you enjoying {{ product_title }}?",
  requestHeading: "How was your purchase?",
  requestMessage: "We hope you’re enjoying {{ product_title }}. Would you take a moment to share your rating and review?",
  requestButton: "Rate and review",
  storeReviewFallback: true,
  smartStyling: true,
  smartEmailTemplate: true,
  reviewConfirmation: true,
  replyNotification: true,
  mediaReminder: false,
  qaNotification: true,
  couponEmail: false,
  couponReminder: false,
  referralEmail: false,
  referralReminder: false,
};

export type EmailTemplateSettings = typeof EMAIL_TEMPLATE_DEFAULTS;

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
  return template.replace(/\{\{\s*(customer_name|product_title)\s*\}\}/g, (_match, key: string) => values[key] || "");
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
  const safeHeading = escapeEmailHtml(input.heading);
  const safeMessage = escapeEmailHtml(input.message).replace(/\n/g, "<br>");
  const button = input.buttonLabel && input.buttonUrl
    ? `<p${input.styled === false ? "" : ' style="margin:28px 0"'}><a href="${escapeEmailHtml(input.buttonUrl)}"${input.styled === false ? "" : ' style="background:#008060;color:#fff;text-decoration:none;padding:13px 22px;border-radius:6px;display:inline-block"'}>${escapeEmailHtml(input.buttonLabel)}</a></p>`
    : "";
  const html = input.styled === false
    ? `<h1>${safeHeading}</h1><p>${safeMessage}</p>${button}<p>Thanks,<br>KR Reviews</p>`
    : `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#202223;line-height:1.6"><h1 style="font-size:24px">${safeHeading}</h1><p>${safeMessage}</p>${button}<p>Thanks,<br>KR Reviews</p></div>`;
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
