import type { AudienceSpec, Candidate, CandidatePath, CandidateRef, Evidence, ExternalProfile, Id, Profile } from "@/shared/contracts";
import { DEFAULT_LOCAL_CONFIG, type LocalDiscoveryConfig } from "./config";
import type { DiscoveryGraph } from "./graph";
import { scoreAgainstAudience, type ScorableField } from "./scoring";
import { excerpt } from "./text";

export interface LocalSearchInput {
  senderId: Id;
  audience: AudienceSpec;
  /** e.g. people this bottle already reached. */
  excludeProfileIds?: Id[];
}

export interface LocalSearchResult {
  /** Ranked, at most `maxResults`. */
  candidates: Candidate[];
  strongMatchCount: number;
  sufficient: boolean;
  /** Reachable people with no bio or interests: unknown, not irrelevant. */
  unknownCount: number;
  reachableCount: number;
  /** Everyone the sender reaches directly (Goose friends, cached Instagram mutuals). */
  firstDegree: { profileIds: Id[]; externalIds: string[] };
  /** Ids that must never be research targets (self, first degree, blocked, excluded). */
  excludedExternalIds: string[];
  excludedProfileIds: Id[];
  hasRoutes: boolean;
  /** refKey(intermediary) → label the sender already knows (friend's name or their own mutual's @handle). */
  routeLabels: Record<string, string>;
  /**
   * Everyone reachable who wasn't shown (weak or no overlap, or known only from an older cached
   * mutual list), ranked, with their own profile as evidence. Never strong. Used to offer the
   * closest people when nobody matches (see closest.ts).
   */
  nearby: Candidate[];
}

interface Draft {
  ref: CandidateRef;
  profile?: Profile;
  external?: ExternalProfile;
  paths: Map<string, { path: CandidatePath; label: string }>;
  /** Known only from a mutual list older than the cache TTL: offered as "nearby", never as a match. */
  stale?: boolean;
}

/** How many reachable-but-unshown people `nearby` keeps. */
export const NEARBY_MAX = 80;
const EPOCH = new Date(0);

const EDGE_STRENGTH = { friendship: 1, observed_mutual: 0.6 } as const;
export const refKey = (r: CandidateRef) => (r.kind === "profile" ? `p:${r.profileId}` : `x:${r.platform}:${r.externalId}`);
export const candidateRowId = (r: CandidateRef) => (r.kind === "profile" ? `cand_${r.profileId}` : `cand_${r.platform}_${r.externalId}`);
const pathKey = (p: CandidatePath) => `${refKey(p.intermediary)}|${p.edgeKind}`;
const routeStrength = (p: CandidatePath) => Math.round(0.9 * EDGE_STRENGTH[p.edgeKind] * 1000) / 1000;

/**
 * Database-first discovery (spec §5.0): accepted friendships plus fresh cached mutual follows,
 * never beyond sender → intermediary → target. Zero provider or model calls.
 */
