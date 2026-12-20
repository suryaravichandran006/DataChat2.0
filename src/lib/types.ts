import { z } from "zod";
export type Field = {
  name: string;
  type: "number" | "date" | "text";
  aliases?: string[];
  examples?: string[];
  missing?: number;
  distinct?: number;
  min?: string;
  max?: string;
};
export type Catalog = {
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
  answer: string;
  plan?: Plan;
  points?: Point[];
  chart?: string;
  method?: string;
  warnings?: string[];
  evidence?: {
    query: string;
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
    scores: Record<string, { mae: number; rmse: number; wape: number | null }>;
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
  "Failed",
  "Cancelled",
  "Expired",
  "Clarification",
];
