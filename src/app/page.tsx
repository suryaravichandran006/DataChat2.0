"use client";
import {
  useState,
  useEffect,
  useEffectEvent,
  useRef,
  type FormEvent,
} from "react";
import {
  PanelLeft,
  Plus,
  Search,
  Database,
  MessageSquare,
  Settings2,
  Settings,
  ChevronDown,
  ArrowUp,
  ArrowUpRight,
  ChartNoAxesCombined,
  ChartColumn,
  TrendingUp,
  Paperclip,
  Ellipsis,
  BookOpen,
  ChevronsUpDown,
  Users,
  X,
  Trash2,
  Pencil,
  LogOut,
  Sparkles,
  Table2,
  Check,
  ChartPie,
  HelpCircle,
  Command,
} from "lucide-react";
import { type Workspace, type Job, terminal } from "@/lib/types";
import { api } from "./client";
import Answer from "./results";
function Logo() {
  return (
    <div className="brand">
      <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
        <path
          fill="#5935da"
          d="M2 22q-1 2 1 3l11 6q2 1 4 0l11-6q2-1 1-3l-14-7z"
        />
        <path
          stroke="#f8f9fc"
          strokeWidth="1.6"
          fill="#7452f7"
          d="M2 14q-2 2 0 4l12 6q2 1 4 0l12-6q2-2 0-4L16 7z"
        />
        <path
          stroke="#f8f9fc"
          strokeWidth="1.6"
          fill="#9174ff"
          d="M2 7q-2 2 0 4l12 6q2 1 4 0l12-6q2-2 0-4L18 1q-2-1-4 0z"
        />
      </svg>
      DataChat
    </div>
  );
}
function Wave() {
  return (
    <svg className="wave" viewBox="0 0 400 108" aria-hidden>
      <defs>
        <linearGradient id="flow">
          <stop stopColor="#50abff" stopOpacity="0" />
          <stop offset=".18" stopColor="#469ffa" />
          <stop offset=".47" stopColor="#6541ff" />
          <stop offset=".69" stopColor="#a945ff" />
          <stop offset=".84" stopColor="#dc6aff" />
          <stop offset="1" stopColor="#d594ff" stopOpacity="0" />
        </linearGradient>
      </defs>
      {Array.from({ length: 42 }, (_, i) => {
        const a = i / 41;
        return (
          <path
            key={i}
            d={`M0 ${62 + a * 10} C65 ${68 - a * 46} 75 ${5 + a * 98} 132 ${52 + a * 20} S205 ${111 - a * 137} 247 ${53 - a * 27} S305 ${29 + 90 * a} 400 ${62 - a * 12}`}
            fill="none"
            stroke="url(#flow)"
            strokeWidth="1"
            opacity={0.55}
          />
        );
      })}
    </svg>
  );
}

