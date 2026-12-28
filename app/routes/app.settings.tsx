import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import {
  Form,
  Link,
  redirect,
  useActionData,
  useLoaderData,
  useNavigate,
  useNavigation,
} from "react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { createHash, randomBytes } from "node:crypto";
import { apiKey, authenticate } from "../shopify.server";
import { previewAssets } from "../review-preview.server";
import { ReviewPreview } from "../ReviewPreview";
import db from "../db.server";
import { EMAIL_TEMPLATE_DEFAULTS, EMAIL_TEMPLATE_KEYS } from "../email-templates.server";
import {
  loadRewardSettings,
  saveRewardSettings,
} from "../shopper-rewards.server";

const IMPORT_LIMIT = 500;
const DEFAULT_WIDGET_SETTINGS = {
  layout: "STANDARD",
  accentColor: "#008060",
  starColor: "#F5A623",
  textColor: "#202223",
  cardColor: "#FFFFFF",
  heading: "Customer reviews",
  intro: "Your feedback helps other shoppers make the right choice.",
  formHeading: "Share your experience",
  submitLabel: "Submit review",
};
const DEFAULT_APPEARANCES = {
  badge: {
    starColor: "#108474",
    textColor: "#303336",
    fontSize: 14,
    usePrimaryStarColor: true,
    productEnabled: true,
    collectionEnabled: true,
    textDisplay: "stars-and-text",
    noReviewsText: "No reviews",
    reviewText: "{{ n }} review/reviews",
    showWhenNoReviews: true,
    starCount: 5,
    customCss: "",
  },
  cards: {
    heading: "What customers are saying",
    starColor: "#F5A623",
    textColor: "#202223",
    cardColor: "#FFFFFF",
    columns: 3,
    navigation: "arrows",
  },
  testimonials: {
    heading: "Loved by our customers",
    starColor: "#F5A623",
    textColor: "#202223",
    cardColor: "#F5F7F6",
    accentColor: "#008060",
    navigation: "arrows",
  },
  videos: {
    heading: "Stories from our customers",
    starColor: "#F5A623",
    textColor: "#202223",
    cardColor: "#FFFFFF",
    columns: 3,
    navigation: "arrows",
  },
  popup: {
    heading: "Loved by our customers",
    starColor: "#F5A623",
    textColor: "#202223",
    cardColor: "#FFFFFF",
    accentColor: "#008060",
    position: "right",
    delaySeconds: 5,
  },
  snippets: {
    heading: "Customer review",
    starColor: "#F5A623",
    textColor: "#202223",
    cardColor: "#FFFFFF",
  },
  grid: {
    heading: "Customer reviews",
    starColor: "#F5A623",
    textColor: "#202223",
    cardColor: "#FFFFFF",
    columns: 3,
    maxReviews: 12,
    rows: 4,
  },
  reviewGrid: { columns: 3, rows: 2 },
  reviewCarousel: { navigation: "arrows" },
  faq: {
    heading: "Frequently asked questions",
    starColor: "#F5A623",
    textColor: "#202223",
    cardColor: "#FFFFFF",
    plan: "FREE",
    question1: "What makes this product special?",
    answer1:
      "Thoughtful design and quality materials make it a customer favourite.",
    question2: "How should I care for it?",
    answer2: "Follow the care instructions included with your product.",
    question3: "When will my order arrive?",
    answer3:
      "Delivery timing depends on the shipping option selected at checkout.",
  },
  summary: {
    heading: "What shoppers are saying",
    starColor: "#F5A623",
    textColor: "#202223",
    cardColor: "#FFFFFF",
    plan: "FREE",
  },
};
const WIDGET_TYPES = [
  ["review-widget", "Review Widget"],
  ["cards-carousel", "Cards Carousel"],
  ["testimonials-carousel", "Testimonials Carousel"],
  ["videos-carousel", "Videos Carousel"],
  ["popup-reviews", "Pop-up Reviews"],
  ["review-snippets", "Review Snippets"],
  ["reviews-grid", "Reviews Grid"],
  ["product-faq", "Product FAQ"],
  ["ai-review-summary", "AI Review Summary"],
] as const;
const WIDGET_CARD_TYPES = [WIDGET_TYPES[0], ["star-badge", "Star rating badge"] as const, ...WIDGET_TYPES.slice(1)];
const EXTRA_PANELS = [
  ["branding", "Branding"],
  ["language", "Language"],
  ["integrations", "Integrations"],
  ["email-templates", "Email templates"],
  ["star-badge", "Star rating badge"],
  ["coupons", "Coupon rewards"],
  ["import", "Import reviews"],
  ["pricing", "Plan and pricing"],
] as const;
const PANEL_IDS: Set<string> = new Set([
  ...WIDGET_TYPES.map(([id]) => id),
  ...EXTRA_PANELS.map(([id]) => id),
]);
const INTEGRATION_DETAILS = {
  pushowl: {
    name: "PushOwl",
    logo: "https://cdn.shopify.com/app-store/listing_images/62a4f829cd277d0296259f678226ae19/icon/CMTe68iT-5EDEAE=.png",
    uses: ["Email", "WhatsApp", "SMS", "Push"],
    description: "Send review requests via push notifications.",
    setupUrl: "https://apps.shopify.com/pushowl",
    learnUrl: "https://help.judge.me/en/articles/8330548-leveraging-pushowl-for-review-request-notifications",
    settingLabel: "Enable PushOwl Notifications",
  },
  klaviyo: {
    name: "Klaviyo",
    logo: "https://cdn.shopify.com/app-store/listing_images/5edd9000b933a8fa88c152d1e498531f/icon/CP6B2OOv3PYCEAE=.png",
    uses: ["Email", "WhatsApp", "SMS", "Push"],
    description: "Use Klaviyo flows to send review invitations through your chosen customer channel.",
    setupUrl: "https://apps.shopify.com/klaviyo-email-marketing",
    learnUrl: "https://help.klaviyo.com/hc/en-us/articles/115002779391",
    settingLabel: "Enable Klaviyo review requests",
  },
  dondy: {
    name: "Dondy",
    logo: "https://cdn.shopify.com/app-store/listing_images/3c2941147afa6bf42cc28f8033d21af0/icon/CMiHg6DXxZcDEAE=.png",
    uses: ["WhatsApp"],
    description: "Set up WhatsApp messages and automations for shoppers who have opted in.",
    setupUrl: "https://apps.shopify.com/dondy-marketing-ai",
    learnUrl: "https://apps.shopify.com/dondy-marketing-ai",
    settingLabel: "Enable Dondy WhatsApp review requests",
  },
} as const;
const APPEARANCE_PANELS: Record<string, keyof typeof DEFAULT_APPEARANCES> = {
  "star-badge": "badge",
  "review-widget": "reviewGrid",
  "product-faq": "faq",
  "ai-review-summary": "summary",
  "cards-carousel": "cards",
  "testimonials-carousel": "testimonials",
  "videos-carousel": "videos",
  "popup-reviews": "popup",
  "review-snippets": "snippets",
  "reviews-grid": "grid",
};

function parseCsv(source: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '"' && quoted && source[i + 1] === '"') {
      cell += '"';
      i++;
    } else if (char === '"') quoted = !quoted;
    else if (char === "," && !quoted) {
      row.push(cell.trim());
      cell = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && source[i + 1] === "\n") i++;
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = "";
    } else cell += char;
  }
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

function validColor(value: FormDataEntryValue | null, fallback: string) {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value)
    ? value
    : fallback;
}

function emailExampleText(value: string) {
  return value
    .replace(/\{\{\s*customer_name\s*\}\}/g, "Taylor")
    .replace(/\{\{\s*product_title\s*\}\}/g, "Everyday Backpack")
    .replace(/\{\{\s*reply\s*\}\}/g, "Thank you for your feedback. We’re glad you’re enjoying it.");
}

export async function loader({ request }: LoaderFunctionArgs) {
  const { session } = await authenticate.admin(request);
  const url = new URL(request.url);
  const view = url.searchParams.get("view") === "widgets" ? "widgets" : "settings";
  const requestedPanel = url.searchParams.get("panel") || (view === "widgets" ? "review-widget" : "email-templates");
  const requestedProvider = url.searchParams.get("provider") || "";
  const provider = ["pushowl", "klaviyo", "dondy"].includes(requestedProvider) ? requestedProvider : "";
  const isWidgetPanel = WIDGET_TYPES.some(([id]) => id === requestedPanel) || requestedPanel === "star-badge";
  if (url.searchParams.get("popup") !== "1" && (view === "widgets" || isWidgetPanel)) {
    const widgetParams = new URLSearchParams();
    if (isWidgetPanel) widgetParams.set("panel", requestedPanel);
    if (url.searchParams.get("edit") === "1") widgetParams.set("edit", "1");
    throw redirect(`/app/widgets${widgetParams.size ? `?${widgetParams}` : ""}`);
  }
  const panel = PANEL_IDS.has(requestedPanel)
    ? requestedPanel
    : view === "widgets" ? "review-widget" : "email-templates";
  const [
    savedSettings,
    pending,
    approved,
    total,
    appearanceRows,
    couponSettings,
    referralSettings,
    emailTemplateRow,
  ] = await Promise.all([
    db.reviewWidgetSettings.findUnique({ where: { shop: session.shop } }),
    db.review.count({ where: { shop: session.shop, status: "PENDING" } }),
    db.review.count({ where: { shop: session.shop, status: "APPROVED" } }),
    db.review.count({ where: { shop: session.shop } }),
    db.widgetCustomization?.findMany
      ? db.widgetCustomization.findMany({ where: { shop: session.shop } })
      : Promise.resolve([]),
    loadRewardSettings(session.shop, "coupon"),
    loadRewardSettings(session.shop, "referral"),
    db.widgetCustomization?.findUnique
      ? db.widgetCustomization.findUnique({
          where: { shop_widgetType: { shop: session.shop, widgetType: "emailTemplates" } },
        })
      : Promise.resolve(null),
  ]);
  let emailTemplates = { ...EMAIL_TEMPLATE_DEFAULTS };
  if (emailTemplateRow?.settings) {
    try {
      emailTemplates = { ...emailTemplates, ...JSON.parse(emailTemplateRow.settings) };
    } catch { /* retain defaults for invalid stored JSON */ }
  }
  const appearances = { ...DEFAULT_APPEARANCES };
  for (const row of appearanceRows) {
    const key = row.widgetType as keyof typeof DEFAULT_APPEARANCES;
    if (!(key in appearances)) continue;
    try {
      appearances[key] = { ...appearances[key], ...JSON.parse(row.settings) };
    } catch {
      /* Keep safe defaults for malformed saved settings. */
    }
  }
  const integrationChannels: Record<string, boolean> = { pushowl: false, klaviyo: false, dondy: false };
  const brandDefaults = { primaryColor: "#108474", ratingIcon: "star", storeHomeUrl: "" };
  const languageDefaults = { adminLanguage: "en", customerLanguage: "en-US", dateFormat: "MM/DD/YYYY" };
  let branding = { ...brandDefaults };
  let language = { ...languageDefaults };
  for (const row of appearanceRows) {
    try {
      if (row.widgetType === "branding") branding = { ...brandDefaults, ...JSON.parse(row.settings) };
      if (row.widgetType === "language") language = { ...languageDefaults, ...JSON.parse(row.settings) };
    } catch { /* Keep safe defaults for malformed saved preferences. */ }
    if (!row.widgetType.startsWith("integration:")) continue;
    const key = row.widgetType.slice("integration:".length);
    if (!(key in integrationChannels)) continue;
    try { integrationChannels[key] = JSON.parse(row.settings).enabled === true; } catch { /* keep disabled */ }
  }
  const themeEditorUrl = (handle: string) =>
    apiKey
      ? `https://${session.shop}/admin/themes/current/editor?${new URLSearchParams({ template: "product", addAppBlockId: `${apiKey}/${handle}`, target: "newAppsSection" })}`
      : null;
  const embedEditorUrl = (handle: string, template = "product") =>
    apiKey
      ? `https://${session.shop}/admin/themes/current/editor?${new URLSearchParams({ context: "apps", template, activateAppId: `${apiKey}/${handle}` })}`
      : null;
  return {
    panel,
    provider,
    integrationChannels,
    returnToCollectEmail: url.searchParams.get("returnTo") === "collect-email",
    view,
    editing: url.searchParams.get("edit") === "1",
    popup: url.searchParams.get("popup") === "1",
    themeEditorUrls: {
      cards: themeEditorUrl("cards_carousel"),
      testimonials: themeEditorUrl("testimonials_carousel"),
      videos: themeEditorUrl("videos_carousel"),
      popup: themeEditorUrl("popup_reviews"),
      snippets: themeEditorUrl("review_snippets"),
      grid: themeEditorUrl("reviews_grid"),
      faq: themeEditorUrl("product_faq"),
      summary: themeEditorUrl("ai_review_summary"),
      badge: themeEditorUrl("star_rating"),
      embed: embedEditorUrl("kr-reviews-app-embed", "collection"),
    },
    settings: { ...DEFAULT_WIDGET_SETTINGS, ...savedSettings },
    appearances,
    counts: { pending, approved, total },
    saved: url.searchParams.get("saved") === "1",
    emailTemplateFocus: url.searchParams.get("template") || "request",
    emailTemplateModal: url.searchParams.get("editTemplate") === "1",
    emailTemplateSaved: url.searchParams.get("saved") || "",
    couponSettings,
    referralSettings,
    emailTemplates,
    branding,
    language,
    resendConfigured: Boolean(process.env.RESEND_API_KEY?.trim() && process.env.REVIEW_REQUEST_FROM_EMAIL?.trim()),
    aiSummaryConfigured: Boolean(process.env.OPENAI_API_KEY?.trim()),
    shop: session.shop,
    discountsUrl: `https://admin.shopify.com/store/${encodeURIComponent(session.shop.replace(/\.myshopify\.com$/, ""))}/discounts`,
    pricingPlanUrl: process.env.SHOPIFY_APP_HANDLE
      ? `https://admin.shopify.com/store/${encodeURIComponent(session.shop.replace(/\.myshopify\.com$/, ""))}/charges/${encodeURIComponent(process.env.SHOPIFY_APP_HANDLE)}/pricing_plans`
      : null,
  };
}

