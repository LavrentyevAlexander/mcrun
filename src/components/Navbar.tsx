import { FaArrowsRotate, FaBars, FaRightFromBracket, FaSun, FaMoon, FaUser } from "react-icons/fa6";
import type { Session, Tab } from "../types";
import { TAB_META, ALL_TABS } from "../constants";
import { NAV_LOGO, NAV_LOGO_DARK } from "../constants";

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
  onLogout: () => void;
  syncLabel: (src: "strava" | "garmin") => string;
  onLogoClick: () => void;
  onMenuOpen: () => void;
}

/**
 * Signed-in navigation. Desktop: every section in the top bar; the burger
 * holds only the theme switch and sync. Mobile: the hamburger opens the Drawer
 * (unchanged). Rendered only with a session — signed out there is no menu.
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
  onLogout,
  syncLabel,
  onLogoClick,
  onMenuOpen,
}: NavbarProps) {
  return (
    <>
      <nav className="navbar">
        <img src={theme === "dark" ? NAV_LOGO_DARK : NAV_LOGO} alt="McRun" className="logo logo--link" onClick={onLogoClick} />
        <div className="nav-tabs">
          {ALL_TABS.map((tab) => (
            <button
              key={tab}
              className={`nav-tab${activeTab === tab ? " active" : ""}`}
              onClick={() => onTabClick(tab)}
              title={TAB_META[tab].label}
            >
              {TAB_META[tab].icon}
              {TAB_META[tab].label}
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
            </div>
          )}
        </div>

        <button className="hamburger" onClick={onMenuOpen} aria-label="Open menu">
          <span /><span /><span />
        </button>
      </nav>

      {settingsOpen && <div className="profile-overlay" onClick={onSettingsToggle} />}
    </>
  );
}
