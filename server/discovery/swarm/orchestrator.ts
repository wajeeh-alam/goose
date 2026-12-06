import type { AudienceSpec, Candidate, CandidatePath, Id } from "@/shared/contracts";
import type { DiscoveryEvent } from "@/server/discovery/local/events";
import type { DiscoveryGraph } from "@/server/discovery/local/graph";
import { scoreAgainstAudience } from "@/server/discovery/local/scoring";
import { candidateRowId, explain, type LocalSearchResult } from "@/server/discovery/local/search";
import type { BudgetCounter } from "@/server/providers/budget";
import type { BudgetedProvider } from "@/server/providers/service";
import { selectIntermediaries } from "./intermediaries";
import type { ModelConfig } from "./model";
import { CandidateRegistry, type IntermediaryInfo, type Limitation } from "./registry";
import type { LinkedPage } from "./link";
import { MIN_RELEVANCE, newWorkerState, STRONG_RELEVANCE, type WorkerContext } from "./tools";
import { runWorker, type WorkerOutcome } from "./worker";

type Payload<T extends DiscoveryEvent["type"]> = Extract<DiscoveryEvent, { type: T }>["payload"];
export type Emit = <T extends DiscoveryEvent["type"]>(type: T, payload: Payload<T>) => unknown;

export interface SwarmInput {
  senderId: Id;
  audience: AudienceSpec;
  shortfall: number;
  local: LocalSearchResult;
  graph: DiscoveryGraph;
  providers: BudgetedProvider;
  model: ModelConfig | null;
  emit: Emit;
  /** Aborted by user cancel or the run deadline. */
  signal: AbortSignal;
  now: () => Date;
  /** Enables `research_link` when set. */
  fetchLink?: ((url: string) => Promise<LinkedPage>) | null;
}

export interface SwarmResult {
  candidates: Candidate[];
  limitations: Limitation[];
  workersLaunched: number;
  partial: boolean;
  /** Candidate-path intermediary (refKey) → label the sender knows. */
  routeLabels: Record<string, string>;
}

const LIMIT_EVENT: Record<BudgetCounter | "deadline", string | null> = {
  providerRequests: "provider_requests",
  firstDegreeBios: "first_degree_bios",
  secondDegreeBios: "second_degree_bios",
  mediaPages: "media_pages",
  deadline: "deadline",
  interestSignalPages: null,
  linkedPageReads: null,
};

/**
 * One orchestrator, at most three workers, one intermediary network each (spec §5.2). Runs
 * only to fill the shortfall left by the local gate. Workers share one cache, ledger and
 * candidate registry; the backend verifies every path and recomputes every piece of evidence.
 */
export async function runSwarm(input: SwarmInput): Promise<SwarmResult> {
  const { providers, emit } = input;
  const ledger = providers.ledger;
  const limitations: Limitation[] = [];
  const announced = new Set<string>();
  const pending: Promise<unknown>[] = [];
  const announce = (limit: string | null) => {
    if (!limit || announced.has(limit)) return;
    announced.add(limit);
    pending.push(Promise.resolve(emit("discovery.budget.exhausted", { limit })));
  };
  ledger.onDenied((l) => announce(LIMIT_EVENT[l]));

  const selection = await selectIntermediaries({
    senderId: input.senderId,
    audience: input.audience,
    local: input.local,
    graph: input.graph,
    providers,
    model: input.model,
    maxIntermediaries: ledger.limits.intermediaries,
    signal: input.signal,
  });
  limitations.push(...selection.limitations);
  const selected = selection.selected.slice(0, 3);
  const routeLabels = Object.fromEntries(selected.map((s) => [s.profileId ? `p:${s.profileId}` : `x:instagram:${s.externalId}`, s.label]));
  for (const s of selected) {
    await emit("discovery.intermediary.selected", { slot: s.slot, intermediaryLabel: s.label });
  }
  if (selected.length === 0 || input.signal.aborted) {
    await Promise.all(pending);
    // Stopped while still choosing networks (deadline or cancel): research didn't finish, so the run is partial.
    if (input.signal.aborted && input.signal.reason !== "user") {
      limitations.push({ code: "deadline_reached", message: "Research hit its time limit; showing what was verified so far." });
    }
    const partial = input.signal.aborted || limitations.some((l) => l.code === "provider_failed");
    return { candidates: [], limitations, workersLaunched: 0, partial, routeLabels };
  }

  const registry = new CandidateRegistry(input.now);
  const excluded = new Set<string>([...selection.firstDegreeExternalIds, ...selected.map((s) => s.externalId)]);
  if (selection.senderExternalId) excluded.add(selection.senderExternalId);
  for (const id of input.local.excludedExternalIds) excluded.add(id);
  const excludedProfiles = new Set(input.local.excludedProfileIds);
  const filterTargets = async (ids: string[]) => {
    const ok = new Set<string>();
    for (const id of ids) {
      const linked = await input.graph.profileForExternal(id);
      if (linked) {
        if (excludedProfiles.has(linked)) continue;
        const [p] = await input.graph.profiles([linked]);
        if (p && !p.discoverable) continue;
      }
      ok.add(id);
    }
    return ok;
  };

  const workerIds = selected.map((s) => `w${s.slot}`);
  ledger.allocate(workerIds, "secondDegreeBios");
  // 45 media pages total: 30 for intermediary shortlists, 15 for candidates (spec §5.1).
  ledger.allocate(workerIds, "mediaPages", 15);

  const contexts = selected.map(
    (s): WorkerContext => ({
      workerId: `w${s.slot}`,
      intermediary: s,
      audience: input.audience,
      providers,
      registry,
      filterTargets,
      excludedExternalIds: excluded,
      state: newWorkerState(),
      fetchLink: input.fetchLink ?? null,
    }),
  );

  const settled = await Promise.allSettled(
    contexts.map(async (ctx) => {
      const slot = ctx.intermediary.slot;
      await emit("discovery.worker.started", { workerId: ctx.workerId, slot });
      const outcome = await runWorker(ctx, {
        model: input.model ? { client: input.model.client, name: input.model.workerModel } : null,
        maxToolRounds: ledger.limits.toolRoundsPerWorker,
        postShortlist: 5,
        signal: input.signal,
        onProgress: () =>
          emit("discovery.worker.progress", {
            workerId: ctx.workerId,
            profilesScanned: ctx.state.mutualsFound,
            candidatesFound: ctx.state.shortlist.size,
            partialNetwork: ctx.state.partialNetwork,
          }),
        onToolRoundsExhausted: () => announce("tool_rounds"),
      });
      await reportWorker(emit, ctx, outcome);
      return { ctx, outcome };
    }),
  );

  const picked = new Set<string>();
  let partial = false;
  for (const s of settled) {
    if (s.status === "rejected") {
      limitations.push({ code: "worker_failed", message: "One research worker stopped unexpectedly." });
      partial = true;
      continue;
    }
    const { ctx, outcome } = s.value;
    limitations.push(...ctx.state.limitations);
    if (outcome.status === "failed" || ctx.state.budgetHit) partial = true;
    if (outcome.status === "failed" && outcome.failReason === "timeout") {
      limitations.push({ code: "deadline_reached", message: "Research hit its time limit; showing what was verified so far." });
    }
    for (const id of outcome.candidateIds) picked.add(id);
  }
  if (announced.has("provider_requests") || announced.has("second_degree_bios")) {
    limitations.push({ code: "budget_exhausted", message: "Research used its whole budget; some people weren't checked." });
    partial = true;
  }
  await Promise.all(pending);

  const selectedById = new Map(selected.map((s) => [s.externalId, s]));
  const candidates = [...picked].flatMap((id) => buildCandidate(id, registry, selectedById, input));
  return { candidates, limitations, workersLaunched: selected.length, partial: partial || input.signal.aborted, routeLabels };
}

