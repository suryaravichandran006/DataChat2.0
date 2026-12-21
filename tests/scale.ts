import assert from "node:assert/strict";
import "dotenv/config";
import { db, pool } from "@/db";
import { sql } from "drizzle-orm";
async function main() {
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`create temporary table observations_bench as select i::int id, i%20 site, (i%1000)::numeric qty from generate_series(1,10000000) i`,
    );
    for (const n of [1000000, 10000000]) {
      const start = performance.now();
      const { rows } = await tx.execute(
        sql`select site,sum(qty) as v from observations_bench where id<=${n} group by site`,
      );
      assert.equal(rows.length, 20);
      for (let i = 0; i < 20; i++) {
        const record = rows.find((x) => Number(x.site) === i);
        assert.equal(Number(record?.v), ((490 + i) * n) / 20);
      }
      console.log(
        n,
        rows.length,
        rows.reduce((a, b) => a + Number(b.v), 0),
        Math.round(performance.now() - start),
        "ms",
      );
    }
  });
}
main().finally(() => pool.end());
