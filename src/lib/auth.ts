import { cookies, headers } from "next/headers";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  users,
  sessions,
  orgs,
  invites,
  audit,
  requestWindows,
} from "@/db/schema";
export class Notice extends Error {}
export function requireThat(ok: unknown, msg = "Access denied"): asserts ok {
  if (!ok) throw new Notice(msg);
}
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export const token = () => randomBytes(32).toString("hex");
export type Member = typeof users.$inferSelect;
export async function current() {
  const key = (await cookies()).get("dc")?.value;
  if (!key) return;
  return (
    await db
      .select({ user: users })
      .from(users)
      .innerJoin(sessions, eq(users.id, sessions.owner))
      .where(
        and(
          eq(sessions.hash, hash(key)),
          eq(users.disabled, false),
          gt(sessions.expires, new Date()),
        ),
      )
  )[0]?.user;
}
const derive = (pass: string, salt: string) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(
      pass,
      salt,
      64,
      { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key)),
    ),
  );
export async function throttle(id: string, n: number) {
  const subject = hash("request-window:" + id);
  await db.transaction(
    async (tx) => {
      // Serialize a single subject across all application replicas. Read after
      // acquiring the lock so a waiting transaction sees the previous commit.
      await tx.execute(
        sql`select pg_advisory_xact_lock(4001, hashtext(${subject}))`,
      );
      const recent =
        await tx.execute(sql`select count(*) as used from request_windows
      where subject=${subject} and created > statement_timestamp()-interval '1 minute'`);
      requireThat(
        Number(recent.rows[0].used) < n,
        "Too many requests. Wait a minute.",
      );
      await tx
        .insert(requestWindows)
        .values({ subject, created: sql`statement_timestamp()` });
      await tx.execute(sql`delete from request_windows where id in
      (select id from request_windows where created <= statement_timestamp()-interval '1 minute'
       order by created limit 64 for update skip locked)`);
    },
    { isolationLevel: "read committed" },
  );
}
export async function authenticate(
  action: string,
  email: string,
  password: string,
  code: string,
  name: string,
) {
  let user: Member;
  if (action === "sandbox") {
    requireThat(process.env.SANDBOX === "true");
    await throttle("sandbox", 30);
    user = await db.transaction(async (tx) => {
      const [org] = await tx
        .insert(orgs)
        .values({ name: "Personal workspace" })
        .returning();
      return (
        await tx
          .insert(users)
          .values({ org: org.id, name: "Alex Morgan", role: "admin" })
          .returning()
      )[0];
    });
  } else {
    await throttle("login", 30);
    await throttle("login:" + email, 5);
    requireThat(
      email && password.length >= 12,
      "Enter your email and a password of at least 12 characters.",
    );
    if (action === "accept") {
      const salt = token(),
        key = await derive(password, salt);
      user = await db.transaction(async (tx) => {
        const [inv] = await tx
          .delete(invites)
          .where(
            and(
              eq(invites.hash, hash(code)),
              eq(invites.email, email),
              gt(invites.created, new Date(Date.now() - 86400000)),
            ),
          )
          .returning();
        requireThat(inv, "Invitation is invalid or expired.");
        return (
          await tx
            .insert(users)
            .values({
              email,
              password: salt + ":" + key.toString("hex"),
              org: inv.org,
              name: name || email.split("@")[0],
              role: "member",
            })
            .returning()
        )[0];
      });
    } else {
      [user] = await db.select().from(users).where(eq(users.email, email));
      const [salt, value] = user?.password?.split(":") || [token(), ""];
      const key = await derive(password, salt);
      requireThat(
        value &&
          timingSafeEqual(key, Buffer.from(value, "hex")) &&
          !user.disabled,
        "Invalid sign-in details.",
      );
    }
  }
  const raw = token(),
    jar = await cookies(),
    expires = new Date(Date.now() + 86400000);
  await db.transaction(async (tx) => {
    const [latest] = await tx
      .select()
      .from(users)
      .where(eq(users.id, user.id))
      .for("update");
    requireThat(
      latest && !latest.disabled && latest.password === user.password,
      "Invalid sign-in details.",
    );
    user = latest;
    await tx
      .insert(sessions)
      .values({ owner: user.id, hash: hash(raw), expires });
  });
  const secure =
    (process.env.APP_ORIGIN || (await headers()).get("origin"))?.startsWith(
      "https://",
    ) || false;
  jar.set("dc", raw, {
    httpOnly: true,
    sameSite: secure ? "none" : "lax",
    partitioned: secure,
    path: "/",
    secure,
    expires,
  });
  await record(user, action);
  return user;
}
export async function logout() {
  const jar = await cookies();
  await db
    .delete(sessions)
    .where(eq(sessions.hash, hash(jar.get("dc")?.value || "")));
  jar.delete("dc");
}
export async function record(user: Member, event: string) {
  await db.insert(audit).values({ actor: user.id, org: user.org, event });
}

export async function provision(email: string, name: string, password: string) {
  requireThat(password.length >= 12 && email.includes("@"));
  const salt = token(),
    digest = await derive(password, salt);
  return db.transaction(async (tx) => {
    const [o] = await tx.insert(orgs).values({ name }).returning();
    await tx.insert(users).values({
      name: email.split("@")[0],
      role: "admin",
      org: o.id,
      email: email.toLowerCase(),
      password: salt + ":" + digest.toString("hex"),
    });
    return o.id;
  });
}

export async function changePassword(
  user: Member,
  currentPassword: string,
  next: string,
) {
  await throttle("password:" + user.id, 5);
  requireThat(
    user.password && next.length >= 12 && currentPassword !== next,
    "Choose a different password of at least 12 characters.",
  );
  const [original, stored] = user.password.split(":");
  requireThat(
    timingSafeEqual(
      await derive(currentPassword, original),
      Buffer.from(stored, "hex"),
    ),
    "Invalid sign-in details.",
  );
  const salt = token(),
    password = salt + ":" + (await derive(next, salt)).toString("hex");
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(users)
      .set({ password })
      .where(
        and(
          eq(users.id, user.id),
          eq(users.password, user.password!),
          eq(users.disabled, false),
        ),
      )
      .returning({ id: users.id });
    requireThat(updated.length === 1, "Sign in again.");
    await tx.delete(sessions).where(eq(sessions.owner, user.id));
  });
  await logout();
}
