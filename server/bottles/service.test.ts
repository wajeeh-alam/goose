import { describe, expect, it } from "vitest";
import { GooseEvent, type Candidate, type Delivery, type ReleaseInput } from "@/shared/contracts";
import { FIXTURE_ACTORS, InMemoryEventBus, FakeDiscoveryService, SCENARIOS } from "@/shared/fixtures";
import { failUnsavedCandidates } from "@/server/delivery/errors";
import { BottleError } from "./errors";
import { InMemoryBottleRepo } from "./repo";
import { RealBottleService, validateCandidate } from "./service";

const T0 = new Date("2026-12-05T18:00:00.000Z");
const inHours = (h: number, from = T0) => new Date(from.getTime() + h * 3600_000).toISOString();

function setup(opts: { failDeliveries?: number; unsavedCandidates?: boolean; releasesPerDay?: number } = {}) {
  let clock = T0;
  const now = () => clock;
  const bus = new InMemoryEventBus(now);
  const discovery = new FakeDiscoveryService({ bus });
  const calls: Array<{ bottleId: string; candidates: Candidate[] }> = [];
  let failures = opts.failDeliveries ?? 0;
  const revoked: string[] = [];
  const delivery = {
    async revokeForBottle(bottleId: string) {
      revoked.push(bottleId);
    },
    async createDeliveries(bottleId: string, candidates: Candidate[]): Promise<Delivery[]> {
      if (opts.unsavedCandidates) failUnsavedCandidates();
      if (failures > 0) {
        failures--;
        throw new Error("delivery down");
      }
      calls.push({ bottleId, candidates });
      return candidates.map((c, i) => ({
        id: `d${i}`, bottleId, channel: c.deliveryChannel, recipientProfileId: c.ref.kind === "profile" ? c.ref.profileId : null,
        recipientGuestId: null, intermediaryProfileId: null, forwardRequestId: null, candidateRowId: c.candidateRowId,
        status: c.deliveryChannel === "in_app" ? "sent" : "pending_forward", createdAt: clock.toISOString(), repliedAt: null,
      }));
    },
  };
  let n = 0;
  const service = new RealBottleService({ repo: new InMemoryBottleRepo(), discovery, delivery, events: bus, now, newId: () => `bottle_${++n}`, releasesPerDay: opts.releasesPerDay });
  return { service, bus, discovery, calls, revoked, advance: (ms: number) => (clock = new Date(clock.getTime() + ms)) };
}

async function discovered(s: ReturnType<typeof setup>, scenario: keyof typeof SCENARIOS = "sufficient") {
  const { runId } = await s.discovery.search(FIXTURE_ACTORS.sender, SCENARIOS[scenario].input);
  return { runId, result: await s.discovery.getResults(FIXTURE_ACTORS.sender, runId) };
}

/** A valid release with one real candidate from a fresh discovery run. */
async function withOne(s: ReturnType<typeof setup>, over: Partial<ReleaseInput> = {}) {
  const { runId, result } = await discovered(s);
  return releaseInput(runId, [result.candidates[0].candidateRowId], over);
}

const releaseInput = (runId: string | null, ids: string[], over: Partial<ReleaseInput> = {}): ReleaseInput => ({
  draft: { body: "Anyone just enjoy building weird things?", audienceDescription: "people who build odd things", discoveryRunId: runId },
  selectedCandidateRowIds: ids,
  expiresAt: inHours(24),
  idempotencyKey: "key-00000001",
  ...over,
});

