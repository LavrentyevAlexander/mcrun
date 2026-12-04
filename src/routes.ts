import type { Tab } from "./types";

/**
 * Path-based routes (middleware.ts can't see a #hash, so every section has a
 * real path it can gate). vercel.json rewrites these paths to index.html.
 */
export const TABS: Tab[] = [
  "home", "runs", "yearly", "load", "efficiency", "habits", "gear", "health", "calendar",
  "competitions", "goals", "records", "performance", "utmb",
];

export const LOGIN_PATH = "/login";

export function pathForTab(tab: Tab): string {
  return tab === "home" ? "/" : `/${tab}`;
}

export function tabFromPath(pathname: string): Tab {
  const seg = pathname.replace(/\/+$/, "").slice(1) as Tab;
  return TABS.includes(seg) ? seg : "home";
}

/** Old links used #runs etc.; map them onto the matching path. */
export function legacyHashPath(hash: string): string | null {
  const tab = hash.replace(/^#/, "") as Tab;
  return TABS.includes(tab) ? pathForTab(tab) : null;
}

/** Same-site relative destinations only (mirrors safeNext in server/auth.ts). */
export function safeNextPath(next: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/api/") ? next : "/";
}

export function loginUrl(next: string): string {
  return `${LOGIN_PATH}?next=${encodeURIComponent(next)}`;
}
