import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const searchCache = sqliteTable("search_cache", {
  key: text("key").primaryKey(),
  payload: text("payload").notNull(),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
  staleUntil: integer("stale_until").notNull(),
});

export const searchLocks = sqliteTable("search_locks", {
  key: text("key").primaryKey(),
  owner: text("owner").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

export const providerState = sqliteTable("provider_state", {
  provider: text("provider").primaryKey(),
  nextAt: integer("next_at").notNull().default(0),
  circuitUntil: integer("circuit_until").notNull().default(0),
  failures: integer("failures").notNull().default(0),
});
