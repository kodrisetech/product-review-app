import { useState } from "react";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";

const WIDGETS = [
  ["review-widget", "Review Widget", "Product reviews and the review submission form."],
  ["star-badge", "Star Rating Badge", "Show product ratings on product and collection pages."],
  ["cards-carousel", "Cards Carousel", "Display customer reviews in a scrolling card layout."],
  ["testimonials-carousel", "Testimonials Carousel", "Feature selected customer testimonials."],
  ["videos-carousel", "Videos Carousel", "Show customer videos and media reviews."],
  ["popup-reviews", "Pop-up Reviews", "Show recent reviews in a storefront pop-up."],
  ["review-snippets", "Review Snippets", "Highlight a selected review in a compact format."],
  ["reviews-grid", "Reviews Grid", "Arrange customer reviews in a configurable grid."],
  ["product-faq", "Product FAQ", "Answer product questions and collect new questions."],
  ["ai-review-summary", "AI Review Summary", "Summarize themes from approved product reviews."],
] as const;

export async function loader({ request }: LoaderFunctionArgs) {
  await authenticate.admin(request);
  const url = new URL(request.url);
  const panel = WIDGETS.some(([id]) => id === url.searchParams.get("panel"))
    ? url.searchParams.get("panel")!
    : "review-widget";
  return { panel, openOnLoad: url.searchParams.get("edit") === "1" };
}

export default function WidgetsPage() {
  const { panel: initialPanel, openOnLoad } = useLoaderData<typeof loader>();
  const [modalPanel, setModalPanel] = useState<string | null>(
    openOnLoad ? initialPanel : null,
  );
  const modalTitle = WIDGETS.find(([id]) => id === modalPanel)?.[1] || "Widget";

  return (
    <s-page heading="Widgets" inlineSize="large">
      <s-section heading="Storefront widgets">
        <s-paragraph>
          Customize the appearance of your storefront widgets. Choose a widget
          to preview and edit it in a separate customization window.
        </s-paragraph>
        <div className="kr-widget-grid">
          {WIDGETS.map(([id, label, description]) => {
            const paid = id === "product-faq" || id === "ai-review-summary";
            return (
              <button
                key={id}
                type="button"
                className={`kr-widget-choice kr-widget-choice--available${paid ? " kr-widget-choice--paid" : ""}`}
                onClick={() => setModalPanel(id)}
              >
                <span className="kr-widget-choice__icon" aria-hidden="true">
                  {id === "star-badge" ? "★" : id === "videos-carousel" ? "▷" : id === "reviews-grid" ? "▦" : id === "product-faq" ? "?" : id === "ai-review-summary" ? "✦" : "★"}
                </span>
                <strong>{label}</strong>
                <span>{description}</span>
                {paid && <s-badge>Free and paid options</s-badge>}
                <span className="kr-widget-choice__action">Customize →</span>
              </button>
            );
          })}
        </div>
      </s-section>
      {modalPanel && (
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
            modal.addEventListener("hide", () => setModalPanel(null), { once: true });
            void modal.show?.();
          }}
        >
          <ui-title-bar title={`Customize ${modalTitle}`} />
        </ui-modal>
      )}
    </s-page>
  );
}
