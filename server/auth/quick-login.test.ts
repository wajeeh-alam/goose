/** Temporary demo quick login: off by default, key-gated, and ends when the key is removed. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemoryGuestSessionRepo } from "./guest";
import { cleanQuickName, demoAccounts, demoGuestAllowed, pickDemoAccount, keyMatches, newQuickProfile, quickLoginKey, quickProfileId, signQuickCookie, verifyQuickCookie } from "./quick-login";
import { COOKIE, resolveSession, type CookieReader } from "./session";
import { InMemoryProfileRepo } from "@/server/profiles/repo";
import { Profile } from "@/shared/contracts";

const T0 = new Date("2026-12-05T12:00:00Z");
const KEY = "k".repeat(40);
const jar = (c: Record<string, string>): CookieReader => ({
  get: (n) => (n in c ? { value: c[n] } : undefined),
  getAll: () => Object.entries(c).map(([name, value]) => ({ name, value })),
});

afterEach(() => vi.unstubAllEnvs());

describe("quick login helpers", () => {
  it("is off unless a 32+ character key is set", () => {
    expect(quickLoginKey({})).toBeNull();
    expect(quickLoginKey({ GOOSE_QUICK_LOGIN_KEY: "short" })).toBeNull();
    expect(quickLoginKey({ GOOSE_QUICK_LOGIN_KEY: ` ${KEY} ` })).toBe(KEY);
  });

  it("matches the key exactly", () => {
    expect(keyMatches(KEY, KEY)).toBe(true);
    expect(keyMatches(KEY.slice(1), KEY)).toBe(false);
    expect(keyMatches(null, KEY)).toBe(false);
    expect(keyMatches("", KEY)).toBe(false);
  });

  it("gives the same valid UUID for the same name (any case), and a different one per name or key", () => {
    const a = quickProfileId(KEY, "Alex");
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(quickProfileId(KEY, "alex")).toBe(a);
    expect(quickProfileId(KEY, "Sam")).not.toBe(a);
    expect(quickProfileId("j".repeat(40), "Alex")).not.toBe(a);
  });

  it("cleans names and builds a valid, non-fixture profile", () => {
    expect(cleanQuickName("  Alex   Smith ")).toBe("Alex Smith");
    expect(cleanQuickName("   ")).toBeNull();
    expect(cleanQuickName("x".repeat(80))).toHaveLength(40);
    const p = newQuickProfile(quickProfileId(KEY, "Alex"), "Alex", T0);
    expect(Profile.parse(p)).toEqual(p);
    expect(p).toMatchObject({ isFixture: false, authUserId: null, deliveryOptIn: true });
  });

  it("cookie round-trips and rejects tampering, another key, expiry and no key", () => {
    const { value } = signQuickCookie("p1", T0, KEY);
    expect(verifyQuickCookie(value, T0, KEY)).toBe("p1");
    expect(verifyQuickCookie(value.replace("p1", "p2"), T0, KEY)).toBeNull();
    expect(verifyQuickCookie(value, T0, "j".repeat(40))).toBeNull();
    expect(verifyQuickCookie(value, new Date(T0.getTime() + 8 * 24 * 3600_000), KEY)).toBeNull();
    expect(verifyQuickCookie(value, T0, null)).toBeNull();
    expect(verifyQuickCookie("garbage", T0, KEY)).toBeNull();
  });
});

describe("resolveSession with a quick-login cookie in production", () => {
  async function world() {
    const id = quickProfileId(KEY, "Alex");
    const profiles = new InMemoryProfileRepo([newQuickProfile(id, "Alex", T0)]);
    const cookie = signQuickCookie(id, T0, KEY).value;
    const resolve = (c: Record<string, string>) => resolveSession(jar(c), { profiles, guests: new InMemoryGuestSessionRepo(), now: () => T0 });
    return { id, cookie, resolve };
  }

  it("signs in as the profile while the key is set", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("GOOSE_SESSION_SECRET", "z".repeat(32));
    vi.stubEnv("GOOSE_QUICK_LOGIN_KEY", KEY);
    const w = await world();
    expect((await w.resolve({ [COOKIE.quick]: w.cookie })).actor).toEqual({ kind: "profile", profileId: w.id });
  });

  it("removing the key ends the session", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("GOOSE_SESSION_SECRET", "z".repeat(32));
    vi.stubEnv("GOOSE_QUICK_LOGIN_KEY", "");
    const w = await world();
    expect((await w.resolve({ [COOKIE.quick]: w.cookie })).actor).toBeNull();
  });

  it("rotating the key ends the session", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("GOOSE_SESSION_SECRET", "z".repeat(32));
    vi.stubEnv("GOOSE_QUICK_LOGIN_KEY", "j".repeat(40));
    const w = await world();
    expect((await w.resolve({ [COOKIE.quick]: w.cookie })).actor).toBeNull();
  });

  it("a valid cookie for a profile that doesn't exist signs in no one", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("GOOSE_SESSION_SECRET", "z".repeat(32));
    vi.stubEnv("GOOSE_QUICK_LOGIN_KEY", KEY);
    const w = await world();
    expect((await w.resolve({ [COOKIE.quick]: signQuickCookie(quickProfileId(KEY, "Nobody"), T0, KEY).value })).actor).toBeNull();
  });

  it("the dev cookie still does nothing in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("GOOSE_SESSION_SECRET", "z".repeat(32));
    vi.stubEnv("GOOSE_QUICK_LOGIN_KEY", KEY);
    const w = await world();
    expect((await w.resolve({ [COOKIE.dev]: w.id })).actor).toBeNull();
  });
});

describe("demo accounts on the login page", () => {
  const prod = (demo: string | undefined, key: string | undefined = KEY) => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("GOOSE_SESSION_SECRET", "z".repeat(32));
    vi.stubEnv("GOOSE_QUICK_LOGIN_KEY", key ?? "");
    vi.stubEnv("GOOSE_DEMO_AUTO_LOGIN", demo ?? "");
  };
  const deps = () => ({ profiles: new InMemoryProfileRepo([]), guests: new InMemoryGuestSessionRepo(), now: () => T0 });

  it("needs both the name and a valid quick-login key", () => {
    expect(demoAccounts({ GOOSE_DEMO_AUTO_LOGIN: "James" })).toBeNull();
    expect(demoAccounts({ GOOSE_QUICK_LOGIN_KEY: KEY })).toBeNull();
    expect(demoAccounts({ GOOSE_QUICK_LOGIN_KEY: KEY, GOOSE_DEMO_AUTO_LOGIN: "  " })).toBeNull();
  });

  it("lists the configured name first, then the demo team without repeats", () => {
    const d = demoAccounts({ GOOSE_QUICK_LOGIN_KEY: KEY, GOOSE_DEMO_AUTO_LOGIN: " Wajeeh Alam " });
    expect(d?.names[0]).toBe("Wajeeh Alam");
    expect(d?.names).toContain("Sunny Wu");
    expect(demoAccounts({ GOOSE_QUICK_LOGIN_KEY: KEY, GOOSE_DEMO_AUTO_LOGIN: "sunny wu" })?.names.filter((n) => /sunny/i.test(n))).toHaveLength(1);
  });

  it("only picks listed names", () => {
    const env = { GOOSE_QUICK_LOGIN_KEY: KEY, GOOSE_DEMO_AUTO_LOGIN: "Wajeeh Alam" };
    expect(pickDemoAccount("sunny wu", env)).toEqual({ key: KEY, name: "Sunny Wu" });
    expect(pickDemoAccount("Someone Else", env)).toBeNull();
    expect(pickDemoAccount("Sunny Wu", {})).toBeNull();
  });

  it("no longer signs a visitor in automatically, so an invite link opens as a guest", async () => {
    prod("Wajeeh Alam");
    expect((await resolveSession(jar({}), deps())).actor).toBeNull();
  });
});

describe("demo guest replies (no email code)", () => {
  it("are allowed on the hosted demo and in dev, never on a real deployment", () => {
    expect(demoGuestAllowed({ NODE_ENV: "production", GOOSE_QUICK_LOGIN_KEY: KEY, GOOSE_DEMO_AUTO_LOGIN: "Wajeeh Alam" })).toBe(true);
    expect(demoGuestAllowed({ NODE_ENV: "development" })).toBe(true);
    expect(demoGuestAllowed({ NODE_ENV: "production", GOOSE_QUICK_LOGIN_KEY: KEY })).toBe(false);
    expect(demoGuestAllowed({ NODE_ENV: "production" })).toBe(false);
  });
});

describe("GuestService.startDemo", () => {
  it("makes a new verified guest each time, with no email", async () => {
    const { GuestService, DevGuestVerifier } = await import("./guest");
    const svc = new GuestService({ repo: new InMemoryGuestSessionRepo(), verifier: new DevGuestVerifier(), contactSecret: KEY, now: () => T0 });
    const a = await svc.startDemo();
    const b = await svc.startDemo();
    expect(a.verifiedAt).toBe(T0.toISOString());
    expect(a.id).not.toBe(b.id);
    expect(a.contactHash).not.toBe(b.contactHash);
  });
});
