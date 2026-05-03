import { useEffect, useMemo, useState, useCallback } from "react";

const api = (import.meta.env.VITE_API_BASE || "/api").replace(/\/$/, "");
const metaUrl = (import.meta.env.VITE_GW_META || "/gmeta").replace(/\/$/, "") || "/gmeta";
const jaeger = (import.meta.env.VITE_JAEGER_UI || "http://127.0.0.1:16686").replace(/\/$/, "");
function traceHex(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-f0-9]/g, "");
}

export default function Dashboard() {
  const [rows, setRows] = useState([]);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState(null);
  const [meta, setMeta] = useState({ activeServices: 0, total: 8 });
  const add = useCallback((ev) => {
    if (!ev || !ev.transaction_id) return;
    setRows((r) => (r.some((x) => x.transaction_id === ev.transaction_id) ? r : [ev, ...r].slice(0, 200)));
  }, []);

  useEffect(() => {
    const p = (api && api.startsWith("http") ? "" : window.location.origin) + api;
    const u = p + "/transactions/recent?limit=50" + (filter ? "&type=" + encodeURIComponent(filter) : "");
    fetch(u, { cache: "no-store" })
      .then((o) => (o.ok ? o.json() : Promise.reject(new Error("recent " + o.status))))
      .then((d) => {
        if (d && Array.isArray(d.recent) && d.recent.length) {
          setRows((o) => {
            const a = d.recent;
            const b = a.concat(o).filter((x, i, ar) => i === ar.findIndex((k) => k.transaction_id === x.transaction_id));
            return b.slice(0, 200);
          });
        }
      })
      .catch(() => {});
  }, [filter]);

  useEffect(() => {
    const s = (api && api.startsWith("http") ? "" : window.location.origin) + api + "/stream/transactions";
    const es = new EventSource(s);
    es.onmessage = (e) => {
      if (e && e.data && e.data[0] === "{") {
        try {
          add(JSON.parse(e.data));
        } catch {
          0;
        }
      }
    };
    return () => {
      es.close();
    };
  }, [add]);

  useEffect(() => {
    const t = (metaUrl && metaUrl.startsWith("http") ? "" : window.location.origin) + metaUrl;
    fetch(t, { cache: "no-store" })
      .then((o) => o.json())
      .then(setMeta)
      .catch(() => 0);
  }, [rows.length]);

  const metrics = useMemo(() => {
    const t0 = Date.now() - 5000;
    /** Same 5s window for TPS, avg latency, and failure rate (avoid stale rows inflating avg ms). */
    const w = rows.filter((x) => !x.timestamp || new Date(x.timestamp).getTime() >= t0);
    const tps = w.length / 5;
    const lats = w.map((x) => +x.latency_ms).filter((n) => n > 0);
    const avgL = lats.length ? lats.reduce((a, b) => a + b, 0) / lats.length : 0;
    const failN = w.filter((x) => (x.status + "").toLowerCase() === "failed");
    const failR = w.length ? (100 * failN.length) / w.length : 0;
    return { tps, failR, avgL };
  }, [rows]);

  const list = useMemo(
    () => (filter ? rows.filter((x) => (x.type + "").toLowerCase() === filter) : rows),
    [rows, filter]
  );

  return (
    <div style={{ maxWidth: 1200, margin: "0 auto", padding: 20 }}>
      <h1 style={{ fontWeight: 600, fontSize: 24, margin: "0 0 6px" }}>GhostLayer — live</h1>
      <p style={{ opacity: 0.75, margin: 0 }}>Transactions stream from the simulator (OTel in Jaeger).</p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12, margin: "20px 0" }}>
        <div style={c()}>
          <div style={L()}>TPS (≈5s)</div>
          <div style={V()}>{metrics.tps.toFixed(1)}</div>
        </div>
        <div style={c()}>
          <div style={L()}>Failure rate</div>
          <div style={V()}>{metrics.failR.toFixed(1)}%</div>
        </div>
        <div style={c()}>
          <div style={L()}>Avg latency</div>
          <div style={V()}>{metrics.avgL.toFixed(0)} ms</div>
        </div>
        <div style={c()}>
          <div style={L()}>Health (up)</div>
          <div style={V()}>
            {meta.activeServices} / {meta.total}
          </div>
        </div>
      </div>
      <div style={{ display: "flex", gap: 8, marginBottom: 10, flexWrap: "wrap", alignItems: "center" }}>
        <span style={L()}>type</span>
        {["", "transfer", "withdraw", "deposit"].map((f) => (
          <button
            type="button"
            key={f || "all"}
            onClick={() => setFilter(f)}
            style={{
              padding: "4px 10px",
              border: filter === f ? "1px solid #58a6ff" : "1px solid #333",
              background: filter === f ? "#0d1d33" : "#1a1f2b",
              color: "#c9d1d9",
              borderRadius: 6
            }}
          >
            {f || "all"}
          </button>
        ))}
      </div>
      <div
        style={{ border: "1px solid #2d2f36", borderRadius: 8, maxHeight: 600, overflow: "auto" }}
        role="list"
        aria-label="Live transactions"
      >
        <div style={H()}>
          <b>id</b>
          <b>type</b>
          <b>amount</b>
          <b>status</b>
          <b>ms</b>
          <b>time</b>
        </div>
        {list.length === 0 && (
          <div style={{ padding: "14px 12px", opacity: 0.72, fontSize: 14 }}>
            No rows yet. Rows appear after completed flows emit to the dashboard (traffic-generator hits the gateway, or call POST /transfer etc.). The list is in-memory and resets when the dashboard container restarts.
          </div>
        )}
        {list.map((x) => {
          const bad = (x.status + "").toLowerCase() === "failed";
          return (
            <div
              key={x.transaction_id + (x.timestamp || 0)}
              onClick={() => setSelected(x)}
              style={R(bad)}
              onKeyDown={(e) => e.key === "Enter" && setSelected(x)}
              role="button"
              tabIndex={0}
            >
              <span style={{ fontFamily: "ui-monospace,monospace" }} title={x.transaction_id}>
                {String(x.transaction_id).slice(0, 20)}
              </span>
              <span>{x.type}</span>
              <span>{x.amount}</span>
              <span style={bad ? { color: "#f85149" } : { color: "#3fb950" }}>{x.status}</span>
              <span>{x.latency_ms}</span>
              <span style={{ fontSize: 12, opacity: 0.7 }} title={x.timestamp || ""}>
                {String(x.timestamp || "").slice(11, 19)}
              </span>
            </div>
          );
        })}
      </div>
      {selected && (
        <div style={{ marginTop: 16, padding: 12, background: "#161b22", borderRadius: 8, border: "1px solid #2d2f36" }}>
          <div>
            <strong>trace_id</strong>{" "}
            <code style={{ userSelect: "all" }} title={String(selected.trace_id || "")}>
              {selected.trace_id}
            </code>{" "}
            <button
              type="button"
              style={btnC()}
              onClick={() => navigator.clipboard && navigator.clipboard.writeText(String(selected.trace_id || ""))}
            >
              copy
            </button>
            {selected.trace_id ? (
              <>
                {" "}
                <a rel="noreferrer" target="_blank" href={jaeger + "/trace/" + traceHex(selected.trace_id)}>
                  open in Jaeger
                </a>
                {" "}
                <a rel="noreferrer" target="_blank" href={jaeger}>
                  Jaeger home
                </a>
              </>
            ) : null}
          </div>
          {selected.trace_id ? (
            <p style={{ fontSize: 12, margin: "8px 0 0", opacity: 0.8, lineHeight: 1.45, maxWidth: 720 }}>
              <strong>Connection failed in the new tab?</strong> Nothing is listening on the Jaeger UI port (default{" "}
              {jaeger} → port 16686). From the project root run: <code>npm run jaeger:up</code> (requires Docker), then
              set <code>GL_WITH_JAEGER=1</code> and run <code>npm start</code> again so services export traces to
              127.0.0.1:4317. If you use full <code>docker compose up</code> instead, Jaeger and the collector are
              already on the same network. You can also paste the trace id into Jaeger Search.
            </p>
          ) : null}
          <div style={{ marginTop: 6, fontSize: 14 }}>
            <strong>path</strong> {Array.isArray(selected.path) ? selected.path.join(" → ") : "—"}
          </div>
        </div>
      )}
    </div>
  );
}
function c() {
  return { background: "#11161c", border: "1px solid #2d2f36", borderRadius: 8, padding: 12 };
}
function V() {
  return { fontSize: 20, fontWeight: 600, marginTop: 4 };
}
function L() {
  return { fontSize: 11, opacity: 0.6, textTransform: "uppercase" };
}
function H() {
  return { display: "grid", gridTemplateColumns: "1.2fr 0.7fr 0.5fr 0.5fr 0.4fr 0.6fr", gap: 6, padding: 10, position: "sticky", top: 0, background: "#0b0d12", zIndex: 1 };
}
function R(b) {
  return {
    display: "grid",
    gridTemplateColumns: "1.2fr 0.7fr 0.5fr 0.5fr 0.4fr 0.6fr",
    gap: 6,
    padding: 8,
    borderTop: "1px solid #22262b",
    cursor: "pointer",
    background: b ? "#1c1214" : "#0f1318"
  };
}
function btnC() {
  return { fontSize: 12, marginLeft: 4, padding: "2px 8px", background: "#21262d", border: "1px solid #333", color: "#c9d1d9", borderRadius: 4, cursor: "pointer" };
}
