import { describe, it, expect } from "vitest";
import {
  SESSION_COOKIE, b64url, decide, identify, readCookie, safeNext, signSession, verifyGoogleIdToken, verifySession,
  type Jwk,
} from "./auth";

const SECRET = "test-secret";
const EMAIL = "runner@example.com";
const NOW = 1_800_000_000;
const env = { SESSION_SECRET: SECRET, READONLY_TOKEN: "svc-token", GOOGLE_CLIENT_ID: "client-1", ALLOWED_EMAIL: EMAIL };

const req = (headers: Record<string, string> = {}) => new Request("https://run.mcway.org/api/stats", { headers });

describe("session cookie", () => {
  it("round-trips and rejects tampering, expiry and other accounts", async () => {
    const v = await signSession({ email: EMAIL, name: "A", exp: NOW + 60 }, SECRET);
    expect(await verifySession(v, SECRET, EMAIL, NOW)).toMatchObject({ email: EMAIL, name: "A" });

    const [body, sig] = v.split(".");
    const forged = b64url(JSON.stringify({ email: EMAIL, exp: NOW + 9e6 }));
    expect(await verifySession(`${forged}.${sig}`, SECRET, EMAIL, NOW)).toBeNull();
    expect(await verifySession(`${body}.${sig}x`, SECRET, EMAIL, NOW)).toBeNull();
    expect(await verifySession(v, "other-secret", EMAIL, NOW)).toBeNull();
    expect(await verifySession(v, SECRET, EMAIL, NOW + 61)).toBeNull();
    expect(await verifySession(v, SECRET, "someone@else", NOW)).toBeNull();
    expect(await verifySession(v, undefined, EMAIL, NOW)).toBeNull();
    expect(await verifySession("garbage", SECRET, EMAIL, NOW)).toBeNull();
  });

  it("reads the cookie among others", () => {
    expect(readCookie(`a=1; ${SESSION_COOKIE}=x.y; b=2`, SESSION_COOKIE)).toBe("x.y");
    expect(readCookie(null, SESSION_COOKIE)).toBeUndefined();
  });
});

describe("identify", () => {
  it("accepts a valid session cookie or the service token, nothing else", async () => {
    const v = await signSession({ email: EMAIL, exp: NOW + 60 }, SECRET);
    expect((await identify(req({ cookie: `${SESSION_COOKIE}=${v}` }), env, NOW))?.kind).toBe("session");
    expect(await identify(req({ authorization: "Bearer svc-token" }), env, NOW)).toEqual({ kind: "service" });
    expect(await identify(req({ authorization: "Bearer nope" }), env, NOW)).toBeNull();
    expect(await identify(req(), env, NOW)).toBeNull();
    // An unset READONLY_TOKEN never matches an empty bearer.
    expect(await identify(req({ authorization: "Bearer " }), { ...env, READONLY_TOKEN: undefined }, NOW)).toBeNull();
  });
});

describe("decide", () => {
  const session = { kind: "session" as const, session: { email: EMAIL, exp: NOW + 60 } };
  const service = { kind: "service" as const };

  it("keeps only the home and login pages and the cron endpoint open", () => {
    expect(decide("/", "GET", null)).toEqual({ action: "allow" });
    expect(decide("/login", "GET", null)).toEqual({ action: "allow" });
    expect(decide("/api/cron_sync", "POST", null)).toEqual({ action: "allow" });
  });

  it("sends signed-out page requests to /login and API requests to 401", () => {
    for (const p of ["/runs", "/gear", "/health", "/records", "/utmb", "/anything"]) {
      expect(decide(p, "GET", null)).toEqual({ action: "login", next: p });
    }
    for (const p of ["/api/stats", "/api/records", "/api/goals", "/api/garmin_calendar", "/api/sync_status", "/api/gear"]) {
      expect(decide(p, "GET", null)).toEqual({ action: "unauthorized" });
    }
  });

  it("lets a session do anything and the service token read only", () => {
    expect(decide("/api/gear", "PATCH", session)).toEqual({ action: "allow" });
    expect(decide("/runs", "GET", service)).toEqual({ action: "allow" });
    expect(decide("/api/stats", "GET", service)).toEqual({ action: "allow" });
    expect(decide("/api/gear", "POST", service)).toEqual({ action: "forbidden" });
    expect(decide("/api/sync_strava", "POST", service)).toEqual({ action: "forbidden" });
  });

  it("only accepts relative non-API paths as the post-login destination", () => {
    expect(safeNext("/gear")).toBe("/gear");
    expect(safeNext("//evil.com")).toBe("/");
    expect(safeNext("https://evil.com")).toBe("/");
    expect(safeNext("/api/stats")).toBe("/");
    expect(safeNext(null)).toBe("/");
  });
});

describe("verifyGoogleIdToken", () => {
  async function makeToken(claims: Record<string, unknown>, kid = "k1") {
    const kp = (await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true, ["sign", "verify"],
    )) as CryptoKeyPair;
    const head = b64url(JSON.stringify({ alg: "RS256", kid, typ: "JWT" }));
    const body = b64url(JSON.stringify(claims));
    const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", kp.privateKey, new TextEncoder().encode(`${head}.${body}`)));
    const pub = (await crypto.subtle.exportKey("jwk", kp.publicKey)) as JsonWebKey;
    const jwk: Jwk = { kid, kty: "RSA", n: pub.n!, e: pub.e! };
    return { token: `${head}.${body}.${b64url(sig)}`, keys: async () => [jwk] };
  }
  const good = { iss: "https://accounts.google.com", aud: "client-1", exp: NOW + 600, email: EMAIL, email_verified: true, name: "A", picture: "p" };

  it("accepts a valid token for the allowed account", async () => {
    const { token, keys } = await makeToken(good);
    expect(await verifyGoogleIdToken(token, env, NOW, keys)).toEqual({ email: EMAIL, name: "A", picture: "p" });
  });

  it.each([
    ["other account", { email: "x@y.z" }, "Forbidden"],
    ["wrong audience", { aud: "client-2" }, "Bad audience"],
    ["wrong issuer", { iss: "evil" }, "Bad issuer"],
    ["expired", { exp: NOW - 1 }, "Token expired"],
    ["unverified email", { email_verified: false }, "Email not verified"],
  ])("rejects %s", async (_n, patch, msg) => {
    const { token, keys } = await makeToken({ ...good, ...patch });
    await expect(verifyGoogleIdToken(token, env, NOW, keys)).rejects.toThrow(msg);
  });

  it("rejects a token signed by another key", async () => {
    const a = await makeToken(good);
    const b = await makeToken(good);
    await expect(verifyGoogleIdToken(a.token, env, NOW, b.keys)).rejects.toThrow("Bad signature");
  });
});
