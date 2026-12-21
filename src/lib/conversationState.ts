import type { ConversationStateV2, CohortState } from "./objective";
import type { Catalog, Result } from "./types";

export function emptyState(
  sourceId: string,
  sourceVersion?: string,
): ConversationStateV2 {
  return {
    version: "2.0",
    sourceId,
    sourceVersion,
    activeDimensions: [],
    activeFilters: [],
    cohorts: {},
    activeBranch: {
      id: "baseline",
      label: "Baseline",
      filters: [],
    },
    branches: {
      baseline: {
        id: "baseline",
        label: "Baseline",
        filters: [],
      },
    },
    priorClaims: [],
    assumptions: [],
  };
}

// Revalidate stored state against the current source ID and schema version.
// Never carry stale references across disconnected/modified schemas or different sources.
export function loadValidState(
  prior: Result | undefined,
  sourceId: string,
  catalog: Catalog,
): ConversationStateV2 {
  const currentVersion =
    catalog.graph?.version ?? String(catalog.schemaVersion ?? "1");
  if (!prior?.state || prior.state.sourceId !== sourceId) {
    return emptyState(sourceId, currentVersion);
  }
  if (
    prior.state.sourceVersion &&
    prior.state.sourceVersion !== currentVersion
  ) {
    return emptyState(sourceId, currentVersion);
  }
  // Ensure every referenced field still exists in the authorized catalog.
  const validFields = new Set(catalog.fields.map((f) => f.name));
  const validFilters = prior.state.activeFilters.filter((f) =>
    validFields.has(f.field),
  );
  const validDims = prior.state.activeDimensions.filter((d) =>
    validFields.has(d),
  );
  const cohorts: Record<string, CohortState> = {};
  for (const [id, c] of Object.entries(prior.state.cohorts)) {
    if (validFields.has(c.field)) cohorts[id] = c;
  }
  return {
    ...prior.state,
    activeDimensions: validDims,
    activeFilters: validFilters,
    activeMetric:
      prior.state.activeMetric &&
      (prior.state.activeMetric.startsWith("@") ||
        validFields.has(prior.state.activeMetric))
        ? prior.state.activeMetric
        : undefined,
    cohorts,
  };
}

// Produce a safe, prompt-ready summary of prior state with NO raw cohort member IDs
// or sensitive row dumps. Only counts, labels, active scope, and branch names cross to the LLM.
export function sanitizeStateForPrompt(state?: ConversationStateV2) {
  if (!state) return undefined;
  return {
    activeMetric: state.activeMetric,
    activeAggregation: state.activeAggregation,
    activeSecondary: state.activeSecondary,
    activeDimensions: state.activeDimensions,
    activeTimeField: state.activeTimeField,
    activeGrain: state.activeGrain,
    activeFilters: state.activeFilters,
    activePeriodLabel: state.activePeriodLabel,
    activeTimeRange: state.activeTimeRange,
    activeDisplayLimit: state.activeDisplayLimit,
    activeRanking: state.activeRanking
      ? {
          dimension: state.activeRanking.dimension,
          metric: state.activeRanking.metric,
          order: state.activeRanking.order,
          uniqueFirst: state.activeRanking.uniqueFirst,
          leaderCount: state.activeRanking.tiedLeaders.length,
          itemCount: state.activeRanking.items.length,
          periodLabel: state.activeRanking.periodLabel,
          hasTop2: state.activeRanking.items.length >= 2,
          hasTop3: state.activeRanking.items.length >= 3,
          hasTop5: state.activeRanking.items.length >= 5,
        }
      : undefined,
    cohorts: Object.values(state.cohorts).map((c) => ({
      id: c.id,
      label: c.label,
      field: c.field,
      count: c.count,
      period: c.period,
      metric: c.metric,
    })),
    activeBranch: {
      id: state.activeBranch.id,
      label: state.activeBranch.label,
      parentId: state.activeBranch.parentId,
      excludedCohortId: state.activeBranch.excludedCohortId,
      hasParent: Boolean(state.activeBranch.parentId),
    },
    availableBranches: Object.values(state.branches).map((b) => ({
      id: b.id,
      label: b.label,
      hasForecast: Boolean(b.forecastSummary),
    })),
    priorClaimsCount: state.priorClaims.length,
    unresolvedIntent: state.unresolvedIntent,
  };
}
