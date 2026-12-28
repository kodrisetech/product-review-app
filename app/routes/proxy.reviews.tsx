import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";

import { authenticate } from "../shopify.server";
import db from "../db.server";
import { fillEmailTokens, getEmailTemplateSettings, sendConfiguredEmail, verifyReviewMediaToken } from "../email-templates.server";
import { createMediaReviewDiscount, loadRewardSettings } from "../shopper-rewards.server";

const MAX_NAME_LENGTH = 100;
const MAX_EMAIL_LENGTH = 254;
const MAX_TITLE_LENGTH = 150;
const MAX_BODY_LENGTH = 5000;
const PUBLIC_REVIEW_LIMIT = 50;

function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function getProductId(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const productId = String(value);
  return /^\d{1,20}$/.test(productId) ? productId : null;
}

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

async function getAppearances(shop: string) {
  const [rows, generalSettings] = await Promise.all([
    db.widgetCustomization?.findMany
      ? db.widgetCustomization.findMany({ where: { shop } })
      : Promise.resolve([]),
    db.reviewWidgetSettings?.findUnique
      ? db.reviewWidgetSettings.findUnique({ where: { shop }, select: { starColor: true } })
      : Promise.resolve(null),
  ]);
  const appearances: Record<string, Record<string, unknown>> = structuredClone(
    DEFAULT_APPEARANCES,
  );
  let branding: Record<string, unknown> = { primaryColor: "#108474", ratingIcon: "star", storeHomeUrl: "" };
  let language: Record<string, unknown> = { dateFormat: "MM/DD/YYYY" };
  for (const row of rows) {
    if (row.widgetType === "branding" || row.widgetType === "language") {
      try {
        const values = JSON.parse(row.settings) as Record<string, unknown>;
        if (row.widgetType === "branding") branding = { ...branding, ...values };
        else language = { ...language, ...values };
      } catch { /* Keep safe defaults for malformed preference JSON. */ }
      continue;
    }
    if (!(row.widgetType in appearances)) continue;
    try {
      appearances[row.widgetType] = {
        ...appearances[row.widgetType],
        ...JSON.parse(row.settings),
      };
    } catch {
      /* Ignore invalid saved JSON and retain defaults. */
    }
  }
  if (appearances.badge.usePrimaryStarColor && generalSettings?.starColor) {
    appearances.badge.starColor = branding.primaryColor || generalSettings.starColor;
  }
  for (const appearance of Object.values(appearances)) {
    if ("starColor" in appearance) appearance.starColor = branding.primaryColor || appearance.starColor;
    if ("accentColor" in appearance) appearance.accentColor = branding.primaryColor || appearance.accentColor;
  }
  appearances.branding = { ...branding, ...language };
  return appearances;
}

const summaryCache = new Map<string, { summary: string; expires: number }>();

