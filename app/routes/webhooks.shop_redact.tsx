import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export async function action({ request }: ActionFunctionArgs) {
  const { shop } = await authenticate.webhook(request);
  await db.reviewRequest.deleteMany({ where: { shop } });
  await db.review.deleteMany({ where: { shop } });
  await db.session.deleteMany({ where: { shop } });
  return new Response();
}
