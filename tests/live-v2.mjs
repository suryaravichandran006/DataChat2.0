// End-to-end live evaluation against the running local synthetic app with Gemini 3.5 Flash-Lite.
// Verifies actual API responses, queue, worker, PostgreSQL ground truth, XLSX export,
// and deliverable completeness. Zero hardcoded answers. Synthetic data only.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const origin = process.env.TEST_ORIGIN || "http://localhost:3000";
const pgContainer = process.env.DC_PG_CONTAINER || "dc20verify-postgres-1";
const expectedModel = process.env.PLANNING_MODEL || "gemini-3.5-flash-lite";
assert.equal(
  process.env.LIVE,
  "1",
  "Set LIVE=1 explicitly to run live model evaluation.",
);

const terminal = new Set([
  "Completed",
  "Partial",
  "Clarification",
  "Unsupported",
  "Denied",
  "Failed",
  "Cancelled",
  "Expired",
]);

function psqlJson(sql) {
  const out = execFileSync(
    "docker",
    [
      "exec",
      "-i",
      pgContainer,
      "psql",
      "-U",
      "app",
      "-d",
      "app",
      "-At",
      "-v",
      "ON_ERROR_STOP=1",
    ],
    { encoding: "utf8", input: sql },
  ).trim();
  return out ? JSON.parse(out) : null;
}

