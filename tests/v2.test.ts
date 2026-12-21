import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { discover } from "@/lib/sources";
import { executePlanV2 } from "@/lib/engineV2";
import { emptyNode, type PlanV2 } from "@/lib/planV2";
import { validateVisuals } from "@/lib/charts";
import { verifyCompleteness } from "@/lib/verifyV2";
import {
  sanitizeStateForPrompt,
  loadValidState,
} from "@/lib/conversationState";
import { buildXlsx } from "@/lib/xlsx";
import type { DataSource } from "@/lib/sources";

function makeFixture(dir: string) {
  const path = join(dir, "commerce.sqlite");
  const db = new DatabaseSync(path);
  db.exec(
    "create table orders(order_date date, region text, product text, category text, customer text, revenue real, profit real, units integer); begin",
  );
  const regions = ["North", "South", "East", "West"];
  const products = [
    "Monitor",
    "Keyboard",
    "Mouse",
    "Headphones",
    "Camera",
    "Speaker",
  ];
  const cats = [
    "Displays",
    "Accessories",
    "Accessories",
    "Audio",
    "Imaging",
    "Audio",
  ];
  const insert = db.prepare("insert into orders values(?,?,?,?,?,?,?,?)");
  const rows: {
    date: string;
    month: string;
    region: string;
    product: string;
    category: string;
    customer: string;
    revenue: number;
    profit: number;
    units: number;
  }[] = [];
  for (let m = 0; m < 36; m++) {
    for (let i = 1; i <= 120; i++) {
      const p = (i * 17 + m + Math.floor(i / 9)) % 6;
      const rev =
        Math.round(
          (75 + ((i * 23 + m * 73) % 290)) *
            (1 + 0.013 * m + 0.12 * Math.sin((m * Math.PI) / 6)) *
            100,
        ) / 100;
      const prof = Math.round(rev * (0.12 + p * 0.031) * 100) / 100;
      const units = 1 + (i % 7);
      const dt = new Date(Date.UTC(2023, 11 + m, 1 + (i % 28)))
        .toISOString()
        .slice(0, 10);
      const month = dt.slice(0, 7) + "-01";
      const region = regions[(i * 7 + m) % 4];
      const product = products[p];
      const category = cats[p];
      const customer = `Customer ${((i * 17 + m) % 157) + 1}`;
      insert.run(dt, region, product, category, customer, rev, prof, units);
      rows.push({
        date: dt,
        month,
        region,
        product,
        category,
        customer,
        revenue: rev,
        profit: prof,
        units,
      });
    }
  }
  db.exec("commit");
  db.close();
  return { path, rows };
}

async function sourceFor(path: string, org: string): Promise<DataSource> {
  process.env.MODEL_EXPOSURE = "NEVER_SEND";
  process.env.DC_SOURCE_V2TEST = path;
  process.env.SOURCE_REGISTRY = JSON.stringify({
    v2test: {
      org,
      provider: "sqlite",
      root: "orders",
      targetEnv: "DC_SOURCE_V2TEST",
      tables: {
        orders: [
          "order_date",
          "region",
          "product",
          "category",
          "customer",
          "revenue",
          "profit",
          "units",
        ],
      },
    },
  });
  const catalog = await discover(org, "v2test");
  catalog.currency = "USD";
  return {
    id: "v2-src",
    org,
    name: "Synthetic Commerce",
    kind: "Relational",
    ref: "v2test",
    catalog,
    created: new Date(),
  };
}

function makePlan(
  node: ReturnType<typeof emptyNode>,
  deliverables: PlanV2["deliverables"],
): PlanV2 {
  return {
    goalSummary: "Synthetic test",
    clauses: ["test"],
    deliverables,
    ambiguities: [],
    missingData: [],
    unsupportedRequests: [],
    visualPreference: "auto",
    nodes: [node],
    primaryNodeId: node.id,
    comparisonNodeId: "",
  };
}

