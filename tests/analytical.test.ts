import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { discover } from "@/lib/sources";
import { analyze } from "@/lib/engine";
import type { Plan } from "@/lib/types";

test("explicit plans reconcile changes, projections and future intervals on SQLite", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "dc-energy-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "observations.db");
  const db = new DatabaseSync(path);
  db.exec("create table generation(day date,zone text,kwh integer); begin");
  const add = db.prepare("insert into generation values(?,?,?)");
  for (let i = 0; i < 48; i++) {
    const day = new Date(Date.UTC(2018, i, 1)).toISOString().slice(0, 10);
    add.run(day, "east", 500 + i * 4);
    add.run(day, "west", 800 - i);
  }
  db.exec("commit");
  db.close();
  process.env.MODEL_EXPOSURE = "NEVER_SEND";
  process.env.DC_SOURCE_POWER = path;
  process.env.SOURCE_REGISTRY = JSON.stringify({
    power: {
      org: "grid",
      provider: "sqlite",
      targetEnv: "DC_SOURCE_POWER",
      root: "generation",
      tables: { generation: ["day", "zone", "kwh"] },
    },
  });
  const source = {
    id: "fixture",
    created: new Date(),
    kind: "Relational",
    name: "Synthetic",
    org: "grid",
    ref: "power",
    catalog: await discover("grid", "power"),
  };
  const run = (task: Partial<Plan>) =>
    analyze(
      source,
      "",
      undefined,
      async () => {},
      new AbortController().signal,
      {
        metric: "generation.kwh",
        aggregation: "sum",
        operation: "aggregate",
        filters: [],
        dimension: "",
        grain: "none",
        limit: 0,
        order: "highest",
        secondary: "",
        horizon: 4,
        percent: 0,
        clarification: "",
        ...task,
      },
    );
  const change = await run({
    operation: "contribution",
    secondary: "generation.day",
    dimension: "generation.zone",
    grain: "month",
    filters: [
      { field: "generation.day", operator: ">=", value: "2021-11-01" },
      { field: "generation.day", operator: "<", value: "2022-01-01" },
    ],
  });
  assert.deepEqual(
    change.points?.map((x) => [x.label, x.value]),
    [
      ["east", 4],
      ["west", -1],
    ],
  );
  const scenario = await run({ operation: "scenario", percent: -25 });
  assert.equal(scenario.points?.[0].value, ((48 * (1300 + 1441)) / 2) * 0.75);
  const projection = await run({
    operation: "forecast",
    dimension: "generation.day",
    order: "chronological",
    grain: "month",
  });
  assert.deepEqual(
    projection.points?.filter((x) => x.predicted).map((x) => x.value),
    [1444, 1447, 1450, 1453],
  );
  assert.ok(projection.evidence?.grounding);
  if (process.env.SCIENCE_PYTHON)
    assert.ok(projection.forecast?.scores["Lag forest"]);
});
