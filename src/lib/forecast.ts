import { mean, median, linearRegression, quantile } from "simple-statistics";
import type { Point, Result } from "./types";
import type {
  ForecastArtifactV2,
  ForecastFold,
  ModelScoreV2,
} from "./objective";
import { requireThat } from "./auth";

export function forecastSeason(grain: string): number {
  return grain === "month"
    ? 12
    : grain === "quarter"
      ? 4
      : grain === "day"
        ? 7
        : 0;
}

export function forecast(
  history: Point[],
  h: number,
  grain: string,
  extra: Record<string, number[][]> = {},
) {
  const detailed = forecastDetailed(history, h, grain, extra);
  return { future: detailed.future, forecast: detailed.forecast };
}

export function forecastDetailed(
  history: Point[],
  h: number,
  grain: string,
  extra: Record<string, number[][]> = {},
  options?: {
    metric?: string;
    timeField?: string;
    unit?: string;
    additive?: boolean;
    excludedPartialPeriod?: string;
    rejectedCandidates?: { model: string; reason: string }[];
    branchLabel?: string;
  },
) {
  const values = history.map((x) => x.value),
    n = values.length,
    season = forecastSeason(grain);
  requireThat(
    n >= Math.max(16, h + 13),
    "Forecast needs more complete periods for training and backtesting.",
  );
  function date(i: number) {
    const t = new Date(history[0].label);
    requireThat(isFinite(+t), "A dated series is required.");
    if (grain === "week" || grain === "day")
      t.setUTCDate(t.getUTCDate() + i * (grain === "day" ? 1 : 7));
    else
      t.setUTCMonth(
        t.getUTCMonth() +
          i * (grain === "year" ? 12 : grain === "quarter" ? 3 : 1),
      );
    return t.toISOString().slice(0, 10);
  }
  requireThat(
    history.every((p, i) => p.label === date(i)) &&
      Date.parse(date(n)) <= Date.now(),
    "Forecast needs consecutive, completed time periods. Exclude the current period or fill data gaps.",
  );
  const methods: Record<string, (x: number[], step: number) => number> = {
    Naive: (x) => x[x.length - 1],
    "Moving mean": (x) => mean(x.slice(-3)),
    Smoothing: (x) => x.reduce((a, b) => 0.3 * b + 0.7 * a),
    Trend: (x, k) => {
      const { m, b } = linearRegression(x.map((v, i) => [i, v]));
      return b + m * (x.length + k - 1);
    },
  };
  const origins = Math.min(12, n - h - 7);
  if (season && n - h - origins + 1 >= season)
    methods.Seasonal = (x, k) => x[x.length - season + ((k - 1) % season)];
  for (const [name, predictions] of Object.entries(extra)) {
    requireThat(!Object.hasOwn(methods, name));
    methods[name] = (train, step) =>
      predictions[
        train.length === n ? origins : train.length - (n - h - origins + 1)
      ][step - 1];
  }
  const scores: NonNullable<Result["forecast"]>["scores"] = {},
    errors: Record<string, number[][]> = {},
    hitsByModel: Record<string, number> = {},
    folds: ForecastFold[] = [],
    perHorizonMaeByModel: Record<string, number[]> = {};
  let model = "Naive";
  for (const [name, fn] of Object.entries(methods)) {
    const e: number[][] = Array.from({ length: h }, () => []);
    let total = 0,
      scaled = 0,
      valid = 0,
      covered = 0,
      evaluated = 0;
    const startOrigin = n - h - origins + 1;
    for (let i = startOrigin; i <= n - h; i++) {
      const train = values.slice(0, i);
      const scale = mean(train.slice(1).map((v, j) => Math.abs(v - train[j])));
      for (let k = 0; k < h; k++) {
        const predicted = fn(train, k + 1);
        const actual = values[i + k];
        const error = Math.abs(predicted - actual);
        folds.push({
          model: name,
          origin: i - startOrigin,
          horizon: k + 1,
          actual,
          predicted,
          error: predicted - actual,
        });
        if (scale > 0) {
          scaled += error / scale;
          valid++;
        }
        // Only errors whose observations were available at this origin may calibrate bounds.
        const prior = e[k].slice(0, Math.max(0, e[k].length - k));
        if (prior.length >= 3) {
          evaluated++;
          if (error <= quantile(prior, 0.9)) covered++;
        }
        e[k].push(error);
        total += Math.abs(actual);
      }
    }
    const all = e.flat(),
      mae = mean(all);
    scores[name] = {
      mae,
      mase: valid === all.length ? scaled / valid : null,
      intervalCoverage: evaluated ? covered / evaluated : null,
      intervalTests: evaluated,
      rmse: Math.sqrt(mean(all.map((x) => x * x))),
      wape: total ? (mae * all.length) / total : null,
    };
    hitsByModel[name] = covered;
    perHorizonMaeByModel[name] = e.map((arr) => mean(arr));
    errors[name] = e;
    if (mae < scores[model].mae) model = name;
  }
  const future = errors[model].map((e, i) => {
    const value = methods[model](values, i + 1),
      width = quantile(e, 0.9);
    return {
      label: date(n + i),
      value,
      low: value - width,
      high: value + width,
      predicted: true,
    };
  });
  const naiveMae = scores.Naive.mae;
  const leaderboard: ModelScoreV2[] = Object.entries(scores)
    .map(([name, s]) => ({
      model: name,
      mae: s.mae,
      rmse: s.rmse,
      wape: s.wape,
      mase: s.mase,
      intervalCoverage: s.intervalCoverage,
      intervalHits: hitsByModel[name],
      intervalTests: s.intervalTests,
      maeVsNaivePct:
        naiveMae > 0 ? ((s.mae - naiveMae) / naiveMae) * 100 : null,
      selectionSplit: "rolling_backtest" as const,
      perHorizonMae: perHorizonMaeByModel[name],
    }))
    .sort((a, b) => a.mae - b.mae);

  const additive = options?.additive !== false;
  // Always sum unrounded point values; NEVER sum interval endpoints.
  const projectedTotal = additive
    ? future.reduce((sum, p) => sum + p.value, 0)
    : null;
  const winner = leaderboard[0];
  const naiveDelta =
    winner.maeVsNaivePct !== null && winner.model !== "Naive"
      ? winner.maeVsNaivePct < 0
        ? `reducing MAE by ${Math.abs(winner.maeVsNaivePct).toFixed(1)}% versus the Naive baseline`
        : `matching the Naive baseline`
      : "selected as the simplest baseline on tied or lowest error";
  const artifact: ForecastArtifactV2 = {
    id: `forecast-${options?.branchLabel || "main"}`,
    metric: options?.metric || "metric",
    timeField: options?.timeField || "date",
    grain,
    unit: options?.unit,
    horizon: h,
    origins,
    selectedModel: model,
    selectionReason: `Lowest rolling-origin backtest MAE (${winner.mae.toFixed(2)}) across ${origins} origins and ${h} horizon steps, ${naiveDelta}.`,
    naiveBaselineModel: "Naive",
    projectedTotal,
    additive,
    futureDates: future.map((p) => p.label),
    projected: future.map((p) => ({
      date: p.label,
      value: p.value,
      low: p.low,
      high: p.high,
    })),
    observedCount: n,
    observedStart: history[0].label,
    observedEnd: history[n - 1].label,
    excludedPartialPeriod: options?.excludedPartialPeriod,
    leaderboard,
    rejectedCandidates: options?.rejectedCandidates,
    folds,
    assumptions: [
      `Forecast assumes historical ${grain} patterns continue without structural breaks.`,
      "Model selection and error scores come from expanding-window rolling backtests on the same observed series (not an untouched future holdout).",
      "Prediction bounds use the 90th percentile of absolute backtest errors per forecast horizon.",
      ...(additive
        ? [
            "The projected multi-period total sums unrounded point forecasts. Prediction interval endpoints are never summed to form a total interval.",
          ]
        : []),
    ],
    limitations: [
      winner.intervalCoverage === null || winner.intervalCoverage < 0.9
        ? `Empirical historical interval coverage was ${winner.intervalHits}/${winner.intervalTests}${winner.intervalCoverage !== null ? ` (${(winner.intervalCoverage * 100).toFixed(1)}%)` : ""}, below the nominal 90% target. Treat interval bands as exploratory.`
        : `Empirical historical interval coverage was ${winner.intervalHits}/${winner.intervalTests} (${(winner.intervalCoverage * 100).toFixed(1)}%) on rolling backtests.`,
      "External drivers (pricing changes, promotions, outages, market shifts) are not modeled.",
    ],
    branchLabel: options?.branchLabel,
  };
  return { future, forecast: { model, scores, origins }, artifact };
}

