import { mean, median, linearRegression, quantile } from "simple-statistics";
import type { Point, Result } from "./types";
import { requireThat } from "./auth";
export function forecast(history: Point[], h: number, grain: string) {
  const values = history.map((x) => x.value),
    n = values.length,
    season =
      grain === "month"
        ? 12
        : grain === "quarter"
          ? 4
          : grain === "day"
            ? 7
            : 0;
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
  const scores: NonNullable<Result["forecast"]>["scores"] = {},
    errors: Record<string, number[][]> = {};
  let model = "Naive";
  for (const [name, fn] of Object.entries(methods)) {
    const e: number[][] = Array.from({ length: h }, () => []);
    let total = 0,
      scaled = 0,
      valid = 0,
      covered = 0,
      evaluated = 0;
    for (let i = n - h - origins + 1; i <= n - h; i++) {
      const train = values.slice(0, i);
      const scale = mean(train.slice(1).map((v, j) => Math.abs(v - train[j])));
      for (let k = 0; k < h; k++) {
        const error = Math.abs(fn(train, k + 1) - values[i + k]);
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
        total += Math.abs(values[i + k]);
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
  return { future, forecast: { model, scores, origins } };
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
