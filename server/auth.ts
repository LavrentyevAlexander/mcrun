/**
 * Site-wide access control, shared by middleware.ts (the central gate) and its tests.
 *
 * Who gets in:
 *  - a signed session cookie (set by POST /api/auth/login after a Google sign-in);
 *  - `Authorization: Bearer <READONLY_TOKEN>` — the read-only service token, GET/HEAD only.
 *
 * What stays open: "/" (the app renders a data-free home when signed out),
 * "/login", "/api/auth/*", "/api/cron_sync" (checks CRON_SECRET itself) and
 * static files (excluded by the middleware matcher).
 *
 * The cookie is `<b64url(json payload)>.<b64url(HMAC-SHA256(SESSION_SECRET, payload part))>`;
 * api/_db.py verifies the same format so write endpoints check it too.
 */

export const SESSION_COOKIE = "mcrun_session";
export const SESSION_TTL_SEC = 30 * 24 * 3600;

export interface SessionPayload {
  email: string;
  name?: string;
  picture?: string;
  /** Unix seconds. */
  exp: number;
}

export interface AuthEnv {
  SESSION_SECRET?: string;
  READONLY_TOKEN?: string;
  GOOGLE_CLIENT_ID?: string;
  ALLOWED_EMAIL?: string;
}

// ── base64url / HMAC ────────────────────────────────────────────────────

const enc = new TextEncoder();

export function b64url(bytes: Uint8Array | string): string {
  const b = typeof bytes === "string" ? enc.encode(bytes) : bytes;
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(s: string): Uint8Array<ArrayBuffer> {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function safeStringEqual(a: string, b: string): boolean {
  return timingSafeEqual(enc.encode(a), enc.encode(b));
}

// ── session cookie ──────────────────────────────────────────────────────

export async function signSession(payload: SessionPayload, secret: string): Promise<string> {
  const body = b64url(JSON.stringify(payload));
  return `${body}.${b64url(await hmac(secret, body))}`;
}

export async function verifySession(
  value: string | undefined, secret: string | undefined, allowedEmail: string | undefined, nowSec: number,
): Promise<SessionPayload | null> {
  if (!value || !secret) return null;
  const [body, sig, extra] = value.split(".");
  if (!body || !sig || extra !== undefined) return null;
  let given: Uint8Array;
  try { given = b64urlDecode(sig); } catch { return null; }
  if (!timingSafeEqual(given, await hmac(secret, body))) return null;
  let p: SessionPayload;
  try { p = JSON.parse(new TextDecoder().decode(b64urlDecode(body))); } catch { return null; }
  if (typeof p.exp !== "number" || p.exp <= nowSec) return null;
  if (allowedEmail && p.email !== allowedEmail) return null;
  return p;
}

export function readCookie(header: string | null, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

export function sessionCookie(value: string, maxAge = SESSION_TTL_SEC): string {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export const CLEAR_SESSION_COOKIE = `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

// ── Google ID token (only at sign-in) ───────────────────────────────────

export interface Jwk { kid: string; kty: string; n: string; e: string; alg?: string }
export type JwksFetcher = () => Promise<Jwk[]>;

const GOOGLE_ISSUERS = ["accounts.google.com", "https://accounts.google.com"];

let jwksCache: { keys: Jwk[]; until: number } | null = null;

/** Google's signing keys, cached for the Cache-Control max-age (default 1 h). */
export const fetchGoogleJwks: JwksFetcher = async () => {
  const now = Date.now();
  if (jwksCache && jwksCache.until > now) return jwksCache.keys;
  const res = await fetch("https://www.googleapis.com/oauth2/v3/certs");
  if (!res.ok) throw new Error(`Google certs HTTP ${res.status}`);
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("cache-control") ?? "")?.[1] ?? 3600);
  const keys = ((await res.json()) as { keys: Jwk[] }).keys;
  jwksCache = { keys, until: now + maxAge * 1000 };
  return keys;
};

export interface GoogleIdentity { email: string; name?: string; picture?: string }

/** Verify a Google Sign-In credential (RS256 JWT). Throws with a reason on failure. */
export async function verifyGoogleIdToken(
  token: string, env: AuthEnv, nowSec: number, getKeys: JwksFetcher = fetchGoogleJwks,
): Promise<GoogleIdentity> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed token");
  const header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0])));
  const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
  if (header.alg !== "RS256") throw new Error("Unexpected algorithm");
  const jwk = (await getKeys()).find((k) => k.kid === header.kid);
  if (!jwk) throw new Error("Unknown signing key");
  const key = await crypto.subtle.importKey(
    "jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"],
  );
  const ok = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5", key, b64urlDecode(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`),
  );
  if (!ok) throw new Error("Bad signature");
  if (!GOOGLE_ISSUERS.includes(claims.iss)) throw new Error("Bad issuer");
  if (!env.GOOGLE_CLIENT_ID || claims.aud !== env.GOOGLE_CLIENT_ID) throw new Error("Bad audience");
  if (typeof claims.exp !== "number" || claims.exp <= nowSec) throw new Error("Token expired");
  if (claims.email_verified !== true) throw new Error("Email not verified");
  if (!env.ALLOWED_EMAIL || claims.email !== env.ALLOWED_EMAIL) throw new Error("Forbidden");
  return { email: claims.email, name: claims.name, picture: claims.picture };
}

// ── access decision ─────────────────────────────────────────────────────

export type Principal = { kind: "session"; session: SessionPayload } | { kind: "service" } | null;

/** Who is making the request: a signed-in user, the read-only service, or nobody. */
export async function identify(request: Request, env: AuthEnv, nowSec: number): Promise<Principal> {
  const session = await verifySession(
    readCookie(request.headers.get("cookie"), SESSION_COOKIE), env.SESSION_SECRET, env.ALLOWED_EMAIL, nowSec,
  );
  if (session) return { kind: "session", session };
  const auth = request.headers.get("authorization") ?? "";
  if (env.READONLY_TOKEN && auth.startsWith("Bearer ") && safeStringEqual(auth.slice(7), env.READONLY_TOKEN)) {
    return { kind: "service" };
  }
  return null;
}

/** Pages anyone may load; "/" renders without data when signed out. */
const PUBLIC_PAGES = new Set(["/", "/login", "/index.html"]);
/** API routes that do their own authentication (CRON_SECRET). */
const SELF_AUTHENTICATED_API = new Set(["/api/cron_sync"]);

export type Decision =
  | { action: "allow" }
  | { action: "unauthorized" }     // API: 401
  | { action: "forbidden" }        // API: 403 (service token on a write)
  | { action: "login"; next: string }; // page: redirect to /login

/** Gate for everything except /api/auth/* (handled separately) and static files. */
export function decide(pathname: string, method: string, principal: Principal): Decision {
  const isApi = pathname === "/api" || pathname.startsWith("/api/");
  if (isApi && SELF_AUTHENTICATED_API.has(pathname)) return { action: "allow" };
  if (!isApi && PUBLIC_PAGES.has(pathname)) return { action: "allow" };
  if (principal?.kind === "session") return { action: "allow" };
  if (principal?.kind === "service") {
    return method === "GET" || method === "HEAD" ? { action: "allow" } : { action: "forbidden" };
  }
  return isApi ? { action: "unauthorized" } : { action: "login", next: pathname };
}

/** Only same-site relative paths are accepted as a post-login destination. */
export function safeNext(next: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/api/") ? next : "/";
}
