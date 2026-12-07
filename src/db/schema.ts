import { sql } from "drizzle-orm";
import {
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type {
  EmailResult,
  KeyHealthEntry,
  ProviderConfig,
} from "@/lib/types";

/**
 * A verification run. The email list itself and the DNS cache live on the job
 * so that a run can be resumed batch-by-batch without re-fetching DNS.
 */
export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    label: text("label").notNull().default("Untitled run"),
    mode: text("mode").notNull(), // dns | api
    provider: text("provider"),
    providerConfig: jsonb("provider_config")
      .$type<ProviderConfig>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    keyIds: jsonb("key_ids")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    keyHealth: jsonb("key_health")
      .$type<KeyHealthEntry[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    emails: jsonb("emails")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    smtpState: jsonb("smtp_state")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    dnsCache: jsonb("dns_cache")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    counts: jsonb("counts")
      .$type<Record<string, number>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    total: integer("total").notNull().default(0),
    processed: integer("processed").notNull().default(0),
    status: text("status").notNull().default("queued"), // queued | running | completed | failed
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("jobs_created_at_idx").on(table.createdAt)],
);

/** One row per checked address, with the full normalized result in `data`. */
export const jobItems = pgTable(
  "job_items",
  {
    id: serial("id").primaryKey(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    rowIndex: integer("row_index").notNull().default(0),
    email: text("email").notNull(),
    domain: text("domain").notNull().default(""),
    category: text("category").notNull().default("unknown"),
    data: jsonb("data").$type<EmailResult>().notNull(),
  },
  (table) => [index("job_items_job_idx").on(table.jobId, table.rowIndex)],
);

/**
 * Provider API keys. Only the mask ever leaves the server; the secret is used
 * exclusively by server-side proxy routes (which is what fixes browser CORS).
 */
export const providerKeys = pgTable(
  "provider_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    provider: text("provider").notNull(),
    label: text("label").notNull().default("Key"),
    masked: text("masked").notNull(),
    secret: text("secret").notNull(),
    status: text("status").notNull().default("unchecked"), // valid | invalid | error | unchecked
    statusMessage: text("status_message"),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("provider_keys_provider_idx").on(table.provider)],
);

/** Saved filter presets so the exported segments are reproducible. */
export const presets = pgTable(
  "presets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    mode: text("mode").notNull(),
    filters: jsonb("filters")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("presets_created_at_idx").on(table.createdAt)],
);

export type JobRow = typeof jobs.$inferSelect;
export type JobItemRow = typeof jobItems.$inferSelect;
export type ProviderKeyRow = typeof providerKeys.$inferSelect;
export type PresetRow = typeof presets.$inferSelect;

/**
 * Server-side integration credentials (Telegram bot). The token never leaves the
 * server; only a mask is returned to the browser.
 */
export const integrations = pgTable(
  "integrations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    kind: text("kind").notNull().unique(), // telegram
    token: text("token"),
    chatId: text("chat_id"),
    label: text("label").notNull().default("Telegram bot"),
    enabled: text("enabled").notNull().default("true"),
    status: text("status").notNull().default("unchecked"), // valid | invalid | error | unchecked
    statusMessage: text("status_message"),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("integrations_kind_idx").on(table.kind)],
);

/** Audit trail of every export delivery (free Telegram delivery channel). */
export const deliveries = pgTable(
  "deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "cascade" }),
    jobLabel: text("job_label").notNull().default(""),
    channel: text("channel").notNull().default("telegram"),
    target: text("target").notNull().default(""),
    format: text("format").notNull().default("csv"),
    scope: text("scope").notNull().default("filtered"),
    rowCount: integer("row_count").notNull().default(0),
    status: text("status").notNull().default("sent"), // sent | failed
    detail: text("detail"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("deliveries_created_at_idx").on(table.createdAt)],
);

export type IntegrationRow = typeof integrations.$inferSelect;
export type DeliveryRow = typeof deliveries.$inferSelect;
