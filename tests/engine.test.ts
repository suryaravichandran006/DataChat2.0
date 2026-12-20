import "dotenv/config";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { db, pool } from "@/db";
import { jobs, orgs, users } from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { importCsv, sample } from "@/lib/sources";
import { compile, analyze } from "@/lib/engine";
import { interpret } from "@/lib/planner";
import { forecast, stats } from "@/lib/forecast";
import { enqueue, work, mine, cancel } from "@/lib/queue";
process.env.MODEL_EXPOSURE = "NEVER_SEND";
const clean: string[] = [];
after(async () => {
  for (const id of clean) await db.delete(orgs).where(eq(orgs.id, id));
  await pool.end();
});
async function tenant() {
  const [o] = await db.insert(orgs).values({ name: "Test" }).returning();
  clean.push(o.id);
  return (
    await db
      .insert(users)
      .values({ org: o.id, role: "member", name: "test" })
      .returning()
  )[0];
}
const history = Array.from({ length: 36 }, (_, i) => ({
  label: new Date(Date.UTC(2020, i, 1)).toISOString().slice(0, 10),
  value: i * 3 + 2,
}));
test("forecast rolling split extrapolates trend without future observations", () => {
  const x = forecast(history, 6, "month");
  assert.equal(x.forecast.model, "Trend");
  assert.equal(x.future[5].value, 125);
  assert.equal(x.forecast.scores.Trend.mae, 0);
  console.log(x.forecast);
});
test("rejects missing and insufficient history", () => {
  assert.throws(() => forecast(history.slice(0, 9), 4, "month"));
  assert.throws(() =>
    forecast(
      history.filter((_, i) => i !== 8),
      4,
      "month",
    ),
  );
});
test("zero values do not produce infinite metrics", () =>
  assert.equal(
    forecast(
      history.map((p) => ({ ...p, value: 0 })),
      6,
      "month",
    ).forecast.scores.Naive.wape,
    null,
  ));
test("robust statistics resist extreme values", () =>
  assert.equal(stats([3, 1, 2, 4, 10000]).median, 3));
test("real CSV: conditional sums, follow-up, scenario, grouping, nulls and correlation", async () => {
  const a = await tenant(),
    s = await importCsv(
      a.org,
      "Operations",
      "Site,Delay,Distance,Day\nWest,3,6,2023-01-01\nWest,,8,2023-02-01\nEast,4,8,2023-03-01\nEast,8,16,2023-04-01",
    );
  const run = (q: string, p?: ReturnType<typeof interpret>) =>
    analyze(s, q, p, async () => {}, new AbortController().signal);
  const x = await run("total delay");
  assert.equal(x.points![0].value, 15);
  assert.deepEqual(
    (await run("break down by site", x.plan)).points!.map((p) => p.value),
    [12, 3],
  );
  assert.equal((await run("total delay West")).points![0].value, 3);
  assert.equal((await run("delay increases by 15%")).points![0].value, 17.25);
  assert.equal(
    (await run("correlation of delay and distance")).points![0].value,
    1,
  );
  assert.equal((await run("count rows")).points![0].value, 4);
  assert.equal((await run("average delay")).points![0].value, 5);
  assert.equal((await run("median delay")).points![0].value, 4);
  await assert.rejects(run("total amount"));
  await assert.rejects(run("why did delay rise?"));
});
test("unknown fields and unregistered operations never compile", async () => {
  const a = await tenant(),
    s = await sample(a.org),
    p = interpret("Sales by region", s.catalog);
  assert.throws(() => compile(s, { ...p, metric: "Unknown" }));
  assert.throws(() => compile(s, { ...p, dimension: "Unknown" }));
  assert.throws(() => compile(s, { ...p, operation: "write" as never }));
  assert.throws(() =>
    compile(s, {
      ...p,
      filters: [{ field: "Revenue", value: "abc", operator: "=" }],
    }),
  );
});
test("tenant isolation, cancellation, competing claims and recovery of stale lease", async () => {
  const [a, b] = await Promise.all([tenant(), tenant()]);
  const s = await sample(a.org);
  await assert.rejects(enqueue(b, s.id, "count rows", "Auto"));
  const j = await enqueue(a, s.id, "count rows", "Auto");
  assert.equal(
    (
      await db
        .select()
        .from(jobs)
        .where(and(mine(b), eq(jobs.id, j.id)))
    ).length,
    0,
  );
  await cancel(b, j.id);
  await db
    .update(jobs)
    .set({ status: "Working", updated: new Date(0) })
    .where(eq(jobs.id, j.id));
  assert.equal(
    (await Promise.all([work(j.id), work(j.id)])).filter(Boolean).length,
    1,
  );
  assert.equal(
    (await db.select().from(jobs).where(eq(jobs.id, j.id)))[0].result
      ?.points![0].value,
    4320,
  );
  const k = await enqueue(a, s.id, "count rows", "Auto");
  await cancel(a, k.id);
  assert.equal(await work(k.id), false);
});
test("synthetic source: complete time series, controls and forecast", async () => {
  const a = await tenant(),
    s = await sample(a.org);
  const r = await analyze(
    s,
    "Forecast sales for the next 6 months",
    undefined,
    async () => {},
    new AbortController().signal,
  );
  assert.equal(r.points!.length, 42);
  assert.equal(r.evidence!.matched, 4320);
  console.log("Synthetic forecast:", r.forecast);
});
test("diagnostic breakdown reconciles two complete months and rejects unknown filters", async () => {
  const a = await tenant(),
    s = await sample(a.org);
  const run = (q: string) =>
    analyze(s, q, undefined, async () => {}, new AbortController().signal);
  const x = await run("Why did revenue decline last month by product?");
  assert.equal(x.points?.length, 6);
  assert.equal(x.evidence?.matched, 240);
  const y = await run("Compare revenue last month");
  assert.ok(
    Math.abs(
      x.points!.reduce((a, p) => a + p.value, 0) -
        (y.points![1].value - y.points![0].value),
    ) < 0.0001,
  );
  await assert.rejects(run("Sales in Atlantis"));
  await assert.rejects(run("Sales excluding West"));
  assert.ok((await run("sales over 200")).evidence!.matched < 4320);
});
import { investigate } from "@/lib/investigation";
test("scripted review contract drives real secondary computation; repeated plans stop", async () => {
  const a = await tenant(),
    s = await sample(a.org);
  const next = interpret("revenue by category", s.catalog);
  const r = await investigate(
    s,
    "revenue by region",
    undefined,
    async () => {},
    new AbortController().signal,
    async (trace) => ({
      tokens: 100,
      review: {
        decision: trace.findings.length > 1 ? "complete" : "investigate",
        next,
        primary: 0,
      },
    }),
  );
  assert.equal(r.investigation?.supporting[0].evidence?.matched, 4320);
  assert.equal(r.investigation?.tokens, 200);
  await assert.rejects(
    investigate(
      s,
      "revenue by category",
      undefined,
      async () => {},
      new AbortController().signal,
      async () => ({
        tokens: 100,
        review: { decision: "investigate", next, primary: 0 },
      }),
    ),
    /Repeated/,
  );
});
import { sql } from "drizzle-orm";
import { run } from "@/lib/sources";
test("abort active read-only query before timeout", async () => {
  const a = await tenant(),
    s = await sample(a.org);
  const controller = new AbortController();
  const start = Date.now();
  const timer = setTimeout(() => controller.abort(), 250);
  try {
    await assert.rejects(
      run(s, sql`select pg_sleep(5)`, sql`select 1`, controller.signal),
    );
    assert.ok(Date.now() - start < 2000);
    console.log(
      "Query interrupted after",
      Date.now() - start,
      "ms including 250 ms delay",
    );
  } finally {
    clearTimeout(timer);
  }
});

