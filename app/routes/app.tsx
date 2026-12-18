import type {
  HeadersFunction,
  LinksFunction,
  LoaderFunctionArgs,
  ShouldRevalidateFunctionArgs,
} from "react-router";
import adminStylesUrl from "../styles/admin.css?url";
import { Outlet, useLoaderData, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";

import { authenticate } from "../shopify.server";

export const links: LinksFunction = () => [
  { rel: "stylesheet", href: adminStylesUrl },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  const popup = new URL(request.url).searchParams.get("popup") === "1";

  // eslint-disable-next-line no-undef
  return { apiKey: process.env.SHOPIFY_API_KEY || "", popup };
};

// The shell only supplies a static API key. Child tab/filter changes do not
// need to authenticate and reload this parent route again.
export function shouldRevalidate({
  currentUrl,
  nextUrl,
  formMethod,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
  if (!formMethod && currentUrl.pathname === nextUrl.pathname) return false;
  return defaultShouldRevalidate;
}

export default function App() {
  const { apiKey, popup } = useLoaderData<typeof loader>();

  return (
    <AppProvider apiKey={apiKey}>
      <div className="kr-admin-shell">
        {!popup && (
           <s-app-nav className="kr-admin-nav">
            <s-link href="/app/reviews?section=reviews">Reviews</s-link>
            <s-link href="/app/collect-reviews?tab=overview">Collect Reviews</s-link>
            <s-link href="/app/settings?panel=review-widget&view=widgets">Widgets</s-link>
            <s-link href="/app/settings">Settings</s-link>
          </s-app-nav>
        )}
        <main className="kr-admin-main">
          <Outlet />
        </main>
      </div>
    </AppProvider>
  );
}

// Shopify needs React Router to catch some thrown responses, so that their headers are included in the response.
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
