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
