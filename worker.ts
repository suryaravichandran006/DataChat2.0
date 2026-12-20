import "dotenv/config";
import { work } from "./src/lib/queue";
import { pool } from "./src/db";
import { setTimeout as sleep } from "node:timers/promises";
let stop = false;
process.on("SIGTERM", () => (stop = true));
async function main() {
  while (!stop) {
    if (!(await work())) await sleep(750);
  }
  await pool.end();
}
main().catch(() => {
  console.error("Worker unavailable");
  process.exit(1);
});