export async function searchLocal(input: LocalSearchInput, graph: DiscoveryGraph, opts: { now?: Date; config?: LocalDiscoveryConfig } = {}): Promise<LocalSearchResult> {
  const config = opts.config ?? DEFAULT_LOCAL_CONFIG;
  const now = opts.now ?? new Date();
  const { senderId, audience } = input;
  const excluded = new Set<string>([senderId, ...(input.excludeProfileIds ?? [])]);
  const blocks = new Set(await graph.blockedEitherWay(senderId));
  const drafts = new Map<string, Draft>();
  const add = (ref: CandidateRef, path: CandidatePath, label: string, profile?: Profile, external?: ExternalProfile, stale = false) => {
    const key = refKey(ref);
    const prev = drafts.get(key);
    const d: Draft = prev ?? { ref, paths: new Map(), stale };
    d.profile ??= profile;
    d.external ??= external;
    d.stale = prev ? prev.stale && stale : stale;
    if (!stale || !prev || prev.stale) d.paths.set(pathKey(path), { path, label });
    drafts.set(key, d);
  };

  const friendIds = (await graph.acceptedFriendIds(senderId)).filter((id) => id !== senderId && !blocks.has(id));
  const friendSet = new Set(friendIds);
  const friends = await graph.profiles(friendIds);
  const senderExt = await graph.identityOf(senderId);
  const friendExt = new Map<string, Profile>();
  for (const f of friends) {
    const x = await graph.identityOf(f.id);
    if (x) friendExt.set(x, f);
  }
  const freshAfter = new Date(now.getTime() - config.cacheTtlMs);
  const senderMutuals = senderExt ? ((await graph.cachedMutuals(senderExt, freshAfter)) ?? []) : [];
  const firstDegreeExternal = senderMutuals.filter((x) => x !== senderExt);
  const firstExtSet = new Set([...firstDegreeExternal, ...friendExt.keys(), ...(senderExt ? [senderExt] : [])]);
  const blockedExt = new Set<string>();
  for (const id of blocks) {
    const x = await graph.identityOf(id);
    if (x) blockedExt.add(x);
  }

  if (audience.directFriendsOnly) {
    // Explicit selection only: a direct friend's "route" is the friend themselves.
    for (const f of friends) {
      if (!eligible(f) || excluded.has(f.id)) continue;
      add({ kind: "profile", profileId: f.id }, { intermediary: { kind: "profile", profileId: f.id }, edgeKind: "friendship", verified: true }, f.displayName, f);
    }
  } else {
    for (const mid of friends) {
      if (!mid.discoverable) continue;
      const midBlocks = new Set(await graph.blockedEitherWay(mid.id));
      const second = (await graph.acceptedFriendIds(mid.id)).filter((id) => !excluded.has(id) && !friendSet.has(id) && !blocks.has(id) && !midBlocks.has(id));
      for (const t of await graph.profiles(second)) {
        if (!eligible(t)) continue;
        add({ kind: "profile", profileId: t.id }, { intermediary: { kind: "profile", profileId: mid.id }, edgeKind: "friendship", verified: true }, mid.displayName, t);
      }
    }
    // Cached Instagram mutuals of Goose friends and of the sender's own mutuals.
    const externalMids: Array<{ ext: string; ref: CandidateRef; edge: CandidatePath["edgeKind"]; label: string }> = [
      ...[...friendExt].filter(([, f]) => f.discoverable).map(([ext, f]) => ({ ext, ref: { kind: "profile" as const, profileId: f.id }, edge: "observed_mutual" as const, label: f.displayName })),
      ...firstDegreeExternal.filter((x) => !friendExt.has(x) && !blockedExt.has(x)).map((ext) => ({ ext, ref: { kind: "external" as const, platform: "instagram", externalId: ext }, edge: "observed_mutual" as const, label: "a mutual" })),
    ];
    const labels = new Map((await graph.externalProfiles(firstDegreeExternal)).map((p) => [p.externalId, `@${p.username}`]));
    for (const m of externalMids) {
      const fresh = new Set(((await graph.cachedMutuals(m.ext, freshAfter)) ?? []).filter((x) => !firstExtSet.has(x) && !blockedExt.has(x)));
      // Older cached mutuals only ever feed `nearby` (the closest people when nothing matches).
      const all = ((await graph.cachedMutuals(m.ext, EPOCH)) ?? []).filter((x) => !firstExtSet.has(x) && !blockedExt.has(x));
      for (const t of await graph.externalProfiles([...new Set([...fresh, ...all])])) {
        const linked = await graph.profileForExternal(t.externalId);
        if (linked && (excluded.has(linked) || blocks.has(linked) || friendSet.has(linked))) continue;
        const label = m.ref.kind === "external" ? (labels.get(m.ext) ?? m.label) : m.label;
        add({ kind: "external", platform: "instagram", externalId: t.externalId }, { intermediary: m.ref, edgeKind: m.edge, verified: false }, label, undefined, t, !fresh.has(t.externalId));
      }
    }
  }

  const routeLabels: Record<string, string> = {};
  for (const d of drafts.values()) for (const { path, label } of d.paths.values()) routeLabels[refKey(path.intermediary)] = label;
  let unknownCount = 0;
  const scored: Candidate[] = [];
  const near: Candidate[] = [];
  for (const d of drafts.values()) {
    const fields = d.profile ? profileFields(d.profile) : externalFields(d.external!);
    const s = scoreAgainstAudience(audience, fields);
    const routes = [...d.paths.values()];
    if (!d.stale && s.unknown) unknownCount++;
    if (d.stale || s.relevance < config.minRelevance) {
      const own = ownEvidence(fields);
      if (own.length) {
        near.push({
          candidateRowId: candidateRowId(d.ref),
          ref: d.ref,
          displayLabel: d.profile ? d.profile.displayName : `@${d.external!.username}`,
          paths: routes.map((r) => r.path),
          evidence: own,
          relevance: s.relevance,
          routeStrength: Math.max(...routes.map((r) => routeStrength(r.path))),
          confidence: 0,
          isStrong: false,
          missingSignals: s.missingSignals,
          explanation: explain([], routes.map((r) => r.label), !!d.profile),
          deliveryChannel: d.profile ? "in_app" : "forwarded",
        });
      }
      continue;
    }
    const confidence = Math.round(Math.min(1, s.evidence.length * 0.35 + (s.matchedTags.length ? 0.3 : 0)) * 1000) / 1000;
    scored.push({
      candidateRowId: candidateRowId(d.ref),
      ref: d.ref,
      // Shown to the sender so they can judge whether this is someone they'd actually reach out to.
      displayLabel: d.profile ? d.profile.displayName : `@${d.external!.username}`,
      paths: routes.map((r) => r.path),
      evidence: s.evidence,
      relevance: s.relevance,
      routeStrength: Math.max(...routes.map((r) => routeStrength(r.path))),
      confidence,
      isStrong: s.relevance >= config.strongRelevance && s.evidence.length > 0 && routes.length > 0,
      missingSignals: s.missingSignals,
      explanation: explain(s.matchedTags, routes.map((r) => r.label), !!d.profile),
      deliveryChannel: d.profile ? "in_app" : "forwarded",
    });
  }
  const ranked = rankCandidates(scored);
  const candidates = ranked.slice(0, config.maxResults);
  // Keep both kinds in the pool: Goose people rank above Instagram routes and would crowd them out.
  const rest = rankCandidates([...ranked.slice(config.maxResults), ...near]);
  const half = NEARBY_MAX / 2;
  const nearby = rankCandidates([...rest.filter((c) => c.deliveryChannel === "in_app").slice(0, half), ...rest.filter((c) => c.deliveryChannel === "forwarded").slice(0, half)]);
  const strongMatchCount = candidates.filter((c) => c.isStrong).length;
  return {
    candidates,
    strongMatchCount,
    sufficient: strongMatchCount >= config.sufficiencyThreshold,
    unknownCount,
    reachableCount: drafts.size,
    firstDegree: { profileIds: friendIds, externalIds: firstDegreeExternal },
    excludedExternalIds: [...firstExtSet, ...blockedExt],
    excludedProfileIds: [...excluded, ...friendIds, ...blocks],
    hasRoutes: friendIds.length > 0 || firstDegreeExternal.length > 0,
    routeLabels,
    nearby,
  };
}

