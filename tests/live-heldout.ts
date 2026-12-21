import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db, pool } from "@/db";
import { eq } from "drizzle-orm";
import { orgs, users, sources, jobs } from "@/db/schema";
import { discover } from "@/lib/sources";
import { enqueue, work } from "@/lib/queue";
import { modelName, settings } from "@/lib/provider";
import type { Result } from "@/lib/types";
import assert from "node:assert/strict";

async function evaluate() {
  assert.ok(process.env.LIVE === "1" && modelName() !== "Local");
  const dir = mkdtempSync(join(tmpdir(), "dc-labs-")),
    path = join(dir, "synthetic.sqlite");
  const [o] = await db
    .insert(orgs)
    .values({ name: "Synthetic labs" })
    .returning();
  try {
    const file = new DatabaseSync(path);
    file.exec(
      "create table benches(id integer primary key, section text);create table batches(bench_id integer, t0 date,x7 integer,x8 integer,flags integer);begin",
    );
    const names = [
      "Eider",
      "Skylark",
      "Sparrow",
      "Teal",
      "Cormorant",
      "Wren",
      "Curlew",
      "Plover",
    ];
    names.forEach((v, i) =>
      file.prepare("insert into benches values(?,?)").run(i, v),
    );
    const insert = file.prepare("insert into batches values(?,?,?,?,?)");
    const facts = Array.from({ length: 48 * 8 }, (_, i) => {
      const b = i % 8,
        m = Math.floor(i / 8),
        day = new Date(Date.UTC(2020, m, 1)).toISOString().slice(0, 10);
      const x = 50 + 3 * b + 2 * m + (b === 6 ? 200 : 0),
        y = 5 + (b % 3);
      insert.run(b, day, x, y, i % 9);
      return { b, m, x, y };
    });
    file.exec("commit");
    file.close();
    const [member] = await db
      .insert(users)
      .values({ org: o.id, role: "member", name: "Synthetic" })
      .returning();
    process.env.DC_SOURCE_HELDOUT = path;
    process.env.SOURCE_REGISTRY = JSON.stringify({
      unknown: {
        org: o.id,
        provider: "sqlite",
        root: "batches",
        targetEnv: "DC_SOURCE_HELDOUT",
        tables: {
          benches: ["id", "section"],
          batches: ["bench_id", "t0", "x7", "x8", "flags"],
        },
        exposure: "ALLOWED",
        inferSamples: 100,
        entityFields: ["benches.section"],
        meanings: {
          "batches.x7": "Number of specimens processed",
          "batches.x8": "Operating hours",
          "batches.t0": "Date on which samples were processed",
          "benches.section": "Laboratory section name",
        },
        relationships: [
          {
            child: "batches",
            parent: "benches",
            left: ["bench_id"],
            right: ["id"],
          },
        ],
        metrics: [
          {
            name: "Productivity",
            aliases: ["processing throughput"],
            unit: "specimens per operating hour",
            metric: "batches.x7",
            secondary: "batches.x8",
            aggregation: "ratio",
            version: "1",
            owner: "lab",
          },
        ],
      },
    });
    const catalog = await discover(o.id, "unknown");
    const [s] = await db
      .insert(sources)
      .values({
        org: o.id,
        name: "Synthetic lab",
        ref: "unknown",
        kind: "Relational",
        catalog,
      })
      .returning();
    const total = (key: "x" | "y", rows = facts) =>
      rows.reduce((a, r) => a + r[key], 0);
    const sections = names
      .map((label, b) => ({
        label,
        value: total(
          "x",
          facts.filter((r) => r.b === b),
        ),
      }))
      .sort((a, b) => b.value - a.value);
    const near = (x: number | undefined, y: number) =>
      x != null && Math.abs(x - y) < 1e-6;
    const cases: [string, number, (r: Result) => boolean][] = [
      [
        "Which laboratory section processed the most specimens in all available history?",
        1,
        (r) =>
          r.points?.[0].label === sections[0].label &&
          near(r.points[0].value, sections[0].value),
      ],
      [
        "Compute our defined productivity metric across all history.",
        0,
        (r) =>
          r.evidence?.definition?.name === "Productivity" &&
          near(r.points?.[0].value, total("x") / total("y")),
      ],
      [
        "Total specimens processed in the Skylrk section.",
        1,
        (r) =>
          near(
            r.points?.[0].value,
            sections.find((x) => x.label === "Skylark")!.value,
          ),
      ],
      [
        "Find outlier sections using robust anomaly detection on total specimens processed per section.",
        1,
        (r) =>
          r.points?.length === 1 &&
          r.points[0].label === "Curlew" &&
          near(r.points[0].value, sections[0].value),
      ],
      [
        "Give descriptive statistics across the totals of processed specimens for each section.",
        1,
        (r) =>
          near(r.stats?.mean, total("x") / 8) &&
          near(r.stats?.median, (sections[3].value + sections[4].value) / 2),
      ],
      [
        "Forecast total specimens processed per month for three months after the last observed month.",
        0,
        (r) =>
          r.points?.length === 51 &&
          [0, 1, 2].every((i) =>
            near(
              r.points?.[48 + i]?.value,
              total(
                "x",
                facts.filter((x) => x.m === 47),
              ) +
                16 * (i + 1),
            ),
          ),
      ],
      [
        "How much did each section contribute to the change in total specimens processed from November 2023 to December 2023?",
        1,
        (r) =>
          r.points?.length === 8 &&
          r.points.every((p) => p.value === 2 && p.current === p.prior! + 2),
      ],
      [
        "What would the total processed specimen count be if it increased by 15%?",
        0,
        (r) =>
          near(
            r.envelope?.specialized?.scenario?.projectedValue ??
              r.points?.[0].value,
            total("x") * 1.15,
          ),
      ],
    ];
    let passes = 0;
    console.log(
      JSON.stringify({
        provider: settings().provider,
        model: modelName(),
        rows: facts.length,
        vector: !!catalog.index,
      }),
    );
    for (const [q, expected, verify] of cases) {
      const start = Date.now();
      const job = await enqueue(member, s.id, q, "Auto");
      await work(job.id);
      const [done] = await db.select().from(jobs).where(eq(jobs.id, job.id));
      const result = done.result;
      const joins = result?.evidence?.joins?.length;
      const ok = !!(
        done.status === "Completed" &&
        result?.evidence?.grounding &&
        joins === expected &&
        verify(result)
      );
      console.log(
        JSON.stringify({
          q,
          ok,
          status: done.status,
          msg: done.status === "Clarification" ? result?.answer : undefined,
          plan: result?.plan,
          joins,
          expected,
          tool: ok ? undefined : result?.method,
          stats: ok ? undefined : result?.stats,
          ms: Date.now() - start,
          usage: result?.evidence?.usage,
        }),
      );
      if (ok) passes++;
    }
    assert.equal(passes, cases.length);
  } finally {
    rmSync(dir, { recursive: true });
    await db.delete(orgs).where(eq(orgs.id, o.id));
  }
}
evaluate()
  .catch((e) => {
    console.error(
      e instanceof assert.AssertionError ? e.message : "Evaluation failed",
    );
    process.exitCode = 1;
  })
  .finally(() => pool.end());