describe("RealBottleService.release", () => {
  it("releases, emits bottle.released before deliveries, and hands validated candidates to delivery", async () => {
    const s = setup();
    const { runId, result } = await discovered(s);
    const ids = result.candidates.slice(0, 2).map((c) => c.candidateRowId);
    const { bottleId, status } = await s.service.release(FIXTURE_ACTORS.sender, releaseInput(runId, ids));
    expect(status).toBe("active");
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].candidates.map((c) => c.candidateRowId)).toEqual(ids);
    const released = s.bus.all().filter((e) => e.type === "bottle.released");
    expect(released).toHaveLength(1);
    expect(GooseEvent.parse(released[0])).toMatchObject({ bottleId, scope: ["demo_sender"], payload: { deliveryCount: 2 } });
    const b = await s.service.get(FIXTURE_ACTORS.sender, bottleId);
    expect(b.releasedAt).toBe(T0.toISOString());
    expect(b.expiresAt).toBe(inHours(24));
  });

  it("is idempotent per sender and key", async () => {
    const s = setup();
    const { runId, result } = await discovered(s);
    const input = releaseInput(runId, [result.candidates[0].candidateRowId]);
    const a = await s.service.release(FIXTURE_ACTORS.sender, input);
    const b = await s.service.release(FIXTURE_ACTORS.sender, input);
    expect(b.bottleId).toBe(a.bottleId);
    expect(s.calls).toHaveLength(1);
    expect(s.bus.all().filter((e) => e.type === "bottle.released")).toHaveLength(1);
    expect(await s.service.listMine(FIXTURE_ACTORS.sender)).toHaveLength(1);
  });

  it("tells the sender to search again when discovery never saved the candidates", async () => {
    const s = setup({ unsavedCandidates: true });
    const { runId, result } = await discovered(s);
    const input = releaseInput(runId, [result.candidates[0].candidateRowId]);
    const err = await s.service.release(FIXTURE_ACTORS.sender, input).catch((e) => e);
    expect(err).toBeInstanceOf(BottleError);
    expect(err).toMatchObject({ code: "conflict", message: expect.stringMatching(/Search again/) });
    expect(err.message).not.toMatch(/Retry/);
    // Retrying with the same key re-reads the same unsaved result: same answer, never "retry".
    await expect(s.service.release(FIXTURE_ACTORS.sender, input)).rejects.toMatchObject({ code: "conflict" });
    expect(s.calls).toHaveLength(0);
  });

  it("retries a failed delivery step with the same key instead of duplicating", async () => {
    const s = setup({ failDeliveries: 1 });
    const { runId, result } = await discovered(s);
    const input = releaseInput(runId, [result.candidates[0].candidateRowId]);
    await expect(s.service.release(FIXTURE_ACTORS.sender, input)).rejects.toMatchObject({ code: "unavailable" });
    expect(s.calls).toHaveLength(0);
    const again = await s.service.release(FIXTURE_ACTORS.sender, input);
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].bottleId).toBe(again.bottleId);
    expect(await s.service.listMine(FIXTURE_ACTORS.sender)).toHaveLength(1);
    // A third call has nothing left to do.
    await s.service.release(FIXTURE_ACTORS.sender, input);
    expect(s.calls).toHaveLength(1);
  });

  it("rejects guests, past or too-distant expiry, and candidates not in the run", async () => {
    const s = setup();
    const { runId, result } = await discovered(s);
    const id = result.candidates[0].candidateRowId;
    await expect(s.service.release(FIXTURE_ACTORS.guest, releaseInput(runId, [id]))).rejects.toMatchObject({ code: "forbidden" });
    await expect(s.service.release(FIXTURE_ACTORS.sender, releaseInput(runId, [id], { expiresAt: inHours(-1) }))).rejects.toMatchObject({ code: "invalid" });
    await expect(s.service.release(FIXTURE_ACTORS.sender, releaseInput(runId, [id], { expiresAt: inHours(24 * 30) }))).rejects.toMatchObject({ code: "invalid" });
    await expect(s.service.release(FIXTURE_ACTORS.sender, releaseInput(runId, ["cand_demo_third_hop"]))).rejects.toMatchObject({ code: "invalid" });
    await expect(s.service.release(FIXTURE_ACTORS.sender, releaseInput(runId, [id, id]))).rejects.toMatchObject({ code: "invalid" });
    await expect(s.service.release(FIXTURE_ACTORS.sender, releaseInput(null, [id]))).rejects.toMatchObject({ code: "invalid" });
    await expect(s.service.release(FIXTURE_ACTORS.sender, releaseInput(runId, [id], { draft: { body: "   ", audienceDescription: "x", discoveryRunId: runId } }))).rejects.toBeInstanceOf(BottleError);
    expect(s.calls).toHaveLength(0);
    expect(s.bus.all().some((e) => e.type === "bottle.released")).toBe(false);
  });

  it("refuses a bottle with no recipients, so the goose never departs on nothing", async () => {
    const s = setup();
    const { runId } = await discovered(s);
    await expect(s.service.release(FIXTURE_ACTORS.sender, releaseInput(runId, []))).rejects.toMatchObject({ code: "invalid" });
    await expect(s.service.release(FIXTURE_ACTORS.sender, releaseInput(null, []))).rejects.toMatchObject({ code: "invalid" });
    expect(s.bus.all().some((e) => e.type === "bottle.released")).toBe(false);
  });
});

describe("daily release cap", () => {
  it("refuses a sender's release past the rolling 24 h cap, and allows it again a day later", async () => {
    const s = setup({ releasesPerDay: 2 });
    await s.service.release(FIXTURE_ACTORS.sender, await withOne(s, { idempotencyKey: "key-cap-0001" }));
    await s.service.release(FIXTURE_ACTORS.sender, await withOne(s, { idempotencyKey: "key-cap-0002" }));
    const third = await withOne(s, { idempotencyKey: "key-cap-0003" });
    await expect(s.service.release(FIXTURE_ACTORS.sender, third)).rejects.toMatchObject({ code: "rate_limited" });
    expect(s.calls).toHaveLength(2);
    // A retry of an already-released bottle is not a new release.
    await expect(s.service.release(FIXTURE_ACTORS.sender, await withOne(s, { idempotencyKey: "key-cap-0001" }))).resolves.toMatchObject({ status: "active" });
    s.advance(24 * 3600_000 + 1);
    const later = await withOne(s, { idempotencyKey: "key-cap-0004", expiresAt: inHours(24, new Date(T0.getTime() + 24 * 3600_000 + 1)) });
    await expect(s.service.release(FIXTURE_ACTORS.sender, later)).resolves.toMatchObject({ status: "active" });
  });
});

