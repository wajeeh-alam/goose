import { describe, expect, it } from "vitest";
import { GooseEvent, type Actor, type DiscoveryGoal, type DiscoveryResult } from "@/shared/contracts";
import { FIXTURE_ACTORS, FIXTURE_NOW, InMemoryEventBus, SCENARIOS } from "@/shared/fixtures";
import { fixtureDiscoveryGraph } from "@/server/discovery/local/fixture-graph";
import { GooseDiscoveryService } from "@/server/discovery/local/service";
import type { BudgetLimits } from "@/server/providers/budget";
import { MemoryCacheStore } from "@/server/providers/cache";
import { FixtureProvider, type FixtureProviderOptions } from "@/server/providers/fixture";
import { EXTENDED_FIXTURE_NETWORK } from "@/server/providers/fixture-network";
import { createSwarmFallback, type SwarmFallbackDeps } from "./fallback";
import type { ModelClient, ModelRequest, ModelResponse } from "./model";

const now = new Date(FIXTURE_NOW);
const goal: DiscoveryGoal = {
  goal: "find people who make weird games or hardware",
  audience: { description: "someone who enjoys building weird things, games or side projects", tags: ["indie games", "game design", "weird projects"], intent: "meet", directFriendsOnly: false },
};

interface Setup {
  extended?: boolean;
  providerOpts?: FixtureProviderOptions;
  limits?: Partial<BudgetLimits>;
  model?: ModelClient | null;
  store?: MemoryCacheStore;
  provider?: FixtureProvider;
  recordLedger?: SwarmFallbackDeps["recordLedger"];
}

/** extended: the sender links Instagram (ig_sender) and nothing is cached, so the swarm does the work. */
function setup(o: Setup = {}) {
  const network = o.extended ? EXTENDED_FIXTURE_NETWORK : undefined;
  const graph = o.extended
    ? fixtureDiscoveryGraph({
        identities: { demo_sender: "ig_sender" },
        edges: [],
        externalProfiles: EXTENDED_FIXTURE_NETWORK.profiles.map((p) => ({ ...p, id: `instagram:${p.externalId}`, platform: "instagram", interestTags: [], fetchedAt: FIXTURE_NOW })),
      })
    : fixtureDiscoveryGraph();
  const provider = o.provider ?? new FixtureProvider({ network, ...o.providerOpts });
  const bus = new InMemoryEventBus(() => now);
  const model = o.model ? { client: o.model, orchestratorModel: "test-orch", workerModel: "test-worker" } : null;
  const fallback = createSwarmFallback({ graph, provider, model, limits: o.limits, cacheStore: o.store ?? new MemoryCacheStore(), now: () => now, recordLedger: o.recordLedger });
  const svc = new GooseDiscoveryService({ graph, events: bus, fallback, now: () => now, deadlineMs: o.limits?.deadlineMs });
  const run = async (input = goal, actor: Actor = FIXTURE_ACTORS.sender) => {
    const { runId } = await svc.search(actor, input);
    const result = (await svc.wait(runId))!;
    return { runId, result, events: bus.all() };
  };
  return { svc, bus, provider, run };
}

const extIds = (r: DiscoveryResult) => r.candidates.flatMap((c) => (c.ref.kind === "external" ? [c.ref.externalId] : []));
const types = (es: { type: string }[]) => es.map((e) => e.type);

describe("canonical fixture scenarios through the real service + swarm", () => {
  for (const name of Object.keys(SCENARIOS) as (keyof typeof SCENARIOS)[]) {
    it(name, async () => {
      const s = SCENARIOS[name];
      const { run, provider } = setup({ providerOpts: name === "provider_failure" ? { down: true } : {} });
      const { result, events } = await run(s.input, s.senderId === "demo_loner" ? FIXTURE_ACTORS.loner : FIXTURE_ACTORS.sender);
      expect(result.source).toBe(s.expect.source);
      expect(result.fallbackUsed).toBe(s.expect.fallbackUsed);
      expect(result.usage.workers).toBe(s.expect.workers);
      expect(result.strongMatchCount).toBeGreaterThanOrEqual(s.expect.minStrong);
      if (!s.expect.fallbackUsed) expect(provider.calls).toHaveLength(0);
      if (name === "provider_failure") expect(result.status).toBe("partial");
      for (const e of events) expect(() => GooseEvent.parse(e)).not.toThrow();
      expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1));
    });
  }
});

