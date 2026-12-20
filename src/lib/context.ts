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

export function contextFor(question: string, c: Catalog, previous?: Plan) {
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
  const candidates = c.fields.map(({ name, type, aliases }) => ({
    name,
    type,
    aliases,
    tokens: words([name, ...(aliases || [])].join(" ")),
  }));
  const freq = new Map<string, number>();
  for (const { tokens } of candidates)
    for (const token of tokens) freq.set(token, (freq.get(token) || 0) + 1);
  const ranked = candidates
    .map(({ tokens, ...field }) => {
      let score = pinned.has(field.name) ? 1e9 : 0;
      for (const token of tokens)
        if (terms.has(token))
          score += Math.log(1 + candidates.length / freq.get(token)!);
      return { field, score };
    })
    .sort((a, b) => b.score - a.score);
  const fields = [];
  const tables = new Set([c.table]);
  let budget = 7200;
  for (const { field } of ranked) {
    const size = JSON.stringify(field).length + 1;
    if (size > budget) {
      requireThat(
        !pinned.has(field.name),
        "Follow-up context exceeds the planning budget.",
      );
      continue;
    }
    budget -= size;
    fields.push(field);
    tables.add(field.name.split(".")[0]);
  }
  const relationships = c.graph?.edges.filter(
    (e) => tables.has(e.parent) && tables.has(e.child),
  );
  return {
    table: c.table,
    fields,
    relationships,
    partialCatalog: fields.length < c.fields.length,
  };
}
