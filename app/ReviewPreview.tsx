import { useEffect, useRef } from "react";
import script from "./storefront/reviews-display.js?raw";
import styles from "./storefront/reviews-display.css?raw";
import formStyles from "./storefront/review-form.css?raw";

type Sample = {
  name: string;
  rating: number;
  title: string;
  body: string;
  date: string;
};

export function ReviewPreview({
  assets: { markup, formScript, locale },
  settings,
  reviews,
  columns,
  rows,
  navigation,
  mobile,
}: {
  assets: typeof import("./review-preview.server").previewAssets;
  settings: {
    layout: string;
    heading: string;
    intro: string;
    formHeading: string;
    submitLabel: string;
  };
  reviews: Sample[];
  columns: number;
  rows: number;
  navigation: string;
  mobile: boolean;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = viewport.current;
    if (!container) return;
    const observer = new ResizeObserver(([entry]) => {
      const scale = mobile
        ? 1
        : Math.min(1, Math.max(0.25, entry.contentRect.width / 1120));
      container.style.setProperty("--preview-scale", String(scale));
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [mobile]);

  const photos = ["#b56d48", "#425c54", "#738bad"].map(
    (color) =>
      "data:image/svg+xml," +
      encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
      <rect width="120" height="120" fill="#eee9df"/><ellipse cx="60" cy="98" rx="42" ry="6" fill="#d6cfc5"/>
      <path d="M42 45V32a18 18 0 0 1 36 0v13" fill="none" stroke="${color}" stroke-width="6"/>
      <path d="M28 39h64l5 58H23Z" fill="${color}"/><path d="M44 59h32v22H44Z" fill="#fff" opacity=".2"/></svg>`),
  );
  const distribution: Record<number, number> = {};
  const samples = Array.from(
    { length: settings.layout === "CARD" ? 18 : reviews.length },
    (_, i) => {
      const review = reviews[i % reviews.length];
      distribution[review.rating] = (distribution[review.rating] || 0) + 1;
      return {
        ...review,
        reviewerName: review.name,
        createdAt: review.date,
        verifiedPurchase: true,
        body:
          i % 5
            ? review.body
            : review.body +
              " I have used it every day for the last month. The stitching still looks perfect, even after a weekend trip with a lot more packed inside than usual.",
        mediaUrls: JSON.stringify(i % 2 ? [] : photos.slice(i % 3)),
      };
    },
  );
  const data = JSON.stringify({
    widgetSettings: {
      ...settings,
      heading: settings.heading.trim() || locale.reviews.heading,
      intro: settings.intro.trim() || locale.reviews.form.intro,
      formHeading: settings.formHeading.trim() || locale.reviews.form.heading,
      submitLabel: settings.submitLabel.trim() || locale.reviews.form.submit,
    },
    widgetAppearances: {
      reviewGrid: { columns, rows },
      reviewCarousel: { navigation },
    },
    reviews: samples,
    reviewCount: samples.length,
    ratingDistribution: distribution,
    averageRating:
      samples.reduce((sum, review) => sum + review.rating, 0) / samples.length,
  }).replaceAll("<", "\\u003c");

  // Keep preview interactions isolated. No review data leaves the frame.
  const srcDoc = `<!doctype html><meta charset="utf-8"><style>body{font-family:Inter,sans-serif}
    </style><style>${styles}\n${formStyles}</style>${markup}
    <script>
      window.KRReviewsApp = { proxyUrl: "/preview" };
      window.fetch = async (_, options) => Response.json(options?.method === "POST" ? {success:true} : ${data});
    </script><script>${formScript}</script><script>${script}</script>`;
  return (
    <div ref={viewport} style={{ overflow: "hidden", height: "75vh" }}>
      <iframe
        title="Review widget preview"
        sandbox="allow-scripts"
        srcDoc={srcDoc}
        style={{
          display: "block",
          width: "calc(100% / var(--preview-scale, 1))",
          height: "calc(100% / var(--preview-scale, 1))",
          transformOrigin: "top left",
          transform: "scale(var(--preview-scale, 1))",
          border: 0,
        }}
      />
    </div>
  );
}
