import { FaArrowsRotate, FaBars, FaClockRotateLeft, FaRightFromBracket, FaSun, FaMoon, FaUser } from "react-icons/fa6";
import type { Session, Tab } from "../types";
import { TAB_META, NAV_GROUPS, NAV_LOGO, NAV_LOGO_DARK, groupForTab } from "../constants";

interface NavbarProps {
  activeTab: Tab;
  session: Session;
  settingsOpen: boolean;
  syncLoading: Record<string, boolean>;
  syncError: string;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onTabClick: (tab: Tab) => void;
  onSettingsToggle: () => void;
  onSync: (source: "strava" | "garmin") => void;
  onFullResync: () => void;
  onLogout: () => void;
  syncLabel: (src: "strava" | "garmin") => string;
  onLogoClick: () => void;
  onMenuOpen: () => void;
}

/**
 * Signed-in navigation. Desktop: the five section groups in the top bar; the
 * burger holds only the theme switch and sync. Phones/tablets: the same groups
 * in a bottom bar, the hamburger opens the Drawer (theme, sync, sign out).
 * A group with several sections shows them as sub-tabs under the bar.
 * Rendered only with a session — signed out there is no menu.
 */
export default function Navbar({
  activeTab,
  session,
  settingsOpen,
  syncLoading,
  syncError,
  theme,
  onToggleTheme,
  onTabClick,
  onSettingsToggle,
  onSync,
  onFullResync,
  onLogout,
  syncLabel,
  onLogoClick,
  onMenuOpen,
}: NavbarProps) {
  const group = groupForTab(activeTab);

  return (
    <>
      <nav className="navbar">
        <button type="button" className="logo logo--link" onClick={onLogoClick} aria-label="McRun — Home">
          <img src={theme === "dark" ? NAV_LOGO_DARK : NAV_LOGO} alt="" width={36} height={36} />
        </button>
        <div className="nav-tabs">
          {NAV_GROUPS.map((g) => (
            <button
              key={g.id}
              className={`nav-tab${group.id === g.id ? " active" : ""}`}
              onClick={() => onTabClick(g.tabs[0])}
              aria-current={group.id === g.id ? "page" : undefined}
            >
              {g.icon}
              {g.label}
            </button>
          ))}
        </div>

        {/* Desktop: account + settings burger */}
        <div className="profile-wrap">
          {session.picture
            ? <img src={session.picture} className="profile-avatar nav-avatar" alt="" title={session.name ?? undefined} referrerPolicy="no-referrer" />
            : <FaUser className="nav-avatar nav-avatar--icon" title={session.name ?? undefined} />}
          <button className="nav-signout" onClick={onLogout} aria-label="Sign out" title="Sign out">
            <FaRightFromBracket />
          </button>
          <button
            className={`profile-btn${settingsOpen ? " active" : ""}`}
            onClick={onSettingsToggle}
            aria-label="Settings"
            aria-expanded={settingsOpen}
          >
            <FaBars />
          </button>
          {settingsOpen && (
            <div className="profile-dropdown">
              <button
                type="button"
                className="profile-action theme-row"
                role="switch"
                aria-checked={theme === "dark"}
                aria-label="Dark mode"
                onClick={onToggleTheme}
              >
                {theme === "dark" ? <FaMoon /> : <FaSun />}
                <span>Dark mode</span>
                <span className={`theme-switch${theme === "dark" ? " on" : ""}`} aria-hidden="true">
                  <span className="theme-switch-knob" />
                </span>
              </button>
              <div className="profile-divider" />
              {syncError && <p className="profile-error">{syncError}</p>}
              {(["strava", "garmin"] as const).map((src) => (
                <button key={src} className="profile-action" disabled={syncLoading[src]}
                  onClick={() => onSync(src)}>
                  <FaArrowsRotate className={syncLoading[src] ? "spin" : ""} />
                  <span>{syncLabel(src)}</span>
                </button>
              ))}
              <button className="profile-action" disabled={syncLoading["strava"] || syncLoading["strava_full"]}
                onClick={onFullResync}
                title="Re-read all Strava runs: picks up renamed runs and changed shoes, drops runs deleted in Strava">
                <FaClockRotateLeft className={syncLoading["strava_full"] ? "spin" : ""} />
                <span>{syncLoading["strava_full"] ? "Resyncing all runs…" : "Full Strava resync"}</span>
              </button>
            </div>
          )}
        </div>

        <button className="hamburger" onClick={onMenuOpen} aria-label="Open menu">
          <span /><span /><span />
        </button>
      </nav>

      {group.tabs.length > 1 && (
        <div className="subnav" role="tablist" aria-label={group.label}>
          {group.tabs.map((tab) => (
            <button
              key={tab}
              role="tab"
              aria-selected={activeTab === tab}
              className={`subnav-tab${activeTab === tab ? " active" : ""}`}
              onClick={() => onTabClick(tab)}
            >
              {TAB_META[tab].icon}
              {TAB_META[tab].label}
            </button>
          ))}
        </div>
      )}

      <nav className="bottom-nav" aria-label="Sections">
        {NAV_GROUPS.map((g) => (
          <button
            key={g.id}
            className={`bottom-nav-item${group.id === g.id ? " active" : ""}`}
            onClick={() => onTabClick(g.tabs[0])}
            aria-current={group.id === g.id ? "page" : undefined}
          >
            {g.icon}
            <span>{g.label}</span>
          </button>
        ))}
      </nav>

      {settingsOpen && <div className="profile-overlay" onClick={onSettingsToggle} />}
    </>
  );
}
