import { z } from "zod";
import { requireThat } from "./auth";
import type { Catalog } from "./types";

// Flat, Gemini-safe schema for structured LLM output (no recursive unions or
// additionalProperties maps). Validated into typed operations before execution.
export const filterV2Schema = z.object({
  field: z.string(),
  operator: z.enum([
    "=",
    "!=",
    ">",
    ">=",
    "<",
    "<=",
    "in",
    "not_in",
    "is_null",
    "is_not_null",
  ]),
  value: z.string(),
  values: z.array(z.string()).max(100),
});
export type FilterV2 = z.infer<typeof filterV2Schema>;

export const measureV2Schema = z.object({
  field: z.string(),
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
  secondary: z.string(),
  alias: z.string(),
});
export type MeasureV2 = z.infer<typeof measureV2Schema>;

export const operationV2Enum = z.enum([
  "aggregate",
  "nested_dispersion",
  "forecast_compare",
  "statistical_test",
  "contribution",
  "volume_price_mix",
  "profit_margin_check",
  "pareto",
  "concentration",
  "multi_rank_compare",
  "scenario_drivers",
  "cohort_exclusion",
  "discontinue_product",
  "anomaly_timeseries",
  "anomaly_cross_sectional",
  "seasonality",
  "ml_evaluate",
  "premise_check",
  "clarification",
  "refusal",
]);
export type OperationV2 = z.infer<typeof operationV2Enum>;

export const deliverableDraftSchema = z.object({
  id: z.string(),
  kind: z.enum([
    "scalar",
    "ranking",
    "series",
    "nested_dispersion",
    "forecast",
    "model_comparison",
    "statistical_test",
    "distribution",
    "contribution",
    "decomposition",
    "pareto",
    "concentration",
    "scenario",
    "cohort",
    "comparison",
    "anomaly",
    "seasonality",
    "explanation",
    "visual",
    "clarification",
    "refusal",
    "premise_check",
    "ml_evaluation",
  ]),
  description: z.string(),
  required: z.boolean(),
});

