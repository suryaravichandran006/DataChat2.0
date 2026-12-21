import { useState } from "react";
import {
  BarChart3,
  Table2,
  Download,
  Square,
  Database,
  RefreshCw,
} from "lucide-react";
import type { DatasetSpec, VisualSpec } from "@/lib/objective";
import { type Job, type Point, type Result, terminal } from "@/lib/types";
import ChartRenderer from "./charts";
import { api } from "./client";

function formatCell(
  val: string | number | boolean | null | undefined,
  type: DatasetSpec["columns"][number]["type"],
  decimals?: number,
  unit?: string,
): string {
  if (val === null || val === undefined) return "—";
  if (type === "boolean") return val ? "Yes" : "No";
  if (typeof val === "number" && Number.isFinite(val)) {
    const d = decimals ?? 2;
    const s = val.toLocaleString("en-US", {
      minimumFractionDigits: d,
      maximumFractionDigits: d,
    });
    if (type === "percent") return `${s}%`;
    if (unit === "USD") return `$${s}`;
    if (unit === "INR") return `₹${s}`;
    return unit ? `${s} ${unit}` : s;
  }
  return String(val);
}

function DatasetTable({ ds }: { ds: DatasetSpec }) {
  return (
    <div className="scroll">
      <table>
        <caption className="sr-only">
          {ds.name} ({ds.grain}, {ds.exactness})
        </caption>
        <thead>
          <tr>
            {ds.columns.map((c) => (
              <th scope="col" key={c.key}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ds.rows.map((row, ri) => (
            <tr key={ri}>
              {ds.columns.map((c) => (
                <td key={c.key}>
                  {formatCell(row[c.key], c.type, c.decimals, c.unit)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {ds.truncated && ds.totalRows !== undefined && (
        <small className="dc-note">
          Showing {ds.rowCount} of {ds.totalRows} computed rows. Calculations
          used the full population.
        </small>
      )}
    </div>
  );
}

function VisualPanel({
  visual,
  dataset,
  defaultTable,
}: {
  visual: VisualSpec;
  dataset: DatasetSpec;
  defaultTable: boolean;
}) {
  const [showTable, setShowTable] = useState(defaultTable);
  return (
    <section className="results">
      <div className="row dc-panel-head">
        <div>
          <h4 className="dc-chart-title">{visual.title}</h4>
          {visual.subtitle && <small>{visual.subtitle}</small>}
        </div>
        <button
          onClick={() => setShowTable((x) => !x)}
          aria-pressed={showTable}
        >
          {showTable ? (
            <>
              <BarChart3 size={15} />
              Chart
            </>
          ) : (
            <>
              <Table2 size={15} />
              Table
            </>
          )}
        </button>
      </div>
      {showTable ? (
        <DatasetTable ds={dataset} />
      ) : (
        <ChartRenderer visual={visual} dataset={dataset} />
      )}
    </section>
  );
}

function LegacyPlot({ points, line }: { points: Point[]; line: boolean }) {
  const vals = points.map((p) => p.value),
    max = Math.max(...vals, 0),
    min = Math.min(...vals, 0),
    y = (n: number) => 178 - (156 * (n - min)) / (max - min || 1),
    x = (i: number) => 74 + (i * 590) / Math.max(1, points.length - 1);
  return (
    <svg
      viewBox="0 0 720 218"
      width="100%"
      aria-label="Results chart"
      role="img"
    >
      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
        const v = min + t * (max - min);
        return (
          <g key={t}>
            <line x1="60" x2="699" y1={y(v)} y2={y(v)} stroke="#eeeef5" />
            <text
              x="53"
              y={y(v) + 4}
              textAnchor="end"
              fontSize={11}
              fill="#666882"
            >
              {Intl.NumberFormat("en", { notation: "compact" }).format(v)}
            </text>
          </g>
        );
      })}
      {points.map((p, i) => (
        <g key={i}>
          <title>
            {p.label}: {p.value}
          </title>
          {line ? (
            <>
              {i > 0 && (
                <line
                  x1={x(i - 1)}
                  y1={y(vals[i - 1])}
                  x2={x(i)}
                  y2={y(p.value)}
                  stroke={p.predicted ? "#c66b1d" : "#5e3fe0"}
                  strokeWidth="2.5"
                  strokeDasharray={p.predicted ? "5 3" : ""}
                />
              )}
              <circle
                cx={x(i)}
                cy={y(p.value)}
                r={3}
                fill={p.predicted ? "#c66b1d" : "#5e3fe0"}
              />
            </>
          ) : (
            <rect
              x={x(i) - Math.min(15, 200 / points.length)}
              y={Math.min(y(0), y(p.value))}
              height={Math.abs(y(p.value) - y(0))}
              width={Math.min(30, 400 / points.length)}
              rx="3"
              fill="#8067f5"
            />
          )}
          {i % Math.ceil(points.length / 7) === 0 && (
            <text
              x={x(i)}
              y="201"
              textAnchor="middle"
              fontSize={11}
              fill="#666882"
            >
              {p.label.slice(0, 11)}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}

export default function Answer({
  job,
  stop,
  retry,
  fail,
}: {
  job: Job;
  stop: () => void;
  retry: () => void;
  fail: (e: Error) => void;
}) {
  const r = job.result,
    env = r?.envelope,
    points = r?.points || [],
    [table, setTable] = useState(job.view === "Table" || points.length > 60);

  async function save(format: "csv" | "json" | "xlsx") {
    if (format === "xlsx") {
      const res = await fetch(
        `/api/v1/export-xlsx?id=${encodeURIComponent(job.id)}`,
      );
      if (!res.ok) throw Error("XLSX export unavailable.");
      const blob = await res.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `datachat-${job.id}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      return;
    }
    const data = await api<Result>("export", { id: job.id });
    const cell = (v: unknown) =>
      '"' +
      (typeof v === "string" && /^[\s=+@-]/.test(v) ? "'" : "") +
      String(v ?? "").replaceAll('"', '""') +
      '"';
    const primaryDs = data.envelope?.datasets[0];
    const body =
      format === "json"
        ? JSON.stringify(data, null, 2)
        : primaryDs
          ? [
              primaryDs.columns.map((c) => cell(c.label)).join(","),
              ...primaryDs.rows.map((row) =>
                primaryDs.columns.map((c) => cell(row[c.key])).join(","),
              ),
            ].join("\r\n")
          : [
              "Group,Value,Rows,Predicted,Lower,Upper,Prior,Current",
              ...(data.points || []).map((p) =>
                [
                  p.label,
                  p.exact ?? p.value,
                  p.n,
                  p.predicted,
                  p.low,
                  p.high,
                  p.prior,
                  p.current,
                ]
                  .map(cell)
                  .join(","),
              ),
            ].join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([body], {
        type: format === "csv" ? "text/csv" : "application/json",
      }),
    );
    a.download = `datachat-${job.id}.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  const dsMap = new Map((env?.datasets || []).map((d) => [d.id, d]));
  const renderedDatasetIds = new Set(
    (env?.visuals || []).map((v) => v.datasetId),
  );
  const extraDatasets = (env?.datasets || []).filter(
    (d) => !renderedDatasetIds.has(d.id),
  );
  const st = env?.specialized?.statistics;

  return (
    <article className="dc-article">
      <div className="question">{job.question}</div>
      <div className="row">
        <Database size={17} color="#5e3fe0" />
        <strong>DataChat</strong>
        <span className={`dc-status dc-status-${job.status.toLowerCase()}`}>
          {job.status}
        </span>
        {!terminal.includes(job.status) ? (
          <button onClick={stop}>
            <Square size={14} /> Cancel
          </button>
        ) : (
          <button
            title="Regenerate"
            aria-label="Regenerate answer"
            onClick={retry}
          >
            <RefreshCw size={15} />
          </button>
        )}
      </div>
      {r && (
        <>
          <p className="dc-lead">{r.answer}</p>

          {/* Objective coverage warning only when partial or gaps exist */}
          {env &&
            !env.objectiveCoverage.complete &&
            env.objectiveCoverage.gapSummary && (
              <p className="warning dc-gap">
                Partial coverage: {env.objectiveCoverage.gapSummary}
              </p>
            )}

          {/* Key findings that shape interpretation */}
          {env?.findings.statements.length ? (
            <ul className="dc-findings">
              {env.findings.statements.map((s) => (
                <li key={s.id}>{s.text}</li>
              ))}
            </ul>
          ) : null}

          {/* Plain-language Statistical Test summary grid (no JSON!) */}
          {st && (
            <section className="results" aria-label="Statistical test summary">
              <h4 className="dc-chart-title">{st.testName}</h4>
              <dl className="dc-stat-grid">
                <div>
                  <dt>{st.effectLabel}</dt>
                  <dd>
                    {st.effectSize !== null ? st.effectSize.toFixed(6) : "n/a"}
                  </dd>
                </div>
                <div>
                  <dt>Two-sided p-value</dt>
                  <dd>
                    {st.pValue !== null
                      ? st.pValue < 0.0001
                        ? "< 0.0001"
                        : st.pValue.toFixed(5)
                      : "n/a"}
                  </dd>
                </div>
                <div>
                  <dt>Significance (α = {st.alpha})</dt>
                  <dd>
                    {st.significant === null
                      ? "Undefined"
                      : st.significant
                        ? "Statistically significant"
                        : "Not significant"}
                  </dd>
                </div>
                <div>
                  <dt>Complete pairs</dt>
                  <dd>{st.pairCount.toLocaleString("en-US")}</dd>
                </div>
                {st.ciLow != null && st.ciHigh != null && (
                  <div>
                    <dt>95% CI</dt>
                    <dd>
                      [{st.ciLow.toFixed(4)}, {st.ciHigh.toFixed(4)}]
                    </dd>
                  </div>
                )}
              </dl>
              <small className="dc-note">
                Null hypothesis: {st.nullHypothesis}
              </small>
              {st.assumptionChecks.length > 0 && (
                <ul className="dc-assumptions">
                  {st.assumptionChecks.map((c) => (
                    <li key={c.name}>
                      <strong>{c.name}:</strong> {c.detail}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {/* Envelope v2 visuals (safe allowlisted SVG + accessible table toggle) */}
          {env && env.visuals.length > 0
            ? env.visuals.map((vis) => {
                const ds = dsMap.get(vis.datasetId);
                return ds ? (
                  <VisualPanel
                    key={vis.id}
                    visual={vis}
                    dataset={ds}
                    defaultTable={job.view === "Table"}
                  />
                ) : null;
              })
            : null}

          {/* Additional readable tables (e.g., model leaderboard, scalar totals, full CV table) */}
          {env && extraDatasets.length > 0
            ? extraDatasets.map((ds) => (
                <section className="results" key={ds.id}>
                  <h4 className="dc-chart-title">{ds.name}</h4>
                  <DatasetTable ds={ds} />
                </section>
              ))
            : null}

          {/* Fallback renderer ONLY for historical pre-v2 messages */}
          {!env && points.length > 0 && (
            <section className="results">
              <div className="row">
                {points.length > 1 && points.length <= 100 && (
                  <button onClick={() => setTable(!table)}>
                    {table ? (
                      <>
                        <BarChart3 size={15} />
                        Chart
                      </>
                    ) : (
                      <>
                        <Table2 size={15} />
                        Table
                      </>
                    )}
                  </button>
                )}
              </div>
              {points.length > 1 && !table && points.length <= 100 ? (
                <LegacyPlot points={points} line={r.chart === "line"} />
              ) : (
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Group</th>
                        <th scope="col">Value</th>
                        <th scope="col">Rows</th>
                      </tr>
                    </thead>
                    <tbody>
                      {points.map((p, i) => (
                        <tr key={i}>
                          <td>{p.label}</td>
                          <td>{p.exact ?? p.value.toFixed(3)}</td>
                          <td>{p.n ?? "Predicted"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* Export toolbar for Completed / Partial verified results */}
          {(job.status === "Completed" || job.status === "Partial") && (
            <div className="row dc-exports">
              <button onClick={() => save("csv").catch(fail)}>
                <Download size={14} /> CSV
              </button>
              <button onClick={() => save("xlsx").catch(fail)}>
                <Download size={14} /> XLSX
              </button>
              <button onClick={() => save("json").catch(fail)}>JSON</button>
            </div>
          )}

          {/* Assumptions, uncertainty, limitations, warnings */}
          {env &&
            (env.findings.assumptions.length > 0 ||
              env.findings.limitations.length > 0 ||
              env.findings.uncertainty.length > 0) && (
              <details>
                <summary>Assumptions & limitations</summary>
                <ul className="dc-assumptions">
                  {env.findings.assumptions.map((a, i) => (
                    <li key={`a${i}`}>{a}</li>
                  ))}
                  {env.findings.uncertainty.map((u, i) => (
                    <li key={`u${i}`}>{u}</li>
                  ))}
                  {env.findings.limitations.map((l, i) => (
                    <li key={`l${i}`}>{l}</li>
                  ))}
                </ul>
              </details>
            )}

          {r.warnings?.map((w) => (
            <p className="warning" key={w}>
              {w}
            </p>
          ))}

          {/* Collapsed technical provenance (no raw JSON in default visible answer!) */}
          {(env || r.evidence) && (
            <details>
              <summary>Methodology & provenance</summary>
              {env && (
                <div className="dc-prov">
                  <p>
                    <strong>Source:</strong> {env.provenance.source} ·{" "}
                    <strong>As of:</strong>{" "}
                    {env.provenance.asOf.slice(0, 19).replace("T", " ")} UTC ·{" "}
                    <strong>Snapshot:</strong> {env.provenance.snapshotNote}
                  </p>
                  {env.provenance.controls.length > 0 && (
                    <ul className="dc-assumptions">
                      {env.provenance.controls.map((c, i) => (
                        <li key={i}>
                          <strong>
                            {c.passed ? "✓" : "✕"} {c.name}:
                          </strong>{" "}
                          {c.detail}
                        </li>
                      ))}
                    </ul>
                  )}
                  <small className="dc-note">
                    Model: {r.evidence?.model} · Tokens:{" "}
                    {env.provenance.totalTokens} · Time:{" "}
                    {env.provenance.totalMs} ms
                    {env.provenance.queryFingerprint
                      ? ` · Query fingerprint: ${env.provenance.queryFingerprint}`
                      : ""}
                  </small>
                </div>
              )}
              {!env && r.evidence && (
                <small className="dc-note">
                  Source: {r.evidence.source} · Matched: {r.evidence.matched} ·
                  Checked: {r.evidence.checked} · Model: {r.evidence.model}
                </small>
              )}
            </details>
          )}
        </>
      )}
    </article>
  );
}
