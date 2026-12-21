import { z } from "zod";
import type { Usage } from "./modelPolicy";

export const failureClassSchema = z.enum([
  "missing_info",
  "forbidden",
  "unsupported",
  "incompatible_data",
  "resource_exhausted",
  "provider_error",
  "planning_failure",
  "internal_error",
]);
export type FailureClass = z.infer<typeof failureClassSchema>;

export const deliverableKindSchema = z.enum([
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
]);
export type DeliverableKind = z.infer<typeof deliverableKindSchema>;

export type DeliverableStatus =
  "satisfied" | "missing" | "partial" | "blocked" | "not_applicable";

export type Deliverable = {
  id: string;
  kind: DeliverableKind;
  description: string;
  required: boolean;
  status: DeliverableStatus;
  artifactIds: string[];
  verification: "verified" | "unverified" | "failed" | "skipped";
  reason?: string;
};

export type Goal = {
  summary: string;
  metrics: string[];
  dimensions: string[];
  timeAxis?: string;
  grain?: "day" | "week" | "month" | "quarter" | "year" | "none";
  comparisonMode?: string;
  horizon?: number;
  alpha?: number;
  visualPreference?: string;
  clauses: string[];
  deliverables: Deliverable[];
  ambiguities: string[];
  missingData: string[];
  unsupportedRequests: string[];
  failureClass?: FailureClass;
};

export type Exactness =
  "exact" | "sampled" | "estimated" | "approximate" | "predicted" | "partial";

export type ColumnType = "text" | "number" | "date" | "percent" | "boolean";

export type DatasetColumn = {
  key: string;
  label: string;
  type: ColumnType;
  unit?: string;
  decimals?: number;
};

export type DatasetRow = Record<string, string | number | boolean | null>;

export type DatasetSpec = {
  id: string;
  name: string;
  grain: string;
  exactness: Exactness;
  rowCount: number;
  totalRows?: number;
  truncated: boolean;
  columns: DatasetColumn[];
  rows: DatasetRow[];
  sort?: { key: string; dir: "asc" | "desc" };
  scope?: string;
  notes?: string[];
};

export type VisualType =
  | "none"
  | "horizontal_bar"
  | "bar"
  | "line"
  | "multi_line"
  | "forecast"
  | "diverging_bar"
  | "waterfall"
  | "stacked_bar"
  | "pareto"
  | "grouped_boxplot"
  | "scatter"
  | "binned_density"
  | "histogram"
  | "heatmap"
  | "scenario_comparison"
  | "error_bar"
  | "anomaly";

export type VisualSpec = {
  id: string;
  type: VisualType;
  title: string;
  subtitle?: string;
  datasetId: string;
  xField: string;
  yField: string;
  secondaryYField?: string;
  seriesField?: string;
  lowField?: string;
  highField?: string;
  predictedField?: string;
  expectedField?: string;
  flaggedField?: string;
  countField?: string;
  q1Field?: string;
  medianField?: string;
  q3Field?: string;
  minField?: string;
  maxField?: string;
  thresholdValue?: number;
  thresholdLabel?: string;
  boundaryIndex?: number;
  boundaryLabel?: string;
  unit?: string;
  xLabel?: string;
  yLabel?: string;
  secondaryYLabel?: string;
  zeroBaseline?: boolean;
  sort?: "asc" | "desc" | "none";
  annotations?: { label: string; x?: string | number; y?: string | number }[];
  altText: string;
  tableFallbackId: string;
};

export type ClaimRecord = {
  id: string;
  key: string;
  value: number | string;
  unit?: string;
  formatted: string;
  basis: string;
  scope?: string;
  artifactId?: string;
  verification: "verified" | "unverified" | "assumed" | "predicted";
};

export type ForecastFold = {
  model: string;
  origin: number;
  horizon: number;
  actual: number;
  predicted: number;
  error: number;
};

export type ModelScoreV2 = {
  model: string;
  mae: number;
  rmse: number;
  wape: number | null;
  mase: number | null;
  intervalCoverage: number | null;
  intervalHits: number;
  intervalTests: number;
  maeVsNaivePct: number | null;
  selectionSplit: "rolling_backtest";
  perHorizonMae?: number[];
};

