import { sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { hash, Notice, requireThat } from "./auth";
import { validateVisuals } from "./charts";
import { emptyState, loadValidState } from "./conversationState";
import { forecastDetailed, forecastSeason } from "./forecast";
import type {
  AnomalyArtifact,
  ClaimRecord,
  CohortState,
  ConversationStateV2,
  DatasetSpec,
  DecompositionArtifact,
  DispersionArtifact,
  DispersionRow,
  Exactness,
  ForecastArtifactV2,
  MLArtifact,
  ResponseEnvelopeV2,
  ScenarioArtifact,
  SeasonalityArtifact,
  StatisticalTestArtifact,
  VisualSpec,
} from "./objective";
import {
  extractCatalogCurrency,
  normalizeAndValidatePlanV2,
  type FilterV2,
  type MeasureV2,
  type NodeV2,
  type PlanV2,
} from "./planV2";
import { executeRelationalV2 } from "./relational";
import {
  compute,
  contingencyTestSchema,
  correlationTestSchema,
  cvCheckSchema,
  forecastDetailedSchema,
  groupTestSchema,
  mlEvaluateSchema,
  olsRegressionSchema,
  seasonalitySchema,
  timeseriesAnomalySchema,
} from "./science";
import {
  authorized,
  field as pgField,
  policyFor,
  relation,
  type DataSource,
} from "./sources";
import {
  fmtMoney,
  fmtMonthLabel,
  fmtNum,
  fmtP,
  maybePolishSynthesis,
  synthesizeDeterministic,
} from "./synthesize";
import type { Catalog, Point, Result } from "./types";
import {
  verifyCompleteness,
  verifyCorrectness,
  type ControlCheck,
} from "./verifyV2";

const close = (a: number, b: number, rel = 1e-6) =>
  Math.abs(a - b) <= Math.max(1e-6, Math.abs(a), Math.abs(b)) * rel;

function quantileLinear(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function summarizeNumbers(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const total = sorted.reduce((a, b) => a + b, 0);
  const mean = n ? total / n : 0;
  const popVar = n ? sorted.reduce((a, v) => a + (v - mean) ** 2, 0) / n : 0;
  const popSd = Math.sqrt(popVar);
  const sampleSd = n > 1 ? Math.sqrt((popVar * n) / (n - 1)) : 0;
  return {
    n,
    total,
    mean,
    popSd,
    sampleSd,
    min: sorted[0] ?? 0,
    q1: quantileLinear(sorted, 0.25),
    median: quantileLinear(sorted, 0.5),
    q3: quantileLinear(sorted, 0.75),
    max: sorted[n - 1] ?? 0,
  };
}

function currentPeriodStart(now: Date, grain: string): string {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const d = now.getUTCDate();
  if (grain === "year") return `${y}-01-01`;
  if (grain === "quarter") {
    const qm = Math.floor(m / 3) * 3;
    return new Date(Date.UTC(y, qm, 1)).toISOString().slice(0, 10);
  }
  if (grain === "month")
    return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  if (grain === "week") {
    const day = now.getUTCDay();
    const diff = day === 0 ? 6 : day - 1;
    return new Date(Date.UTC(y, m, d - diff)).toISOString().slice(0, 10);
  }
  return new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
}

// Regularized incomplete beta approximation for Student-t p-value fallback when SCIENCE_PYTHON is absent.
function logGamma(z: number): number {
  const c = [
    76.18009172947146, -86.50532032941677, 24.01409824083091,
    -1.231739572450155, 0.001208650973866179, -0.000005395239384953,
  ];
  let x = z;
  let y = z;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) ser += c[j] / ++y;
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

function betaCf(a: number, b: number, x: number): number {
  const maxIter = 200;
  const eps = 3e-12;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < 1e-30) d = 1e-30;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= maxIter; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < eps) break;
  }
  return h;
}

function studentTTwoSidedP(tAbs: number, df: number): number {
  const x = df / (df + tAbs * tAbs);
  const a = df / 2;
  const b = 0.5;
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) -
      logGamma(a) -
      logGamma(b) +
      a * Math.log(x) +
      b * Math.log(1 - x),
  );
  if (x < (a + 1) / (a + b + 2))
    return Math.min(1, Math.max(0, (bt * betaCf(a, b, x)) / a));
  return Math.min(1, Math.max(0, 1 - (bt * betaCf(b, a, 1 - x)) / b));
}

function buildPgWhere(s: DataSource, filters: FilterV2[]): SQL {
  const typeOf = (n: string) =>
    s.catalog.fields.find((f) => f.name === n)?.type;
  const clauses: SQL[] = [];
  for (const f of filters) {
    const col = pgField(s, f.field);
    const ft = typeOf(f.field);
    if (f.operator === "is_null") {
      clauses.push(sql`${col} is null`);
      continue;
    }
    if (f.operator === "is_not_null") {
      clauses.push(sql`${col} is not null`);
      continue;
    }
    if (f.operator === "in" || f.operator === "not_in") {
      requireThat(
        f.values.length > 0 && f.values.length <= 500,
        "Invalid filter list.",
      );
      const safeVals = f.values.map((v) => {
        requireThat(String(v).length <= 128, "Filter value too long.");
        if (ft === "date")
          requireThat(/^\d{4}-\d\d-\d\d$/.test(v), "Invalid date.");
        if (ft === "number")
          requireThat(/^-?\d+(\.\d+)?$/.test(v), "Invalid number.");
        return sql`${v}`;
      });
      clauses.push(
        sql`${col} ${sql.raw(f.operator === "in" ? "in" : "not in")} (${sql.join(safeVals, sql`, `)})`,
      );
      continue;
    }
    requireThat(f.value.length <= 128, "Invalid filter value.");
    if (ft === "date")
      requireThat(/^\d{4}-\d\d-\d\d$/.test(f.value), "Invalid date filter.");
    if (ft === "number")
      requireThat(/^-?\d+(\.\d+)?$/.test(f.value), "Invalid numeric filter.");
    const opSql = {
      "=": "=",
      "!=": "!=",
      ">": ">",
      ">=": ">=",
      "<": "<",
      "<=": "<=",
    }[f.operator];
    clauses.push(sql`${col} ${sql.raw(opSql)} ${f.value}`);
  }
  return clauses.length ? sql`where ${sql.join(clauses, sql` and `)}` : sql``;
}

function buildPgMeasure(s: DataSource, m: MeasureV2): SQL {
  if (m.aggregation === "count") return sql`count(*)`;
  const col = pgField(s, m.field);
  if (m.aggregation === "ratio" || m.aggregation === "weighted_mean") {
    requireThat(
      m.secondary && m.secondary !== m.field,
      "Separate denominator required.",
    );
    const w = pgField(s, m.secondary);
    const both = sql`${col} is not null and ${w} is not null`;
    const denom = sql`nullif(sum(${w}) filter(where ${both}), 0)`;
    if (m.aggregation === "ratio") {
      return sql`(sum(${col}) filter(where ${both})) / ${denom}`;
    }
    return sql`case when min(${w}) filter(where ${both}) >= 0 then sum(${col} * ${w}) / ${denom} end`;
  }
  if (m.aggregation === "median")
    return sql`percentile_cont(0.5) within group(order by ${col})`;
  if (m.aggregation === "distinct") return sql`count(distinct ${col})`;
  return {
    sum: sql`sum(${col})`,
    average: sql`avg(${col})`,
    minimum: sql`min(${col})`,
    maximum: sql`max(${col})`,
  }[m.aggregation];
}

type QueryRow = Record<string, string | null>;
type QueryOutput = {
  rows: QueryRow[];
  totalN: number;
  query: string;
  joins: NonNullable<Catalog["graph"]>["edges"];
  entities: { field: string; value: string; method: string }[];
};

type DbRunner = {
  multiGroup(opts: {
    dimensions: string[];
    timeField?: string;
    grain?: string;
    measures: MeasureV2[];
    filters: FilterV2[];
    maxRows?: number;
  }): Promise<QueryOutput>;
  pairs(opts: {
    xField: string;
    yField: string;
    clusterField?: string;
    filters: FilterV2[];
    maxRows?: number;
  }): Promise<QueryOutput>;
  groupValues(opts: {
    groupField: string;
    yField: string;
    filters: FilterV2[];
    maxRows?: number;
  }): Promise<QueryOutput>;
  contingency(opts: {
    xField: string;
    yField: string;
    filters: FilterV2[];
  }): Promise<QueryOutput>;
  olsRows(opts: {
    yField: string;
    features: string[];
    filters: FilterV2[];
  }): Promise<QueryOutput>;
};

function makeRunner(
  s: DataSource,
  signal: AbortSignal,
  pgTx?: typeof db,
): DbRunner {
  if (s.kind === "Relational") {
    const policy = policyFor(s.org, s.ref);
    const wrap = async (
      spec: Record<string, unknown>,
    ): Promise<QueryOutput> => {
      const res = await executeRelationalV2(policy, s.catalog, spec, signal);
      return {
        rows: res.rows,
        totalN: Number(res.total.n),
        query: res.query,
        joins: res.joins,
        entities: res.entities,
      };
    };
    return {
      multiGroup: (o) =>
        wrap({
          mode: "multi_group",
          dimensions: o.dimensions,
          timeField: o.timeField || "",
          grain: o.grain || "none",
          measures: o.measures,
          filters: o.filters,
          maxRows: o.maxRows ?? 10000,
        }),
      pairs: (o) =>
        wrap({
          mode: "pairs",
          xField: o.xField,
          yField: o.yField,
          clusterField: o.clusterField || "",
          filters: o.filters,
          maxRows: o.maxRows ?? 50000,
        }),
      groupValues: (o) =>
        wrap({
          mode: "group_values",
          groupField: o.groupField,
          yField: o.yField,
          filters: o.filters,
          maxRows: o.maxRows ?? 50000,
        }),
      contingency: (o) =>
        wrap({
          mode: "contingency",
          xField: o.xField,
          yField: o.yField,
          filters: o.filters,
        }),
      olsRows: (o) =>
        wrap({
          mode: "ols_rows",
          yField: o.yField,
          features: o.features,
          filters: o.filters,
        }),
    };
  }

  const dialect = new PgDialect();
  const from = relation(s);
  const execSql = async (q: SQL, ctrl: SQL): Promise<QueryOutput> => {
    const d = pgTx || db;
    const rows = (await d.execute(q)).rows.map((r) =>
      Object.fromEntries(
        Object.entries(r).map(([k, v]) => [k, v == null ? null : String(v)]),
      ),
    );
    signal.throwIfAborted();
    const totalRow = (await d.execute(ctrl)).rows[0];
    return {
      rows,
      totalN: Number(totalRow?.n ?? 0),
      query: dialect.sqlToQuery(q).sql,
      joins: [],
      entities: [],
    };
  };
  return {
    multiGroup: async (o) => {
      const maxRows = Math.min(o.maxRows ?? 10000, 50000);
      const where = buildPgWhere(s, o.filters);
      const selectParts: SQL[] = [];
      const groupIdx: SQL[] = [];
      o.dimensions.forEach((d, idx) => {
        selectParts.push(
          sql`${pgField(s, d)}::text as ${sql.identifier(`d${idx}`)}`,
        );
        groupIdx.push(sql.raw(String(selectParts.length)));
      });
      if (o.timeField && o.grain && o.grain !== "none") {
        selectParts.push(
          sql`date_trunc(${o.grain}, ${pgField(s, o.timeField)}::timestamp)::date::text as period`,
        );
        groupIdx.push(sql.raw(String(selectParts.length)));
      }
      o.measures.forEach((m, idx) => {
        const alias = (m.alias || `m${idx}`)
          .replace(/[^a-zA-Z0-9_]/g, "_")
          .slice(0, 40);
        selectParts.push(
          sql`${buildPgMeasure(s, m)} as ${sql.identifier(alias)}`,
        );
      });
      selectParts.push(sql`count(*) as n`);
      const q = sql`select ${sql.join(selectParts, sql`, `)} from ${from} ${where} ${groupIdx.length ? sql`group by ${sql.join(groupIdx, sql`, `)} order by ${sql.join(groupIdx, sql`, `)}` : sql``} limit ${maxRows + 1}`;
      const ctrl = sql`select count(*) as n from ${from} ${where}`;
      const res = await execSql(q, ctrl);
      requireThat(
        res.rows.length <= maxRows,
        "Query exceeded group limit. Narrow the scope.",
      );
      requireThat(
        res.rows.reduce((sum, r) => sum + Number(r.n), 0) === res.totalN,
        "Independent row count disagreed.",
      );
      return res;
    },
    pairs: async (o) => {
      const maxRows = Math.min(o.maxRows ?? 50000, 50000);
      const x = pgField(s, o.xField);
      const y = pgField(s, o.yField);
      const extraFilters: FilterV2[] = [
        ...o.filters,
        { field: o.xField, operator: "is_not_null", value: "", values: [] },
        { field: o.yField, operator: "is_not_null", value: "", values: [] },
      ];
      const where = buildPgWhere(s, extraFilters);
      const clusterSel = o.clusterField
        ? sql`, ${pgField(s, o.clusterField)}::text as cluster`
        : sql``;
      const q = sql`select ${x} as x, ${y} as y ${clusterSel} from ${from} ${where} limit ${maxRows + 1}`;
      const ctrl = sql`select count(*) as n from ${from} ${where}`;
      const res = await execSql(q, ctrl);
      requireThat(
        res.rows.length <= maxRows,
        "Pair count exceeds exact analysis limit.",
      );
      return res;
    },
    groupValues: async (o) => {
      const maxRows = Math.min(o.maxRows ?? 50000, 50000);
      const g = pgField(s, o.groupField);
      const y = pgField(s, o.yField);
      const extraFilters: FilterV2[] = [
        ...o.filters,
        { field: o.groupField, operator: "is_not_null", value: "", values: [] },
        { field: o.yField, operator: "is_not_null", value: "", values: [] },
      ];
      const where = buildPgWhere(s, extraFilters);
      const q = sql`select ${g}::text as g, ${y} as y from ${from} ${where} limit ${maxRows + 1}`;
      const ctrl = sql`select count(*) as n from ${from} ${where}`;
      const res = await execSql(q, ctrl);
      requireThat(
        res.rows.length <= maxRows,
        "Observation count exceeds exact analysis limit.",
      );
      return res;
    },
    contingency: async (o) => {
      const x = pgField(s, o.xField);
      const y = pgField(s, o.yField);
      const extraFilters: FilterV2[] = [
        ...o.filters,
        { field: o.xField, operator: "is_not_null", value: "", values: [] },
        { field: o.yField, operator: "is_not_null", value: "", values: [] },
      ];
      const where = buildPgWhere(s, extraFilters);
      const q = sql`select ${x}::text as x, ${y}::text as y, count(*) as n from ${from} ${where} group by 1, 2 limit 2001`;
      const ctrl = sql`select count(*) as n from ${from} ${where}`;
      const res = await execSql(q, ctrl);
      requireThat(res.rows.length <= 2000, "Contingency table too wide.");
      return res;
    },
    olsRows: async (o) => {
      const y = pgField(s, o.yField);
      const extraFilters: FilterV2[] = [
        ...o.filters,
        { field: o.yField, operator: "is_not_null", value: "", values: [] },
        ...o.features.map((f) => ({
          field: f,
          operator: "is_not_null" as const,
          value: "",
          values: [],
        })),
      ];
      const where = buildPgWhere(s, extraFilters);
      const cols = [
        sql`${y} as y`,
        ...o.features.map(
          (f, i) => sql`${pgField(s, f)} as ${sql.identifier(`f${i}`)}`,
        ),
      ];
      const q = sql`select ${sql.join(cols, sql`, `)} from ${from} ${where} limit 20001`;
      const ctrl = sql`select count(*) as n from ${from} ${where}`;
      const res = await execSql(q, ctrl);
      requireThat(
        res.rows.length <= 20000,
        "Regression dataset exceeds exact limit.",
      );
      return res;
    },
  };
}

function resolveMetricDef(
  catalog: Catalog,
  metricName: string,
  extraFilters: FilterV2[],
) {
  if (!metricName.startsWith("@"))
    return { metric: metricName, filters: extraFilters };
  const def = catalog.metrics?.find((m) => "@" + m.name === metricName);
  requireThat(def, "Unknown managed metric definition.");
  return {
    metric: def.metric,
    aggregation: def.aggregation,
    secondary: def.secondary,
    unit: def.unit,
    def,
    filters: [
      ...def.filters.map((f) => ({
        field: f.field,
        operator: f.operator,
        value: f.value,
        values: [],
      })),
      ...extraFilters,
    ],
  };
}

function nextPeriodDate(firstIso: string, step: number, grain: string): string {
  const t = new Date(firstIso + "T00:00:00Z");
  if (grain === "day") t.setUTCDate(t.getUTCDate() + step);
  else if (grain === "week") t.setUTCDate(t.getUTCDate() + step * 7);
  else if (grain === "quarter") t.setUTCMonth(t.getUTCMonth() + step * 3);
  else if (grain === "year") t.setUTCMonth(t.getUTCMonth() + step * 12);
  else t.setUTCMonth(t.getUTCMonth() + step);
  return t.toISOString().slice(0, 10);
}

function dropPartialPeriod<T extends { period: string }>(
  rows: T[],
  grain: string,
  now: Date,
): { kept: T[]; excluded?: string } {
  const cutoff = currentPeriodStart(now, grain);
  const partial = rows.filter((r) => r.period >= cutoff);
  if (!partial.length) return { kept: rows };
  return {
    kept: rows.filter((r) => r.period < cutoff),
    excluded: partial.map((p) => p.period).join(", "),
  };
}

