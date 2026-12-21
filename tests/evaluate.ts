import "dotenv/config";
import { db, pool } from "@/db";
import { eq } from "drizzle-orm";
import { orgs } from "@/db/schema";
import { importCsv } from "@/lib/sources";
import { investigate } from "@/lib/investigation";
import { modelName } from "@/lib/planner";
const sets = [
  ["retail", "Units", "Department"],
  ["ecommerce", "Freight", "Channel"],
  ["finance", "Principal", "Branch"],
  ["manufacturing", "Scrap", "Plant"],
  ["logistics", "Distance", "Route"],
  ["saas", "Seats", "Tier"],
  ["healthcare", "Duration", "Ward"],
  ["heldout", "XQ_13", "U8"],
];
type Row = { v: number | null; g: string };
function cases(m: string, d: string, data: Row[]) {
  const all = data.flatMap((x) => (x.v === null ? [] : [x.v])),
    sum = (a: number[]) => a.reduce((a, b) => a + b, 0),
    total = sum(all),
    byGroup = Object.entries(Object.groupBy(data, (x) => x.g))
      .map(([k, rows]) => ({
        label: k,
        value: sum(rows!.map((r) => r.v || 0)),
      }))
      .sort((a, b) => b.value - a.value);
  const checks: [string, number | typeof byGroup][] = [];
  for (const prefix of ["", "Please show ", "Calculate ", "What is the "]) {
    checks.push(
      [`${prefix}total ${m}`, total],
      [`${prefix}average ${m}`, total / all.length],
      [`${prefix}maximum ${m}`, Math.max(...all)],
      [`${prefix}minimum ${m}`, Math.min(...all)],
      [`${prefix}count rows`, data.length],
      [`${prefix}total ${m} by ${d}`, byGroup],
      [`${prefix}top 2 ${d} by ${m}`, byGroup.slice(0, 2)],
      [
        `${prefix}total ${m} in Gamma`,
        byGroup.find((x) => x.label === "Gamma")!.value,
      ],
    );
  }
  return checks;
}
async function evaluate() {
  if (process.env.LIVE !== "1") process.env.MODEL_EXPOSURE = "NEVER_SEND";
  if (process.env.LIVE === "1" && modelName() === "Local")
    throw Error("Model not configured");
  const [o] = await db.insert(orgs).values({ name: "Evaluation" }).returning();
  let passed = 0,
    failed = 0,
    tokens = 0,
    cost = 0,
    unpriced = 0,
    modelMs = 0;
  const start = Date.now();
  try {
    for (const [i, [name, m, d]] of sets.entries()) {
      const rows = Array.from({ length: 113 + i * 9 }, (_, j) => ({
          v: j % 17 ? (j * 13 + i * 71) % 199 : null,
          g: ["Alpha", "Beta", "Gamma"][j % 3],
        })),
        csv = [`${m},${d}`, ...rows.map((r) => `${r.v ?? ""},${r.g}`)].join(
          "\n",
        ),
        source = await importCsv(o.id, name, csv);
      let score = 0;
      for (const [q, truth] of cases(m, d, rows)) {
        let correct = false;
        try {
          const r = await investigate(
            source,
            q,
            undefined,
            async () => {},
            new AbortController().signal,
          );
          const p = r.points!;
          tokens += r.investigation?.tokens ?? r.evidence!.tokens;
          for (const call of r.evidence?.usage || []) {
            modelMs += call.ms;
            if (call.estimatedUSD === null) unpriced++;
            else cost += call.estimatedUSD;
          }
          correct =
            typeof truth === "number"
              ? p.length === 1 && Math.abs(p[0].value - truth) < 1e-8
              : p.length === truth.length &&
                truth.every(
                  (x, j) => p[j].label === x.label && p[j].value === x.value,
                );
        } catch {}
        if (correct) {
          passed++;
          score++;
        } else {
          failed++;
          console.log("Failed", q);
        }
      }
      console.log(name, score, "of 32");
    }
    console.log({
      planner: modelName(),
      passed,
      failed,
      tokens,
      modelMs,
      estimatedUSD: unpriced ? null : cost,
      unpriced,
      ms: Date.now() - start,
    });
    if (failed) process.exitCode = 1;
  } finally {
    await db.delete(orgs).where(eq(orgs.id, o.id));
  }
}
evaluate().finally(() => pool.end());
