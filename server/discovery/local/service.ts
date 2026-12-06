import { randomUUID } from "node:crypto";
import { DISCOVERY_LIMITS, DiscoveryGoal, type Actor, type AudienceSpec, type Candidate, type DiscoveryResult, type DiscoveryService, type Id } from "@/shared/contracts";
import { DEFAULT_LOCAL_CONFIG } from "./config";
import type { GooseEvent } from "@/shared/contracts";
import type { DiscoveryEventSink, NewDiscoveryEvent } from "./events";
import type { DiscoveryRunStore, StoredRun } from "./run-store";
import type { DiscoveryGraph } from "./graph";
import { addClosest, type ClosestChooser } from "./closest";
import { rankCandidates, refKey, searchLocal, type LocalSearchResult } from "./search";

export interface FallbackInput {
  runId: Id;
  senderId: Id;
  audience: AudienceSpec;
  local: LocalSearchResult;
  shortfall: number;
  signal: AbortSignal;
  deadlineAt: number;
  emit: (e: NewDiscoveryEvent) => void;
}

export interface FallbackOutput {
  candidates: Candidate[];
  limitations: string[];
  providerRequests: number;
  modelCalls: number;
  workers: number;
  /** A worker failed, a budget ran out or the deadline hit. */
  partial: boolean;
  routeLabels?: Record<string, string>;
}

/** The research swarm (L2) plugs in here. L1 never calls a provider itself. */
export type DiscoveryFallback = (input: FallbackInput) => Promise<FallbackOutput>;

export interface DiscoveryServiceDeps {
  graph: DiscoveryGraph;
  events: DiscoveryEventSink;
  fallback?: DiscoveryFallback | null;
  /** Durable run state; without it runs live in this process only. */
  store?: DiscoveryRunStore | null;
  now?: () => Date;
  deadlineMs?: number;
  /** Orders the closest people when nobody matches; without it they're ranked by the keyword score. */
  closest?: ClosestChooser | null;
}

/** Running searches per sender. Each can spend real provider budget, so the cap is small. */
export const MAX_RUNNING_PER_SENDER = 2;

/** Finished runs stay in memory this long; after that only the store (if any) has them. */
export const RETAIN_FINISHED_MS = 60 * 60 * 1000;

export class DiscoveryBusyError extends Error {
  constructor() {
    super("Too many searches are already running; wait for one to finish.");
    this.name = "DiscoveryBusyError";
  }
}

interface Run {
  senderId: Id;
  /** Same sender + same goal and audience while running → the same run (no duplicate spend). */
  key: string;
  result: DiscoveryResult;
  controller: AbortController;
  cancelledByUser: boolean;
  done: Promise<void>;
  /** Event writes, in publish order. */
  persisted: Promise<void>;
  routeLabels: Record<string, string>;
  finishedAt: number | null;
}

const actorId = (a: Actor) => (a.kind === "profile" ? a.profileId : a.guestId);

/** Real DiscoveryService: local graph first, the swarm only for the shortfall. */
export class GooseDiscoveryService implements DiscoveryService {
  private runs = new Map<Id, Run>();
  constructor(private readonly deps: DiscoveryServiceDeps) {}

  async search(actor: Actor, raw: DiscoveryGoal): Promise<{ runId: Id }> {
    if (actor.kind !== "profile") throw new Error("Only signed-in profiles can search");
    const input = DiscoveryGoal.parse(raw);
    const senderId = actorId(actor);
    this.prune();
    const key = JSON.stringify([input.goal.trim().toLowerCase(), input.audience]);
    let running = 0;
    for (const [id, r] of this.runs) {
      if (r.senderId !== senderId || r.result.status !== "running") continue;
      if (r.key === key) return { runId: id };
      running++;
    }
    if (running >= MAX_RUNNING_PER_SENDER) throw new DiscoveryBusyError();
    const runId = randomUUID();
    const controller = new AbortController();
    const result: DiscoveryResult = { runId, status: "running", source: "local", candidates: [], strongMatchCount: 0, fallbackUsed: false, limitations: [], usage: { providerRequests: 0, modelCalls: 0, workers: 0, elapsedMs: 0 } };
    const run: Run = { senderId, key, result, controller, cancelledByUser: false, done: Promise.resolve(), persisted: Promise.resolve(), routeLabels: {}, finishedAt: null };
    await this.deps.store?.create({ runId, senderId, goal: input.goal, audience: input.audience, deadlineAt: new Date(Date.now() + this.deadlineMs) });
    this.runs.set(runId, run);
    this.emit(run, { type: "discovery.started", payload: { goal: input.goal } });
    run.done = this.execute(run, input)
      .catch(() => {
        run.result = { ...run.result, status: "failed", limitations: [...run.result.limitations, "Discovery failed unexpectedly; nothing was guessed."] };
      })
      .then(() => run.persisted)
      .then(() => void (run.finishedAt = this.clock()));
    return { runId };
  }

