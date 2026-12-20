import "dotenv/config";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, pool } from "./src/db";

migrate(db, { migrationsFolder: "drizzle" })
  .catch(() => {
    console.error(
      "Application migration failed. Check database access and tenant constraints.",
    );
    process.exitCode = 1;
  })
  .finally(() => pool.end());
