"use client";

import "@xyflow/react/dist/style.css";
import { useMemo } from "react";
import { ReactFlow, type Edge } from "@xyflow/react";
import type { RouteStatus } from "@/server/delivery/service";
import { nodeTypes, type DotNode } from "./JourneyGraph";

type Stage = "waiting" | "invited" | "delivered" | "replied" | "closed";

/** How far one route got. Only real delivery states: nothing is drawn as delivered before it is. */
export function routeStage(r: RouteStatus): Stage {
  switch (r.status) {
    case "replied":
      return "replied";
    case "sent":
    case "opened":
      return "delivered";
    case "link_issued":
      return "invited";
    case "pending_forward":
      return "waiting";
    default:
      return "closed"; // declined, passed, expired
  }
}

const EDGE: Record<Stage, { stroke: string; opacity: number; width: number; dash?: string }> = {
  waiting: { stroke: "var(--color-ui-muted)", opacity: 0.5, width: 1.5, dash: "4 6" },
  invited: { stroke: "var(--color-sunset-apricot)", opacity: 0.9, width: 2, dash: "6 5" },
  delivered: { stroke: "var(--color-deep-water)", opacity: 0.7, width: 2 },
  replied: { stroke: "var(--color-goose-bill)", opacity: 0.95, width: 3 },
  closed: { stroke: "var(--color-ui-muted)", opacity: 0.25, width: 1.2, dash: "2 5" },
};

export const STAGE_LABEL: Record<Stage, string> = {
  waiting: "Waiting for a friend to pass it on",
  invited: "Invitation made, not opened yet",
  delivered: "Delivered or opened",
  replied: "Replied",
  closed: "Declined, passed or expired",
};

export type JourneyLayout = { nodes: DotNode[]; edges: Edge[] };

/**
 * Lays out You → intermediary → recipient from the sender's own route statuses. Names are only
 * the ones the sender already saw; someone an intermediary picked themselves stays "Someone".
 */
export function layoutBottleJourney(routes: RouteStatus[]): JourneyLayout {
  const vias = [...new Set(routes.flatMap((r) => (r.via ? [r.via] : [])))];
  const colX = { you: 0, via: 220, target: 460 };
  const spread = (i: number, n: number, gap: number) => (i - (n - 1) / 2) * gap;
  const viaY = new Map(vias.map((v, i) => [v, spread(i, vias.length, 120)]));

  const nodes: DotNode[] = [{ id: "you", type: "dot", position: { x: colX.you - 18, y: -18 }, data: { label: "You", size: 36, fill: "var(--color-sunset-apricot)" } }];
  for (const v of vias) {
    nodes.push({ id: `via:${v}`, type: "dot", position: { x: colX.via - 14, y: viaY.get(v)! - 14 }, data: { label: v, size: 28, fill: "var(--color-sage-grass)", labelAbove: true } });
  }
  const edges: Edge[] = vias.map((v) => ({ id: `e:you:${v}`, source: "you", target: `via:${v}`, style: { stroke: "var(--color-moss-accent)", strokeOpacity: 0.6, strokeWidth: 2 } }));

  routes.forEach((r, i) => {
    const stage = routeStage(r);
    const size = stage === "replied" ? 24 : 18;
    const y = spread(i, routes.length, 72);
    const label = r.target ?? "Someone";
    nodes.push({
      id: `t:${r.deliveryId}`,
      type: "dot",
      position: { x: colX.target - size / 2, y: y - size / 2 },
      data: {
        label: label.length > 22 ? `${label.slice(0, 21)}…` : label,
        size,
        fill: stage === "replied" ? "var(--color-goose-bill)" : r.channel === "in_app" ? "var(--color-water-teal)" : "var(--color-ui-background)",
        stroke: "var(--color-deep-water)",
        muted: stage === "closed",
      },
    });
    const e = EDGE[stage];
    edges.push({
      id: `e:${r.deliveryId}`,
      source: r.via ? `via:${r.via}` : "you",
      target: `t:${r.deliveryId}`,
      style: { stroke: e.stroke, strokeOpacity: e.opacity, strokeWidth: e.width, strokeDasharray: e.dash },
    });
  });
  // Labels hang outside their dots and fitView only sees the dots: an invisible spacer keeps the
  // right-hand names from being clipped.
  nodes.push({ id: "spacer", type: "dot", position: { x: colX.target + 80, y: 0 }, data: { label: "", size: 1, fill: "transparent" }, ariaHidden: true } as DotNode);
  return { nodes, edges };
}

/**
 * The journey of one sent bottle: real hops and how far each got. Pan and zoom only;
 * nothing can be dragged, connected or deleted.
 */
export function BottleJourneyGraph({ routes }: { routes: RouteStatus[] }) {
  const { nodes, edges } = useMemo(() => layoutBottleJourney(routes), [routes]);
  const stages = [...new Set(routes.map(routeStage))];
  const summary = `${routes.length} route${routes.length === 1 ? "" : "s"}: ${stages.map((s) => `${routes.filter((r) => routeStage(r) === s).length} ${STAGE_LABEL[s].toLowerCase()}`).join(", ")}.`;
  return (
    <div className="space-y-2">
      <div className="h-[360px] w-full" role="img" aria-label={`Journey map. ${summary}`}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={{ padding: 0.35 }}
          defaultEdgeOptions={{ type: "straight" }}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          zoomOnScroll={false}
          preventScrolling={false}
        />
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ui-muted">
        {stages.map((s) => (
          <li key={s} className="flex items-center gap-1.5">
            <svg width="22" height="6" aria-hidden="true">
              <line x1="0" y1="3" x2="22" y2="3" stroke={EDGE[s].stroke} strokeOpacity={EDGE[s].opacity} strokeWidth={EDGE[s].width} strokeDasharray={EDGE[s].dash} />
            </svg>
            {STAGE_LABEL[s]}
          </li>
        ))}
      </ul>
    </div>
  );
}