export async function action({ request }: ActionFunctionArgs) {
  const { session, admin } = await authenticate.admin(request);
  const data = await request.formData();
  const intent = data.get("intent");
  const popupQuery =
    new URL(request.url).searchParams.get("popup") === "1" ? "&popup=1" : "";

  if (intent === "save-integration-preference") {
    const provider = String(data.get("provider") || "");
    if (!["pushowl", "klaviyo", "dondy"].includes(provider)) throw new Response("Unknown integration.", { status: 400 });
    const enabled = data.get("enabled") === "enabled";
    await db.widgetCustomization.upsert({
      where: { shop_widgetType: { shop: session.shop, widgetType: `integration:${provider}` } },
      create: { shop: session.shop, widgetType: `integration:${provider}`, settings: JSON.stringify({ enabled }) },
      update: { settings: JSON.stringify({ enabled }), updatedAt: new Date() },
    });
    return redirect(`/app/settings?panel=integrations&provider=${provider}&saved=1`);
  }

  if (intent === "save-branding" || intent === "save-language") {
    const isBranding = intent === "save-branding";
    const widgetType = isBranding ? "branding" : "language";
    const defaults = isBranding
      ? { primaryColor: "#108474", ratingIcon: "star", storeHomeUrl: "" }
      : { adminLanguage: "en", customerLanguage: "en-US", dateFormat: "MM/DD/YYYY" };
    const settings = isBranding
      ? {
          primaryColor: validColor(data.get("primaryColor"), "#108474"),
          ratingIcon: data.get("ratingIcon") === "heart" ? "heart" : "star",
          storeHomeUrl: String(data.get("storeHomeUrl") || "").trim().slice(0, 500),
        }
      : {
          adminLanguage: "en",
          customerLanguage: "en-US",
          dateFormat: ["MM/DD/YYYY", "DD/MM/YYYY", "YYYY-MM-DD"].includes(String(data.get("dateFormat"))) ? String(data.get("dateFormat")) : "MM/DD/YYYY",
        };
    if (isBranding && settings.storeHomeUrl) {
      try {
        const target = new URL(settings.storeHomeUrl);
        if (target.protocol !== "https:") throw new Error("https required");
      } catch {
        return { error: "Enter a valid HTTPS store home page URL." };
      }
    }
    await db.widgetCustomization.upsert({
      where: { shop_widgetType: { shop: session.shop, widgetType } },
      create: { shop: session.shop, widgetType, settings: JSON.stringify(settings) },
      update: { settings: JSON.stringify(settings), updatedAt: new Date() },
    });
    return redirect(`/app/settings?panel=${widgetType}&saved=1`);
  }

  if (intent === "save-coupon") {
    return saveRewardSettings(session.shop, "coupon", data);
  }

  if (intent === "save-referral") {
    return saveRewardSettings(session.shop, "referral", data);
  }

  if (intent === "save-email-template") {
    const key = String(data.get("templateKey") || "");
    if (!EMAIL_TEMPLATE_KEYS.includes(key as (typeof EMAIL_TEMPLATE_KEYS)[number])) {
      throw new Response("Unknown email template.", { status: 400 });
    }
    const templateKey = key as (typeof EMAIL_TEMPLATE_KEYS)[number];
    const previous = await db.widgetCustomization.findUnique({
      where: { shop_widgetType: { shop: session.shop, widgetType: "emailTemplates" } },
      select: { settings: true },
    });
    let values: Record<string, string | boolean> = { ...EMAIL_TEMPLATE_DEFAULTS };
    try { if (previous?.settings) values = { ...values, ...JSON.parse(previous.settings) }; } catch { /* use defaults */ }
    const fields = [
      ["Subject", 150], ["Heading", 120], ["Message", 1000], ["Button", 60],
    ] as const;
    for (const [field, maxLength] of fields) {
      const name = `${templateKey}${field}`;
      const fallback = String(EMAIL_TEMPLATE_DEFAULTS[name as keyof typeof EMAIL_TEMPLATE_DEFAULTS] || "");
      values[name] = String(data.get(name) || fallback).trim().slice(0, maxLength) || fallback;
    }
    await db.widgetCustomization.upsert({
      where: { shop_widgetType: { shop: session.shop, widgetType: "emailTemplates" } },
      create: { shop: session.shop, widgetType: "emailTemplates", settings: JSON.stringify(values) },
      update: { settings: JSON.stringify(values), updatedAt: new Date() },
    });
    const popup = new URL(request.url).searchParams.get("popup") === "1" ? "&popup=1" : "";
    return redirect(`/app/settings?panel=email-templates&template=${templateKey}&editTemplate=1&saved=${templateKey}${popup}`);
  }

  if (intent === "save-email-template-style") {
    const previous = await db.widgetCustomization.findUnique({
      where: { shop_widgetType: { shop: session.shop, widgetType: "emailTemplates" } },
      select: { settings: true },
    });
    let values: Record<string, string | boolean> = { ...EMAIL_TEMPLATE_DEFAULTS };
    try { if (previous?.settings) values = { ...values, ...JSON.parse(previous.settings) }; } catch { /* use defaults */ }
    for (const name of ["storeReviewFallback", "smartStyling", "smartEmailTemplate"]) {
      values[name] = data.get(name) === "on";
    }
    const logoUrl = String(data.get("brandLogoUrl") || "").trim().slice(0, 500);
    if (logoUrl) {
      try {
        if (new URL(logoUrl).protocol !== "https:") throw new Error("https required");
      } catch {
        return { error: "Enter a valid HTTPS logo URL." };
      }
    }
    values.brandLogoUrl = logoUrl;
    await db.widgetCustomization.upsert({
      where: { shop_widgetType: { shop: session.shop, widgetType: "emailTemplates" } },
      create: { shop: session.shop, widgetType: "emailTemplates", settings: JSON.stringify(values) },
      update: { settings: JSON.stringify(values), updatedAt: new Date() },
    });
    return redirect("/app/settings?panel=email-templates&saved=style");
  }

  if (intent === "create-review-transfer-code") {
    const code = randomBytes(16).toString("hex").toUpperCase();
    const transfer = { tokenHash: createHash("sha256").update(code).digest("hex"), expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(), consumedAt: null };
    await db.widgetCustomization.upsert({
      where: { shop_widgetType: { shop: session.shop, widgetType: "reviewTransfer" } },
      create: { shop: session.shop, widgetType: "reviewTransfer", settings: JSON.stringify(transfer) },
      update: { settings: JSON.stringify(transfer), updatedAt: new Date() },
    });
    return { transferCode: code, transferExpiresAt: transfer.expiresAt };
  }

  if (intent === "import-kr-reviews") {
    const code = String(data.get("transferCode") || "").trim().toUpperCase();
    if (!/^[A-F0-9]{32}$/.test(code)) return { error: "Enter the 32-character transfer code from the source KR Reviews store." };
    const tokenHash = createHash("sha256").update(code).digest("hex");
    const transferRows = await db.widgetCustomization.findMany({ where: { widgetType: "reviewTransfer" } });
    const source = transferRows.find((row) => {
      try {
        const transfer = JSON.parse(row.settings);
        return transfer.tokenHash === tokenHash && !transfer.consumedAt && new Date(transfer.expiresAt).getTime() > Date.now();
      } catch { return false; }
    });
    if (!source) return { error: "That code is invalid, expired, or already used. Generate a fresh code in the source store." };
    if (source.shop === session.shop) return { error: "Generate the code from the other KR Reviews store, then enter it here." };

    const sourceReviews = await db.review.findMany({
      where: { shop: source.shop, status: "APPROVED", reviewType: "PRODUCT" },
      orderBy: { createdAt: "asc" }, take: IMPORT_LIMIT,
      select: { id: true, productTitle: true, reviewerName: true, rating: true, title: true, body: true, mediaUrls: true, createdAt: true },
    });
    const neededTitles = new Set(sourceReviews.map((review) => review.productTitle?.trim().toLocaleLowerCase()).filter((value): value is string => Boolean(value)));
    const productMap = new Map<string, { id: string; title: string } | null>();
    let cursor: string | null = null;
    for (let page = 0; page < 20 && neededTitles.size; page++) {
      const response = await admin.graphql(`#graphql
        query TransferProducts($after: String) { products(first: 250, after: $after) { nodes { id title } pageInfo { hasNextPage endCursor } } }
      `, { variables: { after: cursor } });
      const payload = await response.json() as { data?: { products?: { nodes: Array<{id:string; title:string}>; pageInfo: {hasNextPage:boolean; endCursor:string|null} } } };
      const pageData = payload.data?.products;
      if (!response.ok || !pageData) return { error: "Could not load destination products from Shopify. Try again." };
      for (const product of pageData.nodes) {
        const title = product.title.trim().toLocaleLowerCase();
        if (!neededTitles.has(title)) continue;
        productMap.set(title, productMap.has(title) ? null : { id: product.id.split("/").pop()!, title: product.title });
      }
      if (!pageData.pageInfo.hasNextPage) break;
      cursor = pageData.pageInfo.endCursor;
    }
    const eligible = sourceReviews.flatMap((review) => {
      const title = review.productTitle?.trim().toLocaleLowerCase();
      const product = title ? productMap.get(title) : null;
      return product ? [{ review, product }] : [];
    });
    const existing = await db.review.findMany({ where: { shop: session.shop, source: "IMPORT" }, select: { tags: true } });
    const existingMarkers = new Set(existing.flatMap((review) => { try { return JSON.parse(review.tags) as string[]; } catch { return []; } }));
    const fresh = eligible.filter(({ review }) => !existingMarkers.has(`kr-transfer:${source.shop}:${review.id}`));
    const importedAt = new Date();
    const consumedSettings = JSON.stringify({ ...JSON.parse(source.settings), consumedAt: importedAt.toISOString() });
    const outcome = await db.$transaction(async (tx) => {
      const claimed = await tx.widgetCustomization.updateMany({ where: { id: source.id, settings: source.settings }, data: { settings: consumedSettings, updatedAt: importedAt } });
      if (!claimed.count) return false;
      if (fresh.length) await tx.review.createMany({ data: fresh.map(({review, product}) => ({
        shop: session.shop, productId: product.id, productTitle: product.title,
        reviewerName: review.reviewerName, reviewerEmail: null, rating: review.rating,
        title: review.title, body: review.body, mediaUrls: review.mediaUrls,
        status: "PENDING", reviewType: "PRODUCT", source: "IMPORT", verifiedPurchase: false,
        createdAt: review.createdAt, tags: JSON.stringify([`kr-transfer:${source.shop}:${review.id}`]),
      })) });
      return true;
    });
    if (!outcome) return { error: "This transfer code was just used by another import. Generate a new code in the source store." };
    return { success: `Imported ${fresh.length} reviews as pending; ${sourceReviews.length - fresh.length} were skipped because the product did not match uniquely or the review was already imported.`, transferDone: true };
  }

  if (intent === "save-widget") {
    const layoutValue = data.get("layout");
    const layout = ["STANDARD", "MINIMAL", "CARD", "CAROUSEL"].includes(
      String(layoutValue),
    )
      ? String(layoutValue)
      : "STANDARD";
    const values = {
      layout,
      accentColor: validColor(
        data.get("accentColor"),
        DEFAULT_WIDGET_SETTINGS.accentColor,
      ),
      starColor: validColor(
        data.get("starColor"),
        DEFAULT_WIDGET_SETTINGS.starColor,
      ),
      textColor: validColor(
        data.get("textColor"),
        DEFAULT_WIDGET_SETTINGS.textColor,
      ),
      cardColor: validColor(
        data.get("cardColor"),
        DEFAULT_WIDGET_SETTINGS.cardColor,
      ),
      heading:
        String(data.get("heading") || "")
          .trim()
          .slice(0, 100) || DEFAULT_WIDGET_SETTINGS.heading,
      intro:
        String(data.get("intro") || "")
          .trim()
          .slice(0, 240) || DEFAULT_WIDGET_SETTINGS.intro,
      formHeading:
        String(data.get("formHeading") || "")
          .trim()
          .slice(0, 100) || DEFAULT_WIDGET_SETTINGS.formHeading,
      submitLabel:
        String(data.get("submitLabel") || "")
          .trim()
          .slice(0, 40) || DEFAULT_WIDGET_SETTINGS.submitLabel,
    };
    await db.reviewWidgetSettings.upsert({
      where: { shop: session.shop },
      create: { shop: session.shop, ...values },
      update: { ...values, updatedAt: new Date() },
    });
    if (db.widgetCustomization?.upsert) {
      const gridValues = {
        columns: [2, 3, 4].includes(Number(data.get("gridColumns")))
          ? Number(data.get("gridColumns"))
          : 3,
        rows: Math.min(4, Math.max(1, Number(data.get("gridRows")) || 2)),
      };
      await db.widgetCustomization.upsert({
        where: {
          shop_widgetType: { shop: session.shop, widgetType: "reviewGrid" },
        },
        create: {
          shop: session.shop,
          widgetType: "reviewGrid",
          settings: JSON.stringify(gridValues),
        },
        update: { settings: JSON.stringify(gridValues), updatedAt: new Date() },
      });
      const navigation =
        data.get("carouselNavigation") === "dots" ? "dots" : "arrows";
      await db.widgetCustomization.upsert({
        where: {
          shop_widgetType: { shop: session.shop, widgetType: "reviewCarousel" },
        },
        create: {
          shop: session.shop,
          widgetType: "reviewCarousel",
          settings: JSON.stringify({ navigation }),
        },
        update: {
          settings: JSON.stringify({ navigation }),
          updatedAt: new Date(),
        },
      });
    }
    return redirect(
      `/app/settings?panel=review-widget&edit=1&saved=1${popupQuery}`,
    );
  }

  if (intent === "save-appearance") {
    const widgetType = String(data.get("widgetType") || "");
    const key = APPEARANCE_PANELS[widgetType];
    if (!key)
      throw new Response("Invalid widget customization.", { status: 400 });
    if (!db.widgetCustomization?.upsert) {
      return {
        error:
          "The app server is using an old Prisma client. Restart the Shopify dev server, then save again.",
      };
    }
    let values: Record<string, string | number | boolean>;
    if (key === "badge") {
      values = {
        starColor: validColor(
          data.get("starColor"),
          DEFAULT_APPEARANCES.badge.starColor,
        ),
        textColor: validColor(
          data.get("textColor"),
          DEFAULT_APPEARANCES.badge.textColor,
        ),
        fontSize: Math.min(
          20,
          Math.max(11, Number(data.get("fontSize")) || 14),
        ),
        usePrimaryStarColor: data.get("usePrimaryStarColor") === "on",
        productEnabled: data.get("productEnabled") === "on",
        collectionEnabled: data.get("collectionEnabled") === "on",
        textDisplay: data.get("textDisplay") === "stars-only" ? "stars-only" : "stars-and-text",
        noReviewsText: String(data.get("noReviewsText") || "No reviews").trim().slice(0, 60) || "No reviews",
        reviewText: String(data.get("reviewText") || "{{ n }} review/reviews").trim().slice(0, 120) || "{{ n }} review/reviews",
        showWhenNoReviews: ["on", "always"].includes(String(data.get("showWhenNoReviews"))),
        starCount: [1, 2, 3, 4, 5].includes(Number(data.get("starCount"))) ? Number(data.get("starCount")) : 5,
        customCss: String(data.get("customCss") || "").slice(0, 500).replace(/@import|url\s*\(|expression\s*\(|javascript\s*:/gi, ""),
      };
    } else if (key === "cards" || key === "videos") {
      const defaults = DEFAULT_APPEARANCES[key];
      values = {
        heading:
          String(data.get("heading") || "")
            .trim()
            .slice(0, 100) || defaults.heading,
        starColor: validColor(data.get("starColor"), defaults.starColor),
        textColor: validColor(data.get("textColor"), defaults.textColor),
        cardColor: validColor(data.get("cardColor"), defaults.cardColor),
        columns: [2, 3, 4].includes(Number(data.get("columns")))
          ? Number(data.get("columns"))
          : defaults.columns,
        navigation: data.get("navigation") === "dots" ? "dots" : "arrows",
      };
    } else if (key === "testimonials") {
      values = {
        heading:
          String(data.get("heading") || "")
            .trim()
            .slice(0, 100) || DEFAULT_APPEARANCES.testimonials.heading,
        starColor: validColor(
          data.get("starColor"),
          DEFAULT_APPEARANCES.testimonials.starColor,
        ),
        textColor: validColor(
          data.get("textColor"),
          DEFAULT_APPEARANCES.testimonials.textColor,
        ),
        cardColor: validColor(
          data.get("cardColor"),
          DEFAULT_APPEARANCES.testimonials.cardColor,
        ),
        accentColor: validColor(
          data.get("accentColor"),
          DEFAULT_APPEARANCES.testimonials.accentColor,
        ),
        navigation: data.get("navigation") === "dots" ? "dots" : "arrows",
      };
    } else if (key === "popup") {
      values = {
        heading:
          String(data.get("heading") || "")
            .trim()
            .slice(0, 100) || DEFAULT_APPEARANCES.popup.heading,
        starColor: validColor(
          data.get("starColor"),
          DEFAULT_APPEARANCES.popup.starColor,
        ),
        textColor: validColor(
          data.get("textColor"),
          DEFAULT_APPEARANCES.popup.textColor,
        ),
        cardColor: validColor(
          data.get("cardColor"),
          DEFAULT_APPEARANCES.popup.cardColor,
        ),
        accentColor: validColor(
          data.get("accentColor"),
          DEFAULT_APPEARANCES.popup.accentColor,
        ),
        position: data.get("position") === "left" ? "left" : "right",
        delaySeconds: Math.min(
          20,
          Math.max(0, Number(data.get("delaySeconds")) || 5),
        ),
      };
    } else if (key === "snippets") {
      values = {
        heading:
          String(data.get("heading") || "")
            .trim()
            .slice(0, 100) || DEFAULT_APPEARANCES.snippets.heading,
        starColor: validColor(
          data.get("starColor"),
          DEFAULT_APPEARANCES.snippets.starColor,
        ),
        textColor: validColor(
          data.get("textColor"),
          DEFAULT_APPEARANCES.snippets.textColor,
        ),
        cardColor: validColor(
          data.get("cardColor"),
          DEFAULT_APPEARANCES.snippets.cardColor,
        ),
      };
    } else if (key === "faq") {
      values = {
        heading:
          String(data.get("heading") || "")
            .trim()
            .slice(0, 100) || DEFAULT_APPEARANCES.faq.heading,
        starColor: validColor(
          data.get("starColor"),
          DEFAULT_APPEARANCES.faq.starColor,
        ),
        textColor: validColor(
          data.get("textColor"),
          DEFAULT_APPEARANCES.faq.textColor,
        ),
        cardColor: validColor(
          data.get("cardColor"),
          DEFAULT_APPEARANCES.faq.cardColor,
        ),
        plan: data.get("plan") === "PAID" ? "PAID" : "FREE",
        ...Object.fromEntries(
          [1, 2, 3].flatMap((index) => [
            [
              `question${index}`,
              String(data.get(`question${index}`) || "")
                .trim()
                .slice(0, 140) ||
                DEFAULT_APPEARANCES.faq[
                  `question${index}` as "question1" | "question2" | "question3"
                ],
            ],
            [
              `answer${index}`,
              String(data.get(`answer${index}`) || "")
                .trim()
                .slice(0, 500) ||
                DEFAULT_APPEARANCES.faq[
                  `answer${index}` as "answer1" | "answer2" | "answer3"
                ],
            ],
          ]),
        ),
      };
    } else if (key === "summary") {
      values = {
        heading:
          String(data.get("heading") || "")
            .trim()
            .slice(0, 100) || DEFAULT_APPEARANCES.summary.heading,
        starColor: validColor(
          data.get("starColor"),
          DEFAULT_APPEARANCES.summary.starColor,
        ),
        textColor: validColor(
          data.get("textColor"),
          DEFAULT_APPEARANCES.summary.textColor,
        ),
        cardColor: validColor(
          data.get("cardColor"),
          DEFAULT_APPEARANCES.summary.cardColor,
        ),
        plan: data.get("plan") === "PAID" ? "PAID" : "FREE",
      };
    } else {
      values = {
        heading:
          String(data.get("heading") || "")
            .trim()
            .slice(0, 100) || DEFAULT_APPEARANCES.grid.heading,
        starColor: validColor(
          data.get("starColor"),
          DEFAULT_APPEARANCES.grid.starColor,
        ),
        textColor: validColor(
          data.get("textColor"),
          DEFAULT_APPEARANCES.grid.textColor,
        ),
        cardColor: validColor(
          data.get("cardColor"),
          DEFAULT_APPEARANCES.grid.cardColor,
        ),
        columns: [2, 3, 4].includes(Number(data.get("columns")))
          ? Number(data.get("columns"))
          : DEFAULT_APPEARANCES.grid.columns,
        rows: Math.min(8, Math.max(1, Number(data.get("rows")) || 4)),
        maxReviews: Math.min(
          24,
          Math.max(3, Number(data.get("columns")) || 3) *
            Math.min(8, Math.max(1, Number(data.get("rows")) || 4)),
        ),
      };
    }
    await db.widgetCustomization.upsert({
      where: { shop_widgetType: { shop: session.shop, widgetType: key } },
      create: {
        shop: session.shop,
        widgetType: key,
        settings: JSON.stringify(values),
      },
      update: { settings: JSON.stringify(values), updatedAt: new Date() },
    });
    return redirect(
      `/app/settings?panel=${widgetType}&edit=1&saved=1${popupQuery}`,
    );
  }

  if (intent === "import-reviews") {
    const file = data.get("file");
    if (!(file instanceof File) || !file.size || file.size > 2_000_000) {
      return { error: "Choose a CSV file smaller than 2 MB." };
    }
    const parsed = parseCsv(await file.text());
    if (parsed.length < 2)
      return { error: "The CSV needs a header row and at least one review." };
    const headers = parsed[0].map((value) => value.replace(/^\uFEFF/, "").toLowerCase().replace(/[^a-z0-9]/g, ""));
    const index = (...names: string[]) => headers.findIndex((header) => names.includes(header));
    const productIdIndex = index("productid", "shopifyproductid", "productgid");
    const productHandleIndex = index("producthandle", "handle");
    const productTitleIndex = index("producttitle", "productname", "product");
    const nameIndex = index("reviewername", "author", "name", "customername");
    const ratingIndex = index("rating", "stars", "score");
    const titleIndex = index("title", "reviewtitle", "headline");
    const bodyIndex = index("body", "reviewbody", "review", "content", "comment");
    if ((productIdIndex < 0 && productHandleIndex < 0 && productTitleIndex < 0) || [nameIndex, ratingIndex, titleIndex, bodyIndex].some((value) => value < 0)) {
      return {
        error:
          "CSV needs a productId, productHandle, or productTitle column, plus reviewerName, rating, title, and body. Common Judge.me CSV headers are supported.",
      };
    }
    const emailIndex = index("revieweremail", "email", "customeremail");
    const imported: Array<{
      productId: string;
      productHandle: string;
      productTitle: string;
      reviewerName: string;
      reviewerEmail: string | null;
      rating: number;
      title: string;
      body: string;
    }> = [];
    for (const row of parsed.slice(1, IMPORT_LIMIT + 1)) {
      const rawId = productIdIndex >= 0 ? row[productIdIndex] || "" : "";
      const match = rawId.match(/(?:gid:\/\/shopify\/Product\/)?(\d{1,20})$/);
      const productId = match?.[1] || "";
      const productHandle = productHandleIndex >= 0 ? (row[productHandleIndex] || "").trim() : "";
      const productTitle = productTitleIndex >= 0 ? (row[productTitleIndex] || "").trim() : "";
      const reviewerName = row[nameIndex] || "";
      const rating = Number(row[ratingIndex]);
      const title = row[titleIndex] || "Imported review";
      const body = row[bodyIndex] || "";
      const reviewerEmail = emailIndex >= 0 ? row[emailIndex] || "" : "";
      if (
        !(productId || productHandle || productTitle) ||
        !reviewerName ||
        reviewerName.length > 100 ||
        !Number.isInteger(rating) ||
        rating < 1 ||
        rating > 5 ||
        !title ||
        title.length > 150 ||
        !body ||
        body.length > 5000 ||
        (reviewerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(reviewerEmail))
      ) {
        return {
          error: `Invalid review data on CSV row ${imported.length + 2}. Check productId, rating, name, email, title, and body.`,
        };
      }
      imported.push({
        productId,
        productHandle,
        productTitle,
        reviewerName,
        reviewerEmail: reviewerEmail || null,
        rating,
        title,
        body,
      });
    }
    if (parsed.length - 1 > IMPORT_LIMIT)
      return {
        error: `Import is limited to ${IMPORT_LIMIT} reviews per file.`,
      };
    const productIds = [
      ...new Set(
        imported.filter((review) => review.productId).map((review) => `gid://shopify/Product/${review.productId}`),
      ),
    ];
    const productResponse = await admin.graphql(
      `#graphql
      query ImportedReviewProducts($ids: [ID!]!) { nodes(ids: $ids) { ... on Product { id title } } }
    `,
      { variables: { ids: productIds } },
    );
    const productPayload = (await productResponse.json()) as {
      errors?: Array<{ message: string }>;
      data?: { nodes?: Array<{ id: string; title: string } | null> };
    };
    if (!productResponse.ok || productPayload.errors?.length) return { error: "Could not verify product IDs with Shopify. Try again." };
    const products = new Map<string, { id: string; title: string }>(
      (productPayload.data?.nodes || [])
        .filter((product): product is { id: string; title: string } =>
          Boolean(product),
        )
        .map((product) => [product.id.split("/").pop()!, { id: product.id.split("/").pop()!, title: product.title }]),
    );
    const requiredHandles = new Set(imported.map((review) => review.productHandle).filter(Boolean));
    const requiredTitles = new Set(imported.map((review) => review.productTitle.toLocaleLowerCase()).filter(Boolean));
    let cursor: string | null = null;
    for (let page = 0; page < 20 && (requiredHandles.size || requiredTitles.size); page++) {
      const response = await admin.graphql(`#graphql
        query CsvImportProducts($after: String) { products(first: 250, after: $after) { nodes { id title handle } pageInfo { hasNextPage endCursor } } }
      `, { variables: { after: cursor } });
      const payload = await response.json() as { data?: { products?: { nodes:Array<{id:string;title:string;handle:string}>;pageInfo:{hasNextPage:boolean;endCursor:string|null} } } };
      const pageData = payload.data?.products;
      if (!response.ok || !pageData) return { error: "Could not load products from Shopify for matching. Try again." };
      for (const product of pageData.nodes) {
        const id = product.id.split("/").pop()!;
        const titleKey = product.title.trim().toLocaleLowerCase();
        if (requiredHandles.has(product.handle)) products.set(`handle:${product.handle}`, { id, title: product.title });
        if (requiredTitles.has(titleKey)) products.set(`title:${titleKey}`, products.has(`title:${titleKey}`) ? { id: "", title: product.title } : { id, title: product.title });
      }
      if (!pageData.pageInfo.hasNextPage) break;
      cursor = pageData.pageInfo.endCursor;
    }
    const resolved = imported.map((review) => {
      const resolvedProduct = review.productId && products.has(review.productId)
        ? products.get(review.productId)!
        : review.productHandle && products.has(`handle:${review.productHandle}`)
          ? products.get(`handle:${review.productHandle}`)!
          : review.productTitle && products.has(`title:${review.productTitle.toLocaleLowerCase()}`)
            ? products.get(`title:${review.productTitle.toLocaleLowerCase()}`)!
            : null;
      const importKey = resolvedProduct?.id
        ? `csv-import:${createHash("sha256").update(JSON.stringify([resolvedProduct.id, review.reviewerName, review.reviewerEmail, review.rating, review.title, review.body])).digest("hex")}`
        : "";
      return { ...review, resolvedProduct, importKey };
    });
    const unresolved = resolved.filter((review) => !review.resolvedProduct?.id);
    if (unresolved.length)
      return {
        error: `${unresolved.length} review rows could not be matched to products in this store. Add valid product IDs, handles, or exact product titles; no rows were imported.`,
      };
    const existingCsvImports = await db.review.findMany({ where: { shop: session.shop, source: "IMPORT" }, select: { tags: true } });
    const existingCsvMarkers = new Set(existingCsvImports.flatMap((review) => { try { return JSON.parse(review.tags) as string[]; } catch { return []; } }));
    const freshImports = resolved.filter((review) => {
      if (existingCsvMarkers.has(review.importKey)) return false;
      existingCsvMarkers.add(review.importKey);
      return true;
    });
    if (freshImports.length) await db.review.createMany({
      data: freshImports.map((review) => ({
        productId: review.resolvedProduct!.id,
        shop: session.shop,
        productTitle: review.resolvedProduct!.title,
        reviewerName: review.reviewerName,
        reviewerEmail: review.reviewerEmail,
        rating: review.rating,
        title: review.title,
        body: review.body,
        status: "PENDING",
        source: "IMPORT",
        reviewType: "PRODUCT",
        verifiedPurchase: false,
        tags: JSON.stringify([review.importKey]),
      })),
    });
    return {
      success: `Imported ${freshImports.length} reviews as pending; skipped ${imported.length - freshImports.length} duplicates. Review them before publishing.`,
    };
  }

  throw new Response("Invalid settings action.", { status: 400 });
}

export default function SettingsPage() {
  const loaderData = useLoaderData<typeof loader>();
  return (
    <SettingsContent
      key={`${loaderData.panel}:${loaderData.editing}`}
      data={loaderData}
    />
  );
}

function SettingsContent({
  data,
}: {
  data: Awaited<ReturnType<typeof loader>>;
}) {
  const {
    panel: routePanel,
    provider,
    integrationChannels,
    returnToCollectEmail,
    editing: routeEditing,
    popup,
    themeEditorUrls,
    settings,
    appearances,
    saved,
    emailTemplateFocus,
    emailTemplateModal,
    emailTemplateSaved,
    pricingPlanUrl,
    couponSettings,
    referralSettings,
    emailTemplates,
    branding,
    language,
    resendConfigured,
    aiSummaryConfigured,
    shop,
    discountsUrl,
  } = data;
  const selectedIntegration = provider
    ? INTEGRATION_DETAILS[provider as keyof typeof INTEGRATION_DETAILS]
    : null;
  const widgetEditorRoute =
    routeEditing &&
    (routePanel === "review-widget" || Boolean(APPEARANCE_PANELS[routePanel]));
  const [modalPanel, setModalPanel] = useState<string | null>(
    popup ? null : widgetEditorRoute ? routePanel : null,
  );
  const navigate = useNavigate();
  const closingModal = useRef(false);
  const closeModal = useCallback(() => {
    if (closingModal.current) return;
    closingModal.current = true;
    const shopifyModal = (
      window as Window & {
        shopify?: { modal?: { hide?: (id: string) => Promise<void> } };
      }
    ).shopify?.modal;
    void shopifyModal?.hide?.("kr-widget-customize-modal");
    const modal = document.getElementById("kr-widget-customize-modal") as
      | (HTMLElement & { hide?: () => Promise<void> })
      | null;
    void modal?.hide?.();
    if (popup) return;
    if (
      routeEditing &&
      (routePanel === "review-widget" || Boolean(APPEARANCE_PANELS[routePanel]))
    ) {
      navigate("/app/widgets");
      return;
    }
    setModalPanel(null);
  }, [navigate, popup, routeEditing, routePanel]);
  useEffect(() => {
    if (modalPanel) closingModal.current = false;
  }, [modalPanel]);
  useEffect(() => {
    if (!modalPanel) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeModal();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalPanel, closeModal]);
  const panel = modalPanel ?? routePanel;
  const showWidgetLibrary =
    routePanel === "review-widget" || modalPanel != null || widgetEditorRoute;
  const referralUrl =
    referralSettings.enabled && referralSettings.code
      ? `https://${shop}/discount/${encodeURIComponent(referralSettings.code)}?redirect=/`
      : "";
  const navigation = useNavigation();
  const loadingSettings =
    navigation.state !== "idle" &&
    navigation.location?.pathname === "/app/settings";
  const result = useActionData<typeof action>();
  const [importFileName, setImportFileName] = useState("");
  const [draft, setDraft] = useState(settings);
  useEffect(() => setDraft(settings), [settings]);
  const readEmailTemplateField = (suffix: "Subject" | "Heading" | "Message" | "Button") =>
    String(emailTemplates[`${emailTemplateFocus}${suffix}` as keyof typeof emailTemplates] || "");
  const [emailTemplateDraft, setEmailTemplateDraft] = useState({
    subject: readEmailTemplateField("Subject"),
    heading: readEmailTemplateField("Heading"),
    message: readEmailTemplateField("Message"),
    button: readEmailTemplateField("Button"),
  });
  useEffect(() => {
    setEmailTemplateDraft({
      subject: String(emailTemplates[`${emailTemplateFocus}Subject` as keyof typeof emailTemplates] || ""),
      heading: String(emailTemplates[`${emailTemplateFocus}Heading` as keyof typeof emailTemplates] || ""),
      message: String(emailTemplates[`${emailTemplateFocus}Message` as keyof typeof emailTemplates] || ""),
      button: String(emailTemplates[`${emailTemplateFocus}Button` as keyof typeof emailTemplates] || ""),
    });
  }, [emailTemplateFocus, emailTemplates]);
  const appearanceKey = APPEARANCE_PANELS[panel];
  const [appearanceDraft, setAppearanceDraft] = useState(
    appearanceKey === "reviewGrid"
      ? {
          ...appearances.reviewGrid,
          carouselNavigation: appearances.reviewCarousel.navigation,
        }
      : appearanceKey
        ? appearances[appearanceKey]
        : DEFAULT_APPEARANCES.badge,
  );
  useEffect(() => {
    if (appearanceKey)
      setAppearanceDraft(
        appearanceKey === "reviewGrid"
          ? {
              ...appearances.reviewGrid,
              carouselNavigation: appearances.reviewCarousel.navigation,
            }
          : appearances[appearanceKey],
      );
  }, [appearanceKey, appearances]);
  const updateAppearance = (key: string, value: string | boolean) =>
    setAppearanceDraft((current) => ({ ...current, [key]: value }));
  const appearanceValues = appearanceDraft as Record<
    string,
    string | number | boolean
  >;
  const [previewMode, setPreviewMode] = useState<"desktop" | "mobile">(
    "desktop",
  );
  const gridColumns = Number(appearanceValues.gridColumns || appearances.reviewGrid.columns);
  const gridRows = Number(appearanceValues.gridRows || appearances.reviewGrid.rows);
  const carouselNavigation = String(appearanceValues.carouselNavigation || appearances.reviewCarousel.navigation);
  const selectedWidget = WIDGET_TYPES.find(([id]) => id === panel);
  const modalTitle =
    panel === "review-widget"
      ? "Customize Review Widget"
      : panel === "star-badge"
        ? "Customize Star Rating Badge"
        : `Customize ${selectedWidget?.[1] || "widget"}`;
  const update = (key: keyof typeof DEFAULT_WIDGET_SETTINGS, value: string) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const sampleReviews = [
    {
      name: "Maya R.",
      date: "October 18, 2026",
      rating: 5,
      title: "Beautiful quality",
      body: "The finish is lovely and it arrived exactly as expected. I would happily recommend it.",
    },
    {
      name: "Jordan K.",
      date: "October 12, 2026",
      rating: 4,
      title: "Great everyday choice",
      body: "Comfortable, well made, and easy to use. The colours look just like the photos.",
    },
  ];
  const cardPreviewReviews = [
    ...sampleReviews,
    {
      name: "Avery L.",
      date: "October 9, 2026",
      rating: 5,
      title: "Worth it",
      body: "Exactly what I wanted, and the quality holds up after daily use.",
    },
    {
      name: "Sam P.",
      date: "October 4, 2026",
      rating: 5,
      title: "Would buy again",
      body: "Clear photos, fast delivery, and it looks just as good in person.",
    },
    {
      name: "Riley M.",
      date: "September 28, 2026",
      rating: 4,
      title: "Solid pick",
      body: "Nice finish and easy to use. Happy with this one.",
    },
    {
      name: "Casey N.",
      date: "September 21, 2026",
      rating: 5,
      title: "Just right",
      body: "Comfortable from day one and it matches the description.",
    },
    {
      name: "Noah T.",
      date: "September 16, 2026",
      rating: 4,
      title: "Glad I ordered it",
      body: "Well made, simple to use, and it arrived in good shape.",
    },
    {
      name: "Quinn D.",
      date: "September 11, 2026",
      rating: 5,
      title: "A favourite",
      body: "The details are careful and it has become the one I reach for.",
    },
  ];
  const [slide, setSlide] = useState(0);
  const previewTrack = useRef<HTMLDivElement>(null);
  const reviewDialog = useRef<HTMLDialogElement>(null);
  const visibleCards = previewMode === "mobile" ? 1 : Number(appearanceValues.columns || 3);
  const slideCount = appearanceKey === "testimonials"
    ? sampleReviews.length
    : cardPreviewReviews.length - visibleCards + 1;
  const activeSlide = Math.min(slide, slideCount - 1);
  const testimonial = sampleReviews[activeSlide] || sampleReviews[0];

  function selectSlide(index: number) {
    const next = (index + slideCount) % slideCount;
    setSlide(next);
    const track = previewTrack.current;
    if (track) {
      const first = track.children[0].getBoundingClientRect();
      track.scrollTo({
        left: track.children[next].getBoundingClientRect().left - first.left,
        behavior: "smooth",
      });
    }
  }

  function previewDots(label: string) {
    return Array.from({ length: slideCount }, (_, index) => (
      <button
        key={index}
        type="button"
        aria-label={label + " " + (index + 1)}
        aria-pressed={activeSlide === index}
        className={activeSlide === index ? "is-active" : undefined}
        onClick={() => selectSlide(index)}
      />
    ));
  }


  return (
    <s-page heading={popup ? "" : "Settings"} inlineSize="large">
      {loadingSettings && (
        <s-banner tone="info">Loading widget settings…</s-banner>
      )}
      <s-grid
        gridTemplateColumns={
          popup ? "minmax(0, 1fr)" : "minmax(190px, 230px) minmax(0, 1fr)"
        }
        gap="base"
      >
          {!popup && (
          <s-grid-item>
            <aside
              className="kr-settings-sidebar"
              aria-label="Settings navigation"
            >
              <div className="kr-settings-sidebar__group">
                <span className="kr-settings-sidebar__eyebrow">
                  CONFIGURATION
                </span>
                <Link className={panel === "branding" ? "is-active" : ""} to="/app/settings?panel=branding">
                  <span aria-hidden="true">◈</span> Branding
                </Link>
                <Link className={panel === "language" ? "is-active" : ""} to="/app/settings?panel=language">
                  <span aria-hidden="true">文</span> Language
                </Link>
                <Link
                  className={panel === "integrations" ? "is-active" : ""}
                  to="/app/settings?panel=integrations"
                >
                  <span aria-hidden="true">↗</span> Integrations
                </Link>
                <Link
                  className={panel === "coupons" ? "is-active" : ""}
                  to="/app/settings?panel=coupons"
                >
                  <span aria-hidden="true">％</span> Coupon rewards
                </Link>
                <Link
                  className={panel === "import" ? "is-active" : ""}
                  to="/app/settings?panel=import"
                >
                  <span aria-hidden="true">⇧</span> Import reviews
                </Link>
                <Link
                  className={panel === "email-templates" ? "is-active" : ""}
                  to="/app/settings?panel=email-templates"
                >
                  <span aria-hidden="true">✉</span> Email templates
                </Link>
                <Link
                  className={panel === "pricing" ? "is-active" : ""}
                  to="/app/settings?panel=pricing"
                >
                  <span aria-hidden="true">◇</span> Plan and pricing
                </Link>
              </div>
              <div className="kr-settings-sidebar__group">
                <span className="kr-settings-sidebar__eyebrow">YOUR APP</span>
              </div>
              <div className="kr-settings-sidebar__help">
                <strong>Need a hand?</strong>
                <span>
                  Manage review collection, email, import, and plan preferences.
                </span>
              </div>
            </aside>
          </s-grid-item>
          )}
        <s-grid-item>
          {showWidgetLibrary ? (
            <>
            {!popup && (
            <s-section heading="Widgets">
              <s-paragraph>
                Customize your storefront widgets and add them to a theme.
                Review Widget, Cards Carousel, Testimonials Carousel, and the
                Star rating badge are available.
              </s-paragraph>
              <div className="kr-widget-grid">
                {WIDGET_CARD_TYPES.map(([id, label]) => {
                  if (id === "star-badge") {
                    return (
                      <button
                        key={id}
                        type="button"
                        className="kr-widget-choice kr-widget-choice--available"
                        onClick={() => setModalPanel(id)}
                      >
                        <span className="kr-widget-choice__icon" aria-hidden="true">★</span>
                        <strong>{label}</strong>
                        <span>Customize product and collection ratings</span>
                        <span className="kr-widget-choice__action">Configure →</span>
                      </button>
                    );
                  }
                  const paidCapable =
                    id === "product-faq" || id === "ai-review-summary";
                  const ready = true;
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`kr-widget-choice${ready ? " kr-widget-choice--available" : ""}${paidCapable ? " kr-widget-choice--paid" : ""}`}
                      onClick={() => setModalPanel(id)}
                    >
                      <span
                        className="kr-widget-choice__icon"
                        aria-hidden="true"
                      >
                        {id === "videos-carousel"
                          ? "▷"
                          : id === "reviews-grid"
                            ? "▦"
                            : id === "popup-reviews"
                              ? "▢"
                              : id === "product-faq"
                                ? "?"
                                : id === "ai-review-summary"
                                  ? "✦"
                                  : "★"}
                      </span>
                      <strong>{label}</strong>
                      <span>
                        {paidCapable
                          ? "Free to use · Paid plan option"
                          : "Ready to add to your theme"}
                      </span>
                      <span className="kr-widget-choice__action">
                        Customize →
                      </span>
                    </button>
                  );
                })}
              </div>
            </s-section>
            )}
            {popup ? (
              <>
                  {panel === "review-widget" ? (
            <>
              {saved && (
                <s-banner tone="success">
                  Widget settings saved and applied to the storefront.
                </s-banner>
              )}
              <div className="kr-customize-editor-grid">
                <s-grid
                  gridTemplateColumns="minmax(280px, 380px) minmax(0, 1fr)"
                  gap="base"
                >
                  <s-grid-item>
                    <div className="kr-customize-card">
                      <s-section heading="Customize">
                        <Form method="post">
                          <input
                            type="hidden"
                            name="intent"
                            value="save-widget"
                          />
                          <div className="kr-editor-controls">
                            <label>
                              View style
                              <select
                                name="layout"
                                value={draft.layout}
                                onChange={(event) =>
                                  update(
                                    "layout",
                                    (event.currentTarget as HTMLSelectElement)
                                      .value,
                                  )
                                }
                              >
                                <option value="STANDARD">Standard view</option>
                                <option value="MINIMAL">Minimal view</option>
                                <option value="CARD">Card view</option>
                                <option value="CAROUSEL">Carousel view</option>
                              </select>
                            </label>
                            <input type="hidden" name="gridColumns" value={gridColumns} />
                            <input type="hidden" name="gridRows" value={gridRows} />
                            <input type="hidden" name="carouselNavigation" value={carouselNavigation} />
                            {draft.layout === "CAROUSEL" && (
                              <label>
                                Carousel controls
                                <select
                                  value={carouselNavigation}
                                  onChange={(event) =>
                                    updateAppearance(
                                      "carouselNavigation",
                                      event.currentTarget.value,
                                    )
                                  }
                                >
                                  <option value="arrows">
                                    Left and right arrows
                                  </option>
                                  <option value="dots">Dots below</option>
                                </select>
                              </label>
                            )}
                            <label>
                              Widget heading
                              <input
                                name="heading"
                                value={draft.heading}
                                maxLength={100}
                                onChange={(event) =>
                                  update(
                                    "heading",
                                    (event.currentTarget as HTMLInputElement)
                                      .value,
                                  )
                                }
                              />
                            </label>
                            <label>
                              Intro text
                              <textarea
                                name="intro"
                                value={draft.intro}
                                maxLength={240}
                                rows={3}
                                onChange={(event) =>
                                  update(
                                    "intro",
                                    (event.currentTarget as HTMLTextAreaElement)
                                      .value,
                                  )
                                }
                              />
                            </label>
                            <label>
                              Review form heading
                              <input
                                name="formHeading"
                                value={draft.formHeading}
                                maxLength={100}
                                onChange={(event) =>
                                  update(
                                    "formHeading",
                                    (event.currentTarget as HTMLInputElement)
                                      .value,
                                  )
                                }
                              />
                            </label>
                            <label>
                              Submit button label
                              <input
                                name="submitLabel"
                                value={draft.submitLabel}
                                maxLength={40}
                                onChange={(event) =>
                                  update(
                                    "submitLabel",
                                    (event.currentTarget as HTMLInputElement)
                                      .value,
                                  )
                                }
                              />
                            </label>
                            <fieldset className="kr-editor-palette">
                              <legend>Colour palette</legend>
                              <label>
                                Accent
                                <input
                                  type="color"
                                  name="accentColor"
                                  value={draft.accentColor}
                                  onChange={(event) =>
                                    update(
                                      "accentColor",
                                      (event.currentTarget as HTMLInputElement)
                                        .value,
                                    )
                                  }
                                />
                              </label>
                              <label>
                                    {appearanceKey === "badge" ? "Star rating" : "Stars"}
                                <input
                                  type="color"
                                  name="starColor"
                                  value={draft.starColor}
                                  onChange={(event) =>
                                    update(
                                      "starColor",
                                      (event.currentTarget as HTMLInputElement)
                                        .value,
                                    )
                                  }
                                />
                              </label>
                              <label>
                                Text
                                <input
                                  type="color"
                                  name="textColor"
                                  value={draft.textColor}
                                  onChange={(event) =>
                                    update(
                                      "textColor",
                                      (event.currentTarget as HTMLInputElement)
                                        .value,
                                    )
                                  }
                                />
                              </label>
                              <label>
                                Review cards
                                <input
                                  type="color"
                                  name="cardColor"
                                  value={draft.cardColor}
                                  onChange={(event) =>
                                    update(
                                      "cardColor",
                                      (event.currentTarget as HTMLInputElement)
                                        .value,
                                    )
                                  }
                                />
                              </label>
                            </fieldset>
                            {draft.layout === "CARD" && (
                              <fieldset className="kr-layout-controls">
                                <legend>Card layout</legend>
                                <label>
                                  Columns
                                  <select
                                    value={gridColumns}
                                    onChange={(event) =>
                                      updateAppearance(
                                        "gridColumns",
                                        event.currentTarget.value,
                                      )
                                    }
                                  >
                                    <option value="2">2 columns</option>
                                    <option value="3">3 columns</option>
                                    <option value="4">4 columns</option>
                                  </select>
                                </label>
                                <label>
                                  Rows
                                  <select
                                    value={gridRows}
                                    onChange={(event) =>
                                      updateAppearance(
                                        "gridRows",
                                        event.currentTarget.value,
                                      )
                                    }
                                  >
                                    <option value="1">1 row</option>
                                    <option value="2">2 rows</option>
                                    <option value="3">3 rows</option>
                                    <option value="4">4 rows</option>
                                  </select>
                                </label>
                              </fieldset>
                            )}
                            <div className="kr-editor-actions">
                              <s-stack direction="inline" gap="base">
                                <s-button type="submit" variant="primary">
                                  Save and apply theme
                                </s-button>
                              </s-stack>
                            </div>
                          </div>
                        </Form>
                      </s-section>
                    </div>
                  </s-grid-item>
                  <s-grid-item>
                    <s-section heading="Live preview">
                      <div
                        className="kr-preview-toolbar"
                        role="group"
                        aria-label="Preview size"
                      >
                        <button
                          type="button"
                          aria-pressed={previewMode === "desktop"}
                          onClick={() => setPreviewMode("desktop")}
                        >
                          Desktop
                        </button>
                        <button
                          type="button"
                          aria-pressed={previewMode === "mobile"}
                          onClick={() => setPreviewMode("mobile")}
                        >
                          Mobile
                        </button>
                      </div>
                      <div
                        className={`kr-preview-viewport${previewMode === "mobile" ? " kr-preview-viewport--mobile" : ""}`}
                      >
                        <ReviewPreview
                          assets={data.previewAssets}
                          settings={draft}
                          reviews={cardPreviewReviews}
                          columns={gridColumns}
                          rows={gridRows}
                          navigation={carouselNavigation}
                          mobile={previewMode === "mobile"}
                        />
                      </div>
                    </s-section>
                  </s-grid-item>
                </s-grid>
              </div>
            </>
                  ) : (
              <>
                {(panel === "ai-review-summary" ||
                  saved ||
                  (result && "error" in result)) && (
                  <s-section>
                    {panel === "ai-review-summary" && (
                      <s-banner
                        tone={aiSummaryConfigured ? "info" : "warning"}
                      >
                        {aiSummaryConfigured
                          ? "An OpenAI API key is configured on the server for AI summaries."
                          : "OPENAI_API_KEY is not configured. The widget will show a basic rating summary until the key is added to the server environment."}
                      </s-banner>
                    )}
                    {saved && (
                      <s-banner tone="success">
                        Changes saved and applied to your storefront.
                      </s-banner>
                    )}
                    {result && "error" in result && (
                      <s-banner tone="critical">{result.error}</s-banner>
                    )}
                  </s-section>
                )}
                <div className="kr-customize-editor-grid">
                  <s-grid
                    gridTemplateColumns="minmax(280px, 360px) minmax(0, 1fr)"
                    gap="base"
                  >
                    <s-grid-item>
                      <div className="kr-customize-card">
                        <s-section heading="Customize">
                          <Form method="post">
                            <input
                              type="hidden"
                              name="intent"
                              value="save-appearance"
                            />
                            <input
                              type="hidden"
                              name="widgetType"
                              value={panel}
                            />
                            <div className="kr-editor-controls">
                              {appearanceKey !== "badge" && (
                                <label>
                                  Widget heading
                                  <input
                                    name="heading"
                                    value={String(
                                      appearanceValues.heading || "",
                                    )}
                                    maxLength={100}
                                    onChange={(event) =>
                                      updateAppearance(
                                        "heading",
                                        (
                                          event.currentTarget as HTMLInputElement
                                        ).value,
                                      )
                                    }
                                  />
                                </label>
                              )}
                              <fieldset
                                className={`kr-editor-palette${appearanceKey === "badge" ? " kr-editor-palette--badge" : ""}`}
                              >
                                <legend>Colour palette</legend>
                                <label>
                                  <span>
                                    {appearanceKey === "badge" ? "Star rating" : "Stars"}
                                  </span>
                                  <input
                                    type="color"
                                    name="starColor"
                                    value={String(appearanceValues.starColor)}
                                    disabled={appearanceKey === "badge" && Boolean(appearanceValues.usePrimaryStarColor)}
                                    onChange={(event) =>
                                      updateAppearance(
                                        "starColor",
                                        (
                                          event.currentTarget as HTMLInputElement
                                        ).value,
                                      )
                                    }
                                  />
                                  {appearanceKey === "badge" && (
                                    <small>
                                      Use the primary star color by default, or turn that option off to choose a badge color.
                                    </small>
                                  )}
                                </label>
                                <label>
                                  <span>Text</span>
                                  <input
                                    type="color"
                                    name="textColor"
                                    value={String(appearanceValues.textColor)}
                                    onChange={(event) =>
                                      updateAppearance(
                                        "textColor",
                                        (
                                          event.currentTarget as HTMLInputElement
                                        ).value,
                                      )
                                    }
                                  />
                                </label>
                                {appearanceKey !== "badge" && (
                                  <label>
                                    Cards or quote
                                    <input
                                      type="color"
                                      name="cardColor"
                                      value={String(appearanceValues.cardColor)}
                                      onChange={(event) =>
                                        updateAppearance(
                                          "cardColor",
                                          (
                                            event.currentTarget as HTMLInputElement
                                          ).value,
                                        )
                                      }
                                    />
                                  </label>
                                )}
                                {(appearanceKey === "testimonials" ||
                                  appearanceKey === "popup") && (
                                  <label>
                                    Controls
                                    <input
                                      type="color"
                                      name="accentColor"
                                      value={String(
                                        appearanceValues.accentColor,
                                      )}
                                      onChange={(event) =>
                                        updateAppearance(
                                          "accentColor",
                                          (
                                            event.currentTarget as HTMLInputElement
                                          ).value,
                                        )
                                      }
                                    />
                                  </label>
                                )}
                              </fieldset>
                              {appearanceKey === "badge" && (
                                <>
                                  <label className="kr-check-control">
                                    <input type="checkbox" name="usePrimaryStarColor" checked={Boolean(appearanceValues.usePrimaryStarColor)} onChange={(event) => updateAppearance("usePrimaryStarColor", (event.currentTarget as HTMLInputElement).checked)} />
                                    Use the primary star color from General Settings
                                  </label>
                                  <label className="kr-check-control">
                                    <input type="checkbox" name="productEnabled" checked={Boolean(appearanceValues.productEnabled)} onChange={(event) => updateAppearance("productEnabled", (event.currentTarget as HTMLInputElement).checked)} />
                                    Add the Star Rating Badge on product pages
                                  </label>
                                  <label className="kr-check-control">
                                    <input type="checkbox" name="collectionEnabled" checked={Boolean(appearanceValues.collectionEnabled)} onChange={(event) => updateAppearance("collectionEnabled", (event.currentTarget as HTMLInputElement).checked)} />
                                    Add the Star Rating Badge on collection pages
                                  </label>
                                  <label>
                                    Text display
                                    <select name="textDisplay" value={String(appearanceValues.textDisplay)} onChange={(event) => updateAppearance("textDisplay", (event.currentTarget as HTMLSelectElement).value)}>
                                      <option value="stars-only">Show stars only</option>
                                      <option value="stars-and-text">Show text and stars</option>
                                    </select>
                                  </label>
                                  <label>
                                    No reviews text
                                    <input name="noReviewsText" maxLength={60} value={String(appearanceValues.noReviewsText)} onChange={(event) => updateAppearance("noReviewsText", (event.currentTarget as HTMLInputElement).value)} />
                                  </label>
                                  <label>
                                    Star rating text
                                    <input name="reviewText" maxLength={120} value={String(appearanceValues.reviewText)} onChange={(event) => updateAppearance("reviewText", (event.currentTarget as HTMLInputElement).value)} />
                                    <small>Use {"{{ n }}"} for the count, for example “{"{{ n }}"} review/reviews”.</small>
                                  </label>
                                  <label>
                                    Display options
                                    <select name="showWhenNoReviews" value={appearanceValues.showWhenNoReviews ? "always" : "with-reviews"} onChange={(event) => updateAppearance("showWhenNoReviews", (event.currentTarget as HTMLSelectElement).value === "always")}>
                                      <option value="always">Always show the widget</option>
                                      <option value="with-reviews">Hide the widget if the product has no reviews</option>
                                    </select>
                                  </label>
                                  <label>
                                    Number of stars
                                    <select name="starCount" value={String(appearanceValues.starCount)} onChange={(event) => updateAppearance("starCount", (event.currentTarget as HTMLSelectElement).value)}>
                                      {[1, 2, 3, 4, 5].map((count) => <option key={count} value={count}>{count}{count === 5 ? " (Default)" : ""}</option>)}
                                    </select>
                                  </label>
                                  <label>
                                    Text size
                                    <select
                                      name="fontSize"
                                      value={String(appearanceValues.fontSize)}
                                      onChange={(event) =>
                                        updateAppearance(
                                          "fontSize",
                                          (
                                            event.currentTarget as HTMLSelectElement
                                          ).value,
                                        )
                                      }
                                    >
                                      {[12, 13, 14, 15, 16, 18, 20].map(
                                        (size) => (
                                          <option key={size} value={size}>
                                            {size}px
                                          </option>
                                        ),
                                      )}
                                    </select>
                                  </label>
                                  <label>
                                    Custom CSS
                                    <textarea name="customCss" maxLength={500} rows={5} value={String(appearanceValues.customCss || "")} onChange={(event) => updateAppearance("customCss", (event.currentTarget as HTMLTextAreaElement).value)} placeholder=".kr-rating-badge { gap: 8px; }" />
                                    <small>{String(appearanceValues.customCss || "").length} / 500 · Styles are scoped to the star badge.</small>
                                  </label>
                                </>
                              )}
                              {(appearanceKey === "cards" ||
                                appearanceKey === "videos") && (
                                <label>
                                  Cards per row
                                  <select
                                    name="columns"
                                    value={String(appearanceValues.columns)}
                                    onChange={(event) =>
                                      updateAppearance(
                                        "columns",
                                        event.currentTarget.value,
                                      )
                                    }
                                  >
                                    {[2, 3, 4].map((columns) => (
                                      <option key={columns} value={columns}>
                                        {columns} columns
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              )}
                              {["cards", "videos", "testimonials"].includes(
                                appearanceKey,
                              ) && (
                                <label>
                                  Carousel controls
                                  <select
                                    name="navigation"
                                    value={String(
                                      appearanceValues.navigation || "arrows",
                                    )}
                                    onChange={(event) =>
                                      updateAppearance(
                                        "navigation",
                                        event.currentTarget.value,
                                      )
                                    }
                                  >
                                    <option value="arrows">
                                      Left and right arrows
                                    </option>
                                    <option value="dots">Dots below</option>
                                  </select>
                                </label>
                              )}
                              {appearanceKey === "popup" && (
                                <>
                                  <label>
                                    Popup position
                                    <select
                                      name="position"
                                      value={String(appearanceValues.position)}
                                      onChange={(event) =>
                                        updateAppearance(
                                          "position",
                                          (
                                            event.currentTarget as HTMLSelectElement
                                          ).value,
                                        )
                                      }
                                    >
                                      <option value="left">Bottom left</option>
                                      <option value="right">
                                        Bottom right
                                      </option>
                                    </select>
                                  </label>
                                  <label>
                                    Show after
                                    <select
                                      name="delaySeconds"
                                      value={String(
                                        appearanceValues.delaySeconds,
                                      )}
                                      onChange={(event) =>
                                        updateAppearance(
                                          "delaySeconds",
                                          (
                                            event.currentTarget as HTMLSelectElement
                                          ).value,
                                        )
                                      }
                                    >
                                      {[0, 3, 5, 8, 12, 20].map((seconds) => (
                                        <option key={seconds} value={seconds}>
                                          {seconds} seconds
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                </>
                              )}
                              {appearanceKey === "grid" && (
                                <>
                                  <label>
                                    Desktop columns
                                    <select
                                      name="columns"
                                      value={String(appearanceValues.columns)}
                                      onChange={(event) =>
                                        updateAppearance(
                                          "columns",
                                          (
                                            event.currentTarget as HTMLSelectElement
                                          ).value,
                                        )
                                      }
                                    >
                                      {[2, 3, 4].map((columns) => (
                                        <option key={columns} value={columns}>
                                          {columns} columns
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                  <label>
                                    Rows
                                    <select
                                      name="rows"
                                      value={String(appearanceValues.rows || 4)}
                                      onChange={(event) =>
                                        updateAppearance(
                                          "rows",
                                          event.currentTarget.value,
                                        )
                                      }
                                    >
                                      {[1, 2, 3, 4, 5, 6, 8].map((rows) => (
                                        <option key={rows} value={rows}>
                                          {rows} rows
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                </>
                              )}
                              {(appearanceKey === "faq" ||
                                appearanceKey === "summary") && (
                                <label>
                                  Plan access
                                  <select
                                    name="plan"
                                    value={String(
                                      appearanceValues.plan || "FREE",
                                    )}
                                    onChange={(event) =>
                                      updateAppearance(
                                        "plan",
                                        event.currentTarget.value,
                                      )
                                    }
                                  >
                                    <option value="FREE">
                                      Free plan · available now
                                    </option>
                                    <option value="PAID">
                                      Paid plan · mark as paid
                                    </option>
                                  </select>
                                  <small>
                                    Paid marks this feature as paid and hides it
                                    in the storefront. Shopify subscription
                                    billing is not connected yet.
                                  </small>
                                </label>
                              )}
                              {appearanceKey === "faq" &&
                                [1, 2, 3].map((index) => (
                                  <fieldset
                                    className="kr-faq-editor"
                                    key={index}
                                  >
                                    <legend>Question {index}</legend>
                                    <label>
                                      Question
                                      <input
                                        name={`question${index}`}
                                        value={String(
                                          appearanceValues[
                                            `question${index}`
                                          ] || "",
                                        )}
                                        maxLength={140}
                                        onChange={(event) =>
                                          updateAppearance(
                                            `question${index}`,
                                            event.currentTarget.value,
                                          )
                                        }
                                      />
                                    </label>
                                    <label>
                                      Answer
                                      <textarea
                                        name={`answer${index}`}
                                        value={String(
                                          appearanceValues[`answer${index}`] ||
                                            "",
                                        )}
                                        maxLength={500}
                                        rows={3}
                                        onChange={(event) =>
                                          updateAppearance(
                                            `answer${index}`,
                                            event.currentTarget.value,
                                          )
                                        }
                                      />
                                    </label>
                                  </fieldset>
                                ))}
                              <div className="kr-editor-actions">
                                <s-stack direction="inline" gap="base">
                                  <s-button type="submit" variant="primary">
                                    Save changes
                                  </s-button>
                                </s-stack>
                              </div>
                            </div>
                          </Form>
                          {panel === "star-badge" && themeEditorUrls.badge && (
                            <s-button
                              href={themeEditorUrls.badge}
                              target="_top"
                            >
                              Add badge to product page
                            </s-button>
                          )}
                          {panel === "star-badge" && themeEditorUrls.embed && (
                            <s-button
                              href={themeEditorUrls.embed}
                              target="_top"
                            >
                              Enable collection badges
                            </s-button>
                          )}
                          {panel === "star-badge" && themeEditorUrls.badge && (
                            <p><a href={themeEditorUrls.badge} target="_top">Learn how to install manually ↗</a></p>
                          )}
                          {panel === "cards-carousel" &&
                            themeEditorUrls.cards && (
                              <s-button
                                href={themeEditorUrls.cards}
                                target="_top"
                              >
                                Add Cards Carousel to theme
                              </s-button>
                            )}
                          {panel === "testimonials-carousel" &&
                            themeEditorUrls.testimonials && (
                              <>
                                <s-paragraph>
                                  Opens the product theme editor with this app
                                  block ready to add. Choose its placement and
                                  save the theme to publish it.
                                </s-paragraph>
                                <s-button
                                  href={themeEditorUrls.testimonials}
                                  target="_top"
                                >
                                  Open theme editor to add testimonial carousel
                                </s-button>
                              </>
                            )}
                          {panel === "videos-carousel" &&
                            themeEditorUrls.videos && (
                              <s-button
                                href={themeEditorUrls.videos}
                                target="_top"
                              >
                                Add Videos Carousel to theme
                              </s-button>
                            )}
                          {panel === "popup-reviews" &&
                            themeEditorUrls.popup && (
                              <s-button
                                href={themeEditorUrls.popup}
                                target="_top"
                              >
                                Add Pop-up Reviews to theme
                              </s-button>
                            )}
                          {panel === "review-snippets" &&
                            themeEditorUrls.snippets && (
                              <s-button
                                href={themeEditorUrls.snippets}
                                target="_top"
                              >
                                Add Review Snippets to theme
                              </s-button>
                            )}
                          {panel === "reviews-grid" && themeEditorUrls.grid && (
                            <s-button href={themeEditorUrls.grid} target="_top">
                              Add Reviews Grid to theme
                            </s-button>
                          )}
                          {panel === "product-faq" && themeEditorUrls.faq && (
                            <s-button href={themeEditorUrls.faq} target="_top">
                              Add Product FAQ to theme
                            </s-button>
                          )}
                          {panel === "ai-review-summary" &&
                            themeEditorUrls.summary && (
                              <s-button
                                href={themeEditorUrls.summary}
                                target="_top"
                              >
                                Add AI Review Summary to theme
                              </s-button>
                            )}
                        </s-section>
                      </div>
                    </s-grid-item>
                    <s-grid-item>
                      <s-section heading="Live preview">
                        <div
                          className="kr-preview-toolbar"
                          role="group"
                          aria-label="Preview size"
                        >
                          <button
                            type="button"
                            aria-pressed={previewMode === "desktop"}
                            onClick={() => setPreviewMode("desktop")}
                          >
                            Desktop
                          </button>
                          <button
                            type="button"
                            aria-pressed={previewMode === "mobile"}
                            onClick={() => setPreviewMode("mobile")}
                          >
                            Mobile
                          </button>
                        </div>
                        <div
                          className={`kr-preview-viewport${previewMode === "mobile" ? " kr-preview-viewport--mobile" : ""}`}
                        >
                          {appearanceKey === "badge" ? (
                            <div className="kr-badge-preview">
                              <p>Product card preview</p>
                              <div className="kr-badge-preview__product">
                                <div className="kr-badge-preview__image">
                                  Product image
                                </div>
                                <strong>Everyday essential</strong>
                                <div
                                  className="kr-badge-preview__rating"
                                  style={{
                                    color: String(appearanceValues.textColor),
                                    fontSize: `${appearanceValues.fontSize}px`,
                                  }}
                                >
                                  <span
                                    style={{
                                      color: appearanceValues.usePrimaryStarColor ? settings.starColor : String(appearanceValues.starColor),
                                    }}
                                  >
                                    {"★".repeat(Math.round(4.8 * Number(appearanceValues.starCount || 5) / 5))}{"☆".repeat(Number(appearanceValues.starCount || 5) - Math.round(4.8 * Number(appearanceValues.starCount || 5) / 5))}
                                  </span>
                                  {appearanceValues.textDisplay !== "stars-only" && <span>{Number(appearanceValues.starCount || 5) === 5 ? "4.8 out of 5" : "4.8 rating"} · {String(appearanceValues.reviewText || "{{ n }} review/reviews").replace("{{ n }}", "24").replace("review/reviews", "reviews")}</span>}
                                </div>
                              </div>
                            </div>
                          ) : appearanceKey === "cards" ||
                            appearanceKey === "videos" ? (
                            <div
                              className="kr-carousel-preview kr-carousel-preview--cards"
                              style={{
                                color: String(appearanceValues.textColor),
                              }}
                            >
                              <h2>{String(appearanceValues.heading)}</h2>
                              <p>Reviews from verified shoppers</p>
                              <div
                                ref={previewTrack}
                                onScroll={({ currentTarget: track }) => {
                                  const first = track.children[0].getBoundingClientRect();
                                  const step = track.children[1].getBoundingClientRect().left - first.left;
                                  if (step > 0) setSlide(Math.max(0, Math.min(slideCount - 1, Math.round(track.scrollLeft / step))));
                                }}
                                className={`kr-carousel-preview__track${appearanceKey === "videos" ? " kr-carousel-preview__track--videos" : ""}`}
                                style={
                                  {
                                    "--kr-preview-card-width": `calc((100% - ${(Number(appearanceValues.columns || 3) - 1) * 16}px) / ${Number(appearanceValues.columns || 3)})`,
                                  } as React.CSSProperties
                                }
                              >
                                {cardPreviewReviews.map((review) => (
                                  <article
                                    key={review.name}
                                    style={{
                                      background: String(
                                        appearanceValues.cardColor,
                                      ),
                                    }}
                                  >
                                    {appearanceKey === "videos" && (
                                      <div className="kr-video-placeholder">
                                        <span>▶</span>
                                        <small>Customer video</small>
                                      </div>
                                    )}
                                    <div
                                      className="kr-carousel-preview__stars"
                                      style={{
                                        color: String(
                                          appearanceValues.starColor,
                                        ),
                                      }}
                                    >
                                      {"★".repeat(review.rating)}{"☆".repeat(5 - review.rating)}
                                    </div>
                                    <strong>{review.name}</strong>
                                    <small>{review.date}</small>
                                    <h3>{review.title}</h3>
                                    <p>{review.body}</p>
                                  </article>
                                ))}
                              </div>
                              <div
                                className="kr-preview-carousel-controls"
                                aria-label="Carousel controls preview"
                              >
                                {String(
                                  appearanceValues.navigation || "arrows",
                                ) === "dots" ? (
                                  previewDots("Review")
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      aria-label="Previous reviews"
                                      onClick={() => selectSlide(activeSlide - 1)}
                                    >
                                      ←
                                    </button>
                                    <button
                                      type="button"
                                      aria-label="Next reviews"
                                      onClick={() => selectSlide(activeSlide + 1)}
                                    >
                                      →
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          ) : appearanceKey === "testimonials" ? (
                            <div
                              className="kr-testimonial-preview"
                              style={{
                                color: String(appearanceValues.textColor),
                                background: String(appearanceValues.cardColor),
                              }}
                            >
                              <span className="kr-testimonial-preview__quote-mark">
                                “
                              </span>
                              <div
                                className="kr-carousel-preview__stars"
                                style={{
                                  color: String(appearanceValues.starColor),
                                }}
                              >
                                {"★".repeat(testimonial.rating)}{"☆".repeat(5 - testimonial.rating)}
                              </div>
                              <h2>{String(appearanceValues.heading)}</h2>
                              <blockquote>“{testimonial.body}”</blockquote>
                              <strong>{testimonial.name}</strong>
                              <small>{testimonial.date}</small>
                              <div className="kr-testimonial-preview__controls kr-preview-carousel-controls">
                                {String(
                                  appearanceValues.navigation || "arrows",
                                ) === "dots" ? (
                                  previewDots("Testimonial")
                                ) : (
                                  <>
                                    <button
                                      aria-label="Previous testimonial"
                                      onClick={() => selectSlide(activeSlide - 1)}
                                      type="button"
                                      style={{
                                        borderColor: String(
                                          appearanceValues.accentColor,
                                        ),
                                        color: String(
                                          appearanceValues.accentColor,
                                        ),
                                      }}
                                    >
                                      ←
                                    </button>
                                    <span>{activeSlide + 1} / {slideCount}</span>
                                    <button
                                      aria-label="Next testimonial"
                                      onClick={() => selectSlide(activeSlide + 1)}
                                      type="button"
                                      style={{
                                        borderColor: String(
                                          appearanceValues.accentColor,
                                        ),
                                        color: String(
                                          appearanceValues.accentColor,
                                        ),
                                      }}
                                    >
                                      →
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          ) : appearanceKey === "popup" ? (
                            <div className="kr-popup-preview">
                              <div
                                className="kr-popup-preview__toast"
                                style={{
                                  color: String(appearanceValues.textColor),
                                  background: String(
                                    appearanceValues.cardColor,
                                  ),
                                  borderColor: String(
                                    appearanceValues.accentColor,
                                  ),
                                }}
                              >
                                <span
                                  className="kr-carousel-preview__stars"
                                  style={{
                                    color: String(appearanceValues.starColor),
                                  }}
                                >
                                  ★★★★★
                                </span>
                                <strong>
                                  {String(appearanceValues.heading)}
                                </strong>
                                <p>{sampleReviews[0].body}</p>
                                <small>— {sampleReviews[0].name}</small>
                                <button
                                  onClick={() => reviewDialog.current?.showModal()}
                                  type="button"
                                  style={{
                                    background: String(
                                      appearanceValues.accentColor,
                                    ),
                                  }}
                                >
                                  Read review
                                </button>
                              </div>
                              <small>
                                Preview ·{" "}
                                {appearanceValues.position === "left"
                                  ? "bottom left"
                                  : "bottom right"}{" "}
                                · appears after {appearanceValues.delaySeconds}s
                              </small>
                            </div>
                          ) : appearanceKey === "snippets" ? (
                            <div
                              className="kr-snippet-preview"
                              style={{
                                color: String(appearanceValues.textColor),
                                background: String(appearanceValues.cardColor),
                              }}
                            >
                              <span
                                className="kr-carousel-preview__stars"
                                style={{
                                  color: String(appearanceValues.starColor),
                                }}
                              >
                                ★★★★★
                              </span>
                              <h2>{String(appearanceValues.heading)}</h2>
                              <blockquote>“{sampleReviews[0].body}”</blockquote>
                              <strong>{sampleReviews[0].name}</strong>
                              <small>{sampleReviews[0].date}</small>
                              <button type="button" onClick={() => reviewDialog.current?.showModal()}>Read all reviews →</button>
                            </div>
                          ) : appearanceKey === "grid" ? (
                            <div
                              className="kr-carousel-preview kr-grid-preview"
                              style={
                                {
                                  color: String(appearanceValues.textColor),
                                  "--kr-grid-columns": Number(
                                    appearanceValues.columns,
                                  ),
                                  "--kr-grid-rows": Number(
                                    appearanceValues.rows || 4,
                                  ),
                                } as React.CSSProperties
                              }
                            >
                              <h2>{String(appearanceValues.heading)}</h2>
                              <p>
                                {appearanceValues.columns} columns ×{" "}
                                {appearanceValues.rows || 4} rows
                              </p>
                              <div className="kr-grid-preview__cards">
                                {cardPreviewReviews
                                  .slice(
                                    0,
                                    Number(appearanceValues.columns || 3) *
                                      Number(appearanceValues.rows || 4),
                                  )
                                  .map((review) => (
                                    <article
                                      key={review.name}
                                      style={{
                                        background: String(
                                          appearanceValues.cardColor,
                                        ),
                                      }}
                                    >
                                      <div
                                        className="kr-carousel-preview__stars"
                                        style={{
                                          color: String(
                                            appearanceValues.starColor,
                                          ),
                                        }}
                                      >
                                        {"★".repeat(review.rating)}{"☆".repeat(5 - review.rating)}
                                      </div>
                                      <strong>{review.name}</strong>
                                      <small>{review.date}</small>
                                      <h3>{review.title}</h3>
                                      <p>{review.body}</p>
                                    </article>
                                  ))}
                              </div>
                            </div>
                          ) : appearanceKey === "faq" ? (
                            <div
                              className="kr-paid-preview"
                              style={{
                                color: String(appearanceValues.textColor),
                                background: String(appearanceValues.cardColor),
                              }}
                            >
                              <h3>{String(appearanceValues.heading)}</h3>
                              {[1, 2, 3].map((index) => (
                                <details key={index} open={index === 1}>
                                  <summary>
                                    {String(
                                      appearanceValues[`question${index}`] ||
                                        "Product question",
                                    )}
                                  </summary>
                                  <p>
                                    {String(
                                      appearanceValues[`answer${index}`] ||
                                        "Add an answer in the settings panel.",
                                    )}
                                  </p>
                                </details>
                              ))}
                            </div>
                          ) : appearanceKey === "summary" ? (
                            <div
                              className="kr-paid-preview"
                              style={{
                                color: String(appearanceValues.textColor),
                                background: String(appearanceValues.cardColor),
                              }}
                            >
                              <h3>{String(appearanceValues.heading)}</h3>
                              <strong
                                style={{
                                  color: String(appearanceValues.starColor),
                                }}
                              >
                                ★★★★★{"\u3000"}4.8 / 5
                              </strong>
                              <p>
                                Shoppers often praise the quality, comfort, and
                                ease of everyday use. Reviews mention checking
                                the size guide before ordering.
                              </p>
                              <small>
                                Summary from approved product reviews · preview
                              </small>
                            </div>
                          ) : null}
                        {(appearanceKey === "popup" || appearanceKey === "snippets") && (
                          <dialog ref={reviewDialog} className="kr-preview-dialog" aria-label="Review preview">
                            {(appearanceKey === "popup" ? sampleReviews.slice(0, 1) : cardPreviewReviews).map(review => (
                              <article key={review.name}>
                                <h3>{review.title}</h3>
                                <strong>{review.name} - {review.rating}/5</strong>
                                <p>{review.body}</p>
                              </article>
                            ))}
                            <button type="button" onClick={() => reviewDialog.current?.close()}>Close</button>
                          </dialog>
                        )}
                        </div>
                      </s-section>
                    </s-grid-item>
                  </s-grid>
                </div>
              </>
                  )}
              </>
            ) : modalPanel ? (
              <ui-modal
                id="kr-widget-customize-modal"
                variant="max"
                src={`/app/settings?panel=${encodeURIComponent(modalPanel)}&edit=1&popup=1`}
                ref={(node) => {
                  const modal = node as
                    | (HTMLElement & { show?: () => Promise<void> })
                    | null;
                  if (!modal || modal.dataset.opened === "true") return;
                  modal.dataset.opened = "true";
                  modal.addEventListener("hide", () => closeModal());
                  void modal.show?.();
                }}
              >
                <ui-title-bar title={modalTitle} />
              </ui-modal>
            ) : null}
            </>
          ) : appearanceKey ? (
              <s-section
                heading={
                  panel === "star-badge"
                    ? "Star rating badge"
                    : selectedWidget?.[1] || "Widget customization"
                }
              >
                <s-paragraph>
                  {panel === "star-badge"
                    ? "Control the rating badge used on product pages, collections, and product cards from one preview-and-save screen."
                    : `Customize the ${selectedWidget?.[1] || "review widget"} appearance and preview changes before adding it to your theme.`}
                </s-paragraph>
                <s-stack gap="base">
                  <s-badge tone="success">Available</s-badge>
                  <Link
                    className="kr-settings-router-button kr-settings-router-button--primary"
                    to={`/app/widgets?panel=${panel}&edit=1`}
                  >
                    Customize {selectedWidget?.[1] || "badge"}
                  </Link>
                  {panel === "cards-carousel" && themeEditorUrls.cards && (
                    <s-button href={themeEditorUrls.cards} target="_top">
                      Add Cards Carousel to theme
                    </s-button>
                  )}
                  {panel === "testimonials-carousel" &&
                    themeEditorUrls.testimonials && (
                      <s-button
                        href={themeEditorUrls.testimonials}
                        target="_top"
                      >
                        Add Testimonials Carousel to theme
                      </s-button>
                    )}
                  {panel === "videos-carousel" && themeEditorUrls.videos && (
                    <s-button href={themeEditorUrls.videos} target="_top">
                      Add Videos Carousel to theme
                    </s-button>
                  )}
                  {panel === "popup-reviews" && themeEditorUrls.popup && (
                    <s-button href={themeEditorUrls.popup} target="_top">
                      Add Pop-up Reviews to theme
                    </s-button>
                  )}
                  {panel === "review-snippets" && themeEditorUrls.snippets && (
                    <s-button href={themeEditorUrls.snippets} target="_top">
                      Add Review Snippets to theme
                    </s-button>
                  )}
                  {panel === "reviews-grid" && themeEditorUrls.grid && (
                    <s-button href={themeEditorUrls.grid} target="_top">
                      Add Reviews Grid to theme
                    </s-button>
                  )}
                  {panel === "product-faq" && themeEditorUrls.faq && (
                    <s-button href={themeEditorUrls.faq} target="_top">
                      Add Product FAQ to theme
                    </s-button>
                  )}
                  {panel === "ai-review-summary" && themeEditorUrls.summary && (
                    <s-button href={themeEditorUrls.summary} target="_top">
                      Add AI Review Summary to theme
                    </s-button>
                  )}
                </s-stack>
              </s-section>
          ) : selectedWidget ? (
            <s-section heading={selectedWidget[1]}>
              <s-banner tone="info">
                This widget is planned for a later release.
              </s-banner>
              <Link
                className="kr-settings-router-button"
                to="/app/widgets"
              >
                Back to available widgets
              </Link>
            </s-section>
          ) : panel === "branding" ? (
            <div className="kr-preference-page">
              <header className="kr-settings-hero"><span className="kr-settings-hero__icon" aria-hidden="true">◈</span><div><span className="kr-settings-hero__eyebrow">STORE IDENTITY</span><h2>Branding</h2><p>Set a consistent color and rating style for your storefront widgets and customer emails.</p></div></header>
              <Form method="post" className="kr-preference-form">
                <input type="hidden" name="intent" value="save-branding" />
                <section className="kr-email-card kr-preference-card">
                  <div><h3>Color</h3><p>Primary color used for stars, buttons, links, and link buttons on widgets and emails.</p></div>
                  <label className="kr-preference-color">Primary color <span className="kr-preference-color__control"><input aria-label="Primary color" type="color" name="primaryColor" defaultValue={branding.primaryColor} /><code>{branding.primaryColor.toUpperCase()}</code></span></label>
                </section>
                <section className="kr-email-card kr-preference-card"><div><h3>Branding</h3><p>Choose the rating symbol shoppers see in widgets.</p></div><label>Rating icon<select name="ratingIcon" defaultValue={branding.ratingIcon}><option value="star">Star (Default)</option><option value="heart">Heart</option></select><small>This will be used in widgets.</small></label></section>
                <section className="kr-email-card kr-preference-card"><div><h3>Store logo</h3><p>Update your logo in Email styling settings.</p></div><Link className="kr-collect-action" to="/app/settings?panel=email-templates">Open email styling</Link></section>
                <section className="kr-email-card kr-preference-card"><div><h3>Store home page</h3><p>For headless stores, use a custom destination for links to your store’s home page.</p></div><label>Custom home page URL <input type="url" name="storeHomeUrl" defaultValue={branding.storeHomeUrl} placeholder="https://your-store.com" /></label></section>
                {result && "error" in result && result.error && <s-banner tone="critical">{result.error}</s-banner>}
                {saved && <s-banner tone="success">Branding settings saved.</s-banner>}
                <div className="kr-email-actions"><s-button type="submit" variant="primary" disabled={navigation.state !== "idle"}>{navigation.state !== "idle" ? "Saving…" : "Save"}</s-button></div>
              </Form>
            </div>
          ) : panel === "language" ? (
            <div className="kr-preference-page">
              <header className="kr-settings-hero"><span className="kr-settings-hero__icon" aria-hidden="true">文</span><div><span className="kr-settings-hero__eyebrow">LANGUAGE & REGION</span><h2>Language</h2><p>Choose the language and date format used by the app and customer-facing review widgets.</p></div></header>
              <Form method="post" className="kr-preference-form">
                <input type="hidden" name="intent" value="save-language" />
                <section className="kr-email-card kr-preference-card"><div><h3>Admin language</h3><p>Language used in the KR Reviews admin.</p></div><label>Admin language<select name="adminLanguage" defaultValue="en" disabled><option value="en">English (Default)</option></select><small>English is currently the available admin language.</small></label></section>
                <section className="kr-email-card kr-preference-card"><div><h3>Widget and customer emails language</h3><p>Match this to the Default Published Language in Shopify.</p><a href={`https://admin.shopify.com/store/${encodeURIComponent(shop.replace(/\.myshopify\.com$/, ""))}/settings/languages`} target="_top">Manage Shopify language settings ↗</a></div><label>Customer language<select name="customerLanguage" defaultValue="en-US" disabled><option value="en-US">English (U.S.) (Default)</option></select><small>English is currently the available widget and email language.</small></label></section>
                <section className="kr-email-card kr-preference-card"><div><h3>Date and location format</h3><p>Choose how review dates appear in storefront widgets.</p></div><label>Date format<select name="dateFormat" defaultValue={language.dateFormat}><option value="MM/DD/YYYY">Full year · American format · mm/dd/yyyy</option><option value="DD/MM/YYYY">Full year · day/month/year · dd/mm/yyyy</option><option value="YYYY-MM-DD">Full year · ISO format · yyyy-mm-dd</option></select></label></section>
                {saved && <s-banner tone="success">Language settings saved.</s-banner>}
                <div className="kr-email-actions"><s-button type="submit" variant="primary" disabled={navigation.state !== "idle"}>{navigation.state !== "idle" ? "Saving…" : "Save"}</s-button></div>
              </Form>
            </div>
          ) : panel === "email-templates" ? (
            <div className="kr-email-settings">
              {!popup && <header className="kr-settings-hero kr-settings-hero--email">
                <span className="kr-settings-hero__icon" aria-hidden="true">✉</span>
                <div>
                  <span className="kr-settings-hero__eyebrow">CUSTOMER EMAILS</span>
                  <h2>Email templates</h2>
                  <p>Edit the content for each customer email. Enable or disable each email in Collect Reviews → Email → Manage.</p>
                </div>
              </header>}
              {!resendConfigured && <s-banner tone="warning">Email preferences are saved, but delivery needs <code>RESEND_API_KEY</code> and <code>REVIEW_REQUEST_FROM_EMAIL</code> configured on the server.</s-banner>}
              {!(emailTemplateModal && popup) && <div className="kr-email-settings__form">
                {([
                  ["request", "Review request", "Send the product review invitation."],
                  ["requestReminder", "Review request reminder", "Follow up when a customer has not submitted a review."],
                  ["photoRequestReminder", "Photo request reminder", "Ask customers to add a photo or video to their review."],
                  ["photoDiscountReminder", "Discount reminder for photo review", "Remind eligible customers about their photo review reward."],
                  ["productReviewThankyou", "Thank-you email for product review", "Confirm that a product review was received."],
                  ["storeReviewThankyou", "Thank-you email for store review", "Confirm that a store review was received."],
                  ["reviewReply", "Review reply email", "Notify a reviewer when the store replies."],
                ] as const).map(([key, title, description]) => (
                  <section className="kr-email-card kr-email-template-row" key={key}>
                    <div><h3>{title}</h3><p>{description}</p></div>
                    <Link className="kr-collect-action" to={`/app/settings?panel=email-templates&template=${key}&editTemplate=1`}>Edit template</Link>
                  </section>
                ))}
                <section className="kr-email-card">
                  <div className="kr-email-card__heading"><div><h3>Email appearance and fallback</h3><p>Shared options for supported email messages.</p></div></div>
                  <Form method="post" className="kr-email-accordion__body">
                    <input type="hidden" name="intent" value="save-email-template-style" />
                    <div className="kr-email-toggle-list">
                      <label><input type="checkbox" name="storeReviewFallback" defaultChecked={emailTemplates.storeReviewFallback} /><span><strong>Store review fallback</strong><small>Keep a store-level review link available when a product link is missing.</small></span></label>
                      <label><input type="checkbox" name="smartStyling" defaultChecked={emailTemplates.smartStyling} /><span><strong>Smart styling</strong><small>Use a clean, responsive KR Reviews email layout.</small></span></label>
                      <label><input type="checkbox" name="smartEmailTemplate" defaultChecked={emailTemplates.smartEmailTemplate} /><span><strong>Smart email template</strong><small>Apply the formatted template to email messages.</small></span></label>
                    </div>
                    <label className="kr-email-logo-field">Store logo URL<input type="url" name="brandLogoUrl" defaultValue={String(emailTemplates.brandLogoUrl || "")} placeholder="https://your-store.com/logo.png" /><small>Use an HTTPS image URL. This logo appears at the top of styled customer emails.</small></label>
                    {result && "error" in result && result.error && <s-banner tone="critical">{result.error}</s-banner>}
                    {emailTemplateSaved === "style" && <s-banner tone="success">Email appearance settings saved.</s-banner>}
                    <div className="kr-email-actions"><s-button type="submit" variant="primary" disabled={navigation.state !== "idle"}>Save appearance settings</s-button></div>
                  </Form>
                </section>
              </div>}
              {emailTemplateModal && popup && (() => {
                const key = emailTemplateFocus;
                const title = ({ request: "Review request", requestReminder: "Review request reminder", photoRequestReminder: "Photo request reminder", photoDiscountReminder: "Discount reminder for photo review", productReviewThankyou: "Thank-you email for product review", storeReviewThankyou: "Thank-you email for store review", reviewReply: "Review reply email" } as Record<string, string>)[key] || "Email template";
                return <div className="kr-email-editor-page">
                  <header className="kr-email-editor-page__header"><div><span className="kr-settings-hero__eyebrow">EMAIL TEMPLATE</span><h2>{title}</h2><p>Edit the message and see a shopper preview as you type.</p></div></header>
                  <div className="kr-email-live-editor">
                    <section className="kr-email-card kr-email-live-editor__controls">
                      <Form method="post" className="kr-email-accordion__body">
                        <input type="hidden" name="intent" value="save-email-template" />
                        <input type="hidden" name="templateKey" value={key} />
                        <label>Subject line<input name={`${key}Subject`} value={emailTemplateDraft.subject} onChange={(event) => { const value = event.currentTarget.value; setEmailTemplateDraft((current) => ({ ...current, subject: value })); }} maxLength={150} /></label>
                        <label>Email heading<input name={`${key}Heading`} value={emailTemplateDraft.heading} onChange={(event) => { const value = event.currentTarget.value; setEmailTemplateDraft((current) => ({ ...current, heading: value })); }} maxLength={120} /></label>
                        <label>Message<textarea name={`${key}Message`} value={emailTemplateDraft.message} onChange={(event) => { const value = event.currentTarget.value; setEmailTemplateDraft((current) => ({ ...current, message: value })); }} maxLength={1000} rows={5} /></label>
                        <label>Button text<input name={`${key}Button`} value={emailTemplateDraft.button} onChange={(event) => { const value = event.currentTarget.value; setEmailTemplateDraft((current) => ({ ...current, button: value })); }} maxLength={60} /></label>
                        <p className="kr-email-help">Available placeholders: <code>{"{{ customer_name }}"}</code>, <code>{"{{ product_title }}"}</code>{key === "reviewReply" && <> and <code>{"{{ reply }}"}</code></>}.</p>
                        {emailTemplateSaved === key && <s-banner tone="success">Template saved.</s-banner>}
                        <div className="kr-email-actions"><s-button type="submit" variant="primary" disabled={navigation.state !== "idle"}>{navigation.state !== "idle" ? "Saving…" : "Save"}</s-button></div>
                      </Form>
                    </section>
                    <section className="kr-email-live-editor__preview-wrap" aria-label="Live email preview">
                      <div className="kr-email-live-editor__preview-label">LIVE PREVIEW · SAMPLE CUSTOMER</div>
                      <article className="kr-email-preview">
                        <header><span>KR Reviews</span><small>{emailExampleText(emailTemplateDraft.subject)}</small></header>
                        <div className="kr-email-preview__body">
                          <h3>{emailExampleText(emailTemplateDraft.heading)}</h3>
                          <p>{emailExampleText(emailTemplateDraft.message)}</p>
                          <button type="button" disabled>{emailTemplateDraft.button || "Button"}</button>
                          <p className="kr-email-preview__signoff">Thanks,<br />KR Reviews</p>
                        </div>
                      </article>
                    </section>
                  </div>
                </div>;
              })()}
              {emailTemplateModal && !popup && <ui-modal
                id="kr-email-template-editor-modal"
                variant="max"
                src={`/app/settings?panel=email-templates&template=${encodeURIComponent(emailTemplateFocus)}&editTemplate=1&popup=1${returnToCollectEmail ? "&returnTo=collect-email" : ""}`}
                ref={(node) => {
                  const modal = node as (HTMLElement & { show?: () => Promise<void> }) | null;
                  if (!modal || modal.dataset.opened === "true") return;
                  modal.dataset.opened = "true";
                  modal.addEventListener("hide", () => navigate(returnToCollectEmail ? "/app/collect-reviews?tab=overview" : "/app/settings?panel=email-templates"));
                  void modal.show?.();
                }}
              >
                <ui-title-bar title="Edit email template" />
              </ui-modal>}
            </div>
          ) : panel === "import" ? (
            <div className="kr-import-page">
              <header className="kr-settings-hero kr-settings-hero--import">
                <span className="kr-settings-hero__icon" aria-hidden="true">⇧</span>
                <div><span className="kr-settings-hero__eyebrow">BRING YOUR FEEDBACK</span><h2>Import reviews</h2><p>Bring reviews from another platform or transfer approved reviews from another KR Reviews store.</p></div>
              </header>
              <section className="kr-email-card">
                <div className="kr-email-card__heading"><div><h3>Import from another review platform</h3><p>Export reviews as a CSV from your current provider, then upload the file here.</p></div></div>
                <ol className="kr-import-steps"><li>Export product reviews as CSV from your review platform.</li><li>Include product ID, product handle, or exact product title to match reviews to this store’s products.</li><li>Drop the CSV file below. Imported reviews stay pending until you approve them.</li></ol>
                <p className="kr-email-help">Accepted columns include common names such as <code>product_handle</code>, <code>reviewer_name</code>, <code>rating</code>, <code>review_title</code>, <code>review_body</code>, and <code>reviewer_email</code>. Files can contain up to 500 reviews (2 MB).</p>
                <Form method="post" encType="multipart/form-data" className="kr-import-upload">
                  <input type="hidden" name="intent" value="import-reviews" />
                  <label className="kr-import-dropzone" htmlFor="review-import-file"><span aria-hidden="true">⇧</span><strong>Choose a CSV file or drop it here</strong><small>CSV format · 2 MB maximum</small><input id="review-import-file" type="file" name="file" accept=".csv,text/csv" required onChange={(event) => setImportFileName(event.currentTarget.files?.[0]?.name || "")} /></label>
                  {importFileName && <p className="kr-import-filename">Selected: {importFileName}</p>}
                  <s-button type="submit" variant="primary">Import CSV reviews</s-button>
                </Form>
              </section>
              <section className="kr-email-card">
                <div className="kr-email-card__heading"><div><h3>Transfer from another KR Reviews store</h3><p>Securely move approved product reviews between two stores where this app is installed.</p></div><span className="kr-settings-status">One-time transfer</span></div>
                <div className="kr-import-transfer-grid">
                <div><h4>On the source store</h4><p>Open Settings → Import reviews and generate a one-time transfer code. It expires in 30 minutes and can be used once. Each transfer can include up to 500 approved reviews.</p><Form method="post"><input type="hidden" name="intent" value="create-review-transfer-code" /><s-button type="submit">Generate transfer code</s-button></Form>{result && "transferCode" in result && <div className="kr-import-code"><strong>{result.transferCode}</strong><small>Copy this code into the destination store before it expires.</small></div>}</div>
                  <div><h4>On the destination store</h4><p>Enter the code from the source store. Products are matched by exact product title; unmatched or ambiguous products are skipped. Reviewer email addresses are not copied.</p><Form method="post"><input type="hidden" name="intent" value="import-kr-reviews" /><label>One-time transfer code<input name="transferCode" autoComplete="off" maxLength={32} minLength={32} required placeholder="32-character code" /></label><s-button type="submit" variant="primary">Import from KR Reviews</s-button></Form></div>
                </div>
              </section>
              {result && "error" in result && <s-banner tone="critical">{result.error}</s-banner>}
              {result && "success" in result && <s-banner tone="success">{result.success} <Link to="/app/reviews?tab=pending">Open pending reviews</Link></s-banner>}
            </div>
          ) : panel === "coupons" ? (
            <div className="kr-reward-page">
              <header className="kr-settings-hero kr-settings-hero--reward">
                <span className="kr-settings-hero__icon" aria-hidden="true">
                  ％
                </span>
                <div>
                  <span className="kr-settings-hero__eyebrow">
                    SHOPPER REWARDS
                  </span>
                  <h2>Thank customers for sharing their experience</h2>
                  <p>
                    Offer a discount after a review is submitted and give
                    shoppers a reason to come back.
                  </p>
                </div>
                <span
                  className={`kr-settings-status ${couponSettings.enabled ? "is-enabled" : ""}`}
                >
                  {couponSettings.enabled ? "● Active" : "○ Not active"}
                </span>
              </header>
              <div className="kr-reward-layout">
                <section className="kr-reward-card">
                  <div className="kr-reward-card__heading">
                    <div>
                      <h3>Photo and video review coupon</h3>
                      <p>Set the default reward. Shopify creates a unique code when a shopper submits a product review with media.</p>
                    </div>
                    <span aria-hidden="true">✦</span>
                  </div>
                  <Form method="post" className="kr-reward-form">
                    <input type="hidden" name="intent" value="save-coupon" />
                    <label className="kr-reward-toggle">
                      <input
                        type="checkbox"
                        name="enabled"
                        defaultChecked={couponSettings.enabled}
                      />
                      <span>Reward reviews that include a photo or video</span>
                    </label>
                    <label>
                      Coupon code prefix
                      <input
                        name="code"
                        defaultValue={couponSettings.code}
                        placeholder="KRPHOTO"
                        maxLength={20}
                      />
                    </label>
                    <div className="kr-reward-fields-row">
                      <label>
                        Discount type
                        <select name="discountType" defaultValue={couponSettings.discountType}>
                          <option value="PERCENTAGE">Percentage off</option>
                          <option value="FIXED_AMOUNT">Amount off</option>
                        </select>
                      </label>
                      <label>
                        Discount value
                        <input name="discountValue" type="number" min="1" step="0.01" max={couponSettings.discountType === "PERCENTAGE" ? 100 : undefined} defaultValue={couponSettings.discountValue} required />
                      </label>
                    </div>
                    <div className="kr-reward-fields-row">
                      <label>
                        Minimum order amount <small>0 means no minimum</small>
                        <input name="minimumOrderAmount" type="number" min="0" step="0.01" defaultValue={couponSettings.minimumOrderAmount} />
                      </label>
                      <label>
                        Coupon expires after (days)
                        <input name="expiresAfterDays" type="number" min="1" max="365" step="1" defaultValue={couponSettings.expiresAfterDays} required />
                      </label>
                    </div>
                    <label>
                      Thank-you message
                      <textarea
                        name="message"
                        defaultValue={
                          couponSettings.message ||
                          "Thanks for sharing your experience! Enjoy this offer on your next order."
                        }
                        maxLength={180}
                        rows={3}
                      />
                    </label>
                    <p className="kr-reward-help">Each eligible product review gets a unique code, limited to one use and valid for the expiry period above. The shopper sees an “Apply discount” link after submitting. The discount is available at checkout on their next order.</p>
                    <div className="kr-reward-actions">
                      <s-button
                        type="submit"
                        variant="primary"
                        disabled={navigation.state !== "idle"}
                      >
                        {navigation.state !== "idle"
                          ? "Saving…"
                          : "Save coupon offer"}
                      </s-button>
                    </div>
                  </Form>
                  {result && "error" in result && (
                    <s-banner tone="critical">{result.error}</s-banner>
                  )}
                  {result && "success" in result && (
                    <s-banner tone="success">{result.success}</s-banner>
                  )}
                </section>
                <aside className="kr-reward-preview-wrap">
                  <span className="kr-settings-hero__eyebrow">
                    SHOPPER PREVIEW
                  </span>
                  <div className="kr-reward-preview">
                    <span className="kr-reward-preview__icon">✓</span>
                    <strong>Thanks for your review!</strong>
                    <p>
                      {couponSettings.message ||
                        "Thanks for sharing your experience! Enjoy this offer on your next order."}
                    </p>
                    <span className="kr-reward-preview__code">
                      {couponSettings.code || "KRPHOTO"}-••••••••••
                    </span>
                    <span className="kr-reward-preview__link">
                      Apply discount →
                    </span>
                  </div>
                  <p className="kr-reward-preview__caption">Shown after a product review that includes a photo or video is submitted.</p>
                </aside>
              </div>
              <div className="kr-reward-steps-card">
                <strong>How it works</strong>
                <ol>
                  <li>Configure the discount value, expiry, and optional minimum order above.</li>
                  <li>Enable the reward and save. Shopify will create a unique single-use code for each photo or video review.</li>
                  <li>The shopper can apply the code to their next order from the review confirmation.</li>
                </ol>
                <a
                  href={discountsUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  View created discounts in Shopify ↗
                </a>
              </div>
            </div>
          ) : panel === "referrals" ? (
            <div className="kr-reward-page">
              <header className="kr-settings-hero kr-settings-hero--referral">
                <span className="kr-settings-hero__icon" aria-hidden="true">
                  ↗
                </span>
                <div>
                  <span className="kr-settings-hero__eyebrow">
                    SHOPPER REWARDS
                  </span>
                  <h2>Make it easy for happy customers to share</h2>
                  <p>
                    Give customers a ready-to-share offer link that applies your
                    Shopify discount code.
                  </p>
                </div>
                <span
                  className={`kr-settings-status ${referralSettings.enabled ? "is-enabled" : ""}`}
                >
                  {referralSettings.enabled ? "● Active" : "○ Not active"}
                </span>
              </header>
              <div className="kr-reward-layout">
                <section className="kr-reward-card">
                  <div className="kr-reward-card__heading">
                    <div>
                      <h3>Referral offer</h3>
                      <p>
                        Configure a shared code for customers to pass along.
                      </p>
                    </div>
                    <span aria-hidden="true">↗</span>
                  </div>
                  <Form method="post" className="kr-reward-form">
                    <input type="hidden" name="intent" value="save-referral" />
                    <label className="kr-reward-toggle">
                      <input
                        type="checkbox"
                        name="enabled"
                        defaultChecked={referralSettings.enabled}
                      />
                      <span>Enable the referral offer</span>
                    </label>
                    <label>
                      Shopify discount code
                      <input
                        name="code"
                        defaultValue={referralSettings.code}
                        placeholder="SHARE10"
                        maxLength={50}
                      />
                    </label>
                    <label>
                      Share message
                      <textarea
                        name="message"
                        defaultValue={
                          referralSettings.message ||
                          "Share this offer with someone who would love our products."
                        }
                        maxLength={180}
                        rows={3}
                      />
                    </label>
                    <p className="kr-reward-help">
                      Create the discount in Shopify first. Everyone shares the
                      same code; this version does not attribute redemptions to
                      individual referrers.
                    </p>
                    <div className="kr-reward-actions">
                      <s-button
                        type="submit"
                        variant="primary"
                        disabled={navigation.state !== "idle"}
                      >
                        {navigation.state !== "idle"
                          ? "Saving…"
                          : "Save referral offer"}
                      </s-button>
                    </div>
                  </Form>
                  {result && "error" in result && (
                    <s-banner tone="critical">{result.error}</s-banner>
                  )}
                  {result && "success" in result && (
                    <s-banner tone="success">{result.success}</s-banner>
                  )}
                </section>
                <aside className="kr-reward-preview-wrap">
                  <span className="kr-settings-hero__eyebrow">
                    SHAREABLE LINK
                  </span>
                  <div className="kr-reward-preview kr-reward-preview--referral">
                    <span className="kr-reward-preview__icon">↗</span>
                    <strong>
                      {referralSettings.message ||
                        "Share this offer with a friend"}
                    </strong>
                    <span className="kr-reward-preview__code">
                      {referralSettings.code || "SHARE10"}
                    </span>
                    <code>
                      {referralUrl ||
                        "Your link appears here when the offer is enabled."}
                    </code>
                    <button
                      type="button"
                      className="kr-referral-copy"
                      disabled={!referralUrl}
                      onClick={() =>
                        navigator.clipboard?.writeText(referralUrl)
                      }
                    >
                      Copy share link
                    </button>
                  </div>
                  <p className="kr-reward-preview__caption">
                    Shopify reports discount usage in its Discounts analytics.
                  </p>
                </aside>
              </div>
            </div>
          ) : panel === "integrations" ? (
            <div className="kr-integrations-page">
              {selectedIntegration && provider ? (
                <>
                  <Link className="kr-integration-back" to="/app/settings?panel=integrations">← Back to integrations</Link>
                  <header className="kr-integration-detail__header">
                    <img src={selectedIntegration.logo} alt="" />
                    <div><h2>{selectedIntegration.name}</h2><div className="kr-integration-chips">{selectedIntegration.uses.map((use) => <span key={use}>{use}</span>)}</div></div>
                  </header>
                  <section className="kr-integration-description">
                    <h3>Description</h3>
                    <p>{selectedIntegration.description}</p>
                  </section>
                  <section className="kr-integration-setup">
                    <h3>Set up {selectedIntegration.name}</h3>
                    <p>Install or open {selectedIntegration.name} in Shopify, then complete its channel and automation setup.</p>
                    <div className="kr-integration-setup__actions">
                      <a className="kr-settings-router-button kr-settings-router-button--primary" href={selectedIntegration.setupUrl} target="_blank" rel="noreferrer">Set up {selectedIntegration.name}</a>
                      <a href={selectedIntegration.learnUrl} target="_blank" rel="noreferrer">Learn more ↗</a>
                    </div>
                  </section>
                  <section className="kr-integration-preferences">
                    <div className="kr-integration-preferences__heading"><h3>Review request notifications</h3>{integrationChannels[provider] ? <s-badge tone="warning">Connection required</s-badge> : <s-badge>Disabled</s-badge>}</div>
                    <Form method="post">
                      <input type="hidden" name="intent" value="save-integration-preference" />
                      <input type="hidden" name="provider" value={provider} />
                      <fieldset className="kr-integration-radio-group">
                        <legend>{selectedIntegration.settingLabel}</legend>
                        <label><input type="radio" name="enabled" value="enabled" defaultChecked={integrationChannels[provider]} onChange={(event) => event.currentTarget.form?.requestSubmit()} /><span>{selectedIntegration.settingLabel}</span></label>
                        <label><input type="radio" name="enabled" value="disabled" defaultChecked={!integrationChannels[provider]} onChange={(event) => event.currentTarget.form?.requestSubmit()} /><span>Disabled</span></label>
                      </fieldset>
                    </Form>
                    {integrationChannels[provider] && <s-banner tone="warning">Your preference is saved, but KR Reviews does not yet send review requests directly through {selectedIntegration.name}. Complete the provider setup; direct event delivery requires a future provider connection.</s-banner>}
                  </section>
                </>
              ) : (
                <>
                  <header className="kr-settings-hero kr-settings-hero--integrations">
                    <div><span className="kr-settings-hero__eyebrow">INTEGRATIONS</span><h2>Connect the tools your shoppers already use</h2><p>Choose a provider to view its channels and setup options.</p></div>
                  </header>
                  <section className="kr-integrations-grid" aria-label="Available integrations">
                    {(Object.entries(INTEGRATION_DETAILS) as Array<[keyof typeof INTEGRATION_DETAILS, (typeof INTEGRATION_DETAILS)[keyof typeof INTEGRATION_DETAILS]]>).map(([id, integration]) => (
                      <Link className="kr-integration-card" to={`/app/settings?panel=integrations&provider=${id}`} key={id}>
                        <img className="kr-integration-card__logo" src={integration.logo} alt={`${integration.name} logo`} loading="lazy" />
                        <h3>{integration.name}</h3>
                        <div className="kr-integration-chips">{integration.uses.map((use) => <span key={use}>{use}</span>)}</div>
                        <p>{integration.description}</p>
                      </Link>
                    ))}
                  </section>
                </>
              )}
            </div>
          ) : panel === "pricing" ? (
            <div className="kr-pricing-page">
              <header className="kr-settings-hero kr-settings-hero--pricing">
                <span className="kr-settings-hero__icon" aria-hidden="true">
                  ✦
                </span>
                <div>
                  <span className="kr-settings-hero__eyebrow">
                    KR REVIEWS · AWESOME
                  </span>
                  <h2>More ways to grow with every review</h2>
                  <p>
                    Unlock a stronger toolkit for collecting, managing, and
                    showcasing customer feedback.
                  </p>
                </div>
              </header>
              <div className="kr-pricing-layout">
                <section className="kr-pricing-card kr-pricing-card--trial">
                  <div className="kr-pricing-card__eyebrow">
                    SPECIAL OFFER · 15 DAYS FREE
                  </div>
                  <h2>Start your free Awesome trial</h2>
                  <p>
                    Try Awesome free for 15 days. Cancel anytime from Shopify.
                  </p>
                  <div className="kr-pricing-card__price">
                    <strong>$15</strong>
                    <span>/ month after trial</span>
                  </div>
                  {pricingPlanUrl ? (
                    <a
                      className="kr-settings-router-button kr-settings-router-button--primary"
                      href={pricingPlanUrl}
                      target="_top"
                    >
                      Start free trial
                    </a>
                  ) : (
                    <div className="kr-pricing-notice">
                      Configure the Awesome plan in Shopify Partner Dashboard,
                      then set <code>SHOPIFY_APP_HANDLE</code> in the server
                      environment.
                      <div>
                        <a
                          href="https://partners.shopify.com/"
                          target="_blank"
                          rel="noreferrer"
                        >
                          Open Partner Dashboard ↗
                        </a>{" "}
                        ·{" "}
                        <a
                          href="https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing"
                          target="_blank"
                          rel="noreferrer"
                        >
                          Setup guide
                        </a>
                      </div>
                    </div>
                  )}
                </section>
                <section className="kr-pricing-card kr-pricing-card--plan">
                  <div className="kr-pricing-card__topline">
                    <h2>Awesome</h2>
                    <span>RECOMMENDED</span>
                  </div>
                  <div className="kr-pricing-card__price">
                    <strong>$15</strong>
                    <span>/ month</span>
                  </div>
                  <p>
                    Everything you need to turn customer feedback into trust and
                    repeat visits.
                  </p>
                  <ul>
                    <li>Review management and moderation</li>
                    <li>Customizable storefront review widgets</li>
                    <li>Coupon reward tools</li>
                    <li>15-day free trial · cancel anytime</li>
                  </ul>
                  {pricingPlanUrl && (
                    <a
                      className="kr-settings-router-button"
                      href={pricingPlanUrl}
                      target="_top"
                    >
                      Choose Awesome
                    </a>
                  )}
                </section>
              </div>
              <p className="kr-pricing-footnote">
                Plan selection and billing are handled securely by Shopify.
              </p>
            </div>
          ) : (
            <s-section heading="Settings">
              <s-banner tone="warning">
                Choose a settings section from the left menu.
              </s-banner>
            </s-section>
          )}
          {/* <s-section heading="Store review overview"><s-stack direction="inline" gap="base"><s-box border="base" borderRadius="base" padding="base"><s-text color="subdued">Total</s-text><s-heading>{counts.total}</s-heading></s-box><s-box border="base" borderRadius="base" padding="base"><s-text color="subdued">Pending</s-text><s-heading>{counts.pending}</s-heading></s-box><s-box border="base" borderRadius="base" padding="base"><s-text color="subdued">Published</s-text><s-heading>{counts.approved}</s-heading></s-box></s-stack></s-section> */}
        </s-grid-item>
      </s-grid>
    </s-page>
  );
}