async function reportWorker(emit: Emit, ctx: WorkerContext, outcome: WorkerOutcome) {
  const slot = ctx.intermediary.slot;
  if (outcome.status === "failed") {
    await emit("discovery.worker.failed", { workerId: ctx.workerId, slot, reason: FAIL_REASON[outcome.failReason ?? "provider_error"] });
    return;
  }
  const strong = outcome.candidateIds.filter((id) => {
    const s = scoreAgainstAudience(ctx.audience, ctx.registry.fieldsFor(id));
    return s.relevance >= STRONG_RELEVANCE && s.evidence.length > 0;
  }).length;
  await emit("discovery.worker.completed", {
    workerId: ctx.workerId,
    slot,
    candidatesFound: strong,
  });
}

const FAIL_REASON = {
  cancelled: "timeout",
  timeout: "timeout",
  provider_error: "provider_error",
  model_error: "model_error",
  private_network: "inaccessible",
  budget: "provider_error",
} as const;

const ROUTE_STRENGTH = { friendship: 0.6, observed_mutual: 0.45 } as const;

function buildCandidate(id: string, registry: CandidateRegistry, selectedById: Map<string, IntermediaryInfo>, input: SwarmInput): Candidate[] {
  const c = registry.get(id);
  if (!c) return [];
  // Only routes through an assigned intermediary's observed mutual list: exactly two edges.
  const routes = [...c.via.values()].filter((v) => selectedById.get(v.externalId) === v);
  if (routes.length === 0) return [];
  const paths: CandidatePath[] = routes.map((v) => ({
    intermediary: v.profileId ? { kind: "profile", profileId: v.profileId } : { kind: "external", platform: "instagram", externalId: v.externalId },
    edgeKind: "observed_mutual",
    verified: false,
  }));
  const s = scoreAgainstAudience(input.audience, registry.fieldsFor(id));
  if (s.relevance < MIN_RELEVANCE || s.evidence.length === 0) return [];
  const ref = { kind: "external" as const, platform: "instagram", externalId: id };
  return [
    {
      candidateRowId: candidateRowId(ref),
      ref,
      displayLabel: `@${c.username}`,
      paths,
      evidence: s.evidence,
      relevance: s.relevance,
      routeStrength: Math.max(...routes.map((v) => ROUTE_STRENGTH[v.edge])),
      confidence: Math.round(Math.min(1, s.evidence.length * 0.35 + (s.matchedTags.length ? 0.3 : 0)) * 1000) / 1000,
      isStrong: s.relevance >= STRONG_RELEVANCE && s.evidence.length > 0,
      missingSignals: s.missingSignals,
      explanation: explain(s.matchedTags, routes.map((v) => v.label), false),
      deliveryChannel: "forwarded",
    },
  ];
}
