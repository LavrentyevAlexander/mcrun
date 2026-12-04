import { FaArrowsRotate, FaClockRotateLeft, FaRightFromBracket, FaSun, FaMoon } from "react-icons/fa6";

interface DrawerProps {
  open: boolean;
  syncLoading: Record<string, boolean>;
  syncError: string;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onClose: () => void;
  onSync: (source: "strava" | "garmin") => void;
  onFullResync: () => void;
  onLogout: () => void;
  syncLabel: (src: "strava" | "garmin") => string;
}

/** Phone/tablet settings sheet: theme, sync and sign out. Sections live in the bottom bar. */
export default function Drawer({
  open,
  syncLoading,
  syncError,
  theme,
  onToggleTheme,
  onClose,
  onSync,
  onFullResync,
  onLogout,
  syncLabel,
}: DrawerProps) {
  if (!open) return null;

  return (
    <div className="drawer-overlay" onClick={onClose}>
      <div className="drawer" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="drawer-item theme-row"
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

        <div className="drawer-divider" />

        {syncError && <p className="profile-error drawer-error">{syncError}</p>}
        {(["strava", "garmin"] as const).map((src) => (
          <button key={src} className="drawer-item" disabled={syncLoading[src]}
            onClick={() => onSync(src)}>
            <FaArrowsRotate className={syncLoading[src] ? "spin" : ""} />
            {syncLabel(src)}
          </button>
        ))}
        <button className="drawer-item" disabled={syncLoading["strava"] || syncLoading["strava_full"]}
          onClick={onFullResync}
          title="Re-read all Strava runs: picks up renamed runs and changed shoes, drops runs deleted in Strava">
          <FaClockRotateLeft className={syncLoading["strava_full"] ? "spin" : ""} />
          <span>{syncLoading["strava_full"] ? "Resyncing all runs…" : "Full Strava resync"}</span>
        </button>

        <div className="drawer-divider" />

        <button className="drawer-item drawer-signout" onClick={() => { onLogout(); onClose(); }}>
          <FaRightFromBracket />Sign out
        </button>
      </div>
    </div>
  );
}
