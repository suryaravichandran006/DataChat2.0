import { definition, indexCatalog } from "./semantic";
import { execFile } from "node:child_process";
import { z } from "zod";
import { hash, requireThat, Notice } from "./auth";
import type { Catalog, Plan } from "./types";

export const relationalSchema = z.object({
  org: z.string(),
  provider: z.enum([
    "sqlite",
    "duckdb",
    "postgresql",
    "mysql",
    "mariadb",
    "mssql",
    "oracle",
    "snowflake",
    "bigquery",
    "redshift",
    "databricks",
  ]),
  targetEnv: z.string().regex(/^DC_SOURCE_[A-Z0-9_]+$/),
  schema: z.string().optional(),
  root: z.string(),
  tables: z.record(z.string(), z.array(z.string()).nonempty()),
  rowScope: z
    .record(
      z.string(),
      z
        .array(z.union([z.string(), z.number()]))
        .min(1)
        .max(500),
    )
    .optional(),
  minimumGroup: z.number().int().positive().optional(),
  entityFields: z.array(z.string()).optional(),
  meanings: z.record(z.string(), z.string().max(500)).optional(),
  metrics: z.array(definition).optional(),
  inferSamples: z.number().int().min(0).max(1000).optional(),
  relationships: z
    .array(
      z.object({
        child: z.string(),
        parent: z.string(),
        left: z.array(z.string()).nonempty(),
        right: z.array(z.string()).nonempty(),
      }),
    )
    .optional(),
  profileRows: z.number().int().min(0).max(10000).optional(),
  exports: z.boolean().optional(),
  members: z.array(z.string().uuid()).optional(),
  exposure: z.enum(["ALLOWED", "NEVER_SEND"]).default("NEVER_SEND"),
});
export type Policy = z.infer<typeof relationalSchema>;
const errors: Record<string, string> = {
  entity:
    "The entity is ambiguous or unavailable. Please specify its full name.",
  suppressed: "One or more groups do not meet the source disclosure threshold.",
  stale: "The database structure changed. Refresh its catalog.",
  grain: "No verified many-to-one path preserves the selected grain.",
  ambiguous: "Multiple join paths are possible. Clarify the relationship.",
  writable: "The database role must be read-only.",
  overflow: "Over 1,000 groups. Narrow the range or broaden the grouping.",
  fanout: "The join multiplied observations. No totals have been released.",
  unsupported: "This database cannot safely execute the selected operation.",
  field: "The plan references an unavailable or incompatible field.",
};
async function invoke(
  policy: Policy,
  signal?: AbortSignal,
  payload?: {
    plan?: Plan;
    plan_v2?: Record<string, unknown>;
    version?: string;
  },
) {
  const target = process.env[policy.targetEnv];
  requireThat(target);
  signal?.throwIfAborted();
  const raw = await new Promise<string>((resolve, reject) => {
    const child = execFile(
      process.env.ANALYTICS_PYTHON || "python3",
      ["-m", "backend.worker"],
      {
        signal,
        timeout: 30000,
        killSignal: "SIGKILL",
        maxBuffer: 24 * 1024 * 1024,
        encoding: "utf8",
        env: {
          NODE_ENV: process.env.NODE_ENV,
          PATH: process.env.PATH,
          LANG: "en_US.UTF-8",
          PYTHONUTF8: "1",
        },
      },
      (error, out) =>
        error ? reject(new Error("Adapter unavailable")) : resolve(out),
    );
    child.stdin?.on("error", () => reject(new Error("Adapter unavailable")));
    child.stdin?.end(JSON.stringify({ policy, target, ...(payload || {}) }));
  });
  const result = JSON.parse(raw);
  if (result.error) {
    if (Object.hasOwn(errors, result.error))
      throw new Notice(errors[result.error]);
    throw new Error("Source unavailable");
  }
  return result;
}
export async function inspectRelations(policy: Policy): Promise<Catalog> {
  const { fields, keys, edges, version, candidates } = await invoke(policy);
  const counts = new Map<string, number>();
  for (const field of fields) {
    const name = field.name.split(".")[1];
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  for (const field of fields) {
    const name = field.name.split(".")[1];
    field.meaning = policy.meanings?.[field.name];
    if (counts.get(name) === 1) field.aliases = [name];
  }
  return indexCatalog({
    metrics: policy.metrics,
    binding: hash(JSON.stringify(policy)),
    fields,
    graph: { keys, edges, version, candidates },
    table: policy.root,
    rows: null,
    description:
      policy.provider + " · one observation per " + policy.root + " row",
    refreshed: new Date().toISOString(),
  });
}
const record = z.record(z.string(), z.string().nullable());
export async function aggregate(
  policy: Policy,
  catalog: Catalog,
  p: Plan,
  signal: AbortSignal,
) {
  requireThat(
    catalog.graph && catalog.binding === hash(JSON.stringify(policy)),
  );
  return z
    .object({
      rows: z.array(record).max(1000),
      total: record,
      query: z.string(),
      entities: z.array(
        z.object({ field: z.string(), value: z.string(), method: z.string() }),
      ),
      joins: z.array(
        z.object({
          child: z.string(),
          parent: z.string(),
          left: z.array(z.string()),
          right: z.array(z.string()),
        }),
      ),
    })
    .parse(
      await invoke(policy, signal, { plan: p, version: catalog.graph.version }),
    );
}
export async function executeRelationalV2(
  policy: Policy,
  catalog: Catalog,
  spec: Record<string, unknown>,
  signal: AbortSignal,
) {
  requireThat(
    catalog.graph && catalog.binding === hash(JSON.stringify(policy)),
  );
  return z
    .object({
      rows: z.array(record).max(50000),
      total: record,
      query: z.string(),
      entities: z.array(
        z.object({ field: z.string(), value: z.string(), method: z.string() }),
      ),
      joins: z.array(
        z.object({
          child: z.string(),
          parent: z.string(),
          left: z.array(z.string()),
          right: z.array(z.string()),
        }),
      ),
    })
    .parse(
      await invoke(policy, signal, {
        plan_v2: spec,
        version: catalog.graph.version,
      }),
    );
}
