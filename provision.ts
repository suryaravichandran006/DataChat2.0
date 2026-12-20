import "dotenv/config";
import { provision } from "./src/lib/auth";
import { pool } from "./src/db";
provision(process.argv[2], process.argv[3], process.env.ADMIN_PASSWORD || "")
  .then((id) => console.log("Workspace ID:", id))
  .catch(() => {
    console.error(
      "Provisioning failed. Check credentials and email uniqueness.",
    );
    process.exitCode = 1;
  })
  .finally(() => pool.end());
