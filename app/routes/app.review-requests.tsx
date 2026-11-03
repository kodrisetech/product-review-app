import { Form, useActionData, useLoaderData } from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { getReviewRequestReadiness } from "../review-request-readiness.server";

export async function loader({ request }: LoaderFunctionArgs) {
  const { session } = await authenticate.admin(request);
  const [requests, queued, sent, failed, settings, readiness] =
    await Promise.all([
      db.reviewRequest.findMany({
        where: { shop: session.shop },
        orderBy: [{ scheduledAt: "desc" }, { id: "desc" }],
        take: 50,
      }),
      db.reviewRequest.count({
        where: { shop: session.shop, status: "QUEUED" },
      }),
      db.reviewRequest.count({ where: { shop: session.shop, status: "SENT" } }),
      db.reviewRequest.count({
        where: { shop: session.shop, status: "FAILED" },
      }),
      db.reviewRequestSettings.findUnique({ where: { shop: session.shop } }),
      getReviewRequestReadiness(),
    ]);
  return {
    requests,
    counts: { queued, sent, failed },
    settings: settings ?? {
      enabled: true,
      delayDays: readiness.defaultDelayDays,
    },
    readiness,
  };
}

export async function action({ request }: ActionFunctionArgs) {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = formData.get("intent");

  if (intent === "save-settings") {
    const delayDays = Number(formData.get("delayDays"));
    if (!Number.isInteger(delayDays) || delayDays < 1 || delayDays > 60) {
      return { error: "Choose a delay between 1 and 60 days." };
    }

    await db.reviewRequestSettings.upsert({
      where: { shop: session.shop },
      create: {
        shop: session.shop,
        enabled: formData.get("enabled") === "true",
        delayDays,
      },
      update: {
        enabled: formData.get("enabled") === "true",
        delayDays,
      },
    });
    return { message: "Review request settings saved." };
  }

  if (intent === "retry") {
    const requestId = formData.get("requestId");
    if (typeof requestId !== "string" || !requestId) {
      return { error: "Select a request to retry." };
    }

    const result = await db.reviewRequest.updateMany({
      where: {
        id: requestId,
        shop: session.shop,
        status: "FAILED",
        productHandle: { not: null },
      },
      data: { status: "QUEUED", scheduledAt: new Date(), lastError: null },
    });
    return result.count
      ? { message: "Request added back to the send queue." }
      : {
          error:
            "This request can’t be retried. Check its product link and status.",
        };
  }

  return { error: "Choose a valid action." };
}