// Independently recompute MAE, RMSE, and WAPE from stored validation folds.
export function verifyForecastFolds(artifact: ForecastArtifactV2): {
  passed: boolean;
  detail: string;
} {
  if (!artifact.folds?.length) {
    return { passed: false, detail: "Missing validation fold records." };
  }
  const byModel = new Map<string, ForecastFold[]>();
  for (const fold of artifact.folds) {
    const list = byModel.get(fold.model) ?? [];
    list.push(fold);
    byModel.set(fold.model, list);
  }
  for (const row of artifact.leaderboard) {
    const mfolds = byModel.get(row.model);
    if (!mfolds?.length) {
      return {
        passed: false,
        detail: `Missing fold records for candidate ${row.model}.`,
      };
    }
    const absErrors = mfolds.map((f) => Math.abs(f.predicted - f.actual));
    const mae = absErrors.reduce((a, b) => a + b, 0) / absErrors.length;
    const rmse = Math.sqrt(
      absErrors.reduce((a, b) => a + b * b, 0) / absErrors.length,
    );
    const totalActual = mfolds.reduce((a, f) => a + Math.abs(f.actual), 0);
    const wape =
      totalActual > 0
        ? absErrors.reduce((a, b) => a + b, 0) / totalActual
        : null;
    const close = (a: number, b: number) =>
      Math.abs(a - b) <= Math.max(1, Math.abs(a), Math.abs(b)) * 1e-8;
    if (!close(mae, row.mae) || !close(rmse, row.rmse)) {
      return {
        passed: false,
        detail: `Recomputed error metrics disagreed for ${row.model}.`,
      };
    }
    if (
      (wape === null) !== (row.wape === null) ||
      (wape !== null && row.wape !== null && !close(wape, row.wape))
    ) {
      return {
        passed: false,
        detail: `Recomputed WAPE disagreed for ${row.model}.`,
      };
    }
  }
  if (artifact.additive && artifact.projectedTotal !== null) {
    const sum = artifact.projected.reduce((s, p) => s + p.value, 0);
    if (
      Math.abs(sum - artifact.projectedTotal) >
      Math.max(1, Math.abs(sum)) * 1e-8
    ) {
      return {
        passed: false,
        detail:
          "Projected total did not match sum of unrounded forecast points.",
      };
    }
  }
  return {
    passed: true,
    detail: `Independently recomputed MAE, RMSE, and WAPE from ${artifact.folds.length} validation fold rows across ${artifact.leaderboard.length} candidate models.`,
  };
}

export function stats(x: number[]) {
  const mid = median(x),
    mad = median(x.map((v) => Math.abs(v - mid)));
  return {
    mean: mean(x),
    median: mid,
    mad,
    p25: quantile(x, 0.25),
    p75: quantile(x, 0.75),
    minimum: Math.min(...x),
    maximum: Math.max(...x),
  };
}