async function buildReviewSummary(
  shop: string,
  productId: string,
  reviews: Array<{ rating: number; title: string | null; body: string }>,
) {
  const cacheKey = `${shop}:${productId}`;
  const cached = summaryCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.summary;
  const samples = reviews
    .slice(0, 35)
    .map(
      (review) =>
        `(${review.rating}/5) ${(review.title || "").slice(0, 120)}: ${review.body.slice(0, 450)}`,
    );
  let summary = "";
  const apiKey = process.env.OPENAI_API_KEY;
  if (apiKey && samples.length) {
    try {
      const response = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: process.env.OPENAI_REVIEW_SUMMARY_MODEL || "gpt-6-luna",
          instructions:
            "Summarize customer review themes in 2 concise sentences for shoppers. Use only the supplied reviews, do not invent product claims, and mention a concern only if multiple reviews support it. Do not include personal information.",
          input: samples.join("\n"),
          max_output_tokens: 110,
        }),
        signal: AbortSignal.timeout(7000),
      });
      if (response.ok) {
        const payload = (await response.json()) as {
          output_text?: string;
          output?: Array<{ content?: Array<{ type?: string; text?: string }> }>;
        };
        summary =
          payload.output_text?.trim() ||
          payload.output
            ?.flatMap((item) => item.content || [])
            .find((item) => item.type === "output_text")
            ?.text?.trim() ||
          "";
      }
    } catch {
      /* A summary is optional; fall back to transparent rating insights below. */
    }
  }
  if (!summary && reviews.length) {
    const average =
      reviews.reduce((sum, review) => sum + review.rating, 0) / reviews.length;
    summary =
      average >= 4.2
        ? `Customers rate this product highly, averaging ${average.toFixed(1)} out of 5 across ${reviews.length} approved reviews. Read the reviews below to see what shoppers value most.`
        : average >= 3.2
          ? `Reviews average ${average.toFixed(1)} out of 5 across ${reviews.length} approved reviews. Shoppers share a mix of positive experiences and areas to consider.`
          : `Reviews average ${average.toFixed(1)} out of 5 across ${reviews.length} approved reviews. Read recent feedback to decide whether this product suits your needs.`;
  }
  if (summary)
    summaryCache.set(cacheKey, {
      summary,
      expires: Date.now() + 6 * 60 * 60 * 1000,
    });
  return summary;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const { session, admin } = await authenticate.public.appProxy(request);
  if (!session?.shop) return json({ error: "Shop not found." }, 401);

  const url = new URL(request.url);
  const widgetAppearances = await getAppearances(session.shop);
  if (url.searchParams.get("appearance") === "all")
    return json({ widgetAppearances });
  const handles = url.searchParams.get("handles");
  if (handles) {
    if (!admin)
      return json({ error: "Shop authorization is unavailable." }, 401);
    const requestedHandles = [
      ...new Set(handles.split(",").map((handle) => handle.trim())),
    ];
    if (
      requestedHandles.length > 30 ||
      requestedHandles.some(
        (handle) => !/^[a-z0-9][a-z0-9-]{0,254}$/.test(handle),
      )
    ) {
      return json({ error: "Provide up to 30 valid product handles." }, 400);
    }

    const products = await Promise.all(
      requestedHandles.map(async (handle) => {
        const response = await admin.graphql(
          `#graphql
        query RatingProductByHandle($identifier: ProductIdentifierInput!) {
          productByIdentifier(identifier: $identifier) { id }
        }
      `,
          { variables: { identifier: { handle } } },
        );
        if (!response.ok) return { handle, id: null };
        const payload = (await response.json()) as {
          data?: { productByIdentifier?: { id: string } | null };
        };
        return { handle, id: payload.data?.productByIdentifier?.id ?? null };
      }),
    );
    const badgeResults = await Promise.all(
      products.map(async ({ handle, id }) => {
        if (!id) return [handle, { averageRating: 0, reviewCount: 0 }] as const;
        const numericId = id.split("/").pop()!;
        const where = {
          shop: session.shop,
          status: "APPROVED",
          OR: [{ productId: numericId }, { productId: id }],
        };
        const [reviewCount, rating] = await Promise.all([
          db.review.count({ where }),
          db.review.aggregate({ where, _avg: { rating: true } }),
        ]);
        return [
          handle,
          { averageRating: rating._avg.rating ?? 0, reviewCount },
        ] as const;
      }),
    );
    return json(
      {
        ratings: Object.fromEntries(badgeResults),
        badgeAppearance: widgetAppearances.badge,
      },
      200,
    );
  }

  const productId = getProductId(url.searchParams.get("productId"));
  if (!productId) return json({ error: "A valid productId is required." }, 400);
  if (url.searchParams.get("resource") === "questions") {
    const questionModel = (db as any).customerQuestion;
    if (!questionModel) return json({ error: "Customer questions are temporarily unavailable. Please try again later." }, 503);
    const questions = await questionModel.findMany({
      where: { shop: session.shop, productId, status: "ANSWERED" },
      select: { id: true, customerName: true, question: true, answer: true, createdAt: true },
      orderBy: { answeredAt: "desc" },
      take: 50,
    });
    return json({ questions });
  }

  // Older review records may contain Shopify's GID instead of the numeric ID
  // used by Liquid's product.id. Query both representations for compatibility.
  const where = {
    shop: session.shop,
    status: "APPROVED",
    OR: [{ productId }, { productId: `gid://shopify/Product/${productId}` }],
  };
  const [reviews, reviewCount, rating, widgetSettings, ratingGroups] =
    await Promise.all([
      db.review.findMany({
        where,
        select: {
          id: true,
          reviewerName: true,
          rating: true,
          title: true,
          topic: true,
          body: true,
          mediaUrls: true,
          reply: true,
          verifiedPurchase: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: PUBLIC_REVIEW_LIMIT,
      }),
      db.review.count({ where }),
      db.review.aggregate({ where, _avg: { rating: true } }),
      db.reviewWidgetSettings.findUnique({ where: { shop: session.shop } }),
      db.review.groupBy({ by: ["rating"], where, _count: { rating: true } }),
    ]);
  const ratingDistribution = Object.fromEntries(
    [5, 4, 3, 2, 1].map((value) => [
      value,
      ratingGroups.find((group) => group.rating === value)?._count.rating ?? 0,
    ]),
  );

  const aiReviewSummary = await buildReviewSummary(
    session.shop,
    productId,
    reviews,
  );
  const brand = widgetAppearances.branding || {};
  return json({
    reviews,
    aiReviewSummary,
    reviewCount,
    averageRating: rating._avg.rating ?? 0,
    ratingDistribution,
    widgetAppearances,
    widgetSettings: {
      ...(widgetSettings ?? {
      layout: "STANDARD",
      accentColor: "#008060",
      starColor: "#F5A623",
      textColor: "#202223",
      cardColor: "#FFFFFF",
      heading: "Customer reviews",
      intro: "Your feedback helps other shoppers make the right choice.",
      formHeading: "Share your experience",
      submitLabel: "Submit review",
      }),
      accentColor: String(brand.primaryColor || widgetSettings?.accentColor || "#108474"),
      starColor: String(brand.primaryColor || widgetSettings?.starColor || "#108474"),
    },
  });
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") {
    return json({ error: "Method not allowed." }, 405);
  }

  const { session, admin } = await authenticate.public.appProxy(request);
  if (!session?.shop || !admin) {
    return json(
      { error: "This shop is not available for review submissions." },
      401,
    );
  }

  const contentType = request.headers.get("Content-Type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return json({ error: "Content-Type must be application/json." }, 415);
  }

  const contentLength = Number(request.headers.get("Content-Length") ?? 0);
  if (contentLength > 3_500_000) {
    return json({ error: "Review submission is too large." }, 413);
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Request body must contain valid JSON." }, 400);
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return json({ error: "Review data is required." }, 400);
  }

  const input = payload as Record<string, unknown>;
  if (input.intent === "append-review-media") {
    const reviewId = verifyReviewMediaToken(input.token);
    const additions = Array.isArray(input.mediaUrls) ? input.mediaUrls : [];
    if (!reviewId) return json({ error: "This media link has expired. Ask the store for a new one." }, 403);
    if (!additions.length || additions.length > 3 || additions.some((item) => {
      if (typeof item !== "string") return true;
      const image = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(item) && item.length <= 700_000;
      const video = /^data:video\/(mp4|webm);base64,[A-Za-z0-9+/]+=*$/.test(item) && item.length <= 1_400_000;
      return !image && !video;
    }) || additions.filter((item) => typeof item === "string" && item.startsWith("data:video/")).length > 1) {
      return json({ error: "Add up to 3 supported photos or videos. Images must be under 500 KB and video under 1 MB." }, 400);
    }
    const review = await db.review.findFirst({ where: { id: reviewId, shop: session.shop, reviewType: "PRODUCT" } });
    if (!review) return json({ error: "Review not found for this store." }, 404);
    let existing: string[] = [];
    try { existing = JSON.parse(review.mediaUrls || "[]"); } catch { existing = []; }
    const combined = [...existing, ...additions as string[]];
    if (combined.length > 3 || combined.filter((item) => item.startsWith("data:video/")).length > 1) {
      return json({ error: "This review already has the maximum allowed media." }, 400);
    }
    await db.review.update({ where: { id: review.id }, data: { mediaUrls: JSON.stringify(combined) } });
    return json({ success: true, message: "Thanks. Your photo or video was added to your review." });
  }

  const productId = getProductId(input.productId);
  if (input.resource === "question") {
    const questionModel = (db as any).customerQuestion;
    if (!questionModel) return json({ error: "Customer questions are temporarily unavailable. Please try again later." }, 503);
    const customerName = typeof input.customerName === "string" ? input.customerName.trim() : "";
    const customerEmail = typeof input.customerEmail === "string" ? input.customerEmail.trim() : "";
    const question = typeof input.question === "string" ? input.question.trim() : "";
    if (!productId) return json({ error: "A valid productId is required." }, 400);
    if (!customerName || customerName.length > MAX_NAME_LENGTH) return json({ error: "Enter your name to ask a question." }, 400);
    if (customerEmail.length > MAX_EMAIL_LENGTH || (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail))) return json({ error: "Enter a valid email address." }, 400);
    if (!question || question.length > 2000) return json({ error: "Question must be between 1 and 2,000 characters." }, 400);
    const productResponse = await admin.graphql(`#graphql
      query CustomerQuestionProduct($id: ID!) { product(id: $id) { id title } }
    `, { variables: { id: `gid://shopify/Product/${productId}` } });
    const productPayload = await productResponse.json() as { data?: { product?: { title: string } | null } };
    const product = productPayload.data?.product;
    if (!productResponse.ok || !product) return json({ error: "Unable to verify this product." }, 400);
    await questionModel.create({ data: {
      shop: session.shop,
      productId,
      productTitle: product.title,
      customerName,
      customerEmail: customerEmail || null,
      question,
      status: "OPEN",
    } });
    return json({ success: true, message: "Your question was sent to the store. It will appear here after the store replies." }, 201);
  }
  const reviewType = input.reviewType === "STORE" ? "STORE" : "PRODUCT";
  const productIdForReview = reviewType === "STORE" ? "STORE" : productId;
  const reviewerName =
    typeof input.reviewerName === "string" ? input.reviewerName.trim() : "";
  const reviewerEmail =
    typeof input.reviewerEmail === "string" ? input.reviewerEmail.trim() : "";
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const body = typeof input.body === "string" ? input.body.trim() : "";
  const mediaUrls = Array.isArray(input.mediaUrls) ? input.mediaUrls : [];
  const rating =
    typeof input.rating === "number" ? input.rating : Number(input.rating);

  if (!productIdForReview) return json({ error: "A valid productId is required." }, 400);
  if (!reviewerName || reviewerName.length > MAX_NAME_LENGTH) {
    return json(
      { error: `Name must be between 1 and ${MAX_NAME_LENGTH} characters.` },
      400,
    );
  }
  if (
    reviewerEmail.length > MAX_EMAIL_LENGTH ||
    (reviewerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(reviewerEmail))
  ) {
    return json({ error: "Enter a valid email address." }, 400);
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return json({ error: "Rating must be a whole number from 1 to 5." }, 400);
  }
  const videoCount = mediaUrls.filter(
    (item) => typeof item === "string" && item.startsWith("data:video/"),
  ).length;
  if (
    mediaUrls.length > 3 ||
    videoCount > 1 ||
    mediaUrls.some((item) => {
      if (typeof item !== "string") return true;
      const image =
        /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(item);
      const video = /^data:video\/(mp4|webm);base64,[A-Za-z0-9+/]+=*$/.test(
        item,
      );
      return (
        (!image && !video) ||
        (image && item.length > 700_000) ||
        (video && item.length > 1_400_000)
      );
    })
  ) {
    return json(
      {
        error:
          "Upload up to 3 media files: images up to 500 KB each and one MP4/WebM video up to 1 MB.",
      },
      400,
    );
  }
  if (!title || title.length > MAX_TITLE_LENGTH) {
    return json(
      { error: `Title must be between 1 and ${MAX_TITLE_LENGTH} characters.` },
      400,
    );
  }
  if (!body || body.length > MAX_BODY_LENGTH) {
    return json(
      {
        error: `Review text must be between 1 and ${MAX_BODY_LENGTH} characters.`,
      },
      400,
    );
  }

  let product: { title: string; handle: string } | null = null;
  let productPayload: {
    data?: { product?: { id: string; title: string; handle: string } | null };
    errors?: unknown[];
  };
  try {
    if (reviewType === "PRODUCT") {
      const productResponse = await admin.graphql(
      `#graphql
        query ReviewSubmissionProduct($id: ID!) {
          product(id: $id) {
            id
            title
            handle
          }
        }
      `,
        { variables: { id: `gid://shopify/Product/${productIdForReview}` } },
      );

    if (!productResponse.ok) {
      console.error(
        "Shopify returned a failed response while verifying a review product.",
        productResponse.status,
      );
      return json({ error: "Unable to verify this product right now." }, 502);
    }

      productPayload = (await productResponse.json()) as typeof productPayload;
      if (productPayload.errors?.length || !productPayload.data?.product) {
        return json({ error: "The selected product could not be verified." }, 400);
      }
      product = productPayload.data.product as { title: string; handle: string };
    }
  } catch (error) {
    console.error("Review product verification failed.", error);
    return json({ error: "Unable to verify this product right now." }, 502);
  }

  let review: { id: string };
  try {
    review = await db.review.create({
      data: {
        shop: session.shop,
        productId: productIdForReview,
        productTitle: product?.title || null,
        productHandle: product?.handle || null,
        reviewerName,
        reviewerEmail: reviewerEmail || null,
        rating,
        title,
        body,
        mediaUrls: JSON.stringify(mediaUrls),
        status: "PENDING",
        reviewType,
        verifiedPurchase: false,
      },
      select: { id: true },
    });
  } catch (error) {
    console.error("Review could not be saved.", error);
    return json({ error: "Unable to save your review right now." }, 500);
  }

  let reward: { code: string; message: string; discountUrl: string } | null = null;
  if (reviewType === "PRODUCT" && mediaUrls.length > 0) {
    try {
      const rewardSettings = await loadRewardSettings(session.shop, "coupon");
      if (rewardSettings.enabled) {
        const code = await createMediaReviewDiscount(admin, rewardSettings, review.id);
        await db.review.update({ where: { id: review.id }, data: { rewardCode: code } });
        reward = {
          code,
          message: rewardSettings.message || "Thanks for sharing a photo or video! Here is a discount for your next order.",
          discountUrl: `https://${session.shop}/discount/${encodeURIComponent(code)}?redirect=/`,
        };
      }
    } catch (error) {
      console.error("Review saved, but the media review coupon could not be created.", { reviewId: review.id, error });
    }
  }
  if (reviewerEmail) {
    try {
      const emailSettings = await getEmailTemplateSettings(session.shop);
      const confirmationEnabled = reviewType === "STORE" ? emailSettings.storeReviewConfirmation : emailSettings.reviewConfirmation;
      if (confirmationEnabled) {
        const prefix = reviewType === "STORE" ? "storeReviewThankyou" : "productReviewThankyou";
        await sendConfiguredEmail({
          shop: session.shop,
          to: reviewerEmail,
          subject: fillEmailTokens(emailSettings[`${prefix}Subject` as keyof typeof emailSettings] as string, { customer_name: reviewerName, product_title: product?.title || "our store" }),
          heading: fillEmailTokens(emailSettings[`${prefix}Heading` as keyof typeof emailSettings] as string, { customer_name: reviewerName, product_title: product?.title || "our store" }),
          message: fillEmailTokens(emailSettings[`${prefix}Message` as keyof typeof emailSettings] as string, { customer_name: reviewerName, product_title: product?.title || "our store" }),
          buttonLabel: emailSettings[`${prefix}Button` as keyof typeof emailSettings] as string,
          buttonUrl: `https://${session.shop}`,
          styled: emailSettings.smartStyling && emailSettings.smartEmailTemplate,
          idempotencyKey: `review-confirmation-${review.id}`,
        });
      }
    } catch (error) {
      console.error("Review saved, but the confirmation email could not be sent.", error);
    }
  }
  return json(
    {
      success: true,
      reviewId: review.id,
      reward,
    },
    201,
  );
}
