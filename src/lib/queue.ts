import { db } from "@/db";
import { chats, jobs, sources, users } from "@/db/schema";
import {
  eq,
  and,
  asc,
  desc,
  inArray,
  lt,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { investigate } from "./investigation";
import { terminal, type Result } from "./types";
import { Notice, requireThat, type Member } from "./auth";
import { authorized, scope, type DataSource } from "./sources";
export const owned = (u: Member) =>
  and(eq(chats.owner, u.id), eq(chats.org, u.org));
export const mine = (u: Member) =>
  and(eq(jobs.owner, u.id), eq(jobs.org, u.org));
export async function enqueue(
  u: Member,
  source: string,
  question: string,
  view: string,
  chat?: string,
  title?: string,
  requestKey?: string,
) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${u.org}))`);
    const [activeUser] = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.id, u.id),
          eq(users.org, u.org),
          eq(users.disabled, false),
        ),
      )
      .for("share");
    requireThat(activeUser);
    const [selected] = await tx
      .select()
      .from(sources)
      .where(scope(u.org, source));
    requireThat(selected && authorized(selected, u.id));
    if (requestKey) {
      const [prior] = await tx
        .select({ job: jobs, source: chats.source })
        .from(jobs)
        .innerJoin(chats, eq(chats.id, jobs.chat))
        .where(and(mine(u), eq(jobs.requestKey, requestKey)));
      if (prior) {
        requireThat(
          prior.job.question === question &&
            prior.job.view === view &&
            prior.source === source &&
            (!chat || prior.job.chat === chat),
          "That request key already identifies a different analysis.",
        );
        return prior.job;
      }
    }
    const thread = chat
      ? (
          await tx
            .select()
            .from(chats)
            .where(and(eq(chats.id, chat), eq(chats.source, source), owned(u)))
        )[0]
      : (
          await tx
            .insert(chats)
            .values({
              owner: u.id,
              org: u.org,
              title: title || question.slice(0, 60),
              source,
            })
            .returning()
        )[0];
    requireThat(thread);
    const active = await tx
      .select({ chat: jobs.chat })
      .from(jobs)
      .where(and(eq(jobs.org, u.org), notInArray(jobs.status, terminal)));
    requireThat(
      active.length < 8 && !active.some((j) => j.chat === thread.id),
      "An analysis is already running.",
    );
    return (
      await tx
        .insert(jobs)
        .values({
          org: u.org,
          owner: u.id,
          question,
          chat: thread.id,
          view,
          requestKey,
        })
        .returning()
    )[0];
  });
}
const pending = () =>
  or(
    eq(jobs.status, "Queued"),
    and(
      notInArray(jobs.status, terminal),
      lt(jobs.updated, new Date(Date.now() - 90000)),
    ),
  );
const signals = new Map<string, AbortController>();
export async function cancel(u: Member, id: string) {
  const hit = await db
    .update(jobs)
    .set({ status: "Cancelled", lease: null, updated: new Date() })
    .where(and(mine(u), eq(jobs.id, id), notInArray(jobs.status, terminal)))
    .returning();
  if (hit.length) signals.get(id)?.abort();
}
export async function work(id?: string) {
  const lease = crypto.randomUUID();
  const [job] = await db.transaction(async (tx) => {
    const [candidate] = await tx
      .select({ id: jobs.id, attempts: jobs.attempts })
      .from(jobs)
      .where(and(id ? eq(jobs.id, id) : undefined, pending()))
      .orderBy(asc(jobs.created))
      .limit(1)
      .for("update", { skipLocked: true });
    if (!candidate) return [];
    if (candidate.attempts >= 3) {
      await tx
        .update(jobs)
        .set({
          lease: null,
          status: "Failed",
          updated: new Date(),
          result: {
            answer: "Worker recovery limit reached. Retry this investigation.",
          },
        })
        .where(eq(jobs.id, candidate.id));
      return [];
    }
    return tx
      .update(jobs)
      .set({
        lease,
        attempts: candidate.attempts + 1,
        status: "Retrieving catalog",
        updated: new Date(),
      })
      .where(eq(jobs.id, candidate.id))
      .returning();
  });
  if (!job) return false;
  const controller = new AbortController();
  signals.set(job.id, controller);
  const timer = setTimeout(() => controller.abort(), 60000);
  const heartbeat = setInterval(async () => {
    try {
      const hit = await db
        .update(jobs)
        .set({ updated: new Date() })
        .where(and(eq(jobs.id, job.id), eq(jobs.lease, lease)))
        .returning({ id: jobs.id });
      if (!hit.length) controller.abort();
    } catch {
      controller.abort();
    }
  }, 1200);
  const update = async (status: string, result?: Result) => {
    const changed = await db
      .update(jobs)
      .set({
        updated: new Date(),
        status,
        result,
        lease: terminal.includes(status) ? null : lease,
      })
      .where(and(eq(jobs.id, job.id), eq(jobs.lease, lease)))
      .returning({ id: jobs.id });
    if (!changed.length) controller.abort();
  };
  try {
    const [thread] = await db
      .select()
      .from(chats)
      .where(
        and(
          eq(chats.id, job.chat),
          eq(chats.org, job.org),
          eq(chats.owner, job.owner),
        ),
      );
    const [source] = await db
      .select()
      .from(sources)
      .where(scope(job.org, thread.source));
    requireThat(source && authorized(source, job.owner));
    const [prev] = await db
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.chat, job.chat),
          eq(jobs.org, job.org),
          inArray(jobs.status, ["Completed", "Partial"]),
          eq(jobs.owner, job.owner),
        ),
      )
      .orderBy(desc(jobs.created))
      .limit(1);
    const result = await investigate(
      source,
      job.question,
      prev?.result?.plan,
      async (status) => {
        await update(status);
        controller.signal.throwIfAborted();
      },
      controller.signal,
      undefined,
      prev?.result ?? undefined,
    );
    controller.signal.throwIfAborted();
    const finalStatus =
      result.envelope?.status === "clarification"
        ? "Clarification"
        : result.envelope?.status === "unsupported"
          ? "Unsupported"
          : result.envelope?.status === "denied"
            ? "Denied"
            : result.envelope?.status === "partial"
              ? "Partial"
              : "Completed";
    await update(finalStatus, result);
  } catch (e) {
    if (e instanceof Notice)
      await update("Clarification", { answer: e.message });
    else
      await update(controller.signal.aborted ? "Expired" : "Failed", {
        answer:
          "No verified result. Check the data source, planner configuration or query limits.",
      });
  } finally {
    clearTimeout(timer);
    clearInterval(heartbeat);
    signals.delete(job.id);
  }
  return true;
}
export async function examples(u: Member, s: DataSource) {
  for (const [title, q] of [
    ["Customer order counts", "Count orders by customer"],
    ["Profit by category", "Total profit by category"],
    ["Monthly sales trends", "Monthly sales trend"],
    ["Top selling products", "Top 5 products by units sold"],
    ["Revenue by region", "Total revenue by region"],
  ]) {
    const job = await enqueue(u, s.id, q, "Auto", undefined, title);
    await work(job.id);
  }
}
