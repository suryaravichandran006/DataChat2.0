import { useState } from "react";
import {
  BarChart3,
  Table2,
  Download,
  Square,
  Database,
  RefreshCw,
} from "lucide-react";
import { type Job, type Point, type Result, terminal } from "@/lib/types";
import { api } from "./client";
function Plot({ points, line }: { points: Point[]; line: boolean }) {
  const vals = points.map((p) => p.value),
    max = Math.max(...vals, 0),
    min = Math.min(...vals, 0),
    y = (n: number) => 178 - (156 * (n - min)) / (max - min || 1),
    x = (i: number) => 74 + (i * 590) / (points.length - 1);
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
                  stroke={p.predicted ? "#ec984a" : "#7256ef"}
                  strokeWidth="2.5"
                  strokeDasharray={p.predicted ? "5 3" : ""}
                />
              )}
              <circle
                cx={x(i)}
                cy={y(p.value)}
                r={3}
                fill={p.predicted ? "#ec984a" : "#7256ef"}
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
    points = r?.points || [],
    [table, setTable] = useState(job.view === "Table" || points.length > 60);
  async function save(format: string) {
    const data = await api<Result>("export", { id: job.id });
    const cell = (v: unknown) =>
      '"' +
      (typeof v === "string" && /^[\s=+@-]/.test(v) ? "'" : "") +
      String(v ?? "").replaceAll('"', '""') +
      '"';
    const body =
      format === "json"
        ? JSON.stringify(data, null, 2)
        : [
            "Group,Value,Rows,Predicted,Lower,Upper,Prior,Current",
            ...data.points!.map((p) =>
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
  return (
    <article>
      <div className="question">{job.question}</div>
      <div className="row">
        <Database size={17} color="#6845eb" />
        <strong>DataChat</strong>
        <small>{job.status}</small>
        {!terminal.includes(job.status) ? (
          <button onClick={stop}>
            <Square size={14} /> Cancel
          </button>
        ) : (
          <button title="Regenerate" onClick={retry}>
            <RefreshCw size={15} />
          </button>
        )}
      </div>
      {r && (
        <>
          <p>{r.answer}</p>
          {r.method && (
            <small>
              {r.method} {r.forecast ? " · Predictions in orange" : ""}
            </small>
          )}
          {points.length > 0 && (
            <section className="results">
              <div className="row">
                {points.length > 1 && points.length <= 100 && (
                  <button onClick={() => setTable(!table)}>
                    {table ? (
                      <>
                        <BarChart3 />
                        Chart
                      </>
                    ) : (
                      <>
                        <Table2 />
                        Table
                      </>
                    )}
                  </button>
                )}
                <button onClick={() => save("csv").catch(fail)}>
                  <Download />
                  CSV
                </button>
                <button onClick={() => save("json").catch(fail)}>JSON</button>
              </div>
              {points.length > 1 && !table && points.length <= 100 ? (
                <Plot points={points} line={r.chart === "line"} />
              ) : (
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Group</th>
                        <th>Value</th>
                        {r.plan?.operation === "contribution" ? (
                          <>
                            <th>Prior</th>
                            <th>Current</th>
                          </>
                        ) : (
                          <th>Rows</th>
                        )}
                        {r.forecast && <th>Prediction range</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {points.map((p, i) => (
                        <tr key={i}>
                          <td>{p.label}</td>
                          <td>{p.exact ?? p.value.toFixed(3)}</td>
                          {p.prior !== undefined ? (
                            <>
                              <td>{p.prior}</td>
                              <td>{p.current}</td>
                            </>
                          ) : (
                            <td>{p.n ?? "Predicted"}</td>
                          )}
                          {r.forecast && (
                            <td>
                              {p.low?.toFixed(2)}{" "}
                              {p.high !== undefined
                                ? "– " + p.high.toFixed(2)
                                : ""}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
          {r.stats && <pre>{JSON.stringify(r.stats, null, 2)}</pre>}
          {r.warnings?.map((w) => (
            <p className="warning" key={w}>
              {w}
            </p>
          ))}
          {r.investigation?.supporting.map((a, i) => (
            <details key={i}>
              <summary>Supporting analysis · {a.method}</summary>
              <p>{a.answer}</p>
              <pre>{JSON.stringify(a, null, 2)}</pre>
            </details>
          ))}
          {r.evidence && (
            <details>
              <summary>Evidence & methodology</summary>
              <pre>
                {JSON.stringify(
                  {
                    plan: r.plan,
                    evidence: r.evidence,
                    forecast: r.forecast,
                    reviewer: r.investigation?.reviewer,
                    totalTokens: r.investigation?.tokens,
                  },
                  null,
                  2,
                )}
              </pre>
            </details>
          )}
        </>
      )}
    </article>
  );
}
