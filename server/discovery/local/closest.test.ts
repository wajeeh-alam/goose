/** The closest people when nothing matches: real reachable people, labeled, never strong, never invented. */
import { describe, expect, it } from "vitest";
import type { AudienceSpec } from "@/shared/contracts";
import { FIXTURE_ACTORS, FIXTURE_NOW, InMemoryEventBus, SCENARIOS } from "@/shared/fixtures";
import { addClosest } from "./closest";
import { fixtureDiscoveryGraph } from "./fixture-graph";
import { searchLocal } from "./search";
import { GooseDiscoveryService } from "./service";

const now = new Date(FIXTURE_NOW);
const pizza: AudienceSpec = { ...SCENARIOS.partial.input.audience, description: "someone who likes pizza", tags: ["pizza"] };

describe("closest people", () => {
  it("a search nobody matches still shows one Goose friend-of-a-friend and one person off Goose", async () => {
    const bus = new InMemoryEventBus(() => now);
    const svc = new GooseDiscoveryService({ graph: fixtureDiscoveryGraph(), events: bus, now: () => now });
    const { runId } = await svc.search(FIXTURE_ACTORS.sender, { ...SCENARIOS.partial.input, audience: pizza });
    const r = (await svc.wait(runId))!;
    expect(r.candidates.some((c) => c.deliveryChannel === "in_app")).toBe(true);
    expect(r.candidates.some((c) => c.deliveryChannel === "forwarded")).toBe(true);
    expect(r.candidates.length).toBeLessThanOrEqual(5);
    for (const c of r.candidates) {
      expect(c.isStrong).toBe(false);
      expect(c.evidence.length).toBeGreaterThan(0);
      expect(c.explanation).toMatch(/^Closest match: /);
    }
    expect(r.limitations.join(" ")).toMatch(/closest/i);
  });

  it("nearby people are only ever reachable two-edge people (never self, friends, blocked or third hop)", async () => {
    const r = await searchLocal({ senderId: "demo_sender", audience: pizza }, fixtureDiscoveryGraph(), { now });
    const ids = r.nearby.map((c) => (c.ref.kind === "profile" ? c.ref.profileId : c.ref.externalId));
    for (const banned of ["demo_sender", "demo_friend_a", "demo_friend_b", "demo_blocked", "demo_third_hop", "ig_demo_friend_b"]) expect(ids).not.toContain(banned);
    for (const c of r.nearby) expect(c.isStrong).toBe(false);
  });

  it("adds nothing when the result already has both kinds, and never for direct-friends-only", async () => {
    const r = await searchLocal({ senderId: "demo_sender", audience: SCENARIOS.sufficient.input.audience }, fixtureDiscoveryGraph(), { now });
    expect((await addClosest({ audience: SCENARIOS.sufficient.input.audience, current: r.candidates, nearby: r.nearby, max: 5 })).added).toEqual([]);
    const direct = await addClosest({ audience: { ...pizza, directFriendsOnly: true }, current: [], nearby: r.nearby, max: 5 });
    expect(direct.added).toEqual([]);
  });

  it("uses the chooser's order and ignores ids that aren't in the pool", async () => {
    const r = await searchLocal({ senderId: "demo_sender", audience: pizza }, fixtureDiscoveryGraph(), { now });
    const goose = r.nearby.filter((c) => c.deliveryChannel === "in_app");
    const pickId = goose[goose.length - 1].candidateRowId;
    const out = await addClosest({
      audience: pizza, current: [], nearby: r.nearby, max: 5,
      chooser: async () => [{ candidateRowId: "made_up", reason: "x" }, { candidateRowId: pickId, reason: "Bakes bread\nevery week." }],
    });
    const g = out.added.find((c) => c.deliveryChannel === "in_app")!;
    expect(g.candidateRowId).toBe(pickId);
    expect(g.explanation).toMatch(/^Closest match: Bakes bread every week; /);
    expect(out.added.some((c) => c.candidateRowId === "made_up")).toBe(false);
  });

  it("falls back to the keyword ranking when the chooser fails", async () => {
    const r = await searchLocal({ senderId: "demo_sender", audience: pizza }, fixtureDiscoveryGraph(), { now });
    const out = await addClosest({ audience: pizza, current: [], nearby: r.nearby, max: 5, chooser: async () => { throw new Error("down"); } });
    expect(out.added.length).toBeGreaterThan(0);
  });
});
