/**
 * Composition root for J2 (delivery + messaging), layered on the J1 auth context so both
 * share one event bus and the same profile/friendship/block repositories.
 * Storage follows the auth context: Postgres (PgDeliveryStore over the RPCs drafted in
 * supabase/migrations/20261205040000_delivery_store_rpc.sql, bottles read through W2's PgBottleRepo) or, in dev and
 * tests only, in-memory.
 */
import { getAuthContext, type AuthContext } from "@/server/auth/context";
import { appUrl as publicAppUrl } from "@/server/public-url";
import { RealMessagingService } from "@/server/messaging/service";
import { PgBottleRepo } from "@/server/bottles/pg-repo";
import { PgDeliveryStore } from "./pg-store";
import { RealDeliveryService } from "./service";
import { InMemoryBottleReader, InMemoryDeliveryStore, type BottleReader, type DeliveryStore } from "./store";

/** Links in invite text: NEXT_PUBLIC_APP_URL, or in dev this computer's Wi-Fi address so phones can open them. */
export const appUrl = () => publicAppUrl();

export function createDeliveryContext(auth: AuthContext, opts: { appUrl?: () => string; bottles?: BottleReader; store?: DeliveryStore } = {}) {
  const store: DeliveryStore = opts.store ?? (auth.rpc ? new PgDeliveryStore(auth.rpc) : new InMemoryDeliveryStore());
  /** Dev/test bottle source that the fixture release writes to. Null on Postgres. */
  const devBottles = auth.rpc ? null : new InMemoryBottleReader();
  // W2's PgBottleRepo satisfies BottleReader (`get(id)` returns a Bottle record).
  const bottles: BottleReader = opts.bottles ?? devBottles ?? new PgBottleRepo(auth.rpc!);
  const { profiles, friendships, blocks, guests, reports } = auth.repos;
  const common = { store, bottles, profiles, blocks, guests, publish: auth.bus.publish, now: auth.now };
  const delivery = new RealDeliveryService({ ...common, friendships, appUrl: opts.appUrl ?? appUrl });
  const messaging = new RealMessagingService({ ...common, reports, friendships: auth.friendshipService });
  return { auth, store, bottles, devBottles, delivery, messaging };
}
export type DeliveryContext = ReturnType<typeof createDeliveryContext>;

const g = globalThis as typeof globalThis & { __gooseDelivery?: Promise<DeliveryContext> };

export function getDeliveryContext(): Promise<DeliveryContext> {
  g.__gooseDelivery ??= getAuthContext().then((auth) => createDeliveryContext(auth));
  return g.__gooseDelivery;
}