describe("swarm on the extended demo network", () => {
  it("fills the shortfall with ≤3 workers, one network each, and keeps local matches", async () => {
    const { result, events } = await setup({ extended: true }).run();
    expect(result.fallbackUsed).toBe(true);
    expect(result.usage.workers).toBeGreaterThan(0);
    expect(result.usage.workers).toBeLessThanOrEqual(3);
    expect(events.filter((e) => e.type === "discovery.worker.started")).toHaveLength(result.usage.workers);
    expect(result.candidates.some((c) => c.ref.kind === "profile")).toBe(true);
    expect(extIds(result)).toEqual(expect.arrayContaining(["ig_t4"]));
    expect(events.find((e) => e.type === "discovery.fallback.started")?.payload).toEqual({ shortfall: expect.any(Number) });
  });

  it("never returns self, first-degree, prompt-injected or unverified people", async () => {
    const { result } = await setup({ extended: true }).run();
    for (const bad of ["ig_sender", "ig_avery", "ig_bea", "ig_cleo", "ig_dev", "ig_eli", "ig_finn", "ig_t5"]) expect(extIds(result)).not.toContain(bad);
    for (const c of result.candidates) {
      if (c.ref.kind === "external") expect(c.deliveryChannel).toBe("forwarded");
      if (c.isStrong) expect(c.evidence.length).toBeGreaterThan(0);
      expect(c.paths.length).toBeGreaterThan(0);
    }
  });

  it("preserves every observed path for a candidate reachable through two networks", async () => {
    const { result } = await setup({ extended: true }).run();
    const t4 = result.candidates.find((c) => c.ref.kind === "external" && c.ref.externalId === "ig_t4")!;
    expect(t4.paths.map((p) => (p.intermediary.kind === "external" ? p.intermediary.externalId : "")).sort()).toEqual(["ig_cleo", "ig_eli"]);
    const { svc } = setup({ extended: true });
    const { runId } = await svc.search(FIXTURE_ACTORS.sender, goal);
    await svc.wait(runId);
    expect(await svc.routeLabels(FIXTURE_ACTORS.sender, runId)).toMatchObject({ "x:instagram:ig_cleo": "@cleo.pixels", "x:instagram:ig_eli": "@eli.robots" });
  });

  it("survives a provider outage without inventing anyone", async () => {
    const { result } = await setup({ extended: true, providerOpts: { down: true } }).run();
    expect(extIds(result)).toHaveLength(0);
    expect(result.status).toBe("partial");
  });

  it("stops at the request ceiling, emits budget.exhausted once and keeps partial findings", async () => {
    const { result, events } = await setup({ extended: true, limits: { providerRequests: 12 } }).run();
    expect(result.usage.providerRequests).toBeLessThanOrEqual(12);
    expect(events.filter((e) => e.type === "discovery.budget.exhausted").map((e) => e.payload)).toEqual([{ limit: "provider_requests" }]);
    expect(result.candidates.some((c) => c.ref.kind === "profile")).toBe(true);
  });

  it("forgets what it fetched when the search ends; the next run finds the same people again", async () => {
    const store = new MemoryCacheStore();
    const provider = new FixtureProvider({ network: EXTENDED_FIXTURE_NETWORK });
    const a = await setup({ extended: true, provider, store }).run();
    // Nothing about the people it looked at outlives the run: matches live in the results.
    expect(store.size).toBe(0);
    const b = await setup({ extended: true, provider, store }).run();
    expect(b.result.usage.providerRequests).toBeGreaterThan(0);
    expect(extIds(b.result).sort()).toEqual(extIds(a.result).sort());
  });

  it("cancels safely and keeps partial results", async () => {
    const { svc, bus } = setup({ extended: true, providerOpts: { latencyMs: 20 } });
    const { runId } = await svc.search(FIXTURE_ACTORS.sender, goal);
    await new Promise((r) => setTimeout(r, 30));
    await svc.cancel(FIXTURE_ACTORS.sender, runId);
    const result = (await svc.wait(runId))!;
    expect(result.status).toBe("cancelled");
    expect(bus.all().at(-1)?.type).toBe("discovery.cancelled");
    expect(types(bus.all())).not.toContain("discovery.completed");
  });

  it("returns partial results at the deadline", async () => {
    const t = Date.now();
    const { result } = await setup({ extended: true, providerOpts: { latencyMs: 15 }, limits: { deadlineMs: 250 } }).run();
    expect(result.status).toBe("partial");
    expect(Date.now() - t).toBeLessThan(3000);
  });

  it("is partial, not completed, when the deadline hits while choosing networks", async () => {
    // Slow first-degree lookups: the deadline lands before any worker starts.
    const { result } = await setup({ extended: true, providerOpts: { latencyMs: 120 }, limits: { deadlineMs: 250 } }).run();
    expect(result.usage.workers).toBe(0);
    expect(result.status).toBe("partial");
    expect(result.limitations.some((l) => /time limit/.test(l))).toBe(true);
  });
});

