import { after } from "next/server";
import { and, eq, sql, desc, asc, ne, gt } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { users, orgs, sources, chats, jobs, invites } from "@/db/schema";
import {
  authenticate,
  current,
  logout,
  Notice,
  record,
  requireThat,
  token,
  hash,
  throttle,
  type Member,
} from "@/lib/auth";
import {
  authorized,
  policyFor,
  discover,
  importCsv,
  registered,
  sample,
  scope,
} from "@/lib/sources";
import { cancel, enqueue, examples, mine, owned, work } from "@/lib/queue";
import { modelName } from "@/lib/planner";
import type { Workspace } from "@/lib/types";
const str = z.string().trim().max(100),
  emailSchema = z.string().trim().toLowerCase().email().max(200),
  uuid = z.string().uuid();
async function state(u: Member): Promise<Workspace> {
  const admin = u.role === "admin";
  const allowed = (
    await db
      .select()
      .from(sources)
      .where(eq(sources.org, u.org))
      .orderBy(asc(sources.created))
  ).filter((s) => authorized(s, u.id));
  const [org] = await db.select().from(orgs).where(eq(orgs.id, u.org));
  return {
    user: { name: u.name, email: u.email, role: u.role },
    org: org.name,
    orgId: u.org,
    mode: modelName(),
    available: admin
      ? Object.entries(registered())
          .filter(([, v]) => v.org === u.org)
          .map(([k]) => k)
      : [],
    sources: allowed.map(({ id, name, kind, catalog }) => ({
      id,
      name,
      kind,
      catalog,
    })),
    chats: (
      await db
        .select({ id: chats.id, title: chats.title, source: chats.source })
        .from(chats)
        .where(owned(u))
        .orderBy(desc(chats.created))
        .limit(200)
    ).filter((c) => allowed.some((s) => s.id === c.source)),
    members: admin
      ? await db
          .select({
            name: users.name,
            id: users.id,
            email: users.email,
            role: users.role,
          })
          .from(users)
          .where(eq(users.org, u.org))
      : [],
    invites: admin
      ? (
          await db
            .select()
            .from(invites)
            .where(
              and(
                eq(invites.org, u.org),
                gt(invites.created, new Date(Date.now() - 86400000)),
              ),
            )
        ).map((i) => i.email)
      : [],
  };
}
async function canRead(user: Member, id: string, exporting = false) {
  const [row] = await db
    .select({ s: sources })
    .from(chats)
    .innerJoin(sources, eq(chats.source, sources.id))
    .where(and(owned(user), eq(chats.id, id), eq(sources.org, user.org)));
  return (
    row &&
    authorized(row.s, user.id) &&
    (!exporting ||
      row.s.kind !== "Relational" ||
      policyFor(user.org, row.s.ref).exports !== false)
  );
}
async function dispatch(action: string, b: Record<string, unknown>) {
  let u = await current();
  if (action === "state") return u ? state(u) : null;
  if (["login", "accept", "sandbox"].includes(action)) {
    if (u) return state(u);
    u = await authenticate(
      action,
      action === "sandbox" ? "" : emailSchema.parse(b.email),
      z
        .string()
        .max(256)
        .parse(b.password || ""),
      str.parse(b.code || ""),
      str.parse(b.name || ""),
    );
    if (action === "sandbox") {
      const s = await sample(u.org);
      if (modelName() === "Local") await examples(u, s);
    }
    return state(u);
  }
  requireThat(u, "Sign in again.");
  throttle(u.id, 300);
  const org = u.org;
  const id = () => uuid.parse(b.id);
  const name = () => str.min(1).parse(b.name);
  if (action === "thread" && !(await canRead(u, id()))) return [];
  if (action === "thread")
    return db
      .select({
        id: jobs.id,
        chat: jobs.chat,
        status: jobs.status,
        question: jobs.question,
        result: jobs.result,
        view: jobs.view,
      })
      .from(jobs)
      .where(and(mine(u), eq(jobs.chat, id())))
      .orderBy(asc(jobs.created));
  await record(u, action.slice(0, 32));
  if (action === "logout") {
    await logout();
    return null;
  }
  if (action === "ask") {
    throttle(org + ":jobs", 20);
    const job = await enqueue(
      u,
      uuid.parse(b.source),
      z.string().trim().min(1).max(1500).parse(b.question),
      z.enum(["Auto", "Chart", "Table"]).parse(b.view),
      uuid.optional().parse(b.chat),
      undefined,
      uuid.optional().parse(b.requestKey),
    );
    after(async () => {
      await work(job.id);
    });
    return { id: job.id, chat: job.chat };
  }
  if (action === "cancel") {
    await cancel(u, id());
    return true;
  }
  if (action === "export") {
    const [job] = await db
      .select()
      .from(jobs)
      .where(and(mine(u), eq(jobs.id, id()), eq(jobs.status, "Completed")));
    requireThat(job && (await canRead(u, job.chat, true)));
    return job.result;
  }
  if (action === "profile")
    await db.update(users).set({ name: name() }).where(eq(users.id, u.id));
  else if (action === "rename")
    await db
      .update(chats)
      .set({ title: name() })
      .where(and(owned(u), eq(chats.id, id())));
  else if (action === "delete")
    await db.delete(chats).where(and(owned(u), eq(chats.id, id())));
  else {
    requireThat(u.role === "admin");
    switch (action) {
      case "import":
        throttle(org + ":imports", 5);
        await importCsv(org, name(), z.string().max(3000000).parse(b.csv));
        break;
      case "connect": {
        const ref = str.parse(b.ref);
        await db.insert(sources).values({
          org,
          ref,
          name: name(),
          kind:
            registered()[ref] && "provider" in registered()[ref]
              ? "Relational"
              : "PostgreSQL",
          catalog: await discover(org, ref),
        });
        break;
      }
      case "refresh": {
        const [s] = await db.select().from(sources).where(scope(org, id()));
        requireThat(
          s &&
            ["Relational", "PostgreSQL"].includes(s.kind) &&
            authorized(s, u.id),
        );
        const catalog = await discover(org, s.ref);
        await db.transaction(async (tx) => {
          await tx
            .delete(chats)
            .where(and(eq(chats.source, s.id), eq(chats.org, org)));
          await tx.update(sources).set({ catalog }).where(scope(org, s.id));
        });
        break;
      }
      case "disconnect":
        await db.delete(sources).where(scope(org, id()));
        break;
      case "alias": {
        const [s] = await db.select().from(sources).where(scope(org, id()));
        requireThat(s && authorized(s, u.id));
        const f = s.catalog.fields.find((f) => f.name === b.field);
        requireThat(f);
        f.aliases = str
          .parse(b.aliases)
          .split(",")
          .map((v) => v.trim())
          .filter(Boolean);
        await db
          .update(sources)
          .set({ catalog: s.catalog })
          .where(scope(org, id()));
        break;
      }
      case "organization":
        await db.update(orgs).set({ name: name() }).where(eq(orgs.id, org));
        break;
      case "invite":
      case "revoke": {
        const email = emailSchema.parse(b.email);
        await db
          .delete(invites)
          .where(and(eq(invites.org, org), eq(invites.email, email)));
        if (action === "invite") {
          const code = token();
          await db.insert(invites).values({ org, email, hash: hash(code) });
          return { code };
        }
        break;
      }
      case "remove":
      case "role": {
        const where = and(
          eq(users.org, org),
          ne(users.id, u.id),
          eq(users.id, id()),
        );
        await db.transaction(async (tx) => {
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${org}))`);
          const [actor] = await tx
            .select()
            .from(users)
            .where(and(eq(users.org, org), eq(users.id, u.id)))
            .for("update");
          requireThat(actor?.role === "admin");
          if (action === "remove") await tx.delete(users).where(where);
          else
            await tx
              .update(users)
              .set({ role: z.enum(["member", "admin"]).parse(b.role) })
              .where(where);
        });
        break;
      }
      default:
        throw new Notice("Unknown action.");
    }
  }
  return state(u);
}
export async function POST(
  req: Request,
  ctx: { params: Promise<{ action: string }> },
) {
  const requestId = crypto.randomUUID(),
    { action } = await ctx.params;
  const headers = { "Cache-Control": "no-store", "X-Request-Id": requestId };
  try {
    const origin = req.headers.get("origin");
    requireThat(
      origin &&
        (process.env.APP_ORIGIN
          ? origin === process.env.APP_ORIGIN
          : req.headers.get("sec-fetch-site") === "same-origin" ||
            new URL(origin).host === req.headers.get("host")) &&
        req.headers.get("content-type") === "application/json",
      "Invalid request origin.",
    );
    requireThat(
      Number(req.headers.get("content-length")) <= 3500000,
      "Request too large.",
    );
    const reader = req.body?.getReader();
    requireThat(reader);
    const chunks: Uint8Array[] = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      if (received > 3500000) {
        await reader.cancel();
        throw new Notice("Request too large.");
      }
      chunks.push(value);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return Response.json({ data: await dispatch(action, body) }, { headers });
  } catch (e) {
    const error =
      e instanceof Notice
        ? e.message
        : e instanceof z.ZodError
          ? "Check the input format and length."
          : "Request failed. Check the connection and ensure names are unique.";
    return Response.json(
      { error },
      { status: e instanceof Notice ? 403 : 400, headers },
    );
  }
}
export async function GET(
  req: Request,
  ctx: { params: Promise<{ action: string }> },
) {
  const { action } = await ctx.params,
    u = await current(),
    id = uuid.safeParse(new URL(req.url).searchParams.get("chat"));
  if (
    !u ||
    action !== "progress" ||
    !id.success ||
    !(await canRead(u, id.data))
  )
    return Response.json({ error: "Unavailable" }, { status: 403 });
  const encoder = new TextEncoder();
  let stopped = false;
  return new Response(
    new ReadableStream({
      cancel() {
        stopped = true;
      },
      async start(controller) {
        let last = "";
        try {
          for (let i = 0; i < 80 && !stopped && !req.signal.aborted; i++) {
            const [job] = await db
              .select({ id: jobs.id, status: jobs.status })
              .from(jobs)
              .where(and(mine(u), eq(jobs.chat, id.data)))
              .orderBy(desc(jobs.created))
              .limit(1);
            if (!job || stopped) break;
            if (job.status !== last) {
              controller.enqueue(
                encoder.encode(`data: ${JSON.stringify(job)}\n\n`),
              );
              last = job.status;
            }
            if (
              [
                "Failed",
                "Cancelled",
                "Expired",
                "Clarification",
                "Completed",
              ].includes(last)
            )
              break;
            await new Promise((r) => setTimeout(r, 300));
          }
        } finally {
          if (!stopped) controller.close();
        }
      },
    }),
    {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    },
  );
}
