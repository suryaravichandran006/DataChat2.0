import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { interpret } from "@/lib/planner";
import type { Catalog, Plan } from "@/lib/types";
const catalog: Catalog = {
  description: "",
  table: "X",
  rows: 22,
  refreshed: "",
  fields: [
    { name: "Load", type: "number" },
    { name: "Capacity", type: "number" },
    { name: "Actual", type: "date" },
    { name: "Depot", type: "text", examples: ["Alpha", "Beta"] },
  ],
};
const ask = (q: string, p?: Plan) =>
  interpret(q, catalog, p, new Date("2025-01-05T10:13:00Z"));
for (const q of [
  "amount",
  "Load and Capacity",
  "Load by unidentified",
  "Load in Unknown",
  "Load for yesterday",
  "Load except Alpha",
  "Load by Depot in January",
  "Average of Capacity divided by Load",
  "Load grouped by Depot per day",
  "Load for 2023 and 2024",
  "Load grouped by Phantom",
  "Load by week and depot",
  "total Load for next month",
  "Load since 2011",
  "How many distinct unidentified?",
  "sales prediction",
  "most common load",
  "Load if Capacity changes",
  "Load growth by customer",
  "Load for the last 15 minutes",
  "Delete load",
  "Load forecast next 60 months",
  "Load at depot Delta",
])
  test("Abstain: " + q, () => assert.throws(() => ask(q)));
test("follow-up preserves prior entity and replaces time only", () => {
  const a = ask("total Load in Alpha last month");
  const b = ask("compare that with last year", a);
  assert.equal(b.metric, "Load");
  assert.deepEqual(
    b.filters.map((x) => x.value),
    ["Alpha", "2023-01-01", "2025-01-01"],
  );
});
test("calendar quarter rollover", () =>
  assert.deepEqual(
    ask("Capacity last quarter").filters.map((x) => x.value),
    ["2024-10-01", "2025-01-01"],
  ));
test("distinct numeric identifier", () =>
  assert.equal(ask("distinct Load").metric, "Load"));
test("daily forecast granularity", () =>
  assert.equal(ask("forecast daily Load for next 7 days").grain, "day"));
test("unknown qualifiers cannot silently turn into unfiltered totals", () =>
  assert.throws(() => ask("Total load for the premium segment")));

import { checkPayload, usage, checkBudget } from "@/lib/modelPolicy";
test("model payload rejects configured secrets and connection URIs before transport", () => {
  const original = process.env;
  try {
    process.env = {
      ...original,
      SOURCE_REGISTRY: JSON.stringify({ lab: { targetEnv: "DC_SOURCE_LAB" } }),
      DC_SOURCE_LAB: "postgresql://reader:private%20phrase@localhost/db",
    };
    assert.throws(() =>
      checkPayload(JSON.stringify({ question: "private phrase" })),
    );
    assert.throws(() => checkPayload("mysql://a:b@localhost"));
    checkPayload("total consumption grouped by province");
  } finally {
    process.env = original;
  }
});
test("missing prices stay unknown, configured costs and spend veto are deterministic", () => {
  const original = process.env;
  try {
    process.env = {
      ...original,
      PLANNING_MODEL: "modelA",
      MODEL_BUDGET_USD: "0.01",
      MODEL_PRICES_PER_MILLION: JSON.stringify({
        modelA: { input: 2, output: 5 },
      }),
    };
    assert.equal(usage("modelA", 1000, 200, 0).estimatedUSD, 0.003);
    assert.equal(usage("modelB", 1000, 200, 0).estimatedUSD, null);
    assert.throws(() => checkBudget(), /budget/);
  } finally {
    process.env = original;
  }
});