export type ForecastArtifactV2 = {
  id: string;
  metric: string;
  timeField: string;
  grain: string;
  unit?: string;
  horizon: number;
  origins: number;
  selectedModel: string;
  selectionReason: string;
  naiveBaselineModel: string;
  projectedTotal: number | null;
  additive: boolean;
  futureDates: string[];
  projected: {
    date: string;
    value: number;
    low: number;
    high: number;
  }[];
  observedCount: number;
  observedStart: string;
  observedEnd: string;
  excludedPartialPeriod?: string;
  leaderboard: ModelScoreV2[];
  rejectedCandidates?: { model: string; reason: string }[];
  folds?: ForecastFold[];
  assumptions: string[];
  limitations: string[];
  branchLabel?: string;
  comparisonBranch?: {
    label: string;
    selectedModel: string;
    projectedTotal: number | null;
    projected: { date: string; value: number; low: number; high: number }[];
    deltaTotal: number | null;
    deltaPct: number | null;
  };
};

export type StatisticalGroupSummary = {
  group: string;
  n: number;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  mean: number;
  sd: number;
};

export type StatisticalTestArtifact = {
  id: string;
  family:
    | "pearson"
    | "spearman"
    | "kendall"
    | "welch_t"
    | "mann_whitney"
    | "chi_square"
    | "fisher"
    | "anova"
    | "kruskal"
    | "ols"
    | "proportion"
    | "descriptive";
  testName: string;
  xField: string;
  yField: string;
  pairCount: number;
  excludedCount: number;
  distinctX: number;
  distinctY: number;
  statistic: number | null;
  statisticLabel: string;
  effectSize: number | null;
  effectLabel: string;
  pValue: number | null;
  alpha: number;
  df?: number | null;
  ciLow?: number | null;
  ciHigh?: number | null;
  nullHypothesis: string;
  significant: boolean | null;
  direction?: string;
  plainConclusion: string;
  practicalInterpretation: string;
  assumptionChecks: {
    name: string;
    status: "ok" | "caution" | "violated";
    detail: string;
  }[];
  secondaryChecks?: {
    method: string;
    estimate: number | null;
    pValue: number | null;
    detail: string;
  }[];
  clusterCheck?: {
    clusterField: string;
    clusterCount: number;
    slope: number | null;
    se: number | null;
    pValue: number | null;
    detail: string;
  };
  nonlinearityCheck?: {
    method: string;
    pValue: number | null;
    detected: boolean;
    detail: string;
  };
  influentialCount?: number;
  groupDistributions?: StatisticalGroupSummary[];
  binnedPoints?: {
    xMid: number;
    xMin: number;
    xMax: number;
    yMean: number;
    yMedian: number;
    n: number;
  }[];
  coefficients?: {
    term: string;
    estimate: number;
    se: number;
    t: number;
    pValue: number;
  }[];
  rSquared?: number | null;
  limitations: string[];
};

export type DispersionRow = {
  rank: number;
  entity: string;
  periods: number;
  total: number;
  mean: number;
  sd: number;
  sampleSd: number;
  cvPercent: number | null;
  sampleCvPercent: number | null;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  tied?: boolean;
  flag?: string;
};

export type DispersionArtifact = {
  id: string;
  metric: string;
  entityField: string;
  timeField: string;
  grain: string;
  unit?: string;
  convention: "population" | "sample";
  periodStart: string;
  periodEnd: string;
  commonPeriodCount: number;
  commonPeriodsUsed: boolean;
  missingPolicy: string;
  partialPeriodPolicy: string;
  spreadPctPoints: number | null;
  ranking: DispersionRow[];
  monthlySeries?: { entity: string; period: string; value: number }[];
  notes: string[];
};

