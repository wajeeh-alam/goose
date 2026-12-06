/**
 * Temporary demo quick login (J1). Off unless GOOSE_QUICK_LOGIN_KEY (32+ chars) is set.
 *
 * GET /api/auth/quick-login?key=<secret>&name=<display name> signs the browser in as a real
 * profile named <name> (created on first use) with a signed cookie, then redirects to /.
 * The cookie is signed with the key itself, so removing or rotating the env var ends every
 * quick-login session at once. Not a replacement for Supabase sign-in: remove the variable
 * before real users arrive.
 */
import type { Profile } from "@/shared/contracts";
import { hmac, safeEqual } from "./tokens";

export const QUICK_LOGIN_TTL_MS = 7 * 24 * 3600_000;
export const QUICK_NAME_MAX = 40;

/** The configured key, or null when quick login is off (unset or too short to be safe). */
export function quickLoginKey(env: Record<string, string | undefined> = process.env): string | null {
  const k = env.GOOSE_QUICK_LOGIN_KEY?.trim();
  return k && k.length >= 32 ? k : null;
}

export const keyMatches = (given: string | null | undefined, key: string) => !!given && safeEqual(given, key);

/** Trims and collapses whitespace; null when nothing usable is left. */
export function cleanQuickName(raw: string | null | undefined): string | null {
  const s = (raw ?? "").replace(/\s+/g, " ").trim().slice(0, QUICK_NAME_MAX);
  return s.length ? s : null;
}

/** Same key + same name → same profile id, so visiting the link again returns to the same account. */
export function quickProfileId(key: string, name: string): string {
  const h = hmac(key, `quick-profile:${name.toLowerCase()}`);
  const hex = Buffer.from(h, "base64url").toString("hex").padEnd(32, "0").slice(0, 32);
  // Shape it as a UUID v4 (version and variant bits) so it fits the uuid columns.
  const v = `${hex.slice(0, 12)}4${hex.slice(13, 16)}${((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)}${hex.slice(17, 32)}`;
  return `${v.slice(0, 8)}-${v.slice(8, 12)}-${v.slice(12, 16)}-${v.slice(16, 20)}-${v.slice(20, 32)}`;
}

export function newQuickProfile(id: string, name: string, now: Date): Profile {
  return {
    id, authUserId: null, displayName: name, bio: "", interests: [], goals: "", instagramHandle: null,
    discoverable: true, deliveryOptIn: true, isFixture: false, createdAt: now.toISOString(),
  };
}

export function signQuickCookie(profileId: string, now: Date, key: string): { value: string; expires: Date } {
  const exp = now.getTime() + QUICK_LOGIN_TTL_MS;
  const payload = `${profileId}.${exp}`;
  return { value: `${payload}.${hmac(key, `quick:${payload}`)}`, expires: new Date(exp) };
}

export function verifyQuickCookie(value: string | undefined, now: Date, key: string | null): string | null {
  if (!value || !key) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [profileId, exp, sig] = parts;
  if (!profileId || !/^\d+$/.test(exp)) return null;
  if (!safeEqual(sig, hmac(key, `quick:${profileId}.${exp}`))) return null;
  if (now.getTime() > Number(exp)) return null;
  return profileId;
}

/** The demo network's sender's friends, offered as one-tap demo accounts next to the sender. */
export const DEMO_TEAM = ["Sunny Wu", "Jay Chopra", "James Hong", "Lucas Vu", "Fiona"] as const;

/**
 * Demo accounts on the login page: with GOOSE_DEMO_AUTO_LOGIN=<name> AND a quick-login key set,
 * the login page offers <name> plus the demo team as one-tap sign-ins (the same profiles
 * quick-login?name=<name> uses). Nobody is signed in automatically any more, so a phone that
 * opens an invite link is a guest, not the sender. Off when either variable is missing.
 */
export function demoAccounts(env: Record<string, string | undefined> = process.env): { key: string; names: string[] } | null {
  const key = quickLoginKey(env);
  const main = cleanQuickName(env.GOOSE_DEMO_AUTO_LOGIN);
  if (!key || !main) return null;
  const names = [main, ...DEMO_TEAM.filter((n) => n.toLowerCase() !== main.toLowerCase())];
  return { key, names };
}

/** Guests on the hosted demo (or in dev) can reply without an email code. Never on a real deployment. */
export function demoGuestAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return demoAccounts(env) !== null || env.NODE_ENV !== "production";
}

/** The listed demo name matching `raw` (case-insensitive), or null. */
export function pickDemoAccount(raw: string | null | undefined, env: Record<string, string | undefined> = process.env) {
  const demo = demoAccounts(env);
  const name = cleanQuickName(raw)?.toLowerCase();
  const match = demo && name ? demo.names.find((n) => n.toLowerCase() === name) : undefined;
  return demo && match ? { key: demo.key, name: match } : null;
}

/** Returns the demo profile's id, creating the profile on first use. */
export async function ensureQuickProfile(
  profiles: { get(id: string): Promise<Profile | null>; insert(p: Profile): Promise<Profile> },
  key: string, name: string, now: Date,
): Promise<string> {
  const id = quickProfileId(key, name);
  if (!(await profiles.get(id))) {
    await profiles.insert(newQuickProfile(id, name, now)).catch(async (e) => {
      if (!(await profiles.get(id))) throw e; // another request created it first
    });
  }
  return id;
}
