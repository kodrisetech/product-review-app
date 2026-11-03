import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";

export async function action({ request }: ActionFunctionArgs) {
  const { shop, payload } = await authenticate.webhook(request);
  console.info("Received Shopify customer data request.", {
    shop,
    customerId: payload.customer?.id,
  });
  return new Response();
}
