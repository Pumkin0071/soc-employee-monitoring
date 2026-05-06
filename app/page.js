"use client";

import {
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Legend,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useEffect, useMemo, useState } from "react";

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000";
const WS_BASE_URL =
  process.env.NEXT_PUBLIC_WS_BASE_URL || "ws://localhost:8000";

const VIEWS = [
  "Daily Overview",
  "Employee Profiles",
  "Live Activity Feed",
  "Window History",
  "Weekly Report",
  "Site Analytics",
  "Browser History",
];

const BAD_KEYS = ["torrent", "vpn", "proxy", "darkweb", "pirate"];
const PIE_COLORS = ["#6366f1", "#3b82f6", "#14b8a6", "#f59e0b", "#ef4444", "#8b5cf6", "#22c55e", "#06b6d4"];

function risk(record) {
  const idleHours = (record.idle_seconds || 0) / 3600;
  const alertCount = (record.alerts || []).length;
  if (alertCount > 0 || idleHours > 4) return { label: "HIGH", className: "badge-high" };
  if (idleHours > 2) return { label: "MEDIUM", className: "badge-medium" };
  return { label: "LOW", className: "badge-low" };
}

function fmtIdle(seconds) {
  const h = Math.floor(Number(seconds || 0) / 3600);
  const m = Math.floor((Number(seconds || 0) % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}

function fmtSites(sites) {
  return sites?.length ? sites.join(", ") : "—";
}

function top3Apps(apps) {
  if (!apps || !Object.keys(apps).length) return "—";
  return Object.entries(apps)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name]) => name)
    .join(", ");
}

