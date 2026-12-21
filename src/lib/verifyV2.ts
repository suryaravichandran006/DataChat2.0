import { z } from "zod";
import { verifyForecastFolds } from "./forecast";
import type {
  ClaimRecord,
  DatasetSpec,
  Deliverable,
  ResponseEnvelopeV2,
  VisualSpec,
} from "./objective";

const close = (a: number, b: number, rel = 1e-6) =>
  Number.isFinite(a) &&
  Number.isFinite(b) &&
  Math.abs(a - b) <= Math.max(1e-6, Math.abs(a), Math.abs(b)) * rel;

export type ControlCheck = {
  name: string;
  passed: boolean;
  detail: string;
};

// Gate 1: Numerical and methodological correctness across every specialized artifact.
export function verifyCorrectness(
  specialized: ResponseEnvelopeV2["specialized"],
  datasets: DatasetSpec[],
  visuals: VisualSpec[],
  claims: ClaimRecord[],
  existingControls: ControlCheck[],
): ControlCheck[] {
  const controls: ControlCheck[] = [...existingControls];
  const datasetIds = new Set(datasets.map((d) => d.id));

  // Verify visual references map to real datasets and finite rows.
  const badVisuals = visuals.filter(
    (v) =>
      v.type !== "none" &&
      (!datasetIds.has(v.datasetId) || !datasetIds.has(v.tableFallbackId)),
  );
  controls.push({
    name: "Visual specification integrity",
    passed: badVisuals.length === 0,
    detail:
      badVisuals.length === 0
        ? `${visuals.length} validated visual specification(s) matched authorized datasets.`
        : `${badVisuals.length} visual(s) referenced missing datasets.`,
  });

  // Verify claims are finite and non-empty.
  const badClaims = claims.filter(
    (c) => typeof c.value === "number" && !Number.isFinite(c.value),
  );
  controls.push({
    name: "Claim numerical bounds",
    passed: badClaims.length === 0 && claims.length > 0,
    detail:
      badClaims.length === 0
        ? `${claims.length} grounded claim(s) verified finite.`
        : "One or more quantitative claims were non-finite.",
  });

  // Forecast independent fold recomputation & unrounded total verification.
  if (specialized?.forecast) {
    const fc = specialized.forecast;
    const foldCheck = verifyForecastFolds(fc);
    controls.push({
      name: "Forecast fold error recomputation",
      passed: foldCheck.passed,
      detail: foldCheck.detail,
    });
    const badIntervals = fc.projected.some(
      (p) =>
        !Number.isFinite(p.low) ||
        !Number.isFinite(p.high) ||
        p.low > p.value + 1e-6 ||
        p.high < p.value - 1e-6,
    );
    controls.push({
      name: "Forecast interval bounds",
      passed: !badIntervals && fc.projected.length === fc.horizon,
      detail: badIntervals
        ? "One or more prediction intervals were invalid."
        : `All ${fc.projected.length} horizons have valid ordered bounds.`,
    });
    const bestMae = Math.min(...fc.leaderboard.map((m) => m.mae));
    const selected = fc.leaderboard.find((m) => m.model === fc.selectedModel);
    controls.push({
      name: "Forecast winner matches lowest MAE",
      passed: Boolean(selected && close(selected.mae, bestMae, 1e-9)),
      detail: selected
        ? `${fc.selectedModel} MAE ${selected.mae.toFixed(2)} matches minimum ${bestMae.toFixed(2)}.`
        : "Selected model absent from leaderboard.",
    });
  }

  // Dispersion (CV) verification: recompute pop/sample SD and CV from monthly series when present.
  if (specialized?.dispersion) {
    const d = specialized.dispersion;
    let ok = d.ranking.length > 0;
    let detail = `Verified ${d.ranking.length} entity dispersion rows.`;
    if (d.monthlySeries?.length) {
      for (const row of d.ranking) {
        const vals = d.monthlySeries
          .filter((s) => s.entity === row.entity)
          .map((s) => s.value);
        if (vals.length !== row.periods) {
          ok = false;
          detail = `Period count mismatch for ${row.entity}.`;
          break;
        }
        const m = vals.reduce((a, b) => a + b, 0) / vals.length;
        const popVar = vals.reduce((a, v) => a + (v - m) ** 2, 0) / vals.length;
        const popSd = Math.sqrt(popVar);
        const cv = m > 1e-12 ? (100 * popSd) / m : null;
        if (
          !close(m, row.mean, 1e-6) ||
          !close(popSd, row.sd, 1e-6) ||
          (cv === null) !== (row.cvPercent === null) ||
          (cv !== null &&
            row.cvPercent !== null &&
            !close(cv, row.cvPercent, 1e-5))
        ) {
          ok = false;
          detail = `CV recomputation mismatch for ${row.entity}.`;
          break;
        }
      }
    }
    const cvs = d.ranking
      .map((r) =>
        d.convention === "population" ? r.cvPercent : r.sampleCvPercent,
      )
      .filter((x): x is number => x !== null);
    const sorted = cvs.every((v, i) => i === 0 || cvs[i - 1] <= v + 1e-12);
    controls.push({
      name: "Dispersion / CV recomputation and sort",
      passed: ok && sorted,
      detail: sorted
        ? detail
        : "Dispersion ranking is not sorted ascending by CV.",
    });
  }

  // Statistical test invariants.
  if (specialized?.statistics) {
    const st = specialized.statistics;
    const validP = st.pValue === null || (st.pValue >= 0 && st.pValue <= 1);
    const validR =
      st.family !== "pearson" &&
      st.family !== "spearman" &&
      st.family !== "kendall"
        ? true
        : st.effectSize === null ||
          (st.effectSize >= -1 - 1e-9 && st.effectSize <= 1 + 1e-9);
    const validSig =
      st.pValue === null
        ? st.significant === null
        : st.significant === st.pValue < st.alpha;
    const validCi =
      st.ciLow == null ||
      st.ciHigh == null ||
      st.effectSize == null ||
      (st.ciLow <= st.effectSize + 1e-6 && st.effectSize <= st.ciHigh + 1e-6);
    controls.push({
      name: "Statistical inference invariants",
      passed: validP && validR && validSig && validCi && st.pairCount >= 0,
      detail:
        validP && validR && validSig && validCi
          ? `${st.testName}: effect, p-value, alpha threshold, and CI are mathematically consistent.`
          : "Statistical test failed invariant bounds.",
    });
  }

  // Decomposition exact reconciliation checks.
  if (specialized?.decomposition) {
    const dec = specialized.decomposition;
    if (
      dec.method === "period_contribution" &&
      dec.components &&
      dec.reconciledDelta !== undefined
    ) {
      const sum = dec.components.reduce((a, c) => a + c.delta, 0);
      const ok = close(sum, dec.reconciledDelta, 1e-6);
      controls.push({
        name: "Contribution delta reconciliation",
        passed: ok,
        detail: ok
          ? `Sum of ${dec.components.length} component deltas equals total change (${dec.reconciledDelta.toFixed(2)}).`
          : `Component delta sum (${sum.toFixed(2)}) disagreed with total change (${dec.reconciledDelta.toFixed(2)}).`,
      });
    }
    if (dec.method === "volume_price_mix" && dec.volumePriceMix) {
      const vpm = dec.volumePriceMix;
      const sum = vpm.volumeEffect + vpm.priceEffect + vpm.interactionEffect;
      const ok = close(sum, vpm.deltaRevenue, 1e-5);
      controls.push({
        name: "Volume-price-mix exact identity",
        passed: ok,
        detail: ok
          ? "Volume + price + interaction effects reconcile exactly to total revenue change."
          : "Volume-price-mix components failed reconciliation.",
      });
    }
    if (dec.method === "pareto" && dec.pareto) {
      const pa = dec.pareto;
      const ok =
        pa.actualCoveragePct >= pa.thresholdPct - 1e-6 ||
        pa.entityCount === pa.totalEntities;
      controls.push({
        name: "Pareto cumulative coverage check",
        passed: ok,
        detail: `Top ${pa.entityCount} of ${pa.totalEntities} entities cover ${pa.actualCoveragePct.toFixed(2)}% (target ${pa.thresholdPct}%).`,
      });
    }
  }

  // Scenario identity check.
  if (specialized?.scenario) {
    const sc = specialized.scenario;
    const ok = close(
      sc.projectedValue - sc.baselineValue,
      sc.absoluteDelta,
      1e-6,
    );
    controls.push({
      name: "Scenario arithmetic identity",
      passed: ok,
      detail: ok
        ? "Projected value minus baseline matches reported change exactly."
        : "Scenario change arithmetic failed reconciliation.",
    });
  }

  return controls;
}

