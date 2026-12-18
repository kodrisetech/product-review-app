# Deploying the Shopify app to Vercel

## Current readiness

The React Router Vercel preset, PostgreSQL Prisma schema, and minute-frequency Vercel Cron entry are configured in this repository. The review-request dispatcher accepts the authenticated GET requests Vercel Cron sends. Once-per-minute Cron schedules require Vercel Pro or Enterprise; Hobby supports daily schedules only. SQLite migration history is preserved under `prisma/sqlite-archive/`; the active migrations are PostgreSQL-only. Existing local SQLite records are not copied automatically, so export/migrate any data you need before retiring that database.

## Deployment steps

1. **Create a Vercel project.** Push this repository to GitHub, import it in Vercel, use Node.js 22.x, `npm ci` for installation, and `npm run build` for the build command. React Router's Vercel preset is enabled in `react-router.config.ts`.
2. **Create a managed PostgreSQL database.** Configure its pooled connection as `DATABASE_URL` and direct/non-pooled connection as `DATABASE_URL_UNPOOLED`. Neon provides these names through `neon deploy`. Locally, copy `.env.example` to `.env` and use a development database. Apply the initial schema with `npm run db:migrate:deploy` after setting these variables. Do not use a Vercel build step to run migrations; deploy them deliberately against the intended database before serving production traffic.
3. **Set Vercel environment variables** for Production (and Preview if needed):
   - `SHOPIFY_API_KEY`
   - `SHOPIFY_API_SECRET`
   - `SHOPIFY_APP_URL` — the final HTTPS app URL, preferably a stable custom domain
   - `SCOPES` — the exact comma-separated scopes configured for the Shopify app
   - `DATABASE_URL` — pooled PostgreSQL connection string for app requests
   - `DATABASE_URL_UNPOOLED` — direct PostgreSQL connection string used by Prisma migrations
   - `RESEND_API_KEY` and `REVIEW_REQUEST_FROM_EMAIL`
   - `CRON_SECRET` — a long random secret. Vercel sends it as `Authorization: Bearer …` to the scheduled endpoint. The app also accepts `REVIEW_REQUEST_CRON_SECRET` for manually scheduled callers.
   - `SHOPIFY_FULFILLMENT_WEBHOOK_ENABLED=true` only after the production app subscribes to `orders/fulfilled`; on Vercel this explicitly controls the review-request readiness indicator because the Shopify TOML file may not be deployed with the function.
   - `OPENAI_API_KEY` only if AI summaries should use generated summaries
4. **Configure the Shopify app URLs** in the Shopify Dev Dashboard for the production app. Set the Shopify app URL to the embedded home route, `https://YOUR_DOMAIN/app`, and add the callback `https://YOUR_DOMAIN/auth/callback`. Keep `SHOPIFY_APP_URL` set to the HTTPS origin only (`https://YOUR_DOMAIN`); the Shopify SDK derives callback URLs from that origin. Ensure the app URL in the Shopify Dev Dashboard and the selected `shopify.app.toml` config both use `/app`, then deploy that config. Keep the app proxy path `/proxy/reviews` and its `/apps/reviews` storefront route.
5. **Deploy Shopify configuration and extensions** with the production app selected: run `shopify app config link`, link the production app, verify the generated config, then run `shopify app deploy`. Do not deploy the development app's config over the production app.
6. **Deploy the Vercel production branch** and verify embedded Shopify authentication, `/apps/reviews`, review submissions, media display, and webhooks. Vercel Cron runs only on production deployments. The configured job calls `/api/review-requests/dispatch` every minute on supported Vercel plans.
7. **Enable automatic review emails separately.** The current Shopify config does not subscribe to `orders/fulfilled`, and Shopify protected customer data access is required for order email data. Request approval, enable the subscription in the production app configuration, deploy a new Shopify app version, and confirm the Review Requests page reports it as configured.

The review form currently includes media as base64 in the request and stores it in PostgreSQL. Current form limits keep its upload payload below Vercel's 4.5 MB Function request limit, but object storage is a better next step as media volume grows.

## Shopify expiring offline access tokens

This app already enables `future.expiringOfflineAccessTokens: true` in `app/shopify.server.ts`, and the Prisma `Session` model has `refreshToken` and `refreshTokenExpires` columns. The installed Shopify React Router template handles refresh-token storage and refresh when this option is enabled. A read-only check of the local development database found one stored session with a refresh token; it does not establish the state of other installations or a future production database.

For existing installations, deploy the enabled flag and verify that the saved sessions have refresh-token values after merchants use the app. Shopify's migration guide recommends a direct migration flow when you need to migrate inactive shops without waiting for them to open the app. Only run that flow after taking a secure database backup and coordinating the migration with production session storage; a successful exchange invalidates the prior non-expiring token for Admin API requests.
