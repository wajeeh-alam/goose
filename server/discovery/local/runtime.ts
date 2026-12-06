import type { BudgetLimits } from "@/server/providers/budget";
import { createClient } from "@supabase/supabase-js";
import type { Actor, Id } from "@/shared/contracts";
import { FIXTURE_NOW } from "@/shared/fixtures/graph";
import { DEMO_EXTERNAL_PROFILES, DEMO_IDENTITIES, DEMO_SOCIAL_EDGES } from "@/shared/fixtures/demo-network";
import { providerFromEnv } from "@/server/providers";
import type { CacheStore } from "@/server/providers/cache";
import { FixtureProvider } from "@/server/providers/fixture";
import { EXTENDED_FIXTURE_NETWORK } from "@/server/providers/fixture-network";
import { SupabaseCacheStore } from "@/server/providers/supabase-cache";
import type { SocialProvider } from "@/server/providers/types";
import { createSwarmFallback } from "@/server/discovery/swarm/fallback";
import { fetchLinkedPage, type LinkedPage } from "@/server/discovery/swarm/link";
import { modelConfigFromEnv } from "@/server/discovery/swarm/model";
import { modelClosestChooser } from "./closest";
import { MemoryEventLog, type NewDiscoveryEvent } from "./events";
import { fixtureDiscoveryGraph } from "./fixture-graph";
import { j1DiscoveryGraph } from "./j1-graph";
import type { DiscoveryGraph } from "./graph";
import { SupabaseRunStore, type DiscoveryRunStore } from "./run-store";
import { GooseDiscoveryService } from "./service";
import { supabaseDiscoveryGraph } from "./supabase-graph";

export interface DiscoveryRuntime {
  service: GooseDiscoveryService;
  events: MemoryEventLog;
  /** The run's data source, for a sender's follow-up "research this match" on one shortlisted person. */
  provider: SocialProvider | null;
  /** Reads a page a profile links to, when GOOSE_RESEARCH_LINKS=1. */
  fetchLink: ((url: string) => Promise<LinkedPage>) | null;
}

/** "shared": shared/fixtures graph. "extended": the sender links a labeled demo Instagram network. */
export const DISCOVERY_WORLDS = ["shared", "extended"] as const;
export type DiscoveryWorld = (typeof DISCOVERY_WORLDS)[number];

const g = globalThis as unknown as { __gooseDiscovery?: Map<DiscoveryWorld, DiscoveryRuntime> };

interface Backing {
  graph: DiscoveryGraph;
  provider: SocialProvider | null;
  store?: DiscoveryRunStore;
  cacheStore?: CacheStore;
  /** Per-run provider budget, lower than the hard caps (never higher). */
  limits?: Partial<BudgetLimits>;
}

/**
 * Live HikerAPI credits are scarce (a demo account has ~100), so a live run stops at
 * GOOSE_PROVIDER_REQUESTS_PER_RUN provider requests, 20 by default, well under the 500 hard cap.
 * The run then shows what it verified so far ("partial"). The fixture provider keeps the full caps.
 */
export function liveProviderLimits(env: Record<string, string | undefined> = process.env): Partial<BudgetLimits> {
  const n = Number(env.GOOSE_PROVIDER_REQUESTS_PER_RUN);
  return { providerRequests: Number.isFinite(n) && n > 0 ? Math.floor(n) : 20 };
}

/**
 * GOOSE_DEMO_NETWORK=1: the hosted demo reads the labeled demo network (shared/fixtures/demo-network.ts,
 * loaded into Postgres with `pnpm db:seed:hosted-demo`) and researches its Instagram side with the
 * labeled fixture provider, never HikerAPI. Results stay labeled "demo data". Decided 2026-12-05 (Wajeeh).
 */
export const demoNetworkOn = (env: Record<string, string | undefined> = process.env) => env.GOOSE_DEMO_NETWORK === "1";

/** The demo network's Instagram side as a labeled fixture provider. */
export function demoNetworkProvider(): SocialProvider {
  const network = { profiles: DEMO_EXTERNAL_PROFILES, mutuals: DEMO_SOCIAL_EDGES.filter((e) => e.relationshipType === "mutual").map((e): [string, string] => [e.sourceExternalId, e.targetExternalId]) };
  return new FixtureProvider({ network });
}

/**
 * Goose tables whenever the service-role env is set (J1's storage mode). Research
 * then uses live HikerAPI when `HIKERAPI_ACCESS_KEY` is set and is otherwise reported unavailable;
 * it never mixes the fixture network into real data. Outside production `is_fixture` rows are read
 * too, so `pnpm db:seed:fixtures` works; in production only with GOOSE_DEMO_NETWORK=1 (above).
 */