export const nodeV2Schema = z.object({
  id: z.string(),
  operation: operationV2Enum,
  dependsOn: z.array(z.string()).max(6),
  // Primary metric/measure and optional secondary (denominator, Y variable, cost/profit, unit price base)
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
  secondary: z.string(),
  secondaryAggregation: z.enum([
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
  tertiary: z.string(),
  extraMeasures: z.array(measureV2Schema).max(4),
  // Separate categorical dimensions and time axis so entity x time grain never collide!
  dimensions: z.array(z.string()).max(3),
  timeField: z.string(),
  grain: z.enum(["day", "week", "month", "quarter", "year", "none"]),
  filters: z.array(filterV2Schema).max(10),
  order: z.enum(["highest", "lowest", "chronological"]),
  limit: z.number().int().min(0).max(100),
  // Operation-specific typed parameters
  horizon: z.number().int().min(0).max(24),
  alpha: z.number().min(0).max(0.25),
  targetPct: z.number().min(0).max(100),
  statTest: z.enum([
    "auto",
    "pearson",
    "spearman",
    "kendall",
    "welch_t",
    "mann_whitney",
    "chi_square",
    "anova",
    "kruskal",
    "ols",
  ]),
  clusterField: z.string(),
  dispersionConvention: z.enum(["population", "sample"]),
  detectLargestDecline: z.boolean(),
  includeModelComparison: z.boolean(),
  // Scenario drivers (e.g. volume +20%, profit_per_unit -10%)
  drivers: z
    .array(
      z.object({
        label: z.string(),
        changePercent: z.number().min(-1000).max(10000),
      }),
    )
    .max(5),
  // Cohort & branch bindings (resolved server-side, never raw IDs from LLM!)
  cohortRef: z.string(),
  cohortMode: z.enum(["none", "create_from_step", "include", "exclude"]),
  cohortRankLimit: z.number().int().min(0).max(100),
  branchAction: z.enum([
    "none",
    "new_exclusion",
    "remove_exclusion",
    "compare_previous_branch",
    "undo",
  ]),
  branchLabel: z.string(),
  // Prior context reference
  filterFromStep: z.string(),
  usePriorCohort: z.boolean(),
  usePriorLeader: z.boolean(),
  usePriorTopSet: z.boolean(),
  priorRankLimit: z.number().int().min(0).max(100),
  preservePriorFilters: z.boolean(),
  // False premise check values
  claimedValue: z.string(),
  claimedUnit: z.string(),
  claimedEntity: z.string(),
  // Deliverable linkage and clarification/refusal reason
  deliverableIds: z.array(z.string()).max(8),
  reason: z.string(),
});
export type NodeV2 = z.infer<typeof nodeV2Schema>;

export const planV2Schema = z.object({
  goalSummary: z.string(),
  clauses: z.array(z.string()).max(12),
  deliverables: z.array(deliverableDraftSchema).min(1).max(12),
  ambiguities: z.array(z.string()).max(6),
  missingData: z.array(z.string()).max(6),
  unsupportedRequests: z.array(z.string()).max(6),
  visualPreference: z.enum([
    "auto",
    "table",
    "chart",
    "none",
    "bar",
    "line",
    "scatter",
    "boxplot",
    "waterfall",
    "heatmap",
  ]),
  nodes: z.array(nodeV2Schema).min(1).max(12),
  primaryNodeId: z.string(),
  comparisonNodeId: z.string(),
});
export type PlanV2 = z.infer<typeof planV2Schema>;

export function emptyNode(overrides: Partial<NodeV2> & { id: string }): NodeV2 {
  return {
    operation: "aggregate",
    dependsOn: [],
    metric: "",
    aggregation: "sum",
    secondary: "",
    secondaryAggregation: "sum",
    tertiary: "",
    extraMeasures: [],
    dimensions: [],
    timeField: "",
    grain: "none",
    filters: [],
    order: "highest",
    limit: 0,
    horizon: 6,
    alpha: 0.05,
    targetPct: 80,
    statTest: "auto",
    clusterField: "",
    dispersionConvention: "population",
    detectLargestDecline: false,
    includeModelComparison: true,
    drivers: [],
    cohortRef: "",
    cohortMode: "none",
    cohortRankLimit: 0,
    branchAction: "none",
    branchLabel: "",
    filterFromStep: "",
    usePriorCohort: false,
    usePriorLeader: false,
    usePriorTopSet: false,
    priorRankLimit: 0,
    preservePriorFilters: false,
    claimedValue: "",
    claimedUnit: "",
    claimedEntity: "",
    deliverableIds: [],
    reason: "",
    ...overrides,
  };
}

// Resolve an exact field name or unambiguous alias/case-insensitive match from the catalog.
export function resolveCatalogField(
  catalog: Catalog,
  rawName: string,
  expectedType?: "number" | "date" | "text",
): string {
  const name = rawName.trim();
  if (!name) return "";
  if (name.startsWith("@")) return name;
  const exact = catalog.fields.find((f) => f.name === name);
  if (exact) {
    if (expectedType && exact.type !== expectedType) return exact.name;
    return exact.name;
  }
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[._-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const target = normalize(name);
  const pool = expectedType
    ? catalog.fields.filter((f) => f.type === expectedType)
    : catalog.fields;
  const byNameOrAlias = pool.filter(
    (f) =>
      normalize(f.name) === target ||
      normalize(f.name.split(".").at(-1) || f.name) === target ||
      (f.aliases || []).some((a) => normalize(a) === target),
  );
  if (byNameOrAlias.length === 1) return byNameOrAlias[0].name;
  // Also allow singular/plural match when unambiguous
  const singular = target.replace(/s$/, "");
  const bySingular = pool.filter((f) =>
    [f.name, f.name.split(".").at(-1) || f.name, ...(f.aliases || [])].some(
      (a) => normalize(a).replace(/s$/, "") === singular,
    ),
  );
  if (bySingular.length === 1) return bySingular[0].name;
  return name;
}

export function normalizeAndValidatePlanV2(
  input: PlanV2,
  catalog: Catalog,
): { plan: PlanV2; order: string[] } {
  const parsed = planV2Schema.parse(input);
  const budget = Number(process.env.ANALYSIS_QUERY_BUDGET || 32);
  requireThat(
    Number.isSafeInteger(budget) && parsed.nodes.length * 2 <= budget,
    "The analytical plan exceeds the query budget.",
  );

  const byId = new Map<string, NodeV2>();
  for (const rawNode of parsed.nodes) {
    requireThat(!byId.has(rawNode.id), "Duplicate analytical step ID.");
    const node: NodeV2 = {
      ...rawNode,
      horizon: rawNode.horizon === 0 ? 6 : rawNode.horizon,
      alpha: rawNode.alpha === 0 ? 0.05 : rawNode.alpha,
      metric: resolveCatalogField(catalog, rawNode.metric),
      secondary: resolveCatalogField(catalog, rawNode.secondary),
      tertiary: resolveCatalogField(catalog, rawNode.tertiary),
      clusterField: resolveCatalogField(catalog, rawNode.clusterField),
      timeField: resolveCatalogField(catalog, rawNode.timeField, "date"),
      dimensions: rawNode.dimensions
        .map((d) => resolveCatalogField(catalog, d))
        .filter(Boolean),
      extraMeasures: rawNode.extraMeasures.map((m) => ({
        ...m,
        field: resolveCatalogField(catalog, m.field),
        secondary: resolveCatalogField(catalog, m.secondary),
      })),
      filters: rawNode.filters.map((f) => {
        const field = resolveCatalogField(catalog, f.field);
        const ft = catalog.fields.find((cf) => cf.name === field)?.type;
        let value = f.value.trim();
        if (ft === "date" && value) {
          // Safely normalize valid ISO timestamps or year/month shorthands to YYYY-MM-DD.
          const isoPrefix = value.match(/^(\d{4}-\d{2}-\d{2})T/);
          if (isoPrefix) value = isoPrefix[1];
          else if (/^\d{4}$/.test(value)) value = `${value}-01-01`;
          else if (/^\d{4}-\d{2}$/.test(value)) value = `${value}-01`;
        }
        return { ...f, field, value };
      }),
    };
    // Auto-bind unambiguous sole date field when a time grain is requested and no timeField supplied.
    const dates = catalog.fields.filter((f) => f.type === "date");
    if (
      !node.timeField &&
      (node.grain !== "none" ||
        [
          "nested_dispersion",
          "forecast_compare",
          "anomaly_timeseries",
          "seasonality",
          "volume_price_mix",
          "profit_margin_check",
          "concentration",
        ].includes(node.operation) ||
        (node.operation === "contribution" && node.detectLargestDecline)) &&
      dates.length === 1
    ) {
      node.timeField = dates[0].name;
    }
    // If model placed a date field in dimensions for a time-series op, separate it cleanly.
    if (
      [
        "nested_dispersion",
        "forecast_compare",
        "anomaly_timeseries",
        "seasonality",
        "contribution",
        "profit_margin_check",
        "volume_price_mix",
        "concentration",
      ].includes(node.operation)
    ) {
      const dateDims = node.dimensions.filter((d) =>
        dates.some((f) => f.name === d),
      );
      if (!node.timeField && dateDims.length === 1) {
        node.timeField = dateDims[0];
      }
      node.dimensions = node.dimensions.filter(
        (d) => !dates.some((f) => f.name === d),
      );
    }
    // For nested_dispersion, if grain is none, default to month when dates exist.
    if (node.operation === "nested_dispersion" && node.grain === "none") {
      node.grain = "month";
    }
    if (node.operation === "forecast_compare" && node.grain === "none") {
      node.grain = "month";
    }
    if (node.operation === "anomaly_timeseries" && node.grain === "none") {
      node.grain = "month";
    }
    byId.set(node.id, node);
  }
  requireThat(
    byId.has(parsed.primaryNodeId),
    "Primary analytical step does not exist.",
  );
  if (parsed.comparisonNodeId) {
    requireThat(
      byId.has(parsed.comparisonNodeId),
      "Comparison analytical step does not exist.",
    );
  }

  // Validate dependencies & topological sort (cycle detection).
  const state = new Map<string, "visiting" | "visited">();
  const order: string[] = [];
  const visit = (id: string) => {
    const s = state.get(id);
    if (s === "visited") return;
    requireThat(s !== "visiting", "Cyclic analytical dependency graph.");
    state.set(id, "visiting");
    const node = byId.get(id)!;
    const deps = new Set(node.dependsOn);
    if (node.filterFromStep) deps.add(node.filterFromStep);
    for (const dep of deps) {
      requireThat(byId.has(dep), `Unknown dependency step: ${dep}`);
      visit(dep);
    }
    state.set(id, "visited");
    order.push(id);
  };
  for (const id of byId.keys()) visit(id);

  // Validate field existence on executable nodes (never allow hallucinated fields!).
  const fieldNames = new Set(catalog.fields.map((f) => f.name));
  const fieldType = (name: string) =>
    catalog.fields.find((f) => f.name === name)?.type;
  for (const node of byId.values()) {
    if (
      [
        "clarification",
        "refusal",
        "premise_check",
        "scenario_drivers",
      ].includes(node.operation)
    ) {
      continue;
    }
    if (
      node.metric &&
      !node.metric.startsWith("@") &&
      node.aggregation !== "count"
    ) {
      requireThat(
        fieldNames.has(node.metric),
        `Field not found in authorized catalog: ${node.metric}`,
      );
    }
    if (node.secondary && !node.secondary.startsWith("@")) {
      requireThat(
        fieldNames.has(node.secondary),
        `Field not found in authorized catalog: ${node.secondary}`,
      );
    }
    if (node.tertiary) {
      requireThat(
        fieldNames.has(node.tertiary),
        `Field not found in authorized catalog: ${node.tertiary}`,
      );
    }
    if (node.clusterField) {
      requireThat(
        fieldNames.has(node.clusterField),
        `Cluster field not found in authorized catalog: ${node.clusterField}`,
      );
    }
    if (node.timeField) {
      requireThat(
        fieldNames.has(node.timeField) && fieldType(node.timeField) === "date",
        `A valid date field is required for time grouping.`,
      );
    }
    for (const dim of node.dimensions) {
      requireThat(
        fieldNames.has(dim),
        `Dimension not found in authorized catalog: ${dim}`,
      );
    }
    for (const m of node.extraMeasures) {
      if (m.aggregation !== "count") {
        requireThat(
          fieldNames.has(m.field),
          `Measure not found in authorized catalog: ${m.field}`,
        );
      }
      if (m.secondary) {
        requireThat(
          fieldNames.has(m.secondary),
          `Secondary field not found in authorized catalog: ${m.secondary}`,
        );
      }
    }
    for (const f of node.filters) {
      requireThat(
        fieldNames.has(f.field),
        `Filter field not found in authorized catalog: ${f.field}`,
      );
    }
    if (node.operation === "nested_dispersion") {
      requireThat(
        node.metric &&
          fieldType(node.metric) === "number" &&
          node.dimensions.length >= 1 &&
          node.timeField,
        "Stability analysis requires a numeric measure, an entity dimension, and a date field.",
      );
    }
    if (node.operation === "statistical_test") {
      requireThat(
        node.metric &&
          node.secondary &&
          node.metric !== node.secondary &&
          fieldNames.has(node.metric) &&
          fieldNames.has(node.secondary),
        "A statistical test requires two distinct authorized fields.",
      );
    }
    if (node.operation === "forecast_compare") {
      requireThat(
        node.timeField &&
          (node.aggregation === "count" ||
            node.metric.startsWith("@") ||
            fieldType(node.metric) === "number"),
        "Forecasting requires a numeric measure (or count) and an authorized date field.",
      );
    }
  }

  return {
    plan: {
      ...parsed,
      nodes: order.map((id) => byId.get(id)!),
    },
    order,
  };
}

export function extractCatalogCurrency(catalog: Catalog): string | undefined {
  const desc = catalog.description || "";
  const match = desc.match(
    /\b(USD|EUR|GBP|INR|JPY|CAD|AUD|CHF|CNY|SGD|AED|BRL|MXN|ZAR|SEK|NOK|DKK|NZD|HKD|KRW)\b/,
  );
  if (match) return match[1];
  for (const m of catalog.metrics || []) {
    const mu = m.unit.match(
      /\b(USD|EUR|GBP|INR|JPY|CAD|AUD|CHF|CNY|SGD|AED)\b/,
    );
    if (mu) return mu[1];
  }
  return undefined;
}