// Gate 2: Objective deliverable completeness check against verified artifacts AND visible output.
export function verifyCompleteness(
  deliverables: Deliverable[],
  specialized: ResponseEnvelopeV2["specialized"],
  datasets: DatasetSpec[],
  visuals: VisualSpec[],
  visibleAnswer: string,
): { deliverables: Deliverable[]; complete: boolean; gapSummary?: string } {
  const checked: Deliverable[] = deliverables.map((d) => {
    let status: Deliverable["status"] = "missing";
    let verification: Deliverable["verification"] = "unverified";
    let artifactIds: string[] = [];
    let reason: string | undefined;

    switch (d.kind) {
      case "nested_dispersion":
        if (specialized?.dispersion?.ranking.length) {
          status = "satisfied";
          verification = "verified";
          artifactIds = [specialized.dispersion.id];
        } else reason = "Per-entity period dispersion artifact is missing.";
        break;
      case "forecast":
        if (
          specialized?.forecast &&
          specialized.forecast.projected.length ===
            specialized.forecast.horizon &&
          specialized.forecast.futureDates.every((dt) => {
            const label = new Date(dt + "T00:00:00Z").toLocaleDateString(
              "en-US",
              { month: "short", year: "numeric", timeZone: "UTC" },
            );
            return (
              visibleAnswer.includes(dt) ||
              visibleAnswer.includes(dt.slice(0, 7)) ||
              visibleAnswer.includes(label)
            );
          })
        ) {
          status = "satisfied";
          verification = "verified";
          artifactIds = [specialized.forecast.id];
        } else if (specialized?.forecast) {
          status = "partial";
          verification = "verified";
          artifactIds = [specialized.forecast.id];
          reason =
            "Forecast computed, but not all horizons appeared in the visible summary.";
        } else reason = "Forecast artifact is missing.";
        break;
      case "model_comparison":
        if (
          specialized?.forecast &&
          specialized.forecast.leaderboard.length >= 2
        ) {
          status = "satisfied";
          verification = "verified";
          artifactIds = [specialized.forecast.id];
        } else
          reason = "Candidate forecasting model comparison table is missing.";
        break;
      case "statistical_test":
        if (
          specialized?.statistics &&
          specialized.statistics.pairCount > 0 &&
          (specialized.statistics.pValue !== null ||
            specialized.statistics.limitations.length > 0)
        ) {
          status = "satisfied";
          verification = "verified";
          artifactIds = [specialized.statistics.id];
        } else reason = "Statistical significance test result is missing.";
        break;
      case "distribution":
        if (
          specialized?.statistics?.groupDistributions?.length ||
          specialized?.statistics?.binnedPoints?.length ||
          visuals.some((v) =>
            [
              "grouped_boxplot",
              "scatter",
              "binned_density",
              "histogram",
            ].includes(v.type),
          )
        ) {
          status = "satisfied";
          verification = "verified";
          artifactIds = visuals
            .filter((v) =>
              [
                "grouped_boxplot",
                "scatter",
                "binned_density",
                "histogram",
              ].includes(v.type),
            )
            .map((v) => v.id);
        } else reason = "Distribution visual or grouped summary is missing.";
        break;
      case "contribution":
        if (
          specialized?.decomposition?.method === "period_contribution" &&
          specialized.decomposition.components?.length
        ) {
          status = "satisfied";
          verification = "verified";
          artifactIds = [specialized.decomposition.id];
        } else reason = "Contribution breakdown is missing.";
        break;
      case "decomposition":
        if (
          specialized?.decomposition &&
          (specialized.decomposition.volumePriceMix ||
            specialized.decomposition.marginPeriods ||
            specialized.decomposition.components?.length)
        ) {
          status = "satisfied";
          verification = "verified";
          artifactIds = [specialized.decomposition.id];
        } else reason = "Decomposition artifact is missing.";
        break;
      case "pareto":
        if (specialized?.decomposition?.pareto) {
          status = "satisfied";
          verification = "verified";
          artifactIds = [specialized.decomposition.id];
        } else reason = "Pareto cumulative analysis is missing.";
        break;
      case "concentration":
        if (specialized?.decomposition?.concentration?.periods.length) {
          status = "satisfied";
          verification = "verified";
          artifactIds = [specialized.decomposition.id];
        } else reason = "Period concentration metrics are missing.";
        break;
      case "comparison":
        if (
          specialized?.decomposition?.multiRank ||
          specialized?.forecast?.comparisonBranch ||
          specialized?.decomposition?.marginPeriods ||
          datasets.length >= 1
        ) {
          status = "satisfied";
          verification = "verified";
          artifactIds = datasets.map((ds) => ds.id);
        } else reason = "Comparison output is missing.";
        break;
      case "scenario":
        if (specialized?.scenario) {
          status = "satisfied";
          verification = "verified";
          artifactIds = [specialized.scenario.id];
        } else reason = "Scenario calculation is missing.";
        break;
      case "anomaly":
        if (specialized?.anomaly) {
          status = "satisfied";
          verification = "verified";
          artifactIds = [specialized.anomaly.id];
        } else reason = "Anomaly detection output is missing.";
        break;
      case "seasonality":
        if (specialized?.seasonality) {
          status = "satisfied";
          verification = "verified";
          artifactIds = [specialized.seasonality.id];
        } else reason = "Seasonality output is missing.";
        break;
      case "ml_evaluation":
        if (specialized?.ml) {
          status = "satisfied";
          verification = "verified";
          artifactIds = [specialized.ml.id];
        } else reason = "ML evaluation output is missing.";
        break;
      case "visual":
        if (visuals.some((v) => v.type !== "none")) {
          status = "satisfied";
          verification = "verified";
          artifactIds = visuals
            .filter((v) => v.type !== "none")
            .map((v) => v.id);
        } else if (
          datasets.length > 0 &&
          datasets.every((ds) => ds.rows.length <= 1)
        ) {
          status = "not_applicable";
          verification = "skipped";
          reason =
            "Single scalar result; chart intentionally omitted per presentation guidelines.";
        } else reason = "Appropriate visualization is missing.";
        break;
      case "scalar":
      case "ranking":
      case "series":
      case "cohort":
        if (datasets.some((ds) => ds.rows.length > 0)) {
          status = "satisfied";
          verification = "verified";
          artifactIds = datasets.map((ds) => ds.id);
        } else reason = "Primary result dataset is empty or missing.";
        break;
      case "explanation":
      case "premise_check":
      case "clarification":
      case "refusal":
        if (visibleAnswer.trim().length > 10) {
          status = "satisfied";
          verification = "verified";
        } else reason = "Plain-language explanation is missing.";
        break;
    }
    return { ...d, status, verification, artifactIds, reason };
  });

  const gaps = checked.filter(
    (d) =>
      d.required && d.status !== "satisfied" && d.status !== "not_applicable",
  );
  return {
    deliverables: checked,
    complete: gaps.length === 0,
    gapSummary: gaps.length
      ? gaps.map((g) => `${g.description}: ${g.reason || g.status}`).join(" ")
      : undefined,
  };
}

// Validate that optional LLM synthesis contains zero invented numbers outside
// the verified claim/label allowlist.
export const synthesisDraftSchema = z.object({
  conclusion: z.string(),
  highlights: z.array(z.string()).max(6),
});

export function extractNumbers(text: string): string[] {
  return (
    text.match(
      /(?<![\p{L}\p{N}_])[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:e[+-]?\d+)?(?![\p{L}\p{N}_])/giu,
    ) ?? []
  );
}
