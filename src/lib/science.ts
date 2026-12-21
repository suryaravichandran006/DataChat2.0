import { execFile } from "node:child_process";
import { z } from "zod";
import { requireThat } from "./auth";

export async function compute<T>(
  payload: object,
  schema: z.ZodType<T>,
  signal: AbortSignal,
) {
  const program = process.env.SCIENCE_PYTHON;
  requireThat(program, "Advanced analysis is unavailable.");
  const raw = await new Promise<string>((resolve, reject) => {
    const child = execFile(
      program,
      ["-m", "backend.science"],
      {
        signal,
        timeout: 45000,
        killSignal: "SIGKILL",
        maxBuffer: 16 * 1024 * 1024,
        encoding: "utf8",
        env: {
          NODE_ENV: process.env.NODE_ENV,
          PATH: process.env.PATH,
          OPENBLAS_NUM_THREADS: "1",
          OMP_NUM_THREADS: "1",
          MKL_NUM_THREADS: "1",
        },
      },
      (err, out) =>
        err ? reject(Error("Analytical process failed")) : resolve(out),
    );
    child.stdin?.on("error", () => reject(Error("Analytical process closed")));
    child.stdin?.end(JSON.stringify(payload));
  });
  return schema.parse(JSON.parse(raw));
}

export const extraStats = z.record(z.string(), z.number().finite());

export const predictions = (h: number, k: number) =>
  z.record(
    z.string(),
    z.array(z.array(z.number().finite()).length(h)).length(k + 1),
  );

export const forecastDetailedSchema = z.object({
  candidates: z.record(z.string(), z.array(z.array(z.number().finite()))),
  folds: z.record(
    z.string(),
    z.array(
      z.object({
        origin: z.number().int(),
        horizon: z.number().int(),
        actual: z.number().finite(),
        predicted: z.number().finite(),
        error: z.number().finite(),
      }),
    ),
  ),
  rejected: z.array(z.object({ model: z.string(), reason: z.string() })),
});

export const cvCheckSchema = z.array(
  z.object({
    entity: z.string(),
    n: z.number().int(),
    total: z.number().finite(),
    mean: z.number().finite(),
    popSd: z.number().finite(),
    sampleSd: z.number().finite(),
    popCv: z.number().finite().nullable(),
    sampleCv: z.number().finite().nullable(),
    min: z.number().finite(),
    q1: z.number().finite(),
    median: z.number().finite(),
    q3: z.number().finite(),
    max: z.number().finite(),
  }),
);

export const correlationTestSchema = z.object({
  pairCount: z.number().int(),
  distinctX: z.number().int(),
  distinctY: z.number().int(),
  constantX: z.boolean(),
  constantY: z.boolean(),
  pearsonR: z.number().finite().nullable(),
  pearsonP: z.number().finite().nullable(),
  pearsonCiLow: z.number().finite().nullable(),
  pearsonCiHigh: z.number().finite().nullable(),
  spearmanRho: z.number().finite().nullable(),
  spearmanP: z.number().finite().nullable(),
  kendallTau: z.number().finite().nullable(),
  kendallP: z.number().finite().nullable(),
  xNormalityP: z.number().finite().nullable(),
  yNormalityP: z.number().finite().nullable(),
  normalityMethod: z.string().nullable(),
  nonlinearityP: z.number().finite().nullable(),
  nonlinearityDetected: z.boolean(),
  influentialCount: z.number().int(),
  clusterCount: z.number().int().nullable(),
  clusterSlope: z.number().finite().nullable(),
  clusterSe: z.number().finite().nullable(),
  clusterP: z.number().finite().nullable(),
  groupDistributions: z
    .array(
      z.object({
        group: z.string(),
        n: z.number().int(),
        min: z.number().finite(),
        q1: z.number().finite(),
        median: z.number().finite(),
        q3: z.number().finite(),
        max: z.number().finite(),
        mean: z.number().finite(),
        sd: z.number().finite(),
      }),
    )
    .optional(),
  binnedPoints: z
    .array(
      z.object({
        xMid: z.number().finite(),
        xMin: z.number().finite(),
        xMax: z.number().finite(),
        yMean: z.number().finite(),
        yMedian: z.number().finite(),
        n: z.number().int(),
      }),
    )
    .optional(),
});

export const groupTestSchema = z.object({
  family: z.enum(["welch_t", "anova"]),
  parametricStat: z.number().finite().nullable(),
  parametricP: z.number().finite().nullable(),
  parametricLabel: z.string(),
  nonparametricStat: z.number().finite().nullable(),
  nonparametricP: z.number().finite().nullable(),
  nonparametricLabel: z.string(),
  effectSize: z.number().finite().nullable(),
  effectLabel: z.string(),
  df: z.number().finite().nullable(),
  ciLow: z.number().finite().nullable(),
  ciHigh: z.number().finite().nullable(),
  groupDistributions: z.array(
    z.object({
      group: z.string(),
      n: z.number().int(),
      min: z.number().finite(),
      q1: z.number().finite(),
      median: z.number().finite(),
      q3: z.number().finite(),
      max: z.number().finite(),
      mean: z.number().finite(),
      sd: z.number().finite(),
    }),
  ),
});

export const contingencyTestSchema = z.object({
  chi2: z.number().finite(),
  pValue: z.number().finite(),
  df: z.number().int(),
  cramersV: z.number().finite().nullable(),
  minExpected: z.number().finite(),
  fisherP: z.number().finite().nullable(),
  total: z.number().int(),
});

export const olsRegressionSchema = z.object({
  n: z.number().int(),
  rSquared: z.number().finite().nullable(),
  adjRSquared: z.number().finite().nullable(),
  fStat: z.number().finite().nullable(),
  fP: z.number().finite().nullable(),
  durbinWatson: z.number().finite().nullable(),
  jarqueBeraP: z.number().finite().nullable(),
  breuschPaganP: z.number().finite().nullable(),
  conditionNumber: z.number().finite().nullable(),
  coefficients: z.array(
    z.object({
      term: z.string(),
      estimate: z.number().finite(),
      se: z.number().finite(),
      t: z.number().finite(),
      pValue: z.number().finite(),
    }),
  ),
});

export const timeseriesAnomalySchema = z.object({
  method: z.string(),
  seasonal: z.boolean(),
  threshold: z.number().finite(),
  seasonalStrength: z.number().finite().nullable(),
  points: z.array(
    z.object({
      observed: z.number().finite(),
      expected: z.number().finite(),
      deviation: z.number().finite(),
      score: z.number().finite(),
      flagged: z.boolean(),
    }),
  ),
});

export const seasonalitySchema = z.object({
  periodCount: z.number().int(),
  fullCycles: z.number().int(),
  sufficientHistory: z.boolean(),
  kruskalStat: z.number().finite().nullable(),
  pValue: z.number().finite().nullable(),
  indices: z.array(
    z.object({
      period: z.string(),
      mean: z.number().finite(),
      index: z.number().finite(),
      n: z.number().int(),
    }),
  ),
});

export const mlEvaluateSchema = z.object({
  task: z.enum(["regression", "classification"]),
  splitStrategy: z.string(),
  seed: z.number().int(),
  rows: z.number().int(),
  baselineMetric: z.string(),
  baselineScore: z.number().finite(),
  modelName: z.string(),
  modelScore: z.number().finite(),
  improvesOverBaseline: z.boolean(),
  featureImportances: z.array(
    z.object({ feature: z.string(), importance: z.number().finite() }),
  ),
});
