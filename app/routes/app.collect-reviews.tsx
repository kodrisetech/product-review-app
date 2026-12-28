import { Form, Link, useActionData, useLoaderData } from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useEffect } from "react";
import { randomUUID } from "node:crypto";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import {
  fillEmailTokens,
  getEmailTemplateSettings,
  sendConfiguredEmail,
} from "../email-templates.server";
import { getReviewRequestReadiness } from "../review-request-readiness.server";

const DEFAULT_SCHEDULE = {
  domesticCountryCode: "US",
  domesticDelayDays: 14,
  internationalDelayDays: 14,
  posDelayDays: 7,
  domesticReminders: 0,
  internationalReminders: 0,
  posReminders: 0,
};

function readSchedule(value?: string | null) {
  try {
    return { ...DEFAULT_SCHEDULE, ...(value ? JSON.parse(value) : {}) };
  } catch {
    return { ...DEFAULT_SCHEDULE };
  }
}

export async function loader({ request }: LoaderFunctionArgs) {
  const { session, admin } = await authenticate.admin(request);
  const url = new URL(request.url);
  const tab = ["overview", "email", "request", "scheduling"].includes(url.searchParams.get("tab") || "")
    ? url.searchParams.get("tab")!
    : "overview";
  let schedule = { ...DEFAULT_SCHEDULE };
  let enabled = false;
  let readiness = {
    fulfillmentWebhookEnabled: false,
    resendApiKeyConfigured: Boolean(process.env.RESEND_API_KEY?.trim()),
    senderAddressConfigured: Boolean(process.env.REVIEW_REQUEST_FROM_EMAIL?.trim()),
    cronSecretConfigured: Boolean(process.env.CRON_SECRET?.trim()),
    defaultDelayMinutes: 7 * 24 * 60,
  };
  if (tab === "scheduling") {
    const [scheduleRow, requestSettings, requestReadiness] = await Promise.all([
      db.widgetCustomization.findUnique({ where: { shop_widgetType: { shop: session.shop, widgetType: "reviewRequestSchedule" } }, select: { settings: true } }),
      db.reviewRequestSettings.findUnique({ where: { shop: session.shop } }),
      getReviewRequestReadiness(),
    ]);
    schedule = readSchedule(scheduleRow?.settings);
    enabled = requestSettings?.enabled ?? false;
    readiness = requestReadiness;
  }
  const emailSettings = tab === "email" ? await getEmailTemplateSettings(session.shop) : null;
  let products: Array<{ id: string; title: string }> = [];
  if (tab === "request") {
    try {
      const productResponse = await admin.graphql(`#graphql
        query CollectReviewProducts { products(first: 100, sortKey: TITLE) { nodes { id title } } }
      `);
      const payload = await productResponse.json() as { data?: { products?: { nodes: Array<{ id: string; title: string }> } } };
      products = payload.data?.products?.nodes || [];
    } catch { /* keep product selector empty if Shopify is temporarily unavailable */ }
  }
  return {
    tab,
    schedule,
    enabled,
    readiness,
    products,
    shop: session.shop,
    emailConfigured: readiness.resendApiKeyConfigured && readiness.senderAddressConfigured,
    emailSettings,
  };
}