test("v2 nested dispersion computes monthly CV, ranks ascending, validates NumPy & emits visuals", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "dc-v2-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { path, rows } = makeFixture(dir);
  const src = await sourceFor(path, "org-cv");

  // Independent oracle CV per product across monthly revenue totals (population SD)
  const monthly = new Map<string, number>();
  for (const r of rows) {
    const k = `${r.product}||${r.month}`;
    monthly.set(k, (monthly.get(k) ?? 0) + r.revenue);
  }
  const products = [...new Set(rows.map((r) => r.product))];
  const oracle = products
    .map((prod) => {
      const vals = [...monthly.entries()]
        .filter(([k]) => k.startsWith(prod + "||"))
        .map(([, v]) => v);
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const sd = Math.sqrt(
        vals.reduce((a, v) => a + (v - mean) ** 2, 0) / vals.length,
      );
      return { prod, cv: (100 * sd) / mean, n: vals.length };
    })
    .sort((a, b) => a.cv - b.cv);

  const plan = makePlan(
    emptyNode({
      id: "cv1",
      operation: "nested_dispersion",
      metric: "orders.revenue",
      dimensions: ["orders.product"],
      timeField: "orders.order_date",
      grain: "month",
      dispersionConvention: "population",
    }),
    [
      {
        id: "d1",
        kind: "nested_dispersion",
        description: "CV by product",
        required: true,
      },
      { id: "d2", kind: "visual", description: "Sorted chart", required: true },
    ],
  );
  const res = await executePlanV2(
    src,
    plan,
    "CV of monthly revenue by product",
    async () => {},
    new AbortController().signal,
    undefined,
    {
      model: "Local",
      tokens: 0,
      usage: [],
      startedAt: Date.now(),
      now: new Date("2026-12-21T00:00:00Z"),
    },
  );
  assert.equal(res.envelope?.status, "completed");
  const ranking = res.envelope!.specialized!.dispersion!.ranking;
  assert.equal(ranking.length, 6);
  ranking.forEach((r, i) => {
    assert.equal(r.entity, oracle[i].prod);
    assert.equal(r.periods, 36);
    assert.ok(Math.abs(r.cvPercent! - oracle[i].cv) < 1e-6);
  });
  assert.equal(res.envelope!.visuals[0].type, "horizontal_bar");
});

test("v2 forecast produces all 6 horizons, unrounded total, model leaderboard, and fold verification", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "dc-v2-fc-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { path } = makeFixture(dir);
  const src = await sourceFor(path, "org-fc");
  const plan = makePlan(
    emptyNode({
      id: "fc1",
      operation: "forecast_compare",
      metric: "orders.revenue",
      timeField: "orders.order_date",
      grain: "month",
      horizon: 6,
      includeModelComparison: true,
    }),
    [
      {
        id: "d1",
        kind: "forecast",
        description: "6-month forecast",
        required: true,
      },
      {
        id: "d2",
        kind: "model_comparison",
        description: "Model accuracy comparison",
        required: true,
      },
      {
        id: "d3",
        kind: "visual",
        description: "Forecast chart",
        required: true,
      },
    ],
  );
  const res = await executePlanV2(
    src,
    plan,
    "Forecast revenue next 6 months and compare models",
    async () => {},
    new AbortController().signal,
    undefined,
    {
      model: "Local",
      tokens: 0,
      usage: [],
      startedAt: Date.now(),
      now: new Date("2026-12-21T00:00:00Z"),
    },
  );
  assert.equal(res.envelope?.status, "completed");
  const fc = res.envelope!.specialized!.forecast!;
  assert.equal(fc.projected.length, 6);
  assert.ok(fc.leaderboard.length >= 4);
  const sum = fc.projected.reduce((a, p) => a + p.value, 0);
  assert.ok(Math.abs(sum - fc.projectedTotal!) < 1e-6);
  // Every projected month must appear in visible answer prose
  for (const p of fc.projected) {
    const label = new Date(p.date + "T00:00:00Z").toLocaleDateString("en-US", {
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
    assert.ok(
      res.answer.includes(p.date.slice(0, 7)) || res.answer.includes(label),
      `Missing forecast month ${label} in visible answer`,
    );
  }
  assert.ok(
    res.envelope!.provenance.controls.find(
      (c) => c.name === "Forecast fold error recomputation",
    )?.passed,
  );
  assert.ok(res.envelope!.visuals.some((v) => v.type === "forecast"));
  assert.ok(res.envelope!.visuals.some((v) => v.type === "horizontal_bar"));
});

test("v2 statistical test computes Pearson r, p-value, grouped distributions, and checks clustering", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "dc-v2-st-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { path, rows } = makeFixture(dir);
  const src = await sourceFor(path, "org-st");
  // Independent Pearson r
  const n = rows.length;
  const mx = rows.reduce((s, r) => s + r.units, 0) / n;
  const my = rows.reduce((s, r) => s + r.profit, 0) / n;
  let num = 0,
    dx = 0,
    dy = 0;
  for (const r of rows) {
    num += (r.units - mx) * (r.profit - my);
    dx += (r.units - mx) ** 2;
    dy += (r.profit - my) ** 2;
  }
  const rOracle = num / Math.sqrt(dx * dy);
  const plan = makePlan(
    emptyNode({
      id: "st1",
      operation: "statistical_test",
      metric: "orders.units",
      secondary: "orders.profit",
      alpha: 0.05,
    }),
    [
      {
        id: "d1",
        kind: "statistical_test",
        description: "Significance test",
        required: true,
      },
      {
        id: "d2",
        kind: "distribution",
        description: "Grouped distributions",
        required: true,
      },
      {
        id: "d3",
        kind: "visual",
        description: "Boxplot visual",
        required: true,
      },
    ],
  );
  const res = await executePlanV2(
    src,
    plan,
    "Statistical significance between units and profit",
    async () => {},
    new AbortController().signal,
    undefined,
    {
      model: "Local",
      tokens: 0,
      usage: [],
      startedAt: Date.now(),
      now: new Date("2026-12-21T00:00:00Z"),
    },
  );
  assert.equal(res.envelope?.status, "completed");
  const st = res.envelope!.specialized!.statistics!;
  assert.equal(st.pairCount, 4320);
  assert.ok(Math.abs(st.effectSize! - rOracle) < 1e-6);
  assert.ok(st.pValue! >= 0 && st.pValue! <= 1);
  assert.equal(st.significant, st.pValue! < 0.05);
  assert.equal(st.groupDistributions?.length, 7);
  assert.equal(res.envelope!.visuals[0].type, "grouped_boxplot");
});

