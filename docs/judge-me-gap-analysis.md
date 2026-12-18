# KR Reviews vs. Judge.me: Feature Gap Roadmap

**Prepared:** 15 December 2026  
**Scope:** Comparison of the current KR Reviews codebase with Judge.me's published Shopify features and help documentation. This is a product roadmap, not a claim of feature parity.

## Current KR Reviews coverage

- Review submission, moderation, approval, replies, bulk actions, search, filters, tags/topics, spam and archive views.
- Product review and rating badge theme blocks; cards, testimonials and video carousels; popup, snippets, grid, FAQ and AI summary blocks.
- Widget appearance settings, theme editor setup guide, and app embed status check.
- Fulfillment-triggered review request queue, Resend delivery, test email, retry for failed requests, and scheduled dispatch.
- CSV review import and one-time KR-to-KR transfer. Imports require moderation before publication.
- Coupon/referral settings and a basic plan page.

## Prioritized gaps

### P0 — Make review collection reliable and trustworthy

1. **Replace daily-only email dispatch with near-real-time scheduling.** The current deployment uses a daily cron on Vercel Hobby, so due requests can wait many hours. Send each request near its scheduled time, with bounded retries, idempotency, and visible attempt history. Keep a daily reconciliation job as a backup.
2. **Signed review-request links and verified purchase attribution.** Current request links open the product form, but the submission route stores `verifiedPurchase: false`; add a signed, expiring, single-use token tied to shop, order, product, and email. Never trust a storefront query parameter alone to mark a review verified.
3. **Request exclusions and shopper controls.** Add unsubscribe/opt-out, invalid/bounced address handling, duplicate suppression across orders, excluded products/customers, and a merchant “send now / skip” action. Store and show the reason a request was skipped or failed.
4. **Request timing controls.** Support trigger options and independent delays for order types or products, plus business-day/time-zone scheduling. Judge.me supports order triggers including Created, Paid, Fulfilled, Delivered, and Archived, and distinguishes order/product scheduling. [Judge.me request scheduling](https://judge.me/help/en/articles/8379844-automatic-review-request-emails)
5. **Email reminder automation.** Support configurable follow-ups (number, delay, stop-on-review) and distinct templates. KR Reviews currently sends only the initial request; the Email Templates UI identifies reminders as not active yet.
6. **Clear delivery analytics.** Add request totals by date/status, review collection rate, bounce/failure reason, and click-through/conversion metrics. Judge.me's request dashboard tracks pending, sent, not sent, reviews collected and date ranges. [Request dashboard](https://judge.me/help/en/articles/8384973-review-requests-dashboard) · [Analytics](https://judge.me/help/en/articles/8375981-analytics)

### P1 — Complete review management and import

7. **Review export and import history.** Add CSV export, import logs, row-level errors, a review preview/column mapper, and support for common spreadsheet formats. Judge.me allows column mapping and product matching by ID, URL, handle or SKU. [Import wizard](https://judge.me/help/en/articles/8223181-importing-reviews-from-your-own-spreadsheet-with-the-import-wizard)
8. **Preserve imported review media.** Current CSV import does not import media columns. Add safe image URL import (validate and copy to managed storage), video policy/limits, and progress/error reporting. Current transfer can carry media already stored on KR Reviews, but only approved reviews and up to 500 per transfer.
9. **More flexible product matching and cross-store migration.** Add SKU/manual mapping and a mapping review step for ambiguous product titles. Current KR-to-KR transfer requires exact title matches, moves only approved product reviews, omits reviewer emails, and is one-time rather than continuous sync.
10. **Featured/pinned reviews and moderation reasons.** Add pin-to-top, saved moderation reasons, audit history, and configurable auto-publish rules. Bulk approve/archive/spam actions already exist; automatic spam detection and a reasoned hide workflow are still gaps. Judge.me supports bulk publishing/hiding and moderation reasons. [Publishing and hiding](https://judge.me/help/en/articles/8368681-publishing-and-hiding-reviews) · [Spam filter](https://judge.me/help/en/articles/8370219-automatic-spam-filter)
11. **Store review collection.** The admin has a Store Reviews view, but the storefront submission endpoint currently creates product reviews. Add a store-level review form, store review moderation, and store review display/fallback behavior.
12. **Customer Questions & Answers.** The current FAQ block displays merchant-configured sample questions; it is not a shopper Q&A workflow. Build question submission, moderation, merchant answers, notifications, and a searchable Q&A widget. Judge.me's FAQ content and customer Q&A are separate capabilities.

### P1 — Storefront, SEO, and ecosystem

13. **Structured data and search integrations.** Add valid Product/Review/AggregateRating JSON-LD (without duplicating a theme's schema), Google Shopping review feed/syndication, and a diagnostics page. The current extension has no JSON-LD or review feed integration.
14. **More placements and widgets.** Existing blocks cover many core displays. Consider a dedicated all-reviews page, trust/verified-review counters, floating reviews tab, cart/cart-drawer placement, and customer-account widgets. Judge.me documents these in its widget catalog. [Judge.me widgets](https://judge.me/help/en/articles/8415708-judge-me-widgets)
15. **Theme/widget status and recommendations.** Show which widgets are live on the active theme, where they are placed, and provide per-widget install/preview links and recommended placement. Current onboarding checks the app embed, but not whether each review block is installed on the intended templates. [Widget recommendations and live widgets](https://judge.me/help/en/articles/18958782-choosing-widgets-for-your-store)
16. **Multi-language content and accessibility.** Add translated widget copy/review rendering, locale-aware date and number formats, accessible media controls, keyboard navigation, and reduced-motion support. Judge.me offers language-aware widgets and translations. [Multi-language widgets](https://judge.me/help/en/articles/8389840-using-multi-language-widgets-to-match-your-store-languages)
17. **Integrations and events.** Add Shopify Flow triggers/actions and webhooks for review submitted/approved/replied, plus integrations with email marketing/helpdesk/social channels. Judge.me documents Flow actions and a broad integration set. [Shopify Flow integration](https://judge.me/help/en/articles/8630762-using-judge-me-as-a-trigger-or-action-in-shopify-flow) · [Integrations overview](https://judge.me/help/en/articles/11632753-getting-started-with-judge-me-new-app-design-2025)

### P2 — Stronger UGC, rewards, and product insights

18. **Move media out of Postgres.** Review uploads are currently stored as base64 in review JSON/text data. Move files to object storage with signed upload URLs, thumbnails, CDN delivery, moderation, quotas, and cleanup. This keeps database queries and backups manageable as photo/video reviews grow.
19. **Complete shopper rewards.** Coupon/referral settings exist, but automate coupon delivery, expiry/reminders, individualized referral attribution, reward tracking, and email templates. Clearly gate paid features by the actual Shopify subscription.
20. **AI summary controls and safeguards.** AI summary exists with a fallback when OpenAI is unavailable. Add regeneration/versioning, language selection, moderation/quality checks, token/cost limits, and a clear source review count/date. Consider AI-assisted reply drafts as a separate opt-in feature.
21. **Review collection conversion tools.** Add request emails with star-rating links, QR/review links for offline use, request timing experiments, and post-review confirmation/reward customization. Judge.me advertises QR/SMS request methods and timing experiments. [Judge.me features](https://judge.me/app/features) · [Timing optimization](https://judge.me/help/en/articles/16120030-optimizing-your-review-request-email-timing)

## Suggested implementation order

1. Signed verified-purchase links and near-real-time dispatch, plus request status/retry visibility.
2. Unsubscribe, duplicate suppression, exclusions, and request reminders.
3. Review export/import mapping, media import, and import logs.
4. Store review collection and real customer Q&A.
5. Structured data, Google review feed, and Flow/webhook integrations.
6. Media object storage, delivery analytics, and completed rewards.

## Important implementation notes

- Do not mark imported reviews as verified purchases unless the destination store can independently validate the purchase.
- Do not publish imported reviews automatically by default; retain the current pending-review moderation flow.
- Use Shopify-approved access scopes and protected-customer-data approval only for capabilities that need them.
- Confirm each widget on product, collection, home, cart, and customer-account surfaces before advertising support for those placements.
- Label paid features based on Shopify subscription state, rather than displaying a static “Awesome” label.

## References

- [Judge.me features](https://judge.me/app/features)
- [Judge.me widget catalog](https://judge.me/help/en/articles/8415708-judge-me-widgets)
- [Automatic review request emails](https://judge.me/help/en/articles/8379844-automatic-review-request-emails)
- [Review requests dashboard](https://judge.me/help/en/articles/8384973-review-requests-dashboard)
- [Analytics](https://judge.me/help/en/articles/8375981-analytics)
- [Review import wizard](https://judge.me/help/en/articles/8223181-importing-reviews-from-your-own-spreadsheet-with-the-import-wizard)
- [Review management and moderation](https://judge.me/help/en/articles/8368681-publishing-and-hiding-reviews)