export type DecompositionArtifact = {
  id: string;
  method:
    | "period_contribution"
    | "volume_price_mix"
    | "pareto"
    | "concentration"
    | "profit_margin_check"
    | "multi_rank_compare";
  metric: string;
  unit?: string;
  priorPeriod?: string;
  currentPeriod?: string;
  priorTotal?: number;
  currentTotal?: number;
  reconciledDelta?: number;
  components?: {
    label: string;
    prior?: number;
    current?: number;
    delta: number;
    shareOfDeltaPct?: number | null;
  }[];
  pareto?: {
    thresholdPct: number;
    entityCount: number;
    totalEntities: number;
    actualCoveragePct: number;
    tiePolicy: string;
    totalValue: number;
    members: {
      rank: number;
      entity: string;
      value: number;
      sharePct: number;
      cumulativePct: number;
    }[];
  };
  concentration?: {
    periods: {
      period: string;
      entities: number;
      total: number;
      top1SharePct: number;
      top5SharePct: number;
      top10SharePct: number;
      top10PctSharePct: number;
      hhi: number;
      gini: number;
    }[];
    trendNote: string;
  };
  volumePriceMix?: {
    priorRevenue: number;
    currentRevenue: number;
    deltaRevenue: number;
    priorUnits: number;
    currentUnits: number;
    priorUnitPrice: number;
    currentUnitPrice: number;
    volumeEffect: number;
    priceEffect: number;
    interactionEffect: number;
    reconciled: boolean;
    primaryDriver: string;
  };
  marginPeriods?: {
    period: string;
    revenue: number;
    profit: number;
    marginPct: number | null;
    priorRevenue?: number;
    priorProfit?: number;
    priorMarginPct?: number | null;
    revenueUpProfitDown: boolean;
    revenueUpMarginDown: boolean;
  }[];
  multiRank?: {
    primaryMetric: string;
    primaryOrder: "highest" | "lowest";
    secondaryMetric: string;
    secondaryOrder: "highest" | "lowest";
    bothSatisfied: boolean;
    primaryLeader: { label: string; value: number; secondaryValue: number };
    secondaryLeader: { label: string; value: number; primaryValue: number };
    rows: {
      label: string;
      primaryValue: number;
      primaryRank: number;
      secondaryValue: number;
      secondaryRank: number;
      benchmarkDelta?: number;
    }[];
    comparatorLabel?: string;
    comparatorValue?: number;
  };
  assumptions: string[];
  notes: string[];
};

export type ScenarioArtifact = {
  id: string;
  kind: "drivers" | "cohort_loss" | "discontinue" | "redistribute";
  baselineLabel: string;
  baselineValue: number;
  projectedValue: number;
  multiplier: number | null;
  absoluteDelta: number;
  percentDelta: number | null;
  unit?: string;
  assumptions: { label: string; changePercent?: number; note?: string }[];
  secondaryImpacts?: {
    metric: string;
    baseline: number;
    projected: number;
    delta: number;
    percentDelta: number | null;
    unit?: string;
  }[];
  cohort?: {
    name: string;
    field: string;
    count: number;
    period?: string;
    metric: string;
  };
  zeroOrNegativeNote?: string;
  limitations: string[];
};

export type AnomalyArtifact = {
  id: string;
  metric: string;
  method: string;
  seasonal: boolean;
  threshold: number;
  baselineCount: number;
  flaggedCount: number;
  points: {
    label: string;
    observed: number;
    expected: number;
    deviation: number;
    score: number;
    flagged: boolean;
  }[];
  explanation: string;
};

export type SeasonalityArtifact = {
  id: string;
  metric: string;
  timeField: string;
  grain: string;
  groupField?: string;
  periodCount: number;
  fullCycles: number;
  sufficientHistory: boolean;
  strengthStatistic: number | null;
  pValue: number | null;
  peakPeriods: string[];
  troughPeriods: string[];
  indices: { period: string; mean: number; index: number; n: number }[];
  byGroup?: {
    group: string;
    period: string;
    mean: number;
    index: number;
    n: number;
  }[];
  notes: string[];
};

