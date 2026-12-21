import { display, verifyClaims } from "./grounding";
import { compute, extraStats, predictions } from "./science";
import { bindCalendar, bindDefinition, namedExpression } from "./semantic";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { resolve, modelName } from "./planner";
import { aggregate } from "./relational";
import {
  authorized,
  policyFor,
  field,
  relation,
  run,
  type DataSource,
} from "./sources";
import { requireThat } from "./auth";
import { forecast, stats } from "./forecast";
import { plan, type Plan, type Point, type Result } from "./types";
export function compile(s: DataSource, input: Plan) {
  const p = plan.parse(input),
    type = (n: string) => s.catalog.fields.find((f) => f.name === n)?.type;
  requireThat(
    !p.clarification,
    "Please specify the measure, time range and breakdown more precisely.",
  );
  const count = p.aggregation === "count",
    corr = p.operation === "correlation";
  requireThat(
    count || p.aggregation === "distinct" || type(p.metric) === "number",
    "A numeric measure is required.",
  );
  const m = count ? sql`1` : field(s, p.metric),
    from = relation(s),
    filters = p.filters.map((f) => {
      requireThat(
        f.value.length <= 128 &&
          (!["number", "date"].includes(type(f.field) || "") ||
            (type(f.field) === "date"
              ? /^\d{4}-\d\d-\d\d$/.test(f.value)
              : /^-?\d+(\.\d+)?$/.test(f.value))),
        "Invalid filter value.",
      );
      return sql`${field(s, f.field)} ${sql.raw(f.operator)} ${f.value}`;
    });
  const where = filters.length
    ? sql`where ${sql.join(filters, sql` and `)}`
    : sql``;
  const paired = ["weighted_mean", "ratio"].includes(p.aggregation);
  if (paired)
    requireThat(
      !corr && type(p.secondary) === "number" && p.metric !== p.secondary,
      "A separate numeric denominator or weight is required.",
    );
  const weight = paired ? field(s, p.secondary) : sql`null`;
  const both = sql`${m} is not null and ${weight} is not null`;
  const valid = paired ? sql`count(*) filter(where ${both})` : sql`count(${m})`;
  const denominator = sql`nullif(sum(${weight}) filter(where ${both}),0)`;
  const agg = {
    weighted_mean: sql`case when min(${weight}) filter(where ${both})>=0 then sum(${m}*${weight})/${denominator} end`,
    ratio: sql`(sum(${m}) filter(where ${both}))/${denominator}`,
    sum: sql`sum(${m})`,
    count: sql`count(*)`,
    distinct: sql`count(distinct ${m})`,
    minimum: sql`min(${m})`,
    maximum: sql`max(${m})`,
    average: sql`avg(${m})`,
    median: sql`percentile_cont(0.5) within group(order by ${m})`,
  }[p.aggregation];
  let measure = agg;
  if (corr) {
    requireThat(
      !p.dimension &&
        type(p.secondary) === "number" &&
        type(p.metric) === "number" &&
        p.secondary !== p.metric,
      "Choose two different numeric fields.",
    );
    const y = field(s, p.secondary);
    measure = sql`case when regr_count(${m},${y})>=3 then corr(${m},${y}) end`;
  }
  if (p.operation === "contribution") {
    requireThat(!p.limit, "Contribution analysis must cover every group.");
    requireThat(
      (count || p.aggregation === "sum") &&
        p.grain !== "none" &&
        type(p.secondary) === "date" &&
        type(p.dimension) === "text",
      "Compare additive totals using a date and one category.",
    );
    const date = field(s, p.secondary),
      dim = field(s, p.dimension),
      period = sql`date_trunc(${p.grain},${date}::timestamp)::date::text`;
    return {
      query: sql`select ${dim} as label,${agg} as value,count(*) as n,${valid} as valid,${period} as period from ${from} ${where} group by 1,5 order by 5,1 limit 1001`,
      check: sql`select count(*) as n,${agg} as total from ${from} ${where}`,
    };
  }
  let label = sql`'Total'::text`;
  if (p.dimension) {
    const d = field(s, p.dimension);
    if (p.grain !== "none")
      requireThat(
        type(p.dimension) === "date",
        "Select a date for time grouping.",
      );
    label =
      p.grain !== "none"
        ? sql`date_trunc(${p.grain},${d}::timestamp)::date::text`
        : sql`${d}::text`;
  }
  if (["forecast", "growth"].includes(p.operation))
    requireThat(
      p.grain !== "none" &&
        p.dimension &&
        p.order === "chronological" &&
        !p.limit,
      "Use an ordered time series without ranking.",
    );
  const query = sql`select ${label} as label,${measure} as value,count(*) as n,${valid} as valid from ${from} ${where} ${p.dimension ? sql`group by 1` : sql``} order by ${p.order === "highest" ? sql`2 desc nulls last,1` : p.order === "lowest" ? sql`2 asc nulls last,1` : sql`1`} limit 1001`;
  const check = sql`select count(*) as n,${corr ? sql`count(*)` : agg} as total from ${from} ${where}`;
  return { query, check };
}
function reconciled(points: Point[], total: string) {
  const values = [total, ...points.map((p) => p.exact!)];
  if (values.some((v) => v.length > 256 || !/^[-]?\d+(\.\d+)?$/.test(v)))
    return false;
  const scale = Math.max(...values.map((x) => x.split(".")[1]?.length || 0));
  const [expected, ...actual] = values.map((v) => {
    const [whole, decimal = ""] = v.split(".");
    return BigInt(whole + decimal.padEnd(scale, "0"));
  });
  return actual.reduce((sum, v) => sum + v, BigInt(0)) === expected;
}
export async function analyze(
  s: DataSource,
  q: string,
  prev: Plan | undefined,
  progress: (msg: string) => Promise<void>,
  signal: AbortSignal,
  additional?: Plan,
): Promise<Result> {
  requireThat(authorized(s));
  if (modelName() !== "Local" && s.kind === "Relational")
    requireThat(
      policyFor(s.org, s.ref).exposure === "ALLOWED",
      "Model access is disabled for this source.",
    );
  const start = Date.now();
  await progress("Planning analysis");
  const {
    p: proposed,
    model,
    tokens,
  } = additional
    ? {
        p: plan.parse(additional),
        model: process.env.VERIFICATION_MODEL || modelName(),
        tokens: 0,
      }
    : await resolve(q, s.catalog, prev, signal);
  const requested = bindCalendar(
    s.catalog,
    namedExpression(s.catalog, proposed, q),
  );
  const { p, metric: definition } = bindDefinition(s.catalog, requested);
  requireThat(
    !p.clarification,
    "Please clarify the business definition, scope or comparison period.",
  );
  requireThat(
    !p.limit || p.operation === "aggregate",
    "Ranking before analysis can bias the result. Use an unrestricted series.",
  );
  const compiled = s.kind === "Relational" ? null : compile(s, p);
  await progress("Executing aggregate query");
  const joined = compiled
    ? null
    : await aggregate(policyFor(s.org, s.ref), s.catalog, p, signal);
  const [rows, total] = compiled
    ? await run(s, compiled.query, compiled.check, signal)
    : [joined!.rows, joined!.total];
  await progress("Verifying evidence");
  requireThat(
    rows.length <= 1000,
    "More than 1,000 groups. Narrow the range or use a broader grouping.",
  );
  requireThat(
    +String(total.n) > 0,
    "No matching records. Check your requested period or filter.",
  );
  const warnings: string[] = [];
  if (
    requested.dimension !== proposed.dimension ||
    requested.secondary !== proposed.secondary
  )
    warnings.push(
      "Used the only available date field for time periods: " +
        (p.operation === "contribution" ? p.secondary : p.dimension) +
        ".",
    );
  if (requested.grain !== proposed.grain)
    warnings.push(
      "Comparison interval inferred from the calendar boundaries: " +
        requested.grain +
        ".",
    );
  for (const entity of joined?.entities || [])
    if (entity.method !== "exact")
      warnings.push(
        "Matched " +
          entity.field +
          " to " +
          entity.value +
          " (" +
          entity.method +
          ").",
      );
  let points: Point[] = rows.map((r) => {
    requireThat(
      r.value != null &&
        Number.isFinite(Number(r.value)) &&
        Math.abs(Number(r.value)) <= Number.MAX_SAFE_INTEGER,
      "Missing, undefined or out-of-range result.",
    );
    requireThat(
      String(r.label).length <= 256,
      "Group label exceeds display limits.",
    );
    return {
      label: String(r.label ?? "(missing)"),
      value: Number(r.value),
      exact: String(r.value),
      n: Number(r.n),
    };
  });
  requireThat(
    points.reduce((a, b) => a + b.n!, 0) === Number(total.n),
    "Independent row count disagreed.",
  );
  requireThat(
    new Set(rows.map((r) => JSON.stringify([r.label ?? "(missing)", r.period])))
      .size === rows.length,
    "Ambiguous group labels. Clarify missing values.",
  );
  let checked = "Row count reconciled in one read-only snapshot.";
  if (
    ["sum", "count"].includes(p.aggregation) &&
    p.operation !== "correlation"
  ) {
    requireThat(
      reconciled(points, String(total.total)),
      "Totals did not reconcile.",
    );
    checked += " Group sum reconciled.";
  }
  if (rows.some((r) => r.valid !== r.n))
    warnings.push("Null measures are excluded from the aggregate.");
  if (["weighted_mean", "ratio"].includes(p.aggregation))
    warnings.push(
      "Only complete pairs are included. Each group is calculated from source rows.",
    );
  const title =
    p.operation === "correlation"
      ? `Pearson correlation: ${p.metric} and ${p.secondary}`
      : p.aggregation === "count"
        ? "Row count"
        : p.aggregation === "ratio"
          ? `Sum of ${p.metric} divided by sum of ${p.secondary}`
          : p.aggregation === "weighted_mean"
            ? `${p.metric} weighted by ${p.secondary}`
            : `${p.aggregation} of ${p.metric}`;
  const result: Result = {
    answer: "",
    plan: requested,
    warnings,
    method:
      title +
      (p.dimension
        ? ` by ${p.dimension} ${p.grain === "none" ? "" : p.grain}`
        : ""),
    chart: p.grain !== "none" ? "line" : "bar",
    evidence: {
      definition,
      query: joined?.query ?? new PgDialect().sqlToQuery(compiled!.query).sql,
      joins: joined?.joins,
      entities: joined?.entities,
      version: s.catalog.graph?.version,
      source: s.name,
      asOf: new Date().toISOString(),
      matched: Number(total.n),
      checked,
      model,
      tokens,
      ms: 0,
    },
  };
  if (model === "Local")
    warnings.push(
      "Local interpretation. Check the selected fields, filters and dates before relying on this answer.",
    );
  if (
    p.operation === "aggregate" &&
    p.dimension &&
    p.grain === "none" &&
    p.order !== "chronological"
  )
    result.evidence!.uniqueFirst =
      points.length === 1 || points[0].value !== points[1].value;
  if (p.limit) points = points.slice(0, p.limit);
  const inputs = points.map((x, i) => ({
      ...x,
      period: rows[i].period == null ? undefined : String(rows[i].period),
    })),
    reported: number[] = [];
  const fmt = (value: number) => {
    reported.push(value);
    return display(value);
  };
  const values = points.map((x) => x.value),
    first = points[0],
    last = points[points.length - 1];
  let answer = `${title}: ${first.label === "Total" ? "" : first.label + " · "}${fmt(first.value)}${points.length > 1 ? " (first of " + points.length + " groups)" : ""}.`;
  if (
    !["correlation", "aggregate"].includes(p.operation) ||
    (p.operation === "aggregate" && points.length > 1)
  )
    reported.length = 0;
  switch (p.operation) {
    case "contribution": {
      const times = [...new Set(rows.map((r) => String(r.period)))];
      requireThat(
        times.length === 2 && !times.includes("null"),
        "Two complete comparison periods are required.",
      );
      const groups = new Map<string, Point>();
      let prior = 0,
        current = 0;
      for (const [i, pt] of points.entries()) {
        const a = groups.get(pt.label) || {
          label: pt.label,
          prior: 0,
          current: 0,
          value: 0,
        };
        if (rows[i].period === times[0]) {
          a.prior = pt.value;
          prior += pt.value;
        } else {
          a.current = pt.value;
          current += pt.value;
        }
        a.value = a.current! - a.prior!;
        groups.set(pt.label, a);
      }
      const delta = current - prior;
      points = [...groups.values()].sort((a, b) =>
        delta < 0 ? a.value - b.value : b.value - a.value,
      );
      requireThat(
        Math.abs(points.reduce((n, x) => n + x.value, 0) - delta) <
          Math.max(1, Math.abs(delta)) * 1e-8,
        "Contributions did not reconcile.",
      );
      result.chart = "bar";
      result.method = `Change by ${p.dimension} · ${times.join(" → ")}`;
      answer = `${title} changed by ${fmt(delta)} from ${fmt(prior)} to ${fmt(current)}. ${points[0].label} contributed ${fmt(points[0].value)} to the change.`;
      warnings.push(
        "Observed differences, not proven causes. Absent groups are treated as zero; check data coverage.",
      );
      break;
    }
    case "forecast": {
      await progress("Backtesting forecast");
      let out = forecast(points, p.horizon, p.grain);
      if (process.env.SCIENCE_PYTHON) {
        const origins = out.forecast.origins;
        const extra = await compute(
          { values, operation: "forecast", horizon: p.horizon, origins },
          predictions(p.horizon, origins),
          signal,
        );
        out = forecast(points, p.horizon, p.grain, extra);
        if (!Object.keys(extra).length)
          warnings.push("No additional forecast candidates passed validation.");
      }
      const coverage = out.forecast.scores[out.forecast.model].intervalCoverage;
      if (coverage == null || coverage < 0.9)
        warnings.push(
          "Historical interval coverage was below target or unavailable. Treat prediction ranges as exploratory.",
        );
      result.forecast = out.forecast;
      points.push(...out.future);
      answer = `${out.forecast.model} had the lowest rolling MAE. Estimated ${title} for ${out.future[0].label}: ${fmt(out.future[0].value)}.`;
      warnings.push(
        "Predictions assume historical patterns persist. Bounds use the 90th percentile of absolute backtest errors per horizon, not guaranteed coverage.",
      );
      break;
    }
    case "scenario":
      requireThat(Math.abs(p.percent) <= 10000, "Scenario exceeds bounds.");
      points = points.map((x) => ({
        label: x.label,
        value: x.value * (1 + p.percent / 100),
      }));
      answer = `Applying ${p.percent}% to ${title} gives ${fmt(points[0].value)} for ${first.label}. This is hypothetical, not a prediction.`;
      break;
    case "anomalies":
    case "statistics": {
      requireThat(
        values.length >= 4,
        "Group the measure into at least four observations.",
      );
      result.stats = stats(values);
      if (p.operation === "statistics" && process.env.SCIENCE_PYTHON) {
        Object.assign(
          result.stats,
          await compute(
            { values, operation: "statistics" },
            extraStats,
            signal,
          ),
        );
        warnings.push(
          "The t interval describes the mean of groups assuming independent, representative groups and approximately normal mean errors. Serial dependence may invalidate it.",
        );
      }
      if (p.operation === "anomalies") {
        const { mad, median } = result.stats;
        requireThat(mad > 0, "Not enough variation for a robust comparison.");
        points = points.filter(
          (x) => Math.abs(x.value - median) > 3.5 * 1.4826 * mad,
        );
        answer = `${points.length} groups exceeded 3.5 scaled median absolute deviations.`;
      } else
        answer = `Across ${points.length} groups, the mean is ${fmt(result.stats.mean)} and median is ${fmt(result.stats.median)}.`;
      break;
    }
    case "growth":
      requireThat(points.length >= 2, "At least two periods are needed.");
      answer = `${title} changed from ${fmt(first.value)} (${first.label}) to ${fmt(last.value)} (${last.label})${first.value > 0 ? ", a change of " + fmt(100 * (last.value / first.value - 1)) + "%" : ""}.`;
      break;
    case "correlation":
      warnings.push(
        "Pairwise complete observations only. Association does not establish causation.",
      );
      break;
    case "aggregate":
      if (points.length > 1 && p.order === "chronological")
        answer = `${title} went from ${fmt(first.value)} in ${first.label} to ${fmt(last.value)} in ${last.label}.`;
      else if (points.length > 1)
        answer = `${first.label} has the ${p.order} ${title} at ${fmt(first.value)}.`;
  }
  if (definition)
    answer = definition.name + " (" + definition.unit + ") · " + answer;
  result.answer = answer[0].toUpperCase() + answer.slice(1);
  result.points = points;
  result.evidence!.grounding = verifyClaims(result, p, inputs, reported);
  result.evidence!.ms = Date.now() - start;
  return result;
}
