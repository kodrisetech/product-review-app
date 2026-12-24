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
      enabled: false,
      delayMinutes: readiness.defaultDelayMinutes,
    },
    readiness,
  };
}

export async function action({ request }: ActionFunctionArgs) {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = formData.get("intent");

  if (intent === "send-test-email") {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    const from = process.env.REVIEW_REQUEST_FROM_EMAIL?.trim();
    if (!apiKey || !from) {
      return {
        testEmail: {
          error:
            "Resend is not configured on this server. Set RESEND_API_KEY and REVIEW_REQUEST_FROM_EMAIL, then redeploy.",
        },
      };
    }

    const recipient = String(formData.get("testEmail") || "")
      .trim()
      .toLowerCase();
    if (
      recipient.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)
    ) {
      return { testEmail: { error: "Enter a valid email address to receive the test." } };
    }

    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `kr-resend-test-${session.shop}-${recipient}-${Math.floor(Date.now() / 60_000)}`,
        },
        body: JSON.stringify({
          from,
          to: [recipient],
          subject: "KR Reviews · Resend test email",
          html: "<div style=\"font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#202223;line-height:1.6\"><h1 style=\"font-size:22px\">Your email setup is working</h1><p>This test message was sent by KR Reviews through Resend.</p><p>When a fulfilled order becomes due, KR Reviews will send the customer a product review request from the configured sender address.</p></div>",
        }),
      });

      const responseBody = await response.text();
      if (!response.ok) {
        let detail = responseBody;
        try {
          const parsed = JSON.parse(responseBody) as { message?: string };
          detail = parsed.message || responseBody;
        } catch {
          // Use Resend's text response when it isn't JSON.
        }
        return {
          testEmail: {
            error: `Resend rejected the test email (HTTP ${response.status}): ${detail.slice(0, 350)}`,
          },
        };
      }

      let emailId = "";
      try {
        emailId = (JSON.parse(responseBody) as { id?: string }).id || "";
      } catch {
        // A successful Resend response still confirms the API accepted the send.
      }
      return {
        testEmail: {
          message: `Resend accepted the test email for ${recipient}.${emailId ? ` Email ID: ${emailId}.` : ""} Check the inbox and spam folder; delivery events are available in Resend Logs.`,
        },
      };
    } catch (error) {
      console.error("Unable to send Resend configuration test email.", error);
      return {
        testEmail: {
          error:
            "Could not connect to Resend. Check the Vercel function logs and try again.",
        },
      };
    }
  }

  if (intent === "save-settings") {
    const delayDays = Number(formData.get("delayDays"));
    if (!Number.isInteger(delayDays) || delayDays < 1 || delayDays > 60) {
      return { error: "Choose a delay between 1 and 60 days." };
    }
    const delayMinutes = delayDays * 24 * 60;

    await db.reviewRequestSettings.upsert({
      where: { shop: session.shop },
      create: {
        shop: session.shop,
        enabled: formData.get("enabled") === "true",
        delayMinutes,
        delayDays: Math.ceil(delayMinutes / (24 * 60)),
      },
      update: {
        enabled: formData.get("enabled") === "true",
        delayMinutes,
        delayDays: Math.ceil(delayMinutes / (24 * 60)),
      },
    });
    return { message: "Review request settings saved." };
  }

  if (intent === "retry") {
    const settings = await db.reviewRequestSettings.findUnique({
      where: { shop: session.shop },
    });
    if (!settings?.enabled) {
      return {
        error: "Enable automated review requests before retrying an email.",
      };
    }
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
  const requestStatusLabels: Record<string, string> = {
    QUEUED: "Scheduled",
    SENT: "Accepted by Resend",
    FAILED: "Failed to send",
  };
  return (
    <s-page heading="Automated review requests" inlineSize="large">
      <s-button slot="primary-action" href="/app">
        Dashboard
      </s-button>
      <s-section>
        <s-banner tone={configuredCount === 4 ? "success" : "warning"}>
          {configuredCount === 4
            ? "Email credentials, sender, Vercel cron secret, and fulfillment webhook are configured. Confirm Shopify customer-data access before expecting automatic emails."
            : `${configuredCount} of 4 app-side setup items are configured. Shopify customer-data approval is a separate required step.`}
        </s-banner>
      </s-section>
      <s-section heading="What this page does">
        <s-paragraph>
          Review requests are emails sent after an order is fulfilled. They ask
          customers to review each product they bought. A customer opens that
          product page and submits a review, which appears in Reviews as
          pending until you approve it.
        </s-paragraph>
        <s-stack gap="small">
          <s-text>1. Shopify reports an order as fulfilled.</s-text>
          <s-text>2. KR Reviews queues one request per product for the selected delay.</s-text>
          <s-text>3. The daily scheduled job sends due emails through Resend.</s-text>
          <s-text>4. The customer submits a review; you moderate it under Reviews.</s-text>
        </s-stack>
        <s-text>
          The email link opens the review form automatically when the Product
          Reviews block is enabled on that product template.
        </s-text>
        <s-banner tone="info">
          Automation is off by default. Turning it off stops queued emails from
          sending. Reviews submitted from an email still require your approval
          before they appear in the storefront widget.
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
              Fulfillment intake, delayed queueing, and Resend delivery are
              implemented. Sending starts only after you enable automation and
              finish the Shopify and hosting setup below.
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
              This app includes a daily Vercel Cron schedule during the
              06:00 UTC hour (11:30 a.m.–12:29 p.m. India time). Hobby
              timing can vary within that hour. Set CRON_SECRET in the
              Vercel Production environment and redeploy. Vercel sends this
              value as the bearer token; REVIEW_REQUEST_CRON_SECRET is for
              manual scheduler callers only.
              Each run sends up to 25 due requests.
            </s-text>
          </s-box>
        </s-stack>
      </s-section>
      <s-section id="request-settings" heading="Request settings">
        <s-banner tone={settings.enabled ? "success" : "info"}>
          {settings.enabled
            ? "Automation is enabled for eligible fulfilled orders."
            : "Automation is currently off. No new requests will be queued or sent."}
        </s-banner>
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
              value={String(Math.max(1, Math.ceil(settings.delayMinutes / (24 * 60))))}
              required
            />
            <s-text color="subdued">
              The timer starts when a customer order is fulfilled. On Vercel
              Hobby, due requests are processed once daily, so they may arrive
              up to about 25 hours after the selected delay. Supplier
              purchase orders do not trigger review requests. When automation
              is disabled, new requests are not queued and existing queued
              requests are held. Changing the delay only affects future orders.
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
      <s-section heading="Test Resend email">
        <s-paragraph>
          Send a real test message to an inbox you can access. This checks the
          production Resend API key and verified sender without creating a
          review request or changing automation settings.
        </s-paragraph>
        <Form method="post">
          <input type="hidden" name="intent" value="send-test-email" />
          <s-stack gap="base">
            <s-email-field
              label="Send test email to"
              name="testEmail"
              placeholder="you@example.com"
              autocomplete="email"
              required
            />
            {actionData?.testEmail?.error && (
              <s-banner tone="critical">{actionData.testEmail.error}</s-banner>
            )}
            {actionData?.testEmail?.message && (
              <s-banner tone="success">{actionData.testEmail.message}</s-banner>
            )}
            <s-button type="submit" variant="primary">
              Send test email
            </s-button>
          </s-stack>
        </Form>
        <s-text color="subdued">
          A successful result confirms Resend accepted the message. Check Resend Logs for delivered, bounced, or delayed events, then check the recipient inbox and spam folder.
        </s-text>
      </s-section>
      <s-grid gridTemplateColumns="repeat(3, minmax(0, 1fr))" gap="base">
        <s-grid-item>
          <s-box border="base" padding="base" borderRadius="base">
            <s-text color="subdued">Emails queued</s-text>
            <s-heading>{counts.queued}</s-heading>
          </s-box>
        </s-grid-item>
        <s-grid-item>
          <s-box border="base" padding="base" borderRadius="base">
            <s-text color="subdued">Accepted by Resend</s-text>
            <s-heading>{counts.sent}</s-heading>
          </s-box>
        </s-grid-item>
        <s-grid-item>
          <s-box border="base" padding="base" borderRadius="base">
            <s-text color="subdued">Needs attention</s-text>
            <s-heading>{counts.failed}</s-heading>
          </s-box>
        </s-grid-item>
      </s-grid>
      <s-section heading="Recent requests">
        {requests.length === 0 ? (
          <s-paragraph>
            When automation is enabled and the Shopify webhook is active,
            eligible fulfilled orders appear here. Each row is one purchased
            product; an order with three products creates three requests.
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
                      {requestStatusLabels[item.status] || item.status}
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
