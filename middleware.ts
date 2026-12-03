/**
 * Vercel Routing Middleware — the single access gate for pages and /api/*.
 * Logic lives in server/auth.ts; this file wires it to requests and serves
 * /api/auth/{login,logout,me} itself (no extra serverless function: the
 * Hobby plan caps the project at 12).
 */
import {
  CLEAR_SESSION_COOKIE, SESSION_TTL_SEC, decide, identify, safeNext, sessionCookie, signSession,
  verifyGoogleIdToken, type AuthEnv,
} from "./server/auth";

export const config = {
  // Everything except static files: built assets, Vercel's own endpoints and
  // anything with a file extension (images, icons, manifest, fonts, …).
  // /api/* is listed on its own so e.g. /api/stats.py can't slip past the
  // extension rule.
  matcher: ["/((?!assets/|_vercel/|.*\\.[A-Za-z0-9]+$).*)", "/api/:path*"],
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });

function env(): AuthEnv {
  return {
    SESSION_SECRET: process.env.SESSION_SECRET,
    READONLY_TOKEN: process.env.READONLY_TOKEN,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    ALLOWED_EMAIL: process.env.ALLOWED_EMAIL,
  };
}

async function handleAuth(request: Request, pathname: string, e: AuthEnv, now: number): Promise<Response> {
  if (pathname === "/api/auth/me" && request.method === "GET") {
    const who = await identify(request, e, now);
    if (!who) return json(200, { authenticated: false });
    if (who.kind === "service") return json(200, { authenticated: true, via: "token" });
    const { name, picture } = who.session;
    return json(200, { authenticated: true, via: "session", name: name ?? null, picture: picture ?? null });
  }
  if (pathname === "/api/auth/login" && request.method === "POST") {
    if (!e.SESSION_SECRET) return json(500, { error: "Sign-in is not configured" });
    let credential: unknown;
    try { credential = ((await request.json()) as { credential?: unknown }).credential; } catch { /* fall through */ }
    if (typeof credential !== "string") return json(400, { error: "Missing credential" });
    try {
      const id = await verifyGoogleIdToken(credential, e, now);
      const value = await signSession({ ...id, exp: now + SESSION_TTL_SEC }, e.SESSION_SECRET);
      return json(200, { authenticated: true, name: id.name ?? null, picture: id.picture ?? null },
        { "set-cookie": sessionCookie(value) });
    } catch (err) {
      console.warn("Sign-in rejected:", err instanceof Error ? err.message : err);
      return json(401, { error: "Unauthorized" });
    }
  }
  if (pathname === "/api/auth/logout" && request.method === "POST") {
    return json(200, { authenticated: false }, { "set-cookie": CLEAR_SESSION_COOKIE });
  }
  return json(404, { error: "Not found" });
}

export default async function middleware(request: Request): Promise<Response | undefined> {
  const url = new URL(request.url);
  const { pathname } = url;
  const e = env();
  const now = Math.floor(Date.now() / 1000);

  if (pathname.startsWith("/api/auth/")) return handleAuth(request, pathname, e, now);

  const decision = decide(pathname, request.method, await identify(request, e, now));
  switch (decision.action) {
    case "allow":
      return undefined; // continue to the page / function
    case "unauthorized":
      return json(401, { error: "Unauthorized" });
    case "forbidden":
      return json(403, { error: "Read-only token" });
    case "login": {
      const login = new URL("/login", url);
      login.searchParams.set("next", safeNext(decision.next + url.search));
      return Response.redirect(login, 302);
    }
  }
}