function formatLongDate(value) {
  return new Date(`${value}T00:00:00`).toLocaleDateString("en-US", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

function formatShortDate(value) {
  return new Date(`${value}T00:00:00`).toLocaleDateString("en-US", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function getDefaultDate() {
  const now = new Date();
  const offset = now.getTimezoneOffset();
  return new Date(now.getTime() - offset * 60000).toISOString().slice(0, 10);
}

async function fetchJson(endpoint, params = {}) {
  const url = new URL(`${API_BASE_URL}${endpoint}`);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  });
  const response = await fetch(url.toString(), { cache: "no-store" });
  if (!response.ok) throw new Error(`Request failed: ${response.status}`);
  return response.json();
}

function MetricCard({ label, value }) {
  return (
    <div className="metric-card">
      <div className="section-label">{label}</div>
      <div className="metric-value">{value}</div>
    </div>
  );
}

function SectionTitle({ title }) {
  return <h2 className="section-heading">{title}</h2>;
}

function InfoCard({ label, value, accent }) {
  return (
    <div className="panel">
      <div className="section-label">{label}</div>
      <div className={`info-value accent-${accent}`}>{value}</div>
    </div>
  );
}

function LiveEventRow({ event }) {
  const type = event.type || "event";
  const data = event.data || event;
  let icon = "•";
  let message = type;

  if (type === "window_change") {
    icon = "🪟";
    message = `switched to ${data.window || "?"}`;
  } else if (type === "register" || type === "agent_online") {
    icon = "🟢";
    message = `came online (login: ${data.login || event.login || "?"})`;
  } else if (type === "logout" || type === "agent_offline") {
    icon = "🔴";
    message = "went offline / logged out";
  }

  return (
    <div className="live-event">
      <span>{icon}</span>
      <strong>{event.user || "?"}</strong>
      <span>{message}</span>
      <span className="event-time">{event.time || event.server_time || ""}</span>
    </div>
  );
}

function renderPieLabel({ percent }) {
  if (!percent || percent < 0.03) return "";
  return `${(percent * 100).toFixed(0)}%`;
}

export default function Page() {
  const [selectedDate, setSelectedDate] = useState(getDefaultDate);
  const [view, setView] = useState(VIEWS[0]);
  const [refreshInterval, setRefreshInterval] = useState(10);
  const [data, setData] = useState([]);
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [wsEvents, setWsEvents] = useState([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [windowHistory, setWindowHistory] = useState([]);
  const [weeklyReport, setWeeklyReport] = useState([]);
  const [siteAnalytics, setSiteAnalytics] = useState([]);
  const [browserHistory, setBrowserHistory] = useState([]);
  const [realtimeEvents, setRealtimeEvents] = useState([]);
  const [selectedUser, setSelectedUser] = useState("");
  const [weeklyDays, setWeeklyDays] = useState(7);
  const [loading, setLoading] = useState(false);
  const [appChartType, setAppChartType] = useState("horizontal");
  const [siteChartType, setSiteChartType] = useState("horizontal");

  const users = useMemo(() => data.map((item) => item.user), [data]);
  const liveFeedUsers = useMemo(() => ["All", ...users], [users]);

  useEffect(() => {
    if (!selectedUser && users.length) setSelectedUser(users[0]);
  }, [users, selectedUser]);

  useEffect(() => {
    if (selectedUser === "All" && view !== "Live Activity Feed" && users.length) {
      setSelectedUser(users[0]);
    }
  }, [selectedUser, users, view]);

  useEffect(() => {
    let cancelled = false;
    async function loadLogs() {
      setLoading(true);
      try {
        const logs = await fetchJson("/logs", { target_date: selectedDate });
        if (cancelled) return;
        setData(logs);
        setOnlineUsers((current) =>
          current.length ? current : logs.filter((item) => item.online).map((item) => item.user)
        );
        if (!selectedUser && logs.length) setSelectedUser(logs[0].user);
      } catch {
        if (!cancelled) setData([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadLogs();
    const timer = window.setInterval(loadLogs, refreshInterval * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [refreshInterval, selectedDate, selectedUser]);

  useEffect(() => {
    let cancelled = false;
    async function loadOnline() {
      try {
        const online = await fetchJson("/online");
        if (!cancelled) setOnlineUsers(Array.isArray(online.online) ? online.online : []);
      } catch {}
    }
    loadOnline();
    const timer = window.setInterval(loadOnline, refreshInterval * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [refreshInterval]);

  useEffect(() => {
    if (view !== "Live Activity Feed") return;
    let cancelled = false;
    async function loadRealtime() {
      try {
        const payload = await fetchJson("/realtime-events", {
          limit: 50,
          user: selectedUser && selectedUser !== "All" ? selectedUser : undefined,
        });
        if (!cancelled) setRealtimeEvents(Array.isArray(payload) ? payload : []);
      } catch {
        if (!cancelled) setRealtimeEvents([]);
      }
    }
    loadRealtime();
    const timer = window.setInterval(loadRealtime, refreshInterval * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [refreshInterval, selectedUser, view]);

  useEffect(() => {
    if (view !== "Window History" || !selectedUser || selectedUser === "All") return;
    let cancelled = false;
    fetchJson(`/window-history/${encodeURIComponent(selectedUser)}`, { target_date: selectedDate })
      .then((payload) => !cancelled && setWindowHistory(Array.isArray(payload) ? payload : []))
      .catch(() => !cancelled && setWindowHistory([]));
    return () => {
      cancelled = true;
    };
  }, [selectedDate, selectedUser, view]);

  useEffect(() => {
    if (view !== "Weekly Report" || !selectedUser || selectedUser === "All") return;
    let cancelled = false;
    fetchJson(`/report/${encodeURIComponent(selectedUser)}`, { days: weeklyDays })
      .then((payload) => !cancelled && setWeeklyReport(Array.isArray(payload) ? payload : []))
      .catch(() => !cancelled && setWeeklyReport([]));
    return () => {
      cancelled = true;
    };
  }, [selectedUser, view, weeklyDays]);

  useEffect(() => {
    if (view !== "Site Analytics") return;
    let cancelled = false;
    fetchJson("/top-sites", { target_date: selectedDate })
      .then((payload) => !cancelled && setSiteAnalytics(Array.isArray(payload) ? payload : []))
      .catch(() => !cancelled && setSiteAnalytics([]));
    return () => {
      cancelled = true;
    };
  }, [selectedDate, view]);

  useEffect(() => {
    if (view !== "Browser History" || !selectedUser || selectedUser === "All") return;
    let cancelled = false;
    fetchJson(`/browser-history/${encodeURIComponent(selectedUser)}`, { target_date: selectedDate })
      .then((payload) => !cancelled && setBrowserHistory(Array.isArray(payload) ? payload : []))
      .catch(() => !cancelled && setBrowserHistory([]));
    return () => {
      cancelled = true;
    };
  }, [selectedDate, selectedUser, view]);

  useEffect(() => {
    const ws = new WebSocket(`${WS_BASE_URL}/ws/dashboard`);
    ws.onopen = () => setWsConnected(true);
    ws.onclose = () => setWsConnected(false);
    ws.onerror = () => setWsConnected(false);
    ws.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.type === "online_users") {
          setOnlineUsers(payload.users || []);
          return;
        }
        setWsEvents((current) => [payload, ...current].slice(0, 100));
        setData((current) =>
          current.map((item) => {
            if (item.user !== payload.user) return item;
            if (payload.type === "window_change") return { ...item, window: payload.window };
            if (payload.type === "logout" || payload.type === "agent_offline") return { ...item, status: "LOGOUT" };
            if (payload.type === "register" || payload.type === "agent_online") return { ...item, status: "ACTIVE" };
            return item;
          })
        );
      } catch {}
    };
    const ping = window.setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send("ping");
    }, 25000);
    return () => {
      window.clearInterval(ping);
      ws.close();
    };
  }, []);

  const metrics = useMemo(() => {
    const total = data.length;
    const active = data.filter((item) => item.status === "ACTIVE").length;
    const idleNow = data.filter((item) => item.status === "IDLE").length;
    const logout = data.filter((item) => item.status === "LOGOUT").length;
    const avgIdle = total ? Math.floor(data.reduce((sum, item) => sum + (item.idle_seconds || 0), 0) / total) : 0;
    const highRisk = data.filter((item) => risk(item).label === "HIGH").length;
    return { total, active, idleNow, logout, avgIdle, highRisk };
  }, [data]);

  const appUsageData = useMemo(() => {
    const aggregate = {};
    data.forEach((item) => {
      Object.entries(item.apps || {}).forEach(([app, secs]) => {
        aggregate[app] = (aggregate[app] || 0) + Number(secs || 0);
      });
    });
    return Object.entries(aggregate)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([app, secs]) => ({
        app,
        seconds: secs,
      }));
  }, [data]);

  const liveEvents = useMemo(() => {
    const source = wsEvents.length ? wsEvents : realtimeEvents;
    if (selectedUser && selectedUser !== "All" && view === "Live Activity Feed") {
      return source.filter((entry) => entry.user === selectedUser);
    }
    return source;
  }, [realtimeEvents, selectedUser, view, wsEvents]);

  const weeklyChartData = useMemo(
    () =>
      weeklyReport
        .map((item) => {
          let totalMinutes = 0;
          try {
            totalMinutes = Math.max(
              0,
              Math.floor((new Date(`1970-01-01T${item.logout_time}`) - new Date(`1970-01-01T${item.login_time}`)) / 60000)
            );
          } catch {}
          const idleMinutes = Math.floor((item.idle_seconds || 0) / 60);
          return {
            ...item,
            label: new Date(`${item.date}T00:00:00`).toLocaleDateString("en-US", { day: "2-digit", month: "short" }),
            activeMinutes: Math.max(0, totalMinutes - idleMinutes),
            idleMinutes,
          };
        })
        .reverse(),
    [weeklyReport]
  );

  const browserDomainCounts = useMemo(() => {
    const counts = {};
    browserHistory.forEach((item) => {
      counts[item.domain] = (counts[item.domain] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
  }, [browserHistory]);

  return (
    <main className="page-shell">
      <aside className="sidebar">
        <div className="sidebar-title">Employee Monitor</div>

        <div className="sidebar-block">
          {onlineUsers.length ? (
            <>
              <div className="sidebar-heading">Live now</div>
              {onlineUsers.map((user) => (
                <div className="online-user" key={user}>
                  <span className="dot dot-online" />
                  {user}
                </div>
              ))}
            </>
          ) : (
            <div className="online-user">
              <span className="dot dot-offline" />
              No agents online
            </div>
          )}
        </div>

        <div className="sidebar-block">
          <label className="field-label" htmlFor="date">Date</label>
          <input
            id="date"
            className="input"
            type="date"
            value={selectedDate}
            max={getDefaultDate()}
            onChange={(event) => setSelectedDate(event.target.value)}
          />
        </div>

        <div className="sidebar-block">
          <div className="field-label">View</div>
          <div className="view-list">
            {VIEWS.map((item) => (
              <button
                className={`view-button ${item === view ? "view-button-active" : ""}`}
                key={item}
                onClick={() => setView(item)}
                type="button"
              >
                {item}
              </button>
            ))}
          </div>
        </div>

        <div className="sidebar-block">
          <label className="field-label" htmlFor="refresh">Auto-refresh (sec)</label>
          <input
            id="refresh"
            className="range"
            type="range"
            min="5"
            max="60"
            value={refreshInterval}
            onChange={(event) => setRefreshInterval(Number(event.target.value))}
          />
          <div className="caption">{refreshInterval}s</div>
          <button className="refresh-button" onClick={() => window.location.reload()} type="button">
            Refresh Now
          </button>
        </div>

        <div className="caption">Showing: {formatShortDate(selectedDate)}</div>
      </aside>

      <section className="content">
        {loading ? <div className="caption">Loading latest activity...</div> : null}
        {renderView({
          appUsageData,
          browserDomainCounts,
          browserHistory,
          data,
          formatShortDate,
          liveEvents,
          liveFeedUsers,
          metrics,
          refreshInterval,
          selectedDate,
          selectedUser,
          appChartType,
          setSelectedUser,
          setAppChartType,
          siteAnalytics,
          siteChartType,
          setSiteChartType,
          users,
          view,
          weeklyChartData,
          weeklyDays,
          windowHistory,
          wsConnected,
          setWeeklyDays,
        })}
      </section>
    </main>
  );
}

function renderView(props) {
  const {
    appUsageData,
    appChartType,
    browserDomainCounts,
    browserHistory,
    data,
    liveEvents,
    liveFeedUsers,
    metrics,
    refreshInterval,
    selectedDate,
    selectedUser,
    setAppChartType,
    setSelectedUser,
    siteAnalytics,
    siteChartType,
    setSiteChartType,
    users,
    view,
    weeklyChartData,
    weeklyDays,
    windowHistory,
    wsConnected,
    setWeeklyDays,
  } = props;

  if (view === "Daily Overview") {
    return (
      <>
        <h1 className="page-title">Daily Overview - {formatLongDate(selectedDate)}</h1>
        {!data.length ? (
          <div className="empty-state">No data yet. Make sure agents are running.</div>
        ) : (
          <>
            <div className="metrics-grid">
              <MetricCard label="Total" value={metrics.total} />
              <MetricCard label="Active" value={metrics.active} />
              <MetricCard label="Idle" value={metrics.idleNow} />
              <MetricCard label="Logged out" value={metrics.logout} />
              <MetricCard label="Avg Idle" value={fmtIdle(metrics.avgIdle)} />
              <MetricCard label="High Risk" value={metrics.highRisk} />
            </div>
            <SectionTitle title="Employee Activity" />
            <div className="table-shell">
              <table className="table">
                <thead>
                  <tr>
                    <th>Employee</th><th>Login</th><th>Logout</th><th>Screen Time</th><th>Status</th>
                    <th>Idle</th><th>Active App</th><th>Top Apps</th><th>Top Sites</th><th>Risk</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((item) => (
                    <tr key={item.user}>
                      <td>{item.user}</td>
                      <td>{item.login_time}</td>
                      <td>{item.logout_time}</td>
                      <td>{item.screen_time}</td>
                      <td className={`status-${item.status?.toLowerCase()}`}>{item.status}</td>
                      <td>{fmtIdle(item.idle_seconds)}</td>
                      <td>{item.window || "—"}</td>
                      <td>{top3Apps(item.apps)}</td>
                      <td>{fmtSites(item.top_sites)}</td>
                      <td className={`risk-${risk(item).label.toLowerCase()}`}>{risk(item).label}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <SectionTitle title="App Usage Breakdown" />
            {appUsageData.length ? (
              <ChartSection
                chartType={appChartType}
                data={appUsageData}
                valueKey="seconds"
                nameKey="app"
                onChangeChartType={setAppChartType}
                pieInnerRadius={80}
                pieOuterRadius={140}
                tooltipFormatter={(value) => [fmtIdle(value), "Usage"]}
                axisTickFormatter={fmtIdle}
              />
            ) : null}
          </>
        )}
      </>
    );
  }

  if (view === "Employee Profiles") {
    return (
      <>
        <h1 className="page-title">Employee Profiles - {formatShortDate(selectedDate)}</h1>
        {!data.length ? (
          <div className="empty-state">No data for this date.</div>
        ) : (
          <div className="profile-list">
            {data.map((item) => {
              const riskState = risk(item);
              const topApps = Object.entries(item.apps || {}).sort((a, b) => b[1] - a[1]).slice(0, 5);
              return (
                <article className="profile-card" key={item.user}>
                  <div className="profile-header">
                    <div className="profile-user">
                      <div className="profile-avatar">{item.user[0]?.toUpperCase() || "?"}</div>
                      <div>
                        <div className="profile-name">
                          <span className={`dot ${item.online ? "dot-online" : "dot-offline"}`} />
                          {item.user}
                        </div>
                        <div className="caption">{formatShortDate(selectedDate)}</div>
                      </div>
                    </div>
                    <div className="badge-row">
                      <span className={`badge ${item.status === "ACTIVE" ? "badge-active" : item.status === "LOGOUT" ? "badge-logout" : "badge-idle"}`}>{item.status}</span>
                      <span className={`badge ${riskState.className}`}>Risk: {riskState.label}</span>
                    </div>
                  </div>
                  <div className="info-grid four">
                    <InfoCard label="Login time" value={item.login_time} accent="green" />
                    <InfoCard label="Logout / last seen" value={item.logout_time} accent="red" />
                    <InfoCard label="Screen time" value={item.screen_time} accent="blue" />
                    <InfoCard label="Idle time" value={item.idle_seconds ? fmtIdle(item.idle_seconds) : "None"} accent="yellow" />
                  </div>
                  <div className="info-grid two">
                    <InfoCard label="Active window" value={item.window || "—"} accent="purple" />
                    <InfoCard label="Most visited sites" value={item.top_sites?.length ? fmtSites(item.top_sites) : "Install browser extension"} accent="cyan" />
                  </div>
                  <div className="panel">
                    <div className="section-label">Top apps today</div>
                    <div className="pill-row">
                      {topApps.length ? topApps.map(([name, secs]) => (
                        <span className="pill" key={name}>{name} <span>{Math.round(secs / 60)}m</span></span>
                      )) : <span className="muted-text">No data yet</span>}
                    </div>
                  </div>
                  {(item.alerts || []).map((alert) => <div className="alert-row" key={alert}>{alert}</div>)}
                </article>
              );
            })}
          </div>
        )}
      </>
    );
  }

  if (view === "Live Activity Feed") {
    return (
      <>
        <h1 className="page-title">Live Activity Feed</h1>
        <div className="caption">Real-time events via WebSocket - auto-refreshes every {refreshInterval}s</div>
        {!data.length ? (
          <div className="empty-state">No employees tracked today.</div>
        ) : (
          <>
            <div className="toolbar">
              <label className="field-label" htmlFor="live-user">Filter employee</label>
              <select id="live-user" className="input" value={selectedUser || "All"} onChange={(event) => setSelectedUser(event.target.value)}>
                {liveFeedUsers.map((user) => <option key={user} value={user}>{user}</option>)}
              </select>
            </div>
            <div className="caption">{wsConnected ? "WebSocket connected" : "HTTP polling mode"} · {liveEvents.length} recent events</div>
            {liveEvents.length ? (
              <div className="event-list">
                {liveEvents.slice(0, 50).map((event, index) => (
                  <LiveEventRow event={event} key={`${event.user}-${event.time || event.server_time || index}`} />
                ))}
              </div>
            ) : <div className="empty-state">No live events yet. Events appear as employees switch windows.</div>}
          </>
        )}
      </>
    );
  }

  return renderViewDetail(props);
}

function renderViewDetail(props) {
  const {
    browserDomainCounts,
    browserHistory,
    data,
    selectedDate,
    selectedUser,
    setSelectedUser,
    siteAnalytics,
    siteChartType,
    setSiteChartType,
    users,
    view,
    weeklyChartData,
    weeklyDays,
    windowHistory,
    setWeeklyDays,
  } = props;

  if (view === "Window History") {
    return (
      <>
        <h1 className="page-title">Window History - {formatShortDate(selectedDate)}</h1>
        {!data.length ? (
          <div className="empty-state">No data for this date.</div>
        ) : (
          <>
            <div className="toolbar">
              <label className="field-label" htmlFor="window-user">Select Employee</label>
              <select id="window-user" className="input" value={selectedUser} onChange={(event) => setSelectedUser(event.target.value)}>
                {users.map((user) => <option key={user} value={user}>{user}</option>)}
              </select>
            </div>
            {!windowHistory.length ? (
              <div className="empty-state">No window history yet - populates as the employee switches apps.</div>
            ) : (
              <>
                <div className="caption">{windowHistory.length} window switches recorded today</div>
                <div className="history-list">
                  {[...windowHistory].reverse().map((item, index) => {
                    const mins = Math.floor((item.duration_secs || 0) / 60);
                    const secs = Math.floor((item.duration_secs || 0) % 60);
                    const duration = mins ? `${mins}m ${secs}s` : `${secs}s`;
                    return (
                      <div className="history-row" key={`${item.window}-${item.start}-${index}`}>
                        <span className="history-time">{item.start || "?"} - {item.end || "?"}</span>
                        <span className="history-window">{item.window || "?"}</span>
                        <span className="history-duration">{duration}</span>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </>
        )}
      </>
    );
  }

  if (view === "Weekly Report") {
    return (
      <>
        <h1 className="page-title">Weekly Report</h1>
        {!data.length ? (
          <div className="empty-state">No employees tracked yet.</div>
        ) : (
          <>
            <div className="toolbar split">
              <div>
                <label className="field-label" htmlFor="report-user">Select Employee</label>
                <select id="report-user" className="input" value={selectedUser} onChange={(event) => setSelectedUser(event.target.value)}>
                  {users.map((user) => <option key={user} value={user}>{user}</option>)}
                </select>
              </div>
              <div>
                <label className="field-label" htmlFor="report-days">Days</label>
                <input id="report-days" className="range" max="30" min="3" type="range" value={weeklyDays} onChange={(event) => setWeeklyDays(Number(event.target.value))} />
                <div className="caption">{weeklyDays} days</div>
              </div>
            </div>
            {!weeklyChartData.length ? (
              <div className="empty-state">No history for {selectedUser}.</div>
            ) : (
              <>
                <div className="chart-card">
                  <ResponsiveContainer width="100%" height={300}>
                    <BarChart data={weeklyChartData}>
                      <XAxis dataKey="label" stroke="#94a3b8" />
                      <YAxis stroke="#64748b" />
                      <Tooltip />
                      <Bar dataKey="activeMinutes" stackId="a" fill="#4ade80" radius={[6, 6, 0, 0]} />
                      <Bar dataKey="idleMinutes" stackId="a" fill="#fbbf24" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <div className="table-shell">
                  <table className="table">
                    <thead>
                      <tr><th>Date</th><th>Login</th><th>Logout</th><th>Active (min)</th><th>Idle (min)</th></tr>
                    </thead>
                    <tbody>
                      {weeklyChartData.map((item) => (
                        <tr key={item.date}>
                          <td>{formatShortDate(item.date)}</td>
                          <td>{item.login_time}</td>
                          <td>{item.logout_time}</td>
                          <td>{item.activeMinutes}</td>
                          <td>{item.idleMinutes}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}
      </>
    );
  }

  if (view === "Site Analytics") {
    return (
      <>
        <h1 className="page-title">Site Analytics - {formatShortDate(selectedDate)}</h1>
        {!siteAnalytics.length ? (
          <div className="empty-state">No site data. Install browser extensions on employee machines.</div>
        ) : (
          <div className="site-grid">
            <ChartSection
              chartType={siteChartType}
              data={siteAnalytics.slice(0, 15)}
              valueKey="visits"
              nameKey="domain"
              onChangeChartType={setSiteChartType}
              pieInnerRadius={90}
              pieOuterRadius={160}
              tooltipFormatter={(value) => [`${value} visits`, "Visits"]}
            />
            <div className="panel">
              <h2 className="section-heading">Top Domains</h2>
              {siteAnalytics.slice(0, 10).map((item) => {
                const totalVisits = siteAnalytics.reduce((sum, row) => sum + row.visits, 0);
                const percentage = totalVisits ? Math.round((item.visits / totalVisits) * 100) : 0;
                const flagged = BAD_KEYS.some((key) => item.domain.includes(key));
                return (
                  <div className="domain-row" key={item.domain}>
                    <span>{item.domain}{flagged ? " !" : ""}</span>
                    <span>{item.visits} visits ({percentage}%)</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </>
    );
  }

  if (view === "Browser History") {
    return (
      <>
        <h1 className="page-title">Browser History - {formatShortDate(selectedDate)}</h1>
        {!data.length ? (
          <div className="empty-state">No employees tracked yet.</div>
        ) : (
          <>
            <div className="toolbar">
              <label className="field-label" htmlFor="browser-user">Select Employee</label>
              <select id="browser-user" className="input" value={selectedUser} onChange={(event) => setSelectedUser(event.target.value)}>
                {users.map((user) => <option key={user} value={user}>{user}</option>)}
              </select>
            </div>
            {!browserHistory.length ? (
              <div className="empty-state">No browser history. Make sure a browser extension is installed.</div>
            ) : (
              <>
                <div className="table-shell">
                  <table className="table">
                    <thead>
                      <tr><th>Time</th><th>Domain</th><th>URL</th></tr>
                    </thead>
                    <tbody>
                      {browserHistory.map((item, index) => {
                        const time = new Date(item.visited_at).toLocaleTimeString("en-US", { hour12: false });
                        return (
                          <tr key={`${item.url}-${index}`}>
                            <td>{time}</td>
                            <td>{item.domain}</td>
                            <td className="url-cell">{item.url}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="chart-card compact">
                  <ResponsiveContainer width="100%" height={300}>
                    <PieChart>
                      <Pie data={browserDomainCounts} dataKey="value" nameKey="name" innerRadius={70} outerRadius={110}>
                        {browserDomainCounts.map((entry, index) => (
                          <Cell fill={PIE_COLORS[index % PIE_COLORS.length]} key={entry.name} />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </>
            )}
          </>
        )}
      </>
    );
  }

  return null;
}

function ChartSection({
  chartType,
  data,
  valueKey,
  nameKey,
  onChangeChartType,
  pieInnerRadius,
  pieOuterRadius,
  tooltipFormatter,
  axisTickFormatter,
}) {
  return (
    <div className="chart-card">
      <div className="chart-switcher">
        <button
          className={`chart-toggle ${chartType === "horizontal" ? "chart-toggle-active" : ""}`}
          onClick={() => onChangeChartType("horizontal")}
          type="button"
        >
          Horizontal
        </button>
        <button
          className={`chart-toggle ${chartType === "vertical" ? "chart-toggle-active" : ""}`}
          onClick={() => onChangeChartType("vertical")}
          type="button"
        >
          Vertical
        </button>
        <button
          className={`chart-toggle ${chartType === "pie" ? "chart-toggle-active" : ""}`}
          onClick={() => onChangeChartType("pie")}
          type="button"
        >
          Pie
        </button>
      </div>

      {chartType === "horizontal" ? (
        <ResponsiveContainer width="100%" height={420}>
          <BarChart data={data} layout="vertical" barCategoryGap={18} margin={{ top: 8, right: 12, bottom: 8, left: 12 }}>
            <XAxis type="number" stroke="#64748b" tickFormatter={axisTickFormatter} />
            <YAxis dataKey={nameKey} type="category" width={200} stroke="#94a3b8" interval={0} />
            <Tooltip formatter={tooltipFormatter} />
            <Bar dataKey={valueKey} radius={[0, 8, 8, 0]} fill="#6366f1" barSize={22}>
              {data.map((entry, index) => (
                <Cell fill={PIE_COLORS[index % PIE_COLORS.length]} key={`${entry[nameKey]}-${index}`} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      ) : null}

      {chartType === "vertical" ? (
        <ResponsiveContainer width="100%" height={420}>
          <BarChart data={data} margin={{ top: 8, right: 12, bottom: 80, left: 12 }} barCategoryGap={18}>
            <XAxis dataKey={nameKey} stroke="#94a3b8" angle={-25} textAnchor="end" interval={0} height={100} />
            <YAxis stroke="#64748b" tickFormatter={axisTickFormatter} />
            <Tooltip formatter={tooltipFormatter} />
            <Bar dataKey={valueKey} radius={[8, 8, 0, 0]} fill="#6366f1" maxBarSize={56}>
              {data.map((entry, index) => (
                <Cell fill={PIE_COLORS[index % PIE_COLORS.length]} key={`${entry[nameKey]}-${index}`} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      ) : null}

      {chartType === "pie" ? (
        <ResponsiveContainer width="100%" height={520}>
          <PieChart>
            <Pie
              data={data}
              dataKey={valueKey}
              nameKey={nameKey}
              innerRadius={pieInnerRadius}
              outerRadius={pieOuterRadius + 24}
              paddingAngle={2}
              label={renderPieLabel}
              labelLine={false}
            >
              {data.map((entry, index) => (
                <Cell fill={PIE_COLORS[index % PIE_COLORS.length]} key={`${entry[nameKey]}-${index}`} />
              ))}
            </Pie>
            <Tooltip formatter={tooltipFormatter} />
            <Legend />
          </PieChart>
        </ResponsiveContainer>
      ) : null}
    </div>
  );
}
