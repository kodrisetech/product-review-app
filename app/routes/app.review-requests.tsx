import { redirect } from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";

export async function loader({ request }: LoaderFunctionArgs) {
  await authenticate.admin(request);
  return redirect("/app/reviews?section=requests");
}

export async function action({ request }: ActionFunctionArgs) {
  await authenticate.admin(request);
  return redirect("/app/reviews?section=requests");
}
