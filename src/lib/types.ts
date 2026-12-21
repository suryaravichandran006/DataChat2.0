import { z } from "zod";
export type Field = {
  meaning?: string;
  name: string;
  type: "number" | "date" | "text";
  aliases?: string[];
  unit?: string;
  currency?: string;
  additivity?: "additive" | "semi-additive" | "non-additive";
  dateRole?: string;
  timezone?: string;
  calendar?: "gregorian" | "fiscal";
  nullPolicy?: string;
  confidence?: number;
  status?: "confirmed" | "hypothesis";
  profile?: {
    method: "bounded prefix";
    records: number;
    missing: number;
    distinct: number;
    min?: string;
    max?: string;
  };
  examples?: string[];
  missing?: number;
  distinct?: number;
  min?: string;
  max?: string;
};
export type Catalog = {
  metrics?: import("./semantic").Metric[];
  index?: { version: string; vectors: number[][] };
  grain?: string;
  currency?: string;
  timezone?: string;
  schemaVersion?: number;
  previousVersion?: string;
  schemaChanges?: {
    refreshedAt: string;
    added: string[];
    removed: string[];
    changedTypes: string[];
  }[];
  graph?: {
    candidates?: {
      child: string;
      parent: string;
      left: string[];
      right: string[];
      sample: number;
      matches: number;
    }[];
    version: string;
    keys: Record<string, string[][]>;
    edges: { child: string; parent: string; left: string[]; right: string[] }[];
  };
  binding?: string;
  fields: Field[];
  rows: number | null;
  table: string;
  description: string;
  refreshed: string;
};
export const plan = z.object({
  metric: z.string(),
  aggregation: z.enum([
    "sum",
    "average",
    "count",
    "distinct",
    "minimum",
    "maximum",
    "median",
    "ratio",
    "weighted_mean",
  ]),
  dimension: z.string(),
  grain: z.enum(["day", "week", "month", "quarter", "year", "none"]),
  filters: z
    .array(
      z.object({
        field: z.string(),
        operator: z.enum(["=", ">=", "<", ">", "<="]),
        value: z.string(),
      }),
    )
    .max(8),
  order: z.enum(["highest", "lowest", "chronological"]),
  limit: z.number().int().min(0).max(100),
  operation: z.enum([
    "aggregate",
    "forecast",
    "statistics",
    "anomalies",
    "growth",
    "scenario",
    "correlation",
    "contribution",
  ]),
  secondary: z.string(),
  horizon: z.number().int().min(1).max(24),
  percent: z.number(),
  clarification: z.string(),
});
export type Plan = z.infer<typeof plan>;
export type Point = {
  label: string;
  value: number;
  exact?: string;
  n?: number;
  low?: number;
  high?: number;
  predicted?: boolean;
  prior?: number;
  current?: number;
};
export type Result = {
  investigation?: { tokens: number; reviewer: string; supporting: Result[] };
  envelope?: import("./objective").ResponseEnvelopeV2;
  state?: import("./objective").ConversationStateV2;
  answer: string;
  plan?: Plan;
  points?: Point[];
  chart?: string;
  method?: string;
  warnings?: string[];
  evidence?: {
    usage?: import("./modelPolicy").Usage[];
    grounding?: ReturnType<typeof import("./grounding").verifyClaims>;
    uniqueFirst?: boolean;
    rankedParent?: { id: string; field: string; value: string };
    step?: number;
    filterFrom?: number;
    definition?: import("./semantic").Metric;
    entities?: { field: string; method: string; value: string }[];
    query: string;
    joins?: NonNullable<Catalog["graph"]>["edges"];
    version?: string;
    source: string;
    asOf: string;
    matched: number;
    checked: string;
    model: string;
    tokens: number;
    ms: number;
  };
  forecast?: {
    model: string;
    scores: Record<
      string,
      {
        mae: number;
        rmse: number;
        wape: number | null;
        mase: number | null;
        intervalCoverage: number | null;
        intervalTests: number;
      }
    >;
    origins: number;
  };
  stats?: Record<string, number>;
};
export type Source = {
  id: string;
  name: string;
  kind: string;
  catalog: Catalog;
};
export type Chat = { id: string; title: string; source: string };
export type Job = {
  id: string;
  chat: string;
  question: string;
  status: string;
  result: Result | null;
  view: string;
};
export type Workspace = {
  user: { name: string; role: string; email: string | null };
  org: string;
  orgId: string;
  sources: Source[];
  chats: Chat[];
  members: { name: string; id: string; email: string | null; role: string }[];
  invites: string[];
  available: string[];
  mode: string;
};
export const terminal = [
  "Completed",
  "Partial",
  "Unsupported",
  "Denied",
  "Failed",
  "Cancelled",
  "Expired",
  "Clarification",
];
