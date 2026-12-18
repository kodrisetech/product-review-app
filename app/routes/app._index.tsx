import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiKey, authenticate } from "../shopify.server";
import db from "../db.server";
import { boundary } from "@shopify/shopify-app-react-router/server";

const REVIEW_EMBED_HANDLE = "kr-reviews-app-embed";
const REVIEW_WIDGET_HANDLE = "reviews_display";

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

  const [total, pending, approved, average, recentReviews] = await Promise.all([
    db.review.count({ where: { shop } }),
    db.review.count({ where: { shop, status: "PENDING" } }),
    db.review.count({ where: { shop, status: "APPROVED" } }),
    db.review.aggregate({
      where: { shop, status: "APPROVED" },
      _avg: { rating: true },
    }),
    db.review.findMany({
      where: { shop },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: {
        id: true,
        productTitle: true,
        productId: true,
        reviewerName: true,
        rating: true,
        title: true,
        status: true,
        createdAt: true,
      },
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
    themeEditorUrl,
    reviewWidgetEditorUrl,
  };
};

function AppRatingCard() {
  const [rating, setRating] = useState(0);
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
    <s-section>
      <div className="kr-app-rating-card">
        <div className="kr-app-rating-card__copy">
          <span className="kr-app-rating-card__mark" aria-hidden="true">
            ✦
          </span>
          <div>
            <h2>How’s your experience with KR Product Reviews?</h2>
            <p>
              {rating
                ? "Thanks for your rating!"
                : "Rate us by clicking the stars."}
            </p>
          </div>
        </div>
        <div className="kr-app-rating-card__actions">
          <div
            className="kr-app-rating-card__stars"
            role="group"
            aria-label="Rate KR Product Reviews"
          >
            {[1, 2, 3, 4, 5].map((value) => (
              <button
                key={value}
                type="button"
                aria-label={`${value} ${value === 1 ? "star" : "stars"}`}
                aria-pressed={rating === value}
                onClick={() => setRating(value)}
              >
                {value <= rating ? "★" : "☆"}
              </button>
            ))}
          </div>
          <button
            className="kr-app-rating-card__dismiss"
            type="button"
            onClick={dismiss}
          >
            Dismiss
          </button>
        </div>
      </div>
    </s-section>
  );
}

function PlanTrialChip() {
  return (
    <span className="kr-plan-chip">
      <span className="kr-plan-chip__dot" aria-hidden="true" />
      Free plan <span aria-hidden="true">·</span> 15-day free trial available
    </span>
  );
}

export default function Index() {
  const { stats, recentReviews, themeEditorUrl, reviewWidgetEditorUrl } =
    useLoaderData<typeof loader>();
  const shopify = useAppBridge();
  const [activation, setActivation] = useState<
    "checking" | "enabled" | "not-enabled" | "error"
  >("checking");
  const [widgetActivation, setWidgetActivation] = useState<
    "checking" | "enabled" | "not-enabled" | "error"
  >("checking");
  const [activationError, setActivationError] = useState("");
  const [showDashboard, setShowDashboard] = useState(false);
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
      setShowDashboard(false);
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

  const enabled = activation === "enabled";
  if (!enabled || widgetActivation !== "enabled" || !showDashboard) {
    const stepsDone = Number(enabled) + Number(widgetActivation === "enabled");
    const statusLabel =
      activation === "checking"
        ? "Checking status"
        : activation === "enabled"
          ? "Enabled"
          : activation === "error"
            ? "Could not check"
            : "Not enabled";

    return (
      <s-page heading="KR Product Reviews" inlineSize="base">
        <s-section>
          <s-box border="base" borderRadius="large" padding="large">
            <s-stack gap="base">
              <div className="kr-home-brand">
                <span className="kr-home-brand__mark" aria-hidden="true">
                  ★
                </span>
                <div>
                  <span className="kr-home-brand__eyebrow">
                    YOUR REVIEWS, MADE SIMPLE
                  </span>
                  <h1 className="kr-home-title">KR Product Reviews</h1>
                </div>
              </div>
              <PlanTrialChip />
              <s-paragraph>
                Set up your storefront in two quick steps. Shopify confirms each
                step from your published theme.
              </s-paragraph>
              <s-text type="strong">
                Setup progress · {stepsDone} of 2 steps complete
              </s-text>
              <div
                role="progressbar"
                aria-label="Storefront setup progress"
                aria-valuemin={0}
                aria-valuemax={2}
                aria-valuenow={stepsDone}
                className="kr-setup-progress"
              >
                <div
                  className="kr-setup-progress__value"
                  style={{ width: `${stepsDone * 50}%` }}
                />
              </div>
              <s-box border="base" borderRadius="base" padding="base">
                <s-stack gap="small">
                  <s-heading>Step 1 · Enable the app embed</s-heading>
                  <s-text color="subdued">
                    Connect KR Reviews to your storefront.
                  </s-text>
                  <s-badge
                    tone={
                      enabled
                        ? "success"
                        : activation === "checking"
                          ? "warning"
                          : "critical"
                    }
                  >
                    {enabled ? "✓ Completed" : statusLabel}
                  </s-badge>
                  {!enabled && (
                    <s-button
                      variant="primary"
                      disabled={!themeEditorUrl}
                      onClick={() => {
                        if (themeEditorUrl) window.open(themeEditorUrl, "_top");
                      }}
                    >
                      Enable App Embed
                    </s-button>
                  )}
                </s-stack>
              </s-box>
              <s-box border="base" borderRadius="base" padding="base">
                <s-stack gap="small">
                  <s-heading>Step 2 · Add the review widget</s-heading>
                  <s-text color="subdued">
                    Add the Product reviews block to a product template. It
                    includes the review form, which opens in a pop-up when
                    shoppers choose “Write a review.” Add the standalone Review
                    submission form block only if you want a separate form.
                  </s-text>
                  <s-badge
                    tone={
                      widgetActivation === "enabled"
                        ? "success"
                        : widgetActivation === "checking"
                          ? "warning"
                          : widgetActivation === "error"
                            ? "critical"
                            : "warning"
                    }
                  >
                    {widgetActivation === "enabled"
                      ? "✓ Completed"
                      : widgetActivation === "checking"
                        ? "Checking status"
                        : widgetActivation === "error"
                          ? "Could not check"
                          : "Not enabled"}
                  </s-badge>
                  {enabled && widgetActivation !== "enabled" && (
                    <s-button
                      variant="primary"
                      disabled={!reviewWidgetEditorUrl}
                      onClick={() => {
                        if (reviewWidgetEditorUrl)
                          window.open(reviewWidgetEditorUrl, "_top");
                      }}
                    >
                      Add Review Widget
                    </s-button>
                  )}
                </s-stack>
              </s-box>
              {activation === "error" && (
                <s-banner tone="critical">{activationError}</s-banner>
              )}
              {enabled && widgetActivation === "enabled" ? (
                <>
                  <s-banner tone="success">
                    Setup is complete. Both integrations are active on your
                    published theme.
                  </s-banner>
                  <s-button
                    variant="primary"
                    onClick={() => setShowDashboard(true)}
                  >
                    Continue to Dashboard
                  </s-button>
                </>
              ) : (
                <s-button
                  variant="secondary"
                  onClick={() => void checkEmbedStatus()}
                >
                  Refresh setup status
                </s-button>
              )}
              <s-text color="subdued">
                Enable the embed and add the Product reviews block in the theme
                editor, then save and publish. Status reflects Shopify’s
                published theme. The standalone Review submission form block is
                optional.
              </s-text>
            </s-stack>
          </s-box>
        </s-section>
        <AppRatingCard />
        <s-section heading="Dashboard overview">
          <s-grid gridTemplateColumns="repeat(3, minmax(0, 1fr))" gap="base">
            <s-grid-item>
              <s-box border="base" borderRadius="base" padding="base">
                <s-text color="subdued">Total reviews</s-text>
                <s-heading>{stats.total}</s-heading>
              </s-box>
            </s-grid-item>
            <s-grid-item>
              <s-box border="base" borderRadius="base" padding="base">
                <s-text color="subdued">Pending</s-text>
                <s-heading>{stats.pending}</s-heading>
              </s-box>
            </s-grid-item>
            <s-grid-item>
              <s-box border="base" borderRadius="base" padding="base">
                <s-text color="subdued">Average rating</s-text>
                <s-heading>
                  {stats.averageRating
                    ? `${stats.averageRating.toFixed(1)} / 5`
                    : "—"}
                </s-heading>
              </s-box>
            </s-grid-item>
          </s-grid>
          <s-stack direction="inline" gap="base" padding="base">
            <s-button href="/app/reviews">Open review management</s-button>
            <s-button href="/app/collect-reviews?tab=overview">Collect reviews</s-button>
          </s-stack>
        </s-section>
      </s-page>
    );
  }

  return (
    <s-page heading="Product Reviews" inlineSize="base">
      <s-button slot="primary-action" variant="primary" href="/app/reviews">
        Manage reviews
      </s-button>
      <s-button slot="secondary-actions" href="/app/reviews?section=requests">
        Review requests
      </s-button>
      <s-section>
        <PlanTrialChip />
        <s-banner tone="info">
          Customer reviews are collected as pending and appear here for
          moderation.
        </s-banner>
      </s-section>

      <s-grid gridTemplateColumns="repeat(4, minmax(0, 1fr))" gap="base">
        <s-grid-item>
          <s-box border="base" padding="base" borderRadius="base">
            <s-text color="subdued">Total reviews</s-text>
            <s-heading>{stats.total}</s-heading>
          </s-box>
        </s-grid-item>
        <s-grid-item>
          <s-box border="base" padding="base" borderRadius="base">
            <s-text color="subdued">Average rating</s-text>
            <s-heading>
              {stats.averageRating
                ? `${stats.averageRating.toFixed(1)} / 5`
                : "—"}
            </s-heading>
            <s-text color="subdued">Approved reviews</s-text>
          </s-box>
        </s-grid-item>
        <s-grid-item>
          <s-box border="base" padding="base" borderRadius="base">
            <s-text color="subdued">Pending reviews</s-text>
            <s-heading>{stats.pending}</s-heading>
          </s-box>
        </s-grid-item>
        <s-grid-item>
          <s-box border="base" padding="base" borderRadius="base">
            <s-text color="subdued">Published reviews</s-text>
            <s-heading>{stats.approved}</s-heading>
          </s-box>
        </s-grid-item>
      </s-grid>

      <AppRatingCard />
      <s-section heading="Recent reviews" padding="base">
        {recentReviews.length === 0 ? (
          <s-box padding="base" background="subdued" borderRadius="base">
            <s-stack gap="base" alignItems="center">
              <s-icon type="star" size="base" />
              <s-heading>No reviews yet</s-heading>
              <s-paragraph>
                New submissions will appear here after a customer sends the
                storefront review form.
              </s-paragraph>
            </s-stack>
          </s-box>
        ) : (
          <s-stack gap="base">
            {recentReviews.map((review) => (
              <s-box
                key={review.id}
                border="base"
                borderRadius="base"
                padding="base"
              >
                <s-stack gap="small">
                  <s-stack direction="inline" gap="base" alignItems="center">
                    <s-heading>{review.title || "Product review"}</s-heading>
                    <s-badge
                      tone={
                        review.status === "APPROVED"
                          ? "success"
                          : review.status === "REJECTED"
                            ? "critical"
                            : "warning"
                      }
                    >
                      {review.status}
                    </s-badge>
                  </s-stack>
                  <s-text>
                    {review.productTitle || `Product ${review.productId}`}
                  </s-text>
                  <s-text>
                    {"★".repeat(review.rating)}
                    {"☆".repeat(5 - review.rating)} · {review.rating}/5
                  </s-text>
                  <s-text color="subdued">
                    By {review.reviewerName} ·{" "}
                    {new Date(review.createdAt).toLocaleDateString()}
                  </s-text>
                </s-stack>
              </s-box>
            ))}
          </s-stack>
        )}
      </s-section>

      <s-section heading="Getting started">
        <s-unordered-list>
          <s-list-item>Add the review form block to a product page</s-list-item>
          <s-list-item>Review pending submissions</s-list-item>
          <s-list-item>
            Approve reviews to make them available to the storefront API
          </s-list-item>
        </s-unordered-list>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
