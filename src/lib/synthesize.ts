import { z } from "zod";
import { modelName, structured } from "./provider";
import type { ClaimRecord, ResponseEnvelopeV2 } from "./objective";
import { extractNumbers, synthesisDraftSchema } from "./verifyV2";

export function fmtNum(v: number, decimals = 2): string {
  return v.toLocaleString("en-US", {
    minimumFractionDigits: Math.abs(v) > 0 && Math.abs(v) < 0.01 ? 0 : decimals,
    maximumFractionDigits: Math.abs(v) > 0 && Math.abs(v) < 0.01 ? 4 : decimals,
  });
}

export function fmtMoney(v: number, unit?: string, decimals = 2): string {
  const sign = v < 0 ? "-" : "";
  const num = fmtNum(Math.abs(v), decimals);
  if (!unit) return `${sign}${num}`;
  if (unit === "USD") return `${sign}$${num}`;
  if (unit === "INR") return `${sign}₹${num}`;
  if (unit === "EUR") return `${sign}€${num}`;
  if (unit === "GBP") return `${sign}£${num}`;
  return `${sign}${num} ${unit}`;
}

export function fmtMonthLabel(isoDate: string): string {
  const d = new Date(isoDate + (isoDate.length === 10 ? "T00:00:00Z" : ""));
  if (!Number.isFinite(+d)) return isoDate;
  return d.toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function fmtP(p: number | null): string {
  if (p === null) return "unavailable";
  if (p < 0.0001) return "< 0.0001";
  return p.toFixed(5);
}

// Deterministic evidence-based plain-language synthesis. Follows the contract reading
// order: direct answer → findings that change interpretation → uncertainty/assumptions/limitations.
export function synthesizeDeterministic(
  goalSummary: string,
  specialized: ResponseEnvelopeV2["specialized"],
  claims: ClaimRecord[],
  currency?: string,
): {
  conclusion: string;
  statements: ResponseEnvelopeV2["findings"]["statements"];
  assumptions: string[];
  uncertainty: string[];
  limitations: string[];
  followups: string[];
} {
  const statements: ResponseEnvelopeV2["findings"]["statements"] = [];
  const assumptions: string[] = [];
  const uncertainty: string[] = [];
  const limitations: string[] = [];
  const followups: string[] = [];
  let conclusion = "";

  if (specialized?.dispersion) {
    const d = specialized.dispersion;
    const ranked = d.ranking.filter((r) =>
      d.convention === "population"
        ? r.cvPercent !== null
        : r.sampleCvPercent !== null,
    );
    const top = ranked[0];
    const bottom = ranked.at(-1);
    const cvOf = (r: typeof top) =>
      d.convention === "population" ? r.cvPercent! : r.sampleCvPercent!;
    const periodSpan = `${fmtMonthLabel(d.periodStart)} to ${fmtMonthLabel(d.periodEnd)}`;
    conclusion = top
      ? `${top.entity} has the most stable ${d.grain}ly ${d.metric} (CV ${cvOf(top).toFixed(3)}%), ranked #1 of ${ranked.length} entities over ${periodSpan} (${d.commonPeriodCount} ${d.grain}s each). ${bottom && bottom !== top ? `${bottom.entity} is the most variable at ${cvOf(bottom).toFixed(3)}%, a spread of ${d.spreadPctPoints?.toFixed(2) ?? "0.00"} percentage points.` : ""}`
      : `Could not compute a positive-mean coefficient of variation for ${d.metric} across ${d.entityField}.`;
    statements.push({
      id: "stmt-cv-def",
      text: `Coefficient of variation (CV) measures relative variability: 100 × ${d.convention === "population" ? "population" : "sample"} standard deviation divided by the mean of ${d.grain}ly totals (computed after aggregating to ${d.entityField} × ${d.grain}, never across raw individual rows). Lower CV indicates more stable ${d.grain}ly revenue, not necessarily higher revenue.`,
      evidenceIds: claims.slice(0, 2).map((c) => c.id),
      kind: "fact",
    });
    if (d.spreadPctPoints !== null) {
      statements.push({
        id: "stmt-cv-spread",
        text: `The spread between the most stable and least stable ranked entities is ${d.spreadPctPoints.toFixed(2)} percentage points. This is a descriptive ranking, not a statistical proof that stability differs significantly between groups.`,
        evidenceIds: [],
        kind: "limitation",
      });
    }
    assumptions.push(
      `Date axis: ${d.timeField} (${periodSpan}).`,
      `Missing-period policy: ${d.missingPolicy}`,
      `Partial-period policy: ${d.partialPeriodPolicy}`,
      `Common-period comparison: ${d.commonPeriodsUsed ? `All ranked entities share ${d.commonPeriodCount} observed ${d.grain}s.` : "Entities have differing observed period counts; interpret rankings cautiously."}`,
    );
    limitations.push(...d.notes);
    followups.push(
      `Show the ${d.grain}ly trend lines for each ${d.entityField} to inspect whether trend or seasonality drives CV.`,
      `Compare ${d.convention === "population" ? "sample" : "population"} standard deviation CV to confirm ranking sensitivity.`,
    );
  } else if (specialized?.forecast) {
    const fc = specialized.forecast;
    const winner = fc.leaderboard[0];
    const naive = fc.leaderboard.find((m) => m.model === fc.naiveBaselineModel);
    const totalStr =
      fc.additive && fc.projectedTotal !== null
        ? ` Projected total across all ${fc.horizon} ${fc.grain}s: ${fmtMoney(fc.projectedTotal, fc.unit || currency)}.`
        : "";
    const monthList = fc.projected
      .map(
        (p) =>
          `${fmtMonthLabel(p.date)}: ${fmtMoney(p.value, fc.unit || currency)} (90% range ${fmtMoney(p.low, fc.unit || currency)}–${fmtMoney(p.high, fc.unit || currency)})`,
      )
      .join("; ");
    conclusion = `${fc.selectedModel} was selected for the ${fc.horizon}-${fc.grain} forecast of ${fc.metric} (${fmtMonthLabel(fc.futureDates[0])} through ${fmtMonthLabel(fc.futureDates.at(-1)!)}).${totalStr} ${fc.selectionReason} Projected values: ${monthList}.`;
    statements.push({
      id: "stmt-fc-metrics",
      text: `Model comparison metrics (lower error is better): MAE (mean absolute error) is the average miss in ${fc.unit || "units"}; RMSE (root mean squared error) penalizes large misses more heavily; WAPE (weighted absolute percentage error) expresses total error as a % of actuals; MASE compares error against a one-step naive benchmark.`,
      evidenceIds: [],
      kind: "fact",
    });
    if (
      naive &&
      winner.model !== naive.model &&
      winner.maeVsNaivePct !== null
    ) {
      statements.push({
        id: "stmt-fc-baseline",
        text: `${winner.model} achieved MAE ${fmtNum(winner.mae)} vs Naive baseline MAE ${fmtNum(naive.mae)} (${winner.maeVsNaivePct < 0 ? "down" : "up"} ${Math.abs(winner.maeVsNaivePct).toFixed(1)}%). Historical 90% interval coverage was ${winner.intervalHits}/${winner.intervalTests}${winner.intervalCoverage !== null ? ` (${(winner.intervalCoverage * 100).toFixed(2)}%)` : ""}.`,
        evidenceIds: [],
        kind: "fact",
      });
    }
    if (fc.comparisonBranch) {
      const cb = fc.comparisonBranch;
      statements.push({
        id: "stmt-fc-branch",
        text: `Branch comparison over identical horizon (${fmtMonthLabel(fc.futureDates[0])}–${fmtMonthLabel(fc.futureDates.at(-1)!)}): ${fc.branchLabel || "Current branch"} projects ${fmtMoney(fc.projectedTotal ?? 0, fc.unit || currency)} (${fc.selectedModel}) vs ${cb.label} projecting ${fmtMoney(cb.projectedTotal ?? 0, fc.unit || currency)} (${cb.selectedModel}), a difference of ${fmtMoney(cb.deltaTotal ?? 0, fc.unit || currency)}${cb.deltaPct !== null ? ` (${cb.deltaPct >= 0 ? "+" : ""}${cb.deltaPct.toFixed(2)}%)` : ""}.`,
        evidenceIds: [],
        kind: "forecast",
      });
    }
    statements.push({
      id: "stmt-fc-point-vs-interval",
      text: "Point accuracy (MAE/RMSE) and interval reliability (empirical coverage) are distinct: the best point-forecast model can still under-cover historical uncertainty.",
      evidenceIds: [],
      kind: "limitation",
    });
    assumptions.push(...fc.assumptions);
    limitations.push(...fc.limitations);
    if (fc.rejectedCandidates?.length) {
      limitations.push(
        `Excluded non-convergent/invalid candidates: ${fc.rejectedCandidates.map((r) => `${r.model} (${r.reason})`).join("; ")}.`,
      );
    }
    if (fc.excludedPartialPeriod) {
      assumptions.push(
        `Excluded incomplete current period (${fc.excludedPartialPeriod}) from historical training.`,
      );
    }
    followups.push(
      "Compare forecast results by individual product or region.",
      "Test a downside or upside scenario assuming growth changes.",
    );
  } else if (specialized?.statistics) {
    const st = specialized.statistics;
    conclusion = st.plainConclusion;
    statements.push({
      id: "stmt-stat-practical",
      text: st.practicalInterpretation,
      evidenceIds: claims.map((c) => c.id),
      kind: "inference",
    });
    if (st.nonlinearityCheck?.detected) {
      statements.push({
        id: "stmt-stat-nonlin",
        text: st.nonlinearityCheck.detail,
        evidenceIds: [],
        kind: "fact",
      });
    }
    if (st.clusterCheck) {
      statements.push({
        id: "stmt-stat-cluster",
        text: st.clusterCheck.detail,
        evidenceIds: [],
        kind: "limitation",
      });
    }
    for (const sc of st.secondaryChecks || []) {
      statements.push({
        id: `stmt-stat-sec-${sc.method}`,
        text: `${sc.method}: ${sc.estimate !== null ? sc.estimate.toFixed(4) : "n/a"}${sc.pValue !== null ? ` (p = ${fmtP(sc.pValue)})` : ""}. ${sc.detail}`,
        evidenceIds: [],
        kind: "fact",
      });
    }
    for (const chk of st.assumptionChecks) {
      if (chk.status !== "ok") uncertainty.push(`${chk.name}: ${chk.detail}`);
    }
    limitations.push(...st.limitations);
  } else if (specialized?.decomposition) {
    const dec = specialized.decomposition;
    if (dec.method === "period_contribution" && dec.components?.length) {
      const top = dec.components[0];
      conclusion = `${dec.metric} changed by ${fmtMoney(dec.reconciledDelta ?? 0, dec.unit || currency)} from ${dec.priorPeriod} (${fmtMoney(dec.priorTotal ?? 0, dec.unit || currency)}) to ${dec.currentPeriod} (${fmtMoney(dec.currentTotal ?? 0, dec.unit || currency)}). ${top.label} contributed the largest share at ${fmtMoney(top.delta, dec.unit || currency)}.`;
      assumptions.push(...dec.assumptions);
      limitations.push(...dec.notes);
    } else if (dec.method === "volume_price_mix" && dec.volumePriceMix) {
      const vpm = dec.volumePriceMix;
      conclusion = `Total ${dec.metric} changed by ${fmtMoney(vpm.deltaRevenue, dec.unit || currency)} (${dec.priorPeriod} to ${dec.currentPeriod}). Volume effect: ${fmtMoney(vpm.volumeEffect, dec.unit || currency)}, unit-price/mix effect: ${fmtMoney(vpm.priceEffect, dec.unit || currency)}, interaction effect: ${fmtMoney(vpm.interactionEffect, dec.unit || currency)}. Primary driver: ${vpm.primaryDriver}.`;
      statements.push({
        id: "stmt-vpm-units",
        text: `Units changed from ${fmtNum(vpm.priorUnits, 0)} to ${fmtNum(vpm.currentUnits, 0)}, while average revenue per unit changed from ${fmtMoney(vpm.priorUnitPrice, dec.unit || currency)} to ${fmtMoney(vpm.currentUnitPrice, dec.unit || currency)}.`,
        evidenceIds: [],
        kind: "fact",
      });
      assumptions.push(...dec.assumptions);
      limitations.push(...dec.notes);
    } else if (dec.method === "pareto" && dec.pareto) {
      const pa = dec.pareto;
      conclusion = `${pa.entityCount} of ${pa.totalEntities} entities account for ${pa.actualCoveragePct.toFixed(2)}% of total ${dec.metric} (${fmtMoney(pa.totalValue, dec.unit || currency)}), meeting the ${pa.thresholdPct}% threshold under tie policy "${pa.tiePolicy}".`;
      assumptions.push(...dec.assumptions);
      limitations.push(...dec.notes);
    } else if (dec.method === "concentration" && dec.concentration) {
      conclusion = dec.concentration.trendNote;
      assumptions.push(...dec.assumptions);
      limitations.push(...dec.notes);
    } else if (dec.method === "profit_margin_check" && dec.marginPeriods) {
      const both = dec.marginPeriods.filter((p) => p.revenueUpProfitDown);
      const marginOnly = dec.marginPeriods.filter(
        (p) => p.revenueUpMarginDown && !p.revenueUpProfitDown,
      );
      if (both.length) {
        conclusion = `Yes: revenue increased while total profit fell in ${both.length} period(s): ${both.map((p) => p.period).join(", ")}. Revenue also rose while profit margin % compressed in ${marginOnly.length} additional period(s).`;
      } else if (marginOnly.length) {
        conclusion = `Total profit never fell when revenue rose, but profit margin % declined while revenue rose in ${marginOnly.length} period(s): ${marginOnly.map((p) => p.period).join(", ")}.`;
      } else {
        conclusion = `No complete period showed revenue increasing while total profit or profit margin % declined.`;
      }
      assumptions.push(...dec.assumptions);
      limitations.push(...dec.notes);
    } else if (dec.method === "multi_rank_compare" && dec.multiRank) {
      const mr = dec.multiRank;
      conclusion = mr.bothSatisfied
        ? `${mr.primaryLeader.label} satisfies both conditions: ${mr.primaryOrder} ${mr.primaryMetric} (${fmtNum(mr.primaryLeader.value)}) and ${mr.secondaryOrder} ${mr.secondaryMetric} (${fmtNum(mr.primaryLeader.secondaryValue)}).`
        : `No single group satisfies both conditions simultaneously. ${mr.primaryLeader.label} has the ${mr.primaryOrder} ${mr.primaryMetric} (${fmtNum(mr.primaryLeader.value)}; ${mr.secondaryMetric}: ${fmtNum(mr.primaryLeader.secondaryValue)}), whereas ${mr.secondaryLeader.label} has the ${mr.secondaryOrder} ${mr.secondaryMetric} (${fmtNum(mr.secondaryLeader.value)}; ${mr.primaryMetric}: ${fmtNum(mr.secondaryLeader.primaryValue)}).`;
      if (mr.comparatorLabel && mr.comparatorValue !== undefined) {
        statements.push({
          id: "stmt-mr-comp",
          text: `Benchmark comparator (${mr.comparatorLabel}): ${fmtNum(mr.comparatorValue)}.`,
          evidenceIds: [],
          kind: "fact",
        });
      }
      assumptions.push(...dec.assumptions);
      limitations.push(...dec.notes);
    }
  } else if (specialized?.scenario) {
    const sc = specialized.scenario;
    const pctStr =
      sc.percentDelta !== null
        ? `${sc.percentDelta >= 0 ? "+" : ""}${sc.percentDelta.toFixed(2)}%`
        : "undefined % (zero baseline)";
    conclusion = `Hypothetical scenario (${sc.kind.replace("_", " ")}): ${sc.baselineLabel} moves from ${fmtMoney(sc.baselineValue, sc.unit || currency)} to ${fmtMoney(sc.projectedValue, sc.unit || currency)} (change of ${fmtMoney(sc.absoluteDelta, sc.unit || currency)}, ${pctStr}${sc.multiplier !== null ? `, multiplier ${sc.multiplier.toFixed(4)}×` : ""}).`;
    if (sc.secondaryImpacts?.length) {
      for (const imp of sc.secondaryImpacts) {
        statements.push({
          id: `stmt-sc-${imp.metric}`,
          text: `${imp.metric}: ${fmtMoney(imp.baseline, imp.unit || currency)} → ${fmtMoney(imp.projected, imp.unit || currency)} (change of ${fmtMoney(imp.delta, imp.unit || currency)}${imp.percentDelta !== null ? `, ${imp.percentDelta >= 0 ? "+" : ""}${imp.percentDelta.toFixed(2)}%` : ""}).`,
          evidenceIds: [],
          kind: "estimate",
        });
      }
    }
    if (sc.zeroOrNegativeNote) uncertainty.push(sc.zeroOrNegativeNote);
    assumptions.push(
      ...sc.assumptions.map(
        (a) =>
          `${a.label}${a.changePercent !== undefined ? `: ${a.changePercent >= 0 ? "+" : ""}${a.changePercent}%` : ""}${a.note ? ` (${a.note})` : ""}`,
      ),
    );
    limitations.push(
      "This is a deterministic hypothetical calculation, not a statistical forecast or causal prediction.",
      ...sc.limitations,
    );
  } else if (specialized?.anomaly) {
    const an = specialized.anomaly;
    const flagged = an.points.filter((p) => p.flagged);
    conclusion = flagged.length
      ? `Detected ${flagged.length} statistically unusual period(s)/group(s) in ${an.metric} using ${an.method} (threshold |modified z| > ${an.threshold}): ${flagged.map((p) => `${p.label} (observed ${fmtNum(p.observed)}, expected ${fmtNum(p.expected)}, score ${p.score.toFixed(2)})`).join("; ")}.`
      : `No statistically unusual observations were detected in ${an.metric} across ${an.baselineCount} periods/groups using ${an.method} (threshold |modified z| > ${an.threshold}).`;
    statements.push({
      id: "stmt-an-exp",
      text: an.explanation,
      evidenceIds: [],
      kind: "fact",
    });
    limitations.push(
      "Statistical anomaly flags highlight unexpected deviations relative to the modeled baseline; they do not identify external root causes.",
    );
  } else if (specialized?.seasonality) {
    const se = specialized.seasonality;
    conclusion = se.sufficientHistory
      ? `Analyzed ${se.periodCount} ${se.grain}ly observations (${se.fullCycles} complete cycles) for ${se.metric}. Peak seasonal period(s): ${se.peakPeriods.join(", ")}. Trough period(s): ${se.troughPeriods.join(", ")}.${se.pValue !== null ? ` Kruskal-Wallis test across seasonal buckets: H = ${se.strengthStatistic?.toFixed(2) ?? "n/a"}, p = ${fmtP(se.pValue)}.` : ""}`
      : `Only ${se.fullCycles} complete cycle(s) available (${se.periodCount} observations). At least two complete cycles are needed for reliable seasonality inference. Observed peak(s): ${se.peakPeriods.join(", ")}.`;
    limitations.push(...se.notes);
  } else if (specialized?.ml) {
    const ml = specialized.ml;
    conclusion = `${ml.modelName} evaluated on ${ml.target} (${ml.rows} rows, ${ml.splitStrategy}, seed ${ml.seed}): model ${ml.baselineMetric} = ${ml.modelScore.toFixed(4)} vs baseline ${ml.baselineMetric} = ${ml.baselineScore.toFixed(4)} (${ml.improvesOverBaseline ? "outperforms baseline" : "does not outperform baseline"}).`;
    assumptions.push(...ml.leakageChecks);
    limitations.push(...ml.limitations);
  } else if (claims.length && claims[0].key === "premise_check") {
    conclusion = claims[0].formatted;
  } else if (claims.length) {
    const lead = claims[0];
    const cleanGoal = goalSummary.trim().replace(/[.:]+$/, "");
    if (claims.length > 1) {
      conclusion = `${cleanGoal} — ${lead.key} leads at ${lead.formatted} (${claims.length} verified findings).`;
    } else {
      conclusion = `${cleanGoal} — ${lead.key} = ${lead.formatted}${lead.scope ? ` (${lead.scope})` : ""}.`;
    }
  } else {
    conclusion = goalSummary;
  }

  return {
    conclusion,
    statements,
    assumptions,
    uncertainty,
    limitations,
    followups,
  };
}

// Optional structured LLM phrasing polish that never sends raw datasets and rejects
// any numeric token not present in the verified claims/deterministic prose.
export async function maybePolishSynthesis(
  deterministic: ReturnType<typeof synthesizeDeterministic>,
  claims: ClaimRecord[],
  signal: AbortSignal,
): Promise<ReturnType<typeof synthesizeDeterministic>> {
  const synthModel = process.env.SYNTHESIS_MODEL;
  if (!synthModel || modelName() === "Local") return deterministic;
  try {
    const payload = JSON.stringify({
      draftConclusion: deterministic.conclusion,
      claims: claims.slice(0, 24).map((c) => ({
        key: c.key,
        formatted: c.formatted,
        unit: c.unit,
      })),
      limitations: deterministic.limitations.slice(0, 6),
    });
    const { value } = await structured(
      synthesisDraftSchema,
      "synthesis_polish",
      synthModel,
      "Rewrite draftConclusion clearly in plain business language while preserving EVERY exact number, date, unit, and caveat. Do NOT introduce any new numbers, percentages, causal claims, or recommendations.",
      payload,
      600,
      signal,
    );
    const allowed = new Set([
      ...extractNumbers(deterministic.conclusion),
      ...claims.flatMap((c) => extractNumbers(c.formatted)),
    ]);
    const generated = extractNumbers(value.conclusion);
    if (
      generated.every((n) => allowed.has(n)) &&
      value.conclusion.length > 15
    ) {
      return {
        ...deterministic,
        conclusion: value.conclusion,
      };
    }
    return deterministic;
  } catch {
    return deterministic;
  }
}
