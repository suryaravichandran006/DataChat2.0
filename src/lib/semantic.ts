import { execFile } from "node:child_process";
import { z } from "zod";
import { requireThat } from "./auth";
import { plan, type Catalog, type Plan } from "./types";

export const definition = z.object({
  name: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  unit: z.string().min(1),
  version: z.string().min(1),
  owner: z.string().min(1),
  metric: z.string(),
  aggregation: plan.shape.aggregation,
  secondary: z.string().default(""),
  filters: plan.shape.filters.default([]),
});
export type Metric = z.infer<typeof definition>;
export async function embed(texts: string[], signal?: AbortSignal) {
  const dir = process.env.SEMANTIC_MODEL_DIR;
  if (!dir) return;
  const data = await new Promise<string>((resolve, reject) => {
    const child = execFile(
      process.env.SCIENCE_PYTHON || "python3",
      ["-m", "backend.encode", dir],
      {
        signal,
        encoding: "utf8",
        maxBuffer: 32 * 1024 * 1024,
        timeout: 60000,
        killSignal: "SIGKILL",
        env: {
          NODE_ENV: process.env.NODE_ENV,
          PATH: process.env.PATH,
          TOKENIZERS_PARALLELISM: "false",
          OPENBLAS_NUM_THREADS: "1",
        },
      },
      (err, out) =>
        err ? reject(Error("Offline embedding failed")) : resolve(out),
    );
    child.stdin?.on("error", () =>
      reject(Error("Offline embedding unavailable")),
    );
    child.stdin?.end(JSON.stringify(texts));
  });
  return z
    .object({
      version: z.string(),
      vectors: z.array(z.array(z.number()).nonempty()).length(texts.length),
    })
    .parse(JSON.parse(data));
}
export async function indexCatalog(c: Catalog) {
  const metrics = c.metrics || [];
  const names = new Set<string>();
  for (const m of metrics) {
    for (const token of [m.name, ...m.aliases]) {
      requireThat(
        !names.has(token.toLowerCase()),
        "Duplicate business metric.",
      );
      names.add(token.toLowerCase());
    }
    for (const field of [
      m.metric,
      m.secondary,
      ...m.filters.map((f) => f.field),
    ].filter(Boolean))
      requireThat(
        c.fields.some((f) => f.name === field),
        "Business definition references an unavailable field.",
      );
  }
  c.index = await embed(
    c.fields.map((f) =>
      [
        f.name.replace(/[._]/g, " "),
        f.type,
        f.meaning,
        ...(f.aliases || []),
        ...metrics
          .filter((m) => [m.metric, m.secondary].includes(f.name))
          .flatMap((m) => [m.name, ...m.aliases, m.unit]),
      ]
        .filter(Boolean)
        .join(" "),
    ),
  );
  return c;
}
export async function semanticScores(
  c: Catalog,
  question: string,
  signal: AbortSignal,
) {
  if (!c.index) return;
  const q = await embed([question], signal);
  requireThat(
    q &&
      q.version === c.index.version &&
      c.index.vectors.length === c.fields.length,
    "Semantic index changed. Refresh the catalog.",
  );
  const [query] = q.vectors;
  return c.index.vectors.map((v) => {
    requireThat(v.length === query.length);
    return (
      v.reduce((s, x, i) => s + x * query[i], 0) /
      Math.max(1, Math.hypot(...v) * Math.hypot(...query))
    );
  });
}
export function bindDefinition(c: Catalog, p: Plan) {
  if (!p.metric.startsWith("@")) return { p };
  const metric = c.metrics?.find((m) => "@" + m.name === p.metric);
  requireThat(metric, "Unknown business definition.");
  requireThat(
    !["correlation", "contribution"].includes(p.operation),
    "This operation needs an explicit measure.",
  );
  const bound = plan.parse({
    ...p,
    metric: metric.metric,
    aggregation: metric.aggregation,
    secondary: metric.secondary,
    filters: [...metric.filters, ...p.filters],
  });
  return { p: bound, metric };
}

export function bindCalendar(c: Catalog, p: Plan): Plan {
  if (
    p.clarification ||
    !["forecast", "growth", "contribution"].includes(p.operation)
  )
    return p;
  const role = p.operation === "contribution" ? "secondary" : "dimension";
  const dates = c.fields.filter((f) => f.type === "date");
  const date = p[role] || (dates.length === 1 ? dates[0].name : "");
  requireThat(
    date && dates.some((f) => f.name === date),
    "Which date field should define the periods?",
  );
  const grain =
    p.grain === "none" && p.operation === "contribution"
      ? comparisonInterval(p, date)
      : p.grain;
  requireThat(grain !== "none", "Specify the time interval for this analysis.");
  return { ...p, grain, [role]: date, order: "chronological" };
}

// Link an expanded expression back to the named definition only when both
// the user's terminology and the formula resolve uniquely.
export function namedExpression(c: Catalog, p: Plan, question: string) {
  if (
    !c.metrics?.length ||
    p.clarification ||
    p.metric.startsWith("@") ||
    ["correlation", "contribution"].includes(p.operation)
  )
    return p;
  const normalize = (s: string) =>
    s
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  const text = " " + normalize(question) + " ";
  const matches = c.metrics.filter(
    (m) =>
      [m.name, ...m.aliases].some((n) => {
        const name = normalize(n);
        return name && text.includes(" " + name + " ");
      }) &&
      m.metric === p.metric &&
      m.aggregation === p.aggregation &&
      m.secondary === p.secondary,
  );
  requireThat(
    matches.length <= 1,
    "Several definitions match. Specify the business metric.",
  );
  return matches.length ? { ...p, metric: "@" + matches[0].name } : p;
}

// Infer a comparison interval only from two exact, calendar-aligned windows.
function comparisonInterval(p: Plan, date: string): Plan["grain"] {
  const bounds = p.filters.filter((f) => f.field === date);
  if (bounds.length !== 2) return "none";
  const start = bounds.find((f) => f.operator === ">="),
    end = bounds.find((f) => f.operator === "<" || f.operator === "<=");
  if (!start || !end) return "none";
  const a = new Date(start.value),
    b = new Date(end.value);
  if (
    !Number.isFinite(+a) ||
    !Number.isFinite(+b) ||
    a.toISOString().slice(0, 10) !== start.value ||
    b.toISOString().slice(0, 10) !== end.value
  )
    return "none";
  if (end.operator === "<=") b.setUTCDate(b.getUTCDate() + 1);
  if (+b > Date.now()) return "none";
  const days = (+b - +a) / 86400000;
  if (days === 2) return "day";
  if (days === 14 && a.getUTCDay() === 1) return "week";
  if (a.getUTCDate() !== 1 || b.getUTCDate() !== 1) return "none";
  const months =
    (b.getUTCFullYear() - a.getUTCFullYear()) * 12 +
    b.getUTCMonth() -
    a.getUTCMonth();
  if (months === 2) return "month";
  if (months === 6 && a.getUTCMonth() % 3 === 0) return "quarter";
  if (months === 24 && a.getUTCMonth() === 0) return "year";
  return "none";
}
