import type { Catalog, Plan } from "./types";
import { requireThat } from "./auth";

const words = (s: string) =>
  new Set(
    s
      .normalize("NFKC")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean),
  );

export function contextFor(
  question: string,
  c: Catalog,
  previous?: Plan,
  similarities?: number[],
) {
  const pinned = new Set(
    previous
      ? [
          previous.metric,
          previous.dimension,
          previous.secondary,
          ...previous.filters.map((f) => f.field),
        ]
      : [],
  );
  const terms = words(question);
  // Traverse only approved edges. Candidate relationships cannot authorize
  // a lookup, even when the target has a high semantic score.
  const edges = c.graph?.edges ?? [];
  type Edge = (typeof edges)[number];
  const outgoing = new Map<string, Edge[]>(),
    parents = new Map<string, Edge>();
  for (const edge of edges) {
    const list = outgoing.get(edge.child) ?? [];
    list.push(edge);
    outgoing.set(edge.child, list);
  }
  const queue = [c.table];
  for (const table of queue) {
    for (const edge of outgoing.get(table) ?? []) {
      if (edge.parent === c.table || parents.has(edge.parent)) continue;
      parents.set(edge.parent, edge);
      queue.push(edge.parent);
    }
  }
  const reachable = (name: string) => {
    const table = name.split(".")[0];
    return !c.graph || table === c.table || parents.has(table);
  };
  const candidates = c.fields.map(({ name, type, aliases, meaning }, i) => ({
    meaning,
    similarity: similarities?.[i] || 0,
    name,
    type,
    aliases,
    tokens: words([name, meaning || "", ...(aliases || [])].join(" ")),
  }));
  const freq = new Map<string, number>();
  for (const { tokens } of candidates)
    for (const token of tokens) freq.set(token, (freq.get(token) || 0) + 1);
  const weight = (tokens: Set<string>) => {
    let score = 0;
    for (const token of tokens)
      if (terms.has(token))
        score += Math.log(1 + candidates.length / (freq.get(token) || 1));
    return score;
  };
  const metricRank = (c.metrics || [])
    .map(({ name, aliases, unit, aggregation, metric, secondary, version }) => {
      const entry = {
        name: "@" + name,
        aliases,
        unit,
        aggregation,
        metric,
        secondary,
        version,
      };
      const score = pinned.has(entry.name)
        ? 1e9
        : weight(words([name, ...aliases, unit].join(" ")));
      return { entry, score };
    })
    .sort((a, b) => b.score - a.score);
  const metrics = [];
  let definitionSpace = 1800;
  for (const { entry, score } of metricRank) {
    const size = JSON.stringify(entry).length + 1;
    if (
      size > definitionSpace ||
      [entry.metric, entry.secondary].some((f) => f && !reachable(f))
    ) {
      requireThat(
        !pinned.has(entry.name),
        "Previous metric is unavailable in the current catalog.",
      );
      continue;
    }
    metrics.push(entry);
    definitionSpace -= size;
    if (score > 0) {
      if (entry.metric) pinned.add(entry.metric);
      if (entry.secondary) pinned.add(entry.secondary);
    }
  }
  const ranked = candidates
    .filter((x) => reachable(x.name))
    .map(({ tokens, similarity, ...field }) => {
      let score = pinned.has(field.name) ? 1e9 : 0;
      score += similarity * 6;
      score += weight(tokens);
      return { field, score };
    })
    .sort((a, b) => b.score - a.score);
  const fields = [];
  const tables = new Set([c.table]);
  let budget = 7200;
  const requiredEdges = new Set<Edge>();
  const cost = (e: Edge) => JSON.stringify(e).length + 1;
  let remainingEdges = 1800;
  for (const { field } of ranked) {
    const size = JSON.stringify(field).length + 1;
    const path: Edge[] = [];
    let table = field.name.split(".")[0];
    while (parents.has(table) && !tables.has(table)) {
      const edge = parents.get(table)!;
      path.push(edge);
      table = edge.child;
    }
    const extra = path.reduce((n, e) => n + cost(e), 0);
    if (size > budget || extra > remainingEdges) {
      requireThat(
        !pinned.has(field.name),
        "Follow-up context exceeds the planning budget.",
      );
      continue;
    }
    remainingEdges -= extra;
    for (const e of path) {
      requiredEdges.add(e);
      tables.add(e.parent);
    }
    budget -= size;
    fields.push(field);
    tables.add(field.name.split(".")[0]);
  }
  // Retain competing paths when they fit. The compiler always checks
  // ambiguity against the complete graph independently of this projection.
  for (const edge of edges) {
    if (
      !requiredEdges.has(edge) &&
      tables.has(edge.parent) &&
      tables.has(edge.child) &&
      cost(edge) <= remainingEdges
    ) {
      requiredEdges.add(edge);
      remainingEdges -= cost(edge);
    }
  }
  return {
    table: c.table,
    fields,
    relationships: c.graph
      ? edges.filter((e) => requiredEdges.has(e))
      : undefined,
    metrics: c.metrics ? metrics : undefined,
    partialCatalog:
      fields.length < c.fields.length ||
      requiredEdges.size < edges.length ||
      metrics.length < metricRank.length,
  };
}
