import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import dashboardCss from "../styles/dashboard.css?url";
import { Link, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiKey, authenticate } from "../shopify.server";
import db from "../db.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
const REVIEW_EMBED_HANDLE = "kr-reviews-app-embed";
const REVIEW_WIDGET_HANDLE = "reviews_display";
export const links = () => [
  {
    rel: "stylesheet",
    href: "https://fonts.googleapis.com/css2?family=Manrope:wght@600;700&display=swap",
  },
  {
    rel: "stylesheet",
    href: "https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;600&display=swap",
  },
  {
    rel: "stylesheet",
    href: "https://fonts.googleapis.com/css2?family=Source+Code+Pro:wght@500&display=swap",
  },
  {
    rel: "stylesheet",
    href: "https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&display=block",
  },
  { rel: "stylesheet", href: dashboardCss },
];
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const themeEditorUrl = apiKey
    ? `https://${shop}/admin/themes/current/editor?${new URLSearchParams({
        context: "apps",
        template: "product",
        activateAppId: `${apiKey}/${REVIEW_EMBED_HANDLE}`,
      }).toString()}`
    : null;
  const reviewWidgetEditorUrl = apiKey
    ? `https://${shop}/admin/themes/current/editor?${new URLSearchParams({
        template: "product",
        addAppBlockId: `${apiKey}/${REVIEW_WIDGET_HANDLE}`,
        target: "mainSection",
      }).toString()}`
    : null;
  const latest = (status?: string) =>
    db.review.findMany({
      where: { shop, status },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: {
        id: true,
        productTitle: true,
        productId: true,
        reviewerName: true,
        rating: true,
        title: true,
        body: true,
        status: true,
        createdAt: true,
      },
    });
  const [
    total,
    pending,
    approved,
    average,
    recentReviews,
    publishedReviews,
    pendingReviews,
    ratings,
  ] = await Promise.all([
    db.review.count({ where: { shop } }),
    db.review.count({ where: { shop, status: "PENDING" } }),
    db.review.count({ where: { shop, status: "APPROVED" } }),
    db.review.aggregate({
      where: { shop, status: "APPROVED" },
      _avg: { rating: true },
    }),
    latest(),
    latest("APPROVED"),
    latest("PENDING"),
    db.review.groupBy({
      by: ["rating"],
      where: { shop, status: "APPROVED" },
      _count: true,
    }),
  ]);
  return {
    stats: {
      total,
      pending,
      approved,
      averageRating: average._avg.rating ?? 0,
    },
    recentReviews,
    publishedReviews,
    pendingReviews,
    ratings,
    themeEditorUrl,
    reviewWidgetEditorUrl,
  };
};
function AppRatingCard() {
  const shopify = useAppBridge();
  const [requesting, setRequesting] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    try {
      setDismissed(
        window.localStorage.getItem("kr-reviews-rating-dismissed") === "true",
      );
    } catch {
      // Keep the card dismissible for this visit if storage is unavailable.
    }
  }, []);
  async function requestReview() {
    setRequesting(true);
    setUnavailable(false);
    try {
      const result = await shopify.reviews.request();
      setUnavailable(!result.success);
    } catch {
      setUnavailable(true);
    } finally {
      setRequesting(false);
    }
  }
  if (dismissed) return null;
  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem("kr-reviews-rating-dismissed", "true");
    } catch {
      // The in-memory dismissal still applies for the current view.
    }
  };
  return (
    <div
      id="feedback-card"
      className="hidden lg:flex flex-col gap-gutter-sm p-gutter-md rounded-md bg-light-surface-container-low border border-light-outline-variant"
    >
      <div className="flex items-start justify-between gap-gutter-xs">
        <span className="font-label text-label-sm text-light-on-surface">
          Rate KR Product Reviews
        </span>
        <button
          onClick={dismiss}
          type="button"
          id="dismiss-feedback"
          aria-label="Dismiss rating prompt"
          className="inline-flex items-center justify-center w-6 h-6 rounded-xs text-light-on-surface-variant hover:bg-light-surface-container-high transition-colors duration-state-change ease-state-change"
        >
          <span
            className="material-symbols-outlined text-title-md"
            aria-hidden="true"
          >
            close
          </span>
        </button>
      </div>
      <p className="font-body text-body-sm text-light-on-surface-variant">
        Choose your rating in Shopify.
      </p>
      <div
        className="flex items-center gap-gutter-xs"
        role="group"
        aria-label="Rate app from 1 to 5 stars"
      >
        {[1, 2, 3, 4, 5].map((value) => (
          <button
            key={value}
            onClick={requestReview}
            disabled={requesting}
            type="button"
            className="feedback-star text-light-on-surface-variant hover:text-star transition-colors duration-state-change"
            aria-label={`Open Shopify review form (star ${value} of 5)`}
          >
            <span
              className="material-symbols-outlined text-headline-md"
              aria-hidden="true"
            >
              star
            </span>
          </button>
        ))}
      </div>
      {unavailable && (
        <p role="status" className="font-body text-body-sm">
          Shopify cannot open the review form right now. Try again later.
        </p>
      )}
    </div>
  );
}
export default function Index() {
  const {
    stats,
    recentReviews,
    publishedReviews,
    pendingReviews,
    ratings,
    themeEditorUrl,
    reviewWidgetEditorUrl,
  } = useLoaderData<typeof loader>();
  const shopify = useAppBridge();
  const [activation, setActivation] = useState<
    "checking" | "enabled" | "not-enabled" | "error"
  >("checking");
  const [widgetActivation, setWidgetActivation] = useState<
    "checking" | "enabled" | "not-enabled" | "error"
  >("checking");
  const [activationError, setActivationError] = useState("");
  const statusCheckId = useRef(0);
  const checkEmbedStatus = useCallback(async () => {
    const checkId = ++statusCheckId.current;
    setActivation("checking");
    setActivationError("");
    try {
      // The SDK's activation union does not expose handle/status on every
      // variant, while Shopify returns those fields for theme activations.
      const extensions = (await shopify.app.extensions()) as unknown as Array<{
        type: string;
        activations: Array<{ handle: string; target: string; status: string }>;
      }>;
      const activeBlock = (handle: string) =>
        extensions.some((extension) => {
          if (extension.type !== "theme_app_extension") return false;
          return extension.activations.some(
            (block) => block.handle === handle && block.status === "active",
          );
        });
      const enabled = activeBlock(REVIEW_EMBED_HANDLE);
      const widgetEnabled = activeBlock(REVIEW_WIDGET_HANDLE);
      if (checkId !== statusCheckId.current) return;
      setActivation(enabled ? "enabled" : "not-enabled");
      setWidgetActivation(widgetEnabled ? "enabled" : "not-enabled");
    } catch (error) {
      if (checkId !== statusCheckId.current) return;
      console.error(
        "Unable to check the published theme's review embed status.",
        error,
      );
      setActivation("error");
      setWidgetActivation("error");
      setActivationError(
        "Shopify could not confirm the published theme status. Check your connection and try again.",
      );
    }
  }, [shopify]);
  useEffect(() => {
    let disposed = false;
    const refreshWhenVisible = () => {
      if (!disposed && document.visibilityState === "visible")
        void checkEmbedStatus();
    };
    void checkEmbedStatus();
    window.addEventListener("focus", refreshWhenVisible);
    window.addEventListener("pageshow", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      disposed = true;
      statusCheckId.current++;
      window.removeEventListener("focus", refreshWhenVisible);
      window.removeEventListener("pageshow", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [checkEmbedStatus]);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState(0);
  const rows = [recentReviews, publishedReviews, pendingReviews][filter];
  const steps =
    Number(activation === "enabled") + Number(widgetActivation === "enabled");
  const complete = steps === 2;
  const checking = activation === "checking";
  return (
    <div id="kr-dashboard">
      <div className="bg-light-surface text-light-on-surface font-body antialiased">
        <div className="flex flex-col">
          <header className="flex items-center justify-between gap-gutter-md p-gutter-lg bg-light-surface-container-lowest border-b border-light-outline-variant">
            <div className="flex items-center gap-gutter-md">
              <div className="w-9 h-9 rounded-md bg-success-container text-on-success-container flex items-center justify-center shrink-0">
                <span
                  className="material-symbols-outlined text-headline-md"
                  style={{ fontVariationSettings: "'FILL' 1" }}
                  aria-hidden="true"
                >
                  star
                </span>
              </div>
              <div className="flex flex-col">
                <span className="font-title text-title-md text-light-on-surface">
                  KR Product Reviews
                </span>
                <span className="font-label text-label-sm text-light-on-surface-variant">
                  Free plan · 15-day trial
                </span>
              </div>
            </div>
            <AppRatingCard />
          </header>
          <main className="flex-1 min-w-0 p-page-margin">
            <div className="max-w-6xl mx-auto flex flex-col gap-gutter-xl">
              <header className="flex flex-col md:flex-row md:items-center md:justify-between gap-gutter-lg">
                <div className="flex flex-col gap-gutter-xs">
                  <h1 className="font-headline text-headline-lg text-light-on-surface text-balance">
                    Dashboard overview
                  </h1>
                  <p className="font-body text-body-md text-light-on-surface-variant text-pretty">
                    Track storefront ratings, moderate customer reviews, and
                    manage automated requests.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-gutter-sm shrink-0">
                  <Link
                    to="/app/review-requests"
                    className="inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm rounded-sm bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant hover:bg-light-surface-container-low transition-colors duration-state-change ease-state-change focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary"
                  >
                    <span className="font-label text-label-lg">
                      Automated review requests
                    </span>
                  </Link>
                  <Link
                    to="/app/reviews"
                    className="inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm rounded-sm bg-light-primary text-light-on-primary border border-light-primary hover:bg-light-primary-container transition-colors duration-state-change ease-state-change focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary"
                  >
                    <span className="font-label text-label-lg">
                      Open review management
                    </span>
                  </Link>
                </div>
              </header>
              <section
                aria-label="Storefront integration status"
                className="rounded-md bg-light-surface-container-lowest border border-light-outline-variant p-gutter-lg flex flex-col gap-gutter-md"
              >
                <div className="flex flex-wrap items-center justify-between gap-gutter-md">
                  <div className="flex flex-wrap items-center gap-gutter-md">
                    <span
                      role="status"
                      className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-full bg-success-container text-on-success-container"
                    >
                      <span
                        className="material-symbols-outlined text-body-sm"
                        aria-hidden="true"
                      >
                        {complete ? "check_circle" : "info"}
                      </span>
                      <span className="font-label text-label-sm">
                        {checking
                          ? "Checking setup…"
                          : `${complete ? "Setup complete" : "Setup"} · ${steps} of 2 active`}
                      </span>
                    </span>
                    <p className="font-body text-body-sm text-light-on-surface-variant">
                      {activationError ||
                        (complete
                          ? "App embed and product reviews widget are live on your published theme."
                          : "Enable the app embed and review widget on your published theme.")}
                    </p>
                  </div>
                  <button
                    type="button"
                    id="toggle-setup-details"
                    aria-expanded={open}
                    onClick={() => setOpen(!open)}
                    aria-controls="setup-steps-drawer"
                    className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-sm border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface hover:bg-light-surface-container-low transition-colors duration-state-change ease-state-change"
                  >
                    <span
                      className="font-label text-label-sm"
                      id="toggle-setup-label"
                    >
                      {open ? "Hide steps" : "View steps"}
                    </span>
                    <span
                      className="material-symbols-outlined text-title-md"
                      id="toggle-setup-icon"
                      aria-hidden="true"
                    >
                      {open ? "expand_less" : "expand_more"}
                    </span>
                  </button>
                </div>
                <div
                  id="setup-steps-drawer"
                  hidden={!open}
                  className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md pt-gutter-md border-t border-light-surface-container-high"
                >
                  <div className="p-gutter-lg rounded-sm bg-light-surface-container-low border border-light-outline-variant flex items-start justify-between gap-gutter-md">
                    <div className="flex flex-col gap-gutter-xs">
                      <span className="font-title text-title-md text-light-on-surface">
                        Step 1 · Enable the app embed
                      </span>
                      <span className="font-body text-body-sm text-light-on-surface-variant">
                        Connect KR Reviews to your storefront theme.
                      </span>
                    </div>
                    {activation === "enabled" ? (
                      <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full bg-success-container text-on-success-container shrink-0">
                        <span
                          className="material-symbols-outlined text-label-sm"
                          aria-hidden="true"
                        >
                          check
                        </span>
                        <span className="font-label text-label-sm">
                          Completed
                        </span>
                      </span>
                    ) : themeEditorUrl ? (
                      <a
                        className="font-label text-label-sm text-light-primary"
                        target="_top"
                        href={themeEditorUrl}
                      >
                        Open theme editor
                      </a>
                    ) : null}
                  </div>
                  <div className="p-gutter-lg rounded-sm bg-light-surface-container-low border border-light-outline-variant flex items-start justify-between gap-gutter-md">
                    <div className="flex flex-col gap-gutter-xs">
                      <span className="font-title text-title-md text-light-on-surface">
                        Step 2 · Add the review widget
                      </span>
                      <span className="font-body text-body-sm text-light-on-surface-variant">
                        {widgetActivation === "enabled"
                          ? "Product reviews block active on product template."
                          : "Add the product reviews block to your product template."}
                      </span>
                    </div>
                    {widgetActivation === "enabled" ? (
                      <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full bg-success-container text-on-success-container shrink-0">
                        <span
                          className="material-symbols-outlined text-label-sm"
                          aria-hidden="true"
                        >
                          check
                        </span>
                        <span className="font-label text-label-sm">
                          Completed
                        </span>
                      </span>
                    ) : reviewWidgetEditorUrl ? (
                      <a
                        className="font-label text-label-sm text-light-primary"
                        target="_top"
                        href={reviewWidgetEditorUrl}
                      >
                        Open theme editor
                      </a>
                    ) : null}
                  </div>
                </div>
                {open && !complete && (
                  <button
                    className="font-label text-label-sm"
                    disabled={checking}
                    onClick={() => void checkEmbedStatus()}
                  >
                    Check status
                  </button>
                )}
              </section>
              <section
                aria-label="Key metrics"
                className="grid grid-cols-1 md:grid-cols-3 gap-gutter-lg items-stretch"
              >
                <article className="h-full rounded-md bg-light-surface-container-lowest border border-light-outline-variant p-card-pad flex flex-col justify-between gap-gutter-md">
                  <header className="flex items-center justify-between gap-gutter-sm">
                    <h2 className="font-title text-title-md text-light-on-surface">
                      Total reviews
                    </h2>
                    <span
                      className="material-symbols-outlined text-headline-md text-light-on-surface-variant"
                      aria-hidden="true"
                    >
                      reviews
                    </span>
                  </header>
                  <div className="flex items-baseline justify-between gap-gutter-sm">
                    <p className="font-display text-display-lg-mobile lg:text-display-lg text-light-on-surface tabular-nums">
                      {stats.total}
                    </p>
                    <span className="font-body text-body-sm text-light-on-surface-variant">
                      {stats.total === stats.approved
                        ? "Published on storefront"
                        : stats.approved + " published on storefront"}
                    </span>
                  </div>
                </article>
                <article className="h-full rounded-md bg-light-surface-container-lowest border border-light-outline-variant p-card-pad flex flex-col justify-between gap-gutter-md">
                  <header className="flex items-center justify-between gap-gutter-sm">
                    <h2 className="font-title text-title-md text-light-on-surface">
                      Pending
                    </h2>
                    <span
                      className="material-symbols-outlined text-headline-md text-light-on-surface-variant"
                      aria-hidden="true"
                    >
                      pending_actions
                    </span>
                  </header>
                  <div className="flex items-baseline justify-between gap-gutter-sm">
                    <p className="font-display text-display-lg-mobile lg:text-display-lg text-light-on-surface tabular-nums">
                      {stats.pending}
                    </p>
                    <span className="font-body text-body-sm text-light-on-surface-variant">
                      {stats.pending
                        ? "Awaiting moderation"
                        : "All reviews moderated"}
                    </span>
                  </div>
                </article>
                <article className="h-full rounded-md bg-light-surface-container-lowest border border-light-outline-variant p-card-pad flex flex-col justify-between gap-gutter-md">
                  <header className="flex items-center justify-between gap-gutter-sm">
                    <h2 className="font-title text-title-md text-light-on-surface">
                      Average rating
                    </h2>
                    <span
                      className="material-symbols-outlined text-headline-md text-star"
                      style={{ fontVariationSettings: "'FILL' 1" }}
                      aria-hidden="true"
                    >
                      star
                    </span>
                  </header>
                  <div className="flex items-baseline justify-between gap-gutter-sm">
                    <p className="font-display text-display-lg-mobile lg:text-display-lg text-light-on-surface tabular-nums">
                      {stats.approved
                        ? stats.averageRating.toFixed(1)
                        : "\u2014"}{" "}
                      <span className="font-headline text-headline-md text-light-on-surface-variant">
                        / 5
                      </span>
                    </p>
                    <span className="font-body text-body-sm text-light-on-surface-variant">
                      Across {stats.approved} reviews
                    </span>
                  </div>
                </article>
              </section>
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-xl items-start">
                <div className="lg:col-span-8 flex flex-col gap-gutter-md">
                  <div className="flex flex-wrap items-center justify-between gap-gutter-md">
                    <h2 className="font-headline text-headline-md text-light-on-surface">
                      Recent reviews
                    </h2>
                    <div
                      className="flex items-center gap-gutter-xs"
                      role="tablist"
                      aria-label="Filter reviews"
                    >
                      {["All", "Published", "Pending"].map((label, index) => (
                        <button
                          type="button"
                          role="tab"
                          key={label}
                          aria-selected={filter === index}
                          onClick={() => setFilter(index)}
                          className={
                            filter === index
                              ? "review-filter-btn px-gutter-md py-gutter-xs rounded-full bg-light-secondary-container text-light-on-secondary-container transition-colors duration-state-change ease-state-change"
                              : "review-filter-btn px-gutter-md py-gutter-xs rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface-variant hover:bg-light-surface-container-low transition-colors duration-state-change ease-state-change"
                          }
                        >
                          <span className="font-label text-label-sm">
                            {label} (
                            {
                              [stats.total, stats.approved, stats.pending][
                                index
                              ]
                            }
                            )
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="w-full overflow-x-auto rounded-md border border-light-outline-variant bg-light-surface-container-lowest">
                    <table
                      hidden={!rows.length}
                      className="w-full text-left border-collapse"
                      id="reviews-table"
                    >
                      <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
                        <tr>
                          <th scope="col" className="px-gutter-lg py-gutter-md">
                            <span className="font-label text-label-sm text-light-on-surface-variant">
                              Customer &amp; review
                            </span>
                          </th>
                          <th scope="col" className="px-gutter-lg py-gutter-md">
                            <span className="font-label text-label-sm text-light-on-surface-variant">
                              Product
                            </span>
                          </th>
                          <th scope="col" className="px-gutter-lg py-gutter-md">
                            <span className="font-label text-label-sm text-light-on-surface-variant">
                              Rating
                            </span>
                          </th>
                          <th scope="col" className="px-gutter-lg py-gutter-md">
                            <span className="font-label text-label-sm text-light-on-surface-variant">
                              Status
                            </span>
                          </th>
                        </tr>
                      </thead>
                      <tbody
                        className="divide-y divide-light-surface-container-high"
                        id="reviews-tbody"
                      >
                        {rows.map((review) => (
                          <tr
                            key={review.id}
                            className="hover:bg-light-surface-container-low transition-colors duration-state-change ease-state-change"
                          >
                            <td className="px-gutter-lg py-gutter-md">
                              <div className="flex flex-col gap-gutter-xs">
                                <span className="font-title text-title-md text-light-on-surface">
                                  {review.reviewerName}
                                </span>
                                <span className="font-body text-body-sm text-light-on-surface-variant">
                                  {review.title || review.body}
                                </span>
                              </div>
                            </td>
                            <td className="px-gutter-lg py-gutter-md">
                              <span className="font-body text-body-sm text-light-on-surface">
                                {review.productTitle || review.productId}
                              </span>
                            </td>
                            <td className="px-gutter-lg py-gutter-md">
                              <span className="inline-flex items-center gap-gutter-xs">
                                <span
                                  className="material-symbols-outlined text-body-md text-star"
                                  style={{ fontVariationSettings: "'FILL' 1" }}
                                  aria-hidden="true"
                                >
                                  star
                                </span>
                                <span className="font-mono text-mono-md text-light-on-surface tabular-nums">
                                  {review.rating.toFixed(1)}
                                </span>
                              </span>
                            </td>
                            <td className="px-gutter-lg py-gutter-md">
                              <span
                                className={
                                  review.status === "APPROVED"
                                    ? "inline-flex items-center px-gutter-sm py-gutter-xs rounded-full bg-success-container text-on-success-container"
                                    : "inline-flex px-gutter-sm py-gutter-xs rounded-full bg-light-surface-container-high"
                                }
                              >
                                <span className="font-label text-label-sm">
                                  {review.status === "APPROVED"
                                    ? "Published"
                                    : review.status.toLowerCase()}
                                </span>
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div
                      id="empty-pending-state"
                      hidden={!!rows.length}
                      className="p-card-pad text-center flex flex-col items-center gap-gutter-sm"
                    >
                      <span
                        className="material-symbols-outlined text-headline-lg text-light-on-surface-variant"
                        aria-hidden="true"
                      >
                        task_alt
                      </span>
                      <p className="font-title text-title-md text-light-on-surface">
                        {
                          [
                            "No reviews yet",
                            "No published reviews",
                            "No pending reviews",
                          ][filter]
                        }
                      </p>
                      <p className="font-body text-body-sm text-light-on-surface-variant">
                        {filter === 2
                          ? "All customer submissions have been reviewed."
                          : "Reviews will appear here."}
                      </p>
                    </div>
                  </div>
                </div>
                <div className="lg:col-span-4 flex flex-col gap-gutter-lg">
                  <article className="rounded-md bg-light-surface-container-lowest border border-light-outline-variant p-card-pad flex flex-col gap-gutter-lg">
                    <header className="flex items-center justify-between gap-gutter-sm">
                      <h2 className="font-title text-title-md text-light-on-surface">
                        Rating breakdown
                      </h2>
                      <span className="font-mono text-mono-md text-light-on-surface-variant tabular-nums">
                        {stats.approved} total
                      </span>
                    </header>
                    <div className="flex flex-col gap-gutter-md">
                      {[5, 4, 3, 2, 1].map((score) => {
                        const count =
                          ratings.find((item) => item.rating === score)
                            ?._count ?? 0;
                        return (
                          <div
                            key={score}
                            className="flex items-center gap-gutter-md"
                          >
                            <span className="font-mono text-mono-md text-light-on-surface w-8 tabular-nums">
                              {score} ★
                            </span>
                            <div className="flex-1 h-2 rounded-full bg-light-surface-container-high overflow-hidden">
                              <div
                                className="h-full rounded-full bg-star"
                                style={{
                                  width:
                                    (count / Math.max(stats.approved, 1)) *
                                      100 +
                                    "%",
                                }}
                              ></div>
                            </div>
                            <span className="font-mono text-mono-md text-light-on-surface-variant w-6 text-right tabular-nums">
                              {count}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </article>
                  <article className="rounded-md bg-light-surface-container-lowest border border-light-outline-variant p-card-pad flex flex-col gap-gutter-md">
                    <header className="flex items-center justify-between gap-gutter-sm">
                      <h2 className="font-title text-title-md text-light-on-surface">
                        Automated review requests
                      </h2>
                      <span className="inline-flex items-center px-gutter-sm py-gutter-xs rounded-full bg-light-surface-container-high text-light-on-surface-variant">
                        <span className="font-label text-label-sm">Ready</span>
                      </span>
                    </header>
                    <p className="font-body text-body-sm text-light-on-surface-variant text-pretty">
                      Invite verified buyers to leave a product review
                      automatically after order fulfillment.
                    </p>
                    <footer className="pt-gutter-sm border-t border-light-surface-container-high">
                      <Link
                        to="/app/review-requests#request-settings"
                        className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm rounded-sm bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant hover:bg-light-surface-container-low transition-colors duration-state-change ease-state-change focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary"
                      >
                        <span className="font-label text-label-lg">
                          Configure requests
                        </span>
                      </Link>
                    </footer>
                  </article>
                </div>
              </section>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