describe("expiry and withdrawal", () => {
  it("expires on server time exactly once, lazily or by sweep", async () => {
    const s = setup();
    const { bottleId } = await s.service.release(FIXTURE_ACTORS.sender, await withOne(s, { expiresAt: inHours(1) }));
    expect(await s.service.checkLive(bottleId)).toMatchObject({ live: true });
    s.advance(3600_000); // exactly at expiry: blocked
    expect(await s.service.checkLive(bottleId)).toEqual({ live: false, reason: "expired" });
    expect(await s.service.expireDue()).toBe(0);
    expect((await s.service.get(FIXTURE_ACTORS.sender, bottleId)).status).toBe("expired");
    expect(s.bus.all().filter((e) => e.type === "bottle.expired")).toHaveLength(1);
  });

  it("sweep emits bottle.expired for due bottles", async () => {
    const s = setup();
    await s.service.release(FIXTURE_ACTORS.sender, await withOne(s, { expiresAt: inHours(1), idempotencyKey: "key-aaaaaaa1" }));
    await s.service.release(FIXTURE_ACTORS.sender, await withOne(s, { expiresAt: inHours(6), idempotencyKey: "key-aaaaaaa2" }));
    s.advance(2 * 3600_000);
    expect(await s.service.expireDue()).toBe(1);
    expect(await s.service.expireDue()).toBe(0);
  });

  it("only the sender can withdraw; withdraw is idempotent and blocks liveness", async () => {
    const s = setup();
    const { bottleId } = await s.service.release(FIXTURE_ACTORS.sender, await withOne(s));
    await expect(s.service.withdraw(FIXTURE_ACTORS.friendA, bottleId)).rejects.toMatchObject({ code: "not_found" });
    await expect(s.service.get(FIXTURE_ACTORS.friendA, bottleId)).rejects.toMatchObject({ code: "not_found" });
    await s.service.withdraw(FIXTURE_ACTORS.sender, bottleId);
    await s.service.withdraw(FIXTURE_ACTORS.sender, bottleId);
    expect(s.bus.all().filter((e) => e.type === "bottle.withdrawn")).toHaveLength(1);
    expect(await s.service.checkLive(bottleId)).toEqual({ live: false, reason: "withdrawn" });
    // Withdrawn bottles never later turn into expired ones.
    s.advance(48 * 3600_000);
    expect(await s.service.expireDue()).toBe(0);
  });

  it("withdrawing an already-expired bottle is a no-op", async () => {
    const s = setup();
    const { bottleId } = await s.service.release(FIXTURE_ACTORS.sender, await withOne(s, { expiresAt: inHours(1) }));
    s.advance(2 * 3600_000);
    await s.service.withdraw(FIXTURE_ACTORS.sender, bottleId);
    expect((await s.service.get(FIXTURE_ACTORS.sender, bottleId)).status).toBe("expired");
    expect(s.bus.all().some((e) => e.type === "bottle.withdrawn")).toBe(false);
  });
});

describe("validateCandidate", () => {
  const base: Candidate = {
    candidateRowId: "c1", ref: { kind: "profile", profileId: "p1" }, displayLabel: "Someone", explanation: "x",
    paths: [{ intermediary: { kind: "profile", profileId: "via" }, edgeKind: "friendship", verified: true }],
    evidence: [{ sourceType: "fixture", sourceRef: "f", excerptOrSummary: "e", observedAt: T0.toISOString() }],
    relevance: 1, routeStrength: 1, confidence: 1, isStrong: true, missingSignals: [], deliveryChannel: "in_app",
  };
  it("accepts a normal two-edge candidate", () => expect(validateCandidate(base, "me")).toBeNull());
  it("rejects self, routes through the sender, external in-app, and evidence-free candidates", () => {
    expect(validateCandidate({ ...base, ref: { kind: "profile", profileId: "me" } }, "me")).toMatch(/yourself/);
    expect(validateCandidate({ ...base, paths: [{ ...base.paths[0], intermediary: { kind: "profile", profileId: "me" } }] }, "me")).toMatch(/sender/);
    expect(validateCandidate({ ...base, ref: { kind: "external", platform: "instagram", externalId: "x" } }, "me")).toMatch(/in-app/);
    expect(validateCandidate({ ...base, evidence: [] }, "me")).toMatch(/evidence/);
    expect(validateCandidate({ ...base, paths: [] }, "me")).toMatch(/route/);
  });
});

describe("delivery revocation (J2 contract)", () => {
  it("withdraw and expiry each revoke open forward requests and links exactly once", async () => {
    const s = setup();
    const a = await s.service.release(FIXTURE_ACTORS.sender, await withOne(s, { idempotencyKey: "rev-key-001" }));
    const b = await s.service.release(FIXTURE_ACTORS.sender, await withOne(s, { idempotencyKey: "rev-key-002", expiresAt: inHours(1) }));
    await s.service.withdraw(FIXTURE_ACTORS.sender, a.bottleId);
    await s.service.withdraw(FIXTURE_ACTORS.sender, a.bottleId);
    s.advance(2 * 3600_000);
    await s.service.expireDue();
    await s.service.checkLive(b.bottleId);
    expect(s.revoked).toEqual([a.bottleId, b.bottleId]);
  });
});
