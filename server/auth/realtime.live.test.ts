/**
 * Opt-in: relays an event between two "instances" through a real Supabase Realtime.
 * Skipped unless GOOSE_REALTIME_LIVE=1 with NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
 * set (local: `pnpm db:start`, then `pnpm exec supabase status` for the keys). The anon check also
 * needs NEXT_PUBLIC_SUPABASE_ANON_KEY.
 *   GOOSE_REALTIME_LIVE=1 pnpm vitest run server/auth/realtime.live.test.ts
 */
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { GooseEvent } from "@/shared/contracts";
import { flushRelays, ScopedEventBus } from "./event-bus";
import { SupabaseRealtimeRelay, topicFor } from "./realtime";

const env = process.env;
const live = env.GOOSE_REALTIME_LIVE === "1" && !!env.NEXT_PUBLIC_SUPABASE_URL && !!env.SUPABASE_SERVICE_ROLE_KEY;

describe.skipIf(!live)("Supabase Realtime relay (live)", () => {
  it("delivers an event published on instance A to a subscriber on instance B", async () => {
    const opts = { url: env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY!, topicSecret: `live-${crypto.randomUUID()}` };
    const a = new ScopedEventBus(undefined, new SupabaseRealtimeRelay(opts));
    const b = new ScopedEventBus(undefined, new SupabaseRealtimeRelay(opts));
    const who = crypto.randomUUID();
    const got = new Promise<GooseEvent>((resolve) => b.subscribe({ kind: "profile", profileId: who }, {}, resolve));
    await new Promise((r) => setTimeout(r, 2_000)); // let the channel join
    const sent = a.publish({ type: "reply.received", bottleId: crypto.randomUUID(), scope: [who], payload: { deliveryId: "d", conversationId: "c" } });
    await flushRelays();
    const received = await Promise.race([got, new Promise<never>((_, no) => setTimeout(() => no(new Error("no event within 10 s")), 10_000))]);
    expect(received.id).toBe(sent.id);
  }, 20_000);

  it.skipIf(!env.NEXT_PUBLIC_SUPABASE_ANON_KEY)("the anon key can't join a goose channel", async () => {
    const anon = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    const topic = topicFor(`live-${crypto.randomUUID()}`, crypto.randomUUID());
    const status = await new Promise<string>((resolve) => {
      anon.channel(topic, { config: { private: true } }).subscribe((s) => {
        if (s !== "CLOSED") resolve(s);
      });
      setTimeout(() => resolve("NO_RESPONSE"), 8_000);
    });
    await anon.removeAllChannels();
    expect(status).toBe("CHANNEL_ERROR");
  }, 15_000);
});
