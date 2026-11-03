import {
  Form,
  redirect,
  useLoaderData,
  useNavigate,
  useSubmit,
} from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useRef, useState } from "react";

import { authenticate } from "../shopify.server";
import db from "../db.server";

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
  const where = getWhere(session.shop, url.searchParams);
  const requestedPage = Number(url.searchParams.get("page"));
  const safePage =
    Number.isSafeInteger(requestedPage) && requestedPage > 0
      ? requestedPage
      : 1;
  const [filteredCount, total, pending, approved, rating, topics, reviews] =
    await Promise.all([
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
  const totalPages = Math.max(1, Math.ceil(filteredCount / PAGE_SIZE));
  const page = Math.min(safePage, totalPages);
  return {
    reviews,
    topics: topics
      .map((item) => item.topic)
      .filter((topic): topic is string => Boolean(topic)),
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
    stats: { total, pending, approved, averageRating: rating._avg.rating ?? 0 },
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
    await db.review.updateMany({
      where: { id: reviewId, shop: session.shop },
      data: { reply: reply.trim() },
    });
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
  const { reviews, filters, pagination, stats, topics, returnTo } =
    useLoaderData<typeof loader>();
  const [selected, setSelected] = useState<string[]>([]);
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
      <s-button slot="primary-action" href="/app">
        Dashboard
      </s-button>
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
            <s-button
              key={tab}
              href={tabHref(tab)}
              variant={
                filters.tab === tab || (!filters.tab && tab === "all")
                  ? "primary"
                  : "secondary"
              }
            >
              {label}
            </s-button>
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
    </s-page>
  );
}
