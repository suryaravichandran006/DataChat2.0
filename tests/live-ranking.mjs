// Run explicitly against a running synthetic sandbox with an authorized live provider enabled.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
const origin = process.env.TEST_ORIGIN || "http://localhost:3000";
const pgContainer = process.env.DC_PG_CONTAINER || "dc20verify-postgres-1";
const expectedModel = process.env.PLANNING_MODEL;
assert.equal(process.env.LIVE, "1");
let cookie = "";
async function request(action, body = {}) {
  const response = await fetch(origin + "/api/v1/" + action, {
    method: "POST",
    headers: { origin, cookie, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  cookie = response.headers.get("set-cookie")?.split(";")[0] || cookie;
  const json = await response.json();
  assert.ok(response.ok, json.error);
  return json.data;
}
const workspace = await request("sandbox");
try {
  assert.notEqual(workspace.mode, "Local", "Live model must be configured");
  if (expectedModel) assert.equal(workspace.mode, expectedModel);
  const source = workspace.sources.find((s) => s.kind === "Sample").id;
  assert.match(source, /^[a-f0-9-]{36}$/);
  const totals = (field, scope = "") =>
    JSON.parse(
      execFileSync(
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
        {
          encoding: "utf8",
          input: `WITH facts AS (SELECT data FROM observations WHERE source='${source}'), regions AS (SELECT data->>'Region' label,sum((data->>'Revenue')::numeric) total FROM facts GROUP BY 1), grouped AS (SELECT data->>'${field}' label,sum((data->>'Revenue')::numeric) value FROM facts ${scope} GROUP BY 1) SELECT json_agg(grouped ORDER BY value DESC,label) FROM grouped;`,
        },
      ),
    );
  const regions = totals("Region"),
    products = totals(
      "Product",
      "WHERE data->>'Region'=(select label from regions order by total desc limit 1)",
    );
  let chat;
  for (const [question, truth] of [
    ["Show me total revenue by region.", regions],
    ["Now show only the top two.", regions.slice(0, 2)],
    ["Break down the leading region by product.", products],
  ]) {
    const job = await request("ask", { question, view: "Auto", source, chat });
    chat = job.chat;
    let row;
    for (let i = 0; i < 120; i++) {
      await new Promise((resolve) => setTimeout(resolve, 550));
      row = (await request("thread", { id: chat })).find(
        (x) => x.id === job.id,
      );
      if (row?.result) break;
    }
    console.log(
      question,
      row.status,
      row.result?.answer,
      row.result?.plan?.filters,
    );
    assert.equal(row.status, "Completed");
    assert.equal(row.result.evidence.model, workspace.mode);
    assert.deepEqual(
      row.result.points.map(({ label, value }) => ({ label, value })),
      truth,
    );
    if (truth === products) {
      assert.equal(row.result.evidence.rankedParent?.value, regions[0].label);
      assert.equal(row.result.plan.dimension, "Product");
      assert.equal(row.result.plan.limit, 0);
      assert.equal(
        products.reduce((n, x) => n + Math.round(100 * x.value), 0),
        Math.round(100 * regions[0].value),
      );
      console.log(products);
    }
  }
} finally {
  await request("logout");
}