  /** Test/dev helper: resolves when the run has finished. */
  async wait(runId: Id): Promise<DiscoveryResult | null> {
    const r = this.runs.get(runId);
    if (!r) return null;
    await r.done;
    return r.result;
  }

  isAuthorized(actor: Actor, runId: Id) {
    return this.runs.get(runId)?.senderId === actorId(actor);
  }

  /** True while this process holds the run (live events can be followed). */
  isLive(runId: Id) {
    return this.runs.has(runId);
  }

  /** The sender's run from memory or the store; null for anyone else. */
  async find(actor: Actor, runId: Id): Promise<Omit<StoredRun, "senderId"> | null> {
    const r = this.runs.get(runId);
    if (r) return r.senderId === actorId(actor) ? { result: r.result, routeLabels: r.routeLabels } : null;
    const stored = await this.deps.store?.load(runId).catch(() => null);
    return stored && stored.senderId === actorId(actor) ? { result: stored.result, routeLabels: stored.routeLabels } : null;
  }

  /** Persisted events after `afterSeq`, for replays served by another instance or after a restart. */
  async storedEvents(actor: Actor, runId: Id, afterSeq: number): Promise<GooseEvent[]> {
    if (!(await this.find(actor, runId)) || !this.deps.store) return [];
    return this.deps.store.events(runId, actorId(actor), afterSeq);
  }

  async getResults(actor: Actor, runId: Id): Promise<DiscoveryResult> {
    const found = await this.find(actor, runId);
    if (!found) throw new Error("Run not found");
    return found.result;
  }

  /** Labels for each candidate path's intermediary, keyed by refKey. Sender only. */
  async routeLabels(actor: Actor, runId: Id): Promise<Record<string, string>> {
    return (await this.find(actor, runId))?.routeLabels ?? {};
  }

  async cancel(actor: Actor, runId: Id): Promise<void> {
    const r = this.runs.get(runId);
    if (!r || r.senderId !== actorId(actor) || r.result.status !== "running") return;
    r.cancelledByUser = true;
    r.controller.abort();
  }

  private clock() {
    return (this.deps.now?.() ?? new Date()).getTime();
  }

  private prune() {
    const cutoff = this.clock() - RETAIN_FINISHED_MS;
    for (const [id, r] of this.runs) {
      if (r.finishedAt === null || r.finishedAt > cutoff) continue;
      this.runs.delete(id);
      this.deps.events.forget?.(id);
    }
  }

  private get deadlineMs() {
    return Math.min(this.deps.deadlineMs ?? DISCOVERY_LIMITS.deadlineMs, DISCOVERY_LIMITS.deadlineMs);
  }

  private emit(run: Run, e: Omit<NewDiscoveryEvent, "runId" | "scope">) {
    this.record(run, { ...e, runId: run.result.runId, scope: [run.senderId] } as NewDiscoveryEvent);
  }

  private record(run: Run, e: NewDiscoveryEvent) {
    const full = this.deps.events.publish(e);
    const store = this.deps.store;
    if (store) run.persisted = run.persisted.then(() => store.appendEvent(full)).catch(() => {});
  }