export default function Home() {
  const [ws, set] = useState<Workspace | null>(),
    [sid, source] = useState(""),
    [cid, chat] = useState(""),
    [jobs, thread] = useState<Job[]>([]),
    [question, ask] = useState(""),
    [panel, open] = useState(""),
    [menu, pop] = useState(""),
    [hidden, collapse] = useState(false),
    [error, err] = useState(""),
    [view, display] = useState("Auto"),
    [busy, lock] = useState(false),
    [search, find] = useState(""),
    [code, invite] = useState("");
  const input = useRef<HTMLTextAreaElement>(null),
    files = useRef<HTMLInputElement>(null),
    stream = useRef<HTMLDivElement>(null),
    started = useRef(false);
  const db = ws?.sources.find((x) => x.id === sid) || ws?.sources[0],
    admin = ws?.user.role === "admin",
    active = jobs.some((j) => !terminal.includes(j.status)),
    current = ws?.chats.find((c) => c.id === cid);
  const fail = (e: Error) => err(e.message);
  async function update(action: string, b: object = {}) {
    err("");
    const data = await api<Workspace | null>(action, b);
    set(data);
    return data;
  }
  const init = useEffectEvent(async () => {
    if (started.current) return;
    started.current = true;
    collapse(innerWidth < 800);
    try {
      const w = await api<Workspace | null>("state");
      if (w) set(w);
      else if (location.hash.startsWith("#invite=")) {
        invite(location.hash.slice(8));
        set(null);
      } else if (sessionStorage.getItem("signedOut")) set(null);
      else await update("sandbox");
    } catch (e) {
      set(null);
      if ((e as Error).message !== "Access denied") fail(e as Error);
    }
  });
  useEffect(() => {
    queueMicrotask(() => void init());
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        open("Search chats");
      }
      if (e.key === "Escape") {
        open("");
        pop("");
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const last = jobs.at(-1);
  useEffect(() => {
    if (!cid) return;
    let live = true,
      t: ReturnType<typeof setTimeout>;
    let events: EventSource | undefined;
    async function poll() {
      try {
        const rows = await api<Job[]>("thread", { id: cid });
        if (live) {
          thread(rows);
          if (rows.some((r) => !terminal.includes(r.status))) {
            if (typeof EventSource === "undefined") t = setTimeout(poll, 700);
            else if (!events) {
              events = new EventSource("/api/v1/progress?chat=" + cid);
              events.onmessage = () => {
                if (live) void poll();
              };
              events.onerror = () => {
                events?.close();
                events = undefined;
                if (live) t = setTimeout(poll, 1000);
              };
            }
          } else events?.close();
        }
      } catch (e) {
        fail(e as Error);
      }
    }
    void poll();
    return () => {
      live = false;
      events?.close();
      clearTimeout(t);
    };
  }, [cid, last?.id, last?.status]);
  useEffect(() => {
    if (stream.current) stream.current.scrollTop = stream.current.scrollHeight;
  }, [last?.status, last?.id]);
  function select(id = "", s = sid) {
    if (!id || id !== cid) thread([]);
    chat(id);
    source(s);
    open("");
    ask("");
    pop("");
    find("");
    err("");
    if (innerWidth < 800) collapse(true);
    setTimeout(() => input.current?.focus(), 30);
  }
  async function submit(q = question) {
    if (!db) {
      open("Databases");
      return;
    }
    if (!q.trim() || busy || active) return;
    lock(true);
    err("");
    try {
      const j = await api<{ id: string; chat: string }>("ask", {
        source: db.id,
        question: q,
        view,
        chat: cid || undefined,
      });
      ask("");
      chat(j.chat);
      thread((rows) => [
        ...rows,
        {
          id: j.id,
          chat: j.chat,
          question: q,
          view,
          status: "Queued",
          result: null,
        },
      ]);
      await update("state");
    } catch (e) {
      fail(e as Error);
    } finally {
      lock(false);
    }
  }
  function form(fn: (b: Record<string, string>) => Promise<unknown>) {
    return (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(e.currentTarget)) as Record<
        string,
        string
      >;
      fn(data).catch(fail);
    };
  }
  const toast = error && (
    <div role="alert" className="toast">
      {error}
      <button aria-label="Dismiss error" onClick={() => err("")}>
        <X />
      </button>
    </div>
  );
  if (!ws)
    return (
      <div className="center">
        <div className="auth">
          <Logo />
          {ws === undefined ? (
            <p role="status">Opening workspace…</p>
          ) : (
            <>
              <h2>{code ? "Accept invitation" : "Sign in"}</h2>
              <form
                onSubmit={form(async (b) => {
                  await update(code ? "accept" : "login", { ...b, code });
                  invite("");
                  location.hash = "";
                  sessionStorage.removeItem("signedOut");
                })}
              >
                {code && <input name="name" placeholder="Full name" required />}
                <input
                  type="email"
                  name="email"
                  placeholder="Email address"
                  required
                />
                <input
                  type="password"
                  name="password"
                  minLength={12}
                  placeholder="Password · 12+ characters"
                  required
                />
                <button className="primary">
                  {code ? "Join workspace" : "Sign in"}
                </button>
              </form>
              {!code && (
                <button onClick={() => update("sandbox").catch(fail)}>
                  Open sample workspace
                </button>
              )}
            </>
          )}
          {toast}
        </div>
      </div>
    );
  const sample = db?.kind === "Sample",
    metric = db?.catalog.fields.find((x) => x.type === "number")?.name,
    category = db?.catalog.fields.find((x) => x.type === "text")?.name,
    date = db?.catalog.fields.find((x) => x.type === "date")?.name;
  const prompts = sample
    ? [
        "Show monthly revenue trends",
        "Top 5 products by sales",
        "Break down profit by region",
        "Forecast sales for the next 6 months",
      ]
    : [
        metric ? `Average ${metric}` : "Count rows",
        category ? `Count by ${category}` : "Count rows",
        metric ? `Maximum ${metric}` : "Count rows",
        date && metric
          ? `Monthly ${metric} trend`
          : metric
            ? `Total ${metric}`
            : "Count rows",
      ];
  const history = ws.chats
    .filter(
      (c) =>
        !panel ||
        panel !== "Search chats" ||
        c.title.toLowerCase().includes(search.toLowerCase()),
    )
    .map((c) => (
      <div className={"history " + (cid === c.id ? "selected" : "")} key={c.id}>
        <button onClick={() => select(c.id, c.source)}>
          <MessageSquare />
          <span>{c.title}</span>
        </button>
        <button
          aria-label="Chat options"
          onClick={() => {
            select(c.id, c.source);
            open("Chat options");
          }}
        >
          <Ellipsis />
        </button>
      </div>
    ));
  function edit(title: string) {
    open(title);
    pop("");
    err("");
    if (innerWidth < 800) collapse(true);
  }
  const chats = (
    <>
      <button className="primary new" onClick={() => select()}>
        <Plus />
        New chat
      </button>
      <button onClick={() => edit("Search chats")}>
        <Search />
        Search chats
        <kbd>
          <Command size={12} /> K
        </kbd>
      </button>
      <button onClick={() => edit("Databases")}>
        <Database />
        Databases
      </button>
    </>
  );
  const chooser = (
    <>
      {ws.sources.map((s) => (
        <button
          key={s.id}
          onClick={() => {
            select("", s.id);
          }}
        >
          <Database />
          {s.name}
          {db?.id === s.id && <Check />}
        </button>
      ))}
      <button onClick={() => edit("Databases")}>
        <Settings2 />
        Manage databases
      </button>
    </>
  );
  return (
    <div className="shell" onClick={() => pop("")}>
      {!hidden && (
        <>
          <div className="shade" onClick={() => collapse(true)} />
          <aside>
            <div className="sidehead">
              <Logo />
              <button
                aria-label="Collapse sidebar"
                onClick={() => collapse(true)}
              >
                <PanelLeft />
              </button>
            </div>
            <nav>{chats}</nav>
            <div className="recent">
              <h3>Recent chats</h3>
              {history}
            </div>
            <div className="lower">
              <button onClick={() => edit("Settings")}>
                <Settings />
                Settings
              </button>
              <button onClick={() => edit("Help")}>
                <HelpCircle />
                Help & support
              </button>
              <button className="user" onClick={() => edit("Account")}>
                <b>
                  {ws.user.name
                    .split(" ")
                    .map((n) => n[0])
                    .join("")
                    .slice(0, 2)}
                </b>
                <span>
                  {ws.user.name}
                  <small>{ws.org}</small>
                </span>
                <ChevronsUpDown />
              </button>
            </div>
          </aside>
        </>
      )}
      <main>
        <header>
          {hidden && (
            <button aria-label="Show sidebar" onClick={() => collapse(false)}>
              <PanelLeft />
            </button>
          )}
          <div className="relative">
            <button
              className="db"
              onClick={(e) => {
                e.stopPropagation();
                pop(menu === "db" ? "" : "db");
              }}
            >
              <span className="dbicon">
                <Database />
                <i />
              </span>
              {db?.name || "Select database"}
              <ChevronDown size={15} />
            </button>
            {menu === "db" && <div className="popup">{chooser}</div>}
          </div>
          <button className="guide" onClick={() => edit("Data guide")}>
            <BookOpen />
            Data guide
          </button>
        </header>
        {cid && (
          <div ref={stream} className="stream">
            <div className="container">
              <div className="row">
                <h3>{current?.title}</h3>
                <button
                  aria-label="Chat options"
                  onClick={() => edit("Chat options")}
                >
                  <Ellipsis />
                </button>
              </div>
              {jobs.map((j) => (
                <Answer
                  key={j.id}
                  job={j}
                  stop={() => api("cancel", { id: j.id }).catch(fail)}
                  retry={() => submit(j.question)}
                  fail={fail}
                />
              ))}
            </div>
          </div>
        )}
        <div className={cid ? "bottom" : "welcome"}>
          <div className="container">
            {!cid && (
              <div className="intro">
                <Wave />
                <h1>What would you like to know?</h1>
                <p>Ask questions, uncover trends, and explore your data.</p>
              </div>
            )}
            <div className="composer">
              <textarea
                ref={input}
                value={question}
                maxLength={1500}
                onChange={(e) => ask(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    void submit();
                  }
                }}
                aria-label="Question"
                placeholder={
                  cid
                    ? "Ask a follow-up question..."
                    : "Ask anything about your data..."
                }
              />
              <div className="tools">
                {admin && (
                  <>
                    <button
                      title="Import CSV as a new database"
                      onClick={() => files.current?.click()}
                    >
                      <Paperclip />
                    </button>
                    <span className="divider" />
                  </>
                )}
                <div className="relative">
                  <button
                    className="auto"
                    onClick={(e) => {
                      e.stopPropagation();
                      pop(menu === "view" ? "" : "view");
                    }}
                  >
                    {view === "Auto" ? (
                      <Sparkles />
                    ) : view === "Table" ? (
                      <Table2 />
                    ) : (
                      <ChartColumn />
                    )}
                    {view}
                    <ChevronDown size={14} />
                  </button>
                  {menu === "view" && (
                    <div className="popup up">
                      {["Auto", "Chart", "Table"].map((v) => (
                        <button key={v} onClick={() => display(v)}>
                          {v}
                          {view === v && <Check />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  className="send"
                  title="Send question"
                  disabled={busy || active}
                  onClick={() =>
                    question.trim() ? submit() : input.current?.focus()
                  }
                >
                  <ArrowUp size={22} />
                </button>
              </div>
            </div>
            {!cid && db && (
              <div className="cards">
                {prompts.map((p, i) => {
                  const Icon = [TrendingUp, ChartColumn, ChartPie, Sparkles][i];
                  return (
                    <button key={i} onClick={() => submit(p)}>
                      <div>
                        <b>
                          <Icon />
                        </b>
                        <ArrowUpRight size={16} />
                      </div>
                      {p}
                    </button>
                  );
                })}
              </div>
            )}
            {!db && (
              <button onClick={() => edit("Databases")}>
                Connect a database
              </button>
            )}
          </div>
        </div>
        <footer>DataChat can make mistakes. Verify important results.</footer>
      </main>
      <input
        hidden
        ref={files}
        type="file"
        accept=".csv"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          e.target.value = "";
          try {
            if (f.size > 3000000) throw Error("CSV must be under 3 MB");
            const w = await update("import", {
              name: f.name.replace(/\.csv$/i, ""),
              csv: await f.text(),
            });
            select("", w?.sources.at(-1)?.id);
          } catch (e) {
            fail(e as Error);
          }
        }}
      />
      {panel && (
        <div
          className="overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) open("");
          }}
        >
          <div role="dialog" aria-label={panel} className="modal">
            <div className="row">
              <h2>{panel}</h2>
              <button aria-label="Close" onClick={() => open("")}>
                <X />
              </button>
            </div>
            {panel === "Search chats" && (
              <>
                <input
                  autoFocus
                  placeholder="Search titles"
                  value={search}
                  onChange={(e) => find(e.target.value)}
                />
                {history.length ? history : <p>No matching chats</p>}
              </>
            )}
            {panel === "Chat options" && (
              <>
                <form
                  onSubmit={form(async (b) => {
                    await update("rename", { id: cid, ...b });
                    open("");
                  })}
                >
                  <input name="name" defaultValue={current?.title} required />
                  <button>
                    <Pencil />
                    Rename
                  </button>
                </form>
                <button
                  className="danger"
                  onClick={() => {
                    if (confirm("Delete this conversation and its results?"))
                      update("delete", { id: cid })
                        .then(() => select())
                        .catch(fail);
                  }}
                >
                  <Trash2 />
                  Delete chat
                </button>
              </>
            )}
            {panel === "Data guide" && db && (
              <>
                <h3>
                  {db.name} · {db.kind}
                </h3>
                <p>{db.catalog.description}</p>
                <small>
                  {db.catalog.table} · {db.catalog.rows ?? "Unknown"} rows
                </small>
                {db.catalog.fields.map((f) => (
                  <details key={f.name}>
                    <summary>
                      {f.name} · {f.type}
                    </summary>
                    <p>{f.examples?.join(", ")}</p>
                    {f.distinct != null && (
                      <p>
                        {f.distinct} distinct · {f.missing} missing · {f.min}{" "}
                        {f.max}
                      </p>
                    )}
                    {admin ? (
                      <form
                        onSubmit={form(async (b) => {
                          await update("alias", {
                            ...b,
                            id: db.id,
                            field: f.name,
                          });
                          err("Aliases saved");
                        })}
                      >
                        <input
                          name="aliases"
                          placeholder="Aliases, comma separated"
                          defaultValue={f.aliases?.join(", ")}
                        />
                        <button>Save aliases</button>
                      </form>
                    ) : (
                      f.aliases?.join(", ")
                    )}
                  </details>
                ))}
                <p>
                  Planner: {ws.mode}.{" "}
                  {ws.mode === "Local"
                    ? "Use exact field names or aliases."
                    : ""}
                </p>
              </>
            )}
            {panel === "Databases" && (
              <>
                {ws.sources.map((s) => (
                  <div className="entry" key={s.id}>
                    <button onClick={() => select("", s.id)}>
                      <Database />
                      {s.name}
                      {db?.id === s.id && <Check />}
                    </button>
                    <small>
                      {s.kind} · {s.catalog.fields.length} fields ·{" "}
                      {s.catalog.description}
                    </small>
                    {admin && (
                      <div className="row">
                        {["PostgreSQL", "Relational"].includes(s.kind) && (
                          <button
                            onClick={() => {
                              if (
                                confirm(
                                  "Rediscover fields and bump catalog version? Existing chats are preserved; stale follow-ups will require a fresh run.",
                                )
                              )
                                update("refresh", { id: s.id })
                                  .then(() => select())
                                  .catch(fail);
                            }}
                          >
                            Refresh
                          </button>
                        )}
                        <button
                          className="danger"
                          onClick={() => {
                            if (
                              confirm(
                                "Disconnect and delete all associated chats?",
                              )
                            )
                              update("disconnect", { id: s.id })
                                .then(() => select("", ""))
                                .catch(fail);
                          }}
                        >
                          Disconnect
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {admin && (
                  <>
                    <button
                      className="primary"
                      onClick={() => files.current?.click()}
                    >
                      <Plus />
                      Import CSV
                    </button>
                    <p>
                      CSV up to 3 MB, 25,000 rows. All workspace members can
                      analyze imported files.
                    </p>
                    <h3>Registered databases</h3>
                    {ws.available.length ? (
                      <form
                        onSubmit={form(async (b) => {
                          const w = await update("connect", b);
                          select("", w?.sources.at(-1)?.id);
                        })}
                      >
                        <select name="ref" aria-label="Registered source">
                          {ws.available.map((x) => (
                            <option key={x}>{x}</option>
                          ))}
                        </select>
                        <input
                          name="name"
                          required
                          aria-label="Database name"
                          placeholder="Database name"
                        />
                        <button>Test & connect</button>
                      </form>
                    ) : (
                      <p>
                        No registered sources. Ask your operator to register a
                        read-only relation for workspace {ws.orgId}.
                      </p>
                    )}
                  </>
                )}
              </>
            )}
            {panel === "Account" && (
              <>
                <p>
                  {ws.user.email ||
                    "Temporary sample account · 24-hour session"}{" "}
                  · {ws.user.role}
                </p>
                <form
                  onSubmit={form(async (b) => {
                    await update("profile", b);
                    open("");
                  })}
                >
                  <input name="name" defaultValue={ws.user.name} required />
                  <button>Save name</button>
                </form>
                <button
                  onClick={() => {
                    if (
                      !ws.user.email &&
                      !confirm(
                        "Signing out ends access to this temporary workspace. Continue?",
                      )
                    )
                      return;
                    update("logout")
                      .then(() => {
                        sessionStorage.setItem("signedOut", "1");
                        select("", "");
                      })
                      .catch(fail);
                  }}
                >
                  <LogOut />
                  Sign out
                </button>
              </>
            )}
            {panel === "Settings" && (
              <>
                {admin && (
                  <>
                    <form
                      onSubmit={form(async (b) => {
                        await update("organization", b);
                        open("");
                      })}
                    >
                      <input name="name" required defaultValue={ws.org} />
                      <button>Save workspace name</button>
                    </form>
                    <button onClick={() => edit("Members")}>
                      <Users />
                      Members
                    </button>
                  </>
                )}
                <button onClick={() => edit("Account")}>Account</button>
                <button onClick={() => edit("Databases")}>Databases</button>
                <p>Analysis planner: {ws.mode}</p>
              </>
            )}
            {panel === "Members" && admin && (
              <>
                <form
                  onSubmit={form(async (b) => {
                    const r = await api<{ code: string }>("invite", b);
                    invite(r.code);
                    await update("state");
                  })}
                >
                  <input
                    type="email"
                    name="email"
                    required
                    placeholder="Member email"
                  />
                  <button className="primary">Create invitation link</button>
                </form>
                {code && (
                  <>
                    <p>Share privately. Expires in 24 hours.</p>
                    <input
                      readOnly
                      onFocus={(e) => e.target.select()}
                      value={location.origin + "/#invite=" + code}
                    />
                  </>
                )}
                {ws.invites.map((email) => (
                  <button
                    key={email}
                    onClick={() =>
                      update("revoke", { email })
                        .then(() => invite(""))
                        .catch(fail)
                    }
                  >
                    Revoke · {email}
                  </button>
                ))}
                {ws.members.map((m) => (
                  <div key={m.id} className="entry">
                    {m.name} · {m.email || "Temporary account"}
                    {m.email !== ws.user.email && (
                      <div className="row">
                        <button
                          onClick={() =>
                            update("role", {
                              id: m.id,
                              role: m.role === "admin" ? "member" : "admin",
                            }).catch(fail)
                          }
                        >
                          Change role ({m.role})
                        </button>
                        <button
                          onClick={() => {
                            if (confirm("Remove member and their history?"))
                              update("remove", { id: m.id }).catch(fail);
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </>
            )}
            {panel === "Help" && (
              <>
                <h3>Working with DataChat</h3>
                <p>
                  Choose a database, then open Data guide to see its fields and
                  aliases. The sample database and starter chats use synthetic
                  orders, not customer data.
                </p>
                <p>
                  Try “Total revenue last year”, then “Break it down by region”.
                  For a prediction, ask “Forecast monthly revenue for the next 3
                  months”.
                </p>
                <p>
                  Auto chooses a chart or table. Use the paperclip to import a
                  CSV as a separate data source. Check Evidence & methodology
                  for the actual filters and query.
                </p>
                <p>
                  Contact your workspace administrator for access changes. Local
                  mode only understands a limited analytical vocabulary.
                </p>
              </>
            )}
          </div>
        </div>
      )}
      {toast}
    </div>
  );
}
