/**
 * Real BottleService (owner: Wajeeh, W2). Spec §1, §2 steps 4–5 and 9, §7.
 *
 * - Only a signed-in profile can release. Guests never send bottles.
 * - Release is idempotent per (sender, idempotencyKey) and retry-safe: if delivery
 *   creation fails after the bottle is active, the same key retries it instead of
 *   creating a second bottle or claiming deliveries that do not exist.
 * - Selected candidates are re-validated against the sender's own discovery run.
 *   The client's copy of a candidate is never trusted.
 * - Expiry is checked against server time on release and every read; the transition
 *   to `expired`/`withdrawn` is conditional so each event is emitted once.
 */
import {
  ReleaseInput, type Actor, type Bottle, type BottleService, type Candidate, type DeliveryService, type DiscoveryService,
  type GooseEvent,
} from "@/shared/contracts";
import { isUnsavedCandidatesError } from "@/server/delivery/errors";
import { BottleError } from "./errors";
import { ExpiryError, assertExpiryWindow, isPastExpiry } from "./expiry";
import type { BottleRecord, BottleRepo } from "./repo";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type NewGooseEvent = DistributiveOmit<GooseEvent, "id" | "seq" | "createdAt">;
/** Anything that can publish canonical events (InMemoryEventBus in dev, the DB outbox in production). */
export interface EventPublisher {
  publish(event: NewGooseEvent): unknown;
}

export type BottleServiceDeps = {
  repo: BottleRepo;
  discovery: Pick<DiscoveryService, "getResults">;
  delivery: Pick<DeliveryService, "createDeliveries"> & {
    /** J2: close open forward requests and unredeemed links after withdraw/expiry. Conversations stay. */
    revokeForBottle?: (bottleId: string) => Promise<void>;
  };
  events: EventPublisher;
  now?: () => Date;
  newId?: () => string;
  /** Most bottles one sender may release in any rolling 24 hours. Default: `releasesPerDayFromEnv()`. */
  releasesPerDay?: number;
};

export const DEFAULT_RELEASES_PER_DAY = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

/** GOOSE_BOTTLES_PER_DAY (1–1000), else the default. Keeps one account from spraying bottles at many people. */
export function releasesPerDayFromEnv(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.GOOSE_BOTTLES_PER_DAY);
  return Number.isInteger(n) && n >= 1 && n <= 1000 ? n : DEFAULT_RELEASES_PER_DAY;
}

export type Liveness = { live: true; bottle: Bottle } | { live: false; reason: "not_found" | "expired" | "withdrawn" | "draft" };

const toBottle = (r: BottleRecord): Bottle => ({
  id: r.id, senderId: r.senderId, body: r.body, audienceDescription: r.audienceDescription, discoveryRunId: r.discoveryRunId,
  createdAt: r.createdAt, releasedAt: r.releasedAt, expiresAt: r.expiresAt, withdrawnAt: r.withdrawnAt, status: r.status,
});

function requireProfile(actor: Actor): string {
  if (actor.kind !== "profile") throw new BottleError("forbidden", "only signed-in Goose users can send bottles");
  return actor.profileId;
}

/** Rules every selected candidate must satisfy, regardless of what discovery returned. */
export function validateCandidate(c: Candidate, senderId: string): string | null {
  if (c.ref.kind === "profile" && c.ref.profileId === senderId) return "cannot send a bottle to yourself";
  if (c.paths.length === 0) return "candidate has no route";
  for (const p of c.paths) {
    if (p.intermediary.kind === "profile" && p.intermediary.profileId === senderId) return "route cannot pass through the sender";
  }
  if (c.deliveryChannel === "in_app" && c.ref.kind !== "profile") return "only Goose users can receive in-app deliveries";
  if (c.ref.kind === "external" && c.deliveryChannel !== "forwarded") return "external people are reached only by intermediary forwarding";
  if (c.evidence.length === 0) return "candidate has no evidence";
  return null;
}

export class RealBottleService implements BottleService {
  private now: () => Date;
  private newId: () => string;

  constructor(private deps: BottleServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.newId = deps.newId ?? (() => crypto.randomUUID());
  }