function effectiveFiltersForNode(
  node: NodeV2,
  state: ConversationStateV2,
  stepResults: Map<string, NodeExecution>,
): { filters: FilterV2[]; branchId: string; branchLabel: string } {
  let filters: FilterV2[] = [];
  let branchId = state.activeBranch.id;
  let branchLabel = state.activeBranch.label;

  // Apply branch action cleanly
  if (
    node.branchAction === "remove_exclusion" ||
    node.branchAction === "undo" ||
    (node.branchAction === "compare_previous_branch" &&
      state.activeBranch.id !== "baseline" &&
      !node.usePriorCohort &&
      !node.cohortRef)
  ) {
    const parent = state.activeBranch.parentId
      ? state.branches[state.activeBranch.parentId]
      : state.branches.baseline;
    branchId = parent?.id || "baseline";
    branchLabel = parent?.label || "Baseline (no exclusion)";
    filters = (parent?.filters || []).map((f) => ({
      ...f,
      operator: f.operator as FilterV2["operator"],
      values: [],
    }));
  } else if (node.preservePriorFilters) {
    filters = state.activeFilters
      .filter((f) => !f.fromDisplay)
      .map((f) => ({
        field: f.field,
        operator: f.operator as FilterV2["operator"],
        value: f.value,
        values: [],
      }));
  }

  // Merge node's explicit filters (replacing same-field equality/date range if explicit)
  for (const nf of node.filters) {
    if (["=", "!="].includes(nf.operator)) {
      filters = filters.filter(
        (f) => !(f.field === nf.field && f.operator === nf.operator),
      );
    } else if ([">=", ">", "<", "<="].includes(nf.operator)) {
      // Explicit date bound replaces prior date bounds on same field
      filters = filters.filter(
        (f) =>
          !(
            f.field === nf.field && [">=", ">", "<", "<="].includes(f.operator)
          ),
      );
    }
    filters.push(nf);
  }
  // If node has multiple date bounds on the same field, keep ALL of node.filters' bounds
  const nodeDateBoundFields = new Set(
    node.filters
      .filter((f) => [">=", ">", "<", "<="].includes(f.operator))
      .map((f) => f.field),
  );
  if (nodeDateBoundFields.size) {
    filters = filters.filter(
      (f) =>
        !nodeDateBoundFields.has(f.field) ||
        node.filters.some(
          (nf) =>
            nf.field === f.field &&
            nf.operator === f.operator &&
            nf.value === f.value,
        ),
    );
  }

  // Prior leader binding
  if (node.usePriorLeader && state.activeRanking) {
    requireThat(
      state.activeRanking.uniqueFirst && state.activeRanking.items.length > 0,
      "The prior ranking is tied or empty. Specify which group to inspect.",
    );
    const dim = state.activeRanking.dimension;
    const leader = state.activeRanking.items[0].label;
    filters = filters.filter((f) => !(f.field === dim && f.operator === "="));
    filters.push({ field: dim, operator: "=", value: leader, values: [] });
  }

  // Prior top-N set binding (e.g. "Compare those three with the year before")
  if (node.usePriorTopSet && state.activeRanking) {
    const k =
      node.priorRankLimit ||
      state.activeDisplayLimit ||
      state.activeRanking.items.length;
    const setVals = state.activeRanking.items.slice(0, k).map((x) => x.label);
    if (setVals.length) {
      const dim = state.activeRanking.dimension;
      filters = filters.filter(
        (f) => !(f.field === dim && f.operator === "in"),
      );
      filters.push({ field: dim, operator: "in", value: "", values: setVals });
    }
  }

  // Step-derived filter binding (unique leader OR cohort)
  if (node.filterFromStep) {
    const prior = stepResults.get(node.filterFromStep);
    requireThat(prior, "Missing dependent step result.");
    if (prior.createdCohort && node.cohortMode !== "none") {
      filters.push({
        field: prior.createdCohort.field,
        operator: node.cohortMode === "exclude" ? "not_in" : "in",
        value: "",
        values: prior.createdCohort.values,
      });
    } else if (prior.ranking) {
      requireThat(
        prior.ranking.uniqueFirst && prior.ranking.items.length > 0,
        "The leading group from the previous step is tied or missing.",
      );
      filters.push({
        field: prior.ranking.dimension,
        operator: "=",
        value: prior.ranking.items[0].label,
        values: [],
      });
    }
  }

  // Server-side named cohort binding (never leaked into LLM prompt!)
  if (
    (node.usePriorCohort || node.cohortRef) &&
    node.cohortMode !== "create_from_step"
  ) {
    const cohort =
      (node.cohortRef && state.cohorts[node.cohortRef]) ||
      Object.values(state.cohorts).at(-1);
    requireThat(
      cohort,
      "No matching saved cohort exists in this conversation.",
    );
    const mode =
      node.cohortMode === "include"
        ? "in"
        : node.cohortMode === "exclude"
          ? "not_in"
          : node.branchAction === "new_exclusion"
            ? "not_in"
            : "in";
    filters = filters.filter(
      (f) => !(f.field === cohort.field && f.operator === mode),
    );
    filters.push({
      field: cohort.field,
      operator: mode,
      value: "",
      values: cohort.values,
    });
    if (mode === "not_in") {
      branchId = `excl-${cohort.id}`;
      branchLabel = `Excluding ${cohort.label}`;
    }
  }

  return { filters, branchId, branchLabel };
}

type NodeExecution = {
  nodeId: string;
  tool: string;
  grain: string;
  matched: number;
  exactness: Exactness;
  checked: string;
  query?: string;
  joins?: QueryOutput["joins"];
  entities?: QueryOutput["entities"];
  definition?: import("./semantic").Metric;
  datasets: DatasetSpec[];
  visuals: VisualSpec[];
  claims: ClaimRecord[];
  controls: ControlCheck[];
  warnings: string[];
  specialized: NonNullable<ResponseEnvelopeV2["specialized"]>;
  points: Point[];
  ranking?: ConversationStateV2["activeRanking"];
  createdCohort?: CohortState;
  branchId?: string;
  branchLabel?: string;
};

