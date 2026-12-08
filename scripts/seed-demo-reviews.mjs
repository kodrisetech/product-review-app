#!/usr/bin/env node
import "dotenv/config";
import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const shop = process.env.DEMO_SHOP_DOMAIN?.trim().toLowerCase();
const productId = process.env.DEMO_PRODUCT_ID?.trim();
const productTitle = process.env.DEMO_PRODUCT_TITLE?.trim();
const confirmation = process.env.DEMO_SEED_CONFIRM?.trim();

if (!shop || !productId || !productTitle) {
  console.error(
    "Set DEMO_SHOP_DOMAIN, DEMO_PRODUCT_ID, and DEMO_PRODUCT_TITLE in your local environment before seeding.",
  );
  process.exit(2);
}
if (!shop.endsWith(".myshopify.com") || !/^\d{1,20}$/.test(productId)) {
  console.error(
    "Use the exact Shopify development-store domain and its numeric Shopify product ID.",
  );
  process.exit(2);
}
if (confirmation !== shop) {
  console.error(
    "Safety check: set DEMO_SEED_CONFIRM to the exact DEMO_SHOP_DOMAIN to confirm this target.",
  );
  process.exit(2);
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required (loaded from .env when available).");
  process.exit(2);
}

const demoReviews = [
  {
    name: "Demo shopper Alex",
    rating: 5,
    title: "Great quality",
    body: "The quality feels excellent and it arrived exactly as described. This is a sample review for widget previews.",
    daysAgo: 2,
  },
  {
    name: "Demo shopper Sam",
    rating: 4,
    title: "A very nice purchase",
    body: "Easy to use and looks even better in person. I would recommend it to a friend.",
    daysAgo: 5,
  },
  {
    name: "Demo shopper Jordan",
    rating: 5,
    title: "Exactly what I wanted",
    body: "The details and finish are lovely. It has quickly become one of my favourites.",
    daysAgo: 9,
  },
  {
    name: "Demo shopper Taylor",
    rating: 3,
    title: "Good overall",
    body: "It works well and matches the description. I would like a few more options, but I am happy with it.",
    daysAgo: 12,
  },
  {
    name: "Demo shopper Casey",
    rating: 4,
    title: "Thoughtful design",
    body: "The design is practical and the product feels sturdy. Shipping was smooth too.",
    daysAgo: 17,
  },
  {
    name: "Demo shopper Morgan",
    rating: 5,
    title: "Would buy again",
    body: "A lovely experience from start to finish. The product met my expectations.",
    daysAgo: 23,
  },
];

function stableId(index) {
  const hash = createHash("sha256")
    .update(`${shop}:${productId}:kr-demo-review:${index}`)
    .digest("hex")
    .slice(0, 24);
  return `demo_${hash}`;
}

const prisma = new PrismaClient();
let created = 0;
let alreadyPresent = 0;
try {
  for (const [index, review] of demoReviews.entries()) {
    const id = stableId(index);
    const createdAt = new Date(
      Date.now() - review.daysAgo * 24 * 60 * 60 * 1000,
    );
    const existing = await prisma.review.findUnique({
      where: { id },
      select: { id: true },
    });
    if (existing) {
      alreadyPresent++;
      continue;
    }
    await prisma.review.upsert({
      where: { id },
      update: {},
      create: {
        id,
        shop,
        productId,
        productTitle,
        reviewerName: review.name,
        reviewerEmail: null,
        rating: review.rating,
        title: `[DEMO] ${review.title}`,
        body: review.body,
        status: "APPROVED",
        reviewType: "PRODUCT",
        source: "STOREFRONT",
        tags: JSON.stringify(["DEMO_DATA"]),
        mediaUrls: "[]",
        verifiedPurchase: false,
        createdAt,
        updatedAt: createdAt,
      },
    });
    created++;
  }
  console.log(
    JSON.stringify(
      {
        targetShop: shop,
        productId,
        created,
        alreadyPresent,
        totalDemoReviews: demoReviews.length,
        note: "Approved DEMO reviews are visible on this product. IDs are stable, so reruns do not duplicate rows.",
      },
      null,
      2,
    ),
  );
} catch (error) {
  console.error(
    "Demo review seeding failed:",
    error instanceof Error ? error.message : error,
  );
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