export default function ReviewRequestsPage() {
  const { requests, counts, settings, readiness } =
    useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const configuredCount = [
    readiness.resendApiKeyConfigured,
    readiness.senderAddressConfigured,
    readiness.cronSecretConfigured,
    readiness.fulfillmentWebhookEnabled,
  ].filter(Boolean).length;
  const statusBadge = (ready: boolean, readyText = "Configured") => (
    <s-badge tone={ready ? "success" : "warning"}>
      {ready ? readyText : "Needs setup"}
    </s-badge>
  );
  return (
    <s-page heading="Automated review requests" inlineSize="large">
      <s-button slot="primary-action" href="/app">
        Dashboard
      </s-button>
      <s-section>
        <s-banner tone={configuredCount === 4 ? "success" : "warning"}>
          {configuredCount === 4
            ? "Email credentials and the fulfillment webhook are configured. Confirm protected customer data access and schedule the dispatch endpoint before expecting automatic emails."
            : `${configuredCount} of 4 technical setup items are configured. Use the checklist below to finish setup. No secret values are shown here.`}
        </s-banner>
      </s-section>
      <s-section heading="Feature status">
        <s-stack gap="base">
          <s-box border="base" borderRadius="base" padding="base">
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-heading>Product review form and submission API</s-heading>
              <s-badge tone="success">Built</s-badge>
            </s-stack>
            <s-text>
              Customers can rate and review a product; submissions are saved for
              moderation.
            </s-text>
          </s-box>
          <s-box border="base" borderRadius="base" padding="base">
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-heading>Review management</s-heading>
              <s-badge tone="success">Built</s-badge>
            </s-stack>
            <s-text>
              Search, filters, moderation, replies, topics, and tags are
              available from Reviews.
            </s-text>
          </s-box>
          <s-box border="base" borderRadius="base" padding="base">
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-heading>
                Post-purchase request queue and email dispatch
              </s-heading>
              <s-badge tone="info">Built · setup required</s-badge>
            </s-stack>
            <s-text>
              Fulfilled-order intake and Resend delivery code are implemented.
              Automatic sending waits for the checklist below.
            </s-text>
          </s-box>
        </s-stack>
      </s-section>
      <s-section heading="Email setup checklist">
        <s-stack gap="base">
          <s-box border="base" borderRadius="base" padding="base">
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-heading>Shopify protected customer data access</s-heading>
              <s-badge tone="warning">Check in Partner Dashboard</s-badge>
            </s-stack>
            <s-text>
              Order customer email is protected data. Request and confirm access
              for this app before enabling the fulfillment webhook.
            </s-text>
            <s-link
              href="https://shopify.dev/docs/apps/launch/protected-customer-data"
              target="_blank"
            >
              Shopify protected data requirements
            </s-link>
          </s-box>
          <s-box border="base" borderRadius="base" padding="base">
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-heading>Fulfillment webhook</s-heading>
              {statusBadge(readiness.fulfillmentWebhookEnabled)}
            </s-stack>
            <s-text>
              The orders/fulfilled subscription is{" "}
              {readiness.fulfillmentWebhookEnabled
                ? "enabled in the app configuration."
                : "currently disabled in shopify.app.toml."}{" "}
              Enable it after Shopify grants the required protected data access.
            </s-text>
          </s-box>
          <s-box border="base" borderRadius="base" padding="base">
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-heading>Resend API key</s-heading>
              {statusBadge(readiness.resendApiKeyConfigured)}
            </s-stack>
            <s-text>
              Create a sending key in Resend, then set it as RESEND_API_KEY in
              your local .env or hosting provider’s server environment.
            </s-text>
            <s-link href="https://resend.com/api-keys" target="_blank">
              Open Resend API keys
            </s-link>
          </s-box>
          <s-box border="base" borderRadius="base" padding="base">
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-heading>Verified sender address</s-heading>
              {statusBadge(
                readiness.senderAddressConfigured,
                "Address configured",
              )}
            </s-stack>
            <s-text>
              Verify your sending domain in Resend, then set
              REVIEW_REQUEST_FROM_EMAIL to an address on that domain, for
              example Reviews &lt;reviews@your-domain.com&gt;.
            </s-text>
            <s-link href="https://resend.com/domains" target="_blank">
              Open Resend domains
            </s-link>
          </s-box>
          <s-box border="base" borderRadius="base" padding="base">
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-heading>Scheduled dispatch</s-heading>
              {statusBadge(readiness.cronSecretConfigured, "Secret configured")}
            </s-stack>
            <s-text>
              Set REVIEW_REQUEST_CRON_SECRET to a long random value, then
              configure your hosting scheduler to POST to
              /api/review-requests/dispatch at least daily with Authorization:
              Bearer &lt;your secret&gt;. The scheduler itself is external to
              this app, so it cannot be detected here.
            </s-text>
          </s-box>
        </s-stack>
      </s-section>
      <s-section heading="Request settings">
        <Form method="post" data-save-bar>
          <input type="hidden" name="intent" value="save-settings" />
          <s-stack gap="base">
            <s-switch
              label="Send review requests automatically"
              name="enabled"
              value="true"
              checked={settings.enabled}
            />
            <s-number-field
              label="Send after fulfillment (days)"
              name="delayDays"
              min={1}
              max={60}
              step={1}
              value={String(settings.delayDays)}
              required
            />
            <s-text color="subdued">
              Applies to future fulfilled orders. Existing queued requests keep
              their scheduled time.
            </s-text>
            {actionData?.error && (
              <s-banner tone="critical">{actionData.error}</s-banner>
            )}
            {actionData?.message && (
              <s-banner tone="success">{actionData.message}</s-banner>
            )}
            <s-button type="submit" variant="primary">
              Save settings
            </s-button>
          </s-stack>
        </Form>
      </s-section>
      <s-grid gridTemplateColumns="repeat(3, minmax(0, 1fr))" gap="base">
        <s-grid-item>
          <s-box border="base" padding="base" borderRadius="base">
            <s-text color="subdued">Queued</s-text>
            <s-heading>{counts.queued}</s-heading>
          </s-box>
        </s-grid-item>
        <s-grid-item>
          <s-box border="base" padding="base" borderRadius="base">
            <s-text color="subdued">Sent</s-text>
            <s-heading>{counts.sent}</s-heading>
          </s-box>
        </s-grid-item>
        <s-grid-item>
          <s-box border="base" padding="base" borderRadius="base">
            <s-text color="subdued">Failed</s-text>
            <s-heading>{counts.failed}</s-heading>
          </s-box>
        </s-grid-item>
      </s-grid>
      <s-section heading="Recent requests">
        {requests.length === 0 ? (
          <s-paragraph>
            Fulfilled orders with a contact email will appear here.
          </s-paragraph>
        ) : (
          <s-stack gap="base">
            {requests.map((item) => (
              <s-box
                key={item.id}
                border="base"
                borderRadius="base"
                padding="base"
              >
                <s-stack gap="small">
                  <s-stack direction="inline" gap="base" alignItems="center">
                    <s-heading>{item.productTitle}</s-heading>
                    <s-badge
                      tone={
                        item.status === "SENT"
                          ? "success"
                          : item.status === "FAILED"
                            ? "critical"
                            : "info"
                      }
                    >
                      {item.status}
                    </s-badge>
                  </s-stack>
                  <s-text>
                    {item.customerEmail} · Order {item.orderId}
                  </s-text>
                  <s-text color="subdued">
                    {item.sentAt
                      ? `Sent ${new Date(item.sentAt).toLocaleString()}`
                      : `Scheduled ${new Date(item.scheduledAt).toLocaleString()}`}
                  </s-text>
                  {item.lastError && (
                    <s-banner tone="critical">{item.lastError}</s-banner>
                  )}
                  {item.status === "FAILED" && item.productHandle && (
                    <Form method="post">
                      <input type="hidden" name="intent" value="retry" />
                      <input type="hidden" name="requestId" value={item.id} />
                      <s-button type="submit" variant="secondary">
                        Retry email
                      </s-button>
                    </Form>
                  )}
                </s-stack>
              </s-box>
            ))}
          </s-stack>
        )}
      </s-section>
    </s-page>
  );
}
