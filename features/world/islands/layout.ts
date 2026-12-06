/**
 * Friend-islands layout (W1). Pure: who goes where, which bridges exist, which prop shows each interest.
 *
 * - You sit in the middle. Each accepted friend is an island on a ring around you, joined by a
 *   wooden bridge (a real, mutual friendship).
 * - People Goose found in your latest search float further out, behind the friend they're reached
 *   through, joined by a rope line, not a bridge: nobody is connected until they reply.
 *   They keep their privacy-safe label; no names, no raw usernames.
 *
 * Screen space is the lake's 1600×900 viewBox. The ring is a squashed circle (an isometric view of
 * a flat circle), so islands further "up" are further away.
 */
import type { Candidate } from "@/shared/contracts";

export type Person = { id: string; displayName: string; interests: string[] };

/** "mutual": someone a search went through who isn't a Goose friend yet (e.g. an Instagram mutual). */
export type IslandKind = "me" | "friend" | "mutual" | "found";

export type IslandSpot = {
  key: string;
  kind: IslandKind;
  x: number;
  y: number;
  /** Half-width of the island top. */
  r: number;
  label: string;
  interests: string[];
  seed: number;
  /** For found people: strong match with evidence. */
  strong?: boolean;
  /** For found people: the friend's island key they're reached through, if that friend is shown. */
  via?: string;
  explanation?: string;
  forwarded?: boolean;
};

export type Bridge = { key: string; from: string; to: string; kind: "built" | "possible" | "mutual" };

export const CENTER = { x: 800, y: 500 };
/** Vertical squash of the ground plane. */
export const SQUASH = 0.5;

/** Small stable hash so each island keeps its shape across renders. */
export function seedOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}

// Islands sit on a taller ellipse than the island tops are squashed, so back-row islands clear the
// tall painted cliffs of the ones in front.
const RING_SQUASH = 0.72;
const ring = (a: number, R: number, squash = RING_SQUASH) => ({ x: CENTER.x + Math.cos(a) * R, y: CENTER.y + Math.sin(a) * R * squash });

/** Interests a found person showed evidence for: tags from "Shared interest: x" style evidence. */
export function foundInterests(c: Candidate): string[] {
  const tags = c.evidence
    .map((e) => e.excerptOrSummary.match(/interest(?:s)?(?: in)?:?\s*([^;.]+)/i)?.[1]?.trim().toLowerCase())
    .filter((t): t is string => !!t && t.length <= 30);
  const fromExplanation = c.explanation.match(/interest in ([^;.]+)/i)?.[1]?.trim().toLowerCase();
  return [...new Set([...tags, ...(fromExplanation ? [fromExplanation] : [])])].slice(0, 3);
}

