import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db, pool } from "@/db";
import { eq } from "drizzle-orm";
import { orgs, users, sources, jobs } from "@/db/schema";
import { discover } from "@/lib/sources";
import { enqueue, work } from "@/lib/queue";
import { contextFor } from "@/lib/context";
import { analyze } from "@/lib/engine";

test("retrieval ranks an unfamiliar alias over thousands of unrelated fields", () => {
  const fields = Array.from({ length: 5000 }, (_, i) => ({
    name: "r" + i + ".x",
    type: "number" as const,
    aliases: i === 4999 ? ["exposure duration"] : [],
  }));
  const result = contextFor("total exposure duration", {
    table: "r4999",
    fields,
    rows: null,
    refreshed: "",
    description: "",
  });
  assert.equal(result.fields[0].name, "r4999.x");
  assert.ok(result.partialCatalog);
});

test("real execution lease, private SQLite, grouped join, revocation, schema drift", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dc-"));
  const path = join(dir, "readings.db");
  const file = new DatabaseSync(path);
  const [o] = await db
    .insert(orgs)
    .values({ name: "Instrumentation" })
    .returning();
  try {
    file.exec(
      "create table sector(k integer primary key,zone text);create table exposure(s integer references sector(k),duration integer,private text); insert into sector values (1,'Blue'),(2,'Red');insert into exposure values(1,3,null),(2,11,null),(1,6,null)",
    );
    const [owner, peer] = await db
      .insert(users)
      .values(
        ["one", "two"].map((name) => ({ org: o.id, role: "member", name })),
      )
      .returning();
    process.env.MODEL_EXPOSURE = "NEVER_SEND";
    process.env.DC_SOURCE_LAB = path;
    process.env.SOURCE_REGISTRY = JSON.stringify({
      lab: {
        org: o.id,
        provider: "sqlite",
        root: "exposure",
        targetEnv: "DC_SOURCE_LAB",
        tables: { sector: ["k", "zone"], exposure: ["s", "duration"] },
        members: [owner.id],
      },
    });
    const catalog = await discover(o.id, "lab");
    const [s] = await db
      .insert(sources)
      .values({
        org: o.id,
        name: "Lab",
        ref: "lab",
        kind: "Relational",
        catalog,
      })
      .returning();
    await assert.rejects(enqueue(peer, s.id, "count rows", "Auto"));
    const job = await enqueue(owner, s.id, "total duration by zone", "Auto");
    await work(job.id);
    const [out] = await db.select().from(jobs).where(eq(jobs.id, job.id));
    assert.equal(out.status, "Completed", out.result?.answer);
    assert.deepEqual(
      out.result?.points?.map((p) => [p.label, p.value]),
      [
        ["Red", 11],
        ["Blue", 9],
      ],
    );
    assert.equal(out.result?.evidence?.joins?.length, 1);
    file.exec("alter table sector rename column zone to district");
    await assert.rejects(
      analyze(
        s,
        "total duration",
        undefined,
        async () => {},
        new AbortController().signal,
      ),
      /structure changed/,
    );
  } finally {
    file.close();
    rmSync(dir, { recursive: true });
    await db.delete(orgs).where(eq(orgs.id, o.id));
    await pool.end();
  }
});
