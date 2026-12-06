import { describe, expect, it } from "vitest";
import type { Candidate } from "@/shared/contracts";
import { CENTER, foundInterests, layoutIslands, propFor, keptIndexes, mutualSpots, scoutSpots } from "./layout";

const me = { id: "me", displayName: "Me", interests: ["indie games"] };
const friends = [
  { id: "a", displayName: "Ada", interests: ["game design"] },
  { id: "b", displayName: "Bo", interests: [] },
];
const cand = (id: string, via: string | null, evidence = true): Candidate =>
  ({
    candidateRowId: id,
    ref: { kind: "external", platform: "instagram", externalId: `x_${id}` },
    displayLabel: "Someone into indie games",
    paths: [{ intermediary: via ? { kind: "profile", profileId: via } : { kind: "external", platform: "instagram", externalId: "m" }, edgeKind: via ? "friendship" : "observed_mutual", verified: true }],
    evidence: evidence ? [{ sourceType: "profile_interests", sourceRef: "x", excerptOrSummary: "Shared interest: indie games", observedAt: "2026-12-05T00:00:00Z" }] : [],
    relevance: 0.8, routeStrength: 1, confidence: 0.8, isStrong: evidence, missingSignals: [],
    explanation: "Shares your interest in indie games; connected through Ada.", deliveryChannel: "forwarded",
  }) as Candidate;

describe("friend islands layout", () => {
  it("puts you in the middle with a built bridge to each friend", () => {
    const { islands, bridges } = layoutIslands(me, friends, []);
    expect(islands[0]).toMatchObject({ kind: "me", x: CENTER.x, y: CENTER.y });
    expect(islands.filter((i) => i.kind === "friend")).toHaveLength(2);
    expect(bridges.map((b) => b.kind)).toEqual(["built", "built"]);
  });

  it("friends sit behind you, never overlapping you", () => {
    const { islands } = layoutIslands(me, friends, []);
    for (const f of islands.filter((i) => i.kind === "friend")) {
      expect(f.y).toBeLessThan(CENTER.y);
      expect(Math.hypot(f.x - CENTER.x, f.y - CENTER.y)).toBeGreaterThan(islands[0].r + f.r);
    }
  });

  it("found people hang off the friend they're reached through, on a rope (not a bridge)", () => {
    const { islands, bridges } = layoutIslands(me, friends, [cand("c1", "a"), cand("c2", null, false)]);
    const c1 = islands.find((i) => i.key === "c:c1")!;
    expect(c1).toMatchObject({ kind: "found", via: "p:a", strong: true, label: "Someone into indie games" });
    expect(bridges.find((b) => b.to === "c:c1")).toMatchObject({ from: "p:a", kind: "possible" });
    expect(bridges.find((b) => b.to === "c:c2")).toMatchObject({ from: "p:me", kind: "possible" });
    expect(islands.find((i) => i.key === "c:c2")!.strong).toBe(false);
  });

  it("shows only interests backed by evidence for found people", () => {
    expect(foundInterests(cand("c", "a"))).toEqual(["indie games"]);
  });

  it("maps interests to props, with a banner for anything else", () => {
    expect(propFor("bowling")).toBe("sport");
    expect(propFor("indie games")).toBe("games");
    expect(propFor("film photography")).toBe("film");
    expect(propFor("hackathons")).toBe("code");
    expect(propFor("birdwatching")).toBe("banner");
  });
});

describe("swarm layout", () => {
  it("puts one islet per person looked at, capped at 10, beyond the go-between", () => {
    const anchor = { x: 800, y: 250, r: 100 };
    expect(scoutSpots(anchor, 0)).toHaveLength(0);
    expect(scoutSpots(anchor, 4)).toHaveLength(4);
    const ten = scoutSpots(anchor, 40);
    expect(ten).toHaveLength(10);
    // anchor is behind you (smaller y), so islets go further back still
    for (const p of ten) expect(p.y).toBeLessThan(anchor.y);
  });
  it("marks exactly the kept count, never more than shown", () => {
    expect(keptIndexes(10, 2).size).toBe(2);
    expect(keptIndexes(3, 5).size).toBe(3);
    expect(keptIndexes(6, 0).size).toBe(0);
    for (const i of keptIndexes(7, 3)) expect(i).toBeLessThan(7);
  });
  it("gives mutuals their own islands and footbridges without moving friends", () => {
    const m = mutualSpots("p:me", [{ slot: 0, label: "@cleo" }, { slot: 1, label: "@avery" }], 2);
    expect(m.islands.map((i) => i.kind)).toEqual(["mutual", "mutual"]);
    expect(m.bridges.every((b) => b.from === "p:me" && b.kind === "mutual")).toBe(true);
    const lonely = mutualSpots("p:me", [{ slot: 0, label: "@cleo" }], 0);
    expect(lonely.islands[0]!.y).toBeLessThan(500); // with no friends they take the arc behind you
  });
});

describe("two rows of friends (more than six)", () => {
  const me = { id: "me", displayName: "You", interests: [] };
  for (const n of [7, 8, 10]) {
    it(`with ${n} friends, no back-row island hides behind a front-row one`, () => {
      const friends = Array.from({ length: n }, (_, i) => ({ id: `f${i}`, displayName: `F${i}`, interests: [] }));
      const { islands, bridges } = layoutIslands(me, friends, []);
      const at = (k: string) => islands.find((s) => s.key === k)!;
      const angle = (k: string) => Math.atan2((at(k).y - CENTER.y) / 0.72, at(k).x - CENTER.x);
      const inner = Math.ceil(n / 2);
      for (let o = inner; o < n; o++) {
        for (let i = 0; i < inner; i++) {
          // At least ~20° apart, so the outer bridge passes beside the inner island.
          expect(Math.abs(angle(`p:f${o}`) - angle(`p:f${i}`))).toBeGreaterThan((20 * Math.PI) / 180);
        }
      }
      // Every friend's bridge starts at you.
      for (const f of friends) expect(bridges.find((b) => b.to === `p:${f.id}`)?.from).toBe("p:me");
    });
  }
});