export function layoutIslands(me: Person, friends: Person[], found: Candidate[]): { islands: IslandSpot[]; bridges: Bridge[] } {
  const islands: IslandSpot[] = [{ key: `p:${me.id}`, kind: "me", ...CENTER, r: 205, label: me.displayName, interests: me.interests, seed: seedOf(me.id) }];
  const bridges: Bridge[] = [];

  const n = friends.length;
  const deg = (d: number) => (d * Math.PI) / 180;
  const angleOf = new Map<string, number>();
  const radiusOf = new Map<string, number>();
  let squash = RING_SQUASH;
  let r = 142;
  if (n > 6) {
    // Two staggered rows behind you: the outer row's bridges pass between the inner row's islands.
    const inner = Math.ceil(n / 2);
    const FROM = -192, SPAN = 204;
    r = 118;
    friends.forEach((f, i) => {
      // Inner islands sit at half slots (0.5, 1.5, …); outer ones in the gaps between them (1, 2, …),
      // so every outer bridge runs from you between two inner islands, never through one.
      const slot = i < inner ? i + 0.5 : i - inner + 1;
      angleOf.set(f.id, deg(FROM + (slot * SPAN) / inner));
      radiusOf.set(f.id, i < inner ? 560 : 900);
    });
  } else {
    // Up to five friends fan out in an arc behind you (you're in front, nearest the composer);
    // six ring you all the way round, flattened so the ring stays wide and low on the water.
    const full = n > 5;
    const R = full ? Math.max(700, 85 * n) : Math.max(540, 104 * n);
    if (full) squash = 0.38;
    const ARC_FROM = deg(-170), ARC_SPAN = deg(160);
    friends.forEach((f, i) => {
      angleOf.set(f.id, n <= 5 ? ARC_FROM + ((i + 0.5) * ARC_SPAN) / n : -Math.PI / 2 + (i * 2 * Math.PI) / n);
      radiusOf.set(f.id, R);
    });
  }
  friends.forEach((f) => {
    const key = `p:${f.id}`;
    islands.push({ key, kind: "friend", ...ring(angleOf.get(f.id)!, radiusOf.get(f.id)!, squash), r, label: f.displayName, interests: f.interests, seed: seedOf(f.id) });
    bridges.push({ key: `b:${f.id}`, from: islands[0].key, to: key, kind: "built" });
  });

  // Found people: grouped behind the friend they come through; others share free outer slots.
  const R1 = Math.max(...radiusOf.values(), 540);
  const perFriend = new Map<string, number>();
  let loose = 0;
  for (const c of found) {
    const via = c.paths.find((p) => p.intermediary.kind === "profile" && angleOf.has(p.intermediary.profileId));
    const viaId = via?.intermediary.kind === "profile" ? via.intermediary.profileId : null;
    let a: number;
    if (viaId) {
      const k = perFriend.get(viaId) ?? 0;
      perFriend.set(viaId, k + 1);
      a = angleOf.get(viaId)! + (k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.3);
    } else {
      a = Math.PI - 0.25 + loose++ * 0.4; // out to the left, away from friend islands
    }
    const key = `c:${c.candidateRowId}`;
    islands.push({
      key, kind: "found", ...ring(a, viaId ? radiusOf.get(viaId)! + 340 : R1 + 120, squash), r: 96, label: c.displayLabel, interests: foundInterests(c),
      seed: seedOf(c.candidateRowId), strong: c.isStrong && c.evidence.length > 0, via: viaId ? `p:${viaId}` : undefined,
      explanation: c.explanation, forwarded: c.deliveryChannel === "forwarded",
    });
    bridges.push({ key: `r:${c.candidateRowId}`, from: viaId ? `p:${viaId}` : islands[0].key, to: key, kind: "possible" });
  }
  // A touch of perspective: islands further back are a little smaller.
  for (const i of islands) i.r = Math.round(i.r * Math.min(1, Math.max(0.72, 1 - (CENTER.y - i.y) / 1400)));
  return { islands, bridges };
}

/**
 * Islands for a search's go-betweens who aren't on the friend ring (Instagram mutuals). With no
 * Goose friends they take the friends' arc behind you; otherwise they sit off to your sides, so
 * friend islands never move when a search starts.
 */
export function mutualSpots(meKey: string, mutuals: { slot: number; label: string }[], friendCount: number): { islands: IslandSpot[]; bridges: Bridge[] } {
  const R1 = Math.max(520, 100 * friendCount);
  const SIDES = [12, 168, 40].map((d) => (d * Math.PI) / 180);
  const islands: IslandSpot[] = [];
  const bridges: Bridge[] = [];
  mutuals.forEach((m, i) => {
    const a = friendCount === 0 ? (-170 * Math.PI) / 180 + ((i + 0.5) * (160 * Math.PI)) / 180 / mutuals.length : SIDES[i % 3]!;
    const R = friendCount === 0 || i < 2 ? R1 : R1 * 1.25;
    const key = `m:${m.slot}`;
    const spot: IslandSpot = { key, kind: "mutual", ...ring(a, R), r: 100, label: m.label, interests: [], seed: seedOf(m.label) };
    spot.r = Math.round(spot.r * Math.min(1, Math.max(0.72, 1 - (CENTER.y - spot.y) / 1400)));
    islands.push(spot);
    bridges.push({ key: `bm:${m.slot}`, from: meKey, to: key, kind: "mutual" });
  });
  return { islands, bridges };
}

