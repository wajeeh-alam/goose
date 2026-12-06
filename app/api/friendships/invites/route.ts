import { getAuthContext, handle, requireProfile } from "@/server/auth";
import { appUrl } from "@/server/public-url";

/** Creates my single-use personal invite code (shown once), plus the join link a phone can open. */
export const POST = handle(async () => {
  const actor = await requireProfile();
  const invite = await (await getAuthContext()).friendshipService.createInvite(actor);
  return Response.json({ ...invite, joinUrl: `${appUrl()}/join/${invite.code}` }, { status: 201 });
});