export async function action({ request }: ActionFunctionArgs) {
  const { session, admin } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = String(form.get("intent") || "");

  if (intent === "save-email-types") {
    const current = await getEmailTemplateSettings(session.shop);
    const enabledKeys = [
      "reviewRequestEmail", "requestReminder", "mediaReminder",
      "photoReviewDiscountReminder", "reviewConfirmation",
      "storeReviewConfirmation", "replyNotification",
    ] as const;
    const values = { ...current };
    for (const key of enabledKeys) values[key] = form.get(key) === "on";
    await db.widgetCustomization.upsert({
      where: { shop_widgetType: { shop: session.shop, widgetType: "emailTemplates" } },
      create: { shop: session.shop, widgetType: "emailTemplates", settings: JSON.stringify(values) },
      update: { settings: JSON.stringify(values), updatedAt: new Date() },
    });
    return { emailTypesSaved: true };
  }

  if (intent === "toggle-email-type") {
    const key = String(form.get("setting") || "");
    const enabledKeys = [
      "reviewRequestEmail", "requestReminder", "mediaReminder",
      "photoReviewDiscountReminder", "reviewConfirmation",
      "storeReviewConfirmation", "replyNotification",
    ] as const;
    if (!enabledKeys.includes(key as (typeof enabledKeys)[number])) return { emailTypeError: "Unknown email type." };
    const typedKey = key as (typeof enabledKeys)[number];
    const current = await getEmailTemplateSettings(session.shop);
    const values = { ...current, [typedKey]: form.get("enabled") === "true" };
    await db.widgetCustomization.upsert({
      where: { shop_widgetType: { shop: session.shop, widgetType: "emailTemplates" } },
      create: { shop: session.shop, widgetType: "emailTemplates", settings: JSON.stringify(values) },
      update: { settings: JSON.stringify(values), updatedAt: new Date() },
    });
    return { emailTypeToggled: typedKey, enabled: values[typedKey] };
  }

  if (intent === "send-test-email") {
    const recipient = String(form.get("testEmail") || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient) || recipient.length > 254) return { testEmailError: "Enter a valid email address." };
    try {
      const accepted = await sendConfiguredEmail({
        shop: session.shop,
        to: recipient,
        subject: "KR Reviews · Resend test email",
        heading: "Your email setup is working",
        message: "This test message was sent by KR Reviews through Resend. A successful result means Resend accepted the message; check the inbox and spam folder for delivery.",
        idempotencyKey: `kr-resend-test-${session.shop}-${recipient}-${Math.floor(Date.now() / 60_000)}`,
      });
      if (!accepted) return { testEmailError: "Resend is not configured or did not accept the message. Check your API key and verified sender address." };
      return { testEmailMessage: `Resend accepted a test email for ${recipient}.` };
    } catch (error) {
      console.error("Unable to send Resend test email.", error);
      return { testEmailError: "Could not connect to Resend. Check the server logs and try again." };
    }
  }

  if (intent === "save-schedule") {
    const domesticCountryCode = String(form.get("domesticCountryCode") || "US").trim().toUpperCase();
    const domesticDelayDays = Number(form.get("domesticDelayDays"));
    const internationalDelayDays = Number(form.get("internationalDelayDays"));
    const posDelayDays = Number(form.get("posDelayDays"));
    if (!/^[A-Z]{2}$/.test(domesticCountryCode) || [domesticDelayDays, internationalDelayDays, posDelayDays].some((days) => !Number.isInteger(days) || days < 1 || days > 60)) {
      return { error: "Choose a valid country code and delays between 1 and 60 days." };
    }
    const schedule = { domesticCountryCode, domesticDelayDays, internationalDelayDays, posDelayDays, domesticReminders: 0, internationalReminders: 0, posReminders: 0 };
    await db.widgetCustomization.upsert({
      where: { shop_widgetType: { shop: session.shop, widgetType: "reviewRequestSchedule" } },
      create: { shop: session.shop, widgetType: "reviewRequestSchedule", settings: JSON.stringify(schedule) },
      update: { settings: JSON.stringify(schedule), updatedAt: new Date() },
    });
    const enabled = form.get("enabled") === "true";
    await db.reviewRequestSettings.upsert({
      where: { shop: session.shop },
      create: { shop: session.shop, enabled, delayMinutes: domesticDelayDays * 1440, delayDays: domesticDelayDays },
      update: { enabled, delayMinutes: domesticDelayDays * 1440, delayDays: domesticDelayDays },
    });
    return { message: "Request scheduling saved." };
  }

  if (intent === "send-manual-request") {
    const recipient = String(form.get("email") || "").trim().toLowerCase();
    const name = String(form.get("name") || "").trim().slice(0, 100);
    const rawProductId = String(form.get("productId") || "").trim();
    const productId = rawProductId.match(/(?:gid:\/\/shopify\/Product\/)?(\d{1,20})$/)?.[1];
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient) || recipient.length > 254) return { manualError: "Enter a valid customer email address." };
    if (!productId) return { manualError: "Choose a product for this review request." };
    const emailSettings = await getEmailTemplateSettings(session.shop);
    if (!emailSettings.reviewRequestEmail) return { manualError: "Review request emails are turned off in Email → Manage." };
    const productResponse = await admin.graphql(`#graphql
      query ManualReviewProduct($id: ID!) { product(id: $id) { id title handle } }
    `, { variables: { id: `gid://shopify/Product/${productId}` } });
    const payload = await productResponse.json() as { data?: { product?: { id: string; title: string; handle: string } | null } };
    const product = payload.data?.product;
    if (!productResponse.ok || !product) return { manualError: "Could not find that product in this Shopify store." };
    const scheduledAt = new Date();
    const row = await db.reviewRequest.create({
      data: {
        shop: session.shop,
        orderId: `MANUAL-${randomUUID()}`,
        customerEmail: recipient,
        customerName: name || null,
        productId,
        productTitle: product.title,
        productHandle: product.handle,
        status: "QUEUED",
        scheduledAt,
      },
    });
    try {
      const accepted = await sendConfiguredEmail({
        shop: session.shop,
        to: recipient,
        subject: fillEmailTokens(emailSettings.requestSubject, { customer_name: name || "there", product_title: product.title }),
        heading: emailSettings.requestHeading,
        message: fillEmailTokens(emailSettings.requestMessage, { customer_name: name || "there", product_title: product.title }),
        buttonLabel: emailSettings.requestButton,
        buttonUrl: `https://${session.shop}/products/${encodeURIComponent(product.handle)}?kr_review=1`,
        styled: emailSettings.smartStyling && emailSettings.smartEmailTemplate,
        idempotencyKey: `manual-review-request-${row.id}`,
      });
      if (!accepted) throw new Error("Resend is not configured or did not accept the email.");
      await db.reviewRequest.update({ where: { id: row.id }, data: { status: "SENT", sentAt: new Date() } });
      return { manualMessage: `Review request accepted by Resend for ${recipient}.` };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Email delivery failed.";
      await db.reviewRequest.update({ where: { id: row.id }, data: { status: "FAILED", lastError: message.slice(0, 500) } });
      return { manualError: message };
    }
  }

  return { error: "Choose a valid action." };
}

