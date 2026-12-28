import {
  Form,
  Link,
  redirect,
  useActionData,
  useLoaderData,
  useNavigate,
  useSubmit,
} from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useRef, useState } from "react";

import { authenticate } from "../shopify.server";
import db from "../db.server";
import { fillEmailTokens, getEmailTemplateSettings, sendConfiguredEmail } from "../email-templates.server";

const PAGE_SIZE = 25;
const STATUS_VALUES = ["PENDING", "APPROVED", "REJECTED", "SPAM", "ARCHIVED"];
const TYPE_VALUES = ["PRODUCT", "STORE"];
const SOURCE_VALUES = ["STOREFRONT", "POST_PURCHASE", "IMPORT"];
const FILTER_KEYS = [
  "status",
  "source",
  "rating",
  "type",
  "sentiment",
  "topic",
  "tag",
  "period",
] as const;
const UNSELECTED_FILTER_VALUES = new Set([
  "",
  "any",
  "any status",
  "any source",
  "any rating",
  "any type",
  "any sentiment",
  "any topic",
  "all",
  "all time",
]);

function isUnselectedFilter(value: string) {
  return UNSELECTED_FILTER_VALUES.has(value.trim().toLowerCase());
}

function getWhere(shop: string, params: URLSearchParams) {
  const tab = params.get("tab") ?? "all";
  const search = params.get("q")?.trim();
  const status = params.get("status");
  const source = params.get("source");
  const ratingValue = params.get("rating");
  const rating = ratingValue ? Number(ratingValue) : NaN;
  const type = params.get("type");
  const sentiment = params.get("sentiment");
  const rawTopic = params.get("topic") || "";
  const topic = isUnselectedFilter(rawTopic) ? "" : rawTopic.trim();
  const tag = params.get("tag")?.trim();
  const period = params.get("period");
  const where: Record<string, any> = { shop };

  if (tab === "pending" || tab === "spam" || tab === "archive") {
    where.status = { pending: "PENDING", spam: "SPAM", archive: "ARCHIVED" }[
      tab
    ];
  } else if (tab === "product" || tab === "store") {
    where.reviewType = tab === "product" ? "PRODUCT" : "STORE";
  }
  if (status && STATUS_VALUES.includes(status)) where.status = status;
  if (source && SOURCE_VALUES.includes(source)) where.source = source;
  if (Number.isInteger(rating) && rating >= 1 && rating <= 5)
    where.rating = rating;
  if (type && TYPE_VALUES.includes(type)) where.reviewType = type;
  if (sentiment === "positive") where.rating = { gte: 4 };
  if (sentiment === "neutral") where.rating = 3;
  if (sentiment === "negative") where.rating = { lte: 2 };
  if (topic) where.topic = topic;
  if (tag) where.tags = { contains: tag };
  if (search) {
    where.OR = [
      "reviewerName",
      "reviewerEmail",
      "productTitle",
      "title",
      "body",
    ].map((field) => ({
      [field]: { contains: search },
    }));
  }
  if (period && ["30", "90", "365"].includes(period)) {
    where.createdAt = { gte: new Date(Date.now() - Number(period) * 86400000) };
  }
  return where;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const { session } = await authenticate.admin(request);
  const url = new URL(request.url);
  const section = ["reviews", "requests", "questions"].includes(url.searchParams.get("section") || "")
    ? url.searchParams.get("section")!
    : "reviews";
  const questionTab = ["all", "open", "answered"].includes(url.searchParams.get("qstatus") || "")
    ? url.searchParams.get("qstatus")!
    : "all";
  const questionStatusFilter = questionTab === "all" ? { in: ["OPEN", "ANSWERED"] } : questionTab.toUpperCase();
  const where = getWhere(session.shop, url.searchParams);
  const requestedPage = Number(url.searchParams.get("page"));
  const safePage =
    Number.isSafeInteger(requestedPage) && requestedPage > 0
      ? requestedPage
      : 1;
  let filteredCount = 0;
  let total = 0;
  let pending = 0;
  let approved = 0;
  let averageRating = 0;
  let topics: string[] = [];
  let reviews: Awaited<ReturnType<typeof db.review.findMany>> = [];
  if (section === "reviews") {
    const [count, allCount, pendingCount, approvedCount, rating, topicRows, reviewRows] = await Promise.all([
      db.review.count({ where }),
      db.review.count({ where: { shop: session.shop } }),
      db.review.count({ where: { shop: session.shop, status: "PENDING" } }),
      db.review.count({ where: { shop: session.shop, status: "APPROVED" } }),
      db.review.aggregate({
        where: { shop: session.shop, status: "APPROVED" },
        _avg: { rating: true },
      }),
      db.review.findMany({
        where: { shop: session.shop, topic: { not: null } },
        select: { topic: true },
        distinct: ["topic"],
      }),
      db.review.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (safePage - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
    ]);
    filteredCount = count;
    total = allCount;
    pending = pendingCount;
    approved = approvedCount;
    averageRating = rating._avg.rating ?? 0;
    topics = topicRows.map((item) => item.topic).filter((topic): topic is string => Boolean(topic));
    reviews = reviewRows;
  }
  let requestStats = { total: 0, queued: 0, scheduled: 0, sent: 0, failed: 0 };
  let requestItems: Awaited<ReturnType<typeof db.reviewRequest.findMany>> = [];
  if (section === "requests") {
    const now = new Date();
    const [requestTotal, requestQueued, requestScheduled, requestSent, requestFailed, requestRows] = await Promise.all([
      db.reviewRequest.count({ where: { shop: session.shop } }),
      db.reviewRequest.count({ where: { shop: session.shop, status: "QUEUED" } }),
      db.reviewRequest.count({ where: { shop: session.shop, status: "QUEUED", scheduledAt: { gt: now } } }),
      db.reviewRequest.count({ where: { shop: session.shop, status: "SENT" } }),
      db.reviewRequest.count({ where: { shop: session.shop, status: "FAILED" } }),
      db.reviewRequest.findMany({ where: { shop: session.shop }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50 }),
    ]);
    requestStats = { total: requestTotal, queued: requestQueued, scheduled: requestScheduled, sent: requestSent, failed: requestFailed };
    requestItems = requestRows;
  }
  let questions: any[] = [];
  let questionsOpen = 0;
  let questionsAnswered = 0;
  if (section === "questions") {
    const questionModel = (db as any).customerQuestion;
    if (!questionModel) {
      throw new Response("Customer Questions needs the current Prisma Client. Stop the dev server, run `npx prisma generate`, and restart it.", { status: 503 });
    }
    [questions, questionsOpen, questionsAnswered] = await Promise.all([
      questionModel.findMany({ where: { shop: session.shop, status: questionStatusFilter }, orderBy: { createdAt: "desc" }, take: 100 }),
      questionModel.count({ where: { shop: session.shop, status: "OPEN" } }),
      questionModel.count({ where: { shop: session.shop, status: "ANSWERED" } }),
    ]);
  }
  const totalPages = Math.max(1, Math.ceil(filteredCount / PAGE_SIZE));
  const page = Math.min(safePage, totalPages);
  return {
    section,
    questionStatus: questionTab,
    questions,
    questionCounts: { open: questionsOpen, answered: questionsAnswered },
    requestStats,
    requestItems,
    reviews,
    topics,
    filters: {
      tab: url.searchParams.get("tab") || "all",
      q: url.searchParams.get("q")?.trim() || "",
      status: STATUS_VALUES.includes(url.searchParams.get("status") || "")
        ? url.searchParams.get("status")!
        : "",
      source: SOURCE_VALUES.includes(url.searchParams.get("source") || "")
        ? url.searchParams.get("source")!
        : "",
      rating: /^[1-5]$/.test(url.searchParams.get("rating") || "")
        ? url.searchParams.get("rating")!
        : "",
      type: TYPE_VALUES.includes(url.searchParams.get("type") || "")
        ? url.searchParams.get("type")!
        : "",
      sentiment: ["positive", "neutral", "negative"].includes(
        url.searchParams.get("sentiment") || "",
      )
        ? url.searchParams.get("sentiment")!
        : "",
      topic: isUnselectedFilter(url.searchParams.get("topic") || "")
        ? ""
        : url.searchParams.get("topic")!.trim(),
      tag: url.searchParams.get("tag")?.trim() || "",
      period: ["30", "90", "365"].includes(url.searchParams.get("period") || "")
        ? url.searchParams.get("period")!
        : "all",
    },
    returnTo: `${url.pathname}${url.search}`,
    pagination: { page, totalPages, filteredCount },
    stats: { total, pending, approved, averageRating },
  };
}

export async function action({ request }: ActionFunctionArgs) {
  const { session } = await authenticate.admin(request);
  const data = await request.formData();
  const intent = data.get("intent");
  const returnTo =
    typeof data.get("returnTo") === "string"
      ? String(data.get("returnTo"))
      : "/app/reviews";

  if (intent === "answer-question") {
    const questionModel = (db as any).customerQuestion;
    if (!questionModel) throw new Response("Customer Questions needs the current Prisma Client. Run `npx prisma generate` and restart the app.", { status: 503 });
    const questionId = String(data.get("questionId") || "");
    const answer = String(data.get("answer") || "").trim();
    if (!questionId || !answer || answer.length > 5000) return { questionError: "Enter an answer up to 5,000 characters." };
    const result = await questionModel.updateMany({
      where: { id: questionId, shop: session.shop, status: { not: "HIDDEN" } },
      data: { answer, status: "ANSWERED", answeredAt: new Date() },
    });
    if (!result.count) return { questionError: "Question not found." };
    return redirect(returnTo);
  }

  if (intent === "retry-request") {
    const requestId = String(data.get("requestId") || "");
    const settings = await db.reviewRequestSettings.findUnique({ where: { shop: session.shop } });
    if (!settings?.enabled) return { requestError: "Enable automated review requests before retrying." };
    const result = await db.reviewRequest.updateMany({
      where: { id: requestId, shop: session.shop, status: "FAILED", productHandle: { not: null } },
      data: { status: "QUEUED", scheduledAt: new Date(), lastError: null },
    });
    return result.count ? redirect(returnTo) : { requestError: "This request cannot be retried." };
  }

  if (intent === "reopen-question" || intent === "hide-question") {
    const questionModel = (db as any).customerQuestion;
    if (!questionModel) throw new Response("Customer Questions needs the current Prisma Client. Run `npx prisma generate` and restart the app.", { status: 503 });
    const questionId = String(data.get("questionId") || "");
    if (!questionId) throw new Response("Question not found.", { status: 404 });
    await questionModel.updateMany({
      where: { id: questionId, shop: session.shop },
      data: intent === "hide-question"
        ? { status: "HIDDEN" }
        : { status: "OPEN", answer: null, answeredAt: null },
    });
    return redirect(returnTo);
  }

  if (intent === "reply") {
    const reviewId = data.get("reviewId");
    const reply = data.get("reply");
    if (
      typeof reviewId !== "string" ||
      typeof reply !== "string" ||
      !reply.trim() ||
      reply.length > 5000
    ) {
      throw new Response("Enter a reply up to 5,000 characters.", {
        status: 400,
      });
    }
    const review = await db.review.findFirst({
      where: { id: reviewId, shop: session.shop },
      select: { id: true, reviewerEmail: true, reviewerName: true, productTitle: true },
    });
    if (!review) throw new Response("Review not found.", { status: 404 });
    await db.review.updateMany({
      where: { id: reviewId, shop: session.shop },
      data: { reply: reply.trim() },
    });
    if (review.reviewerEmail) {
      try {
        const emailSettings = await getEmailTemplateSettings(session.shop);
        if (emailSettings.replyNotification) {
          await sendConfiguredEmail({
            shop: session.shop,
            to: review.reviewerEmail,
            subject: fillEmailTokens(emailSettings.reviewReplySubject, { customer_name: review.reviewerName, product_title: review.productTitle || "your purchase", reply: reply.trim() }),
            heading: fillEmailTokens(emailSettings.reviewReplyHeading, { customer_name: review.reviewerName, product_title: review.productTitle || "your purchase", reply: reply.trim() }),
            message: fillEmailTokens(emailSettings.reviewReplyMessage, { customer_name: review.reviewerName, product_title: review.productTitle || "your purchase", reply: reply.trim() }),
            buttonLabel: emailSettings.reviewReplyButton,
            buttonUrl: `https://${session.shop}`,
            styled: emailSettings.smartStyling && emailSettings.smartEmailTemplate,
            idempotencyKey: `review-reply-${review.id}-${Date.now()}`,
          });
        }
      } catch (error) {
        console.error("Review reply saved, but the notification email could not be sent.", error);
      }
    }
    return redirect(returnTo);
  }

  if (intent === "metadata") {
    const reviewId = data.get("reviewId");
    const topic = data.get("topic");
    const tags = data.get("tags");
    if (
      typeof reviewId !== "string" ||
      typeof topic !== "string" ||
      typeof tags !== "string"
    ) {
      throw new Response("Review topic and tags are required.", {
        status: 400,
      });
    }
    const normalizedTags = [
      ...new Set(
        tags
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
      ),
    ];
    await db.review.updateMany({
      where: { id: reviewId, shop: session.shop },
      data: {
        topic: topic.trim() || null,
        tags: JSON.stringify(normalizedTags),
      },
    });
    return redirect(returnTo);
  }

  const validStatuses: Record<string, string> = {
    approve: "APPROVED",
    reject: "REJECTED",
    spam: "SPAM",
    archive: "ARCHIVED",
    restore: "PENDING",
  };
  const status = typeof intent === "string" ? validStatuses[intent] : undefined;
  if (!status) throw new Response("Invalid review action", { status: 400 });
  const ids = data
    .getAll("reviewId")
    .filter(
      (value): value is string => typeof value === "string" && value.length > 0,
    );
  if (!ids.length)
    throw new Response("Select at least one review.", { status: 400 });
  await db.review.updateMany({
    where: { id: { in: ids }, shop: session.shop },
    data: { status },
  });
  return redirect(returnTo);
}

export default function ReviewsPage() {
  const { reviews, filters, pagination, stats, topics, returnTo, section, questionStatus, questions, questionCounts, requestStats, requestItems } =
    useLoaderData<typeof loader>();
  const [selected, setSelected] = useState<string[]>([]);
  const actionData = useActionData<typeof action>();
  const filtersForm = useRef<HTMLFormElement>(null);
  const submit = useSubmit();
  const navigate = useNavigate();
  const allSelected =
    reviews.length > 0 &&
    reviews.every((review) => selected.includes(review.id));
  const buildFilterUrl = (overrides: Record<string, string | number> = {}) => {
    const values = { ...filters, ...overrides };
    const params = new URLSearchParams();
    Object.entries(values).forEach(([key, value]) => {
      const normalizedValue = String(value).trim();
      if (
        isUnselectedFilter(normalizedValue) ||
        (key === "period" && normalizedValue === "all")
      ) {
        return;
      }
      params.set(key, normalizedValue);
    });
    return `/app/reviews?${params}`;
  };
  const applySelectedFilters = () => {
    if (!filtersForm.current) return;
    const formData = new FormData(filtersForm.current);
    FILTER_KEYS.forEach((key) => {
      const value = String(formData.get(key) ?? "").trim();
      if (isUnselectedFilter(value) || (key === "period" && value === "all")) {
        formData.delete(key);
      }
    });
    submit(formData, { method: "get" });
  };
  const tabs = [
    ["All reviews", "all"],
    ["Pending", "pending"],
    ["Product reviews", "product"],
    ["Store reviews", "store"],
    ["Spam", "spam"],
    ["Archive", "archive"],
  ];
  const tabHref = (tab: string) => buildFilterUrl({ tab, page: "1" });
  const pageHref = (page: number) => buildFilterUrl({ page });
  const removeFilter = (key: string) => {
    return buildFilterUrl({ [key]: "", page: "1" });
  };
  const activeFilters = [
    filters.status && {
      key: "status",
      label: `Status: ${filters.status.toLowerCase()}`,
    },
    filters.source && {
      key: "source",
      label: `Source: ${filters.source.replaceAll("_", " ").toLowerCase()}`,
    },
    filters.rating && {
      key: "rating",
      label: `Rating: ${filters.rating} stars`,
    },
    filters.type && {
      key: "type",
      label: `Type: ${filters.type.toLowerCase()} review`,
    },
    filters.sentiment && {
      key: "sentiment",
      label: `Sentiment: ${filters.sentiment}`,
    },
    filters.topic && { key: "topic", label: `Topic: ${filters.topic}` },
    filters.tag && { key: "tag", label: `Tag: ${filters.tag}` },
    filters.period &&
      filters.period !== "all" && {
        key: "period",
        label: `Created: last ${filters.period} days`,
      },
  ].filter((filter): filter is { key: string; label: string } =>
    Boolean(filter),
  );
  const clearAllHref = buildFilterUrl({
    status: "",
    source: "",
    rating: "",
    type: "",
    sentiment: "",
    topic: "",
    tag: "",
    period: "all",
    page: "1",
  });

  return (
    <s-page heading="Reviews" inlineSize="large">
      <nav className="kr-page-tabs" aria-label="Reviews sections">
        <Link prefetch="intent" className={section === "reviews" ? "is-active" : ""} to="/app/reviews?section=reviews">Reviews</Link>
        <Link prefetch="intent" className={section === "requests" ? "is-active" : ""} to="/app/reviews?section=requests">Review requests</Link>
        <Link prefetch="intent" className={section === "questions" ? "is-active" : ""} to="/app/reviews?section=questions">Customer questions</Link>
      </nav>
      {section === "reviews" && (
      <>
      <s-section>
        <s-stack direction="inline" gap="base">
          <s-box border="base" padding="base" borderRadius="base">
            <s-text color="subdued">All reviews</s-text>
            <s-heading>{stats.total}</s-heading>
          </s-box>
          <s-box border="base" padding="base" borderRadius="base">
            <s-text color="subdued">Pending</s-text>
            <s-heading>{stats.pending}</s-heading>
          </s-box>
          <s-box border="base" padding="base" borderRadius="base">
            <s-text color="subdued">Published</s-text>
            <s-heading>{stats.approved}</s-heading>
          </s-box>
          <s-box border="base" padding="base" borderRadius="base">
            <s-text color="subdued">Average rating</s-text>
            <s-heading>{stats.averageRating.toFixed(1)} / 5</s-heading>
          </s-box>
        </s-stack>
      </s-section>
      <s-section>
        <s-stack direction="inline" gap="small">
          {tabs.map(([label, tab]) => (
            <Link
              key={tab}
              prefetch="intent"
              to={tabHref(tab)}
              className={`kr-filter-tab${filters.tab === tab || (!filters.tab && tab === "all") ? " is-active" : ""}`}
            >
              {label}
            </Link>
          ))}
        </s-stack>
        <s-box padding="base" background="subdued" borderRadius="base">
          <Form method="get">
            <input type="hidden" name="tab" value={filters.tab || "all"} />
            {Object.entries(filters)
              .filter(
                ([key, value]) =>
                  key !== "q" &&
                  key !== "tab" &&
                  Boolean(value) &&
                  !(key === "period" && value === "all"),
              )
              .map(([key, value]) => (
                <input
                  key={key}
                  type="hidden"
                  name={key}
                  value={String(value)}
                />
              ))}
            <s-stack direction="inline" gap="small" alignItems="end">
              <s-search-field
                label="Search reviews"
                name="q"
                value={filters.q}
                placeholder="Search customer, product, or review"
              />
              <s-button type="submit" variant="primary">
                Search
              </s-button>
            </s-stack>
          </Form>
          <div className="kr-filter-scroll">
            <Form method="get" ref={filtersForm}>
              <input type="hidden" name="tab" value={filters.tab || "all"} />
              <input type="hidden" name="q" value={filters.q} />
              <input type="hidden" name="page" value="1" />
              <div className="kr-review-filters">
                <div className="kr-review-filter kr-review-filter--status">
                  <s-select
                    label="Status"
                    name="status"
                    value={filters.status}
                    onChange={applySelectedFilters}
                  >
                    <s-option value="">Any status</s-option>
                    {STATUS_VALUES.map((value) => (
                      <s-option key={value} value={value}>
                        {value.toLowerCase()}
                      </s-option>
                    ))}
                  </s-select>
                </div>
                <div className="kr-review-filter kr-review-filter--source">
                  <s-select
                    label="Source"
                    name="source"
                    value={filters.source}
                    onChange={applySelectedFilters}
                  >
                    <s-option value="">Any source</s-option>
                    {SOURCE_VALUES.map((value) => (
                      <s-option key={value} value={value}>
                        {value.replace("_", " ").toLowerCase()}
                      </s-option>
                    ))}
                  </s-select>
                </div>
                <div className="kr-review-filter kr-review-filter--rating">
                  <s-select
                    label="Rating"
                    name="rating"
                    value={filters.rating}
                    onChange={applySelectedFilters}
                  >
                    <s-option value="">Any rating</s-option>
                    {[5, 4, 3, 2, 1].map((value) => (
                      <s-option key={value} value={String(value)}>
                        {value} stars
                      </s-option>
                    ))}
                  </s-select>
                </div>
                <div className="kr-review-filter kr-review-filter--type">
                  <s-select
                    label="Type"
                    name="type"
                    value={filters.type}
                    onChange={applySelectedFilters}
                  >
                    <s-option value="">Any type</s-option>
                    <s-option value="PRODUCT">Product review</s-option>
                    <s-option value="STORE">Store review</s-option>
                  </s-select>
                </div>
                <div className="kr-review-filter kr-review-filter--sentiment">
                  <s-select
                    label="Sentiment"
                    name="sentiment"
                    value={filters.sentiment}
                    onChange={applySelectedFilters}
                  >
                    <s-option value="">Any sentiment</s-option>
                    <s-option value="positive">Positive</s-option>
                    <s-option value="neutral">Neutral</s-option>
                    <s-option value="negative">Negative</s-option>
                  </s-select>
                </div>
                <div className="kr-review-filter kr-review-filter--topic">
                  <s-select
                    label="Topic"
                    name="topic"
                    value={filters.topic || "any"}
                    onChange={applySelectedFilters}
                  >
                    <s-option value="any">Any topic</s-option>
                    {topics.map((topic) => (
                      <s-option key={topic} value={topic}>
                        {topic}
                      </s-option>
                    ))}
                  </s-select>
                </div>
                <div className="kr-review-filter kr-review-filter--tag">
                  <s-text-field
                    label="Tag"
                    name="tag"
                    value={filters.tag}
                    placeholder="Filter by tag"
                    onBlur={applySelectedFilters}
                  />
                </div>
                <div className="kr-review-filter kr-review-filter--period">
                  <s-select
                    label="Created"
                    name="period"
                    value={filters.period || "all"}
                    onChange={applySelectedFilters}
                  >
                    <s-option value="all">All time</s-option>
                    <s-option value="30">Last 30 days</s-option>
                    <s-option value="90">Last 90 days</s-option>
                    <s-option value="365">Last year</s-option>
                  </s-select>
                </div>
              </div>
            </Form>
          </div>
          {activeFilters.length > 0 && (
            <s-stack direction="inline" gap="small" alignItems="center">
              {activeFilters.map((filter) => (
                <s-clickable-chip
                  key={filter.key}
                  removable
                  accessibilityLabel={`Remove ${filter.label} filter`}
                  onRemove={() => navigate(removeFilter(filter.key))}
                >
                  {filter.label}
                </s-clickable-chip>
              ))}
              <s-button href={clearAllHref} variant="tertiary">
                Clear all filters
              </s-button>
            </s-stack>
          )}
        </s-box>
        {selected.length > 0 && (
          <s-stack direction="inline" gap="small">
            <s-text>{selected.length} selected</s-text>
            {["approve", "spam", "archive"].map((intent) => (
              <Form key={intent} method="post">
                <input type="hidden" name="returnTo" value={returnTo} />
                <input type="hidden" name="intent" value={intent} />
                {selected.map((id) => (
                  <input key={id} type="hidden" name="reviewId" value={id} />
                ))}
                <s-button type="submit">
                  {intent === "spam"
                    ? "Mark as spam"
                    : intent[0].toUpperCase() + intent.slice(1)}
                </s-button>
              </Form>
            ))}
          </s-stack>
        )}
        {reviews.length === 0 ? (
          <s-box padding="large">
            <s-text>No reviews match these filters.</s-text>
          </s-box>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">
                <s-checkbox
                  accessibilityLabel="Select all reviews on this page"
                  checked={allSelected}
                  onChange={() =>
                    setSelected(
                      allSelected
                        ? selected.filter(
                            (id) => !reviews.some((review) => review.id === id),
                          )
                        : [
                            ...new Set([
                              ...selected,
                              ...reviews.map((review) => review.id),
                            ]),
                          ],
                    )
                  }
                />
              </s-table-header>
              <s-table-header listSlot="primary">Customer</s-table-header>
              <s-table-header listSlot="labeled">Created</s-table-header>
              <s-table-header listSlot="labeled">Rating</s-table-header>
              <s-table-header listSlot="labeled">Status</s-table-header>
              <s-table-header listSlot="labeled">Reply</s-table-header>
              <s-table-header listSlot="labeled">Actions</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {reviews.map((review) => (
                <s-table-row key={review.id}>
                  <s-table-cell>
                    <s-checkbox
                      accessibilityLabel={`Select review by ${review.reviewerName}`}
                      checked={selected.includes(review.id)}
                      onChange={() =>
                        setSelected(
                          selected.includes(review.id)
                            ? selected.filter((id) => id !== review.id)
                            : [...selected, review.id],
                        )
                      }
                    />
                  </s-table-cell>
                  <s-table-cell>
                    <div className="kr-customer-cell">
                      <span
                        className="kr-customer-cell__avatar"
                        aria-hidden="true"
                      >
                        {(review.reviewerName || "?")
                          .trim()
                          .charAt(0)
                          .toUpperCase()}
                      </span>
                      <div className="kr-customer-cell__details">
                        <strong>{review.reviewerName || "Anonymous"}</strong>
                        <span className="kr-customer-cell__email">
                          {review.reviewerEmail || "No email provided"}
                        </span>
                        <span
                          className="kr-customer-cell__review"
                          title={review.title || review.body}
                        >
                          {review.title || review.body}
                        </span>
                        <span className="kr-customer-cell__product">
                          {review.reviewType === "STORE"
                            ? "Store review"
                            : review.productTitle ||
                              `Product ${review.productId}`}
                        </span>
                      </div>
                    </div>
                  </s-table-cell>
                  <s-table-cell>
                    {new Date(review.createdAt).toLocaleDateString()}
                  </s-table-cell>
                  <s-table-cell>
                    <span
                      className="kr-review-rating"
                      aria-label={`${review.rating} out of 5 stars`}
                    >
                      <span
                        className="kr-review-rating__stars"
                        aria-hidden="true"
                      >
                        {"★".repeat(review.rating)}
                        {"☆".repeat(5 - review.rating)}
                      </span>
                      <span className="kr-review-rating__value">
                        {review.rating}/5
                      </span>
                    </span>
                  </s-table-cell>
                  <s-table-cell>
                    <s-badge>{review.status.toLowerCase()}</s-badge>
                  </s-table-cell>
                  <s-table-cell>
                    {review.reply ? (
                      <details>
                        <summary>Replied</summary>
                        <s-text>{review.reply}</s-text>
                        <Form method="post">
                          <input
                            type="hidden"
                            name="reviewId"
                            value={review.id}
                          />
                          <input type="hidden" name="intent" value="reply" />
                          <input
                            type="hidden"
                            name="returnTo"
                            value={returnTo}
                          />
                          <s-text-area
                            label="Update reply"
                            name="reply"
                            defaultValue={review.reply}
                            maxLength={5000}
                            required
                          />
                          <s-button type="submit">Update reply</s-button>
                        </Form>
                      </details>
                    ) : (
                      <details>
                        <summary>Reply</summary>
                        <Form method="post">
                          <input
                            type="hidden"
                            name="reviewId"
                            value={review.id}
                          />
                          <input type="hidden" name="intent" value="reply" />
                          <input
                            type="hidden"
                            name="returnTo"
                            value={returnTo}
                          />
                          <s-text-area
                            label="Write a public reply"
                            name="reply"
                            placeholder="Write a public reply"
                            maxLength={5000}
                            required
                          />
                          <s-button type="submit" variant="primary">
                            Save reply
                          </s-button>
                        </Form>
                      </details>
                    )}
                  </s-table-cell>
                  <s-table-cell>
                    <div className="kr-review-actions">
                      {review.status === "PENDING" && (
                        <Form method="post">
                          <input
                            type="hidden"
                            name="reviewId"
                            value={review.id}
                          />
                          <input type="hidden" name="intent" value="approve" />
                          <input
                            type="hidden"
                            name="returnTo"
                            value={returnTo}
                          />
                          <s-button type="submit" variant="primary">
                            Approve
                          </s-button>
                        </Form>
                      )}
                      <s-button
                        commandFor={`review-actions-${review.id}`}
                        icon="menu-vertical"
                        accessibilityLabel={`Actions for ${review.reviewerName}`}
                      />
                      <s-menu
                        id={`review-actions-${review.id}`}
                        accessibilityLabel={`Review actions for ${review.reviewerName}`}
                      >
                        <details>
                          <summary>Organize review</summary>
                          <Form method="post">
                            <input
                              type="hidden"
                              name="reviewId"
                              value={review.id}
                            />
                            <input
                              type="hidden"
                              name="intent"
                              value="metadata"
                            />
                            <input
                              type="hidden"
                              name="returnTo"
                              value={returnTo}
                            />
                            <s-text-field
                              label="Topic"
                              name="topic"
                              value={review.topic || ""}
                              placeholder="e.g. Quality, shipping"
                            />
                            <s-text-field
                              label="Tags, comma separated"
                              name="tags"
                              value={(
                                JSON.parse(review.tags || "[]") as string[]
                              ).join(", ")}
                              placeholder="e.g. featured, follow-up"
                            />
                            <s-button type="submit">Save details</s-button>
                          </Form>
                        </details>
                        {review.status !== "APPROVED" && (
                          <Form method="post">
                            <input
                              type="hidden"
                              name="reviewId"
                              value={review.id}
                            />
                            <input
                              type="hidden"
                              name="intent"
                              value="approve"
                            />
                            <input
                              type="hidden"
                              name="returnTo"
                              value={returnTo}
                            />
                            <s-button type="submit">Approve</s-button>
                          </Form>
                        )}
                        {review.status !== "REJECTED" && (
                          <Form method="post">
                            <input
                              type="hidden"
                              name="reviewId"
                              value={review.id}
                            />
                            <input type="hidden" name="intent" value="reject" />
                            <input
                              type="hidden"
                              name="returnTo"
                              value={returnTo}
                            />
                            <s-button type="submit">Reject</s-button>
                          </Form>
                        )}
                        {review.status !== "SPAM" && (
                          <Form method="post">
                            <input
                              type="hidden"
                              name="reviewId"
                              value={review.id}
                            />
                            <input type="hidden" name="intent" value="spam" />
                            <input
                              type="hidden"
                              name="returnTo"
                              value={returnTo}
                            />
                            <s-button type="submit">Mark spam</s-button>
                          </Form>
                        )}
                        {review.status !== "ARCHIVED" ? (
                          <Form method="post">
                            <input
                              type="hidden"
                              name="reviewId"
                              value={review.id}
                            />
                            <input
                              type="hidden"
                              name="intent"
                              value="archive"
                            />
                            <input
                              type="hidden"
                              name="returnTo"
                              value={returnTo}
                            />
                            <s-button type="submit">Archive</s-button>
                          </Form>
                        ) : (
                          <Form method="post">
                            <input
                              type="hidden"
                              name="reviewId"
                              value={review.id}
                            />
                            <input
                              type="hidden"
                              name="intent"
                              value="restore"
                            />
                            <input
                              type="hidden"
                              name="returnTo"
                              value={returnTo}
                            />
                            <s-button type="submit">Restore</s-button>
                          </Form>
                        )}
                      </s-menu>
                    </div>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
        <s-stack direction="inline" gap="base" alignItems="center">
          <s-button
            href={pageHref(pagination.page - 1)}
            disabled={pagination.page <= 1}
          >
            Previous
          </s-button>
          <s-text>
            Page {pagination.page} of {pagination.totalPages} ·{" "}
            {pagination.filteredCount} reviews
          </s-text>
          <s-button
            href={pageHref(pagination.page + 1)}
            disabled={pagination.page >= pagination.totalPages}
          >
            Next
          </s-button>
        </s-stack>
      </s-section>
      </>
      )}
      {section === "requests" && (
        <>
          {actionData && "requestError" in actionData && <s-banner tone="critical">{actionData.requestError}</s-banner>}
          <s-section heading="Review request analytics">
            <div className="kr-request-analytics-grid">
              <article><span>Product line items</span><strong>{requestStats.total}</strong></article>
              <article><span>Pending</span><strong>{requestStats.queued}</strong><small>Waiting to be scheduled: 0</small></article>
              <article><span>Scheduled</span><strong>{requestStats.scheduled}</strong><small>Queued for a future send time</small></article>
              <article><span>Sent</span><strong>{requestStats.sent}</strong><small>Accepted by Resend</small></article>
              <article><span>Not sent</span><strong>{requestStats.failed}</strong><small>Failed: {requestStats.failed} · Skipped: not tracked</small></article>
              <article><span>Reviews collected</span><strong>—</strong><small>Request attribution is not available yet</small></article>
            </div>
            <div className="kr-request-delivery-note"><strong>Email delivery detail</strong><span>Delivered and not delivered events are not tracked yet. “Sent” means Resend accepted the message.</span></div>
            <div className="kr-request-analytics-actions"><Link className="kr-collect-action kr-collect-action--primary" to="/app/collect-reviews?tab=scheduling">Manage scheduling</Link><Link className="kr-collect-action" to="/app/collect-reviews?tab=email">Send a review request</Link></div>
          </s-section>
          <s-section heading="Recent requests">
            {requestItems.length === 0 ? <s-paragraph>Requests will appear here after a fulfilled order is queued or you send a manual email request.</s-paragraph> : (
              <div className="kr-review-request-table-wrap"><table className="kr-review-request-table"><thead><tr><th>Product</th><th>Customer</th><th>Order</th><th>Scheduled</th><th>Status</th><th>Action</th></tr></thead><tbody>
                {requestItems.map((item) => <tr key={item.id}><td>{item.productTitle}</td><td>{item.customerName || "Customer"}<small>{item.customerEmail}</small></td><td>{item.orderId.startsWith("MANUAL-") ? "Manual request" : item.orderId}</td><td>{new Date(item.scheduledAt).toLocaleString()}</td><td><s-badge tone={item.status === "SENT" ? "success" : item.status === "FAILED" ? "critical" : "info"}>{item.status === "SENT" ? "Accepted by Resend" : item.status === "FAILED" ? "Failed to send" : "Scheduled"}</s-badge>{item.lastError && <small className="kr-request-error">{item.lastError}</small>}</td><td>{item.status === "FAILED" && <Form method="post"><input type="hidden" name="intent" value="retry-request" /><input type="hidden" name="requestId" value={item.id} /><input type="hidden" name="returnTo" value={returnTo} /><s-button type="submit">Retry</s-button></Form>}</td></tr>)}
              </tbody></table></div>
            )}
          </s-section>
        </>
      )}
      {section === "questions" && (
        <>
          {actionData && "questionError" in actionData && <s-banner tone="critical">{actionData.questionError}</s-banner>}
          <s-section>
            <s-stack direction="inline" gap="small">
              <Link prefetch="intent" className={`kr-filter-tab${questionStatus === "all" ? " is-active" : ""}`} to="/app/reviews?section=questions&qstatus=all">All ({questionCounts.open + questionCounts.answered})</Link>
              <Link prefetch="intent" className={`kr-filter-tab${questionStatus === "open" ? " is-active" : ""}`} to="/app/reviews?section=questions&qstatus=open">Without answer ({questionCounts.open})</Link>
              <Link prefetch="intent" className={`kr-filter-tab${questionStatus === "answered" ? " is-active" : ""}`} to="/app/reviews?section=questions&qstatus=answered">Answered ({questionCounts.answered})</Link>
            </s-stack>
          </s-section>
          <s-section heading={questionStatus === "answered" ? "Answered questions" : questionStatus === "open" ? "Questions needing an answer" : "All customer questions"}>
            {questions.length === 0 ? <s-box padding="large"><s-heading>{questionStatus === "answered" ? "No answered questions yet" : questionStatus === "open" ? "No open questions" : "No questions yet"}</s-heading><s-text>Questions submitted from the Product FAQ block will appear here.</s-text></s-box> : (
              <div className="kr-question-list">
                {questions.map((question) => <article className="kr-question-card" key={question.id}>
                  <header><div><strong>{question.customerName}</strong><small>{question.customerEmail || "No email provided"} · {new Date(question.createdAt).toLocaleDateString()}</small></div><s-badge tone={question.status === "ANSWERED" ? "success" : "warning"}>{question.status === "ANSWERED" ? "Answered" : "Open"}</s-badge></header>
                  <p className="kr-question-card__product">{question.productTitle || "Product"}</p><p className="kr-question-card__question">{question.question}</p>
                  {question.status === "ANSWERED" ? <><p className="kr-question-card__answer"><strong>Your answer</strong>{question.answer}</p><Form method="post"><input type="hidden" name="intent" value="reopen-question" /><input type="hidden" name="questionId" value={question.id} /><input type="hidden" name="returnTo" value={returnTo} /><s-button>Reopen question</s-button></Form></> : <><Form method="post" className="kr-question-answer-form"><input type="hidden" name="intent" value="answer-question" /><input type="hidden" name="questionId" value={question.id} /><input type="hidden" name="returnTo" value={returnTo} /><label>Answer<textarea name="answer" rows={3} maxLength={5000} required placeholder="Write a helpful answer for the shopper" /></label><s-button type="submit" variant="primary">Post answer</s-button></Form><Form method="post"><input type="hidden" name="intent" value="hide-question" /><input type="hidden" name="questionId" value={question.id} /><input type="hidden" name="returnTo" value={returnTo} /><s-button type="submit">Hide question</s-button></Form></>}
                </article>)}
              </div>
            )}
          </s-section>
        </>
      )}
    </s-page>
  );
}