test("v2 core analytical suite: multi-rank, pareto, concentration, vpm, margin, scenario, cohort, anomaly, seasonality, premise", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "dc-v2-core-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { path } = makeFixture(dir);
  const src = await sourceFor(path, "org-core");
  const now = new Date("2026-12-21T00:00:00Z");
  const runOp = (
    node: ReturnType<typeof emptyNode>,
    prior?: Awaited<ReturnType<typeof executePlanV2>>,
  ) =>
    executePlanV2(
      src,
      makePlan(node, [
        {
          id: "d1",
          kind: "explanation",
          description: "answer",
          required: true,
        },
      ]),
      "test",
      async () => {},
      new AbortController().signal,
      prior,
      { model: "Local", tokens: 0, usage: [], startedAt: Date.now(), now },
    );

  // Driver scenario: +20% volume, -10% profit per unit => 1.20 * 0.90 = 1.08×
  const sc = await runOp(
    emptyNode({
      id: "sc",
      operation: "scenario_drivers",
      drivers: [
        { label: "Volume", changePercent: 20 },
        { label: "Profit per unit", changePercent: -10 },
      ],
    }),
  );
  assert.ok(
    Math.abs(sc.envelope!.specialized!.scenario!.multiplier! - 1.08) < 1e-9,
  );
  assert.ok(
    Math.abs(sc.envelope!.specialized!.scenario!.percentDelta! - 8) < 1e-9,
  );

  // Multi-rank compare (highest revenue vs lowest margin)
  const mr = await runOp(
    emptyNode({
      id: "mr",
      operation: "multi_rank_compare",
      metric: "orders.revenue",
      aggregation: "sum",
      secondary: "orders.profit",
      secondaryAggregation: "ratio",
      tertiary: "orders.revenue",
      dimensions: ["orders.product"],
      order: "highest",
    }),
  );
  assert.ok(
    mr.envelope!.specialized!.decomposition!.multiRank!.rows.length === 6,
  );

  // Pareto 80%
  const pa = await runOp(
    emptyNode({
      id: "pa",
      operation: "pareto",
      metric: "orders.revenue",
      dimensions: ["orders.customer"],
      targetPct: 80,
    }),
  );
  const pareto = pa.envelope!.specialized!.decomposition!.pareto!;
  assert.ok(pareto.actualCoveragePct >= 80);

  // Concentration over matched years
  const conc = await runOp(
    emptyNode({
      id: "conc",
      operation: "concentration",
      metric: "orders.revenue",
      dimensions: ["orders.customer"],
      timeField: "orders.order_date",
      grain: "year",
    }),
  );
  assert.ok(
    conc.envelope!.specialized!.decomposition!.concentration!.periods.length >=
      2,
  );

  // Volume-price-mix exact identity
  const vpm = await runOp(
    emptyNode({
      id: "vpm",
      operation: "volume_price_mix",
      metric: "orders.revenue",
      secondary: "orders.units",
      timeField: "orders.order_date",
      grain: "year",
    }),
  );
  assert.equal(
    vpm.envelope!.specialized!.decomposition!.volumePriceMix!.reconciled,
    true,
  );

  // Largest decline contribution
  const contrib = await runOp(
    emptyNode({
      id: "contrib",
      operation: "contribution",
      metric: "orders.revenue",
      dimensions: ["orders.product"],
      timeField: "orders.order_date",
      grain: "month",
      detectLargestDecline: true,
    }),
  );
  assert.ok(
    contrib.envelope!.provenance.controls.find(
      (c) => c.name === "Contribution delta reconciliation",
    )?.passed,
  );

  // Top-5 customer cohort loss (same cohort across revenue & profit; raw IDs never leaked to prompt!)
  const coh = await runOp(
    emptyNode({
      id: "coh",
      operation: "cohort_exclusion",
      metric: "orders.revenue",
      secondary: "orders.profit",
      dimensions: ["orders.customer"],
      cohortRankLimit: 5,
      cohortMode: "create_from_step",
    }),
  );
  assert.equal(
    coh.envelope!.specialized!.scenario!.secondaryImpacts?.length,
    1,
  );
  const promptSafe = sanitizeStateForPrompt(coh.state);
  assert.equal(promptSafe?.cohorts[0].count, 5);
  assert.ok(
    !("values" in promptSafe!.cohorts[0]),
    "Cohort member IDs must stay server-side!",
  );

  // Profit vs margin check
  const pm = await runOp(
    emptyNode({
      id: "pm",
      operation: "profit_margin_check",
      metric: "orders.revenue",
      secondary: "orders.profit",
      timeField: "orders.order_date",
      grain: "month",
    }),
  );
  assert.equal(
    pm.envelope!.specialized!.decomposition!.marginPeriods!.length,
    36,
  );

  // Time-series anomaly & seasonality
  const an = await runOp(
    emptyNode({
      id: "an",
      operation: "anomaly_timeseries",
      metric: "orders.revenue",
      timeField: "orders.order_date",
      grain: "month",
    }),
  );
  assert.equal(an.envelope!.specialized!.anomaly!.baselineCount, 36);

  const sea = await runOp(
    emptyNode({
      id: "sea",
      operation: "seasonality",
      metric: "orders.revenue",
      dimensions: ["orders.category"],
      timeField: "orders.order_date",
      grain: "month",
    }),
  );
  assert.equal(sea.envelope!.specialized!.seasonality!.fullCycles, 3);
  assert.equal(sea.envelope!.visuals[0].type, "heatmap");

  // False premise check (wrong currency & amount!)
  const regionRun = await runOp(
    emptyNode({
      id: "reg",
      operation: "aggregate",
      metric: "orders.revenue",
      dimensions: ["orders.region"],
    }),
  );
  const premise = await runOp(
    emptyNode({
      id: "prem",
      operation: "premise_check",
      metric: "orders.revenue",
      dimensions: ["orders.region"],
      claimedEntity: "South",
      claimedValue: "10000000",
      claimedUnit: "INR",
    }),
    regionRun,
  );
  assert.ok(premise.answer.includes("USD"));
  assert.ok(premise.answer.includes("INR"));

  // Stale schema invalidation resets state safely without crashing
  const staleCatalog = {
    ...src.catalog,
    graph: { ...src.catalog.graph!, version: "new-version" },
  };
  assert.equal(
    loadValidState(coh, src.id, staleCatalog).activeMetric,
    undefined,
  );
});