  async release(actor: Actor, raw: ReleaseInput) {
    const senderId = requireProfile(actor);
    const parsed = ReleaseInput.safeParse(raw);
    if (!parsed.success) throw new BottleError("invalid", parsed.error.issues[0]?.message ?? "invalid release");
    const input = parsed.data;

    const prior = await this.deps.repo.findByIdempotencyKey(senderId, input.idempotencyKey);
    if (prior) return this.resumeRelease(actor, prior);

    const body = input.draft.body.trim();
    if (!body) throw new BottleError("invalid", "message is empty");
    const now = this.now();
    try {
      assertExpiryWindow(new Date(input.expiresAt), now);
    } catch (e) {
      throw new BottleError("invalid", e instanceof ExpiryError ? e.message : "invalid expiry");
    }

    await this.assertUnderDailyLimit(senderId, now);
    const candidates = await this.resolveCandidates(actor, senderId, input);
    const record: BottleRecord = {
      id: this.newId(), senderId, body, audienceDescription: input.draft.audienceDescription.trim(),
      discoveryRunId: input.draft.discoveryRunId, createdAt: now.toISOString(), releasedAt: now.toISOString(),
      expiresAt: new Date(input.expiresAt).toISOString(), withdrawnAt: null, status: "active",
      idempotencyKey: input.idempotencyKey, deliveriesCreatedAt: null, deliveryCount: candidates.length,
      selectedCandidateRowIds: candidates.map((c) => c.candidateRowId),
    };
    try {
      await this.deps.repo.insert(record);
    } catch {
      // Lost a race with the same idempotency key: return the winner.
      const winner = await this.deps.repo.findByIdempotencyKey(senderId, input.idempotencyKey);
      if (winner) return { bottleId: winner.id, status: winner.status };
      throw new BottleError("unavailable", "could not save bottle");
    }
    // bottle.released always comes before any delivery/forward event for this bottle.
    this.deps.events.publish({ type: "bottle.released", bottleId: record.id, scope: [senderId], payload: { expiresAt: record.expiresAt!, deliveryCount: candidates.length } });
    await this.createDeliveries(record, candidates);
    return { bottleId: record.id, status: record.status };
  }

  /** Rolling 24 h cap per sender. Withdrawn and expired bottles still count: they were released. */
  private async assertUnderDailyLimit(senderId: string, now: Date) {
    const limit = this.deps.releasesPerDay ?? releasesPerDayFromEnv();
    const since = now.getTime() - DAY_MS;
    const recent = (await this.deps.repo.listBySender(senderId)).filter((b) => b.releasedAt && new Date(b.releasedAt).getTime() > since);
    if (recent.length >= limit) {
      throw new BottleError("rate_limited", `You've released ${limit} bottles in the last 24 hours. Let these ones travel first.`);
    }
  }

  /** Same idempotency key again: finish any delivery step still owed, never duplicate. */
  private async resumeRelease(actor: Actor, prior: BottleRecord) {
    const fresh = await this.refresh(prior);
    if (fresh.status === "active" && fresh.deliveriesCreatedAt === null) {
      const candidates = await this.resolveCandidates(actor, fresh.senderId, {
        selectedCandidateRowIds: fresh.selectedCandidateRowIds, draft: { discoveryRunId: fresh.discoveryRunId },
      });
      await this.createDeliveries(fresh, candidates);
    }
    return { bottleId: fresh.id, status: fresh.status };
  }

  private async createDeliveries(record: BottleRecord, candidates: Candidate[]) {
    try {
      await this.deps.delivery.createDeliveries(record.id, candidates);
      // createDeliveries returns only rows created by *this* call (a retry returns fewer), so the
      // count is the validated selection: one delivery per selected candidate.
      await this.deps.repo.update(record.id, { deliveriesCreatedAt: this.now().toISOString(), deliveryCount: candidates.length });
    } catch (e) {
      // Discovery never saved these candidates (J2 checks before writing anything). A retry re-reads
      // the same result and can't succeed, so tell the sender to search again rather than retry.
      if (isUnsavedCandidatesError(e)) throw new BottleError("conflict", (e as Error).message);
      // Bottle stays active with deliveriesCreatedAt = null; retrying with the same key finishes it.
      throw new BottleError("unavailable", "bottle saved, but delivery is not set up yet. Retry to finish.");
    }
  }

