import { currentSession, getAuthContext, handle } from "@/server/auth";
import { isProduction } from "@/server/auth/session";
import { demoAccounts, demoGuestAllowed } from "@/server/auth/quick-login";

/** Who am I? Returns the actor plus a minimal view of my profile. */
export const GET = handle(async () => {
  const ctx = await getAuthContext();
  const s = await currentSession();
  const profile = s.actor?.kind === "profile" ? await ctx.profileService.get(s.actor.profileId) : null;
  return Response.json({
    actor: s.actor,
    needsProfile: !!s.authUserId && !profile,
    hasGuestSession: !!s.guestId,
    profile: profile && {
      id: profile.id, displayName: profile.displayName, bio: profile.bio, interests: profile.interests, goals: profile.goals,
      instagramHandle: profile.instagramHandle, discoverable: profile.discoverable, deliveryOptIn: profile.deliveryOptIn, isFixture: profile.isFixture,
    },
    devMode: !isProduction(),
    // One-tap demo sign-ins for the login page (names only; never the key).
    demoAccounts: demoAccounts()?.names ?? [],
    // On the demo, a guest replies without an email code.
    demoGuest: demoGuestAllowed(),
  });
});
