import "dotenv/config";
import { db, pool } from "@/db";
import { sql } from "drizzle-orm";
import { randomBytes } from "crypto";
import { readFileSync } from "fs";
import { discover } from "@/lib/sources";
import { analyze } from "@/lib/engine";
import assert from "node:assert/strict";
async function test() {
  const url = new URL(process.env.DATABASE_URL!),
    secret = randomBytes(32).toString("hex"),
    role = "dc_reader_" + randomBytes(8).toString("hex"),
    name = sql.identifier(role),
    org = crypto.randomUUID();
  process.env.DC_TEST_PASS = secret;
  process.env.DC_TEST_CA = readFileSync(process.env.TEST_CA!, "utf8");
  process.env.SOURCE_REGISTRY = JSON.stringify({
    trial: {
      org,
      host: url.hostname,
      port: +url.port || 5432,
      serverName: process.env.TEST_SERVER_NAME,
      caEnv: "DC_TEST_CA",
      database: url.pathname.slice(1),
      user: role,
      passwordEnv: "DC_TEST_PASS",
      schema: role,
      table: "telemetry",
      columns: ["reading", "device"],
    },
  });
  process.env.MODEL_EXPOSURE = "NEVER_SEND";
  await db.execute(
    sql`create role ${name} login password ${sql.raw("'" + secret + "'")}`,
  );
  try {
    await db.execute(sql`create schema ${name}`);
    await db.execute(
      sql`create table ${name}.telemetry as select i%10 reading,('device '||(i%3)) device, i private_id from generate_series(1,10000) i`,
    );
    await db.execute(sql`grant usage on schema ${name} to ${name}`);
    await db.execute(
      sql`grant select (reading,device) on ${name}.telemetry to ${name}`,
    );
    const catalog = await discover(org, "trial");
    assert.equal(catalog.fields.length, 2);
    const r = await analyze(
      {
        catalog,
        ref: "trial",
        id: crypto.randomUUID(),
        org,
        name: "test",
        kind: "PostgreSQL",
        created: new Date(),
      },
      "total reading by device",
      undefined,
      async () => {},
      new AbortController().signal,
    );
    assert.equal(
      r.points?.reduce((a, x) => a + x.value, 0),
      45000,
    );
    console.log(
      "Verified TLS database, allowlisted metadata, read-only grouped sum",
      r.evidence?.matched,
    );
    await db.execute(sql`grant update on ${name}.telemetry to ${name}`);
    await assert.rejects(discover(org, "trial"), /read-only/);
    console.log("Writable role rejected");
  } finally {
    await db.execute(sql`drop schema if exists ${name} cascade`);
    await db.execute(sql`drop role ${name}`);
  }
}
test()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