import { executeWorkflow } from "@/lib/workflow";
test("verified ranking feeds another aggregate, ties and cycles fail closed", async () => {
  const member = await tenant();
  const s = await importCsv(
    member.org,
    "Meter",
    "Zone,Load,Cost\nWest,2,11\nWest,4,12\nEast,5,23",
  );
  const signal = new AbortController().signal;
  const task = interpret("top 1 zone by load", s.catalog);
  const second = interpret("average cost", s.catalog);
  const execute = (p: typeof task) =>
    analyze(s, "", undefined, async () => {}, signal, p);
  const steps = [
    { task, filterFrom: -1 },
    { task: second, filterFrom: 0 },
  ];
  const result = await executeWorkflow({ steps, primary: 1 }, execute, signal);
  assert.equal(result[0].points?.length, 1);
  assert.equal(result[1].points?.[0].value, 11.5);
  assert.equal(result[1].plan?.filters[0].value, "West");
  steps[0].task = { ...task, metric: "Cost" };
  await assert.rejects(
    executeWorkflow({ steps, primary: 1 }, execute, signal),
    /tied/,
  );
  steps[0].filterFrom = 1;
  await assert.rejects(
    executeWorkflow({ steps, primary: 1 }, execute, signal),
    /dependency/,
  );
});

test("idempotency is scoped and stale attempts stop at the recovery ceiling", async () => {
  const u = await tenant(),
    s = await sample(u.org),
    key = crypto.randomUUID();
  const submit = (q = "count rows") =>
    enqueue(u, s.id, q, "Auto", undefined, undefined, key);
  const jobsSubmitted = await Promise.all([submit(), submit(), submit()]);
  assert.equal(new Set(jobsSubmitted.map((x) => x.id)).size, 1);
  await assert.rejects(submit("sum units"), /request key/);
  const { id } = jobsSubmitted[0];
  await db
    .update(jobs)
    .set({ attempts: 3, status: "Running", updated: new Date(0) })
    .where(eq(jobs.id, id));
  assert.equal(await work(id), false);
  const [final] = await db.select().from(jobs).where(eq(jobs.id, id));
  assert.equal(final.status, "Failed");
  assert.equal(final.attempts, 3);
});

test("non-additive business measures use paired rows and reject undefined denominators", async () => {
  const member = await tenant();
  const s = await importCsv(
    member.org,
    "Metrology",
    "Pressure,Duration\n10,1\n20,3\n,100\n40,",
  );
  const p = interpret("total pressure", s.catalog);
  const run = (aggregation: "ratio" | "weighted_mean") =>
    analyze(s, "", undefined, async () => {}, new AbortController().signal, {
      ...p,
      aggregation,
      secondary: "Duration",
    });
  assert.equal((await run("weighted_mean")).points![0].value, 17.5);
  assert.equal((await run("ratio")).points![0].value, 7.5);
  const zeros = await importCsv(
    member.org,
    "Unmeasured",
    "Pressure,Duration\n10,0",
  );
  await assert.rejects(
    analyze(
      zeros,
      "",
      undefined,
      async () => {},
      new AbortController().signal,
      { ...p, aggregation: "ratio", secondary: "Duration" },
    ),
    /undefined/,
  );
});