  private async execute(run: Run, input: DiscoveryGoal) {
    const started = Date.now();
    const { runId } = run.result;
    const { senderId } = run;
    // The sender says how many people they want; that's how many strong matches end the search.
    const wanted = Math.min(input.audience.wantedCount ?? DEFAULT_LOCAL_CONFIG.sufficiencyThreshold, DEFAULT_LOCAL_CONFIG.maxResults);
    const config = { ...DEFAULT_LOCAL_CONFIG, sufficiencyThreshold: wanted };
    const local = await searchLocal({ senderId, audience: input.audience }, this.deps.graph, { now: this.deps.now?.(), config });
    this.emit(run, { type: "discovery.local.completed", payload: { strongMatchCount: local.strongMatchCount, candidateCount: local.candidates.length } });
    const limitations: string[] = this.deps.graph.isFixture ? ["Fixture data: not real people."] : [];
    run.routeLabels = { ...local.routeLabels };
    let candidates = local.candidates;
    let fallbackUsed = false;
    let partial = false;
    const usage = { providerRequests: 0, modelCalls: 0, workers: 0, elapsedMs: 0 };

    if (!local.sufficient) {
      const shortfall = wanted - local.strongMatchCount;
      if (!local.hasRoutes) limitations.push("You have no friends or mutuals on Goose yet, so there is no one to ask.");
      else if (!this.deps.fallback) limitations.push("Research is unavailable right now; showing friends-of-friends only.");
      else {
        fallbackUsed = true;
        this.emit(run, { type: "discovery.fallback.started", payload: { shortfall } });
        const timer = setTimeout(() => run.controller.abort(), this.deadlineMs);
        try {
          const out = await this.deps.fallback({ runId, senderId, audience: input.audience, local, shortfall, signal: run.controller.signal, deadlineAt: started + this.deadlineMs, emit: (e) => this.record(run, e) });
          candidates = mergeCandidates(local.candidates, out.candidates, DEFAULT_LOCAL_CONFIG.maxResults);
          limitations.push(...out.limitations);
          Object.assign(run.routeLabels, out.routeLabels);
          Object.assign(usage, { providerRequests: out.providerRequests, modelCalls: out.modelCalls, workers: out.workers });
          partial = out.partial;
        } finally {
          clearTimeout(timer);
        }
      }
    }

    // Always offer the closest reachable people when nobody (or nobody of one kind) matched:
    // one friend-of-a-friend on Goose and one person off Goose a friend could pass it on to.
    if (!run.cancelledByUser) {
      const pool = [...local.nearby, ...local.candidates.filter((c) => !candidates.some((x) => x.candidateRowId === c.candidateRowId))];
      const closest = await addClosest({ audience: input.audience, current: candidates, nearby: pool, max: DEFAULT_LOCAL_CONFIG.maxResults, chooser: this.deps.closest, signal: run.controller.signal }).catch(() => null);
      if (closest?.added.length) {
        candidates = closest.candidates;
        usage.modelCalls += this.deps.closest ? 1 : 0;
        limitations.push(candidates.some((c) => c.isStrong) ? "Some people shown are the closest Goose found, not exact matches." : "No exact matches yet. These are the closest people your friends can reach.");
      }
    }

    const strongMatchCount = candidates.filter((c) => c.isStrong).length;
    // Cached social edges are database rows, so only a research run makes a result hybrid.
    const source = fallbackUsed ? (local.candidates.length ? "hybrid" : "external") : "local";
    if (!candidates.length) limitations.push("No reachable people matched yet. A friend could pass your message on by hand.");
    usage.elapsedMs = Date.now() - started;
    const status = run.cancelledByUser ? "cancelled" : !candidates.length ? "empty" : partial ? "partial" : "completed";
    let result: DiscoveryResult = { runId, status, source, candidates, strongMatchCount, fallbackUsed, limitations: [...new Set(limitations)], usage };
    if (this.deps.store) {
      const explored = Object.keys(run.routeLabels).filter((k) => !(k in local.routeLabels));
      try {
        result = await this.deps.store.finish(senderId, result, explored);
      } catch {
        result = { ...result, limitations: [...result.limitations, "Results could not be saved; they stay visible on this page only."] };
      }
    }
    run.result = result;
    if (run.cancelledByUser) this.emit(run, { type: "discovery.cancelled", payload: { reason: "user" } });
    else this.emit(run, { type: "discovery.completed", payload: { strongMatchCount, source } });
  }
}

/** Strong local matches stay first; duplicates merge their paths; fallback fills the rest. */
export function mergeCandidates(local: Candidate[], external: Candidate[], max: number): Candidate[] {
  const byKey = new Map<string, Candidate>();
  for (const c of [...local, ...external]) {
    const k = refKey(c.ref);
    const prev = byKey.get(k);
    if (!prev) {
      byKey.set(k, { ...c, paths: [...c.paths] });
      continue;
    }
    const seen = new Set(prev.paths.map((p) => JSON.stringify(p.intermediary) + p.edgeKind));
    const evidence = prev.evidence.length >= c.evidence.length ? prev.evidence : c.evidence;
    byKey.set(k, {
      ...(c.relevance > prev.relevance ? c : prev),
      paths: [...prev.paths, ...c.paths.filter((p) => !seen.has(JSON.stringify(p.intermediary) + p.edgeKind))],
      evidence,
      isStrong: prev.isStrong || c.isStrong,
    });
  }
  return rankCandidates([...byKey.values()]).slice(0, max);
}