test("completeness gate marks missing deliverables Partial and visual validator rejects bad specs", () => {
  const comp = verifyCompleteness(
    [
      {
        id: "d1",
        kind: "model_comparison",
        description: "Compare forecast models",
        required: true,
        status: "missing",
        artifactIds: [],
        verification: "unverified",
      },
    ],
    undefined,
    [],
    [],
    "Single forecast number only.",
  );
  assert.equal(comp.complete, false);
  const visCheck = validateVisuals(
    [
      {
        id: "v1",
        type: "forecast",
        title: "Bad",
        datasetId: "ds1",
        xField: "x",
        yField: "y",
        lowField: "lo",
        highField: "hi",
        altText: "alt",
        tableFallbackId: "ds1",
      },
    ],
    [
      {
        id: "ds1",
        name: "DS",
        grain: "month",
        exactness: "exact",
        rowCount: 1,
        truncated: false,
        columns: [
          { key: "x", label: "X", type: "date" },
          { key: "y", label: "Y", type: "number" },
          { key: "lo", label: "Lo", type: "number" },
          { key: "hi", label: "Hi", type: "number" },
        ],
        rows: [{ x: "2026-01-01", y: 10, lo: 20, hi: 5 }],
      },
    ],
  );
  assert.equal(visCheck.visuals.length, 0);
  assert.equal(visCheck.errors.length, 1);
});

test("XLSX generator produces valid OOXML archive and neutralizes formula injection", () => {
  const bytes = buildXlsx([
    {
      name: "Summary",
      rows: [
        ["Label", "Value"],
        ["=CMD|' /C calc'!A0", 42.5],
        ["Normal", true],
      ],
    },
  ]);
  const out = execFileSync(
    "python3",
    [
      "-c",
      "import io, sys, zipfile, xml.etree.ElementTree as ET; z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); names=z.namelist(); assert '[Content_Types].xml' in names and 'xl/worksheets/sheet1.xml' in names; root=ET.fromstring(z.read('xl/worksheets/sheet1.xml')); txt=z.read('xl/worksheets/sheet1.xml').decode(); assert \"&apos;=CMD\" in txt or \"'=CMD\" in txt; print('OK')",
    ],
    { input: bytes, encoding: "utf8" },
  );
  assert.equal(out.trim(), "OK");
});
