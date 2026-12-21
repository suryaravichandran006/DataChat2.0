import { test } from "node:test";
import assert from "node:assert/strict";
import { contextFor } from "@/lib/context";
import {
  indexCatalog,
  semanticScores,
  bindDefinition,
  bindCalendar,
  namedExpression,
  definition,
} from "@/lib/semantic";
import { interpret } from "@/lib/planner";
import { verifyClaims } from "@/lib/grounding";
import { executeWorkflow } from "@/lib/workflow";
import type { Catalog, Result } from "@/lib/types";

const catalog: Catalog = {
  table: "lab",
  fields: [
    { name: "Duration", type: "number" },
    { name: "Volume", type: "number" },
  ],
  description: "",
  refreshed: "",
  rows: 10,
};
const task = interpret("total volume", catalog);
const witness = {
  query: "SELECT",
  model: "Local",
  source: "synthetic",
  tokens: 0,
  ms: 0,
  asOf: "",
  matched: 3,
  checked: "total",
};
test("business formula controls numerator, denominator and mandatory filter", () => {
  const metric = definition.parse({
    name: "Flux",
    owner: "Engineer",
    version: "v2",
    unit: "L/s",
    aggregation: "ratio",
    metric: "Volume",
    secondary: "Duration",
    filters: [{ field: "Duration", operator: ">", value: "0" }],
  });
  const bound = bindDefinition(
    { ...catalog, metrics: [metric] },
    { ...task, metric: "@Flux" },
  );
  const raw = {
    ...task,
    aggregation: "ratio" as const,
    metric: "Volume",
    secondary: "Duration",
  };
  const c = { ...catalog, metrics: [metric] };
  const restored = namedExpression(c, raw, "What is our flux?");
  assert.equal(restored.metric, "@Flux");
  assert.equal(bindDefinition(c, restored).p.filters[0].field, "Duration");
  assert.equal(namedExpression(c, raw, "fluxometer readings").metric, "Volume");
  assert.equal(bound.p.aggregation, "ratio");
  assert.equal(bound.p.secondary, "Duration");
  assert.equal(bound.p.filters[0].value, "0");
  assert.throws(() => bindDefinition(catalog, { ...task, metric: "@Flux" }));
});
test("claim checker detects changed summary and invented value", () => {
  const r: Result = {
    answer: "Total 125",
    evidence: witness,
    points: [{ value: 125, label: "Total" }],
  };
  assert.equal(verifyClaims(r, task, r.points!, [125]).claims[0].value, 125);
  for (const answer of [
    "Total 1250",
    "Total 125.8",
    "Total -125",
    "Total 125 with 33",
  ]) {
    assert.throws(() => verifyClaims({ ...r, answer }, task, r.points!, [125]));
  }
  assert.throws(() =>
    verifyClaims({ ...r, answer: "Total 15" }, task, r.points!, [125]),
  );
  assert.throws(() =>
    verifyClaims(
      { ...r, answer: "Total 125 with 33" },
      task,
      r.points!,
      [125, 33],
    ),
  );
});
test("resource budget permits more than six independent tools", async () => {
  const steps = Array.from({ length: 8 }, (_, i) => ({
    task: {
      ...task,
      filters: [
        { field: "Duration", operator: ">" as const, value: String(i) },
      ],
    },
    filterFrom: -1,
  }));
  assert.equal(
    (
      await executeWorkflow(
        { steps, primary: 7 },
        async (p) => ({ plan: p, answer: "", evidence: witness }),
        new AbortController().signal,
      )
    ).length,
    8,
  );
});
test(
  "offline vectors retrieve a semantic match with no shared terms",
  { skip: !process.env.SEMANTIC_MODEL_DIR },
  async () => {
    const c = await indexCatalog({
      ...catalog,
      fields: [
        "hospital admissions",
        "electricity meters",
        "aircraft departures",
        "wage expense",
      ].map((meaning, i) => ({ name: "c" + i, type: "number", meaning })),
    });
    const q = "payroll costs";
    const scores = await semanticScores(c, q, new AbortController().signal);
    const top = contextFor(q, c, undefined, scores).fields[0];
    assert.equal(top.name, "c3");
  },
);