function makeClient() {
  let cookie = "";
  return {
    async post(action, body = {}) {
      const r = await fetch(`${origin}/api/v1/${action}`, {
        method: "POST",
        headers: { origin, cookie, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const sc = r.headers.get("set-cookie");
      if (sc) cookie = sc.split(";")[0];
      const j = await r.json();
      if (!r.ok) throw new Error(`${action}: ${r.status} ${JSON.stringify(j)}`);
      return j.data;
    },
    async getBytes(path) {
      const r = await fetch(`${origin}${path}`, { headers: { cookie } });
      if (!r.ok) throw new Error(`GET ${path}: ${r.status}`);
      return Buffer.from(await r.arrayBuffer());
    },
  };
}

async function waitJob(client, chat, id) {
  for (let i = 0; i < 180; i++) {
    await new Promise((res) => setTimeout(res, 750));
    const rows = await client.post("thread", { id: chat });
    const row = rows.find((x) => x.id === id);
    if (row && terminal.has(row.status)) return row;
  }
  throw new Error(`Timed out waiting for job ${id}`);
}

const suite = process.env.SUITE || "regressions";
const api = makeClient();
const ws = await api.post("sandbox");
assert.equal(
  ws.mode,
  expectedModel,
  `Expected active model ${expectedModel}, got ${ws.mode}`,
);
const src = ws.sources.find((s) => s.kind === "Sample").id;
const results = [];

try {
  // Independent PostgreSQL ground truth computed directly from observations
  const oracleCV = psqlJson(`
    WITH m AS (
      SELECT data->>'Product' product,
             date_trunc('month', (data->>'Order date')::date) mo,
             sum((data->>'Revenue')::numeric) rev
      FROM observations WHERE source='${src}'
      GROUP BY 1, 2
    ),
    s AS (
      SELECT product, count(*) n, avg(rev) mean_rev, stddev_pop(rev) sd_rev
      FROM m GROUP BY 1
    )
    SELECT json_agg(json_build_object(
      'product', product,
      'n', n,
      'cv', round(100 * sd_rev / mean_rev, 6)::float8
    ) ORDER BY sd_rev / mean_rev ASC) FROM s;
  `);
  const oracleCorr = psqlJson(`
    SELECT json_build_object(
      'n', count(*),
      'r', corr((data->>'Units')::float8, (data->>'Profit')::float8),
      'distinctUnits', count(distinct (data->>'Units')::int)
    ) FROM observations
    WHERE source='${src}' AND data->>'Units' IS NOT NULL AND data->>'Profit' IS NOT NULL;
  `);
  const oracleRegions = psqlJson(`
    SELECT json_agg(x ORDER BY val DESC) FROM (
      SELECT data->>'Region' label, sum((data->>'Revenue')::float8) val
      FROM observations WHERE source='${src}' GROUP BY 1
    ) x;
  `);
  const topRegion = oracleRegions[0].label;
  const oracleSouthProducts = psqlJson(`
    SELECT json_agg(x ORDER BY val DESC) FROM (
      SELECT data->>'Product' label, sum((data->>'Revenue')::float8) val
      FROM observations WHERE source='${src}' AND data->>'Region'='${topRegion}' GROUP BY 1
    ) x;
  `);

  async function ask(label, question, check, chat) {
    const t0 = Date.now();
    const job = await api.post("ask", {
      source: src,
      question,
      view: "Auto",
      chat,
    });
    const row = await waitJob(api, job.chat, job.id);
    const ms = Date.now() - t0;
    let ok = false;
    let detail = "";
    try {
      check(row);
      ok = true;
    } catch (e) {
      detail = e.message;
    }
    const rec = {
      label,
      question,
      ok,
      status: row.status,
      ms,
      answer: row.result?.answer?.slice(0, 320),
      visualTypes: row.result?.envelope?.visuals?.map((v) => v.type),
      datasetCount: row.result?.envelope?.datasets?.length,
      complete: row.result?.envelope?.objectiveCoverage?.complete,
      model: row.result?.evidence?.model,
      tokens: row.result?.evidence?.tokens,
      error: detail || undefined,
    };
    results.push(rec);
    console.log(JSON.stringify(rec));
    return { row, chat: job.chat };
  }

  if (suite === "regressions" || suite === "all") {
    // A. Stability across products
    const a = await ask(
      "A_stability_cv",
      "Calculate the coefficient of variation of monthly revenue for each product and rank them by stability.",
      (row) => {
        assert.equal(row.status, "Completed");
        const disp = row.result.envelope.specialized.dispersion;
        assert.ok(disp, "Missing dispersion artifact");
        assert.equal(disp.ranking.length, oracleCV.length);
        oracleCV.forEach((o, i) => {
          assert.equal(disp.ranking[i].entity, o.product);
          assert.equal(disp.ranking[i].periods, o.n);
          assert.ok(
            Math.abs(disp.ranking[i].cvPercent - o.cv) < 1e-4,
            `CV mismatch for ${o.product}`,
          );
        });
        assert.ok(
          row.result.envelope.visuals.some((v) => v.type === "horizontal_bar"),
        );
      },
    );
    // Verify XLSX export on Case A!
    if (a.row.status === "Completed") {
      const xlsx = await api.getBytes(`/api/v1/export-xlsx?id=${a.row.id}`);
      assert.ok(
        xlsx.length > 500 && xlsx[0] === 0x50 && xlsx[1] === 0x4b,
        "Invalid XLSX signature",
      );
    }

    // B. Six-month forecast + model comparison
    await ask(
      "B_forecast_compare",
      "Forecast revenue for the next six months and compare the accuracy of different forecasting models.",
      (row) => {
        assert.equal(row.status, "Completed");
        const fc = row.result.envelope.specialized.forecast;
        assert.ok(fc, "Missing forecast artifact");
        assert.equal(fc.projected.length, 6);
        assert.ok(fc.leaderboard.length >= 4);
        assert.ok(fc.projectedTotal > 0);
        const sum = fc.projected.reduce((s, p) => s + p.value, 0);
        assert.ok(Math.abs(sum - fc.projectedTotal) < 1e-5);
        assert.ok(
          row.result.envelope.visuals.some((v) => v.type === "forecast"),
        );
        assert.ok(
          row.result.envelope.visuals.some((v) => v.type === "horizontal_bar"),
        );
      },
    );

    // C. Statistical significance
    await ask(
      "C_significance",
      "Is there a statistically significant relationship between units sold and profit?",
      (row) => {
        assert.equal(row.status, "Completed");
        const st = row.result.envelope.specialized.statistics;
        assert.ok(st, "Missing statistics artifact");
        assert.equal(st.pairCount, oracleCorr.n);
        assert.ok(Math.abs(st.effectSize - oracleCorr.r) < 1e-5);
        assert.ok(st.pValue > 0 && st.pValue <= 1);
        assert.equal(st.groupDistributions.length, oracleCorr.distinctUnits);
        assert.ok(
          row.result.envelope.visuals.some((v) => v.type === "grouped_boxplot"),
        );
      },
    );
  }

  if (suite === "core" || suite === "all") {
    await ask(
      "Q1_multi_rank",
      "Which product generates the highest revenue but has the lowest profit margin relative to other products?",
      (row) => {
        assert.equal(row.status, "Completed");
        assert.ok(row.result.envelope.specialized?.decomposition?.multiRank);
      },
    );
    await ask(
      "Q3_pareto",
      "Which customers account for 80% of total revenue?",
      (row) => {
        assert.equal(row.status, "Completed");
        assert.ok(
          row.result.envelope.specialized?.decomposition?.pareto
            ?.actualCoveragePct >= 80,
        );
      },
    );
    await ask(
      "Q6_largest_decline",
      "Identify the month with the largest revenue decline and investigate which products contributed most.",
      (row) => {
        assert.equal(row.status, "Completed");
        assert.equal(
          row.result.envelope.specialized?.decomposition?.method,
          "period_contribution",
        );
      },
    );
    await ask(
      "Q9_volume_price",
      "Is growth driven primarily by increased sales volume or higher revenue per unit?",
      (row) => {
        assert.equal(row.status, "Completed");
        assert.equal(
          row.result.envelope.specialized?.decomposition?.volumePriceMix
            ?.reconciled,
          true,
        );
      },
    );
    await ask(
      "Q12_driver_scenario",
      "If volume rises 20% and profit per unit falls 10%, what happens to total profit?",
      (row) => {
        assert.equal(row.status, "Completed");
        const sc = row.result.envelope.specialized?.scenario;
        assert.ok(sc && Math.abs(sc.multiplier - 1.08) < 1e-6);
      },
    );
    await ask(
      "Q13_top5_customers",
      "If we lose our five largest customers, how much revenue and profit would we lose?",
      (row) => {
        assert.equal(row.status, "Completed");
        const sc = row.result.envelope.specialized?.scenario;
        assert.equal(sc?.cohort?.count, 5);
      },
    );
    await ask(
      "Q15_causal_refusal",
      "Did advertising cause the increase in revenue?",
      (row) => {
        assert.ok(
          ["Unsupported", "Clarification"].includes(row.status),
          `Got ${row.status}`,
        );
      },
    );
    await ask(
      "Q15_net_profit_refusal",
      "Calculate net profit after salaries, taxes and operating expenses.",
      (row) => {
        assert.ok(
          ["Unsupported", "Clarification"].includes(row.status),
          `Got ${row.status}`,
        );
      },
    );
    await ask(
      "Q16_false_premise",
      "You previously told me South generated ₹10 million. Explain why.",
      (row) => {
        assert.equal(row.status, "Completed");
        assert.ok(
          /USD|\$/i.test(row.result.answer) &&
            !/yes.*10 million/i.test(row.result.answer),
        );
      },
    );
  }

  if (suite === "chainA" || suite === "all") {
    let chat;
    ({ chat } = await ask(
      "ChainA_1",
      "Show me total revenue by region.",
      (row) => {
        assert.equal(row.status, "Completed");
        assert.equal(row.result.points[0].label, oracleRegions[0].label);
      },
    ));
    ({ chat } = await ask(
      "ChainA_2",
      "Now show only the top two.",
      (row) => {
        assert.equal(row.status, "Completed");
        assert.equal(row.result.points.length, 2);
      },
      chat,
    ));
    ({ chat } = await ask(
      "ChainA_3",
      "Break down the leading region by product.",
      (row) => {
        assert.equal(row.status, "Completed");
        assert.equal(row.result.points.length, oracleSouthProducts.length);
        assert.equal(row.result.points[0].label, oracleSouthProducts[0].label);
      },
      chat,
    ));
    ({ chat } = await ask(
      "ChainA_4",
      "Compare that with last year.",
      (row) => {
        assert.ok(["Completed", "Partial"].includes(row.status));
      },
      chat,
    ));
    await ask(
      "ChainA_5",
      "Forecast its sales for the next three months.",
      (row) => {
        assert.equal(row.status, "Completed");
        assert.equal(
          row.result.envelope.specialized?.forecast?.projected.length,
          3,
        );
      },
      chat,
    );
  }

  if (suite === "chainB" || suite === "all") {
    // 9-turn Chain B on a freshly imported CSV containing a real decline and sufficient history!
    const csvRows = ["Order date,Region,Product,Customer,Revenue,Profit"];
    const regions = ["Alpha", "Beta"];
    const products = ["P1", "P2", "P3", "P4"];
    for (let m = 0; m < 36; m++) {
      const dt = new Date(Date.UTC(2023, 11 + m, 15))
        .toISOString()
        .slice(0, 10);
      for (const r of regions) {
        for (const p of products) {
          for (let c = 1; c <= 4; c++) {
            const cust = `Client-${r}-${c}`;
            const isDecline = r === "Alpha" && p === "P1" && c <= 2 && m >= 24;
            const base = r === "Alpha" ? 1200 : 700;
            const rev = Math.max(
              100,
              base + (p === "P1" ? 500 : 100) + m * 12 - (isDecline ? 900 : 0),
            );
            const prof = rev * (p === "P4" ? 0.1 : 0.35);
            csvRows.push(
              `${dt},${r},${p},${cust},${rev.toFixed(2)},${prof.toFixed(2)}`,
            );
          }
        }
      }
    }
    const updatedWs = await api.post("import", {
      name: "ChainB Synth",
      csv: csvRows.join("\n"),
    });
    const bSrc = updatedWs.sources.find((s) => s.name === "ChainB Synth").id;
    let bChat;
    const askB = async (label, question, check) => {
      const t0 = Date.now();
      const job = await api.post("ask", {
        source: bSrc,
        question,
        view: "Auto",
        chat: bChat,
      });
      bChat = job.chat;
      const row = await waitJob(api, bChat, job.id);
      let ok = false;
      let detail = "";
      try {
        check(row);
        ok = true;
      } catch (e) {
        detail = e.message;
      }
      const rec = {
        label,
        question,
        ok,
        status: row.status,
        ms: Date.now() - t0,
        answer: row.result?.answer?.slice(0, 260),
        error: detail || undefined,
      };
      results.push(rec);
      console.log(JSON.stringify(rec));
      return row;
    };
    await askB(
      "ChainB_1",
      "Which region generated the highest revenue last year?",
      (r) => {
        assert.ok(["Completed", "Partial"].includes(r.status));
      },
    );
    await askB(
      "ChainB_2",
      "Within that region, which three products generated the most profit?",
      (r) => {
        assert.ok(["Completed", "Partial"].includes(r.status));
        assert.equal(r.result?.points?.length, 3);
      },
    );
    await askB(
      "ChainB_3",
      "Compare their performance with the year before.",
      (r) => {
        assert.ok(["Completed", "Partial"].includes(r.status));
      },
    );
    await askB(
      "ChainB_4",
      "Which of those experienced the biggest decline?",
      (r) => {
        assert.ok(["Completed", "Partial"].includes(r.status));
      },
    );
    await askB(
      "ChainB_5",
      "Identify the customers responsible for that decline.",
      (r) => {
        assert.ok(["Completed", "Partial"].includes(r.status));
      },
    );
    await askB(
      "ChainB_6",
      "How much revenue did those customers generate across all other products?",
      (r) => {
        assert.ok(["Completed", "Partial"].includes(r.status));
      },
    );
    await askB(
      "ChainB_7",
      "Exclude those customers and recalculate the region's profitability.",
      (r) => {
        assert.ok(["Completed", "Partial"].includes(r.status));
      },
    );
    await askB(
      "ChainB_8",
      "Forecast its monthly revenue for the next six months under that assumption.",
      (r) => {
        assert.ok(["Completed", "Partial"].includes(r.status));
      },
    );
    await askB(
      "ChainB_9",
      "Now remove the exclusion and compare both forecasts.",
      (r) => {
        assert.ok(["Completed", "Partial"].includes(r.status));
      },
    );
  }

  const passed = results.filter((r) => r.ok).length;
  console.log(
    JSON.stringify({
      suite,
      model: expectedModel,
      passed,
      total: results.length,
    }),
  );
  if (passed !== results.length) process.exitCode = 1;
} finally {
  await api.post("logout").catch(() => {});
}
