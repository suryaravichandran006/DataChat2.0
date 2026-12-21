import { requireThat, hash } from "./auth";
import type { Plan, Point, Result } from "./types";

const close = (x: number, y: number) =>
  Number.isFinite(x) &&
  Number.isFinite(y) &&
  Math.abs(x - y) <= Math.max(1, Math.abs(x), Math.abs(y)) * 1e-10;
const orderedMedian = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b);
  return (v[Math.floor((v.length - 1) / 2)] + v[Math.floor(v.length / 2)]) / 2;
};
export const display = (v: number) =>
  v.toLocaleString("en-US", { maximumFractionDigits: 4 });
export function verifyClaims(
  r: Result,
  p: Plan,
  inputs: (Point & { period?: string })[],
  reported: number[],
) {
  const evidence = r.evidence;
  requireThat(evidence && inputs.length, "No analytical witness.");
  const id = hash(
    JSON.stringify([evidence.query, p, evidence.source, evidence.asOf, inputs]),
  );
  const claims: { key: string; value: number; basis: string }[] = [];
  const add = (key: string, value: number, basis: string) => {
    requireThat(
      Number.isFinite(value),
      "A derived value is outside numerical bounds.",
    );
    claims.push({ key, value, basis });
  };
  const points = r.points || [];
  const values = inputs.map((x) => x.value);
  const first = inputs[0],
    last = inputs.at(-1)!;
  if (p.operation === "contribution") {
    const periods = [...new Set(inputs.map((x) => x.period))].sort();
    requireThat(
      periods.length === 2 && periods.every(Boolean),
      "Missing comparison evidence.",
    );
    const groups = new Map<string, Map<string, number>>();
    for (const x of inputs) {
      const group = groups.get(x.label) ?? new Map<string, number>();
      requireThat(!group.has(x.period!), "Duplicate observation.");
      group.set(x.period!, x.value);
      groups.set(x.label, group);
    }
    requireThat(points.length === groups.size, "Missing contribution group.");
    for (const point of points) {
      const group = groups.get(point.label);
      requireThat(
        group &&
          close(group.get(periods[0]!) ?? 0, point.prior!) &&
          close(group.get(periods[1]!) ?? 0, point.current!),
        "Contribution evidence mismatch.",
      );
      groups.delete(point.label);
    }
    const prior = points.reduce((a, x) => a + x.prior!, 0),
      current = points.reduce((a, x) => a + x.current!, 0);
    for (const x of points)
      requireThat(
        close(x.value, x.current! - x.prior!),
        "Contribution mismatch.",
      );
    add("prior", prior, "sum of prior groups");
    add("current", current, "sum of current groups");
    add("delta", current - prior, "difference of periods");
    add("leading contribution", points[0].value, "group delta");
  } else if (p.operation === "scenario") {
    requireThat(points.length === inputs.length);
    points.forEach((x, i) =>
      requireThat(
        close(x.value, values[i] + (values[i] * p.percent) / 100),
        "Scenario mismatch.",
      ),
    );
    add("assumption", p.percent, "plan percent");
    add("scenario", points[0].value, "observed plus change");
  } else if (p.operation === "forecast") {
    const future = points.filter((x) => x.predicted);
    const scores = r.forecast?.scores;
    requireThat(
      r.forecast &&
        scores &&
        future.length === p.horizon &&
        scores[r.forecast.model].mae ===
          Math.min(...Object.values(scores).map((x) => x.mae)),
      "Forecast selection mismatch.",
    );
    for (const item of future)
      requireThat(
        Number.isFinite(item.low) &&
          Number.isFinite(item.high) &&
          item.low! <= item.value &&
          item.high! >= item.value,
        "Invalid prediction range.",
      );
    add("forecast", future[0].value, r.forecast.model + " horizon one");
  } else if (p.operation === "statistics" || p.operation === "anomalies") {
    const mid = orderedMedian(values),
      mean = values.reduce((v, x, i) => v + (x - v) / (i + 1), 0);
    requireThat(
      r.stats && close(mid, r.stats.median) && close(mean, r.stats.mean),
      "Summary mismatch.",
    );
    if (p.operation === "statistics") {
      add("groups", inputs.length, "full series");
      add("mean", mean, "incremental mean");
      add("median", mid, "ordered midpoint");
    } else {
      const mad = orderedMedian(values.map((x) => Math.abs(x - mid)));
      const hits = inputs.filter(
        (x) => Math.abs(x.value - mid) / (1.4826 * mad) > 3.5,
      );
      requireThat(
        hits.length === points.length &&
          hits.every((x, i) => x.label === points[i].label),
        "Anomaly set mismatch.",
      );
      add("outliers", hits.length, "recomputed robust threshold");
      add("threshold", 3.5, "MAD rule");
    }
  } else {
    if (p.order !== "chronological")
      requireThat(
        values.every(
          (x, i) =>
            !i ||
            (p.order === "highest" ? values[i - 1] >= x : values[i - 1] <= x),
        ),
        "Rank mismatch.",
      );
    add("first", first.value, "result position 1");
    if (p.order === "chronological" && inputs.length > 1)
      add("last", last.value, "final result position");
    if (p.operation === "growth" && first.value > 0)
      add(
        "growth",
        (100 * (last.value - first.value)) / first.value,
        "relative change",
      );
  }
  for (const value of reported)
    requireThat(
      claims.some(
        (c) => close(c.value, value) && display(c.value) === display(value),
      ),
      "Unsupported numerical claim.",
    );
  const numbers = (text: string) =>
    text.match(
      /(?<![\p{L}\p{N}_])[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:e[+-]?\d+)?(?![\p{L}\p{N}_])/giu,
    ) ?? [];
  const rendered = new Set(numbers(r.answer));
  const allowed = new Set(
    [
      p.metric,
      p.secondary,
      evidence.definition?.unit,
      evidence.definition?.name,
      first.label,
      last.label,
      points[0]?.label,
      points.find((x) => x.predicted)?.label,
    ].flatMap((x) => numbers(x || "")),
  );
  for (const c of claims) {
    allowed.add(display(c.value));
    allowed.add(String(c.value));
    requireThat(
      rendered.has(display(c.value)) || rendered.has(String(c.value)),
      "Reported value differs from the verified calculation.",
    );
  }
  requireThat(
    [...rendered].every((x) => allowed.has(x)),
    "Unverified number in answer.",
  );
  return {
    id,
    operation: p.operation,
    unit: evidence.definition?.unit,
    filters: p.filters,
    claims,
  };
}
