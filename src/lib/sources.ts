import { db } from "@/db";
import { sources, records } from "@/db/schema";
import { sql, and, eq, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { parse } from "csv-parse/sync";
import { z } from "zod";
import type { Catalog, Field } from "./types";
import { requireThat, hash } from "./auth";
export type DataSource = typeof sources.$inferSelect;
import { relationalSchema, inspectRelations } from "./relational";
const registry = z.record(
  z.string(),
  z.union([
    relationalSchema,
    z.object({
      org: z.string(),
      host: z.string(),
      database: z.string(),
      user: z.string(),
      passwordEnv: z.string(),
      schema: z.string(),
      table: z.string(),
      columns: z.array(z.string()),
      caEnv: z.string().optional(),
      serverName: z.string().optional(),
      port: z.number().optional(),
    }),
  ]),
);
export const registered = () =>
  registry.parse(JSON.parse(process.env.SOURCE_REGISTRY || "{}"));
const simple = /^[a-zA-Z_][a-zA-Z0-9_ ]{0,62}$/;
export function policyFor(org: string, ref: string) {
  const c = registered()[ref];
  requireThat(c && c.org === org && "provider" in c);
  return c;
}
function config(org: string, ref: string) {
  const c = registered()[ref];
  requireThat(
    c &&
      !("provider" in c) &&
      c.org === org &&
      [c.schema, c.table, ...c.columns].every((x) => simple.test(x)),
  );
  return c;
}
async function external<T>(
  org: string,
  ref: string,
  fn: (d: typeof db) => Promise<T>,
) {
  const c = config(org, ref);
  const password = process.env[c.passwordEnv];
  requireThat(password);
  const client = new Pool({
    host: c.host,
    port: c.port || 5432,
    user: c.user,
    password,
    database: c.database,
    ssl: {
      rejectUnauthorized: true,
      ca: c.caEnv ? process.env[c.caEnv] : undefined,
      servername: c.serverName || c.host,
    },
    options: "-c default_transaction_read_only=on -c statement_timeout=8000",
    max: 2,
    connectionTimeoutMillis: 4000,
  });
  try {
    return await fn(drizzle(client));
  } finally {
    await client.end();
  }
}
export async function discover(org: string, ref: string): Promise<Catalog> {
  const entry = registered()[ref];
  if (entry && "provider" in entry)
    return inspectRelations(policyFor(org, ref));
  const c = config(org, ref);
  return external(org, ref, async (d) => {
    const { rows } = await d.execute<{
      column_name: string;
      data_type: string;
    }>(
      sql`select column_name,data_type from information_schema.columns where table_schema=${c.schema} and table_name=${c.table} and is_updatable in ('YES','NO') order by ordinal_position`,
    );
    const check = await d.execute(
      sql`select has_table_privilege(${'"' + c.schema + '"."' + c.table + '"'}, 'INSERT,UPDATE,DELETE,TRUNCATE') or has_any_column_privilege(${'"' + c.schema + '"."' + c.table + '"'}, 'INSERT,UPDATE') as writable`,
    );
    requireThat(
      check.rows[0]?.writable === false,
      "A read-only role is required.",
    );
    const fields: Field[] = rows
      .filter((x) => c.columns.includes(x.column_name))
      .map((x) => ({
        name: x.column_name,
        type: /integer|numeric|double|decimal|real/.test(x.data_type)
          ? "number"
          : /date|timestamp/.test(x.data_type)
            ? "date"
            : "text",
      }));
    requireThat(
      fields.length === c.columns.length && fields.length > 0,
      "Check the permitted columns.",
    );
    return {
      binding: hash(JSON.stringify(c)),
      fields,
      rows: null,
      table: c.table,
      description: "Registered read-only PostgreSQL relation",
      refreshed: new Date().toISOString(),
    };
  });
}
export async function importCsv(org: string, name: string, csv: string) {
  const [header, ...data]: string[][] = parse(csv, {
    bom: true,
    skip_empty_lines: true,
    trim: true,
    max_record_size: 20000,
  });
  requireThat(
    header &&
      header.length <= 60 &&
      header.every((x) => simple.test(x)) &&
      new Set(header).size === header.length,
    "Use unique column names with letters, numbers, spaces or underscores.",
  );
  requireThat(
    data.length && data.length <= 25000,
    "Import between 1 and 25,000 rows.",
  );
  const fields: Field[] = header.map((name, i) => {
    const values = data.map((r) => r[i]).filter(Boolean),
      unique = new Set(values);
    const type =
      values.length &&
      values.every((v) => /^-?(0|[1-9]\d*)(\.\d+)?$/.test(v) && isFinite(+v))
        ? "number"
        : values.length &&
            values.every(
              (v) =>
                /^\d{4}-\d\d-\d\d$/.test(v) &&
                Number.isFinite(Date.parse(v)) &&
                new Date(v).toISOString().startsWith(v),
            )
          ? "date"
          : "text";
    values.sort(type === "number" ? (a, b) => +a - +b : undefined);
    return {
      name,
      type,
      missing: data.length - values.length,
      distinct: unique.size,
      examples:
        type === "text" && unique.size <= 30
          ? [...unique].filter((v) => v.length < 65)
          : undefined,
      min: type === "text" ? undefined : values[0],
      max: type === "text" ? undefined : values.at(-1),
    };
  });
  return db.transaction(async (tx) => {
    const [s] = await tx
      .insert(sources)
      .values({
        org,
        name,
        ref: "",
        kind: "CSV",
        catalog: {
          table: name,
          fields,
          rows: data.length,
          description: "Imported CSV snapshot",
          refreshed: new Date().toISOString(),
        },
      })
      .returning();
    for (let i = 0; i < data.length; i += 500)
      await tx.insert(records).values(
        data.slice(i, i + 500).map((row) => ({
          source: s.id,
          data: Object.fromEntries(header.map((h, k) => [h, row[k] || null])),
        })),
      );
    return s;
  });
}
export async function sample(org: string) {
  const fields: Field[] = [
    { name: "Order date", type: "date", aliases: ["date"] },
    { name: "Revenue", type: "number", aliases: ["sales"] },
    { name: "Profit", type: "number" },
    { name: "Units", type: "number", aliases: ["quantity", "units sold"] },
    {
      name: "Region",
      type: "text",
      examples: ["North", "South", "East", "West"],
    },
    {
      name: "Product",
      type: "text",
      examples: [
        "Monitor",
        "Keyboard",
        "Mouse",
        "Headphones",
        "Camera",
        "Speaker",
      ],
    },
    {
      name: "Category",
      type: "text",
      examples: ["Audio", "Accessories", "Displays", "Imaging"],
    },
    { name: "Customer", type: "text", aliases: ["buyer"] },
  ];
  return db.transaction(async (tx) => {
    const [s] = await tx
      .insert(sources)
      .values({
        org,
        name: "Sales Database",
        kind: "Sample",
        ref: "",
        catalog: {
          table: "Orders",
          fields,
          rows: 4320,
          currency: "USD",
          timezone: "UTC",
          grain: "one row per order",
          schemaVersion: 1,
          description:
            "Synthetic retail data · one row per order · USD · 36 complete months",
          refreshed: new Date().toISOString(),
        },
      })
      .returning();
    await tx.execute(
      sql`insert into observations(source,data) select ${s.id},jsonb_build_object('Order date',to_char(date_trunc('month',now())-interval '36 months'+m*interval '1 month'+(i%28)*interval '1 day','YYYY-MM-DD'),'Region',(array['North','South','East','West'])[1+(i*7+m)%4],'Product',(array['Monitor','Keyboard','Mouse','Headphones','Camera','Speaker'])[1+p],'Category',(array['Displays','Accessories','Accessories','Audio','Imaging','Audio'])[1+p],'Revenue',v,'Profit',round(v*(0.12+p*0.031),2),'Units',1+i%7,'Customer','Customer '||((i*17+m)%157+1)) from (select m,i,(i*17+m+i/9)%6 p,round(((75+((i*23+m*73)%290))*(1+0.013*m+0.12*sin(m*pi()/6)))::numeric,2) v from generate_series(0,35) m,generate_series(1,120) i) x`,
    );
    return s;
  });
}
export function authorized(s: DataSource, member?: string) {
  if (s.kind === "Relational") {
    try {
      const policy = policyFor(s.org, s.ref);
      return (
        s.catalog.binding === hash(JSON.stringify(policy)) &&
        (!member || !policy.members || policy.members.includes(member))
      );
    } catch {
      return false;
    }
  }
  if (s.kind !== "PostgreSQL") return ["Sample", "CSV"].includes(s.kind);
  try {
    return s.catalog.binding === hash(JSON.stringify(config(s.org, s.ref)));
  } catch {
    return false;
  }
}
export function relation(s: DataSource) {
  if (s.kind === "PostgreSQL") {
    const c = config(s.org, s.ref);
    requireThat(
      authorized(s) &&
        s.catalog.fields.every((f) => c.columns.includes(f.name)) &&
        c.table === s.catalog.table,
    );
    return sql`${sql.identifier(c.schema)}.${sql.identifier(c.table)}`;
  }
  return sql`(select data from observations where source=${s.id}) as scoped`;
}
export function field(s: DataSource, name: string) {
  const f = s.catalog.fields.find((x) => x.name === name);
  requireThat(f, "Unknown field. Check the data guide.");
  const raw =
    s.kind === "PostgreSQL"
      ? sql.identifier(f.name)
      : sql`(data->>${f.name}::text)`;
  return f.type === "number"
    ? sql`(${raw})::numeric`
    : f.type === "date"
      ? sql`(${raw})::date`
      : sql`(${raw})::text`;
}
export async function run(
  s: DataSource,
  query: SQL,
  check: SQL,
  signal: AbortSignal,
) {
  const exec = (d: typeof db) =>
    d.transaction(
      async (tx) => {
        await tx.execute(sql`set local statement_timeout='8s'`);
        await tx.execute(sql`set local time zone 'UTC'`);
        const tag = crypto.randomUUID();
        const info = await tx.execute(
          sql`select pg_backend_pid() as pid,set_config('application_name',${tag},true)`,
        );
        const pid = Number(info.rows[0].pid);
        const stop = () => {
          void d
            .execute(
              sql`select pg_cancel_backend(pid) from pg_stat_activity where pid=${pid} and application_name=${tag}`,
            )
            .catch(() => {});
        };
        signal.throwIfAborted();
        signal.addEventListener("abort", stop, { once: true });
        try {
          const data = (await tx.execute(query)).rows;
          signal.throwIfAborted();
          return [data, (await tx.execute(check)).rows[0]] as const;
        } finally {
          signal.removeEventListener("abort", stop);
        }
      },
      { accessMode: "read only", isolationLevel: "repeatable read" },
    );
  return s.kind === "PostgreSQL" ? external(s.org, s.ref, exec) : exec(db);
}
export const scope = (org: string, id: string) =>
  and(eq(sources.id, id), eq(sources.org, org));
