import { z } from "zod";
import { plan, type Plan, type Result } from "./types";
import { requireThat } from "./auth";

export const workflow = z.object({
  steps: z
    .array(
      z.object({
        task: plan,
        // Select the unique leading dimension value from an earlier verified ranking.
        filterFrom: z.number().int().min(-1),
      }),
    )
    .min(1),
  primary: z.number().int().min(0),
});
type Workflow = z.infer<typeof workflow>;

export async function executeWorkflow(
  input: Workflow,
  execute: (p: Plan, signal: AbortSignal) => Promise<Result>,
  signal: AbortSignal,
) {
  const graph = workflow.parse(input);
  const budget = Number(process.env.ANALYSIS_QUERY_BUDGET || 32);
  requireThat(
    Number.isSafeInteger(budget) && graph.steps.length * 2 <= budget,
    "The investigation exceeds the database query budget.",
  );
  requireThat(graph.primary < graph.steps.length);
  const unique = new Set<string>();
  for (const [i, { task, filterFrom }] of graph.steps.entries()) {
    requireThat(
      !task.clarification,
      "A business definition or comparison period needs clarification.",
    );
    requireThat(filterFrom < i, "Invalid analytical dependency.");
    if (filterFrom >= 0) {
      const source = graph.steps[filterFrom].task;
      requireThat(
        source.operation === "aggregate" &&
          source.grain === "none" &&
          source.dimension &&
          source.order !== "chronological" &&
          !task.filters.some((f) => f.field === source.dimension),
        "A unique ranked category is required.",
      );
    }
    const key = JSON.stringify([task, filterFrom]);
    requireThat(!unique.has(key), "Repeated analytical plan stopped.");
    unique.add(key);
  }
  const stop = new AbortController();
  const combined = AbortSignal.any([signal, stop.signal]);
  const results: Result[] = [];
  const waiting = new Set(graph.steps.keys());
  try {
    while (waiting.size) {
      const batch = [...waiting]
        .filter(
          (i) =>
            graph.steps[i].filterFrom < 0 || results[graph.steps[i].filterFrom],
        )
        .slice(0, 2);
      requireThat(batch.length);
      await Promise.all(
        batch.map(async (i) => {
          combined.throwIfAborted();
          const { task, filterFrom } = graph.steps[i];
          const bound = graph.steps.some((step) => step.filterFrom === i);
          // Keep the runner-up to detect ties even when the requested display is top one.
          const p = {
            ...task,
            limit: bound && task.limit === 1 ? 2 : task.limit,
          };
          if (filterFrom >= 0) {
            const prior = results[filterFrom],
              [first, second] = prior.points || [];
            requireThat(
              prior.evidence &&
                first &&
                first.label !== "(missing)" &&
                (!second || first.value !== second.value),
              "The leading category is missing or tied. Clarify the selection.",
            );
            p.filters = [
              ...p.filters,
              {
                field: prior.plan!.dimension,
                operator: "=",
                value: first.label,
              },
            ];
          }
          results[i] = await execute(plan.parse(p), combined);
          requireThat(
            results[i].evidence,
            "A required operation could not be verified.",
          );
          waiting.delete(i);
        }),
      );
    }
    return results.map((r, i) =>
      graph.steps[i].task.limit === 1 && r.plan?.limit === 2
        ? { ...r, plan: { ...r.plan, limit: 1 }, points: r.points?.slice(0, 1) }
        : r,
    );
  } catch (e) {
    stop.abort();
    throw e;
  }
}
