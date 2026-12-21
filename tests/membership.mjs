import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const base = process.env.TEST_ORIGIN || "http://localhost:3000";
function client() {
  let cookie = "";
  return async (action, body = {}, denied = false) => {
    const res = await fetch(base + "/api/v1/" + action, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: base,
        Cookie: cookie,
      },
      body: JSON.stringify(body),
    });
    const c = res.headers.get("set-cookie");
    if (c) cookie = c.split(";")[0];
    const json = await res.json();
    if (denied) {
      assert.equal(res.status, 403, action);
      return;
    }
    assert.ok(res.ok, action + ": " + json.error);
    return json.data;
  };
}
const admin = client(),
  member = client(),
  other = client(),
  u = await admin("sandbox"),
  v = await other("sandbox"),
  email = randomUUID() + "@example.com",
  password = randomUUID();
const { code } = await admin("invite", { email });
const w = await member("accept", { email, password, code });
assert.equal(w.orgId, u.orgId);
assert.equal(w.user.role, "member");
assert.equal(w.chats.length, 0);
assert.equal(w.members.length, 0);
await member("invite", { email }, true);
await member("disconnect", { id: w.sources[0].id }, true);
await member(
  "ask",
  { source: v.sources[0].id, question: "count rows", view: "Auto" },
  true,
);
assert.equal((await member("thread", { id: u.chats[0].id })).length, 0);
const j = await member("ask", {
  source: u.sources[0].id,
  question: "count rows",
  view: "Auto",
});
await other("export", { id: j.id }, true);
await member("logout");
assert.equal(await member("state"), null);
const restored = await member("login", { email, password });
assert.equal(restored.chats.length, 1);
const info = await admin("state");
await admin("remove", { id: info.members.find((m) => m.email === email).id });
assert.equal(await member("state"), null);
await member("login", { email, password }, true);
console.log(
  "Membership lifecycle, login, role boundaries, tenant checks, export isolation and revocation passed",
);
const account = client(),
  second = client(),
  userEmail = randomUUID() + "@example.com",
  initial = randomUUID(),
  next = randomUUID();
const invitation = await admin("invite", { email: userEmail });
await account("accept", {
  email: userEmail,
  password: initial,
  code: invitation.code,
});
const target = {
  id: (await admin("state")).members.find((m) => m.email === userEmail).id,
};
await other("disable", target, true);
await account("disable", target, true);
await second("login", { email: userEmail, password: initial });
const active = await account("sessions");
assert.equal(active.length, 2);
assert.ok(active.every((s) => !s.hash && s.id && s.expires));
await other("end-session", { id: active[0].id }, true);
await account("change-password", { currentPassword: initial, password: next });
assert.equal(await second("state"), null);
await account("login", { email: userEmail, password: initial }, true);
await account("login", { email: userEmail, password: next });
await admin("disable", target);
assert.equal(await account("state"), null);
await account("login", { email: userEmail, password: next }, true);
await admin("enable", target);
// Registration and four logins have consumed the account's entire minute.
await account("login", { email: userEmail, password: next }, true);
await new Promise((resolve) => setTimeout(resolve, 61000));
await account("login", { email: userEmail, password: next });
await admin("revoke-sessions", target);
assert.equal(await account("state"), null);
await admin("remove", target);
const own = (await other("sessions"))[0];
await other("end-session", { id: own.id });
assert.equal(await other("state"), null);
console.log(
  "Account suspension, reactivation, password rotation and session controls passed",
);
