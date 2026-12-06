import { describe, expect, it } from "vitest";
import { createAuthContext } from "@/server/auth/context";
import { fixtureDiscoveryGraph } from "@/server/discovery/local/fixture-graph";
import { j1DiscoveryGraph } from "@/server/discovery/local/j1-graph";
import { searchLocal } from "@/server/discovery/local/search";
import { extractTags } from "@/server/goose-chat/fallback";
import { DEMO_BLOCKS, DEMO_EXTERNAL_PROFILES, DEMO_FRIENDSHIPS, DEMO_IDENTITIES, DEMO_PROFILES, DEMO_SOCIAL_EDGES } from "./demo-network";
import { FIXTURE_NOW } from "./graph";

const now = new Date(FIXTURE_NOW);

function demoGraph() {
  const ctx = createAuthContext({ seed: { profiles: DEMO_PROFILES, friendships: DEMO_FRIENDSHIPS, blocks: DEMO_BLOCKS } });
  return j1DiscoveryGraph(async () => ctx.repos, fixtureDiscoveryGraph({ identities: DEMO_IDENTITIES, edges: DEMO_SOCIAL_EDGES, externalProfiles: DEMO_EXTERNAL_PROFILES }));
}

/** Everyday requests, with tags as the keyword fallback (no model) would pull them out. */
const REQUESTS = [
  "find me a short-form content creator",
  "someone into photography",
  "a running buddy who likes running",
  "people who play basketball",
  "someone into bouldering",
  "a startup cofounder for my startup",
  "people into machine learning",
  "someone who likes cooking",
  "someone into music production",
  "a filmmaking partner who likes filmmaking",
  "people into chess",
  "someone into anime",
  "someone into fashion",
  "someone into ui design",
  "people who play soccer",
  "a language exchange partner, someone into spanish",
  "someone who likes volunteering",
  "someone into yoga",
  "someone into robotics",
  "people into poetry",
];

describe("demo network", () => {
  it("is all labeled fixtures with unique ids and display names", () => {
    expect(DEMO_PROFILES.every((p) => p.isFixture)).toBe(true);
    expect(new Set(DEMO_PROFILES.map((p) => p.id)).size).toBe(DEMO_PROFILES.length);
    // scripts/seed-fixtures.ts maps rows back by display name.
    expect(new Set(DEMO_PROFILES.map((p) => p.displayName)).size).toBe(DEMO_PROFILES.length);
    const ids = new Set(DEMO_PROFILES.map((p) => p.id));
    for (const f of DEMO_FRIENDSHIPS) expect(ids.has(f.userA) && ids.has(f.userB)).toBe(true);
  });

  // The real people two edges away are reachable through the real friend they know.
  it.each([
    ["a founder who used to work at shopify", "demo_real_angela", "Sunny Wu"],
    ["someone building in public in the creator economy", "demo_real_ricky", "Jay Chopra"],
  ])("finds the real person for %j", async (goal, id, via) => {
    const tags = extractTags(goal);
    const r = await searchLocal({ senderId: "demo_sender", audience: { description: goal, tags, intent: "meet", directFriendsOnly: false } }, demoGraph(), { now });
    const hit = r.candidates.find((c) => c.ref.kind === "profile" && c.ref.profileId === id);
    expect(hit, JSON.stringify(tags)).toBeTruthy();
    expect(JSON.stringify(hit)).toContain(via === "Sunny Wu" ? "demo_friend_c" : "demo_friend_b");
  });

  it("leaves James Hong off the sender's map (Wajeeh, 2026-12-06)", async () => {
    const ctx = createAuthContext({ seed: { profiles: DEMO_PROFILES, friendships: DEMO_FRIENDSHIPS, blocks: DEMO_BLOCKS } });
    const friends = (await ctx.repos.friendships.listFor("demo_sender")).filter((f) => f.status === "accepted");
    expect(friends.some((f) => f.userA === "demo_friend_a" || f.userB === "demo_friend_a")).toBe(false);
    expect(friends.length).toBe(4);
  });

  it.each(REQUESTS)("finds a strong match two edges away for %j", async (goal) => {
    const tags = extractTags(goal);
    expect(tags.length).toBeGreaterThan(0);
    const r = await searchLocal({ senderId: "demo_sender", audience: { description: goal, tags, intent: "meet", directFriendsOnly: false } }, demoGraph(), { now });
    expect(r.candidates.filter((c) => c.isStrong).length).toBeGreaterThan(0);
    for (const c of r.candidates) {
      // Never a direct friend, the sender, or the blocked person.
      if (c.ref.kind === "profile") expect(["demo_sender", "demo_friend_a", "demo_friend_b", "demo_friend_c", "demo_friend_d", "demo_friend_e", "demo_blocked"]).not.toContain(c.ref.profileId);
    }
  });
});
