import { useState, useEffect, useRef } from "react";
import { googleLogout } from "@react-oauth/google";
import "./App.css";
import type { AthleteZonesInput, CalendarData, DailyHealth, GarminMetrics, RecordProgression, GarminRecord, Competition, Goal, GoalStatus, Session, StatsResponse, Tab, UtmbStats } from "./types";
import { localDateStr, friendlyError, weekStart } from "./utils";
import { LOGIN_PATH, legacyHashPath, loginUrl, pathForTab, safeNextPath, tabFromPath } from "./routes";

import HomeTab from "./components/tabs/HomeTab";
import RecordsTab from "./components/tabs/RecordsTab";
import HealthTab, { HEALTH_HISTORY_DAYS } from "./components/tabs/HealthTab";
import CalendarTab from "./components/tabs/CalendarTab";
import YearlyTab from "./components/tabs/YearlyTab";
import RunsTab from "./components/tabs/RunsTab";
import GearTab from "./components/tabs/GearTab";
import CompetitionsTab from "./components/tabs/CompetitionsTab";
import GoalsTab from "./components/tabs/GoalsTab";
import UtmbTab from "./components/tabs/UtmbTab";
import LoadTab from "./components/tabs/LoadTab";
import EfficiencyTab from "./components/tabs/EfficiencyTab";
import HabitsTab from "./components/tabs/HabitsTab";
import PerformanceTab from "./components/tabs/PerformanceTab";
import Drawer from "./components/Drawer";
import Navbar from "./components/Navbar";
import LoginPage from "./components/LoginPage";

// Old #section links → the matching path, before the first render reads the URL.
{
  const legacy = legacyHashPath(window.location.hash);
  if (legacy) window.history.replaceState(null, "", legacy);
}

