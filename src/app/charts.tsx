import type { DatasetSpec, VisualSpec } from "@/lib/objective";

// Colorblind-safe accessible palette paired with stroke dash patterns for non-color distinction.
const PALETTE = [
  "#5e3fe0",
  "#0f7f67",
  "#c66b1d",
  "#1e6eb8",
  "#b63e5d",
  "#5b657e",
  "#7b4fa3",
  "#2f8c9c",
];
const DASHES = ["", "6 3", "2 3", "9 3 2 3", "4 2", "10 4", "3 2 1 2", "7 2"];

function fmtCompact(v: number): string {
  return Intl.NumberFormat("en-US", {
    notation: Math.abs(v) >= 10000 ? "compact" : "standard",
    maximumFractionDigits: Math.abs(v) >= 100 ? 1 : 3,
  }).format(v);
}

function fmtExact(v: unknown, unit?: string): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return String(v ?? "—");
  const s = v.toLocaleString("en-US", { maximumFractionDigits: 3 });
  if (!unit) return s;
  if (unit === "%") return `${s}%`;
  if (unit === "USD") return `$${s}`;
  if (unit === "INR") return `₹${s}`;
  return `${s} ${unit}`;
}

export default function ChartRenderer({
  visual,
  dataset,
}: {
  visual: VisualSpec;
  dataset: DatasetSpec;
}) {
  const rows = dataset.rows;
  if (!rows.length)
    return <p className="warning">No data points to display.</p>;

  // 1. Sorted Horizontal Bar Chart (Rankings, CV %, Model MAE leaderboard)
  if (visual.type === "horizontal_bar" || visual.type === "error_bar") {
    const ordered = [...rows];
    if (visual.sort === "asc") {
      ordered.sort(
        (a, b) => Number(a[visual.yField] ?? 0) - Number(b[visual.yField] ?? 0),
      );
    } else if (visual.sort === "desc") {
      ordered.sort(
        (a, b) => Number(b[visual.yField] ?? 0) - Number(a[visual.yField] ?? 0),
      );
    }
    const items = ordered.slice(0, 20);
    const maxVal = Math.max(
      ...items.map((r) => Math.max(0, Number(r[visual.yField] ?? 0))),
      1e-6,
    );
    const rowH = 30;
    const h = Math.max(120, items.length * rowH + 46);
    const leftPad = 148;
    const rightPad = 92;
    const plotW = 700 - leftPad - rightPad;
    return (
      <svg
        viewBox={`0 0 700 ${h}`}
        width="100%"
        role="img"
        aria-label={visual.altText}
        className="dc-chart"
      >
        {[0, 0.5, 1].map((t) => {
          const x = leftPad + t * plotW;
          return (
            <g key={t}>
              <line x1={x} x2={x} y1={16} y2={h - 24} stroke="#eaecf3" />
              <text
                x={x}
                y={h - 8}
                textAnchor="middle"
                fontSize={11}
                fill="#595d75"
              >
                {fmtCompact(t * maxVal)}
                {visual.unit === "%" ? "%" : ""}
              </text>
            </g>
          );
        })}
        {items.map((r, i) => {
          const val = Number(r[visual.yField] ?? 0);
          const label = String(r[visual.xField] ?? "");
          const y = 20 + i * rowH;
          const bw = Math.max(2, (Math.max(0, val) / maxVal) * plotW);
          return (
            <g key={i}>
              <title>
                {label}: {fmtExact(val, visual.unit)}
              </title>
              <text
                x={leftPad - 8}
                y={y + 15}
                textAnchor="end"
                fontSize={12}
                fill="#222536"
              >
                {label.length > 18 ? label.slice(0, 17) + "…" : label}
              </text>
              <rect
                x={leftPad}
                y={y + 3}
                width={bw}
                height={18}
                rx={3}
                fill={i === 0 ? "#5e3fe0" : "#8b74f2"}
              />
              <text
                x={leftPad + bw + 6}
                y={y + 16}
                fontSize={11.5}
                fontWeight={i === 0 ? 600 : 400}
                fill="#222536"
              >
                {fmtExact(val, visual.unit)}
              </text>
            </g>
          );
        })}
      </svg>
    );
  }

  // 2. Diverging Bar Chart (Contributions to change)
  if (visual.type === "diverging_bar") {
    const items = rows.slice(0, 20);
    const vals = items.map((r) => Number(r[visual.yField] ?? 0));
    const maxAbs = Math.max(...vals.map(Math.abs), 1e-6);
    const rowH = 30;
    const h = Math.max(120, items.length * rowH + 40);
    const leftPad = 140;
    const plotW = 700 - leftPad - 96;
    const zeroX = leftPad + plotW / 2;
    return (
      <svg
        viewBox={`0 0 700 ${h}`}
        width="100%"
        role="img"
        aria-label={visual.altText}
        className="dc-chart"
      >
        <line x1={zeroX} x2={zeroX} y1={12} y2={h - 24} stroke="#8f94ab" />
        {items.map((r, i) => {
          const val = Number(r[visual.yField] ?? 0);
          const label = String(r[visual.xField] ?? "");
          const y = 18 + i * rowH;
          const len = (Math.abs(val) / maxAbs) * (plotW / 2 - 12);
          const neg = val < 0;
          return (
            <g key={i}>
              <title>
                {label}: {val >= 0 ? "+" : ""}
                {fmtExact(val, visual.unit)}
              </title>
              <text
                x={leftPad - 8}
                y={y + 15}
                textAnchor="end"
                fontSize={12}
                fill="#222536"
              >
                {label.length > 17 ? label.slice(0, 16) + "…" : label}
              </text>
              <rect
                x={neg ? zeroX - len : zeroX}
                y={y + 3}
                width={Math.max(2, len)}
                height={18}
                rx={2}
                fill={neg ? "#c2414d" : "#0f7f67"}
              />
              <text
                x={neg ? zeroX - len - 5 : zeroX + len + 5}
                y={y + 16}
                textAnchor={neg ? "end" : "start"}
                fontSize={11}
                fill="#222536"
              >
                {val >= 0 ? "+" : ""}
                {fmtCompact(val)}
              </text>
            </g>
          );
        })}
      </svg>
    );
  }

  // 3. Waterfall Chart (Volume-Price-Mix Bridge)
  if (visual.type === "waterfall") {
    const w = 700,
      h = 250,
      padL = 68,
      padR = 24,
      padT = 22,
      padB = 56;
    const plotW = w - padL - padR,
      plotH = h - padT - padB;
    let running = 0;
    const steps = rows.map((r, i) => {
      const val = Number(r[visual.yField] ?? 0);
      const isTotal = i === 0 || i === rows.length - 1;
      const start = isTotal ? 0 : running;
      const end = isTotal ? val : running + val;
      if (!isTotal) running = end;
      return {
        label: String(r[visual.xField] ?? ""),
        val,
        start,
        end,
        isTotal,
      };
    });
    const allPts = steps.flatMap((s) => [s.start, s.end, 0]);
    const minV = Math.min(...allPts);
    const maxV = Math.max(...allPts);
    const span = maxV - minV || 1;
    const y = (v: number) => padT + plotH - ((v - minV) / span) * plotH;
    const stepW = plotW / steps.length;
    const barW = Math.min(54, stepW * 0.65);
    return (
      <svg
        viewBox={`0 0 ${w} ${h}`}
        width="100%"
        role="img"
        aria-label={visual.altText}
        className="dc-chart"
      >
        {[0, 0.5, 1].map((t) => {
          const v = minV + t * span;
          return (
            <g key={t}>
              <line
                x1={padL}
                x2={w - padR}
                y1={y(v)}
                y2={y(v)}
                stroke="#eaecf3"
              />
              <text
                x={padL - 8}
                y={y(v) + 4}
                textAnchor="end"
                fontSize={11}
                fill="#595d75"
              >
                {fmtCompact(v)}
              </text>
            </g>
          );
        })}
        {steps.map((s, i) => {
          const cx = padL + i * stepW + stepW / 2;
          const top = Math.min(y(s.start), y(s.end));
          const bh = Math.max(2, Math.abs(y(s.end) - y(s.start)));
          const color = s.isTotal
            ? "#5e3fe0"
            : s.val >= 0
              ? "#0f7f67"
              : "#c2414d";
          return (
            <g key={i}>
              <title>
                {s.label}: {fmtExact(s.val, visual.unit)}
              </title>
              <rect
                x={cx - barW / 2}
                y={top}
                width={barW}
                height={bh}
                rx={3}
                fill={color}
              />
              <text
                x={cx}
                y={top - 5}
                textAnchor="middle"
                fontSize={10.5}
                fill="#222536"
              >
                {!s.isTotal && s.val >= 0 ? "+" : ""}
                {fmtCompact(s.val)}
              </text>
              <text
                x={cx}
                y={h - 24}
                textAnchor="middle"
                fontSize={10.5}
                fill="#444860"
              >
                {s.label.length > 14 ? s.label.slice(0, 13) + "…" : s.label}
              </text>
            </g>
          );
        })}
      </svg>
    );
  }

  // 4. Forecast Chart with Vertical Boundary + Shaded 90% Uncertainty Band
  if (visual.type === "forecast") {
    const w = 720,
      h = 268,
      padL = 66,
      padR = 24,
      padT = 26,
      padB = 46;
    const plotW = w - padL - padR,
      plotH = h - padT - padB;
    const vals = rows.map((r) => Number(r[visual.yField] ?? 0));
    const lows = rows
      .map((r) => (visual.lowField ? r[visual.lowField] : null))
      .filter((x): x is number => typeof x === "number");
    const highs = rows
      .map((r) => (visual.highField ? r[visual.highField] : null))
      .filter((x): x is number => typeof x === "number");
    const minV = Math.min(...vals, ...lows);
    const maxV = Math.max(...vals, ...highs);
    const pad = (maxV - minV) * 0.08 || 1;
    const lo = minV - pad,
      hi = maxV + pad;
    const x = (i: number) =>
      padL + (rows.length > 1 ? (i * plotW) / (rows.length - 1) : plotW / 2);
    const y = (v: number) => padT + plotH - ((v - lo) / (hi - lo)) * plotH;
    const bound = visual.boundaryIndex ?? rows.length;
    const futureRows = rows
      .map((r, i) => ({ r, i }))
      .filter(
        ({ r }) =>
          visual.lowField &&
          visual.highField &&
          typeof r[visual.lowField] === "number" &&
          typeof r[visual.highField] === "number",
      );
    const bandPath =
      futureRows.length >= 2
        ? [
            ...futureRows.map(
              ({ r, i }, k) =>
                `${k === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(Number(r[visual.highField!])).toFixed(1)}`,
            ),
            ...[...futureRows]
              .reverse()
              .map(
                ({ r, i }) =>
                  `L${x(i).toFixed(1)},${y(Number(r[visual.lowField!])).toFixed(1)}`,
              ),
            "Z",
          ].join(" ")
        : "";
    const obsPath = rows
      .slice(0, bound)
      .map(
        (r, i) =>
          `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(Number(r[visual.yField])).toFixed(1)}`,
      )
      .join(" ");
    const fcStart = Math.max(0, bound - 1);
    const fcPath = rows
      .slice(fcStart)
      .map(
        (r, k) =>
          `${k === 0 ? "M" : "L"}${x(fcStart + k).toFixed(1)},${y(Number(r[visual.yField])).toFixed(1)}`,
      )
      .join(" ");
    const bx = bound < rows.length ? x(bound - 0.5) : null;
    return (
      <figure className="dc-figure">
        <svg
          viewBox={`0 0 ${w} ${h}`}
          width="100%"
          role="img"
          aria-label={visual.altText}
          className="dc-chart"
        >
          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const v = lo + t * (hi - lo);
            return (
              <g key={t}>
                <line
                  x1={padL}
                  x2={w - padR}
                  y1={y(v)}
                  y2={y(v)}
                  stroke="#eaecf3"
                />
                <text
                  x={padL - 8}
                  y={y(v) + 4}
                  textAnchor="end"
                  fontSize={11}
                  fill="#595d75"
                >
                  {fmtCompact(v)}
                </text>
              </g>
            );
          })}
          {bandPath && (
            <path
              d={bandPath}
              fill="#d97706"
              fillOpacity={0.18}
              stroke="none"
            />
          )}
          {bx !== null && (
            <g>
              <line
                x1={bx}
                x2={bx}
                y1={padT}
                y2={h - padB}
                stroke="#6b7088"
                strokeDasharray="4 4"
              />
              <text
                x={bx}
                y={15}
                textAnchor="middle"
                fontSize={10.5}
                fill="#444860"
              >
                {visual.boundaryLabel || "Forecast start"}
              </text>
            </g>
          )}
          {obsPath && (
            <path d={obsPath} fill="none" stroke="#5e3fe0" strokeWidth={2.2} />
          )}
          {fcPath && (
            <path
              d={fcPath}
              fill="none"
              stroke="#c66b1d"
              strokeWidth={2.4}
              strokeDasharray="6 3"
            />
          )}
          {rows.map((r, i) => {
            const val = Number(r[visual.yField] ?? 0);
            const isPred = i >= bound;
            return (
              <g key={i}>
                <circle
                  cx={x(i)}
                  cy={y(val)}
                  r={isPred ? 3.5 : 2}
                  fill={isPred ? "#c66b1d" : "#5e3fe0"}
                >
                  <title>
                    {String(r[visual.xField])}: {fmtExact(val, visual.unit)}
                    {isPred && visual.lowField && visual.highField
                      ? ` (90% range ${fmtExact(r[visual.lowField], visual.unit)} – ${fmtExact(r[visual.highField], visual.unit)})`
                      : ""}
                  </title>
                </circle>
                {i % Math.ceil(rows.length / 7) === 0 && (
                  <text
                    x={x(i)}
                    y={h - 20}
                    textAnchor="middle"
                    fontSize={10.5}
                    fill="#595d75"
                  >
                    {String(r[visual.xField]).slice(0, 7)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        <figcaption className="dc-legend">
          <span>
            <i style={{ background: "#5e3fe0" }} /> Observed
          </span>
          <span>
            <i style={{ background: "#c66b1d" }} /> Forecast (dashed)
          </span>
          {bandPath && (
            <span>
              <i
                style={{ background: "#d9770640", border: "1px solid #d97706" }}
              />{" "}
              90% backtest error band
            </span>
          )}
        </figcaption>
      </figure>
    );
  }

  // 5. Grouped Box Plot (Discrete X vs Continuous Y significance)
  if (visual.type === "grouped_boxplot") {
    const w = 720,
      h = 264,
      padL = 66,
      padR = 24,
      padT = 22,
      padB = 54;
    const plotW = w - padL - padR,
      plotH = h - padT - padB;
    const mins = rows.map((r) => Number(r[visual.minField || "min"] ?? 0));
    const maxs = rows.map((r) => Number(r[visual.maxField || "max"] ?? 0));
    const lo = Math.min(...mins);
    const hi = Math.max(...maxs);
    const span = hi - lo || 1;
    const y = (v: number) => padT + plotH - ((v - lo) / span) * plotH;
    const slotW = plotW / rows.length;
    const boxW = Math.min(44, slotW * 0.56);
    return (
      <svg
        viewBox={`0 0 ${w} ${h}`}
        width="100%"
        role="img"
        aria-label={visual.altText}
        className="dc-chart"
      >
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const v = lo + t * span;
          return (
            <g key={t}>
              <line
                x1={padL}
                x2={w - padR}
                y1={y(v)}
                y2={y(v)}
                stroke="#eaecf3"
              />
              <text
                x={padL - 8}
                y={y(v) + 4}
                textAnchor="end"
                fontSize={11}
                fill="#595d75"
              >
                {fmtCompact(v)}
              </text>
            </g>
          );
        })}
        {rows.map((r, i) => {
          const cx = padL + i * slotW + slotW / 2;
          const mn = Number(r[visual.minField || "min"]);
          const q1 = Number(r[visual.q1Field || "q1"]);
          const med = Number(r[visual.medianField || "median"]);
          const q3 = Number(r[visual.q3Field || "q3"]);
          const mx = Number(r[visual.maxField || "max"]);
          const cnt = Number(r[visual.countField || "n"] ?? 0);
          return (
            <g key={i}>
              <title>
                {String(r[visual.xField])} (n={cnt}): min{" "}
                {fmtExact(mn, visual.unit)}, Q1 {fmtExact(q1, visual.unit)},
                median {fmtExact(med, visual.unit)}, Q3{" "}
                {fmtExact(q3, visual.unit)}, max {fmtExact(mx, visual.unit)}
              </title>
              <line
                x1={cx}
                x2={cx}
                y1={y(mn)}
                y2={y(mx)}
                stroke="#595d75"
                strokeWidth={1.5}
              />
              <line
                x1={cx - boxW / 3}
                x2={cx + boxW / 3}
                y1={y(mn)}
                y2={y(mn)}
                stroke="#595d75"
              />
              <line
                x1={cx - boxW / 3}
                x2={cx + boxW / 3}
                y1={y(mx)}
                y2={y(mx)}
                stroke="#595d75"
              />
              <rect
                x={cx - boxW / 2}
                y={y(q3)}
                width={boxW}
                height={Math.max(2, y(q1) - y(q3))}
                fill="#e7e1ff"
                stroke="#5e3fe0"
                strokeWidth={1.5}
                rx={2}
              />
              <line
                x1={cx - boxW / 2}
                x2={cx + boxW / 2}
                y1={y(med)}
                y2={y(med)}
                stroke="#2c1d70"
                strokeWidth={2.5}
              />
              <text
                x={cx}
                y={h - 28}
                textAnchor="middle"
                fontSize={11.5}
                fill="#222536"
              >
                {String(r[visual.xField]).slice(0, 10)}
              </text>
              <text
                x={cx}
                y={h - 13}
                textAnchor="middle"
                fontSize={10}
                fill="#595d75"
              >
                n={cnt}
              </text>
            </g>
          );
        })}
      </svg>
    );
  }

  // 6. Multi-line Chart (Entity trajectories, branch comparison, profit vs margin, concentration)
  if (visual.type === "multi_line" && visual.seriesField) {
    const w = 720,
      h = 262,
      padL = 66,
      padR = 24,
      padT = 20,
      padB = 44;
    const plotW = w - padL - padR,
      plotH = h - padT - padB;
    const xKeys = [
      ...new Set(rows.map((r) => String(r[visual.xField] ?? ""))),
    ].sort();
    const seriesNames = [
      ...new Set(rows.map((r) => String(r[visual.seriesField!] ?? ""))),
    ].slice(0, 8);
    const vals = rows.map((r) => Number(r[visual.yField] ?? 0));
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = maxV - minV || 1;
    const x = (idx: number) =>
      padL +
      (xKeys.length > 1 ? (idx * plotW) / (xKeys.length - 1) : plotW / 2);
    const y = (v: number) => padT + plotH - ((v - minV) / span) * plotH;
    const lookup = new Map<string, number>();
    for (const r of rows) {
      lookup.set(
        `${r[visual.seriesField!]}||${r[visual.xField]}`,
        Number(r[visual.yField]),
      );
    }
    return (
      <figure className="dc-figure">
        <svg
          viewBox={`0 0 ${w} ${h}`}
          width="100%"
          role="img"
          aria-label={visual.altText}
          className="dc-chart"
        >
          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const v = minV + t * span;
            return (
              <g key={t}>
                <line
                  x1={padL}
                  x2={w - padR}
                  y1={y(v)}
                  y2={y(v)}
                  stroke="#eaecf3"
                />
                <text
                  x={padL - 8}
                  y={y(v) + 4}
                  textAnchor="end"
                  fontSize={11}
                  fill="#595d75"
                >
                  {fmtCompact(v)}
                </text>
              </g>
            );
          })}
          {seriesNames.map((name, sIdx) => {
            const pts = xKeys
              .map((xk, i) => ({ xk, i, val: lookup.get(`${name}||${xk}`) }))
              .filter(
                (p): p is { xk: string; i: number; val: number } =>
                  p.val !== undefined,
              );
            const path = pts
              .map(
                (p, k) =>
                  `${k === 0 ? "M" : "L"}${x(p.i).toFixed(1)},${y(p.val).toFixed(1)}`,
              )
              .join(" ");
            return (
              <path
                key={name}
                d={path}
                fill="none"
                stroke={PALETTE[sIdx % PALETTE.length]}
                strokeDasharray={DASHES[sIdx % DASHES.length]}
                strokeWidth={2}
              >
                <title>{name}</title>
              </path>
            );
          })}
          {xKeys.map((xk, i) =>
            i % Math.ceil(xKeys.length / 7) === 0 ? (
              <text
                key={xk}
                x={x(i)}
                y={h - 18}
                textAnchor="middle"
                fontSize={10.5}
                fill="#595d75"
              >
                {xk.slice(0, 7)}
              </text>
            ) : null,
          )}
        </svg>
        <figcaption className="dc-legend">
          {seriesNames.map((name, i) => (
            <span key={name}>
              <i style={{ background: PALETTE[i % PALETTE.length] }} /> {name}
            </span>
          ))}
        </figcaption>
      </figure>
    );
  }

  // 7. Anomaly Chart (Observed vs Expected + Flagged markers)
  if (visual.type === "anomaly") {
    const w = 720,
      h = 256,
      padL = 66,
      padR = 24,
      padT = 20,
      padB = 42;
    const plotW = w - padL - padR,
      plotH = h - padT - padB;
    const obs = rows.map((r) => Number(r[visual.yField] ?? 0));
    const exp = rows.map((r) =>
      Number(r[visual.expectedField || "expected"] ?? obs[0]),
    );
    const lo = Math.min(...obs, ...exp);
    const hi = Math.max(...obs, ...exp);
    const span = hi - lo || 1;
    const x = (i: number) =>
      padL + (rows.length > 1 ? (i * plotW) / (rows.length - 1) : plotW / 2);
    const y = (v: number) => padT + plotH - ((v - lo) / span) * plotH;
    const obsPath = obs
      .map(
        (v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`,
      )
      .join(" ");
    const expPath = exp
      .map(
        (v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`,
      )
      .join(" ");
    return (
      <figure className="dc-figure">
        <svg
          viewBox={`0 0 ${w} ${h}`}
          width="100%"
          role="img"
          aria-label={visual.altText}
          className="dc-chart"
        >
          {[0, 0.5, 1].map((t) => {
            const v = lo + t * span;
            return (
              <g key={t}>
                <line
                  x1={padL}
                  x2={w - padR}
                  y1={y(v)}
                  y2={y(v)}
                  stroke="#eaecf3"
                />
                <text
                  x={padL - 8}
                  y={y(v) + 4}
                  textAnchor="end"
                  fontSize={11}
                  fill="#595d75"
                >
                  {fmtCompact(v)}
                </text>
              </g>
            );
          })}
          <path
            d={expPath}
            fill="none"
            stroke="#6b7088"
            strokeWidth={1.6}
            strokeDasharray="5 3"
          />
          <path d={obsPath} fill="none" stroke="#5e3fe0" strokeWidth={2.2} />
          {rows.map((r, i) =>
            r[visual.flaggedField || "flagged"] ? (
              <circle
                key={i}
                cx={x(i)}
                cy={y(obs[i])}
                r={5.5}
                fill="#c2414d"
                stroke="white"
                strokeWidth={1.5}
              >
                <title>
                  Anomaly {String(r[visual.xField])}: observed{" "}
                  {fmtExact(obs[i], visual.unit)}, expected{" "}
                  {fmtExact(exp[i], visual.unit)}
                </title>
              </circle>
            ) : null,
          )}
          {rows.map((r, i) =>
            i % Math.ceil(rows.length / 7) === 0 ? (
              <text
                key={i}
                x={x(i)}
                y={h - 16}
                textAnchor="middle"
                fontSize={10.5}
                fill="#595d75"
              >
                {String(r[visual.xField]).slice(0, 7)}
              </text>
            ) : null,
          )}
        </svg>
        <figcaption className="dc-legend">
          <span>
            <i style={{ background: "#5e3fe0" }} /> Observed
          </span>
          <span>
            <i style={{ background: "#6b7088" }} /> Expected baseline (dashed)
          </span>
          <span>
            <i style={{ background: "#c2414d" }} /> Flagged anomaly
          </span>
        </figcaption>
      </figure>
    );
  }

  // 8. Pareto (bars + cumulative % curve + threshold line)
  if (visual.type === "pareto") {
    const items = rows.slice(0, 28);
    const w = 720,
      h = 256,
      padL = 62,
      padR = 46,
      padT = 20,
      padB = 48;
    const plotW = w - padL - padR,
      plotH = h - padT - padB;
    const maxY = Math.max(
      ...items.map((r) => Number(r[visual.yField] ?? 0)),
      1e-6,
    );
    const slotW = plotW / items.length;
    const barW = Math.max(4, slotW * 0.72);
    const yL = (v: number) => padT + plotH - (v / maxY) * plotH;
    const yR = (pct: number) => padT + plotH - (pct / 100) * plotH;
    const cumPath = items
      .map(
        (r, i) =>
          `${i === 0 ? "M" : "L"}${(padL + i * slotW + slotW / 2).toFixed(1)},${yR(Number(r[visual.secondaryYField || "cumPct"] ?? 0)).toFixed(1)}`,
      )
      .join(" ");
    const th = visual.thresholdValue ?? 80;
    return (
      <svg
        viewBox={`0 0 ${w} ${h}`}
        width="100%"
        role="img"
        aria-label={visual.altText}
        className="dc-chart"
      >
        {[0, 50, th, 100].map((pct) => (
          <g key={pct}>
            <line
              x1={padL}
              x2={w - padR}
              y1={yR(pct)}
              y2={yR(pct)}
              stroke={pct === th ? "#c66b1d" : "#eaecf3"}
              strokeDasharray={pct === th ? "5 3" : ""}
            />
            <text
              x={w - padR + 5}
              y={yR(pct) + 4}
              fontSize={10.5}
              fill={pct === th ? "#c66b1d" : "#595d75"}
            >
              {pct}%
            </text>
          </g>
        ))}
        {items.map((r, i) => {
          const v = Number(r[visual.yField] ?? 0);
          return (
            <rect
              key={i}
              x={padL + i * slotW + (slotW - barW) / 2}
              y={yL(v)}
              width={barW}
              height={Math.max(1, padT + plotH - yL(v))}
              fill="#8b74f2"
              rx={2}
            >
              <title>
                {String(r[visual.xField])}: {fmtExact(v, visual.unit)} (
                {Number(r[visual.secondaryYField || "cumPct"] ?? 0).toFixed(1)}%
                cum)
              </title>
            </rect>
          );
        })}
        <path d={cumPath} fill="none" stroke="#c66b1d" strokeWidth={2.1} />
      </svg>
    );
  }

  // 9. Seasonality Heatmap (Group × Period)
  if (visual.type === "heatmap" && visual.seriesField) {
    const periods = [
      ...new Set(rows.map((r) => String(r[visual.xField] ?? ""))),
    ];
    const groups = [
      ...new Set(rows.map((r) => String(r[visual.yField] ?? ""))),
    ];
    const cellW = Math.max(36, Math.min(48, 560 / Math.max(1, periods.length)));
    const cellH = 30;
    const leftPad = 120;
    const w = leftPad + periods.length * cellW + 16;
    const h = 34 + groups.length * cellH + 16;
    const map = new Map<string, number>();
    for (const r of rows)
      map.set(
        `${r[visual.yField]}||${r[visual.xField]}`,
        Number(r[visual.seriesField!]),
      );
    const vals = [...map.values()];
    const minV = Math.min(...vals, 0.8);
    const maxV = Math.max(...vals, 1.2);
    return (
      <svg
        viewBox={`0 0 ${w} ${h}`}
        width="100%"
        role="img"
        aria-label={visual.altText}
        className="dc-chart"
      >
        {periods.map((p, pi) => (
          <text
            key={p}
            x={leftPad + pi * cellW + cellW / 2}
            y={20}
            textAnchor="middle"
            fontSize={10.5}
            fill="#444860"
          >
            {p}
          </text>
        ))}
        {groups.map((g, gi) => (
          <g key={g}>
            <text
              x={leftPad - 8}
              y={34 + gi * cellH + 19}
              textAnchor="end"
              fontSize={11.5}
              fill="#222536"
            >
              {g.slice(0, 15)}
            </text>
            {periods.map((p, pi) => {
              const v = map.get(`${g}||${p}`);
              const ratio =
                v !== undefined
                  ? Math.min(1, Math.max(0, (v - minV) / (maxV - minV || 1)))
                  : 0;
              const alpha = 0.08 + ratio * 0.72;
              return (
                <g key={p}>
                  <rect
                    x={leftPad + pi * cellW + 2}
                    y={34 + gi * cellH + 2}
                    width={cellW - 4}
                    height={cellH - 4}
                    rx={3}
                    fill={`rgba(94, 63, 224, ${alpha.toFixed(2)})`}
                  >
                    <title>
                      {g} · {p}: {v?.toFixed(2) ?? "—"}×
                    </title>
                  </rect>
                  {v !== undefined && (
                    <text
                      x={leftPad + pi * cellW + cellW / 2}
                      y={34 + gi * cellH + 19}
                      textAnchor="middle"
                      fontSize={9.5}
                      fill={ratio > 0.58 ? "#ffffff" : "#1d202f"}
                    >
                      {v.toFixed(2)}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        ))}
      </svg>
    );
  }

  // 10. Binned Density / Scatter
  if (visual.type === "binned_density" || visual.type === "scatter") {
    const w = 700,
      h = 248,
      padL = 66,
      padR = 24,
      padT = 20,
      padB = 42;
    const plotW = w - padL - padR,
      plotH = h - padT - padB;
    const xs = rows.map((r) => Number(r[visual.xField] ?? 0));
    const ys = rows.map((r) => Number(r[visual.yField] ?? 0));
    const xLo = Math.min(...xs),
      xHi = Math.max(...xs);
    const yLo = Math.min(...ys),
      yHi = Math.max(...ys);
    const sx = (v: number) => padL + ((v - xLo) / (xHi - xLo || 1)) * plotW;
    const sy = (v: number) =>
      padT + plotH - ((v - yLo) / (yHi - yLo || 1)) * plotH;
    const linePath = rows
      .map(
        (r, i) =>
          `${i === 0 ? "M" : "L"}${sx(xs[i]).toFixed(1)},${sy(ys[i]).toFixed(1)}`,
      )
      .join(" ");
    return (
      <svg
        viewBox={`0 0 ${w} ${h}`}
        width="100%"
        role="img"
        aria-label={visual.altText}
        className="dc-chart"
      >
        {[0, 0.5, 1].map((t) => {
          const yv = yLo + t * (yHi - yLo);
          return (
            <g key={t}>
              <line
                x1={padL}
                x2={w - padR}
                y1={sy(yv)}
                y2={sy(yv)}
                stroke="#eaecf3"
              />
              <text
                x={padL - 8}
                y={sy(yv) + 4}
                textAnchor="end"
                fontSize={11}
                fill="#595d75"
              >
                {fmtCompact(yv)}
              </text>
            </g>
          );
        })}
        <path d={linePath} fill="none" stroke="#8b74f2" strokeWidth={1.6} />
        {rows.map((r, i) => {
          const cnt = Number(r[visual.countField || "n"] ?? 10);
          return (
            <circle
              key={i}
              cx={sx(xs[i])}
              cy={sy(ys[i])}
              r={Math.min(11, Math.max(4, Math.sqrt(cnt) * 0.45))}
              fill="#5e3fe0"
              fillOpacity={0.75}
            >
              <title>
                x={fmtExact(xs[i])}, y={fmtExact(ys[i], visual.unit)}, n={cnt}
              </title>
            </circle>
          );
        })}
      </svg>
    );
  }

  // 11. Default fallback: Bar / Scenario comparison / Line / Stacked bar
  const vals = rows.map((r) => Number(r[visual.yField] ?? 0));
  const maxV = Math.max(...vals, 0);
  const minV =
    visual.type === "line" ? Math.min(...vals) : Math.min(...vals, 0);
  const span = maxV - minV || 1;
  const w = 720,
    h = 236,
    padL = 62,
    padR = 24,
    padT = 20,
    padB = 44;
  const plotW = w - padL - padR,
    plotH = h - padT - padB;
  const x = (i: number) =>
    padL + (rows.length > 1 ? (i * plotW) / (rows.length - 1) : plotW / 2);
  const y = (v: number) => padT + plotH - ((v - minV) / span) * plotH;
  const line = visual.type === "line";
  const slotW = plotW / Math.max(1, rows.length);
  const barW = Math.min(42, slotW * 0.65);

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      width="100%"
      role="img"
      aria-label={visual.altText}
      className="dc-chart"
    >
      {[0, 0.5, 1].map((t) => {
        const v = minV + t * span;
        return (
          <g key={t}>
            <line
              x1={padL}
              x2={w - padR}
              y1={y(v)}
              y2={y(v)}
              stroke="#eaecf3"
            />
            <text
              x={padL - 8}
              y={y(v) + 4}
              textAnchor="end"
              fontSize={11}
              fill="#595d75"
            >
              {fmtCompact(v)}
            </text>
          </g>
        );
      })}
      {line ? (
        <path
          d={rows
            .map(
              (r, i) =>
                `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(vals[i]).toFixed(1)}`,
            )
            .join(" ")}
          fill="none"
          stroke="#5e3fe0"
          strokeWidth={2.2}
        />
      ) : null}
      {rows.map((r, i) => {
        const v = vals[i];
        const cx = line ? x(i) : padL + i * slotW + slotW / 2;
        return (
          <g key={i}>
            <title>
              {String(r[visual.xField])}: {fmtExact(v, visual.unit)}
            </title>
            {line ? (
              <circle cx={cx} cy={y(v)} r={3} fill="#5e3fe0" />
            ) : (
              <rect
                x={cx - barW / 2}
                y={Math.min(y(0), y(v))}
                width={barW}
                height={Math.max(2, Math.abs(y(v) - y(0)))}
                rx={3}
                fill={PALETTE[i % 2 === 0 ? 0 : 1]}
              />
            )}
            {i % Math.ceil(rows.length / 7) === 0 && (
              <text
                x={cx}
                y={h - 18}
                textAnchor="middle"
                fontSize={10.5}
                fill="#595d75"
              >
                {String(r[visual.xField]).slice(0, 14)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