const rank = (c: Candidate) => c.relevance * 0.7 + c.routeStrength * 0.2 + c.confidence * 0.1;
export const rankCandidates = (cs: Candidate[]) =>
  [...cs].sort((a, b) => Number(b.isStrong) - Number(a.isStrong) || rank(b) - rank(a) || a.candidateRowId.localeCompare(b.candidateRowId));

/** Opted-out or non-deliverable profiles are neither suggested nor messaged. */
const eligible = (p: Profile) => p.discoverable && p.deliveryOptIn;

export function profileFields(p: Profile): ScorableField[] {
  return [
    { kind: "interests", sourceRef: `profile:${p.id}#interests`, observedAt: p.createdAt, values: p.interests },
    { kind: "bio", sourceRef: `profile:${p.id}#bio`, observedAt: p.createdAt, values: p.bio ? [p.bio] : [] },
    { kind: "goals", sourceRef: `profile:${p.id}#goals`, observedAt: p.createdAt, values: p.goals ? [p.goals] : [] },
  ];
}

export function externalFields(e: { platform: string; externalId: string; publicBio: string | null; interestTags: string[]; fetchedAt: string }): ScorableField[] {
  return [
    { kind: "external_tags", sourceRef: `${e.platform}:${e.externalId}#tags`, observedAt: e.fetchedAt, values: e.interestTags },
    { kind: "external_bio", sourceRef: `${e.platform}:${e.externalId}#bio`, observedAt: e.fetchedAt, values: e.publicBio ? [e.publicBio] : [] },
  ];
}

/** A person's own interests or bio as evidence: what they say about themselves, nothing inferred. */
function ownEvidence(fields: ScorableField[]): Evidence[] {
  const f = fields.find((x) => (x.kind === "interests" || x.kind === "external_tags") && x.values.some((v) => v.trim()))
    ?? fields.find((x) => (x.kind === "bio" || x.kind === "external_bio") && x.values.some((v) => v.trim()));
  if (!f) return [];
  const sourceType: Evidence["sourceType"] = f.kind === "bio" || f.kind === "external_bio" ? "bio" : "profile_interests";
  return [{ sourceType, sourceRef: f.sourceRef, excerptOrSummary: excerpt(f.values.filter((v) => v.trim()).slice(0, 5).join(", ")), observedAt: f.observedAt }];
}

export function explain(tags: string[], via: string[], inApp: boolean): string {
  const shares = tags.length ? `Shares your interest in ${tags.slice(0, 2).join(" and ")}` : "Possible match";
  const unique = [...new Set(via)];
  const more = unique.length > 1 ? ` (+${unique.length - 1} more route${unique.length > 2 ? "s" : ""})` : "";
  return inApp ? `${shares}; connected through ${unique[0]}${more}.` : `${shares}; ${unique[0]} could pass it on${more}.`;
}
