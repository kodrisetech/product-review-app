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
import db from "../db.server";
import {
  loadRewardSettings,
  saveRewardSettings,
} from "../shopper-rewards.server";

function scrollPreviewTrack(
  event: { currentTarget: HTMLButtonElement },
  direction: number,
) {
  const root = event.currentTarget.closest(
    ".kr-carousel-preview, .kr-widget-preview",
  );
  const track = root?.querySelector<HTMLElement>(
    ".kr-carousel-preview__track, .kr-widget-preview__cards",
  );
  const card = track?.querySelector<HTMLElement>("article");
  if (!track || !card) return;
  const styles = getComputedStyle(track);
  const gap =
    Number.parseFloat(styles.columnGap) || Number.parseFloat(styles.gap) || 0;
  track.scrollBy({
    left: direction * (card.getBoundingClientRect().width + gap),
    behavior: "smooth",
  });
}

const IMPORT_LIMIT = 500;
const EMAIL_TEMPLATE_DEFAULTS = {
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

export async function loader({ request }: LoaderFunctionArgs) {
  const { session } = await authenticate.admin(request);
  const url = new URL(request.url);
  const view = url.searchParams.get("view") === "widgets" ? "widgets" : "settings";
  const requestedPanel = url.searchParams.get("panel") || (view === "widgets" ? "review-widget" : "email-templates");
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
    view,
    editing: url.searchParams.get("edit") === "1",
    popup: url.searchParams.get("popup") === "1",
    themeEditorUrls: {
      reviews: themeEditorUrl("reviews_display"),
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
    couponSettings,
    referralSettings,
    emailTemplates,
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

  if (intent === "save-coupon") {
    return saveRewardSettings(session.shop, "coupon", data);
  }

  if (intent === "save-referral") {
    return saveRewardSettings(session.shop, "referral", data);
  }

  if (intent === "save-email-templates") {
    const values = {
      requestSubject: String(data.get("requestSubject") || EMAIL_TEMPLATE_DEFAULTS.requestSubject).trim().slice(0, 150) || EMAIL_TEMPLATE_DEFAULTS.requestSubject,
      requestHeading: String(data.get("requestHeading") || EMAIL_TEMPLATE_DEFAULTS.requestHeading).trim().slice(0, 120) || EMAIL_TEMPLATE_DEFAULTS.requestHeading,
      requestMessage: String(data.get("requestMessage") || EMAIL_TEMPLATE_DEFAULTS.requestMessage).trim().slice(0, 500) || EMAIL_TEMPLATE_DEFAULTS.requestMessage,
      requestButton: String(data.get("requestButton") || EMAIL_TEMPLATE_DEFAULTS.requestButton).trim().slice(0, 60) || EMAIL_TEMPLATE_DEFAULTS.requestButton,
      ...Object.fromEntries([
        "storeReviewFallback", "smartStyling", "smartEmailTemplate", "reviewConfirmation",
        "replyNotification", "mediaReminder", "qaNotification", "couponEmail",
        "couponReminder", "referralEmail", "referralReminder",
      ].map((name) => [name, data.get(name) === "on"])),
    };
    await db.widgetCustomization.upsert({
      where: { shop_widgetType: { shop: session.shop, widgetType: "emailTemplates" } },
      create: { shop: session.shop, widgetType: "emailTemplates", settings: JSON.stringify(values) },
      update: { settings: JSON.stringify(values), updatedAt: new Date() },
    });
    return redirect("/app/settings?panel=email-templates&saved=1");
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
      data.get("exit") === "1"
        ? `/app/settings?panel=review-widget&saved=1${popupQuery}`
        : `/app/settings?panel=review-widget&edit=1&saved=1${popupQuery}`,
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
      data.get("exit") === "1"
        ? `/app/settings?panel=review-widget${popupQuery}`
        : `/app/settings?panel=${widgetType}&edit=1&saved=1${popupQuery}`,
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
    editing: routeEditing,
    view,
    popup,
    themeEditorUrls,
    settings,
    appearances,
    counts,
    saved,
    pricingPlanUrl,
    couponSettings,
    referralSettings,
    emailTemplates,
    resendConfigured,
    aiSummaryConfigured,
    shop,
    discountsUrl,
  } = data;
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
      navigate("/app/settings?panel=review-widget");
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
  const editingLayout = draft.layout.toLowerCase();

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
                <Link
                  className={
                    panel === "review-widget" ||
                    WIDGET_TYPES.some(([id]) => id === panel) ||
                    panel === "star-badge"
                      ? "is-active"
                      : ""
                  }
                  to="/app/settings?panel=review-widget"
                  onClick={() => setModalPanel(null)}
                >
                  <span aria-hidden="true">✦</span> Widgets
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
                  Manage your storefront reviews and widgets from one place.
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
                            {draft.layout === "CAROUSEL" && (
                              <label>
                                Carousel controls
                                <select
                                  name="carouselNavigation"
                                  value={String(
                                    appearanceValues.carouselNavigation ||
                                      appearances.reviewCarousel.navigation,
                                  )}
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
                                    name="gridColumns"
                                    value={String(
                                      appearanceValues.gridColumns ||
                                        appearances.reviewGrid.columns,
                                    )}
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
                                    name="gridRows"
                                    value={String(
                                      appearanceValues.gridRows ||
                                        appearances.reviewGrid.rows,
                                    )}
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
                                <button
                                  className="kr-editor-exit"
                                  type="submit"
                                  name="exit"
                                  value="1"
                                >
                                  Save and exit
                                </button>
                              </s-stack>
                            </div>
                          </div>
                        </Form>
                        {themeEditorUrls.reviews && (
                          <s-button
                            href={themeEditorUrls.reviews}
                            target="_top"
                          >
                            Open Shopify theme editor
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
                      <div
                        className={`kr-widget-preview kr-widget-preview--${editingLayout}`}
                        style={{
                          color: draft.textColor,
                          borderColor: draft.accentColor,
                        }}
                      >
                        <h2>{draft.heading || "Customer reviews"}</h2>
                        <p className="kr-widget-preview__intro">
                          {draft.intro}
                        </p>
                        <div
                          className="kr-widget-preview__rating-summary"
                          style={
                            draft.layout === "CARD"
                              ? { background: draft.cardColor }
                              : undefined
                          }
                        >
                          <div
                            className="kr-widget-preview__summary"
                            style={{ color: draft.starColor }}
                          >
                            <strong>4.5</strong>
                            <span aria-label="4.5 out of 5 stars">★★★★★</span>
                            <small style={{ color: draft.textColor }}>
                              2 sample reviews
                            </small>
                          </div>
                          <div className="kr-widget-preview__rating-rows">
                            {[5, 4, 3, 2, 1].map((rating) => {
                              const count = sampleReviews.filter(
                                (review) => review.rating === rating,
                              ).length;
                              return (
                                <div
                                  className="kr-widget-preview__rating-row"
                                  key={rating}
                                >
                                  <span>{rating} ★</span>
                                  <span className="kr-widget-preview__rating-bar">
                                    <span
                                      style={{
                                        width: `${(count / sampleReviews.length) * 100}%`,
                                        background: draft.starColor,
                                      }}
                                    />
                                  </span>
                                  <span>{count}</span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                        <div
                          className="kr-widget-preview__cards"
                          style={
                            draft.layout === "CARD"
                              ? {
                                  gridTemplateColumns: `repeat(${Number(appearanceValues.gridColumns || appearances.reviewGrid.columns)}, minmax(0, 1fr))`,
                                  maxHeight: `${Number(appearanceValues.gridRows || appearances.reviewGrid.rows) * 230}px`,
                                  overflowY: "auto",
                                }
                              : undefined
                          }
                        >
                          {sampleReviews.map((review) => (
                            <article
                              key={review.name}
                              style={{
                                background:
                                  editingLayout === "minimal"
                                    ? "transparent"
                                    : draft.cardColor,
                                borderColor: `${draft.textColor}25`,
                              }}
                            >
                              <div
                                className="kr-widget-preview__stars"
                                style={{ color: draft.starColor }}
                                aria-label={`${review.rating} out of 5 stars`}
                              >
                                {"★".repeat(review.rating)}
                                {"☆".repeat(5 - review.rating)}
                              </div>
                              <div className="kr-widget-preview__profile">
                                <span className="kr-widget-preview__avatar">
                                  {review.name[0]}
                                </span>
                                <span>
                                  <strong>{review.name}</strong>
                                  <small>{review.date}</small>
                                </span>
                              </div>
                              <h3>{review.title}</h3>
                              <p>{review.body}</p>
                            </article>
                          ))}
                        </div>
                        {draft.layout === "CAROUSEL" && (
                          <div
                            className="kr-preview-carousel-controls"
                            aria-label="Carousel controls preview"
                          >
                            {String(
                              appearanceValues.carouselNavigation ||
                                appearances.reviewCarousel.navigation,
                            ) === "dots" ? (
                              <>
                                <button
                                  type="button"
                                  aria-label="Review 1"
                                  className="is-active"
                                />
                                <button type="button" aria-label="Review 2" />
                                <button type="button" aria-label="Review 3" />
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  aria-label="Previous reviews"
                                  onClick={(event) => scrollPreviewTrack(event, -1)}
                                >
                                  ←
                                </button>
                                <button
                                  type="button"
                                  aria-label="Next reviews"
                                  onClick={(event) => scrollPreviewTrack(event, 1)}
                                >
                                  →
                                </button>
                              </>
                            )}
                          </div>
                        )}
                        <button
                          type="button"
                          style={{
                            background: draft.accentColor,
                            color: "#fff",
                          }}
                        >
                          Write a review
                        </button>
                      </div>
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
                                  <button
                                    className="kr-editor-exit"
                                    type="submit"
                                    name="exit"
                                    value="1"
                                  >
                                    Save and exit
                                  </button>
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
                                      color: Boolean(appearanceValues.usePrimaryStarColor) ? settings.starColor : String(appearanceValues.starColor),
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
                                className={`kr-carousel-preview__track${appearanceKey === "videos" ? " kr-carousel-preview__track--videos" : ""}`}
                                style={
                                  {
                                    "--kr-preview-card-width": `calc((100% - ${(Number(appearanceValues.columns || 3) - 1) * 16}px) / ${Number(appearanceValues.columns || 3)})`,
                                  } as React.CSSProperties
                                }
                              >
                                {sampleReviews.map((review) => (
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
                                      ★★★★★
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
                                  <>
                                    <button
                                      type="button"
                                      aria-label="Review 1"
                                      className="is-active"
                                    />
                                    <button
                                      type="button"
                                      aria-label="Review 2"
                                    />
                                    <button
                                      type="button"
                                      aria-label="Review 3"
                                    />
                                  </>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      aria-label="Previous reviews"
                                      onClick={(event) =>
                                        scrollPreviewTrack(event, -1)
                                      }
                                    >
                                      ←
                                    </button>
                                    <button
                                      type="button"
                                      aria-label="Next reviews"
                                      onClick={(event) =>
                                        scrollPreviewTrack(event, 1)
                                      }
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
                                ★★★★★
                              </div>
                              <h2>{String(appearanceValues.heading)}</h2>
                              <blockquote>“{sampleReviews[0].body}”</blockquote>
                              <strong>{sampleReviews[0].name}</strong>
                              <small>{sampleReviews[0].date}</small>
                              <div className="kr-testimonial-preview__controls">
                                {String(
                                  appearanceValues.navigation || "arrows",
                                ) === "dots" ? (
                                  <>
                                    <button
                                      type="button"
                                      aria-label="Testimonial 1"
                                      className="is-active"
                                    />
                                    <button
                                      type="button"
                                      aria-label="Testimonial 2"
                                    />
                                  </>
                                ) : (
                                  <>
                                    <button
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
                                    <span>1 / 2</span>
                                    <button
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
                              <a href="#reviews">Read all reviews →</a>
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
                                {sampleReviews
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
                                        ★★★★★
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
                                ★★★★★　4.8 / 5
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
                    to={`/app/settings?panel=${panel}&view=widgets&edit=1`}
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
                to="/app/settings?panel=review-widget&view=widgets"
              >
                Back to available widgets
              </Link>
            </s-section>
          ) : panel === "email-templates" ? (
            <div className="kr-email-settings">
              <header className="kr-settings-hero kr-settings-hero--email">
                <span className="kr-settings-hero__icon" aria-hidden="true">✉</span>
                <div>
                  <span className="kr-settings-hero__eyebrow">CUSTOMER EMAILS</span>
                  <h2>Email templates</h2>
                  <p>Customize review request emails and choose which review notifications KR Reviews sends.</p>
                </div>
              </header>
              {!resendConfigured && <s-banner tone="warning">Email preferences are saved, but delivery needs <code>RESEND_API_KEY</code> and <code>REVIEW_REQUEST_FROM_EMAIL</code> configured on the server.</s-banner>}
              <Form method="post" className="kr-email-settings__form">
                <input type="hidden" name="intent" value="save-email-templates" />
                <section className="kr-email-card">
                  <div className="kr-email-card__heading">
                    <div><h3>Review request and reminder emails</h3><p>Personalize the automated post-purchase review request.</p></div>
                    <span className="kr-settings-status is-enabled">Template ready</span>
                  </div>
                  <div className="kr-email-fields">
                    <label>Subject line<input name="requestSubject" defaultValue={emailTemplates.requestSubject} maxLength={150} /></label>
                    <label>Email heading<input name="requestHeading" defaultValue={emailTemplates.requestHeading} maxLength={120} /></label>
                    <label>Message<textarea name="requestMessage" defaultValue={emailTemplates.requestMessage} maxLength={500} rows={3} /></label>
                    <label>Button text<input name="requestButton" defaultValue={emailTemplates.requestButton} maxLength={60} /></label>
                  </div>
                  <p className="kr-email-help">Use <code>{"{{ customer_name }}"}</code> and <code>{"{{ product_title }}"}</code> in the subject or message. Reminders are not sent by the current automation yet.</p>
                  <div className="kr-email-toggle-list">
                    <label><input type="checkbox" name="storeReviewFallback" defaultChecked={emailTemplates.storeReviewFallback} /><span><strong>Store review fallback</strong><small>Keep a store-level review link available when a product link is missing.</small></span></label>
                    <label><input type="checkbox" name="smartStyling" defaultChecked={emailTemplates.smartStyling} /><span><strong>Smart styling</strong><small>Use a clean, responsive KR Reviews email layout.</small></span></label>
                    <label><input type="checkbox" name="smartEmailTemplate" defaultChecked={emailTemplates.smartEmailTemplate} /><span><strong>Smart email template</strong><small>Apply the formatted template to automated review requests.</small></span></label>
                  </div>
                </section>
                <section className="kr-email-card">
                  <div className="kr-email-card__heading"><div><h3>Post-review notifications</h3><p>Let shoppers know when something happens to their review.</p></div></div>
                  <div className="kr-email-toggle-list">
                    <label><input type="checkbox" name="reviewConfirmation" defaultChecked={emailTemplates.reviewConfirmation} /><span><strong>Review confirmation</strong><small>Send a confirmation after a shopper submits a review.</small></span><em>{emailTemplates.reviewConfirmation ? "On" : "Off"}</em></label>
                    <label><input type="checkbox" name="replyNotification" defaultChecked={emailTemplates.replyNotification} /><span><strong>Reply notification</strong><small>Email the reviewer when you reply to their review.</small></span><em>{emailTemplates.replyNotification ? "On" : "Off"}</em></label>
                    <div className="kr-email-toggle-list__locked"><span><strong>Media reminder</strong><small>Remind reviewers to add a photo or video.</small></span><em>Awesome · Coming soon</em></div>
                    <div className="kr-email-toggle-list__locked"><span><strong>Q&amp;A notification</strong><small>Notify shoppers when you answer a product question.</small></span><em>Awesome · Coming soon</em></div>
                  </div>
                </section>
                <section className="kr-email-card">
                  <div className="kr-email-card__heading"><div><h3>Discounts and rewards</h3><p>Email templates for reward programs.</p></div></div>
                  <div className="kr-email-toggle-list">
                    <div className="kr-email-toggle-list__locked"><span><strong>Coupon</strong><small>Manage coupon reward emails for loyal customers.</small></span><em>Awesome · Coming soon</em></div>
                    <div className="kr-email-toggle-list__locked"><span><strong>Coupon reminder</strong><small>Remind customers who have not used a coupon.</small></span><em>Awesome · Coming soon</em></div>
                  </div>
                </section>
                <div className="kr-email-actions"><s-button type="submit" variant="primary" disabled={navigation.state !== "idle"}>{navigation.state !== "idle" ? "Saving…" : "Save email settings"}</s-button></div>
              </Form>
              {saved && <s-banner tone="success">Email settings saved.</s-banner>}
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
                      <h3>Review coupon</h3>
                      <p>Use a discount code you already created in Shopify.</p>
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
                      <span>Show coupon after review submission</span>
                    </label>
                    <label>
                      Shopify discount code
                      <input
                        name="code"
                        defaultValue={couponSettings.code}
                        placeholder="THANKYOU10"
                        maxLength={50}
                      />
                    </label>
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
                    <p className="kr-reward-help">
                      Create the discount in Shopify Admin first. Its value,
                      eligibility, and expiry remain managed in Shopify.
                    </p>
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
                      {couponSettings.code || "THANKYOU10"}
                    </span>
                    <span className="kr-reward-preview__link">
                      Apply discount →
                    </span>
                  </div>
                  <p className="kr-reward-preview__caption">
                    Shown after a successful product review submission.
                  </p>
                </aside>
              </div>
              <div className="kr-reward-steps-card">
                <strong>How it works</strong>
                <ol>
                  <li>Create a discount code in Shopify Admin.</li>
                  <li>Enter the exact code here and save.</li>
                  <li>Shoppers see it in the review confirmation.</li>
                </ol>
                <a
                  href={discountsUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open Shopify Discounts ↗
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