  private async resolveCandidates(
    actor: Actor,
    senderId: string,
    input: { selectedCandidateRowIds: string[]; draft: { discoveryRunId: string | null } },
  ): Promise<Candidate[]> {
    const ids = input.selectedCandidateRowIds;
    // A bottle with nobody to carry it to would make the goose depart on invented activity.
    // The "ask a friend to forward" fallback needs a forward-request contract first (J2).
    if (ids.length === 0) throw new BottleError("invalid", "pick at least one person to send this to");
    if (new Set(ids).size !== ids.length) throw new BottleError("invalid", "duplicate candidate selected");
    if (!input.draft.discoveryRunId) throw new BottleError("invalid", "candidates need a discovery run");
    let result;
    try {
      result = await this.deps.discovery.getResults(actor, input.draft.discoveryRunId);
    } catch {
      throw new BottleError("not_found", "discovery run not found");
    }
    if (result.status === "running") throw new BottleError("conflict", "discovery is still running");
    const byId = new Map(result.candidates.map((c) => [c.candidateRowId, c]));
    return ids.map((id) => {
      const c = byId.get(id);
      if (!c) throw new BottleError("invalid", "selected candidate not in discovery run");
      const problem = validateCandidate(c, senderId);
      if (problem) throw new BottleError("invalid", problem);
      return c;
    });
  }

  async withdraw(actor: Actor, bottleId: string) {
    const senderId = requireProfile(actor);
    const r = await this.deps.repo.get(bottleId);
    if (!r || r.senderId !== senderId) throw new BottleError("not_found", "bottle not found");
    const fresh = await this.refresh(r);
    if (fresh.status !== "active") return; // already withdrawn or expired: nothing to revoke
    const done = await this.deps.repo.transition(bottleId, "active", { status: "withdrawn", withdrawnAt: this.now().toISOString() });
    if (done) {
      this.deps.events.publish({ type: "bottle.withdrawn", bottleId, scope: [senderId], payload: {} });
      await this.revoke(bottleId);
    }
  }

  /** Best effort: delivery re-checks liveness on server time anyway, so a failure here never reopens access. */
  private async revoke(bottleId: string) {
    try {
      await this.deps.delivery.revokeForBottle?.(bottleId);
    } catch (e) {
      console.warn(`[bottles] revokeForBottle(${bottleId}) failed; delivery still enforces liveness`, e);
    }
  }

  async get(actor: Actor, bottleId: string) {
    const senderId = requireProfile(actor);
    const r = await this.deps.repo.get(bottleId);
    if (!r || r.senderId !== senderId) throw new BottleError("not_found", "bottle not found");
    return toBottle(await this.refresh(r));
  }

  async listMine(actor: Actor) {
    const senderId = requireProfile(actor);
    const rows = await this.deps.repo.listBySender(senderId);
    return Promise.all(rows.map(async (r) => toBottle(await this.refresh(r))));
  }

  /**
   * For DeliveryService (J2): call inside every redeem and first reply.
   * Expiry blocks new deliveries and first replies, never existing conversations.
   */
  async checkLive(bottleId: string): Promise<Liveness> {
    const r = await this.deps.repo.get(bottleId);
    if (!r) return { live: false, reason: "not_found" };
    const fresh = await this.refresh(r);
    if (fresh.status === "active") return { live: true, bottle: toBottle(fresh) };
    return { live: false, reason: fresh.status };
  }

  /** Sweep for a cron or the realtime worker. Lazy reads expire bottles too; this just makes the event timely. */
  async expireDue(): Promise<number> {
    let n = 0;
    for (const r of await this.deps.repo.listDue(this.now())) if (await this.expire(r)) n++;
    return n;
  }

  private async refresh(r: BottleRecord): Promise<BottleRecord> {
    if (r.status === "active" && isPastExpiry(r.expiresAt, this.now())) return (await this.expire(r)) ?? (await this.deps.repo.get(r.id))!;
    return r;
  }

  private async expire(r: BottleRecord): Promise<BottleRecord | null> {
    const done = await this.deps.repo.transition(r.id, "active", { status: "expired" });
    if (done) {
      this.deps.events.publish({ type: "bottle.expired", bottleId: r.id, scope: [r.senderId], payload: {} });
      await this.revoke(r.id);
    }
    return done;
  }
}
