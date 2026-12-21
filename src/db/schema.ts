import {
  pgTable as table,
  text,
  uuid,
  timestamp,
  jsonb,
  integer,
  boolean,
  index,
  uniqueIndex,
  foreignKey,
  unique,
} from "drizzle-orm/pg-core";
import type { Catalog, Result } from "@/lib/types";
const id = () => uuid("id").primaryKey().defaultRandom(),
  created = () =>
    timestamp("created", { withTimezone: true }).notNull().defaultNow();
export const orgs = table("organizations", {
  id: id(),
  name: text().notNull(),
  created: created(),
});
const tenant = () =>
  uuid("org")
    .notNull()
    .references(() => orgs.id, { onDelete: "cascade" });
export const users = table(
  "members",
  {
    id: id(),
    org: tenant(),
    email: text().unique(),
    password: text(),
    disabled: boolean().notNull().default(false),
    name: text().notNull(),
    role: text().notNull(),
    created: created(),
  },
  (t) => [unique("member_tenant").on(t.org, t.id)],
);
const owner = () =>
  uuid("owner")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" });
export const sessions = table("sessions", {
  id: uuid().defaultRandom().unique().notNull(),
  created: created(),
  hash: text().primaryKey(),
  owner: owner(),
  expires: timestamp({ withTimezone: true }).notNull(),
});
export const invites = table("invitations", {
  hash: text().primaryKey(),
  org: tenant(),
  email: text().notNull(),
  created: created(),
});
export const sources = table(
  "sources",
  {
    id: id(),
    org: tenant(),
    name: text().notNull(),
    kind: text().notNull(),
    ref: text().notNull(),
    catalog: jsonb().$type<Catalog>().notNull(),
    created: created(),
  },
  (t) => [
    unique("source_tenant").on(t.org, t.id),
    uniqueIndex("source_name").on(t.org, t.name),
  ],
);
export const records = table(
  "observations",
  {
    source: uuid()
      .notNull()
      .references(() => sources.id, { onDelete: "cascade" }),
    data: jsonb().notNull(),
  },
  (t) => [index("observations_by_source").on(t.source)],
);
export const chats = table(
  "chats",
  {
    id: id(),
    org: tenant(),
    owner: owner(),
    source: uuid()
      .notNull()
      .references(() => sources.id, { onDelete: "cascade" }),
    title: text().notNull(),
    created: created(),
  },
  (t) => [
    unique("chat_tenant_owner").on(t.org, t.owner, t.id),
    foreignKey({
      columns: [t.org, t.owner],
      foreignColumns: [users.org, users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.org, t.source],
      foreignColumns: [sources.org, sources.id],
    }).onDelete("cascade"),
    index("history").on(t.org, t.owner, t.created),
  ],
);
export const jobs = table(
  "executions",
  {
    id: id(),
    org: tenant(),
    owner: owner(),
    chat: uuid()
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    question: text().notNull(),
    view: text().notNull(),
    status: text().notNull().default("Queued"),
    lease: uuid(),
    attempts: integer().notNull().default(0),
    requestKey: uuid("request_key"),
    updated: createdAt(),
    created: created(),
    result: jsonb().$type<Result>(),
  },
  (t) => [
    foreignKey({
      columns: [t.org, t.owner, t.chat],
      foreignColumns: [chats.org, chats.owner, chats.id],
    }).onDelete("cascade"),
    uniqueIndex("owner_request").on(t.org, t.owner, t.requestKey),
    index("thread").on(t.chat, t.created),
    index("queue").on(t.status, t.updated),
  ],
);
function createdAt() {
  return timestamp("updated", { withTimezone: true }).notNull().defaultNow();
}
export const audit = table("audit", {
  id: id(),
  org: tenant(),
  actor: uuid(),
  event: text().notNull(),
  created: created(),
});

export const requestWindows = table(
  "request_windows",
  {
    id: id(),
    subject: text().notNull(),
    created: created(),
  },
  (t) => [
    index("window_subject").on(t.subject, t.created),
    index("window_expiry").on(t.created),
  ],
);