/** Scripted Claude: each call returns the next scripted turn. */
class ScriptedModel implements ModelClient {
  requests: ModelRequest[] = [];
  constructor(private readonly script: (req: ModelRequest) => ModelResponse | Promise<ModelResponse>) {}
  async create(req: ModelRequest) {
    this.requests.push(req);
    return this.script(req);
  }
}
const turn = (...uses: [string, unknown][]): ModelResponse => ({
  content: uses.map(([name, input], i) => ({ type: "tool_use" as const, id: `t${i}_${Math.random()}`, name, input })),
  stopReason: "tool_use",
  usage: { inputTokens: 10, outputTokens: 5 },
});
const assigned = (req: ModelRequest) => JSON.parse((req.messages[0]!.content as string).split("\n")[1]!).assignedIntermediaryId as string;

describe("swarm with a model", () => {
  it("rejects out-of-scope IDs, other networks and prompt injection; backend owns strength", async () => {
    const rejected: string[] = [];
    const model = new ScriptedModel((req) => {
      if (req.toolChoice === "choose_intermediaries") return turn(["choose_intermediaries", { keys: ["k0", "k1", "k2"] }]);
      const step = req.messages.filter((m) => m.role === "assistant").length;
      const last = req.messages.at(-1)!;
      if (last.role === "user" && Array.isArray(last.content)) for (const r of last.content) if (r.is_error) rejected.push(r.content);
      const me = assigned(req);
      if (step === 0) return turn(["get_mutuals", { intermediaryId: me }], ["get_mutuals", { intermediaryId: "ig_dev" }]);
      if (step === 1) return turn(["get_profile", { candidateId: "ig_t9" }], ["get_profile", { candidateId: "ig_t5" }], ["get_profile", { candidateId: "ig_t4" }]);
      return turn(["finish_research", { candidateIds: ["ig_t5", "ig_t9", "ig_t4"], outcome: "found" }]);
    });
    const { result } = await setup({ extended: true, model }).run();
    expect(rejected.some((r) => r.includes("not your assigned intermediary"))).toBe(true);
    expect(rejected.some((r) => r.includes("Out of scope candidate"))).toBe(true);
    expect(extIds(result)).not.toContain("ig_t5");
    expect(extIds(result)).toContain("ig_t4");
    expect(result.usage.modelCalls).toBeGreaterThan(0);
  });

  it("falls back to deterministic research when the model fails", async () => {
    const model = new ScriptedModel(() => {
      throw new Error("529 overloaded");
    });
    const { result } = await setup({ extended: true, model }).run();
    expect(result.limitations.join(" ")).toMatch(/deterministic/);
    expect(extIds(result)).toEqual(expect.arrayContaining(["ig_t4"]));
  });

  it("caps tool rounds per worker and announces it", async () => {
    const model = new ScriptedModel((req) => (req.toolChoice ? turn(["choose_intermediaries", { keys: ["k0"] }]) : turn(["rank_candidates", { candidateIds: ["ig_t4"] }])));
    const { result, events } = await setup({ extended: true, model, limits: { toolRoundsPerWorker: 2 } }).run();
    expect(model.requests.filter((r) => !r.toolChoice).length).toBeLessThanOrEqual(2 * result.usage.workers);
    expect(events.filter((e) => e.type === "discovery.budget.exhausted").map((e) => e.payload)).toContainEqual({ limit: "tool_rounds" });
  });

  it("never sends credentials or the private goal text to the model", async () => {
    const model = new ScriptedModel((req) => (req.toolChoice ? turn(["choose_intermediaries", { keys: ["k0"] }]) : turn(["finish_research", { candidateIds: [], outcome: "insufficient_evidence" }])));
    await setup({ extended: true, model }).run();
    const blob = JSON.stringify(model.requests);
    expect(blob).not.toMatch(/x-access-key|HIKERAPI|ANTHROPIC/i);
    expect(blob).not.toContain(goal.goal);
  });
});

describe("provider ledger persistence", () => {
  it("hands the run's ledger to recordLedger, and a failing sink never fails the run", async () => {
    const saved: { runId: string; requests: number }[] = [];
    const ok = setup({ extended: true, recordLedger: async (runId, entries) => void saved.push({ runId, requests: entries.filter((e) => !e.cacheHit).length }) });
    const { runId, result } = await ok.run();
    expect(saved).toEqual([{ runId, requests: result.usage.providerRequests }]);
    const broken = setup({ extended: true, recordLedger: async () => Promise.reject(new Error("db down")) });
    expect((await broken.run()).result.status).not.toBe("failed");
  });
});