export default function App() {
  const [activeTab, setActiveTab] = useState<Tab>(() => tabFromPath(window.location.pathname));
  const [onLoginPage, setOnLoginPage] = useState(() => window.location.pathname === LOGIN_PATH);
  const [menuOpen, setMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Auth: the session lives in an HttpOnly cookie, so ask the server who we are.
  // Nothing with data is fetched or rendered until this says we're signed in.
  const [session, setSession] = useState<Session | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">(
    () => (document.documentElement.dataset.theme === "dark" ? "dark" : "light")
  );

  // Garmin fitness metrics (home page)
  const [garminMetrics, setGarminMetrics] = useState<GarminMetrics | null>(null);

  // Sleep / recovery history (Health tab charts)
  const [dailyHealth, setDailyHealth] = useState<DailyHealth[] | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState("");

  // UTMB Index
  const [utmbStats, setUtmbStats] = useState<UtmbStats | null>(null);

  // All-time data: Gear + Yearly + Home stats
  const [allTimeData, setAllTimeData] = useState<StatsResponse | null>(null);
  const [allTimeLoading, setAllTimeLoading] = useState(false);
  const [allTimeError, setAllTimeError] = useState("");

  // Runs data: date-filtered
  const [runsData, setRunsData] = useState<StatsResponse | null>(null);
  const [runsLoading, setRunsLoading] = useState(false);
  const [runsError, setRunsError] = useState("");

  // Records
  const [records, setRecords] = useState<GarminRecord[] | null>(null);
  const [recordProgression, setRecordProgression] = useState<RecordProgression[] | null>(null);
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [recordsError, setRecordsError] = useState("");

  // Sync
  const [syncStatus, setSyncStatus] = useState<Record<string, { status: string; records_synced: number | null; finished_at: string | null }>>({});
  const [syncLoading, setSyncLoading] = useState<Record<string, boolean>>({});
  const [syncError, setSyncError] = useState("");

  // Competitions
  const [competitions, setCompetitions] = useState<Competition[] | null>(null);
  const [competitionsLoading, setCompetitionsLoading] = useState(false);
  const [addLoading, setAddLoading] = useState(false);
  const [addError, setAddError] = useState("");

  // Goals
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [goalsLoading, setGoalsLoading] = useState(false);
  const [goalsError, setGoalsError] = useState("");
  const [goalsAddLoading, setGoalsAddLoading] = useState(false);

  // Calendar
  const [calendarData, setCalendarData] = useState<CalendarData | null>(null);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [calendarError, setCalendarError] = useState("");

  const [gearError, setGearError] = useState("");

  // Track which tabs have been initialized to avoid redundant fetches
  const initializedTabs = useRef<Set<Tab>>(new Set());

  // Mirror the theme choice onto <html> so CSS tokens switch.
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // Follow the OS theme until the user picks one explicitly.
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => {
      try { if (localStorage.getItem("theme")) return; } catch { /* ignore */ }
      setTheme(e.matches ? "dark" : "light");
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  function toggleTheme() {
    setTheme((t) => {
      const next = t === "dark" ? "light" : "dark";
      try { localStorage.setItem("theme", next); } catch { /* ignore */ }
      return next;
    });
  }

  // Browser back/forward between sections.
  useEffect(() => {
    const onPopState = () => {
      setOnLoginPage(window.location.pathname === LOGIN_PATH);
      const tab = tabFromPath(window.location.pathname);
      setActiveTab(tab);
      if (session) initTab(tab);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [session]);

  // Who am I? (public endpoint; answers {authenticated:false} without a session)
  useEffect(() => {
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => r.json())
      .then((me) => {
        if (me.authenticated) setSession({ name: me.name ?? null, picture: me.picture ?? null, via: me.via });
      })
      .catch(() => { /* treated as signed out */ })
      .finally(() => setAuthChecked(true));
  }, []);

  // Signed in: load the always-needed data and the initial section.
  // Signed out on a gated section (e.g. after the session expired): go sign in.
  useEffect(() => {
    if (!authChecked || onLoginPage) return;
    if (!session) {
      if (activeTab !== "home") window.location.replace(loginUrl(window.location.pathname));
      return;
    }
    fetchSyncStatus();
    fetchAllTime();
    // Home summary shows today's planned workout, so load the calendar up front.
    initTab("calendar");
    fetchGarminMetrics();
    fetchUtmbStats();
    initTab(activeTab);
  }, [authChecked, session]);

  async function handleCredential(credential: string) {
    setLoginLoading(true);
    setLoginError("");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential }),
      });
      if (!res.ok) throw new Error(res.status === 401 ? "This Google account has no access." : `HTTP ${res.status}`);
      // Full load so every section starts from a clean, signed-in state.
      window.location.assign(safeNextPath(new URLSearchParams(window.location.search).get("next")));
    } catch (e: unknown) {
      setLoginError(e instanceof Error ? friendlyError(e.message) : "Sign-in failed");
      setLoginLoading(false);
    }
  }

  async function fetchGarminMetrics() {
    try {
      const res = await fetch("/api/garmin_metrics");
      if (res.ok) {
        const json = await res.json();
        if (json) setGarminMetrics(json);
      }
    } catch {
      // non-critical
    }
  }

  async function fetchHealthHistory() {
    setHealthLoading(true);
    setHealthError("");
    try {
      const res = await fetch(`/api/garmin_metrics?days=${HEALTH_HISTORY_DAYS}`);
      if (handle401(res)) return;
      const json = await res.json();
      if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
      setDailyHealth(json.daily);
    } catch (e: unknown) {
      setHealthError(e instanceof Error ? friendlyError(e.message) : "Unknown error");
    } finally {
      setHealthLoading(false);
    }
  }

  async function fetchUtmbStats() {
    try {
      const res = await fetch("/api/utmb");
      if (res.ok) {
        const json = await res.json();
        if (json) setUtmbStats(json);
      }
    } catch {
      // non-critical
    }
  }

  async function fetchSyncStatus() {
    try {
      const res = await fetch("/api/sync_status");
      if (res.ok) setSyncStatus(await res.json());
    } catch {
      // non-critical
    }
  }

  /** `full` (Strava only): re-read the whole history so edits to older runs —
   *  name, shoes — arrive, and runs deleted in Strava disappear. */
  async function triggerSync(source: "strava" | "garmin", full = false) {
    const key = full ? "strava_full" : source;
    setSyncLoading((s) => ({ ...s, [key]: true }));
    setSyncError("");
    try {
      const res = await fetch(`/api/sync_${source}${full ? "?full=1" : ""}`, { method: "POST" });
      let json: { error?: string; synced?: number } = {};
      try { json = await res.json(); } catch { /* non-JSON response */ }
      if (handle401(res)) return;
      if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
      await fetchSyncStatus();
      // Refresh data after sync
      fetchAllTime();
      if (source === "strava") {
        setRunsData(null);
        if (activeTab === "runs" || activeTab === "efficiency" || activeTab === "performance") fetchRuns();
      }
      if (source === "garmin") { setRecords(null); fetchGarminMetrics(); fetchHealthHistory(); }
    } catch (e: unknown) {
      setSyncError(e instanceof Error ? friendlyError(e.message) : "Sync failed");
    } finally {
      setSyncLoading((s) => ({ ...s, [key]: false }));
    }
  }

  async function fetchAllTime() {
    if (allTimeLoading) return;
    setAllTimeLoading(true);
    setAllTimeError("");
    try {
      const res = await fetch("/api/stats?after_date=1970-01-01");
      const json: StatsResponse = await res.json();
      if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
      setAllTimeData(json);
    } catch (e: unknown) {
      setAllTimeError(e instanceof Error ? friendlyError(e.message) : "Unknown error");
    } finally {
      setAllTimeLoading(false);
    }
  }

  async function fetchRuns() {
    setRunsLoading(true);
    setRunsError("");
    setRunsData(null);
    try {
      // The whole history: the table pages through it, summaries pick a period,
      // and the effort colours need each run's previous 28 days.
      const res = await fetch("/api/stats?after_date=1970-01-01&hr=1");
      const json: StatsResponse = await res.json();
      if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
      setRunsData(json);
    } catch (e: unknown) {
      setRunsError(e instanceof Error ? friendlyError(e.message) : "Unknown error");
    } finally {
      setRunsLoading(false);
    }
  }

  /** Saves the athlete's own training zones, then reloads the runs (zones arrive with ?hr=1). */
  async function saveZones(input: AthleteZonesInput): Promise<string | null> {
    try {
      const res = await fetch("/api/garmin_metrics?zones=1", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      if (handle401(res)) return null;
      const json = await res.json();
      if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
      fetchRuns();
      return null;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Unknown error";
      if (isAuthMsg(msg)) { handleAuthExpired(); return null; }
      return friendlyError(msg);
    }
  }

  async function fetchCalendarEvents() {
    setCalendarLoading(true);
    setCalendarError("");
    try {
      // From last week's Monday (for the adherence summary) to two weeks ahead.
      const from = new Date(weekStart(new Date()) + "T00:00:00");
      from.setDate(from.getDate() - 7);
      const to = new Date();
      to.setDate(to.getDate() + 13);
      const res = await fetch(`/api/garmin_calendar?from=${localDateStr(from)}&to=${localDateStr(to)}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setCalendarData(json);
    } catch (e) {
      setCalendarError(e instanceof Error ? friendlyError(e.message) : "Unknown error");
      setCalendarData(null);
    } finally {
      setCalendarLoading(false);
    }
  }

  async function fetchRecords() {
    setRecordsLoading(true);
    setRecordsError("");
    try {
      const res = await fetch("/api/records?progression=1");
      const json = await res.json();
      if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
      setRecords(json.records);
      setRecordProgression(json.progression);
    } catch (e: unknown) {
      setRecordsError(e instanceof Error ? friendlyError(e.message) : "Unknown error");
    } finally {
      setRecordsLoading(false);
    }
  }

  async function handleLogout() {
    try { await fetch("/api/auth/logout", { method: "POST" }); } catch { /* cookie expires anyway */ }
    googleLogout();
    window.location.assign("/");
  }

  function isAuthMsg(msg: string): boolean {
    const m = friendlyError(msg);
    return m === "Session expired. Please sign in again." || m === "Access denied.";
  }

  /** The session cookie expired or was rejected → sign in again, then come back here. */
  function handleAuthExpired() {
    window.location.assign(loginUrl(window.location.pathname));
  }

  function handle401(res: Response): boolean {
    if (res.status === 401) {
      handleAuthExpired();
      return true;
    }
    return false;
  }

  async function fetchCompetitions() {
    setCompetitionsLoading(true);
    try {
      const res = await fetch("/api/competitions");
      const json = await res.json();
      if (handle401(res)) return;
      if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
      setCompetitions(json);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Unknown error";
      if (isAuthMsg(msg)) { handleAuthExpired(); return; }
      setAddError(friendlyError(msg));
    } finally {
      setCompetitionsLoading(false);
    }
  }

  async function addCompetition(data: { competition: string; location: string; date: string; distance: string; time: string; rank: string; link: string }) {
    setAddLoading(true);
    setAddError("");
    try {
      const res = await fetch("/api/competitions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const json = await res.json();
      if (handle401(res)) return;
      if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
      setCompetitions((prev) => [...(prev ?? []), json].sort((a, b) => a.date.localeCompare(b.date)));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Unknown error";
      if (isAuthMsg(msg)) { handleAuthExpired(); return; }
      setAddError(friendlyError(msg));
    } finally {
      setAddLoading(false);
    }
  }

  async function saveEdit(id: number, data: { competition: string; location: string; date: string; distance: string; time: string; rank: string; link: string }) {
    setAddError("");
    try {
      const res = await fetch("/api/competitions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...data }),
      });
      const json = await res.json();
      if (handle401(res)) return;
      if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
      setCompetitions((prev) => prev?.map((c) => c.id === id ? json : c).sort((a, b) => a.date.localeCompare(b.date)) ?? null);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Unknown error";
      if (isAuthMsg(msg)) { handleAuthExpired(); return; }
      setAddError(friendlyError(msg));
    }
  }

  async function saveGearEdit(id: number, name: string, limit_km: string, image_url: string) {
    setGearError("");
    try {
      const res = await fetch("/api/gear", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          name: name || undefined,
          limit_km: limit_km ? Number(limit_km) : null,
          image_url: image_url || null,
        }),
      });
      const json = await res.json();
      if (handle401(res)) return;
      if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
      fetchAllTime();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Unknown error";
      if (isAuthMsg(msg)) { handleAuthExpired(); return; }
      setGearError(friendlyError(msg));
    }
  }

  async function addGear(name: string, limit_km: string, image_url: string) {
    setGearError("");
    try {
      const res = await fetch("/api/gear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          limit_km: limit_km ? Number(limit_km) : null,
          image_url: image_url || null,
        }),
      });
      const json = await res.json();
      if (handle401(res)) return;
      if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
      fetchAllTime();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Unknown error";
      if (isAuthMsg(msg)) { handleAuthExpired(); return; }
      setGearError(friendlyError(msg));
    }
  }

  async function fetchGoals() {
    setGoalsLoading(true);
    setGoalsError("");
    try {
      const res = await fetch("/api/goals");
      const json = await res.json();
      if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
      setGoals(json);
    } catch (e: unknown) {
      setGoalsError(e instanceof Error ? friendlyError(e.message) : "Unknown error");
    } finally {
      setGoalsLoading(false);
    }
  }

  async function addGoal(data: { year: string; description: string; status: GoalStatus; result: string }) {
    setGoalsAddLoading(true);
    setGoalsError("");
    try {
      const res = await fetch("/api/goals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          year: Number(data.year),
          description: data.description,
          status: data.status,
          result: data.result || null,
        }),
      });
      const json = await res.json();
      if (handle401(res)) return;
      if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
      setGoals((prev) => {
        const updated = [...(prev ?? []), json as Goal];
        return updated.sort((a, b) => b.year - a.year || a.sort_order - b.sort_order);
      });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Unknown error";
      if (isAuthMsg(msg)) { handleAuthExpired(); return; }
      setGoalsError(friendlyError(msg));
    } finally {
      setGoalsAddLoading(false);
    }
  }

  async function saveGoalEdit(id: number, data: { description: string; status: GoalStatus; result: string }) {
    setGoalsError("");
    try {
      const res = await fetch("/api/goals", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...data }),
      });
      const json = await res.json();
      if (handle401(res)) return;
      if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
      setGoals((prev) => prev?.map((g) => g.id === id ? (json as Goal) : g) ?? null);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Unknown error";
      if (isAuthMsg(msg)) { handleAuthExpired(); return; }
      setGoalsError(friendlyError(msg));
    }
  }

  // Fetch tab-specific data the first time a tab is opened
  function initTab(tab: Tab) {
    if (initializedTabs.current.has(tab)) return;
    initializedTabs.current.add(tab);

    // History, Efficiency and Performance share the full history with HR data.
    if ((tab === "runs" || tab === "efficiency" || tab === "performance") && !runsData && !runsLoading) fetchRuns();
    if (tab === "records") fetchRecords();
    if (tab === "goals") fetchGoals();
    if (tab === "calendar") fetchCalendarEvents();
    if (tab === "competitions") fetchCompetitions();
    // Race dates keep races out of the efficiency / temperature analysis.
    if ((tab === "efficiency" || tab === "habits") && !competitions && !competitionsLoading) fetchCompetitions();
    if (tab === "health") {
      fetchHealthHistory();
      // Race dates mark hard days on the recovery chart.
      if (!competitions && !competitionsLoading) fetchCompetitions();
    }
  }

  function goTab(tab: Tab) {
    const path = pathForTab(tab);
    if (window.location.pathname !== path) window.history.pushState(null, "", path);
    setActiveTab(tab);
    initTab(tab);
  }

  function syncLabel(src: "strava" | "garmin") {
    const s = syncStatus[src];
    if (syncLoading[src]) return "Syncing…";
    if (!s) return `Sync ${src.charAt(0).toUpperCase() + src.slice(1)}`;
    if (s.status === "error") return `Sync ${src.charAt(0).toUpperCase() + src.slice(1)} — Error`;
    const ago = s.finished_at ? new Date(s.finished_at).toLocaleString() : "";
    return `Sync ${src.charAt(0).toUpperCase() + src.slice(1)}${ago ? ` · ${ago}` : ""}`;
  }

  if (onLoginPage) {
    return (
      <div className="container">
        <LoginPage theme={theme} error={loginError} loading={loginLoading} onCredential={handleCredential} />
      </div>
    );
  }

  // Signed out (or not known yet): the data-free home only — no menu, no links.
  if (!session) {
    return (
      <div className="container">
        <div className="tab-content">
          {/* Other sections wait for the auth check (middleware already redirected signed-out loads). */}
          {activeTab === "home" && (
            <HomeTab theme={theme} signedIn={false} allTimeData={null} calendarEvents={null} />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell has-bottom-nav">
      <Navbar
        activeTab={activeTab}
        session={session}
        settingsOpen={settingsOpen}
        syncLoading={syncLoading}
        syncError={syncError}
        theme={theme}
        onToggleTheme={toggleTheme}
        onTabClick={goTab}
        onSettingsToggle={() => setSettingsOpen((o) => !o)}
        onSync={triggerSync}
        onFullResync={() => triggerSync("strava", true)}
        onLogout={handleLogout}
        syncLabel={syncLabel}
        onLogoClick={() => goTab("home")}
        onMenuOpen={() => setMenuOpen(true)}
      />

      <Drawer
        open={menuOpen}
        syncLoading={syncLoading}
        syncError={syncError}
        theme={theme}
        onToggleTheme={toggleTheme}
        onClose={() => setMenuOpen(false)}
        onSync={triggerSync}
        onFullResync={() => triggerSync("strava", true)}
        onLogout={handleLogout}
        syncLabel={syncLabel}
      />

      <div className="container">
        <div className="tab-content" key={activeTab}>

          {/* ── HOME ── */}
          {activeTab === "home" && (
            <HomeTab theme={theme} signedIn allTimeData={allTimeData} calendarEvents={calendarData?.planned ?? null} />
          )}

          {/* ── HEALTH ── */}
          {activeTab === "health" && (
            <HealthTab
              garminMetrics={garminMetrics}
              dailyHealth={dailyHealth}
              healthLoading={healthLoading}
              healthError={healthError}
              allTimeData={allTimeData}
              competitions={competitions}
            />
          )}

          {/* ── GEAR ── */}
          {activeTab === "gear" && (
            <GearTab
              allTimeData={allTimeData}
              competitions={competitions}
              allTimeLoading={allTimeLoading}
              allTimeError={allTimeError}
              canEdit={session.via === "session"}
              gearError={gearError}
              onSaveGearEdit={saveGearEdit}
              onAddGear={addGear}
            />
          )}

          {/* ── RUNS ── */}
          {activeTab === "runs" && (
            <RunsTab runsData={runsData} runsLoading={runsLoading} runsError={runsError} />
          )}

          {/* ── YEARLY ── */}
          {activeTab === "yearly" && (
            <YearlyTab allTimeData={allTimeData} allTimeLoading={allTimeLoading} allTimeError={allTimeError} />
          )}

          {/* ── LOAD / EFFICIENCY / HABITS / PERFORMANCE ── */}
          {activeTab === "load" && (
            <LoadTab allTimeData={allTimeData} allTimeLoading={allTimeLoading} allTimeError={allTimeError} />
          )}
          {activeTab === "efficiency" && (
            <EfficiencyTab runsData={runsData} runsLoading={runsLoading} runsError={runsError} competitions={competitions} onSaveZones={saveZones} />
          )}
          {activeTab === "habits" && (
            <HabitsTab allTimeData={allTimeData} allTimeLoading={allTimeLoading} allTimeError={allTimeError} competitions={competitions} />
          )}
          {activeTab === "performance" && (
            <PerformanceTab runsData={runsData} runsLoading={runsLoading} runsError={runsError} garminMetrics={garminMetrics} />
          )}

          {/* ── RECORDS ── */}
          {activeTab === "records" && (
            <RecordsTab records={records} progression={recordProgression} recordsLoading={recordsLoading} recordsError={recordsError} />
          )}

          {/* ── COMPETITIONS ── */}
          {activeTab === "competitions" && (
            <CompetitionsTab
              competitions={competitions}
              competitionsLoading={competitionsLoading}
              addError={addError}
              addLoading={addLoading}
              onAddCompetition={addCompetition}
              onSaveEdit={saveEdit}
            />
          )}

          {/* ── GOALS ── */}
          {activeTab === "goals" && (
            <GoalsTab
              goals={goals}
              goalsLoading={goalsLoading}
              goalsError={goalsError}
              canEdit={session.via === "session"}
              goalsAddLoading={goalsAddLoading}
              onAddGoal={addGoal}
              onSaveGoalEdit={saveGoalEdit}
            />
          )}

          {/* ── CALENDAR ── */}
          {activeTab === "calendar" && (
            <CalendarTab calendarData={calendarData} calendarLoading={calendarLoading} calendarError={calendarError} />
          )}

          {/* ── UTMB ── */}
          {activeTab === "utmb" && (
            <UtmbTab
              utmbStats={utmbStats}
            />
          )}

        </div>
      </div>

      <footer className="site-footer">
        &copy; 2026 McWay.
      </footer>
    </div>
  );
}
