// Stand-in for src/supabaseClient.js: answers every query from fixtures.js, never touches a real database.
import { FIXTURES, USER } from "./fixtures.js";
const session = { user: USER, access_token: "t" };
window.__FIXTURES = FIXTURES; // lets click tests check what was saved
const realFetch = window.fetch.bind(window);
window.fetch = (url, opts) => String(url).includes("/api/") ? Promise.resolve(new Response("{}", { status: 200, headers: { "content-type": "application/json" } })) : realFetch(url, opts);
const ok = (data, extra = {}) => ({ data, error: null, count: Array.isArray(data) ? data.length : null, ...extra });
function builder(table) {
  const st = { op: "select", filters: [], orders: [], limit: null, single: false, maybe: false, payload: null, returning: false };
  const matches = (r) => st.filters.every(([kind, col, val]) => kind === "eq" ? r[col] === val : kind === "neq" ? r[col] !== val : kind === "isnull" ? r[col] == null : kind === "notnull" ? r[col] != null : kind === "in" ? val.includes(r[col]) : true);
  const exec = () => {
    // localStorage "mock.missing" = "feature_requests,…" acts as if those tables were never set up.
    if ((localStorage.getItem("mock.missing") || "").split(",").includes(table)) {
      return { data: null, error: { code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache` } };
    }
    // Writes change the in-memory fixtures, so a test sees its own inserts, updates and deletes.
    if (st.op !== "select") {
      const store = (FIXTURES[table] ||= []);
      if (st.op === "insert" || st.op === "upsert") {
        const arr = Array.isArray(st.payload) ? st.payload : [st.payload];
        const out = arr.map((r) => ({ created_at: new Date().toISOString(), ...r }));
        store.unshift(...out.map((r) => ({ ...r })));
        return ok(st.single || st.maybe ? out[0] : out);
      }
      const hit = store.filter(matches);
      if (st.op === "update") hit.forEach((r) => Object.assign(r, st.payload));
      if (st.op === "delete") hit.forEach((r) => store.splice(store.indexOf(r), 1));
      const out = st.op === "update" ? hit.map((r) => ({ ...r })) : [];
      return ok(st.single || st.maybe ? out[0] || null : out);
    }
    let rows = (FIXTURES[table] || []).map((r) => ({ ...r })).filter(matches);
    for (const [col, asc] of [...st.orders].reverse()) rows.sort((a, b) => (a[col] > b[col] ? 1 : a[col] < b[col] ? -1 : 0) * (asc ? 1 : -1));
    if (st.limit != null) rows = rows.slice(0, st.limit);
    if (st.single) return rows.length ? ok(rows[0]) : { data: null, error: { code: "PGRST116", message: "no rows" } };
    if (st.maybe) return ok(rows[0] || null);
    return ok(rows);
  };
  const p = new Proxy({}, {
    get(_, k) {
      if (k === "then") return (res, rej) => Promise.resolve().then(exec).then(res, rej);
      if (k === "catch") return (f) => Promise.resolve().then(exec).catch(f);
      return (...a) => {
        switch (k) {
          case "select": if (st.op !== "select") st.returning = true; break;
          case "insert": case "upsert": case "update": case "delete": st.op = k; st.payload = a[0]; break;
          case "eq": case "neq": st.filters.push([k, a[0], a[1]]); break;
          case "is": st.filters.push([a[1] === null ? "isnull" : "eq", a[0], a[1]]); break;
          case "not": if (a[1] === "is" && a[2] === null) st.filters.push(["notnull", a[0]]); break;
          case "in": st.filters.push(["in", a[0], a[1]]); break;
          case "order": st.orders.push([a[0], a[1]?.ascending !== false]); break;
          case "limit": st.limit = a[0]; break;
          case "single": st.single = true; break;
          case "maybeSingle": st.maybe = true; break;
        }
        return p;
      };
    },
  });
  return p;
}
const channel = () => { const c = { on: () => c, subscribe: (cb) => { cb && setTimeout(() => cb("SUBSCRIBED"), 0); return c; }, unsubscribe: () => Promise.resolve("ok"), send: () => Promise.resolve("ok") }; return c; };
export const supabase = {
  from: builder,
  rpc: () => Promise.resolve(ok([])),
  channel, removeChannel: () => Promise.resolve("ok"), removeAllChannels: () => Promise.resolve([]), getChannels: () => [],
  storage: { from: () => ({ list: async () => ok([]), upload: async () => ok({}), remove: async () => ok([]), createSignedUrl: async () => ok({ signedUrl: "#" }), getPublicUrl: () => ({ data: { publicUrl: "#" } }), download: async () => ok(new Blob()) }) },
  auth: {
    getSession: async () => ({ data: { session }, error: null }),
    getUser: async () => ({ data: { user: USER }, error: null }),
    refreshSession: async () => ({ data: { session }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    updateUser: async () => ({ data: { user: USER }, error: null }),
    signOut: async () => ({ error: null }),
    signInWithPassword: async () => ({ data: { session }, error: null }),
  },
};
