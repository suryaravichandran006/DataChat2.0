import { z } from "zod";
import { requireThat } from "./auth";
import { plan, type Catalog, type Result } from "./types";
import { workflow } from "./workflow";

export const rankedWorkflow = z.object({
  priorAction: z.enum(["other", "resize", "breakdown_first"]),
  ...workflow.shape,
});
export function isRanking(r?: Result) {
  const p = r?.plan;
  return !!(
    p &&
    p.operation === "aggregate" &&
    p.dimension &&
    p.grain === "none" &&
    p.order !== "chronological" &&
    r?.evidence?.grounding &&
    r.points?.length
  );
}

// Bind only evidence from the server-selected prior turn. The planner receives
// the plan and reference semantics, never the previous result rows.
export function bindRankedFollowup(
  graph: z.infer<typeof rankedWorkflow>,
  previous: Result,
  catalog: Catalog,
) {
  if (graph.priorAction === "other") return graph;
  const old = previous.plan!,
    evidence = previous.evidence!;
  requireThat(
    isRanking(previous) && evidence.version === catalog.graph?.version,
    "The prior ranking is unavailable. Run it again.",
  );
  const task = graph.steps[graph.primary]?.task;
  requireThat(
    graph.steps.length === 1 &&
      task &&
      graph.steps.every((s) => !s.task.clarification) &&
      task.operation === "aggregate",
    "Clarify which ranked result to use.",
  );
  const replace = (p: typeof old) => ({
    steps: [{ task: plan.parse(p), filterFrom: -1 }],
    primary: 0,
  });
  if (graph.priorAction === "resize")
    return replace({ ...old, limit: task.limit });
  const [first, second] = previous.points!;
  requireThat(
    evidence.uniqueFirst !== false &&
      first.label &&
      first.label !== "(missing)" &&
      Number.isFinite(first.value) &&
      (second
        ? old.order === "highest"
          ? first.value > second.value
          : first.value < second.value
        : evidence.uniqueFirst === true || !old.limit || old.limit > 1),
    "The prior ranking has no verified unique leader. Specify the category.",
  );
  requireThat(
    task.dimension &&
      task.dimension !== old.dimension &&
      catalog.fields.some((f) => f.name === task.dimension),
    "Choose a different field to break down the leading group.",
  );
  const filters = [...old.filters];
  for (const f of task.filters) {
    if (
      filters.some(
        (x) =>
          x.field === f.field &&
          x.operator === f.operator &&
          x.value === f.value,
      )
    )
      continue;
    requireThat(
      f.field === old.dimension &&
        f.operator === "=" &&
        f.value === first.label,
      "The proposed filter conflicts with the prior ranking.",
    );
  }
  requireThat(filters.length < 8, "The drill-down exceeds the filter budget.");
  filters.push({ field: old.dimension, operator: "=", value: first.label });
  return replace({
    ...old,
    filters,
    dimension: task.dimension,
    grain: task.grain,
    order: task.order,
    limit: task.limit,
  });
}