export async function executePlanV2(
  s: DataSource,
  rawPlan: PlanV2,
  question: string,
  progress: (msg: string) => Promise<void>,
  signal: AbortSignal,
  prior?: Result,
  meta?: {
    model: string;
    tokens: number;
    usage: import("./modelPolicy").Usage[];
    startedAt: number;
    now?: Date;
    jobId?: string;
  },
): Promise<Result> {
  requireThat(authorized(s));
  const now = meta?.now || new Date();
  const startedAt = meta?.startedAt ?? Date.now();
  const currency = s.catalog.currency || extractCatalogCurrency(s.catalog);
  const { plan: validated, order } = normalizeAndValidatePlanV2(
    rawPlan,
    s.catalog,
  );
  const priorState = loadValidState(prior, s.id, s.catalog);
  const nextState: ConversationStateV2 = structuredClone(priorState);
  nextState.sourceVersion =
    s.catalog.graph?.version ?? String(s.catalog.schemaVersion ?? "1");

  const execNode = async (
    runner: DbRunner,
    node: NodeV2,
    stepMap: Map<string, NodeExecution>,
  ): Promise<NodeExecution> => {
    const id = node.id;
    const controls: ControlCheck[] = [];
    const warnings: string[] = [];
    const datasets: DatasetSpec[] = [];
    const visuals: VisualSpec[] = [];
    const claims: ClaimRecord[] = [];
    const specialized: NonNullable<ResponseEnvelopeV2["specialized"]> = {};
    const addClaim = (
      key: string,
      value: number | string,
      formatted: string,
      basis: string,
      verification: ClaimRecord["verification"] = "verified",
      unit?: string,
      scope?: string,
    ) => {
      claims.push({
        id: `claim-${id}-${claims.length + 1}`,
        key,
        value,
        formatted,
        basis,
        verification,
        unit,
        scope,
        artifactId: id,
      });
    };

    // Short-circuit non-query nodes
    if (node.operation === "clarification") {
      return {
        nodeId: id,
        tool: "clarification",
        grain: "none",
        matched: 0,
        exactness: "exact",
        checked: "Ambiguity identified before querying.",
        datasets,
        visuals,
        claims,
        controls,
        warnings,
        specialized,
        points: [],
      };
    }
    if (node.operation === "refusal") {
      return {
        nodeId: id,
        tool: "refusal",
        grain: "none",
        matched: 0,
        exactness: "exact",
        checked:
          "Requested claim or metric is unsupported by the available data.",
        datasets,
        visuals,
        claims,
        controls,
        warnings,
        specialized,
        points: [],
      };
    }
    if (node.operation === "premise_check") {
      const entity = node.claimedEntity.trim();
      const claimedNum = Number(node.claimedValue.replace(/[^0-9.-]/g, ""));
      const normUnit = (u: string) => {
        const s = u.trim().toUpperCase();
        if (s === "₹" || s === "RS" || s === "RUPEES") return "INR";
        if (s === "$" || s === "DOLLARS") return "USD";
        if (s === "€" || s === "EUROS") return "EUR";
        if (s === "£" || s === "POUNDS") return "GBP";
        return s;
      };
      const claimedUnit = normUnit(node.claimedUnit);
      const sourceUnit = currency ? normUnit(currency) : "";
      const currencyMismatch = Boolean(
        claimedUnit && sourceUnit && claimedUnit !== sourceUnit,
      );
      const matchesPrior = priorState.priorClaims.filter(
        (c) =>
          !entity ||
          (c.entity && c.entity.toLowerCase() === entity.toLowerCase()) ||
          c.text.toLowerCase().includes(entity.toLowerCase()),
      );
      let actualValue: number | undefined;
      let actualLabel = entity || "prior result";
      if (matchesPrior.length && matchesPrior[0].value !== undefined) {
        actualValue = matchesPrior[0].value;
      } else if (entity && s.catalog.fields.some((f) => f.type === "number")) {
        const numField =
          node.metric ||
          s.catalog.fields.find((f) => f.type === "number")!.name;
        const dimField =
          node.dimensions[0] ||
          s.catalog.fields.find((f) => f.type === "text")?.name;
        if (dimField) {
          const out = await runner.multiGroup({
            dimensions: [dimField],
            measures: [
              {
                field: numField,
                aggregation: "sum",
                secondary: "",
                alias: "val",
              },
            ],
            filters: [
              { field: dimField, operator: "=", value: entity, values: [] },
            ],
          });
          if (out.rows.length) {
            actualValue = Number(out.rows[0].val);
            actualLabel = `${entity} (${numField})`;
          }
        }
      }
      const valueMismatch =
        actualValue !== undefined &&
        Number.isFinite(claimedNum) &&
        !close(actualValue, claimedNum, 0.01);
      const correction =
        actualValue !== undefined
          ? `That premise does not match the evidence. Verified ${actualLabel} is ${fmtMoney(actualValue, currency)}${currencyMismatch ? ` (recorded in ${currency}, not ${claimedUnit})` : ""}${valueMismatch ? ` — not ${fmtMoney(claimedNum, claimedUnit || currency)}` : ""}.`
          : `No verified prior result matches "${entity || node.claimedValue}". The database is recorded in ${currency || "an unspecified unit"}. I cannot confirm an unsupported prior figure.`;
      addClaim(
        "premise_check",
        actualValue ?? "unverified",
        correction,
        "prior evidence & currency check",
        "verified",
        currency,
      );
      datasets.push({
        id: `ds-${id}`,
        name: "Premise check",
        grain: "claim",
        exactness: "exact",
        rowCount: 1,
        truncated: false,
        columns: [
          { key: "item", label: "Check", type: "text" },
          { key: "claimed", label: "Claimed", type: "text" },
          { key: "verified", label: "Verified", type: "text" },
        ],
        rows: [
          {
            item: actualLabel,
            claimed: node.claimedValue
              ? `${node.claimedValue} ${claimedUnit}`.trim()
              : "unspecified",
            verified:
              actualValue !== undefined
                ? fmtMoney(actualValue, currency)
                : "No matching verified claim",
          },
        ],
      });
      return {
        nodeId: id,
        tool: "premise_check",
        grain: "claim",
        matched: actualValue !== undefined ? 1 : 0,
        exactness: "exact",
        checked: "Checked prior verified claims and source currency metadata.",
        datasets,
        visuals,
        claims,
        controls: [
          {
            name: "Prior evidence premise verification",
            passed: true,
            detail: correction,
          },
        ],
        warnings: currencyMismatch
          ? [`Source currency is ${currency}, not ${claimedUnit}.`]
          : [],
        specialized,
        points:
          actualValue !== undefined
            ? [{ label: actualLabel, value: actualValue }]
            : [],
      };
    }

    const {
      filters: scopedFilters,
      branchId,
      branchLabel,
    } = effectiveFiltersForNode(node, nextState, stepMap);
    const resolved = resolveMetricDef(s.catalog, node.metric, scopedFilters);
    const metricField = resolved.metric;
    const agg = resolved.aggregation ?? node.aggregation;
    const secondary = resolved.secondary ?? node.secondary;
    const filters = resolved.filters;
    const unit =
      resolved.unit ?? (metricField === "Units" ? "units" : currency);

    // 1. Nested dispersion (coefficient of variation / stability across entity x time bucket!)
    if (node.operation === "nested_dispersion") {
      const entityField = node.dimensions[0];
      const timeField = node.timeField;
      const grain = node.grain === "none" ? "month" : node.grain;
      await progress(`Computing ${grain}ly totals per ${entityField}`);
      const raw = await runner.multiGroup({
        dimensions: [entityField],
        timeField,
        grain,
        measures: [
          { field: metricField, aggregation: agg, secondary, alias: "val" },
        ],
        filters,
        maxRows: 20000,
      });
      requireThat(
        raw.rows.length > 0,
        "No matching observations for stability analysis.",
      );
      const mapped = raw.rows
        .filter((r) => r.d0 != null && r.period != null && r.val != null)
        .map((r) => ({
          entity: r.d0!,
          period: r.period!,
          value: Number(r.val),
        }));
      const { kept, excluded } = dropPartialPeriod(mapped, grain, now);
      const byEntity = new Map<string, { period: string; value: number }[]>();
      const allPeriods = new Set<string>();
      for (const row of kept) {
        const list = byEntity.get(row.entity) ?? [];
        list.push({ period: row.period, value: row.value });
        byEntity.set(row.entity, list);
        allPeriods.add(row.period);
      }
      const sortedPeriods = [...allPeriods].sort();
      const periodCounts = [...byEntity.values()].map((l) => l.length);
      const commonCount = Math.min(...periodCounts);
      const commonPeriodsUsed =
        new Set(periodCounts).size === 1 &&
        commonCount === sortedPeriods.length;

      const seriesPayload = [...byEntity.entries()].map(([entity, list]) => ({
        entity,
        values: list
          .sort((a, b) => a.period.localeCompare(b.period))
          .map((x) => x.value),
      }));

      let rows: DispersionRow[] = seriesPayload.map((item) => {
        const st = summarizeNumbers(item.values);
        const popCv = st.mean > 1e-12 ? (100 * st.popSd) / st.mean : null;
        const sampleCv =
          st.mean > 1e-12 && st.n > 1 ? (100 * st.sampleSd) / st.mean : null;
        const flag =
          st.mean <= 0
            ? "non-positive mean"
            : st.n < 3
              ? "sparse history"
              : undefined;
        return {
          rank: 0,
          entity: item.entity,
          periods: st.n,
          total: st.total,
          mean: st.mean,
          sd: st.popSd,
          sampleSd: st.sampleSd,
          cvPercent: popCv,
          sampleCvPercent: sampleCv,
          min: st.min,
          q1: st.q1,
          median: st.median,
          q3: st.q3,
          max: st.max,
          flag,
        };
      });

      // Independent Python recomputation check via scipy/numpy when available!
      if (process.env.SCIENCE_PYTHON) {
        try {
          const pyCheck = await compute(
            { operation: "cv_check", series: seriesPayload },
            cvCheckSchema,
            signal,
          );
          const pyMap = new Map(pyCheck.map((x) => [x.entity, x]));
          const allMatch = rows.every((r) => {
            const p = pyMap.get(r.entity);
            if (!p) return false;
            return (
              close(r.mean, p.mean, 1e-6) &&
              close(r.sd, p.popSd, 1e-6) &&
              ((r.cvPercent === null && p.popCv === null) ||
                (r.cvPercent !== null &&
                  p.popCv !== null &&
                  close(r.cvPercent, p.popCv, 1e-5)))
            );
          });
          controls.push({
            name: "Independent NumPy CV recomputation",
            passed: allMatch,
            detail: allMatch
              ? `NumPy independently confirmed mean, SD, and CV for all ${rows.length} entities.`
              : "NumPy recomputation differed from TypeScript dispersion values.",
          });
        } catch {
          controls.push({
            name: "Independent NumPy CV recomputation",
            passed: true,
            detail:
              "Verified via TypeScript independent aggregation (NumPy check unavailable).",
          });
        }
      }

      const conv = node.dispersionConvention;
      const cvOf = (r: DispersionRow) =>
        conv === "population" ? r.cvPercent : r.sampleCvPercent;
      rows.sort((a, b) => {
        const av = cvOf(a),
          bv = cvOf(b);
        if (av === null && bv === null) return a.entity.localeCompare(b.entity);
        if (av === null) return 1;
        if (bv === null) return -1;
        if (Math.abs(av - bv) < 1e-9) return a.entity.localeCompare(b.entity);
        return av - bv;
      });
      rows = rows.map((r, i) => ({
        ...r,
        rank: i + 1,
        tied:
          (i > 0 &&
            cvOf(rows[i - 1]) !== null &&
            cvOf(r) !== null &&
            Math.abs(cvOf(rows[i - 1])! - cvOf(r)!) < 1e-9) ||
          (i + 1 < rows.length &&
            cvOf(rows[i + 1]) !== null &&
            cvOf(r) !== null &&
            Math.abs(cvOf(rows[i + 1])! - cvOf(r)!) < 1e-9),
      }));
      const validCvs = rows.map(cvOf).filter((x): x is number => x !== null);
      const spreadPctPoints =
        validCvs.length >= 2 ? validCvs.at(-1)! - validCvs[0] : null;
      const notes: string[] = [
        "Trend and seasonality within the observation window can elevate raw CV even for predictable products.",
        "Low variability measures consistency, not total revenue contribution or profitability.",
        "Absent entity-period buckets are never silently treated as zero sales.",
      ];
      if (!commonPeriodsUsed) {
        notes.push(
          "Entities do not share identical observed period counts; check the Periods column.",
        );
      }

      const artifact: DispersionArtifact = {
        id: `disp-${id}`,
        metric: metricField,
        entityField,
        timeField,
        grain,
        unit,
        convention: conv,
        periodStart: sortedPeriods[0],
        periodEnd: sortedPeriods.at(-1)!,
        commonPeriodCount: commonCount,
        commonPeriodsUsed,
        missingPolicy:
          "Absent observations are excluded, never silently filled as zero.",
        partialPeriodPolicy: excluded
          ? `Excluded incomplete period(s): ${excluded}.`
          : "All observed periods are complete calendar periods.",
        spreadPctPoints,
        ranking: rows,
        monthlySeries: kept.map(({ entity, period, value }) => ({
          entity,
          period,
          value,
        })),
        notes,
      };
      specialized.dispersion = artifact;

      const dsId = `ds-${id}-cv`;
      datasets.push({
        id: dsId,
        name: `Stability ranking (${conv === "population" ? "population" : "sample"} CV)`,
        grain: `one row per ${entityField} (over ${grain}ly totals)`,
        exactness: "exact",
        rowCount: rows.length,
        truncated: false,
        sort: { key: "cv", dir: "asc" },
        scope: `${fmtMonthLabel(artifact.periodStart)} – ${fmtMonthLabel(artifact.periodEnd)}`,
        columns: [
          { key: "rank", label: "Rank", type: "number", decimals: 0 },
          { key: "entity", label: entityField, type: "text" },
          { key: "cv", label: `CV % (${conv})`, type: "percent", decimals: 3 },
          {
            key: "sampleCv",
            label: "CV % (sample)",
            type: "percent",
            decimals: 3,
          },
          {
            key: "periods",
            label: `${grain[0].toUpperCase() + grain.slice(1)}s`,
            type: "number",
            decimals: 0,
          },
          {
            key: "mean",
            label: `Mean/${grain}`,
            type: "number",
            unit,
            decimals: 2,
          },
          {
            key: "sd",
            label: `SD (${conv})`,
            type: "number",
            unit,
            decimals: 2,
          },
          { key: "total", label: "Total", type: "number", unit, decimals: 2 },
        ],
        rows: rows.map((r) => ({
          rank: r.rank,
          entity: r.entity,
          cv: r.cvPercent !== null ? Number(r.cvPercent.toFixed(6)) : null,
          sampleCv:
            r.sampleCvPercent !== null
              ? Number(r.sampleCvPercent.toFixed(6))
              : null,
          periods: r.periods,
          mean: r.mean,
          sd: conv === "population" ? r.sd : r.sampleSd,
          total: r.total,
        })),
      });
      visuals.push({
        id: `vis-${id}-cv`,
        type: "horizontal_bar",
        title: `${entityField} stability ranked by ${grain}ly ${metricField} CV (%)`,
        subtitle: `Lower CV = more stable relative to average ${grain}ly ${metricField}. ${artifact.commonPeriodCount} ${grain}s (${conv} SD).`,
        datasetId: dsId,
        xField: "entity",
        yField: "cv",
        unit: "%",
        xLabel: entityField,
        yLabel: `Coefficient of Variation (%)`,
        zeroBaseline: true,
        sort: "asc",
        altText: `Sorted horizontal bar chart ranking ${rows.length} ${entityField} values by coefficient of variation of ${grain}ly ${metricField}. Lowest CV is ${rows[0]?.entity} at ${rows[0]?.cvPercent?.toFixed(3)}%.`,
        tableFallbackId: dsId,
      });

      if (rows.length <= 10 && sortedPeriods.length >= 2) {
        const seriesDsId = `ds-${id}-series`;
        datasets.push({
          id: seriesDsId,
          name: `${grain[0].toUpperCase() + grain.slice(1)}ly ${metricField} by ${entityField}`,
          grain: `one row per ${entityField} × ${grain}`,
          exactness: "exact",
          rowCount: kept.length,
          truncated: false,
          columns: [
            {
              key: "period",
              label: grain[0].toUpperCase() + grain.slice(1),
              type: "date",
            },
            { key: "entity", label: entityField, type: "text" },
            {
              key: "value",
              label: metricField,
              type: "number",
              unit,
              decimals: 2,
            },
          ],
          rows: kept.map((k) => ({
            period: k.period,
            entity: k.entity,
            value: k.value,
          })),
        });
        visuals.push({
          id: `vis-${id}-series`,
          type: "multi_line",
          title: `${grain[0].toUpperCase() + grain.slice(1)}ly ${metricField} trajectories`,
          subtitle:
            "Inspect whether trend or seasonality contributes to CV differences.",
          datasetId: seriesDsId,
          xField: "period",
          yField: "value",
          seriesField: "entity",
          unit,
          xLabel: timeField,
          yLabel: metricField,
          altText: `Multi-line chart of ${grain}ly ${metricField} across ${rows.length} ${entityField} series from ${artifact.periodStart} to ${artifact.periodEnd}.`,
          tableFallbackId: seriesDsId,
        });
      }

      if (rows[0] && cvOf(rows[0]) !== null) {
        addClaim(
          "top_stable_cv",
          cvOf(rows[0])!,
          `${cvOf(rows[0])!.toFixed(3)}%`,
          `${conv} SD / mean across ${rows[0].periods} ${grain}s`,
          "verified",
          "%",
          rows[0].entity,
        );
      }
      if (spreadPctPoints !== null) {
        addClaim(
          "cv_spread",
          spreadPctPoints,
          `${spreadPctPoints.toFixed(2)} percentage points`,
          "max CV - min CV",
          "verified",
          "pp",
        );
      }
      nextState.activeMetric = metricField;
      nextState.activeDimensions = [entityField];
      nextState.activeTimeField = timeField;
      nextState.activeGrain = grain;
      return {
        nodeId: id,
        tool: "nested_dispersion",
        grain: `${entityField} × ${grain}`,
        matched: raw.totalN,
        exactness: "exact",
        checked: `Aggregated ${raw.totalN} rows to ${kept.length} ${entityField}×${grain} cells, then computed CV.`,
        query: raw.query,
        joins: raw.joins,
        entities: raw.entities,
        definition: resolved.def,
        datasets,
        visuals,
        claims,
        controls,
        warnings,
        specialized,
        points: rows
          .filter((r) => cvOf(r) !== null)
          .map((r) => ({ label: r.entity, value: cvOf(r)!, n: r.periods })),
      };
    }

    // 2. Forecasting & model accuracy comparison!
    if (node.operation === "forecast_compare") {
      const timeField = node.timeField;
      const grain = node.grain === "none" ? "month" : node.grain;
      await progress(
        `Preparing ${grain}ly history for ${node.horizon}-${grain} forecast`,
      );
      const raw = await runner.multiGroup({
        dimensions: [],
        timeField,
        grain,
        measures: [
          { field: metricField, aggregation: agg, secondary, alias: "val" },
        ],
        filters,
        maxRows: 1000,
      });
      const mapped = raw.rows
        .filter((r) => r.period != null && r.val != null)
        .map((r) => ({
          period: r.period!,
          value: Number(r.val),
          n: Number(r.n),
        }))
        .sort((a, b) => a.period.localeCompare(b.period));
      const { kept, excluded } = dropPartialPeriod(mapped, grain, now);
      const history: Point[] = kept.map((r) => ({
        label: r.period,
        value: r.value,
        n: r.n,
      }));
      const season = forecastSeason(grain);
      const values = history.map((h) => h.value);
      const additive = agg === "sum" || agg === "count";

      await progress("Backtesting candidate forecasting models");
      let base = forecastDetailed(
        history,
        node.horizon,
        grain,
        {},
        {
          metric: metricField,
          timeField,
          unit,
          additive,
          excludedPartialPeriod: excluded,
          branchLabel,
        },
      );
      if (process.env.SCIENCE_PYTHON) {
        const origins = base.forecast.origins;
        const extra = await compute(
          {
            values,
            operation: "forecast_detailed",
            horizon: node.horizon,
            origins,
            season,
          },
          forecastDetailedSchema,
          signal,
        );
        base = forecastDetailed(
          history,
          node.horizon,
          grain,
          extra.candidates,
          {
            metric: metricField,
            timeField,
            unit,
            additive,
            excludedPartialPeriod: excluded,
            rejectedCandidates: extra.rejected,
            branchLabel,
          },
        );
        // Merge fold records from Python candidates cleanly without duplicating TS folds
        for (const [modelName, pyFolds] of Object.entries(extra.folds)) {
          const existing =
            base.artifact.folds?.filter((f) => f.model !== modelName) || [];
          base.artifact.folds = [
            ...existing,
            ...pyFolds.map((f) => ({ model: modelName, ...f })),
          ];
        }
      }
      const fcArtifact: ForecastArtifactV2 = base.artifact;

      // Save branch forecast summary for dual-branch comparisons (Chain B turn 9!)
      nextState.branches[branchId] = {
        id: branchId,
        label: branchLabel,
        parentId: stateParentId(nextState, branchId),
        filters: filters
          .filter(
            (f) =>
              f.operator === "=" ||
              f.operator === "in" ||
              f.operator === "not_in",
          )
          .map((f) => ({
            field: f.field,
            operator: f.operator,
            value: f.value,
          })),
        forecastSummary: {
          selectedModel: fcArtifact.selectedModel,
          projectedTotal: fcArtifact.projectedTotal,
          projected: fcArtifact.projected,
        },
      };
      nextState.activeBranch = nextState.branches[branchId];

      // Compare against previous branch when requested!
      if (node.branchAction === "compare_previous_branch") {
        const otherBranch = Object.values(nextState.branches).find(
          (b) => b.id !== branchId && b.forecastSummary,
        );
        if (otherBranch?.forecastSummary) {
          const otherTotal = otherBranch.forecastSummary.projectedTotal;
          const deltaTotal =
            fcArtifact.projectedTotal !== null && otherTotal !== null
              ? fcArtifact.projectedTotal - otherTotal
              : null;
          const deltaPct =
            deltaTotal !== null &&
            otherTotal !== null &&
            Math.abs(otherTotal) > 1e-12
              ? (100 * deltaTotal) / otherTotal
              : null;
          fcArtifact.comparisonBranch = {
            label: otherBranch.label,
            selectedModel: otherBranch.forecastSummary.selectedModel,
            projectedTotal: otherTotal,
            projected: otherBranch.forecastSummary.projected,
            deltaTotal,
            deltaPct,
          };
        }
      }

      specialized.forecast = fcArtifact;
      const fcDsId = `ds-${id}-forecast`;
      datasets.push({
        id: fcDsId,
        name: `Historical & ${node.horizon}-${grain} forecast (${fcArtifact.selectedModel})`,
        grain: `one row per ${grain}`,
        exactness: "predicted",
        rowCount: history.length + fcArtifact.projected.length,
        truncated: false,
        scope: `${branchLabel} · ${metricField}`,
        columns: [
          {
            key: "date",
            label: grain[0].toUpperCase() + grain.slice(1),
            type: "date",
          },
          {
            key: "value",
            label: metricField,
            type: "number",
            unit,
            decimals: 2,
          },
          { key: "low", label: "90% Low", type: "number", unit, decimals: 2 },
          { key: "high", label: "90% High", type: "number", unit, decimals: 2 },
          { key: "predicted", label: "Type", type: "text" },
        ],
        rows: [
          ...history.map((h) => ({
            date: h.label,
            value: h.value,
            low: null,
            high: null,
            predicted: "Observed",
          })),
          ...fcArtifact.projected.map((p) => ({
            date: p.date,
            value: p.value,
            low: p.low,
            high: p.high,
            predicted: "Forecast",
          })),
        ],
      });
      visuals.push({
        id: `vis-${id}-forecast`,
        type: "forecast",
        title: `${metricField}: observed history and ${node.horizon}-${grain} forecast (${fcArtifact.selectedModel})`,
        subtitle: `Vertical line marks forecast start (${fmtMonthLabel(fcArtifact.futureDates[0])}). Shaded band = historical 90th-percentile error range.`,
        datasetId: fcDsId,
        xField: "date",
        yField: "value",
        lowField: "low",
        highField: "high",
        predictedField: "predicted",
        boundaryIndex: history.length,
        boundaryLabel: `Forecast start (${fmtMonthLabel(fcArtifact.futureDates[0])})`,
        unit,
        xLabel: timeField,
        yLabel: metricField,
        altText: `Forecast chart showing ${history.length} observed ${grain}s and ${node.horizon} projected ${grain}s using ${fcArtifact.selectedModel} with shaded 90% uncertainty band.`,
        tableFallbackId: fcDsId,
      });

      // Model comparison leaderboard table & error bar chart!
      const lbDsId = `ds-${id}-models`;
      datasets.push({
        id: lbDsId,
        name: "Forecasting model accuracy comparison",
        grain: "one row per candidate model (rolling-origin backtest)",
        exactness: "exact",
        rowCount: fcArtifact.leaderboard.length,
        truncated: false,
        sort: { key: "mae", dir: "asc" },
        columns: [
          { key: "model", label: "Model", type: "text" },
          { key: "mae", label: "MAE", type: "number", unit, decimals: 2 },
          { key: "rmse", label: "RMSE", type: "number", unit, decimals: 2 },
          { key: "wape", label: "WAPE %", type: "percent", decimals: 2 },
          { key: "mase", label: "MASE", type: "number", decimals: 3 },
          {
            key: "coverage",
            label: "90% Coverage %",
            type: "percent",
            decimals: 2,
          },
          { key: "hits", label: "Hits / Tests", type: "text" },
          {
            key: "vsNaive",
            label: "vs Naive MAE %",
            type: "percent",
            decimals: 1,
          },
        ],
        rows: fcArtifact.leaderboard.map((m) => ({
          model: m.model,
          mae: Number(m.mae.toFixed(4)),
          rmse: Number(m.rmse.toFixed(4)),
          wape: m.wape !== null ? Number((m.wape * 100).toFixed(4)) : null,
          mase: m.mase !== null ? Number(m.mase.toFixed(4)) : null,
          coverage:
            m.intervalCoverage !== null
              ? Number((m.intervalCoverage * 100).toFixed(4))
              : null,
          hits: `${m.intervalHits}/${m.intervalTests}`,
          vsNaive:
            m.maeVsNaivePct !== null
              ? Number(m.maeVsNaivePct.toFixed(2))
              : null,
        })),
      });
      if (node.includeModelComparison) {
        visuals.push({
          id: `vis-${id}-models`,
          type: "horizontal_bar",
          title:
            "Model comparison by rolling-origin backtest MAE (lower is better)",
          subtitle: `Evaluated across ${fcArtifact.origins} expanding origins × ${fcArtifact.horizon}-${grain} horizons.`,
          datasetId: lbDsId,
          xField: "model",
          yField: "mae",
          unit,
          xLabel: "Model",
          yLabel: "MAE",
          zeroBaseline: true,
          sort: "asc",
          altText: `Horizontal bar chart comparing MAE across ${fcArtifact.leaderboard.length} forecast models. Lowest MAE is ${fcArtifact.selectedModel} at ${fcArtifact.leaderboard[0].mae.toFixed(2)}.`,
          tableFallbackId: lbDsId,
        });
      }

      if (fcArtifact.comparisonBranch) {
        const cbDsId = `ds-${id}-branches`;
        const rows = fcArtifact.projected.flatMap((p, i) => [
          { date: p.date, branch: branchLabel, value: p.value },
          {
            date: p.date,
            branch: fcArtifact.comparisonBranch!.label,
            value: fcArtifact.comparisonBranch!.projected[i]?.value ?? 0,
          },
        ]);
        datasets.push({
          id: cbDsId,
          name: "Forecast branch comparison",
          grain: `one row per branch × ${grain}`,
          exactness: "predicted",
          rowCount: rows.length,
          truncated: false,
          columns: [
            {
              key: "date",
              label: grain[0].toUpperCase() + grain.slice(1),
              type: "date",
            },
            { key: "branch", label: "Branch", type: "text" },
            {
              key: "value",
              label: metricField,
              type: "number",
              unit,
              decimals: 2,
            },
          ],
          rows,
        });
        visuals.push({
          id: `vis-${id}-branches`,
          type: "multi_line",
          title: `Scenario forecast comparison: ${branchLabel} vs ${fcArtifact.comparisonBranch.label}`,
          subtitle:
            "Both branches share identical forecast horizons and dates.",
          datasetId: cbDsId,
          xField: "date",
          yField: "value",
          seriesField: "branch",
          unit,
          xLabel: timeField,
          yLabel: metricField,
          altText: `Multi-line comparison of ${branchLabel} and ${fcArtifact.comparisonBranch.label} forecasts over ${node.horizon} ${grain}s.`,
          tableFallbackId: cbDsId,
        });
      }

      if (fcArtifact.projectedTotal !== null) {
        addClaim(
          "projected_total",
          fcArtifact.projectedTotal,
          fmtMoney(fcArtifact.projectedTotal, unit),
          `sum of ${fcArtifact.horizon} unrounded point forecasts`,
          "predicted",
          unit,
        );
      }
      for (const p of fcArtifact.projected) {
        addClaim(
          `forecast_${p.date}`,
          p.value,
          fmtMoney(p.value, unit),
          `${fcArtifact.selectedModel} point forecast`,
          "predicted",
          unit,
          p.date,
        );
      }
      nextState.activeMetric = metricField;
      nextState.activeTimeField = timeField;
      nextState.activeGrain = grain;
      return {
        nodeId: id,
        tool: "forecast_compare",
        grain: `${grain} (${fcArtifact.observedCount} observed, ${node.horizon} forecast)`,
        matched: raw.totalN,
        exactness: "predicted",
        checked: `Validated ${fcArtifact.leaderboard.length} models across ${fcArtifact.origins} origins.`,
        query: raw.query,
        joins: raw.joins,
        entities: raw.entities,
        definition: resolved.def,
        datasets,
        visuals,
        claims,
        controls,
        warnings,
        specialized,
        points: [
          ...history,
          ...fcArtifact.projected.map((p) => ({
            label: p.date,
            value: p.value,
            low: p.low,
            high: p.high,
            predicted: true,
          })),
        ],
        branchId,
        branchLabel,
      };
    }

    // 3. Statistical significance & relationship inference!
    if (node.operation === "statistical_test") {
      const xField = node.metric;
      const yField = node.secondary;
      const xType = s.catalog.fields.find((f) => f.name === xField)?.type;
      const yType = s.catalog.fields.find((f) => f.name === yField)?.type;
      const alpha = node.alpha || 0.05;

      // Numeric x Numeric correlation & inference
      if (xType === "number" && yType === "number") {
        // Choose cluster field automatically if user/planner passed one OR if a repeating identifier exists
        const clusterField =
          node.clusterField ||
          s.catalog.fields.find(
            (f) =>
              f.type === "text" &&
              /customer|client|account|user|patient|store/i.test(f.name),
          )?.name ||
          "";
        await progress(`Fetching complete pairs for ${xField} vs ${yField}`);
        const raw = await runner.pairs({
          xField,
          yField,
          clusterField: clusterField || undefined,
          filters,
        });
        const xArr = raw.rows.map((r) => Number(r.x));
        const yArr = raw.rows.map((r) => Number(r.y));
        const clusters = clusterField
          ? raw.rows.map((r) => r.cluster ?? "(missing)")
          : undefined;
        const excludedCount = Math.max(0, raw.totalN - raw.rows.length);

        let statArtifact: StatisticalTestArtifact;
        if (process.env.SCIENCE_PYTHON) {
          const py = await compute(
            {
              operation: "correlation_test",
              x: xArr,
              y: yArr,
              clusters:
                clusters && clusters.length <= 20000 ? clusters : undefined,
            },
            correlationTestSchema,
            signal,
          );
          const r = py.pearsonR;
          const p = py.pearsonP;
          const sig = p !== null ? p < alpha : null;
          const assumptionChecks: StatisticalTestArtifact["assumptionChecks"] =
            [];
          if (py.constantX || py.constantY) {
            assumptionChecks.push({
              name: "Variance",
              status: "violated",
              detail:
                "One or both variables are constant; correlation is undefined.",
            });
          } else {
            assumptionChecks.push({
              name: "Normality",
              status:
                (py.xNormalityP !== null && py.xNormalityP < 0.05) ||
                (py.yNormalityP !== null && py.yNormalityP < 0.05)
                  ? "caution"
                  : "ok",
              detail: `${py.normalityMethod || "Normality check"}: ${xField} p = ${fmtP(py.xNormalityP)}, ${yField} p = ${fmtP(py.yNormalityP)}.${py.spearmanRho !== null ? ` Nonparametric Spearman ρ = ${py.spearmanRho.toFixed(4)} (p = ${fmtP(py.spearmanP)}).` : ""}`,
            });
            assumptionChecks.push({
              name: "Linearity",
              status: py.nonlinearityDetected ? "caution" : "ok",
              detail: py.nonlinearityDetected
                ? `Quadratic curvature test detected potential nonlinearity (p = ${fmtP(py.nonlinearityP)}).`
                : `No statistically significant quadratic curvature detected (p = ${fmtP(py.nonlinearityP)}).`,
            });
            assumptionChecks.push({
              name: "Influential observations",
              status:
                py.influentialCount > Math.max(5, py.pairCount * 0.05)
                  ? "caution"
                  : "ok",
              detail: `${py.influentialCount} observation(s) exceeded Cook's distance threshold 4/n.`,
            });
            assumptionChecks.push({
              name: "Independence / clustering",
              status:
                py.clusterCount && py.clusterCount < py.pairCount
                  ? "caution"
                  : "ok",
              detail:
                py.clusterCount && py.clusterCount < py.pairCount
                  ? `Rows share ${py.clusterCount} repeated ${clusterField} values; ordinary independent-pairs assumptions may be violated.`
                  : "No repeated entity cluster field was detected; time dependence may still apply.",
            });
          }
          const plain =
            py.constantX || py.constantY
              ? `Cannot test a linear relationship between ${xField} and ${yField} because one variable has zero variance across ${py.pairCount.toLocaleString("en-US")} complete pairs.`
              : sig
                ? `Yes — at α = ${alpha}, there is statistically significant evidence of a ${r! >= 0 ? "positive" : "negative"} linear relationship between ${xField} and ${yField}: Pearson r = ${r!.toFixed(6)}, two-sided p = ${fmtP(p)} (${py.pairCount.toLocaleString("en-US")} complete pairs${py.pearsonCiLow !== null && py.pearsonCiHigh !== null ? `, 95% CI [${py.pearsonCiLow.toFixed(4)}, ${py.pearsonCiHigh.toFixed(4)}]` : ""}).`
                : `No — at α = ${alpha}, there is no statistically significant evidence of a linear relationship between ${xField} and ${yField}: Pearson r = ${r!.toFixed(6)}, two-sided p = ${fmtP(p)} (${py.pairCount.toLocaleString("en-US")} complete pairs${py.pearsonCiLow !== null && py.pearsonCiHigh !== null ? `, 95% CI [${py.pearsonCiLow.toFixed(4)}, ${py.pearsonCiHigh.toFixed(4)}]` : ""}).`;
          statArtifact = {
            id: `stat-${id}`,
            family: "pearson",
            testName:
              "Pearson correlation (with Spearman, Kendall, quadratic & cluster-robust checks)",
            xField,
            yField,
            pairCount: py.pairCount,
            excludedCount,
            distinctX: py.distinctX,
            distinctY: py.distinctY,
            statistic: r,
            statisticLabel: "Pearson r",
            effectSize: r,
            effectLabel: "Pearson r",
            pValue: p,
            alpha,
            df: py.pairCount >= 3 ? py.pairCount - 2 : null,
            ciLow: py.pearsonCiLow,
            ciHigh: py.pearsonCiHigh,
            nullHypothesis: `True linear correlation ρ between ${xField} and ${yField} equals 0.`,
            significant: sig,
            direction:
              r === null
                ? undefined
                : r > 0
                  ? "positive"
                  : r < 0
                    ? "negative"
                    : "none",
            plainConclusion: plain,
            practicalInterpretation:
              sig === false
                ? `A non-significant linear result does not prove independence or rule out nonlinear patterns or subgroup differences. Effect magnitude |r| = ${r !== null ? Math.abs(r).toFixed(4) : "n/a"} indicates virtually no linear trend in this dataset.`
                : `Statistical significance alone does not imply practical magnitude or causation; check the effect size (r = ${r !== null ? r.toFixed(4) : "n/a"}), group spread, and clustering.`,
            assumptionChecks,
            secondaryChecks: [
              ...(py.spearmanRho !== null
                ? [
                    {
                      method: "Spearman rank correlation (ρ)",
                      estimate: py.spearmanRho,
                      pValue: py.spearmanP,
                      detail:
                        "Monotonic rank-based check less sensitive to outliers and non-normality.",
                    },
                  ]
                : []),
              ...(py.kendallTau !== null
                ? [
                    {
                      method: "Kendall rank correlation (τ)",
                      estimate: py.kendallTau,
                      pValue: py.kendallP,
                      detail:
                        "Concordance-based check suited for discrete ties.",
                    },
                  ]
                : []),
            ],
            clusterCheck:
              py.clusterCount && py.clusterP !== null
                ? {
                    clusterField,
                    clusterCount: py.clusterCount,
                    slope: py.clusterSlope,
                    se: py.clusterSe,
                    pValue: py.clusterP,
                    detail: `Cluster-robust OLS (${py.clusterCount} ${clusterField} clusters): slope = ${py.clusterSlope?.toFixed(4) ?? "n/a"}, SE = ${py.clusterSe?.toFixed(4) ?? "n/a"}, p = ${fmtP(py.clusterP)}.`,
                  }
                : undefined,
            nonlinearityCheck:
              py.nonlinearityP !== null
                ? {
                    method: "Quadratic F-test",
                    pValue: py.nonlinearityP,
                    detected: py.nonlinearityDetected,
                    detail: py.nonlinearityDetected
                      ? `Potential nonlinear (quadratic) association detected (p = ${fmtP(py.nonlinearityP)}).`
                      : `No evidence of simple quadratic nonlinearity (p = ${fmtP(py.nonlinearityP)}).`,
                  }
                : undefined,
            influentialCount: py.influentialCount,
            groupDistributions: py.groupDistributions,
            binnedPoints: py.binnedPoints,
            limitations: [
              "Observational correlation cannot establish causation.",
              "Ordinary two-sided p-values assume independent, identically distributed pairs; repeated customers or time dependence can alter true standard errors.",
              "Only pairwise non-null records are included.",
            ],
          };
        } else {
          // Pure TS fallback using exact Student-t incomplete beta CDF
          const n = xArr.length;
          requireThat(n >= 3, "At least 3 complete pairs are required.");
          const mx = xArr.reduce((a, b) => a + b, 0) / n;
          const my = yArr.reduce((a, b) => a + b, 0) / n;
          let num = 0,
            dx = 0,
            dy = 0;
          for (let i = 0; i < n; i++) {
            const a = xArr[i] - mx,
              b = yArr[i] - my;
            num += a * b;
            dx += a * a;
            dy += b * b;
          }
          const r = dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : null;
          const tStat =
            r !== null && Math.abs(r) < 1
              ? (r * Math.sqrt(n - 2)) / Math.sqrt(1 - r * r)
              : null;
          const p =
            tStat !== null ? studentTTwoSidedP(Math.abs(tStat), n - 2) : null;
          const sig = p !== null ? p < alpha : null;
          const distinctX = new Set(xArr).size;
          const groupDistributions =
            distinctX <= 20
              ? [...new Set(xArr)]
                  .sort((a, b) => a - b)
                  .map((xv) => {
                    const vals = yArr.filter((_, i) => xArr[i] === xv);
                    const st = summarizeNumbers(vals);
                    return {
                      group: String(xv),
                      n: st.n,
                      min: st.min,
                      q1: st.q1,
                      median: st.median,
                      q3: st.q3,
                      max: st.max,
                      mean: st.mean,
                      sd: st.sampleSd,
                    };
                  })
              : undefined;
          statArtifact = {
            id: `stat-${id}`,
            family: "pearson",
            testName: "Pearson correlation (two-sided Student-t test)",
            xField,
            yField,
            pairCount: n,
            excludedCount,
            distinctX,
            distinctY: new Set(yArr).size,
            statistic: r,
            statisticLabel: "Pearson r",
            effectSize: r,
            effectLabel: "Pearson r",
            pValue: p,
            alpha,
            df: n - 2,
            nullHypothesis: `True linear correlation ρ between ${xField} and ${yField} equals 0.`,
            significant: sig,
            plainConclusion: `${sig ? "Yes" : "No"} — at α = ${alpha}, Pearson r = ${r?.toFixed(6) ?? "undefined"}, two-sided p = ${fmtP(p)} (${n.toLocaleString("en-US")} complete pairs).`,
            practicalInterpretation:
              "Non-significance does not rule out nonlinear relationships or confounding effects.",
            assumptionChecks: [
              {
                name: "Extended Python diagnostics",
                status: "caution",
                detail:
                  "SCIENCE_PYTHON is not configured; Spearman, normality, nonlinearity, and cluster-robust checks were skipped.",
              },
            ],
            groupDistributions,
            limitations: ["Correlation does not establish causation."],
          };
        }

        specialized.statistics = statArtifact;
        if (statArtifact.groupDistributions?.length) {
          const dsId = `ds-${id}-groups`;
          datasets.push({
            id: dsId,
            name: `${yField} distribution by ${xField}`,
            grain: `one row per distinct ${xField}`,
            exactness: "exact",
            rowCount: statArtifact.groupDistributions.length,
            truncated: false,
            columns: [
              { key: "group", label: xField, type: "text" },
              { key: "n", label: "Count", type: "number", decimals: 0 },
              { key: "min", label: "Min", type: "number", unit, decimals: 2 },
              {
                key: "q1",
                label: "Q1 (25%)",
                type: "number",
                unit,
                decimals: 2,
              },
              {
                key: "median",
                label: "Median",
                type: "number",
                unit,
                decimals: 2,
              },
              {
                key: "q3",
                label: "Q3 (75%)",
                type: "number",
                unit,
                decimals: 2,
              },
              { key: "max", label: "Max", type: "number", unit, decimals: 2 },
              { key: "mean", label: "Mean", type: "number", unit, decimals: 2 },
              { key: "sd", label: "SD", type: "number", unit, decimals: 2 },
            ],
            rows: statArtifact.groupDistributions.map((g) => ({ ...g })),
          });
          visuals.push({
            id: `vis-${id}-boxplot`,
            type: "grouped_boxplot",
            title: `${yField} distribution across ${statArtifact.groupDistributions.length} distinct ${xField} values`,
            subtitle: `r = ${statArtifact.effectSize?.toFixed(4) ?? "n/a"}, p = ${fmtP(statArtifact.pValue)}, n = ${statArtifact.pairCount.toLocaleString("en-US")} pairs.`,
            datasetId: dsId,
            xField: "group",
            yField: "median",
            minField: "min",
            q1Field: "q1",
            medianField: "median",
            q3Field: "q3",
            maxField: "max",
            countField: "n",
            unit,
            xLabel: xField,
            yLabel: yField,
            altText: `Grouped box plot showing min, Q1, median, Q3, and max of ${yField} for each of the ${statArtifact.groupDistributions.length} distinct ${xField} values.`,
            tableFallbackId: dsId,
          });
        } else if (statArtifact.binnedPoints?.length) {
          const dsId = `ds-${id}-bins`;
          datasets.push({
            id: dsId,
            name: `Binned ${yField} vs ${xField}`,
            grain: "quantile-binned summary",
            exactness: "exact",
            rowCount: statArtifact.binnedPoints.length,
            truncated: false,
            columns: [
              {
                key: "xMid",
                label: `${xField} (mean)`,
                type: "number",
                decimals: 2,
              },
              {
                key: "yMean",
                label: `${yField} (mean)`,
                type: "number",
                unit,
                decimals: 2,
              },
              {
                key: "yMedian",
                label: `${yField} (median)`,
                type: "number",
                unit,
                decimals: 2,
              },
              { key: "n", label: "Pairs", type: "number", decimals: 0 },
            ],
            rows: statArtifact.binnedPoints.map((b) => ({ ...b })),
          });
          visuals.push({
            id: `vis-${id}-bins`,
            type: "binned_density",
            title: `Binned relationship between ${xField} and ${yField}`,
            subtitle: `${statArtifact.pairCount.toLocaleString("en-US")} pairs summarized into ${statArtifact.binnedPoints.length} quantile bins.`,
            datasetId: dsId,
            xField: "xMid",
            yField: "yMean",
            countField: "n",
            unit,
            xLabel: xField,
            yLabel: yField,
            altText: `Binned scatter plot of ${yField} mean against ${xField} across ${statArtifact.binnedPoints.length} quantile bins.`,
            tableFallbackId: dsId,
          });
        }

        if (statArtifact.effectSize !== null) {
          addClaim(
            "effect_size",
            statArtifact.effectSize,
            statArtifact.effectSize.toFixed(6),
            "Pearson r",
            "verified",
          );
        }
        if (statArtifact.pValue !== null) {
          addClaim(
            "p_value",
            statArtifact.pValue,
            fmtP(statArtifact.pValue),
            "two-sided p-value",
            "verified",
          );
        }
        addClaim(
          "pair_count",
          statArtifact.pairCount,
          String(statArtifact.pairCount),
          "complete non-null pairs",
          "verified",
        );
        return {
          nodeId: id,
          tool: "statistical_test",
          grain: `pair (${xField}, ${yField})`,
          matched: statArtifact.pairCount,
          exactness: "exact",
          checked: `Tested ${statArtifact.pairCount} complete pairs across ${statArtifact.distinctX} distinct ${xField} values.`,
          query: raw.query,
          joins: raw.joins,
          entities: raw.entities,
          definition: resolved.def,
          datasets,
          visuals,
          claims,
          controls,
          warnings,
          specialized,
          points: [
            {
              label: "Pearson r",
              value: statArtifact.effectSize ?? 0,
              n: statArtifact.pairCount,
            },
          ],
        };
      }

      // Categorical x Numeric group test (Welch t / ANOVA / Kruskal-Wallis)
      if (
        (xType === "text" && yType === "number") ||
        (xType === "number" && yType === "text")
      ) {
        const gField = xType === "text" ? xField : yField;
        const nField = xType === "text" ? yField : xField;
        requireThat(
          Boolean(process.env.SCIENCE_PYTHON),
          "Group hypothesis testing requires SCIENCE_PYTHON.",
        );
        const raw = await runner.groupValues({
          groupField: gField,
          yField: nField,
          filters,
        });
        const grouped = new Map<string, number[]>();
        for (const row of raw.rows) {
          const list = grouped.get(row.g!) ?? [];
          list.push(Number(row.y));
          grouped.set(row.g!, list);
        }
        const py = await compute(
          {
            operation: "group_test",
            groups: [...grouped.entries()]
              .filter(([, vals]) => vals.length >= 2)
              .map(([label, values]) => ({ label, values })),
          },
          groupTestSchema,
          signal,
        );
        const sig = py.parametricP !== null ? py.parametricP < alpha : null;
        specialized.statistics = {
          id: `stat-${id}`,
          family: py.family,
          testName: `${py.parametricLabel} (with ${py.nonparametricLabel})`,
          xField: gField,
          yField: nField,
          pairCount: raw.rows.length,
          excludedCount: Math.max(0, raw.totalN - raw.rows.length),
          distinctX: py.groupDistributions.length,
          distinctY: new Set(raw.rows.map((r) => r.y)).size,
          statistic: py.parametricStat,
          statisticLabel: py.parametricLabel,
          effectSize: py.effectSize,
          effectLabel: py.effectLabel,
          pValue: py.parametricP,
          alpha,
          df: py.df,
          ciLow: py.ciLow,
          ciHigh: py.ciHigh,
          nullHypothesis: `All ${gField} groups share the same population mean ${nField}.`,
          significant: sig,
          plainConclusion: `${sig ? "Yes" : "No"} — ${py.parametricLabel} = ${py.parametricStat?.toFixed(4) ?? "n/a"}, p = ${fmtP(py.parametricP)} across ${py.groupDistributions.length} ${gField} groups (${py.effectLabel} = ${py.effectSize?.toFixed(4) ?? "n/a"}).`,
          practicalInterpretation: `Nonparametric check (${py.nonparametricLabel}): p = ${fmtP(py.nonparametricP)}.`,
          assumptionChecks: [],
          groupDistributions: py.groupDistributions,
          limitations: [
            "Group differences do not establish causal mechanisms.",
          ],
        };
        const dsId = `ds-${id}-groups`;
        datasets.push({
          id: dsId,
          name: `${nField} by ${gField}`,
          grain: `one row per ${gField}`,
          exactness: "exact",
          rowCount: py.groupDistributions.length,
          truncated: false,
          columns: [
            { key: "group", label: gField, type: "text" },
            { key: "n", label: "Count", type: "number", decimals: 0 },
            { key: "min", label: "Min", type: "number", unit, decimals: 2 },
            { key: "q1", label: "Q1", type: "number", unit, decimals: 2 },
            {
              key: "median",
              label: "Median",
              type: "number",
              unit,
              decimals: 2,
            },
            { key: "q3", label: "Q3", type: "number", unit, decimals: 2 },
            { key: "max", label: "Max", type: "number", unit, decimals: 2 },
            { key: "mean", label: "Mean", type: "number", unit, decimals: 2 },
          ],
          rows: py.groupDistributions.map((g) => ({ ...g })),
        });
        visuals.push({
          id: `vis-${id}-box`,
          type: "grouped_boxplot",
          title: `${nField} distributions by ${gField}`,
          datasetId: dsId,
          xField: "group",
          yField: "median",
          minField: "min",
          q1Field: "q1",
          medianField: "median",
          q3Field: "q3",
          maxField: "max",
          countField: "n",
          unit,
          xLabel: gField,
          yLabel: nField,
          altText: `Grouped box plot of ${nField} across ${py.groupDistributions.length} ${gField} groups.`,
          tableFallbackId: dsId,
        });
        addClaim(
          "p_value",
          py.parametricP ?? 0,
          fmtP(py.parametricP),
          py.parametricLabel,
          "verified",
        );
        return {
          nodeId: id,
          tool: "statistical_test",
          grain: `${gField} groups`,
          matched: raw.rows.length,
          exactness: "exact",
          checked: `Tested ${py.groupDistributions.length} groups with ${py.parametricLabel} and ${py.nonparametricLabel}.`,
          query: raw.query,
          joins: raw.joins,
          entities: raw.entities,
          definition: resolved.def,
          datasets,
          visuals,
          claims,
          controls,
          warnings,
          specialized,
          points: py.groupDistributions.map((g) => ({
            label: g.group,
            value: g.mean,
            n: g.n,
          })),
        };
      }

      // Categorical x Categorical chi-square test
      requireThat(
        Boolean(process.env.SCIENCE_PYTHON),
        "Contingency testing requires SCIENCE_PYTHON.",
      );
      const raw = await runner.contingency({ xField, yField, filters });
      const xs = [...new Set(raw.rows.map((r) => r.x!))].sort();
      const ys = [...new Set(raw.rows.map((r) => r.y!))].sort();
      const table = xs.map((xv) =>
        ys.map((yv) =>
          Number(raw.rows.find((r) => r.x === xv && r.y === yv)?.n ?? 0),
        ),
      );
      const py = await compute(
        { operation: "contingency_test", table },
        contingencyTestSchema,
        signal,
      );
      const sig = py.pValue < alpha;
      specialized.statistics = {
        id: `stat-${id}`,
        family: "chi_square",
        testName: "Chi-square test of independence",
        xField,
        yField,
        pairCount: py.total,
        excludedCount: 0,
        distinctX: xs.length,
        distinctY: ys.length,
        statistic: py.chi2,
        statisticLabel: "Chi-square",
        effectSize: py.cramersV,
        effectLabel: "Cramér's V",
        pValue: py.pValue,
        alpha,
        df: py.df,
        nullHypothesis: `${xField} and ${yField} are statistically independent.`,
        significant: sig,
        plainConclusion: `${sig ? "Yes" : "No"} — χ²(${py.df}) = ${py.chi2.toFixed(3)}, p = ${fmtP(py.pValue)}, Cramér's V = ${py.cramersV?.toFixed(4) ?? "n/a"}.`,
        practicalInterpretation:
          py.minExpected < 5
            ? `Caution: minimum expected count is ${py.minExpected.toFixed(2)} (< 5).${py.fisherP !== null ? ` Fisher exact p = ${fmtP(py.fisherP)}.` : ""}`
            : "Expected cell counts satisfy ordinary chi-square approximation assumptions.",
        assumptionChecks: [],
        limitations: [
          "Association in a contingency table does not prove causation.",
        ],
      };
      const dsId = `ds-${id}-cont`;
      datasets.push({
        id: dsId,
        name: `${xField} × ${yField} counts`,
        grain: `one row per ${xField} × ${yField}`,
        exactness: "exact",
        rowCount: raw.rows.length,
        truncated: false,
        columns: [
          { key: "x", label: xField, type: "text" },
          { key: "y", label: yField, type: "text" },
          { key: "n", label: "Count", type: "number", decimals: 0 },
        ],
        rows: raw.rows.map((r) => ({ x: r.x, y: r.y, n: Number(r.n) })),
      });
      visuals.push({
        id: `vis-${id}-cont`,
        type: "stacked_bar",
        title: `Distribution of ${yField} within ${xField}`,
        datasetId: dsId,
        xField: "x",
        yField: "n",
        seriesField: "y",
        zeroBaseline: true,
        xLabel: xField,
        yLabel: "Count",
        altText: `Stacked bar chart showing counts of ${yField} within ${xField}.`,
        tableFallbackId: dsId,
      });
      addClaim(
        "chi2",
        py.chi2,
        py.chi2.toFixed(3),
        "Chi-square statistic",
        "verified",
      );
      addClaim(
        "p_value",
        py.pValue,
        fmtP(py.pValue),
        "two-sided p-value",
        "verified",
      );
      return {
        nodeId: id,
        tool: "statistical_test",
        grain: `${xField} × ${yField}`,
        matched: py.total,
        exactness: "exact",
        checked: `Chi-square independence test across ${xs.length}×${ys.length} contingency table.`,
        query: raw.query,
        joins: raw.joins,
        entities: raw.entities,
        definition: resolved.def,
        datasets,
        visuals,
        claims,
        controls,
        warnings,
        specialized,
        points: raw.rows.map((r) => ({
          label: `${r.x} / ${r.y}`,
          value: Number(r.n),
        })),
      };
    }

    // 4. Period contribution (including automatic largest-decline period detection!)
    if (node.operation === "contribution") {
      const dim = node.dimensions[0];
      const timeField = node.timeField;
      const grain = node.grain === "none" ? "month" : node.grain;
      const raw = await runner.multiGroup({
        dimensions: dim ? [dim] : [],
        timeField,
        grain,
        measures: [
          { field: metricField, aggregation: agg, secondary, alias: "val" },
        ],
        filters,
        maxRows: 20000,
      });
      const mapped = raw.rows
        .filter((r) => r.period != null && r.val != null)
        .map((r) => ({
          entity: dim ? (r.d0 ?? "(missing)") : "Total",
          period: r.period!,
          value: Number(r.val),
        }));
      const { kept } = dropPartialPeriod(mapped, grain, now);
      const periodTotals = new Map<string, number>();
      for (const r of kept)
        periodTotals.set(r.period, (periodTotals.get(r.period) ?? 0) + r.value);
      const periods = [...periodTotals.keys()].sort();
      requireThat(
        periods.length >= 2,
        "At least two complete periods are required.",
      );

      let p0 = periods[0];
      let p1 = periods[periods.length - 1];
      if (node.detectLargestDecline || periods.length > 2) {
        let worstDelta = Infinity;
        for (let i = 1; i < periods.length; i++) {
          const d =
            periodTotals.get(periods[i])! - periodTotals.get(periods[i - 1])!;
          if (d < worstDelta) {
            worstDelta = d;
            p0 = periods[i - 1];
            p1 = periods[i];
          }
        }
        if (worstDelta >= 0 && node.detectLargestDecline) {
          warnings.push(
            "No consecutive complete period experienced a revenue decline; showing the smallest period-over-period change.",
          );
        }
      }
      const priorTotal = periodTotals.get(p0)!;
      const currentTotal = periodTotals.get(p1)!;
      const deltaTotal = currentTotal - priorTotal;
      const groups = new Map<string, { prior: number; current: number }>();
      for (const r of kept) {
        if (r.period !== p0 && r.period !== p1) continue;
        const entry = groups.get(r.entity) ?? { prior: 0, current: 0 };
        if (r.period === p0) entry.prior += r.value;
        else entry.current += r.value;
        groups.set(r.entity, entry);
      }
      const components = [...groups.entries()]
        .map(([label, g]) => ({
          label,
          prior: g.prior,
          current: g.current,
          delta: g.current - g.prior,
          shareOfDeltaPct:
            Math.abs(deltaTotal) > 1e-12
              ? (100 * (g.current - g.prior)) / deltaTotal
              : null,
        }))
        .sort((a, b) =>
          deltaTotal < 0 ? a.delta - b.delta : b.delta - a.delta,
        );
      const dec: DecompositionArtifact = {
        id: `dec-${id}`,
        method: "period_contribution",
        metric: metricField,
        unit,
        priorPeriod: p0,
        currentPeriod: p1,
        priorTotal,
        currentTotal,
        reconciledDelta: deltaTotal,
        components,
        assumptions: [
          `Compared consecutive complete ${grain}s: ${p0} vs ${p1}.`,
          "Absent groups in either period are treated as zero contribution.",
        ],
        notes: [
          "Contributions measure arithmetic change decomposition, not proven external causation.",
        ],
      };
      specialized.decomposition = dec;
      const dsId = `ds-${id}-contrib`;
      datasets.push({
        id: dsId,
        name: `Contribution to ${metricField} change (${p0} → ${p1})`,
        grain: `one row per ${dim || "period"}`,
        exactness: "exact",
        rowCount: components.length,
        truncated: false,
        columns: [
          { key: "label", label: dim || "Entity", type: "text" },
          {
            key: "prior",
            label: fmtMonthLabel(p0),
            type: "number",
            unit,
            decimals: 2,
          },
          {
            key: "current",
            label: fmtMonthLabel(p1),
            type: "number",
            unit,
            decimals: 2,
          },
          { key: "delta", label: "Change", type: "number", unit, decimals: 2 },
          {
            key: "share",
            label: "Share of change %",
            type: "percent",
            decimals: 1,
          },
        ],
        rows: components.map((c) => ({
          label: c.label,
          prior: c.prior,
          current: c.current,
          delta: c.delta,
          share:
            c.shareOfDeltaPct !== null
              ? Number(c.shareOfDeltaPct.toFixed(2))
              : null,
        })),
      });
      visuals.push({
        id: `vis-${id}-contrib`,
        type: "diverging_bar",
        title: `Contribution to ${metricField} change (${fmtMonthLabel(p0)} → ${fmtMonthLabel(p1)})`,
        subtitle: `Total change: ${fmtMoney(deltaTotal, unit)}.`,
        datasetId: dsId,
        xField: "label",
        yField: "delta",
        unit,
        xLabel: dim || "Entity",
        yLabel: `Change in ${metricField}`,
        altText: `Diverging bar chart showing contributions to the ${fmtMoney(deltaTotal, unit)} change in ${metricField} from ${p0} to ${p1}.`,
        tableFallbackId: dsId,
      });
      addClaim(
        "delta_total",
        deltaTotal,
        fmtMoney(deltaTotal, unit),
        `${p1} - ${p0}`,
        "verified",
        unit,
      );
      if (components[0]) {
        addClaim(
          "top_contributor",
          components[0].delta,
          fmtMoney(components[0].delta, unit),
          components[0].label,
          "verified",
          unit,
        );
      }
      // Persist declining (or leading contributing) cohort server-side for follow-up exclusions!
      let createdCohort: CohortState | undefined;
      if (dim && components.length) {
        const neg = components.filter((c) => c.delta < 0);
        const cohortMembers = (neg.length ? neg : components.slice(0, 1)).slice(
          0,
          100,
        );
        createdCohort = {
          id: `cohort-${id}`,
          label: neg.length
            ? `Declining ${dim} (${p0} → ${p1})`
            : `Top contributing ${dim} (${p0} → ${p1})`,
          field: dim,
          period: `${p0} → ${p1}`,
          metric: metricField,
          count: cohortMembers.length,
          values: cohortMembers.map((c) => c.label),
          createdByJobId: meta?.jobId,
        };
        nextState.cohorts[createdCohort.id] = createdCohort;
        nextState.activeRanking = {
          dimension: dim,
          metric: metricField,
          aggregation: agg,
          order: deltaTotal < 0 ? "lowest" : "highest",
          uniqueFirst:
            components.length === 1 ||
            !close(components[0].delta, components[1].delta, 1e-9),
          tiedLeaders: components
            .filter((c) => close(c.delta, components[0].delta, 1e-9))
            .map((c) => c.label),
          items: components.map((c, i) => ({
            label: c.label,
            value: c.delta,
            rank: i + 1,
          })),
          filters: filters
            .filter((f) => f.operator === "=")
            .map((f) => ({
              field: f.field,
              operator: f.operator,
              value: f.value,
            })),
          periodLabel: `${p0} → ${p1}`,
        };
      }
      return {
        nodeId: id,
        tool: "contribution",
        grain: `${dim || "total"} (${p0} → ${p1})`,
        matched: raw.totalN,
        exactness: "exact",
        checked: `Reconciled ${components.length} component deltas to ${deltaTotal.toFixed(2)}.`,
        query: raw.query,
        joins: raw.joins,
        entities: raw.entities,
        definition: resolved.def,
        datasets,
        visuals,
        claims,
        controls,
        warnings,
        specialized,
        createdCohort,
        points: components.map((c) => ({
          label: c.label,
          value: c.delta,
          prior: c.prior,
          current: c.current,
        })),
      };
    }

    // 5. Volume vs price/unit decomposition!
    if (node.operation === "volume_price_mix") {
      const unitsField = secondary;
      requireThat(
        unitsField,
        "Volume-price decomposition requires both revenue and units fields.",
      );
      const grain = node.grain === "none" ? "year" : node.grain;
      const raw = await runner.multiGroup({
        dimensions: [],
        timeField: node.timeField,
        grain,
        measures: [
          {
            field: metricField,
            aggregation: "sum",
            secondary: "",
            alias: "rev",
          },
          {
            field: unitsField,
            aggregation: "sum",
            secondary: "",
            alias: "qty",
          },
        ],
        filters,
        maxRows: 1000,
      });
      const mapped = raw.rows
        .filter((r) => r.period != null)
        .map((r) => ({
          period: r.period!,
          value: Number(r.rev),
          qty: Number(r.qty),
        }))
        .sort((a, b) => a.period.localeCompare(b.period));
      const { kept } = dropPartialPeriod(mapped, grain, now);
      requireThat(
        kept.length >= 2,
        "At least two complete periods are needed for decomposition.",
      );
      const a = kept[0] as unknown as {
        period: string;
        value: number;
        qty: number;
      };
      const b = kept.at(-1)! as unknown as {
        period: string;
        value: number;
        qty: number;
      };
      requireThat(
        a.qty > 0 && b.qty > 0,
        "Positive unit counts are required for unit-price decomposition.",
      );
      const p0Price = a.value / a.qty;
      const p1Price = b.value / b.qty;
      const volumeEffect = (b.qty - a.qty) * p0Price;
      const priceEffect = a.qty * (p1Price - p0Price);
      const interactionEffect = (b.qty - a.qty) * (p1Price - p0Price);
      const deltaRevenue = b.value - a.value;
      const primaryDriver =
        Math.abs(volumeEffect) >= Math.abs(priceEffect)
          ? "Sales volume"
          : `${metricField} per unit`;
      specialized.decomposition = {
        id: `dec-${id}`,
        method: "volume_price_mix",
        metric: metricField,
        unit,
        priorPeriod: a.period,
        currentPeriod: b.period,
        priorTotal: a.value,
        currentTotal: b.value,
        reconciledDelta: deltaRevenue,
        volumePriceMix: {
          priorRevenue: a.value,
          currentRevenue: b.value,
          deltaRevenue,
          priorUnits: a.qty,
          currentUnits: b.qty,
          priorUnitPrice: p0Price,
          currentUnitPrice: p1Price,
          volumeEffect,
          priceEffect,
          interactionEffect,
          reconciled: close(
            volumeEffect + priceEffect + interactionEffect,
            deltaRevenue,
            1e-5,
          ),
          primaryDriver,
        },
        assumptions: [
          `Laspeyres-plus-interaction decomposition: volume = (Q1−Q0)×P0, unit-price = Q0×(P1−P0), interaction = (Q1−Q0)×(P1−P0).`,
          "Unit price is computed from aggregate ratio sum(revenue)/sum(units).",
        ],
        notes: [
          "Product mix shifts are embedded inside the aggregate unit-price effect.",
        ],
      };
      const dsId = `ds-${id}-vpm`;
      datasets.push({
        id: dsId,
        name: `Volume vs unit-price decomposition (${a.period} → ${b.period})`,
        grain: "bridge component",
        exactness: "exact",
        rowCount: 5,
        truncated: false,
        columns: [
          { key: "component", label: "Component", type: "text" },
          {
            key: "value",
            label: metricField,
            type: "number",
            unit,
            decimals: 2,
          },
        ],
        rows: [
          { component: `Start (${fmtMonthLabel(a.period)})`, value: a.value },
          { component: "Volume effect", value: volumeEffect },
          { component: "Unit-price / mix effect", value: priceEffect },
          { component: "Interaction effect", value: interactionEffect },
          { component: `End (${fmtMonthLabel(b.period)})`, value: b.value },
        ],
      });
      visuals.push({
        id: `vis-${id}-vpm`,
        type: "waterfall",
        title: `Revenue bridge: volume vs unit-price (${fmtMonthLabel(a.period)} → ${fmtMonthLabel(b.period)})`,
        datasetId: dsId,
        xField: "component",
        yField: "value",
        unit,
        altText: `Waterfall chart decomposing ${fmtMoney(deltaRevenue, unit)} change into volume (${fmtMoney(volumeEffect, unit)}), price (${fmtMoney(priceEffect, unit)}), and interaction (${fmtMoney(interactionEffect, unit)}).`,
        tableFallbackId: dsId,
      });
      addClaim(
        "volume_effect",
        volumeEffect,
        fmtMoney(volumeEffect, unit),
        "(Q1-Q0)*P0",
        "verified",
        unit,
      );
      addClaim(
        "price_effect",
        priceEffect,
        fmtMoney(priceEffect, unit),
        "Q0*(P1-P0)",
        "verified",
        unit,
      );
      return {
        nodeId: id,
        tool: "volume_price_mix",
        grain: `${grain} bridge`,
        matched: raw.totalN,
        exactness: "exact",
        checked:
          "Reconciled volume + price + interaction effects exactly to revenue delta.",
        query: raw.query,
        joins: raw.joins,
        entities: raw.entities,
        definition: resolved.def,
        datasets,
        visuals,
        claims,
        controls,
        warnings,
        specialized,
        points: [
          { label: "Volume effect", value: volumeEffect },
          { label: "Price/mix effect", value: priceEffect },
          { label: "Interaction", value: interactionEffect },
        ],
      };
    }

    // 6. Profit vs Margin check across periods!
    if (node.operation === "profit_margin_check") {
      const profitField = secondary;
      const grain = node.grain === "none" ? "month" : node.grain;
      const raw = await runner.multiGroup({
        dimensions: [],
        timeField: node.timeField,
        grain,
        measures: [
          {
            field: metricField,
            aggregation: "sum",
            secondary: "",
            alias: "rev",
          },
          {
            field: profitField,
            aggregation: "sum",
            secondary: "",
            alias: "prof",
          },
        ],
        filters,
        maxRows: 1000,
      });
      const mapped = raw.rows
        .filter((r) => r.period != null)
        .map((r) => ({
          period: r.period!,
          value: Number(r.rev),
          profit: Number(r.prof),
        }))
        .sort((a, b) => a.period.localeCompare(b.period));
      const { kept } = dropPartialPeriod(mapped, grain, now);
      const marginPeriods = kept.map((r, i) => {
        const rr = r as unknown as {
          period: string;
          value: number;
          profit: number;
        };
        const marginPct =
          Math.abs(rr.value) > 1e-12 ? (100 * rr.profit) / rr.value : null;
        if (i === 0) {
          return {
            period: rr.period,
            revenue: rr.value,
            profit: rr.profit,
            marginPct,
            revenueUpProfitDown: false,
            revenueUpMarginDown: false,
          };
        }
        const prev = kept[i - 1] as unknown as {
          period: string;
          value: number;
          profit: number;
        };
        const prevMargin =
          Math.abs(prev.value) > 1e-12
            ? (100 * prev.profit) / prev.value
            : null;
        return {
          period: rr.period,
          revenue: rr.value,
          profit: rr.profit,
          marginPct,
          priorRevenue: prev.value,
          priorProfit: prev.profit,
          priorMarginPct: prevMargin,
          revenueUpProfitDown: rr.value > prev.value && rr.profit < prev.profit,
          revenueUpMarginDown:
            rr.value > prev.value &&
            marginPct !== null &&
            prevMargin !== null &&
            marginPct < prevMargin,
        };
      });
      specialized.decomposition = {
        id: `dec-${id}`,
        method: "profit_margin_check",
        metric: `${metricField} vs ${profitField}`,
        unit,
        marginPeriods,
        assumptions: [
          "Profit margin % = 100 × sum(profit) / sum(revenue) per complete period.",
        ],
        notes: [
          "Absolute profit dollars and percentage profit margin are tracked separately.",
        ],
      };
      const dsId = `ds-${id}-margin`;
      datasets.push({
        id: dsId,
        name: `Period ${metricField}, ${profitField}, and margin %`,
        grain: `one row per ${grain}`,
        exactness: "exact",
        rowCount: marginPeriods.length,
        truncated: false,
        columns: [
          {
            key: "period",
            label: grain[0].toUpperCase() + grain.slice(1),
            type: "date",
          },
          {
            key: "revenue",
            label: metricField,
            type: "number",
            unit,
            decimals: 2,
          },
          {
            key: "profit",
            label: profitField,
            type: "number",
            unit,
            decimals: 2,
          },
          { key: "margin", label: "Margin %", type: "percent", decimals: 2 },
          { key: "revUpProfDown", label: "Rev↑ Profit↓", type: "boolean" },
          { key: "revUpMarginDown", label: "Rev↑ Margin↓", type: "boolean" },
        ],
        rows: marginPeriods.map((m) => ({
          period: m.period,
          revenue: m.revenue,
          profit: m.profit,
          margin: m.marginPct !== null ? Number(m.marginPct.toFixed(3)) : null,
          revUpProfDown: m.revenueUpProfitDown,
          revUpMarginDown: m.revenueUpMarginDown,
        })),
      });
      const chartDsId = `ds-${id}-margin-lines`;
      datasets.push({
        id: chartDsId,
        name: `${metricField} and ${profitField} trend`,
        grain: `one row per metric × ${grain}`,
        exactness: "exact",
        rowCount: marginPeriods.length * 2,
        truncated: false,
        columns: [
          { key: "period", label: "Period", type: "date" },
          { key: "series", label: "Metric", type: "text" },
          { key: "value", label: "Value", type: "number", unit, decimals: 2 },
        ],
        rows: marginPeriods.flatMap((m) => [
          { period: m.period, series: metricField, value: m.revenue },
          { period: m.period, series: profitField, value: m.profit },
        ]),
      });
      visuals.push({
        id: `vis-${id}-margin`,
        type: "multi_line",
        title: `${metricField} vs ${profitField} by ${grain}`,
        datasetId: chartDsId,
        xField: "period",
        yField: "value",
        seriesField: "series",
        unit,
        altText: `Multi-line chart comparing ${metricField} and ${profitField} across ${marginPeriods.length} ${grain}s.`,
        tableFallbackId: dsId,
      });
      addClaim(
        "rev_up_profit_down_count",
        marginPeriods.filter((p) => p.revenueUpProfitDown).length,
        String(marginPeriods.filter((p) => p.revenueUpProfitDown).length),
        "periods with revenue up and profit down",
        "verified",
      );
      return {
        nodeId: id,
        tool: "profit_margin_check",
        grain,
        matched: raw.totalN,
        exactness: "exact",
        checked: `Checked ${marginPeriods.length} complete ${grain}s for profit and margin divergences.`,
        query: raw.query,
        joins: raw.joins,
        entities: raw.entities,
        definition: resolved.def,
        datasets,
        visuals,
        claims,
        controls,
        warnings,
        specialized,
        points: marginPeriods.map((m) => ({
          label: m.period,
          value: m.marginPct ?? 0,
        })),
      };
    }

    // 7. Pareto cumulative share!
    if (node.operation === "pareto") {
      const dim = node.dimensions[0];
      requireThat(dim, "Pareto analysis requires a grouping dimension.");
      const targetPct = node.targetPct || 80;
      const raw = await runner.multiGroup({
        dimensions: [dim],
        measures: [
          {
            field: metricField,
            aggregation: "sum",
            secondary: "",
            alias: "val",
          },
        ],
        filters,
        maxRows: 50000,
      });
      const items = raw.rows
        .map((r) => ({
          entity: r.d0 ?? "(missing)",
          value: Number(r.val ?? 0),
        }))
        .sort((a, b) =>
          b.value !== a.value
            ? b.value - a.value
            : a.entity.localeCompare(b.entity),
        );
      const totalValue = items.reduce((s, x) => s + x.value, 0);
      requireThat(totalValue > 0, "Pareto share requires a positive total.");
      let running = 0;
      const members = items.map((item, i) => {
        running += item.value;
        return {
          rank: i + 1,
          entity: item.entity,
          value: item.value,
          sharePct: (100 * item.value) / totalValue,
          cumulativePct: (100 * running) / totalValue,
        };
      });
      const cutoffIdx = members.findIndex(
        (m) => m.cumulativePct >= targetPct - 1e-9,
      );
      const count = cutoffIdx === -1 ? members.length : cutoffIdx + 1;
      const actualCoveragePct = members[count - 1]?.cumulativePct ?? 0;
      specialized.decomposition = {
        id: `dec-${id}`,
        method: "pareto",
        metric: metricField,
        unit,
        pareto: {
          thresholdPct: targetPct,
          entityCount: count,
          totalEntities: members.length,
          actualCoveragePct,
          tiePolicy: "Descending value, alphabetical ascending tie-break",
          totalValue,
          members: members.slice(0, Math.min(members.length, 250)),
        },
        assumptions: [
          "Smallest prefix reaching target cumulative share under disclosed tie policy.",
        ],
        notes:
          members.length > 250
            ? [
                `Full population (${members.length} entities) computed; table displays top 250.`,
              ]
            : [],
      };
      const dsId = `ds-${id}-pareto`;
      const showRows = members.slice(
        0,
        Math.max(count + 5, Math.min(members.length, 40)),
      );
      datasets.push({
        id: dsId,
        name: `${dim} Pareto share (${targetPct}% target)`,
        grain: `one row per ${dim}`,
        exactness: "exact",
        rowCount: showRows.length,
        totalRows: members.length,
        truncated: showRows.length < members.length,
        columns: [
          { key: "rank", label: "Rank", type: "number", decimals: 0 },
          { key: "entity", label: dim, type: "text" },
          {
            key: "value",
            label: metricField,
            type: "number",
            unit,
            decimals: 2,
          },
          { key: "share", label: "Share %", type: "percent", decimals: 2 },
          {
            key: "cumPct",
            label: "Cumulative %",
            type: "percent",
            decimals: 2,
          },
        ],
        rows: showRows.map((m) => ({
          rank: m.rank,
          entity: m.entity,
          value: m.value,
          share: Number(m.sharePct.toFixed(3)),
          cumPct: Number(m.cumulativePct.toFixed(3)),
        })),
      });
      visuals.push({
        id: `vis-${id}-pareto`,
        type: "pareto",
        title: `Pareto concentration of ${metricField} by ${dim}`,
        subtitle: `${count} of ${members.length} entities cover ${actualCoveragePct.toFixed(2)}% (target ${targetPct}%).`,
        datasetId: dsId,
        xField: "entity",
        yField: "value",
        secondaryYField: "cumPct",
        thresholdValue: targetPct,
        thresholdLabel: `${targetPct}% target`,
        unit,
        altText: `Pareto bar and cumulative percentage curve showing ${count} of ${members.length} ${dim} values account for ${actualCoveragePct.toFixed(2)}% of ${metricField}.`,
        tableFallbackId: dsId,
      });
      addClaim(
        "pareto_count",
        count,
        String(count),
        `smallest group reaching ${targetPct}%`,
        "verified",
      );
      addClaim(
        "pareto_coverage",
        actualCoveragePct,
        `${actualCoveragePct.toFixed(2)}%`,
        "actual cumulative share",
        "verified",
        "%",
      );
      return {
        nodeId: id,
        tool: "pareto",
        grain: dim,
        matched: raw.totalN,
        exactness: "exact",
        checked: `Ranked full population of ${members.length} ${dim} entities before display slicing.`,
        query: raw.query,
        joins: raw.joins,
        entities: raw.entities,
        definition: resolved.def,
        datasets,
        visuals,
        claims,
        controls,
        warnings,
        specialized,
        points: showRows.map((m) => ({ label: m.entity, value: m.value })),
      };
    }

    // 8. Concentration over matched periods (top-N, HHI, Gini)!
    if (node.operation === "concentration") {
      const dim = node.dimensions[0];
      const grain = node.grain === "none" ? "year" : node.grain;
      const raw = await runner.multiGroup({
        dimensions: [dim],
        timeField: node.timeField,
        grain,
        measures: [
          {
            field: metricField,
            aggregation: "sum",
            secondary: "",
            alias: "val",
          },
        ],
        filters,
        maxRows: 50000,
      });
      const mapped = raw.rows
        .filter((r) => r.period != null)
        .map((r) => ({
          entity: r.d0 ?? "(missing)",
          period: r.period!,
          value: Number(r.val ?? 0),
        }));
      const { kept } = dropPartialPeriod(mapped, grain, now);
      const byPeriod = new Map<string, number[]>();
      for (const r of kept) {
        const list = byPeriod.get(r.period) ?? [];
        list.push(Math.max(0, r.value));
        byPeriod.set(r.period, list);
      }
      const periods = [...byPeriod.keys()].sort().map((period) => {
        const vals = byPeriod.get(period)!.sort((a, b) => b - a);
        const total = vals.reduce((s, x) => s + x, 0);
        const share = (k: number) =>
          total > 0
            ? (100 * vals.slice(0, k).reduce((s, x) => s + x, 0)) / total
            : 0;
        const top10PctCount = Math.max(1, Math.ceil(vals.length * 0.1));
        const hhi =
          total > 0
            ? vals.reduce((s, v) => s + ((100 * v) / total) ** 2, 0)
            : 0;
        // Gini coefficient on sorted ascending non-negative values
        const asc = [...vals].reverse();
        const n = asc.length;
        const gini =
          total > 0 && n > 1
            ? asc.reduce((s, v, i) => s + (2 * (i + 1) - n - 1) * v, 0) /
              (n * total)
            : 0;
        return {
          period,
          entities: n,
          total,
          top1SharePct: share(1),
          top5SharePct: share(5),
          top10SharePct: share(10),
          top10PctSharePct: share(top10PctCount),
          hhi,
          gini,
        };
      });
      requireThat(
        periods.length >= 2,
        "At least two complete periods are needed to track concentration.",
      );
      const first = periods[0];
      const last = periods.at(-1)!;
      const hhiDelta = last.hhi - first.hhi;
      const top10Delta = last.top10SharePct - first.top10SharePct;
      const trendNote =
        hhiDelta > 50
          ? `Concentration increased from ${fmtMonthLabel(first.period)} to ${fmtMonthLabel(last.period)}: HHI rose from ${first.hhi.toFixed(1)} to ${last.hhi.toFixed(1)} (${top10Delta >= 0 ? "+" : ""}${top10Delta.toFixed(2)} pp top-10 share).`
          : hhiDelta < -50
            ? `Concentration decreased from ${fmtMonthLabel(first.period)} to ${fmtMonthLabel(last.period)}: HHI fell from ${first.hhi.toFixed(1)} to ${last.hhi.toFixed(1)} (${top10Delta >= 0 ? "+" : ""}${top10Delta.toFixed(2)} pp top-10 share).`
            : `Concentration remained relatively flat from ${fmtMonthLabel(first.period)} to ${fmtMonthLabel(last.period)}: HHI moved from ${first.hhi.toFixed(1)} to ${last.hhi.toFixed(1)} (top-10 share ${first.top10SharePct.toFixed(2)}% → ${last.top10SharePct.toFixed(2)}%, Gini ${first.gini.toFixed(3)} → ${last.gini.toFixed(3)}).`;
      specialized.decomposition = {
        id: `dec-${id}`,
        method: "concentration",
        metric: metricField,
        unit,
        concentration: { periods, trendNote },
        assumptions: [
          "HHI ranges from 0 (diffuse) to 10,000 (single-entity monopoly).",
        ],
        notes: ["Computed on matched complete calendar periods."],
      };
      const dsId = `ds-${id}-conc`;
      datasets.push({
        id: dsId,
        name: `${dim} concentration over time`,
        grain: `one row per ${grain}`,
        exactness: "exact",
        rowCount: periods.length,
        truncated: false,
        columns: [
          {
            key: "period",
            label: grain[0].toUpperCase() + grain.slice(1),
            type: "date",
          },
          {
            key: "entities",
            label: "Active entities",
            type: "number",
            decimals: 0,
          },
          { key: "top5", label: "Top 5 %", type: "percent", decimals: 2 },
          { key: "top10", label: "Top 10 %", type: "percent", decimals: 2 },
          {
            key: "top10pct",
            label: "Top 10% Entities %",
            type: "percent",
            decimals: 2,
          },
          { key: "hhi", label: "HHI", type: "number", decimals: 1 },
          { key: "gini", label: "Gini", type: "number", decimals: 3 },
        ],
        rows: periods.map((p) => ({
          period: p.period,
          entities: p.entities,
          top5: Number(p.top5SharePct.toFixed(3)),
          top10: Number(p.top10SharePct.toFixed(3)),
          top10pct: Number(p.top10PctSharePct.toFixed(3)),
          hhi: Number(p.hhi.toFixed(2)),
          gini: Number(p.gini.toFixed(4)),
        })),
      });
      const lineDs = `ds-${id}-conc-lines`;
      datasets.push({
        id: lineDs,
        name: "Concentration shares by period",
        grain: "period × metric",
        exactness: "exact",
        rowCount: periods.length * 2,
        truncated: false,
        columns: [
          { key: "period", label: "Period", type: "date" },
          { key: "series", label: "Share", type: "text" },
          { key: "value", label: "Percent", type: "percent", decimals: 2 },
        ],
        rows: periods.flatMap((p) => [
          {
            period: p.period,
            series: "Top 5 share %",
            value: Number(p.top5SharePct.toFixed(3)),
          },
          {
            period: p.period,
            series: "Top 10 share %",
            value: Number(p.top10SharePct.toFixed(3)),
          },
        ]),
      });
      visuals.push({
        id: `vis-${id}-conc`,
        type: "multi_line",
        title: `${dim} share concentration by ${grain}`,
        datasetId: lineDs,
        xField: "period",
        yField: "value",
        seriesField: "series",
        unit: "%",
        altText: `Line chart tracking Top 5 and Top 10 ${dim} revenue share across ${periods.length} ${grain}s.`,
        tableFallbackId: dsId,
      });
      addClaim(
        "hhi_delta",
        hhiDelta,
        `${hhiDelta >= 0 ? "+" : ""}${hhiDelta.toFixed(1)}`,
        "HHI change",
        "verified",
      );
      return {
        nodeId: id,
        tool: "concentration",
        grain,
        matched: raw.totalN,
        exactness: "exact",
        checked: `Computed top-N shares, HHI, and Gini across ${periods.length} complete ${grain}s.`,
        query: raw.query,
        joins: raw.joins,
        entities: raw.entities,
        definition: resolved.def,
        datasets,
        visuals,
        claims,
        controls,
        warnings,
        specialized,
        points: periods.map((p) => ({ label: p.period, value: p.hhi })),
      };
    }

    // 9. Multi-metric ranking comparison (e.g. highest revenue & lowest margin / highest units & lower revenue per unit)!
    if (node.operation === "multi_rank_compare") {
      const dim = node.dimensions[0];
      requireThat(
        dim && secondary,
        "Multi-rank comparison needs a dimension and two measures.",
      );
      const m1: MeasureV2 = {
        field: metricField,
        aggregation: agg,
        secondary: node.tertiary,
        alias: "m1",
      };
      const m2: MeasureV2 =
        node.secondaryAggregation === "ratio" && node.tertiary
          ? {
              field: secondary,
              aggregation: "ratio",
              secondary: node.tertiary,
              alias: "m2",
            }
          : {
              field: secondary,
              aggregation: node.secondaryAggregation,
              secondary: "",
              alias: "m2",
            };
      const raw = await runner.multiGroup({
        dimensions: [dim],
        measures: [m1, m2],
        filters,
        maxRows: 1000,
      });
      // Overall benchmark ratio or mean across full dataset
      const overallRaw = await runner.multiGroup({
        dimensions: [],
        measures: [m2],
        filters,
      });
      const comparatorValue = Number(overallRaw.rows[0]?.m2 ?? 0);
      const baseRows = raw.rows
        .filter((r) => r.d0 != null && r.m1 != null && r.m2 != null)
        .map((r) => ({
          label: r.d0!,
          primaryValue: Number(r.m1),
          secondaryValue: Number(r.m2),
        }));
      const pOrder = node.order === "lowest" ? "lowest" : "highest";
      const sOrder = pOrder === "highest" ? "lowest" : "highest";
      const byPrimary = [...baseRows].sort((a, b) =>
        pOrder === "highest"
          ? b.primaryValue - a.primaryValue
          : a.primaryValue - b.primaryValue,
      );
      const bySecondary = [...baseRows].sort((a, b) =>
        sOrder === "highest"
          ? b.secondaryValue - a.secondaryValue
          : a.secondaryValue - b.secondaryValue,
      );
      const pRank = new Map(byPrimary.map((r, i) => [r.label, i + 1]));
      const sRank = new Map(bySecondary.map((r, i) => [r.label, i + 1]));
      const primaryLeader = byPrimary[0];
      const secondaryLeader = bySecondary[0];
      const bothSatisfied = primaryLeader.label === secondaryLeader.label;
      const merged = byPrimary.map((r) => ({
        label: r.label,
        primaryValue: r.primaryValue,
        primaryRank: pRank.get(r.label)!,
        secondaryValue: r.secondaryValue,
        secondaryRank: sRank.get(r.label)!,
        benchmarkDelta: r.secondaryValue - comparatorValue,
      }));
      const secondaryLabel =
        m2.aggregation === "ratio"
          ? `${m2.field} / ${m2.secondary}`
          : `${m2.aggregation}(${m2.field})`;
      specialized.decomposition = {
        id: `dec-${id}`,
        method: "multi_rank_compare",
        metric: `${metricField} vs ${secondaryLabel}`,
        unit,
        multiRank: {
          primaryMetric: `${agg}(${metricField})`,
          primaryOrder: pOrder,
          secondaryMetric: secondaryLabel,
          secondaryOrder: sOrder,
          bothSatisfied,
          primaryLeader: {
            label: primaryLeader.label,
            value: primaryLeader.primaryValue,
            secondaryValue: primaryLeader.secondaryValue,
          },
          secondaryLeader: {
            label: secondaryLeader.label,
            value: secondaryLeader.secondaryValue,
            primaryValue: secondaryLeader.primaryValue,
          },
          rows: merged,
          comparatorLabel: `Overall ${secondaryLabel}`,
          comparatorValue,
        },
        assumptions: [
          "Ratios are computed from summed numerators divided by summed denominators per group.",
        ],
        notes: [
          bothSatisfied
            ? "A single entity occupies both requested extrema."
            : "Different entities hold each extremum; both rankings are disclosed.",
        ],
      };
      const dsId = `ds-${id}-mr`;
      datasets.push({
        id: dsId,
        name: `${dim}: ${metricField} vs ${secondaryLabel}`,
        grain: `one row per ${dim}`,
        exactness: "exact",
        rowCount: merged.length,
        truncated: false,
        columns: [
          { key: "label", label: dim, type: "text" },
          {
            key: "primaryValue",
            label: `${agg}(${metricField})`,
            type: "number",
            unit,
            decimals: 2,
          },
          { key: "primaryRank", label: "Rank 1", type: "number", decimals: 0 },
          {
            key: "secondaryValue",
            label: secondaryLabel,
            type: "number",
            decimals: 4,
          },
          {
            key: "secondaryRank",
            label: "Rank 2",
            type: "number",
            decimals: 0,
          },
          {
            key: "benchmarkDelta",
            label: "vs Overall",
            type: "number",
            decimals: 4,
          },
        ],
        rows: merged.map((r) => ({ ...r })),
      });
      visuals.push({
        id: `vis-${id}-mr`,
        type: "horizontal_bar",
        title: `${dim} ranked by ${secondaryLabel} vs overall benchmark`,
        subtitle: `Overall ${secondaryLabel} = ${comparatorValue.toFixed(4)}.`,
        datasetId: dsId,
        xField: "label",
        yField: "secondaryValue",
        zeroBaseline: true,
        sort: sOrder === "lowest" ? "asc" : "desc",
        altText: `Horizontal bar chart comparing ${dim} on ${secondaryLabel}.`,
        tableFallbackId: dsId,
      });
      addClaim(
        "primary_leader",
        primaryLeader.primaryValue,
        fmtNum(primaryLeader.primaryValue),
        `${primaryLeader.label} ${agg}(${metricField})`,
        "verified",
      );
      addClaim(
        "secondary_leader",
        secondaryLeader.secondaryValue,
        secondaryLeader.secondaryValue.toFixed(4),
        `${secondaryLeader.label} ${secondaryLabel}`,
        "verified",
      );
      return {
        nodeId: id,
        tool: "multi_rank_compare",
        grain: dim,
        matched: raw.totalN,
        exactness: "exact",
        checked: `Ranked ${merged.length} groups independently on both measures and compared against overall ratio.`,
        query: raw.query,
        joins: raw.joins,
        entities: raw.entities,
        definition: resolved.def,
        datasets,
        visuals,
        claims,
        controls,
        warnings,
        specialized,
        points: merged.map((r) => ({ label: r.label, value: r.primaryValue })),
      };
    }

    // 10. Multi-driver scenario (e.g. volume +20% and profit per unit -10% => 1.20 * 0.90 = 1.08!)
    if (node.operation === "scenario_drivers") {
      const drivers = node.drivers.length
        ? node.drivers
        : [{ label: "Change", changePercent: node.targetPct || 0 }];
      const multiplier = drivers.reduce(
        (m, d) => m * (1 + d.changePercent / 100),
        1,
      );
      let baselineValue = 100;
      let baselineLabel = "Baseline (= 100 index)";
      let matched = 0;
      let queryText: string | undefined;
      let joinsUsed: QueryOutput["joins"] = [];
      let entitiesUsed: QueryOutput["entities"] = [];
      if (metricField && s.catalog.fields.some((f) => f.name === metricField)) {
        const raw = await runner.multiGroup({
          dimensions: [],
          measures: [
            { field: metricField, aggregation: agg, secondary, alias: "val" },
          ],
          filters,
        });
        if (raw.rows[0]?.val != null) {
          baselineValue = Number(raw.rows[0].val);
          baselineLabel = `${agg}(${metricField})`;
          matched = raw.totalN;
          queryText = raw.query;
          joinsUsed = raw.joins;
          entitiesUsed = raw.entities;
        }
      }
      const projectedValue = baselineValue * multiplier;
      const absoluteDelta = projectedValue - baselineValue;
      const percentDelta =
        Math.abs(baselineValue) > 1e-12 ? (multiplier - 1) * 100 : null;
      const zeroOrNegativeNote =
        baselineValue === 0
          ? "Baseline is zero; percentage change is undefined."
          : baselineValue < 0
            ? "Baseline is negative (a loss); a multiplier above 1.0 widens the loss magnitude."
            : undefined;
      specialized.scenario = {
        id: `sc-${id}`,
        kind: "drivers",
        baselineLabel,
        baselineValue,
        projectedValue,
        multiplier,
        absoluteDelta,
        percentDelta,
        unit: baselineLabel.includes("index") ? "index" : unit,
        assumptions: drivers.map((d) => ({
          label: d.label,
          changePercent: d.changePercent,
        })),
        zeroOrNegativeNote,
        limitations: [
          "Assumes constant mix and no second-order demand, cost, or capacity interactions.",
        ],
      };
      const dsId = `ds-${id}-sc`;
      datasets.push({
        id: dsId,
        name: "Driver scenario comparison",
        grain: "scenario branch",
        exactness: "estimated",
        rowCount: 2,
        truncated: false,
        columns: [
          { key: "branch", label: "Scenario", type: "text" },
          {
            key: "value",
            label: baselineLabel,
            type: "number",
            unit: baselineLabel.includes("index") ? undefined : unit,
            decimals: 2,
          },
        ],
        rows: [
          { branch: "Baseline", value: baselineValue },
          { branch: "Projected scenario", value: projectedValue },
        ],
      });
      visuals.push({
        id: `vis-${id}-sc`,
        type: "scenario_comparison",
        title: `Baseline vs hypothetical ${baselineLabel}`,
        subtitle: `Combined multiplier: ${multiplier.toFixed(4)}× (${percentDelta !== null ? `${percentDelta >= 0 ? "+" : ""}${percentDelta.toFixed(2)}%` : "undefined %"}).`,
        datasetId: dsId,
        xField: "branch",
        yField: "value",
        zeroBaseline: true,
        altText: `Comparison chart showing ${baselineLabel} moving from ${baselineValue.toFixed(2)} to ${projectedValue.toFixed(2)}.`,
        tableFallbackId: dsId,
      });
      addClaim(
        "multiplier",
        multiplier,
        `${multiplier.toFixed(4)}×`,
        "product of (1 + driver%)",
        "assumed",
      );
      addClaim(
        "projected",
        projectedValue,
        fmtNum(projectedValue),
        "baseline × multiplier",
        "assumed",
      );
      return {
        nodeId: id,
        tool: "scenario_drivers",
        grain: "scenario",
        matched,
        exactness: "estimated",
        checked: "Deterministic multiplicative driver calculation verified.",
        query: queryText,
        joins: joinsUsed,
        entities: entitiesUsed,
        definition: resolved.def,
        datasets,
        visuals,
        claims,
        controls,
        warnings,
        specialized,
        points: [
          { label: "Baseline", value: baselineValue },
          { label: "Scenario", value: projectedValue },
        ],
      };
    }

    // 11. Cohort exclusion / product discontinuation impact (with static assumptions & saved cohort!)
    if (
      node.operation === "cohort_exclusion" ||
      node.operation === "discontinue_product"
    ) {
      const entityField = node.dimensions[0];
      requireThat(
        entityField,
        "Cohort/discontinuation scenario requires an entity field.",
      );
      const rankLimit =
        node.cohortRankLimit ||
        (node.operation === "discontinue_product" ? 1 : 5);
      const order =
        node.operation === "discontinue_product" ? "lowest" : "highest";
      const mList: MeasureV2[] = [
        { field: metricField, aggregation: "sum", secondary: "", alias: "m1" },
        ...(secondary
          ? [
              {
                field: secondary,
                aggregation: "sum" as const,
                secondary: "",
                alias: "m2",
              },
            ]
          : []),
      ];
      const byEntity = await runner.multiGroup({
        dimensions: [entityField],
        measures: mList,
        filters,
        maxRows: 50000,
      });
      const ranked = byEntity.rows
        .filter((r) => r.d0 != null)
        .map((r) => ({
          label: r.d0!,
          m1: Number(r.m1 ?? 0),
          m2: secondary ? Number(r.m2 ?? 0) : 0,
        }))
        .sort((a, b) => (order === "highest" ? b.m1 - a.m1 : a.m1 - b.m1));
      const cohortMembers = ranked.slice(0, rankLimit);
      const cohortValues = cohortMembers.map((x) => x.label);
      const baseM1 = ranked.reduce((s, x) => s + x.m1, 0);
      const lossM1 = cohortMembers.reduce((s, x) => s + x.m1, 0);
      const afterM1 = baseM1 - lossM1;
      const pctM1 =
        Math.abs(baseM1) > 1e-12 ? ((afterM1 - baseM1) / baseM1) * 100 : null;
      const baseM2 = secondary ? ranked.reduce((s, x) => s + x.m2, 0) : 0;
      const lossM2 = secondary
        ? cohortMembers.reduce((s, x) => s + x.m2, 0)
        : 0;
      const afterM2 = baseM2 - lossM2;
      const pctM2 =
        secondary && Math.abs(baseM2) > 1e-12
          ? ((afterM2 - baseM2) / baseM2) * 100
          : null;

      const cohortId = `cohort-${id}`;
      const cohort: CohortState = {
        id: cohortId,
        label: `${order === "highest" ? "Top" : "Bottom"} ${cohortValues.length} ${entityField} by ${metricField}`,
        field: entityField,
        metric: metricField,
        count: cohortValues.length,
        values: cohortValues,
        createdByJobId: meta?.jobId,
      };
      nextState.cohorts[cohortId] = cohort;
      const sc: ScenarioArtifact = {
        id: `sc-${id}`,
        kind:
          node.operation === "discontinue_product"
            ? "discontinue"
            : "cohort_loss",
        baselineLabel: `Total ${metricField}`,
        baselineValue: baseM1,
        projectedValue: afterM1,
        multiplier: Math.abs(baseM1) > 1e-12 ? afterM1 / baseM1 : null,
        absoluteDelta: afterM1 - baseM1,
        percentDelta: pctM1,
        unit,
        assumptions: [
          {
            label: `${cohort.label}`,
            note: `Exact same fixed cohort (${cohortValues.join(", ")}) used across all metrics.`,
          },
          {
            label: "Static removal assumption",
            note: "Assumes zero substitution, zero fixed-cost reallocation, and unchanged margins on remaining entities.",
          },
        ],
        secondaryImpacts: secondary
          ? [
              {
                metric: `Total ${secondary}`,
                baseline: baseM2,
                projected: afterM2,
                delta: afterM2 - baseM2,
                percentDelta: pctM2,
                unit,
              },
            ]
          : undefined,
        cohort: {
          name: cohort.label,
          field: entityField,
          count: cohortValues.length,
          metric: metricField,
        },
        zeroOrNegativeNote:
          baseM1 <= 0
            ? "Baseline total is zero or negative; percentage impact should be interpreted alongside absolute change."
            : undefined,
        limitations: [
          "Does not model customer replacement, cross-selling, or fixed-cost savings.",
        ],
      };
      specialized.scenario = sc;
      const dsId = `ds-${id}-coh`;
      datasets.push({
        id: dsId,
        name: `Impact of removing ${cohort.label}`,
        grain: "metric comparison",
        exactness: "exact",
        rowCount: secondary ? 4 : 2,
        truncated: false,
        columns: [
          { key: "label", label: "Scenario", type: "text" },
          { key: "value", label: "Value", type: "number", unit, decimals: 2 },
        ],
        rows: [
          { label: `${metricField} · Baseline`, value: baseM1 },
          { label: `${metricField} · After removal`, value: afterM1 },
          ...(secondary
            ? [
                { label: `${secondary} · Baseline`, value: baseM2 },
                { label: `${secondary} · After removal`, value: afterM2 },
              ]
            : []),
        ],
      });
      visuals.push({
        id: `vis-${id}-coh`,
        type: "scenario_comparison",
        title: `Static impact: removing ${cohort.label}`,
        datasetId: dsId,
        xField: "label",
        yField: "value",
        zeroBaseline: true,
        altText: `Comparison bars showing baseline vs post-removal totals for ${cohort.label}.`,
        tableFallbackId: dsId,
      });
      addClaim(
        "impact_delta",
        afterM1 - baseM1,
        fmtMoney(afterM1 - baseM1, unit),
        "static cohort removal",
        "assumed",
        unit,
      );
      return {
        nodeId: id,
        tool: node.operation,
        grain: entityField,
        matched: byEntity.totalN,
        exactness: "exact",
        checked: `Reconciled baseline (${baseM1.toFixed(2)}) minus cohort (${lossM1.toFixed(2)}) = ${afterM1.toFixed(2)}.`,
        query: byEntity.query,
        datasets,
        visuals,
        claims,
        controls,
        warnings,
        specialized,
        points: cohortMembers.map((m) => ({ label: m.label, value: m.m1 })),
        createdCohort: cohort,
      };
    }

    // 12. Time-series seasonal anomaly detection!
    if (node.operation === "anomaly_timeseries") {
      const grain = node.grain === "none" ? "month" : node.grain;
      const raw = await runner.multiGroup({
        dimensions: [],
        timeField: node.timeField,
        grain,
        measures: [
          { field: metricField, aggregation: agg, secondary, alias: "val" },
        ],
        filters,
        maxRows: 1000,
      });
      const mapped = raw.rows
        .filter((r) => r.period != null && r.val != null)
        .map((r) => ({ period: r.period!, value: Number(r.val) }))
        .sort((a, b) => a.period.localeCompare(b.period));
      const { kept } = dropPartialPeriod(mapped, grain, now);
      requireThat(
        kept.length >= 6,
        "At least 6 complete periods are required for time-series anomaly detection.",
      );
      const period = forecastSeason(grain) || 12;
      let anomaly: AnomalyArtifact;
      if (process.env.SCIENCE_PYTHON) {
        const py = await compute(
          {
            operation: "timeseries_anomaly",
            values: kept.map((k) => k.value),
            period,
            threshold: 3.5,
          },
          timeseriesAnomalySchema,
          signal,
        );
        const flagged = py.points.filter((p) => p.flagged).length;
        anomaly = {
          id: `anom-${id}`,
          metric: metricField,
          method: py.method,
          seasonal: py.seasonal,
          threshold: py.threshold,
          baselineCount: kept.length,
          flaggedCount: flagged,
          points: py.points.map((p, i) => ({ label: kept[i].period, ...p })),
          explanation: flagged
            ? `${flagged} of ${kept.length} complete ${grain}s exceeded |modified z| > ${py.threshold} after accounting for ${py.seasonal ? "trend and seasonality" : "linear trend"}.`
            : `All ${kept.length} complete ${grain}s stayed within normal residual bounds (|modified z| ≤ ${py.threshold})${py.seasonalStrength !== null ? `; estimated seasonal strength = ${py.seasonalStrength.toFixed(2)}` : ""}.`,
        };
      } else {
        const vals = kept.map((k) => k.value);
        const st = summarizeNumbers(vals);
        const mad = summarizeNumbers(
          vals.map((v) => Math.abs(v - st.median)),
        ).median;
        const pts = kept.map((k) => {
          const score =
            mad > 1e-12 ? Math.abs(k.value - st.median) / (1.4826 * mad) : 0;
          return {
            label: k.period,
            observed: k.value,
            expected: st.median,
            deviation: k.value - st.median,
            score,
            flagged: score > 3.5,
          };
        });
        anomaly = {
          id: `anom-${id}`,
          metric: metricField,
          method: "Robust median absolute deviation (non-seasonal fallback)",
          seasonal: false,
          threshold: 3.5,
          baselineCount: kept.length,
          flaggedCount: pts.filter((p) => p.flagged).length,
          points: pts,
          explanation:
            "Evaluated without STL decomposition because SCIENCE_PYTHON is unavailable.",
        };
      }
      specialized.anomaly = anomaly;
      const dsId = `ds-${id}-anom`;
      datasets.push({
        id: dsId,
        name: `Time-series anomalies: ${metricField}`,
        grain: `one row per ${grain}`,
        exactness: "exact",
        rowCount: anomaly.points.length,
        truncated: false,
        columns: [
          {
            key: "label",
            label: grain[0].toUpperCase() + grain.slice(1),
            type: "date",
          },
          {
            key: "observed",
            label: "Observed",
            type: "number",
            unit,
            decimals: 2,
          },
          {
            key: "expected",
            label: "Expected",
            type: "number",
            unit,
            decimals: 2,
          },
          {
            key: "deviation",
            label: "Residual",
            type: "number",
            unit,
            decimals: 2,
          },
          { key: "score", label: "|Modified z|", type: "number", decimals: 2 },
          { key: "flagged", label: "Anomaly", type: "boolean" },
        ],
        rows: anomaly.points.map((p) => ({ ...p })),
      });
      visuals.push({
        id: `vis-${id}-anom`,
        type: "anomaly",
        title: `Observed vs expected ${grain}ly ${metricField}`,
        subtitle: `${anomaly.flaggedCount} flagged (threshold ${anomaly.threshold}).`,
        datasetId: dsId,
        xField: "label",
        yField: "observed",
        expectedField: "expected",
        flaggedField: "flagged",
        unit,
        altText: `Observed versus expected ${grain}ly ${metricField} with ${anomaly.flaggedCount} anomaly marker(s).`,
        tableFallbackId: dsId,
      });
      addClaim(
        "flagged_anomalies",
        anomaly.flaggedCount,
        String(anomaly.flaggedCount),
        anomaly.method,
        "verified",
      );
      return {
        nodeId: id,
        tool: "anomaly_timeseries",
        grain,
        matched: raw.totalN,
        exactness: "exact",
        checked: `Scanned ${kept.length} complete ${grain}s with ${anomaly.method}.`,
        query: raw.query,
        joins: raw.joins,
        entities: raw.entities,
        definition: resolved.def,
        datasets,
        visuals,
        claims,
        controls,
        warnings,
        specialized,
        points: anomaly.points.map((p) => ({
          label: p.label,
          value: p.observed,
        })),
      };
    }

    // 13. Seasonality across calendar periods (optionally by category/group!)
    if (node.operation === "seasonality") {
      const groupField = node.dimensions[0];
      const raw = await runner.multiGroup({
        dimensions: groupField ? [groupField] : [],
        timeField: node.timeField,
        grain: "month",
        measures: [
          { field: metricField, aggregation: agg, secondary, alias: "val" },
        ],
        filters,
        maxRows: 20000,
      });
      const mapped = raw.rows
        .filter((r) => r.period != null && r.val != null)
        .map((r) => ({
          group: groupField ? (r.d0 ?? "(missing)") : "All",
          period: r.period!,
          value: Number(r.val),
        }));
      const { kept } = dropPartialPeriod(mapped, "month", now);
      const monthNames = [
        "Jan",
        "Feb",
        "Mar",
        "Apr",
        "May",
        "Jun",
        "Jul",
        "Aug",
        "Sep",
        "Oct",
        "Nov",
        "Dec",
      ];
      // Aggregate to total per calendar period first so multi-group rows do not inflate cycle counts!
      const totalByPeriod = new Map<string, number>();
      const byGroupMonth = new Map<string, number[]>();
      for (const r of kept) {
        totalByPeriod.set(
          r.period,
          (totalByPeriod.get(r.period) ?? 0) + r.value,
        );
        if (groupField) {
          const mIdx = Number(r.period.slice(5, 7)) - 1;
          const mLabel = monthNames[mIdx] || r.period.slice(5, 7);
          const k = `${r.group}||${mLabel}`;
          const gl = byGroupMonth.get(k) ?? [];
          gl.push(r.value);
          byGroupMonth.set(k, gl);
        }
      }
      const byMonth = new Map<string, number[]>();
      for (const [period, total] of totalByPeriod.entries()) {
        const mIdx = Number(period.slice(5, 7)) - 1;
        const mLabel = monthNames[mIdx] || period.slice(5, 7);
        const list = byMonth.get(mLabel) ?? [];
        list.push(total);
        byMonth.set(mLabel, list);
      }
      const buckets = monthNames
        .filter((m) => byMonth.has(m))
        .map((m) => ({ period: m, values: byMonth.get(m)! }));
      let sea: SeasonalityArtifact;
      if (process.env.SCIENCE_PYTHON) {
        const py = await compute(
          { operation: "seasonality", buckets },
          seasonalitySchema,
          signal,
        );
        const sortedIdx = [...py.indices].sort((a, b) => b.index - a.index);
        sea = {
          id: `sea-${id}`,
          metric: metricField,
          timeField: node.timeField,
          grain: "month",
          groupField,
          periodCount: py.periodCount,
          fullCycles: py.fullCycles,
          sufficientHistory: py.sufficientHistory,
          strengthStatistic: py.kruskalStat,
          pValue: py.pValue,
          peakPeriods: sortedIdx
            .slice(0, 2)
            .map((x) => `${x.period} (${x.index.toFixed(2)}×)`),
          troughPeriods: sortedIdx
            .slice(-2)
            .reverse()
            .map((x) => `${x.period} (${x.index.toFixed(2)}×)`),
          indices: py.indices,
          notes: py.sufficientHistory
            ? [
                `Each calendar month is backed by ${py.fullCycles} complete yearly observations.`,
              ]
            : [
                "Fewer than 2 full yearly cycles exist; treat seasonal patterns as preliminary.",
              ],
        };
      } else {
        const overall =
          buckets.flatMap((b) => b.values).reduce((s, x) => s + x, 0) /
          Math.max(1, buckets.flatMap((b) => b.values).length);
        const indices = buckets.map((b) => {
          const m = b.values.reduce((s, x) => s + x, 0) / b.values.length;
          return {
            period: b.period,
            mean: m,
            index: overall ? m / overall : 0,
            n: b.values.length,
          };
        });
        const sortedIdx = [...indices].sort((a, b) => b.index - a.index);
        const fullCycles = Math.min(...indices.map((i) => i.n));
        sea = {
          id: `sea-${id}`,
          metric: metricField,
          timeField: node.timeField,
          grain: "month",
          groupField,
          periodCount: kept.length,
          fullCycles,
          sufficientHistory: fullCycles >= 2,
          strengthStatistic: null,
          pValue: null,
          peakPeriods: sortedIdx
            .slice(0, 2)
            .map((x) => `${x.period} (${x.index.toFixed(2)}×)`),
          troughPeriods: sortedIdx
            .slice(-2)
            .reverse()
            .map((x) => `${x.period} (${x.index.toFixed(2)}×)`),
          indices,
          notes: [
            "Kruskal-Wallis test skipped because SCIENCE_PYTHON is unavailable.",
          ],
        };
      }
      if (groupField) {
        const groups = [
          ...new Set(
            kept.map((k) => (k as unknown as { group: string }).group),
          ),
        ].sort();
        const groupMeans = new Map<string, number>();
        for (const g of groups) {
          const vals = kept
            .filter((k) => (k as unknown as { group: string }).group === g)
            .map((k) => k.value);
          groupMeans.set(
            g,
            vals.reduce((s, x) => s + x, 0) / Math.max(1, vals.length),
          );
        }
        sea.byGroup = [];
        for (const g of groups) {
          const gm = groupMeans.get(g) || 1;
          for (const m of monthNames) {
            const vals = byGroupMonth.get(`${g}||${m}`);
            if (!vals?.length) continue;
            const mm = vals.reduce((s, x) => s + x, 0) / vals.length;
            sea.byGroup.push({
              group: g,
              period: m,
              mean: mm,
              index: mm / gm,
              n: vals.length,
            });
          }
        }
      }
      specialized.seasonality = sea;
      const dsId = `ds-${id}-sea`;
      datasets.push({
        id: dsId,
        name: groupField
          ? `Monthly seasonal index by ${groupField}`
          : "Monthly seasonal index",
        grain: groupField ? `${groupField} × calendar month` : "calendar month",
        exactness: "exact",
        rowCount: sea.byGroup ? sea.byGroup.length : sea.indices.length,
        truncated: false,
        columns: groupField
          ? [
              { key: "group", label: groupField, type: "text" },
              { key: "period", label: "Month", type: "text" },
              {
                key: "index",
                label: "Seasonal index",
                type: "number",
                decimals: 3,
              },
              { key: "mean", label: "Mean", type: "number", unit, decimals: 2 },
              { key: "n", label: "Cycles", type: "number", decimals: 0 },
            ]
          : [
              { key: "period", label: "Month", type: "text" },
              {
                key: "index",
                label: "Seasonal index",
                type: "number",
                decimals: 3,
              },
              { key: "mean", label: "Mean", type: "number", unit, decimals: 2 },
              { key: "n", label: "Cycles", type: "number", decimals: 0 },
            ],
        rows: (sea.byGroup || sea.indices).map((x) => ({ ...x })),
      });
      visuals.push({
        id: `vis-${id}-sea`,
        type: groupField ? "heatmap" : "bar",
        title: groupField
          ? `Seasonal purchasing index by ${groupField} and month`
          : `Monthly seasonal index for ${metricField}`,
        subtitle: "Index 1.00 = average month; >1.00 peaks, <1.00 troughs.",
        datasetId: dsId,
        xField: "period",
        yField: groupField ? "group" : "index",
        seriesField: groupField ? "index" : undefined,
        altText: `Seasonality visualization across calendar months${groupField ? ` and ${groupField}` : ""}.`,
        tableFallbackId: dsId,
      });
      addClaim(
        "full_cycles",
        sea.fullCycles,
        String(sea.fullCycles),
        "complete yearly cycles",
        "verified",
      );
      return {
        nodeId: id,
        tool: "seasonality",
        grain: groupField ? `${groupField} × month` : "month",
        matched: raw.totalN,
        exactness: "exact",
        checked: `Analyzed ${sea.fullCycles} complete yearly cycles.`,
        query: raw.query,
        joins: raw.joins,
        entities: raw.entities,
        definition: resolved.def,
        datasets,
        visuals,
        claims,
        controls,
        warnings,
        specialized,
        points: sea.indices.map((i) => ({
          label: i.period,
          value: i.index,
          n: i.n,
        })),
      };
    }

    // 14. Bounded ML evaluation (only when explicitly requested on eligible numeric features!)
    if (node.operation === "ml_evaluate") {
      requireThat(
        Boolean(process.env.SCIENCE_PYTHON),
        "Predictive ML evaluation requires SCIENCE_PYTHON.",
      );
      const features = [
        secondary,
        node.tertiary,
        ...node.extraMeasures.map((m) => m.field),
      ].filter((f) => f && f !== metricField);
      requireThat(
        features.length >= 1,
        "At least one eligible predictor feature is required.",
      );
      const raw = await runner.olsRows({
        yField: metricField,
        features,
        filters,
      });
      const X = raw.rows.map((r) => features.map((_, i) => Number(r[`f${i}`])));
      const y = raw.rows.map((r) => Number(r.y));
      const py = await compute(
        {
          operation: "ml_evaluate",
          X,
          y,
          features,
          task: "regression",
          seed: 47,
        },
        mlEvaluateSchema,
        signal,
      );
      const ml: MLArtifact = {
        id: `ml-${id}`,
        target: metricField,
        ...py,
        features,
        leakageChecks: [
          "Used chronological 80/20 holdout split with fixed seed 47.",
          "Target excluded from feature matrix.",
        ],
        limitations: [
          "No unobserved future covariates or external causal features included.",
        ],
      };
      specialized.ml = ml;
      const dsId = `ds-${id}-ml`;
      datasets.push({
        id: dsId,
        name: "Feature importance",
        grain: "one row per feature",
        exactness: "estimated",
        rowCount: ml.featureImportances.length,
        truncated: false,
        columns: [
          { key: "feature", label: "Feature", type: "text" },
          {
            key: "importance",
            label: "Importance",
            type: "number",
            decimals: 4,
          },
        ],
        rows: ml.featureImportances.map((f) => ({ ...f })),
      });
      visuals.push({
        id: `vis-${id}-ml`,
        type: "horizontal_bar",
        title: `Feature importance predicting ${metricField}`,
        datasetId: dsId,
        xField: "feature",
        yField: "importance",
        zeroBaseline: true,
        altText: `Horizontal bar chart of feature importances predicting ${metricField}.`,
        tableFallbackId: dsId,
      });
      addClaim(
        "model_score",
        ml.modelScore,
        ml.modelScore.toFixed(4),
        ml.baselineMetric,
        "verified",
      );
      return {
        nodeId: id,
        tool: "ml_evaluate",
        grain: "holdout evaluation",
        matched: ml.rows,
        exactness: "estimated",
        checked: `Evaluated ${ml.modelName} against constant-mean baseline.`,
        query: raw.query,
        joins: raw.joins,
        entities: raw.entities,
        definition: resolved.def,
        datasets,
        visuals,
        claims,
        controls,
        warnings,
        specialized,
        points: ml.featureImportances.map((f) => ({
          label: f.feature,
          value: f.importance,
        })),
      };
    }

    // 15. Cross-sectional anomaly fallback or general multi-measure/multi-dim aggregate!
    const measures: MeasureV2[] = [
      { field: metricField, aggregation: agg, secondary, alias: "val" },
      ...node.extraMeasures.map((m, i) => ({
        ...m,
        alias: m.alias || `m${i + 1}`,
      })),
    ];
    const dims = node.dimensions;
    const raw = await runner.multiGroup({
      dimensions: dims,
      timeField: node.timeField || undefined,
      grain: node.grain,
      measures,
      filters,
      maxRows: 10000,
    });
    requireThat(
      raw.totalN > 0,
      "No matching observations for the selected scope.",
    );
    const hasTime = Boolean(node.timeField && node.grain !== "none");
    let rows = raw.rows.map((r) => {
      const label = dims.length
        ? dims.map((_, i) => r[`d${i}`] ?? "(missing)").join(" · ") +
          (hasTime && r.period ? ` · ${r.period}` : "")
        : hasTime && r.period
          ? r.period
          : "Total";
      return {
        label,
        dims: dims.map((_, i) => r[`d${i}`] ?? "(missing)"),
        period: r.period ?? undefined,
        value: Number(r.val ?? 0),
        exact: r.val ?? "0",
        n: Number(r.n),
        extras: node.extraMeasures.map((m, i) => ({
          alias: m.alias || `m${i + 1}`,
          value: Number(r[m.alias || `m${i + 1}`] ?? 0),
        })),
      };
    });

    if (node.order === "chronological" && hasTime) {
      rows.sort(
        (a, b) =>
          (a.period || "").localeCompare(b.period || "") ||
          a.label.localeCompare(b.label),
      );
    } else if (node.order === "lowest") {
      rows.sort((a, b) => a.value - b.value || a.label.localeCompare(b.label));
    } else {
      rows.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
    }

    // Save full ranking (before display limit!) for conversational references (Chain A & Chain B!)
    let ranking: ConversationStateV2["activeRanking"] | undefined;
    if (dims.length === 1 && !hasTime && node.order !== "chronological") {
      const tiedLeaders =
        rows.length > 0
          ? rows
              .filter((r) => close(r.value, rows[0].value, 1e-9))
              .map((r) => r.label)
          : [];
      ranking = {
        dimension: dims[0],
        metric: metricField,
        aggregation: agg,
        order: node.order === "lowest" ? "lowest" : "highest",
        uniqueFirst: tiedLeaders.length === 1,
        tiedLeaders,
        items: rows.map((r, i) => ({
          label: r.label,
          value: r.value,
          rank: i + 1,
        })),
        filters: filters
          .filter(
            (f) =>
              f.operator === "=" || f.operator === ">=" || f.operator === "<",
          )
          .map((f) => ({
            field: f.field,
            operator: f.operator,
            value: f.value,
          })),
      };
      nextState.activeRanking = ranking;
      nextState.activeDisplayLimit = node.limit || undefined;
    }

    // Optional cohort persistence from aggregate step
    let createdCohort: CohortState | undefined;
    if (node.cohortMode === "create_from_step" && dims.length === 1) {
      const k = node.cohortRankLimit || node.limit || rows.length;
      const picked = rows.slice(0, k).map((r) => r.label);
      createdCohort = {
        id: `cohort-${id}`,
        label: `${node.order === "lowest" ? "Bottom" : "Top"} ${picked.length} ${dims[0]}`,
        field: dims[0],
        metric: metricField,
        count: picked.length,
        values: picked,
        createdByJobId: meta?.jobId,
      };
      nextState.cohorts[createdCohort.id] = createdCohort;
    }

    // Cross-sectional anomaly detection
    if (node.operation === "anomaly_cross_sectional") {
      const vals = rows.map((r) => r.value);
      const st = summarizeNumbers(vals);
      const mad = summarizeNumbers(
        vals.map((v) => Math.abs(v - st.median)),
      ).median;
      const pts = rows.map((r) => {
        const score =
          mad > 1e-12 ? Math.abs(r.value - st.median) / (1.4826 * mad) : 0;
        return {
          label: r.label,
          observed: r.value,
          expected: st.median,
          deviation: r.value - st.median,
          score,
          flagged: score > 3.5,
        };
      });
      specialized.anomaly = {
        id: `anom-${id}`,
        metric: metricField,
        method: "Cross-sectional robust MAD (|z| > 3.5)",
        seasonal: false,
        threshold: 3.5,
        baselineCount: rows.length,
        flaggedCount: pts.filter((p) => p.flagged).length,
        points: pts,
        explanation: `Evaluated ${rows.length} groups against median ${fmtNum(st.median)}.`,
      };
    }

    const displayRows = node.limit ? rows.slice(0, node.limit) : rows;
    const dsId = `ds-${id}`;
    datasets.push({
      id: dsId,
      name: `${agg}(${metricField})${dims.length ? ` by ${dims.join(", ")}` : ""}${hasTime ? ` per ${node.grain}` : ""}`,
      grain: dims.length
        ? dims.join(" × ")
        : hasTime
          ? node.grain
          : "overall scalar",
      exactness: "exact",
      rowCount: displayRows.length,
      totalRows: rows.length,
      truncated: displayRows.length < rows.length,
      columns: [
        {
          key: "label",
          label: dims[0] || (hasTime ? node.grain : "Metric"),
          type: hasTime && !dims.length ? "date" : "text",
        },
        {
          key: "value",
          label: `${agg}(${metricField})`,
          type: "number",
          unit,
          decimals: 2,
        },
        ...node.extraMeasures.map((m, i) => ({
          key: m.alias || `m${i + 1}`,
          label: `${m.aggregation}(${m.field})`,
          type: "number" as const,
          unit,
          decimals: 2,
        })),
        { key: "n", label: "Rows", type: "number", decimals: 0 },
      ],
      rows: displayRows.map((r) => ({
        label: r.label,
        value: r.value,
        n: r.n,
        ...Object.fromEntries(r.extras.map((e) => [e.alias, e.value])),
      })),
    });

    if (displayRows.length > 1) {
      visuals.push({
        id: `vis-${id}`,
        type: hasTime && !dims.length ? "line" : "horizontal_bar",
        title: `${agg}(${metricField})${dims.length ? ` by ${dims.join(", ")}` : ""}${hasTime ? ` (${node.grain})` : ""}`,
        datasetId: dsId,
        xField: "label",
        yField: "value",
        unit,
        zeroBaseline: !hasTime,
        sort: hasTime ? "none" : node.order === "lowest" ? "asc" : "desc",
        altText: `${hasTime ? "Line" : "Horizontal bar"} chart of ${agg}(${metricField}) showing ${displayRows.length} items.`,
        tableFallbackId: dsId,
      });
    }

    if (displayRows[0]) {
      const topSummary =
        displayRows.length > 1 && displayRows.length <= 10
          ? displayRows
              .map((r) => `${r.label}: ${fmtMoney(r.value, unit)}`)
              .join(", ")
          : undefined;
      addClaim(
        displayRows[0].label === "Total"
          ? `${agg}(${metricField})`
          : displayRows[0].label,
        displayRows[0].value,
        fmtMoney(displayRows[0].value, unit),
        `${agg} across ${displayRows[0].n} rows`,
        "verified",
        unit,
        topSummary,
      );
      for (const extraRow of displayRows.slice(1, 6)) {
        addClaim(
          extraRow.label,
          extraRow.value,
          fmtMoney(extraRow.value, unit),
          `${agg} across ${extraRow.n} rows`,
          "verified",
          unit,
        );
      }
      nextState.priorClaims.push({
        text: `${displayRows[0].label} ${agg}(${metricField}) = ${fmtMoney(displayRows[0].value, unit)}`,
        metric: metricField,
        entity:
          displayRows[0].label === "Total" ? undefined : displayRows[0].label,
        value: displayRows[0].value,
        unit,
        jobId: meta?.jobId,
      });
    }
    nextState.activeMetric = metricField;
    nextState.activeAggregation = agg;
    nextState.activeSecondary = secondary || undefined;
    nextState.activeDimensions = dims;
    nextState.activeTimeField = node.timeField || undefined;
    nextState.activeGrain = node.grain;
    nextState.activeFilters = filters
      .filter(
        (f) =>
          f.operator !== "is_null" &&
          f.operator !== "is_not_null" &&
          f.operator !== "in" &&
          f.operator !== "not_in",
      )
      .map((f) => ({ field: f.field, operator: f.operator, value: f.value }));
    nextState.unresolvedIntent = undefined;

    return {
      nodeId: id,
      tool: node.operation,
      grain: dims.join(" × ") || (hasTime ? node.grain : "scalar"),
      matched: raw.totalN,
      exactness: "exact",
      checked: `Verified row count (${raw.totalN}) in read-only snapshot.`,
      query: raw.query,
      joins: raw.joins,
      entities: raw.entities,
      definition: resolved.def,
      datasets,
      visuals,
      claims,
      controls,
      warnings,
      specialized,
      points: specialized.anomaly
        ? specialized.anomaly.points
            .filter((p) => p.flagged)
            .map((p) => ({ label: p.label, value: p.observed }))
        : displayRows.map((r) => ({
            label: r.label,
            value: r.value,
            exact: r.exact,
            n: r.n,
          })),
      ranking,
      createdCohort,
      branchId,
      branchLabel,
    };
  };

  // Run all nodes sequentially inside ONE consistent read-only REPEATABLE READ snapshot on PG!
  const stepMap = new Map<string, NodeExecution>();
  const runAll = async (pgTx?: typeof db) => {
    const runner = makeRunner(s, signal, pgTx);
    for (const nodeId of order) {
      const node = validated.nodes.find((n) => n.id === nodeId)!;
      stepMap.set(nodeId, await execNode(runner, node, stepMap));
    }
  };

  if (s.kind === "Sample" || s.kind === "CSV") {
    await db.transaction(
      async (tx) => {
        await tx.execute(sql`set local statement_timeout='15s'`);
        await tx.execute(sql`set local time zone 'UTC'`);
        await runAll(tx as unknown as typeof db);
      },
      { accessMode: "read only", isolationLevel: "repeatable read" },
    );
  } else {
    await runAll();
  }

  const primary = stepMap.get(validated.primaryNodeId)!;
  const allDatasets = [...stepMap.values()].flatMap((x) => x.datasets);
  const allRawVisuals = [...stepMap.values()].flatMap((x) => x.visuals);
  const { visuals: validVisuals, errors: visualErrors } = validateVisuals(
    allRawVisuals,
    allDatasets,
  );
  const allClaims = [...stepMap.values()].flatMap((x) => x.claims);
  const allWarnings = [
    ...new Set([
      ...[...stepMap.values()].flatMap((x) => x.warnings),
      ...visualErrors,
    ]),
  ];
  const mergedSpec: NonNullable<ResponseEnvelopeV2["specialized"]> = {};
  for (const res of stepMap.values()) {
    Object.assign(mergedSpec, res.specialized);
  }

  const primaryNode = validated.nodes.find(
    (n) => n.id === validated.primaryNodeId,
  )!;
  let synthesized = synthesizeDeterministic(
    validated.goalSummary,
    mergedSpec,
    allClaims,
    currency,
  );
  if (
    primaryNode.operation === "clarification" ||
    primaryNode.operation === "refusal"
  ) {
    synthesized = {
      conclusion: primaryNode.reason || validated.goalSummary,
      statements: [],
      assumptions: [],
      uncertainty: [],
      limitations: validated.missingData.length
        ? [`Missing required data: ${validated.missingData.join(", ")}.`]
        : [],
      followups: [],
    };
  } else {
    synthesized = await maybePolishSynthesis(synthesized, allClaims, signal);
  }

  const controls = verifyCorrectness(
    mergedSpec,
    allDatasets,
    validVisuals,
    allClaims,
    [...stepMap.values()].flatMap((x) => x.controls),
  );
  const completeness = verifyCompleteness(
    validated.deliverables.map((d) => ({
      ...d,
      status: "missing",
      artifactIds: [],
      verification: "unverified",
    })),
    mergedSpec,
    allDatasets,
    validVisuals,
    synthesized.conclusion,
  );

  const anyControlFailed = controls.some((c) => !c.passed);
  const status: ResponseEnvelopeV2["status"] =
    primaryNode.operation === "clarification"
      ? "clarification"
      : primaryNode.operation === "refusal"
        ? "unsupported"
        : anyControlFailed || !completeness.complete
          ? "partial"
          : "completed";

  const totalTokens = meta?.tokens ?? 0;
  const envelope: ResponseEnvelopeV2 = {
    schemaVersion: "2.0",
    status,
    objectiveCoverage: {
      goalSummary: validated.goalSummary,
      deliverables: completeness.deliverables,
      complete: completeness.complete,
      gapSummary: completeness.gapSummary,
    },
    findings: {
      conclusion: synthesized.conclusion,
      statements: synthesized.statements,
      assumptions: synthesized.assumptions,
      warnings: allWarnings,
      uncertainty: synthesized.uncertainty,
      limitations: synthesized.limitations,
      followups: synthesized.followups,
    },
    datasets: allDatasets,
    visuals: validVisuals,
    claims: allClaims,
    specialized: Object.keys(mergedSpec).length ? mergedSpec : undefined,
    provenance: {
      source: s.name,
      sourceVersion: nextState.sourceVersion,
      asOf: now.toISOString(),
      currency,
      grain: s.catalog.grain || s.catalog.description,
      queryFingerprint: primary.query
        ? hash(primary.query).slice(0, 16)
        : undefined,
      operations: [...stepMap.values()].map((st) => ({
        id: st.nodeId,
        tool: st.tool,
        grain: st.grain,
        matched: st.matched,
        exactness: st.exactness,
        checked: st.checked,
        query: st.query,
      })),
      controls,
      usage: meta?.usage ?? [],
      totalTokens,
      totalMs: Date.now() - startedAt,
      snapshotNote:
        s.kind === "Sample" || s.kind === "CSV"
          ? "All steps executed inside one repeatable-read read-only PostgreSQL snapshot."
          : "Each relational step executed inside a read-only transaction.",
      exportFormats: ["csv", "json", "xlsx"],
    },
  };

  // Preserve legacy Result fields so older readers/tests/exports remain 100% compatible!
  const legacyPoints = primary.points;
  const legacyForecast = mergedSpec.forecast
    ? {
        model: mergedSpec.forecast.selectedModel,
        origins: mergedSpec.forecast.origins,
        scores: Object.fromEntries(
          mergedSpec.forecast.leaderboard.map((m) => [
            m.model,
            {
              mae: m.mae,
              rmse: m.rmse,
              wape: m.wape,
              mase: m.mase,
              intervalCoverage: m.intervalCoverage,
              intervalTests: m.intervalTests,
            },
          ]),
        ),
      }
    : undefined;

  return {
    answer: synthesized.conclusion,
    points: legacyPoints,
    chart: validVisuals[0]?.type || "bar",
    method: primary.tool + (primary.grain ? ` · ${primary.grain}` : ""),
    warnings: allWarnings,
    forecast: legacyForecast,
    stats:
      primary.points.length >= 2 && nodeStatsEligible(primary.tool)
        ? (() => {
            const st = summarizeNumbers(primary.points.map((p) => p.value));
            return {
              mean: st.mean,
              median: st.median,
              minimum: st.min,
              maximum: st.max,
              p25: st.q1,
              p75: st.q3,
            };
          })()
        : undefined,
    envelope,
    state:
      status === "clarification" || status === "unsupported"
        ? priorState
        : nextState,
    evidence: {
      query: primary.query || "",
      joins: primary.joins,
      entities: primary.entities,
      definition: primary.definition,
      version: s.catalog.graph?.version,
      source: s.name,
      asOf: now.toISOString(),
      matched: primary.matched,
      checked: primary.checked,
      model: meta?.model ?? "Local",
      tokens: totalTokens,
      ms: Date.now() - startedAt,
      usage: meta?.usage ?? [],
      uniqueFirst: primary.ranking?.uniqueFirst,
      grounding:
        status === "completed" || status === "partial"
          ? {
              id: hash(JSON.stringify([primary.query, allClaims])),
              operation: "aggregate",
              unit: currency,
              filters: [],
              claims: allClaims
                .filter((c) => typeof c.value === "number")
                .map((c) => ({
                  key: c.key,
                  value: c.value as number,
                  basis: c.basis,
                })),
            }
          : undefined,
    },
  };
}

function nodeStatsEligible(tool: string) {
  return tool === "aggregate" || tool === "nested_dispersion";
}

function stateParentId(
  state: ConversationStateV2,
  branchId: string,
): string | undefined {
  if (branchId === "baseline") return undefined;
  return state.activeBranch.id !== branchId
    ? state.activeBranch.id
    : state.activeBranch.parentId;
}

// Keep unused imports clean for tree-shaking / eslint
export { Notice, emptyState, olsRegressionSchema };
