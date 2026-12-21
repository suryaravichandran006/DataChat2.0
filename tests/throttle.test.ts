import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { db, pool } from "@/db";
import { hash, Notice, throttle } from "@/lib/auth";
import { sql } from "drizzle-orm";

test("shared rate window serializes concurrent requests and expires old entries", async (t) => {
  const key = crypto.randomUUID();
  const subject = hash("request-window:" + key);
  t.after(async () => {
    await db.execute(sql`delete from request_windows where subject=${subject}`);
    await pool.end();
  });
  const attempts = await Promise.allSettled(
    Array.from({ length: 20 }, () => throttle(key, 4)),
  );
  assert.equal(attempts.filter((x) => x.status === "fulfilled").length, 4);
  for (const result of attempts)
    if (result.status === "rejected")
      assert.ok(result.reason instanceof Notice);
  await db.execute(
    sql`update request_windows set created=now()-interval '61 seconds' where subject=${subject}`,
  );
  await throttle(key, 4);
  const records = await db.execute(
    sql`select count(*) n from request_windows where subject=${subject}`,
  );
  assert.equal(Number(records.rows[0].n), 1);
});
