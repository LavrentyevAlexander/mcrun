import { FaHouse, FaPersonRunning, FaCalendarDays, FaTrophy, FaBolt, FaHeartPulse, FaCalendarCheck, FaBullseye, FaMountain } from "react-icons/fa6";
import { GiRunningShoe } from "react-icons/gi";
import type { Tab } from "./types";

export const TAB_META: Record<string, { label: string; icon: React.ReactNode }> = {
  home:         { label: "Home",           icon: <FaHouse /> },
  runs:         { label: "Run History",    icon: <FaPersonRunning /> },
  yearly:       { label: "Mileage",        icon: <FaCalendarDays /> },
  gear:         { label: "Gear",           icon: <GiRunningShoe /> },
  health:       { label: "Health",         icon: <FaHeartPulse /> },
  calendar:     { label: "Calendar",       icon: <FaCalendarCheck /> },
  competitions: { label: "Competitions",   icon: <FaTrophy /> },
  goals:        { label: "Goals",          icon: <FaBullseye /> },
  records:      { label: "Records",        icon: <FaBolt /> },
  utmb:         { label: "UTMB Index",     icon: <FaMountain /> },
};

/** Mobile drawer's section list (the rest sit below the sync buttons there). */
export const NAV_TABS: Tab[] = ["home", "runs", "yearly", "gear", "calendar", "records"];
/** Desktop top bar: every section. */
export const ALL_TABS: Tab[] = ["home", "runs", "yearly", "gear", "calendar", "records", "health", "competitions", "goals", "utmb"];

export const LOGOS = ["/logo.png", "/logo-2.png", "/logo-3.jpg", "/logo-4.png"];
export const LOGOS_DARK = ["/logo_black.jpeg", "/logo-2_black.jpeg", "/logo-3_black.jpeg", "/logo-4_black.jpeg"];

export const NAV_LOGO = "/sneaker.png";
export const NAV_LOGO_DARK = "/sneaker_black.jpeg";

/** Heart-rate zone labels/colours with fallback bounds (`max` exclusive). The
 *  Runs tab replaces the bounds with Garmin's (see api/_zones.py); the defaults
 *  must match DEFAULT_BOUNDS there. */
export const HR_ZONES = [
  { label: "Z1 Recovery",  max: 130, color: "#64b5f6" },
  { label: "Z2 Aerobic",   max: 148, color: "#81c784" },
  { label: "Z3 Tempo",     max: 162, color: "#ffb74d" },
  { label: "Z4 Threshold", max: 174, color: "#ef6c00" },
  { label: "Z5 Max",       max: Infinity, color: "#c62828" },
];