/**
 * Where a worker's scouting islets go: a fan beyond its go-between's island, facing away from you.
 * One islet per person looked at (up to `max`); which ones are kept is decided by `keptIndexes`.
 */
export function scoutSpots(anchor: { x: number; y: number; r: number }, n: number, max = 10): { x: number; y: number; r: number }[] {
  const count = Math.min(n, max);
  // Direction away from you on the ground plane (undo the squash, then reapply).
  const gx = anchor.x - CENTER.x, gy = (anchor.y - CENTER.y) / SQUASH;
  const base = Math.atan2(gy, gx) || -Math.PI / 2;
  return Array.from({ length: count }, (_, i) => {
    const row = i < 5 ? 0 : 1;
    const k = row ? i - 5 : i;
    const inRow = row ? count - 5 : Math.min(count, 5);
    const spread = inRow <= 1 ? 0 : -0.75 + (1.5 * k) / (inRow - 1);
    const d = anchor.r * 1.5 + 80 + row * 95;
    const a = base + spread + (row ? 0.15 : 0);
    return { x: anchor.x + Math.cos(a) * d, y: anchor.y + Math.sin(a) * d * SQUASH, r: 22 - row * 3 };
  });
}

/** Which of `n` islets stand for kept people: spread out evenly so it doesn't look like a ranking. */
export function keptIndexes(n: number, kept: number): Set<number> {
  const k = Math.min(n, Math.max(0, kept));
  return new Set(Array.from({ length: k }, (_, j) => Math.min(n - 1, Math.floor(((j + 0.5) * n) / k))));
}

/** Bounding box of everything, for fitting the camera. */
export function bounds(islands: IslandSpot[]) {
  const xs = islands.flatMap((i) => [i.x - i.r, i.x + i.r]);
  const ys = islands.flatMap((i) => [i.y - i.r * 0.8, i.y + i.r * 0.8]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

/** A prop drawn on an island for an interest. Unknown interests get a little banner. */
export type PropKind = "code" | "art" | "music" | "books" | "sport" | "film" | "garden" | "cooking" | "games" | "pitch" | "running" | "banner";

const PROP_RULES: Array<[RegExp, PropKind]> = [
  [/film|photo|video|youtube|tiktok|vlog|content/, "film"],
  [/game|arcade/, "games"],
  [/basket|ball|soccer|tennis|bowl|sport|volley|hockey/, "sport"],
  [/music|band|song|guitar|jazz|piano|sing/, "music"],
  [/art|draw|paint|illustrat|design/, "art"],
  [/book|read|poe|writ/, "books"],
  [/garden|plant|flower/, "garden"],
  [/cook|bak|food|coffee/, "cooking"],
  [/pitch|startup|founder|entrepreneur|business/, "pitch"],
  [/software|code|coding|program|hackathon|build|weird things|tinker|project/, "code"],
  [/run|marathon|jog|climb|boulder|hik/, "running"],
];

/** The small engraved icon on an interest sign: the prop's subject, plus a few kinds with no prop. */
export type SignIcon = Exclude<PropKind, "banner"> | "city" | "people" | "yoga" | "heart" | "star";

const SIGN_RULES: Array<[RegExp, SignIcon]> = [
  [/toronto|waterloo|vancouver|montreal|ottawa|city|travel|explor/, "city"],
  [/people|friend|meet|network|community|social/, "people"],
  [/yoga|meditat|mindful|wellness|fitness|gym/, "yoga"],
  [/volunteer|\bpets?\b|\bdogs?\b|\bcats?\b|care/, "heart"],
  [/startup|founder|entrepreneur|business|financ|invest|creator economy/, "pitch"],
  [/anime|manga|cartoon/, "film"],
];

export function signIconFor(interest: string): SignIcon {
  const t = interest.toLowerCase();
  const kind = SIGN_RULES.find(([re]) => re.test(t))?.[1] ?? propFor(t);
  return kind === "banner" ? "star" : kind;
}

export function propFor(interest: string): PropKind {
  const t = interest.toLowerCase();
  return PROP_RULES.find(([re]) => re.test(t))?.[1] ?? "banner";
}