export type MLArtifact = {
  id: string;
  target: string;
  task: "regression" | "classification";
  splitStrategy: string;
  seed: number;
  rows: number;
  features: string[];
  baselineMetric: string;
  baselineScore: number;
  modelName: string;
  modelScore: number;
  improvesOverBaseline: boolean;
  featureImportances: { feature: string; importance: number }[];
  leakageChecks: string[];
  limitations: string[];
};

export type CohortState = {
  id: string;
  label: string;
  field: string;
  period?: string;
  metric: string;
  count: number;
  values: string[];
  createdByJobId?: string;
};

export type ConversationStateV2 = {
  version: "2.0";
  sourceId: string;
  sourceVersion?: string;
  activeMetric?: string;
  activeAggregation?: string;
  activeSecondary?: string;
  activeDimensions: string[];
  activeTimeField?: string;
  activeGrain?: string;
  activeFilters: {
    field: string;
    operator: string;
    value: string;
    fromDisplay?: boolean;
  }[];
  activePeriodLabel?: string;
  activeTimeRange?: { start: string; end: string; field: string };
  activeDisplayLimit?: number;
  activeRanking?: {
    dimension: string;
    metric: string;
    aggregation: string;
    order: "highest" | "lowest";
    uniqueFirst: boolean;
    tiedLeaders: string[];
    items: { label: string; value: number; rank: number }[];
    filters: { field: string; operator: string; value: string }[];
    periodLabel?: string;
  };
  cohorts: Record<string, CohortState>;
  activeBranch: {
    id: string;
    label: string;
    parentId?: string;
    excludedCohortId?: string;
    includedCohortId?: string;
    filters: { field: string; operator: string; value: string }[];
  };
  branches: Record<
    string,
    {
      id: string;
      label: string;
      parentId?: string;
      excludedCohortId?: string;
      includedCohortId?: string;
      filters: { field: string; operator: string; value: string }[];
      forecastSummary?: {
        selectedModel: string;
        projectedTotal: number | null;
        projected: { date: string; value: number; low: number; high: number }[];
      };
    }
  >;
  priorClaims: {
    text: string;
    metric?: string;
    entity?: string;
    value?: number;
    unit?: string;
    period?: string;
    jobId?: string;
  }[];
  assumptions: string[];
  unresolvedIntent?: string;
};

export type EnvelopeStatus =
  | "completed"
  | "partial"
  | "clarification"
  | "unsupported"
  | "denied"
  | "failed"
  | "expired"
  | "cancelled";

export type ResponseEnvelopeV2 = {
  schemaVersion: "2.0";
  status: EnvelopeStatus;
  failureClass?: FailureClass;
  objectiveCoverage: {
    goalSummary: string;
    deliverables: Deliverable[];
    complete: boolean;
    gapSummary?: string;
  };
  findings: {
    conclusion: string;
    statements: {
      id: string;
      text: string;
      evidenceIds: string[];
      kind:
        | "fact"
        | "inference"
        | "estimate"
        | "forecast"
        | "assumption"
        | "limitation"
        | "correction";
    }[];
    assumptions: string[];
    warnings: string[];
    uncertainty: string[];
    limitations: string[];
    followups?: string[];
  };
  datasets: DatasetSpec[];
  visuals: VisualSpec[];
  claims: ClaimRecord[];
  specialized?: {
    forecast?: ForecastArtifactV2;
    statistics?: StatisticalTestArtifact;
    dispersion?: DispersionArtifact;
    decomposition?: DecompositionArtifact;
    scenario?: ScenarioArtifact;
    anomaly?: AnomalyArtifact;
    seasonality?: SeasonalityArtifact;
    ml?: MLArtifact;
  };
  provenance: {
    source: string;
    sourceVersion?: string;
    asOf: string;
    currency?: string;
    grain?: string;
    queryFingerprint?: string;
    operations: {
      id: string;
      tool: string;
      grain: string;
      matched: number;
      exactness: Exactness;
      checked: string;
      query?: string;
    }[];
    controls: { name: string; passed: boolean; detail: string }[];
    usage: Usage[];
    totalTokens: number;
    totalMs: number;
    snapshotNote?: string;
    exportFormats: ("csv" | "json" | "xlsx")[];
  };
};
