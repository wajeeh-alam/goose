import { z } from "zod";
import { fail, getAuthContext, handle, readJson, setQuickCookie } from "@/server/auth";
import { ensureQuickProfile, pickDemoAccount, signQuickCookie } from "@/server/auth/quick-login";

/**
 * Demo sign-in from the login page: POST { name } signs this browser in as one of the listed demo
 * accounts (GOOSE_DEMO_AUTO_LOGIN + the demo team). 404 unless demo accounts are on; any other name is refused.
 */
export const POST = handle(async (req: Request) => {
  const { name } = await readJson(req, z.object({ name: z.string().max(80) }));
  const demo = pickDemoAccount(name);
  if (!demo) fail("not_found", "not found");
  const ctx = await getAuthContext();
  const now = ctx.now();
  const id = await ensureQuickProfile(ctx.repos.profiles, demo!.key, demo!.name, now);
  const { value, expires } = signQuickCookie(id, now, demo!.key);
  await setQuickCookie(value, expires);
  return Response.json({ ok: true });
});
