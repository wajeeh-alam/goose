import { getAuthContext, handle, setGuestCookie } from "@/server/auth";
import { fail } from "@/server/auth/errors";
import { demoGuestAllowed } from "@/server/auth/quick-login";

/** Demo only: starts a guest session without an email code, so a phone can reply in one tap. */
export const POST = handle(async () => {
  if (!demoGuestAllowed()) return fail("not_found", "not found");
  const ctx = await getAuthContext();
  const guest = await ctx.guestService.startDemo();
  await setGuestCookie(guest.id, ctx.now());
  return Response.json({ actor: { kind: "guest", guestId: guest.id } });
});
