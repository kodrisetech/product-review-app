import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export async function action({ request }: ActionFunctionArgs) {
  const { shop, payload } = await authenticate.webhook(request);
  const customerId = payload.customer?.id;
  const email = typeof payload.customer?.email === "string"
    ? payload.customer.email.trim().toLowerCase()
    : null;

  if (customerId !== undefined && customerId !== null) {
    await db.reviewRequest.deleteMany({
      where: { shop, customerId: String(customerId) },
    });
  }
  if (email) {
    await db.review.deleteMany({
      where: { shop, reviewerEmail: { equals: email } },
    });
    await db.reviewRequest.deleteMany({
      where: { shop, customerEmail: { equals: email } },
    });
  }

  return new Response();
}
