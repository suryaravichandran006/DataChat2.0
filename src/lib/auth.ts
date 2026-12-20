import { cookies, headers } from "next/headers";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { users, sessions, orgs, invites, audit } from "@/db/schema";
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
        and(eq(sessions.hash, hash(key)), gt(sessions.expires, new Date())),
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
const attempts = new Map<string, number[]>();
export function throttle(id: string, n: number) {
  const now = Date.now(),
    last = (attempts.get(id) || []).filter((x) => x > now - 60000);
  requireThat(last.length < n, "Too many requests. Wait a minute.");
  last.push(now);
  attempts.set(id, last);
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
    requireThat(process.env.SANDBOX !== "false");
    throttle("sandbox", 30);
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
    throttle("login", 30);
    throttle("login:" + email, 5);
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
        value && timingSafeEqual(key, Buffer.from(value, "hex")),
        "Invalid sign-in details.",
      );
    }
  }
  const raw = token(),
    jar = await cookies(),
    expires = new Date(Date.now() + 86400000);
  await db
    .insert(sessions)
    .values({ owner: user.id, hash: hash(raw), expires });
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
