/**
 * Auth/session contract (J1). Every route handler turns the request's cookies
 * into an `Actor` with `resolveSession`, then authorizes against it.
 *
 * Resolution order:
 *   1. Dev fixture actor cookie (`goose_dev_actor`), honored ONLY when NODE_ENV !== "production".
 *   1b. Quick-login cookie (`goose_quick`), honored only while GOOSE_QUICK_LOGIN_KEY is set (temporary demo access).
 *   2. Supabase Auth session -> the profile linked to that auth user.
 *   3. Signed guest cookie (`goose_guest`) -> a verified guest session.
 * No cookie, a bad signature or an unknown id resolves to `actor: null`.
 */
import type { Actor } from "@/shared/contracts";
import type { GuestSessionRepo } from "./guest";
import { quickLoginKey, verifyQuickCookie } from "./quick-login";
import { hmac, safeEqual } from "./tokens";
import type { ProfileRepo } from "@/server/profiles/repo";

export const COOKIE = { guest: "goose_guest", dev: "goose_dev_actor", quick: "goose_quick" } as const;
export const GUEST_SESSION_TTL_MS = 30 * 24 * 3600_000;

export type CookieReader = {
  get(name: string): { value: string } | undefined;
  getAll(): Array<{ name: string; value: string }>;
};

export type Session = {
  actor: Actor | null;
  /** Set when a Supabase user is signed in, even before they have a profile. */
  authUserId: string | null;
  /** Set when a valid guest cookie is present, even if a profile session wins. */
  guestId: string | null;
};

const DEV_SECRET = "goose-dev-session-secret-not-for-production";

export const isProduction = () => process.env.NODE_ENV === "production";

export function sessionSecret(): string {
  const s = process.env.GOOSE_SESSION_SECRET;
  if (s && s.length >= 32) return s;
  if (isProduction()) throw new Error("GOOSE_SESSION_SECRET (32+ chars) must be set in production");
  return DEV_SECRET;
}

export function signGuestCookie(guestId: string, now: Date, secret = sessionSecret()): { value: string; expires: Date } {
  const exp = now.getTime() + GUEST_SESSION_TTL_MS;
  const payload = `${guestId}.${exp}`;
  return { value: `${payload}.${hmac(secret, `guest:${payload}`)}`, expires: new Date(exp) };
}

export function verifyGuestCookie(value: string | undefined, now: Date, secret = sessionSecret()): string | null {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [guestId, exp, sig] = parts;
  if (!guestId || !/^\d+$/.test(exp)) return null;
  if (!safeEqual(sig, hmac(secret, `guest:${guestId}.${exp}`))) return null;
  if (now.getTime() > Number(exp)) return null;
  return guestId;
}

export type SessionDeps = {
  profiles: ProfileRepo;
  guests: GuestSessionRepo;
  /** Returns the signed-in Supabase auth user id, or null. Omitted when Supabase isn't configured. */
  supabaseUserId?: (cookies: CookieReader) => Promise<string | null>;
  now?: () => Date;
};

export async function resolveSession(cookies: CookieReader, deps: SessionDeps): Promise<Session> {
  const now = deps.now?.() ?? new Date();
  const guestId = verifyGuestCookie(cookies.get(COOKIE.guest)?.value, now);
  const guest = guestId ? await deps.guests.get(guestId) : null;
  const validGuestId = guest?.verifiedAt ? guest.id : null;

  if (!isProduction()) {
    const dev = cookies.get(COOKIE.dev)?.value;
    if (dev && (await deps.profiles.get(dev))) return { actor: { kind: "profile", profileId: dev }, authUserId: null, guestId: validGuestId };
  }

  const quickId = verifyQuickCookie(cookies.get(COOKIE.quick)?.value, now, quickLoginKey());
  if (quickId && (await deps.profiles.get(quickId))) return { actor: { kind: "profile", profileId: quickId }, authUserId: null, guestId: validGuestId };

  const authUserId = deps.supabaseUserId ? await deps.supabaseUserId(cookies).catch(() => null) : null;
  if (authUserId) {
    const profile = await deps.profiles.findByAuthUserId(authUserId);
    if (profile) return { actor: { kind: "profile", profileId: profile.id }, authUserId, guestId: validGuestId };
  }

  if (validGuestId) return { actor: { kind: "guest", guestId: validGuestId }, authUserId, guestId: validGuestId };
  return { actor: null, authUserId, guestId: null };
}
