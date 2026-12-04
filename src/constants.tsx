import { FaHouse, FaPersonRunning, FaCalendarDays, FaTrophy, FaBolt, FaHeartPulse, FaCalendarCheck, FaBullseye, FaMountain, FaMedal, FaGaugeHigh, FaWind, FaClock, FaChartLine } from "react-icons/fa6";
import { GiRunningShoe } from "react-icons/gi";
import type { Tab } from "./types";

export const TAB_META: Record<string, { label: string; icon: React.ReactNode }> = {
  home:         { label: "Home",           icon: <FaHouse /> },
  runs:         { label: "History",        icon: <FaPersonRunning /> },
  yearly:       { label: "Mileage",        icon: <FaCalendarDays /> },
  load:         { label: "Load",           icon: <FaGaugeHigh /> },
  efficiency:   { label: "Efficiency",     icon: <FaWind /> },
  habits:       { label: "Habits",         icon: <FaClock /> },
  gear:         { label: "Gear",           icon: <GiRunningShoe /> },
  health:       { label: "Health",         icon: <FaHeartPulse /> },
  calendar:     { label: "Calendar",       icon: <FaCalendarCheck /> },
  competitions: { label: "Competitions",   icon: <FaTrophy /> },
  goals:        { label: "Goals",          icon: <FaBullseye /> },
  records:      { label: "Records",        icon: <FaBolt /> },
  performance:  { label: "Performance",    icon: <FaChartLine /> },
  utmb:         { label: "UTMB Index",     icon: <FaMountain /> },
};

/**
 * Navigation groups: five entries in the desktop top bar and the mobile bottom
 * bar. A group with several sections shows them as sub-tabs under the navbar;
 * clicking the group opens its first section. Every section keeps its own path.
 */
export interface NavGroup { id: string; label: string; icon: React.ReactNode; tabs: Tab[] }
export const NAV_GROUPS: NavGroup[] = [
  { id: "home",     label: "Home",     icon: <FaHouse />,          tabs: ["home"] },
  { id: "training", label: "Training", icon: <FaPersonRunning />,  tabs: ["runs", "calendar", "yearly", "load", "efficiency", "habits"] },
  { id: "results",  label: "Results",  icon: <FaMedal />,          tabs: ["records", "performance", "competitions", "goals", "utmb"] },
  { id: "health",   label: "Health",   icon: <FaHeartPulse />,     tabs: ["health"] },
  { id: "gear",     label: "Gear",     icon: <GiRunningShoe />,    tabs: ["gear"] },
];

export function groupForTab(tab: Tab): NavGroup {
  return NAV_GROUPS.find((g) => g.tabs.includes(tab)) ?? NAV_GROUPS[0];
}

/** Home carousel illustrations; transparent WebP so they sit on the page colour in both themes. */
export const LOGOS = ["/img/logo.webp", "/img/logo-2.webp", "/img/logo-3.webp", "/img/logo-4.webp"];
export const LOGOS_DARK = ["/img/logo-dark.webp", "/img/logo-2-dark.webp", "/img/logo-3-dark.webp", "/img/logo-4-dark.webp"];

export const NAV_LOGO = "/img/sneaker.webp";
export const NAV_LOGO_DARK = "/img/sneaker-dark.webp";

/** Heart-rate zone labels/colours with fallback bounds (`max` exclusive). The
 *  API's zones replace the bounds — and, for your own zones, the names
 *  (`resolvedHrZones`, api/_zones.py); the defaults must match DEFAULT_BOUNDS there. */
export const HR_ZONES = [
  { label: "Z1 Recovery",  max: 130, color: "var(--hr-z1)" },
  { label: "Z2 Aerobic",   max: 148, color: "var(--hr-z2)" },
  { label: "Z3 Tempo",     max: 162, color: "var(--hr-z3)" },
  { label: "Z4 Threshold", max: 174, color: "var(--hr-z4)" },
  { label: "Z5 Max",       max: Infinity, color: "var(--hr-z5)" },
];