test("time plans bind only unambiguous authorized dates", () => {
  const date = { name: "joined", type: "date" as const };
  const p = {
    ...task,
    operation: "forecast" as const,
    grain: "week" as const,
    dimension: "",
  };
  const c = { ...catalog, fields: [date, ...catalog.fields] };
  assert.equal(bindCalendar(c, p).dimension, "joined");
  assert.throws(() => bindCalendar(catalog, p), /date field/);
  assert.throws(
    () => bindCalendar({ ...c, fields: [date, { ...date, name: "left" }] }, p),
    /date field/,
  );
  assert.throws(
    () => bindCalendar(c, { ...p, dimension: "unavailable" }),
    /date field/,
  );
});
test("comparison intervals require two aligned, completed calendar periods", () => {
  const c = {
    ...catalog,
    fields: [...catalog.fields, { name: "t", type: "date" as const }],
  };
  function determine(from: string, until: string, operator: "<" | "<=" = "<") {
    return bindCalendar(c, {
      ...task,
      operation: "contribution",
      grain: "none",
      secondary: "t",
      filters: [
        { field: "t", operator: ">=", value: from },
        { field: "t", operator, value: until },
      ],
    }).grain;
  }
  assert.equal(determine("2024-01-01", "2024-02-29", "<="), "month");
  assert.equal(determine("2022-07-01", "2023-01-01"), "quarter");
  assert.equal(determine("2021-01-01", "2023-01-01"), "year");
  assert.equal(determine("2024-01-01", "2024-01-15"), "week");
  assert.throws(() => determine("2024-02-02", "2024-04-02"), /interval/);
  assert.throws(() => determine("2024-02-01", "2024-03-01"), /interval/);
  assert.throws(() => determine("2099-01-01", "2099-03-01"), /interval/);
});
test("wide catalog retrieval preserves bridge paths and excludes unapproved lookups", () => {
  const edges = [
    { child: "telemetry", parent: "unit", left: ["u"], right: ["id"] },
    { child: "unit", parent: "site", left: ["s"], right: ["id"] },
  ];
  const c: Catalog = {
    ...catalog,
    table: "telemetry",
    graph: { version: "1", keys: {}, edges },
    fields: [
      ...Array.from({ length: 2000 }, (_, i) => ({
        name: "telemetry.c" + i,
        type: "number" as const,
      })),
      { name: "unit.s", type: "number" },
      { name: "site.district", type: "text" },
      { name: "unlinked.district", type: "text" },
    ],
    metrics: [
      definition.parse({
        name: "Radiance",
        aliases: ["apparent brightness"],
        unit: "W",
        metric: "telemetry.c1934",
        aggregation: "average",
        owner: "observer",
        version: "1",
      }),
    ],
  };
  const context = contextFor("average apparent brightness by district", c);
  assert.equal(context.metrics?.[0].name, "@Radiance");
  assert.ok(context.fields.some((f) => f.name === "telemetry.c1934"));
  assert.ok(context.fields.some((f) => f.name === "site.district"));
  assert.ok(!context.fields.some((f) => f.name === "unlinked.district"));
  assert.deepEqual(context.relationships, edges);
  assert.ok(context.partialCatalog);
  assert.ok(JSON.stringify(context).length < 12000);
});

import { bindRankedFollowup } from "@/lib/rankedFollowup";
test("previous winner is bound locally, preserving scope and rejecting ties and invented selections", () => {
  const c: Catalog = {
    ...catalog,
    fields: [
      ...catalog.fields,
      { name: "Zone", type: "text" },
      { name: "Channel", type: "text" },
    ],
  };
  const filters = [{ field: "Duration", operator: ">" as const, value: "10" }];
  const ranking = { ...task, dimension: "Zone", limit: 2, filters };
  const points = [
    { label: "Delta", value: 125 },
    { label: "Bay", value: 77 },
  ];
  const result: Result = {
    answer: "Delta 125",
    plan: ranking,
    points,
    evidence: witness,
  };
  const previous = {
    ...result,
    evidence: {
      ...witness,
      grounding: verifyClaims(result, ranking, points, [125]),
    },
  };
  const split = { ...task, dimension: "Channel", limit: 0 };
  const graph = {
    priorAction: "breakdown_first" as const,
    primary: 0,
    steps: [{ task: split, filterFrom: -1 }],
  };
  const child = bindRankedFollowup(graph, previous, c).steps[0].task;
  assert.equal(child.metric, task.metric);
  assert.equal(child.limit, 0);
  assert.deepEqual(child.filters, [
    ...filters,
    { field: "Zone", operator: "=", value: "Delta" },
  ]);
  assert.equal(previous.plan?.filters.length, 1);
  for (const label of ["(missing)", ""])
    assert.throws(
      () =>
        bindRankedFollowup(
          graph,
          { ...previous, points: [{ label, value: 125 }, points[1]] },
          c,
        ),
      /leader/,
    );
  assert.throws(
    () =>
      bindRankedFollowup(
        graph,
        { ...previous, points: [points[0], { label: "Bay", value: 125 }] },
        c,
      ),
    /leader/,
  );
  const one = {
    ...previous,
    plan: { ...ranking, limit: 1 },
    points: points.slice(0, 1),
  };
  assert.throws(() => bindRankedFollowup(graph, one, c), /leader/);
  assert.equal(
    bindRankedFollowup(
      graph,
      { ...one, evidence: { ...one.evidence, uniqueFirst: true } },
      c,
    ).steps[0].task.filters.at(-1)?.value,
    "Delta",
  );
  assert.throws(
    () =>
      bindRankedFollowup(
        {
          ...graph,
          steps: [
            {
              task: {
                ...split,
                filters: [{ field: "Zone", operator: "=", value: "Invented" }],
              },
              filterFrom: -1,
            },
          ],
        },
        previous,
        c,
      ),
    /conflicts/,
  );
});