function supabaseBacking(): Backing | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  // Same storage mode as J1/J2/W2: Postgres whenever the service-role env is set (GOOSE_STORAGE=memory opts out in dev).
  if (process.env.GOOSE_STORAGE === "memory" || !url || !key) return null;
  const db = createClient(url, key, { auth: { persistSession: false } });
  const demo = demoNetworkOn();
  const graph = supabaseDiscoveryGraph(db, { includeFixtures: demo || process.env.NODE_ENV !== "production" });
  return {
    // The demo network is shown without a "demo data" label (Wajeeh, 2026-12-05).
    graph: demo ? { ...graph, isFixture: false } : graph,
    provider: demo ? demoNetworkProvider() : providerFromEnv(),
    store: new SupabaseRunStore(db),
    cacheStore: new SupabaseCacheStore(db),
    // The 20-request cap saves live HikerAPI credits; the demo network costs nothing, so it keeps the normal caps.
    limits: demo ? undefined : liveProviderLimits(),
  };
}

function build(world: DiscoveryWorld): Backing {
  if (world === "shared") {
    // Without Supabase, read J1's live profile/friendship/block repos (seeded with the labeled demo network in dev),
    // and the demo network's Instagram side for research.
    const j1 = async () => (await (await import("@/server/auth/context")).getAuthContext()).repos;
    const externals = fixtureDiscoveryGraph({ identities: DEMO_IDENTITIES, edges: DEMO_SOCIAL_EDGES, externalProfiles: DEMO_EXTERNAL_PROFILES });
    return supabaseBacking() ?? { graph: j1DiscoveryGraph(j1, demoNetworkOn() ? { ...externals, isFixture: false } : externals), provider: demoNetworkProvider() };
  }
  const graph = fixtureDiscoveryGraph({
    identities: { demo_sender: "ig_sender" },
    edges: [],
    externalProfiles: EXTENDED_FIXTURE_NETWORK.profiles.map((p) => ({ ...p, id: `instagram:${p.externalId}`, platform: "instagram", interestTags: [], fetchedAt: FIXTURE_NOW })),
  });
  return { graph, provider: new FixtureProvider({ network: EXTENDED_FIXTURE_NETWORK, latencyMs: 120 }) };
}

/**
 * The run log, plus a copy of each event on J1's scoped bus so the world scene (and other
 * instances, via J1's Realtime relay) see real research progress. The copy gets its own id/seq.
 */
class SharedBusEventLog extends MemoryEventLog {
  override publish(event: NewDiscoveryEvent) {
    const full = super.publish(event);
    void import("@/server/auth/context")
      .then(({ getAuthContext }) => getAuthContext())
      .then((ctx) => ctx.bus.publish(event))
      .catch(() => {});
    return full;
  }
}

/**
 * Process-wide discovery runtime per world. "shared" runs on the labeled fixture graph with
 * in-memory runs, or on the Goose tables when the Supabase backing is configured.
 */
export function getDiscoveryRuntime(world: DiscoveryWorld = "shared"): DiscoveryRuntime {
  g.__gooseDiscovery ??= new Map();
  const hit = g.__gooseDiscovery.get(world);
  if (hit) return hit;
  const events = world === "shared" ? new SharedBusEventLog() : new MemoryEventLog();
  const { graph, provider, store, cacheStore, limits } = build(world);
  // research_link is opt-in (see server/discovery/swarm/link.ts for the residual SSRF risk).
  const fetchLink = process.env.GOOSE_RESEARCH_LINKS === "1" ? (url: string) => fetchLinkedPage(url) : null;
  const fallback = createSwarmFallback({ graph, provider, cacheStore, limits, model: modelConfigFromEnv(), fetchLink, labelFixture: !demoNetworkOn(), recordLedger: store ? (id, entries) => store.recordProviderRequests(id, entries) : undefined });
  const model = modelConfigFromEnv();
  const closest = model ? modelClosestChooser(model) : null;
  const rt = { service: new GooseDiscoveryService({ graph, events, fallback, store, deadlineMs: deadlineFromEnv(), closest }), events, provider, fetchLink };
  g.__gooseDiscovery.set(world, rt);
  return rt;
}

/** GOOSE_DISCOVERY_DEADLINE_MS can only lower the 60 s cap (e.g. 25000 for a live demo). */
function deadlineFromEnv(): number | undefined {
  const ms = Number(process.env.GOOSE_DISCOVERY_DEADLINE_MS);
  return Number.isFinite(ms) && ms >= 5_000 ? ms : undefined;
}

export const parseWorld = (req: Request): DiscoveryWorld => (new URL(req.url).searchParams.get("world") === "extended" ? "extended" : "shared");

/** The runtime that owns this run, if the actor is its sender (live in this process or stored). */
export async function runtimeForRun(actor: Actor, runId: Id): Promise<DiscoveryRuntime | null> {
  for (const w of DISCOVERY_WORLDS) {
    const rt = getDiscoveryRuntime(w);
    if (await rt.service.find(actor, runId)) return rt;
  }
  return null;
}

/**
 * Dev-only actor until J1's auth/session helper lands. Production refuses every request, so this
 * can never become an auth bypass.
 */
export function devActor(req: Request): Actor | null {
  if (process.env.NODE_ENV === "production") return null;
  const id = req.headers.get("x-goose-dev-user") ?? new URL(req.url).searchParams.get("as") ?? "demo_sender";
  return { kind: "profile", profileId: id };
}