export default function CollectReviewsPage() {
  const { tab, schedule, enabled, products, emailConfigured, readiness, emailSettings } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  useEffect(() => {
    const closeMenusOnOutsideClick = (event: PointerEvent) => {
      document.querySelectorAll<HTMLDetailsElement>(".kr-email-menu[open]").forEach((menu) => {
        if (!menu.contains(event.target as Node)) menu.open = false;
      });
    };
    document.addEventListener("pointerdown", closeMenusOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeMenusOnOutsideClick);
  }, []);
  return (
    <s-page heading="Collect Reviews" inlineSize="large">
      <div className="kr-page-tabs" role="tablist" aria-label="Collect reviews sections">
        <Link prefetch="intent" className={tab !== "scheduling" ? "is-active" : ""} to="/app/collect-reviews?tab=overview">Request reviews</Link>
        <Link prefetch="intent" className={tab === "scheduling" ? "is-active" : ""} to="/app/collect-reviews?tab=scheduling">Request scheduling</Link>
        <Link prefetch="intent" to="/app/reviews?section=requests">Request history</Link>
      </div>
      {tab === "overview" ? (
        <s-section heading="Choose how to collect reviews">
          <s-paragraph>Choose a channel to manage review invitations. Email requests and post-purchase scheduling are available now.</s-paragraph>
          <div className="kr-paid-feature-grid">
            <article><span>@</span><strong>Email</strong><p>Send a one-time review request or manage automated post-purchase emails.</p><Link className="kr-collect-action kr-collect-action--primary" to="/app/collect-reviews?tab=email">Manage</Link></article>
            <article><span>PN</span><strong>Push notifications</strong><p>Invite shoppers to review from a push message.</p><s-badge>Paid feature · Coming soon</s-badge></article>
            <article><span>WA</span><strong>WhatsApp</strong><p>Send review invitations through WhatsApp.</p><s-badge>Paid feature · Coming soon</s-badge></article>
          </div>
        </s-section>
      ) : tab === "email" ? (
        <>
          <Link className="kr-nested-back" to="/app/collect-reviews?tab=overview">← Back to Collect Reviews</Link>
          <s-section heading="Email review requests">
            {/* <button className="kr-collect-action kr-collect-action--secondary"><Link to="/app/collect-reviews?tab=overview"><span>← back to email page</span></Link></button> */}
            <s-paragraph>Choose whether to send an individual request or configure automatic requests after order fulfillment.</s-paragraph>
            <div className="kr-paid-feature-grid">
              <article><span>＋</span><strong>New request</strong><p>Send a review email to a customer for a selected product.</p><Link className="kr-collect-action kr-collect-action--primary" to="/app/collect-reviews?tab=request">Create request</Link></article>
              <article><span>◷</span><strong>Request scheduling</strong><p>Manage the timing and activation of automated post-purchase emails.</p><Link className="kr-collect-action" to="/app/collect-reviews?tab=scheduling">Manage scheduling</Link></article>
            </div>
          </s-section>
          <s-section heading="Test Resend email">
            <s-paragraph>Send a real test message to an inbox you can access. This confirms the configured Resend sender.</s-paragraph>
            <Form method="post"><input type="hidden" name="intent" value="send-test-email" /><s-stack gap="base"><s-email-field label="Send test email to" name="testEmail" placeholder="you@example.com" required />{actionData?.testEmailError && <s-banner tone="critical">{actionData.testEmailError}</s-banner>}{actionData?.testEmailMessage && <s-banner tone="success">{actionData.testEmailMessage}</s-banner>}<s-button type="submit" variant="secondary">Send test email</s-button></s-stack></Form>
          </s-section>
          {emailSettings && <s-section heading="Choose which emails to send">
            <s-paragraph>Turn each email type on or off for this store. Automated reminders are processed by the daily email dispatcher: the review request reminder becomes eligible 3 days after the initial request, while photo and discount reminders become eligible 24 hours after the review.</s-paragraph>
            <div>
              <div className="kr-email-toggle-list">
                {([
                  ["reviewRequestEmail", "Review request", "Send the existing product review invitation email.", "request"],
                  ["requestReminder", "Review request reminder", "Send 3 days later if no product review has been submitted.", "requestReminder"],
                  ["mediaReminder", "Photo request reminder", "At the next daily run after 24 hours, ask for media on a review without it.", "photoRequestReminder"],
                  ["photoReviewDiscountReminder", "Discount reminder for photo review", "At the next daily run after 24 hours, remind photo reviewers about the configured coupon.", "photoDiscountReminder"],
                  ["reviewConfirmation", "Thank-you email for product review", "Confirm receipt after a shopper submits a product review.", "productReviewThankyou"],
                  ["storeReviewConfirmation", "Thank-you email for store review", "Confirm receipt after a shopper submits a store review.", "storeReviewThankyou"],
                  ["replyNotification", "Review reply email", "Notify the reviewer when the store replies.", "reviewReply"],
                ] as const).map(([setting, title, description, template]) => (
                  <div className="kr-email-manage-row" key={setting}>
                    <div className="kr-email-manage-row__info"><strong>{title}</strong>{emailSettings[setting] && <s-badge tone="success">Enabled</s-badge>}<small>{description}</small></div>
                    <details className="kr-email-menu" onClick={(event) => {
                      if ((event.target as HTMLElement).closest("button, a")) event.currentTarget.open = false;
                    }}>
                      <summary aria-label={`More options for ${title}`} title="More options">⋯</summary>
                      <div className="kr-email-menu__panel">
                        <Form method="post">
                          <input type="hidden" name="intent" value="toggle-email-type" />
                          <input type="hidden" name="setting" value={setting} />
                          <input type="hidden" name="enabled" value={emailSettings[setting] ? "false" : "true"} />
                          <button type="submit">{emailSettings[setting] ? "Disable email" : "Enable email"}</button>
                        </Form>
                        <Link to={`/app/settings?panel=email-templates&template=${template}&editTemplate=1&returnTo=collect-email`}>Edit template</Link>
                      </div>
                    </details>
                  </div>
                ))}
              </div>
              {actionData?.emailTypeToggled && <s-banner tone="success">Email preference updated.</s-banner>}
              {actionData?.emailTypeError && <s-banner tone="critical">{actionData.emailTypeError}</s-banner>}
            </div>
          </s-section>}
        </>
      ) : tab === "request" ? (
        <>
          <s-section heading="Send a new review request">
            <p><Link className="kr-nested-back" to="/app/collect-reviews?tab=overview">← Back to Collect Reviews</Link></p>
            <s-paragraph>Send a product review invitation to a customer. This sends immediately through your configured Resend account and records the result in Reviews → Review requests.</s-paragraph>
            {!emailConfigured && <s-banner tone="warning">Set RESEND_API_KEY and REVIEW_REQUEST_FROM_EMAIL on the server before sending.</s-banner>}
            <Form method="post">
              <input type="hidden" name="intent" value="send-manual-request" />
              <s-stack gap="base">
                <s-email-field label="Customer email" name="email" placeholder="customer@example.com" autocomplete="email" required />
                <s-text-field label="Customer name (optional)" name="name" maxLength={100} />
                <label className="kr-admin-field">Product
                  <select name="productId" required defaultValue="">
                    <option value="" disabled>Select a product</option>
                    {products.map((product) => <option key={product.id} value={product.id}>{product.title}</option>)}
                  </select>
                </label>
                {actionData?.manualError && <s-banner tone="critical">{actionData.manualError}</s-banner>}
                {actionData?.manualMessage && <s-banner tone="success">{actionData.manualMessage}</s-banner>}
                <s-button type="submit" variant="primary" disabled={!emailConfigured || !products.length}>Send review request</s-button>
              </s-stack>
            </Form>
          </s-section>
        </>
      ) : (
        <>
          <Link className="kr-nested-back" to="/app/collect-reviews?tab=overview">← Back to Collect Reviews</Link>
          <s-section heading="Request scheduling">
            <s-paragraph>Choose when automated review requests go out after fulfilled orders. Supplier purchase orders do not trigger this automation.</s-paragraph>
            <Form method="post">
              <input type="hidden" name="intent" value="save-schedule" />
              <s-stack gap="base">
                <s-switch label="Send review requests automatically" name="enabled" value="true" checked={enabled} />
                <div className="kr-request-schedule-grid">
                  <section><h3>Domestic orders</h3><p>Orders from your selected domestic country.</p><label className="kr-admin-field">Country code<input name="domesticCountryCode" defaultValue={schedule.domesticCountryCode} maxLength={2} minLength={2} required /></label><label className="kr-admin-field">Trigger<select disabled value="fulfilled"><option value="fulfilled">After fulfilled</option></select></label><s-number-field label="Send request after (days)" name="domesticDelayDays" min={1} max={60} step={1} value={String(schedule.domesticDelayDays)} required /><label className="kr-admin-field">Reminders<select disabled value="none"><option value="none">No reminders</option></select></label></section>
                  <section><h3>International orders</h3><p>Orders outside the selected domestic country.</p><label className="kr-admin-field">Trigger<select disabled value="fulfilled"><option value="fulfilled">After fulfilled</option></select></label><s-number-field label="Send request after (days)" name="internationalDelayDays" min={1} max={60} step={1} value={String(schedule.internationalDelayDays)} required /><label className="kr-admin-field">Reminders<select disabled value="none"><option value="none">No reminders</option></select></label></section>
                  <section><h3>Point of sale (POS) orders</h3><p>Orders placed through Shopify POS.</p><label className="kr-admin-field">Trigger<select disabled value="fulfilled"><option value="fulfilled">After fulfilled</option></select></label><s-number-field label="Send request after (days)" name="posDelayDays" min={1} max={60} step={1} value={String(schedule.posDelayDays)} required /><label className="kr-admin-field">Reminders<select disabled value="none"><option value="none">No reminders</option></select></label></section>
                </div>
                {actionData?.error && <s-banner tone="critical">{actionData.error}</s-banner>}
                {actionData?.message && <s-banner tone="success">{actionData.message}</s-banner>}
                <s-button type="submit" variant="primary">Save scheduling</s-button>
              </s-stack>
            </Form>
          </s-section>
          <s-section heading="Email delivery setup">
            <s-paragraph>Automated emails are sent by the scheduled dispatcher. On Vercel Hobby it runs daily, so actual sends may happen after the selected delay.</s-paragraph>
            <s-stack direction="inline" gap="base"><s-badge tone={readiness.resendApiKeyConfigured ? "success" : "warning"}>Resend key {readiness.resendApiKeyConfigured ? "configured" : "needed"}</s-badge><s-badge tone={readiness.senderAddressConfigured ? "success" : "warning"}>Sender {readiness.senderAddressConfigured ? "configured" : "needed"}</s-badge><s-badge tone={readiness.cronSecretConfigured ? "success" : "warning"}>Cron secret {readiness.cronSecretConfigured ? "configured" : "needed"}</s-badge></s-stack>
            <s-button href="/app/settings?panel=email-templates">Customize email templates</s-button>
          </s-section>
        </>
      )}
    </s-page>
  );
}
