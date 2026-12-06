/**
 * Privacy-safe reach summary for the release card and POST /api/bottles/preview.
 * Counts only: no names, no external usernames, no graph.
 */
import type { Candidate } from "@/shared/contracts";

export type ReachSummary = {
  selected: number;
  inApp: number;
  /** Need the route's intermediary to forward by hand. */
  viaForward: number;
  /** Distinct intermediaries the selected routes pass through. */
  intermediaries: number;
  strong: number;
};

const intermediaryKey = (c: Candidate) => {
  const via = c.paths[0]?.intermediary;
  if (!via) return null;
  return via.kind === "profile" ? `p:${via.profileId}` : `x:${via.platform}:${via.externalId}`;
};

export function summarizeReach(candidates: Candidate[], selectedIds: Iterable<string>): ReachSummary {
  const ids = new Set(selectedIds);
  const chosen = candidates.filter((c) => ids.has(c.candidateRowId));
  return {
    selected: chosen.length,
    inApp: chosen.filter((c) => c.deliveryChannel === "in_app").length,
    viaForward: chosen.filter((c) => c.deliveryChannel === "forwarded").length,
    intermediaries: new Set(chosen.map(intermediaryKey).filter(Boolean)).size,
    strong: chosen.filter((c) => c.isStrong).length,
  };
}

/**
 * Default selection: the strong matches, capped at the fanout max. With none, the closest people
 * discovery offered (they have evidence; the sender still sees and can untick each one).
 */
export function defaultSelection(candidates: Candidate[], max = 5): string[] {
  const strong = candidates.filter((c) => c.isStrong);
  const pick = strong.length ? strong : candidates.filter((c) => c.evidence.length > 0);
  return pick.slice(0, max).map((c) => c.candidateRowId);
}
