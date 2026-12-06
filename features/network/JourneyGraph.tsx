"use client";

import "@xyflow/react/dist/style.css";
import { useMemo, useState } from "react";
import { Handle, Position, ReactFlow, type Edge, type Node, type NodeProps, type NodeTypes } from "@xyflow/react";
import type { Candidate, CandidatePath } from "@/shared/contracts";
import { routeLabel, type IslandState } from "@/features/discovery/state";

const PHASE_FILL: Record<IslandState["phase"], string> = {
  selected: "var(--color-lavender-haze)",
  running: "var(--color-water-teal)",
  completed: "var(--color-sage-grass)",
  failed: "var(--color-dusty-rose)",
};

type DotData = { label: string; size: number; fill: string; stroke?: string; labelAbove?: boolean; muted?: boolean };
export type DotNode = Node<DotData, "dot">;

/** Both handles sit at the circle's centre, so edges run centre to centre. */
const centre = { top: "50%", left: "50%", transform: "translate(-50%, -50%)", opacity: 0, width: 1, height: 1, minWidth: 0, minHeight: 0, border: 0 };

function Dot({ data }: NodeProps<DotNode>) {
  return (
    <div className="relative" style={{ width: data.size, height: data.size, borderRadius: "50%", background: data.fill, border: data.stroke ? `1.5px solid ${data.stroke}` : undefined }}>
      <span
        className={`absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[11px] ${data.muted ? "text-ui-muted" : "text-ui-ink"}`}
        style={data.labelAbove ? { bottom: data.size + 4 } : { top: data.size + 4 }}
      >
        {data.label}
      </span>
      <Handle type="target" position={Position.Top} style={centre} isConnectable={false} />
      <Handle type="source" position={Position.Bottom} style={centre} isConnectable={false} />
    </div>
  );
}

/** Shared with the sent-bottle graph so both look the same. */
export const nodeTypes: NodeTypes = { dot: Dot };

/**
 * Journey graph (React Flow): you → (friend or mutual) → suggested person. Research paths are
 * dashed: they are suggestions, not deliveries. External people stay anonymous. Pan and zoom
 * only; nothing can be dragged, connected or deleted.
 */
export function JourneyGraph({ islands, candidates, routeLabels }: { islands: IslandState[]; candidates: Candidate[]; routeLabels: Record<string, string> }) {
  const [hover, setHover] = useState<string | null>(null);
  const { nodes, edges } = useMemo(() => {
    const label = (p: CandidatePath) => routeLabel(routeLabels, p);
    const W = 560;
    const cx = W / 2;
    const cy = 280;
    const labels = [...new Set([...islands.map((i) => i.label), ...candidates.flatMap((c) => c.paths.map(label))])];
    const mids = new Map(
      labels.map((l, i) => {
        const a = -Math.PI / 2 + (i - (labels.length - 1) / 2) * 0.9;
        const island = islands.find((x) => x.label === l);
        return [l, { id: `mid:${i}`, x: cx + Math.cos(a) * 130, y: cy + Math.sin(a) * 105, fill: island ? PHASE_FILL[island.phase] : "var(--color-sage-grass)" }] as const;
      }),
    );
    const anchorX = (c: Candidate) => {
      const xs = c.paths.map((p) => mids.get(label(p))?.x ?? cx);
      return xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
    };
    const targets = [...candidates]
      .sort((a, b) => anchorX(a) - anchorX(b))
      .map((c, i, all) => {
        const a = -Math.PI / 2 + (i - (all.length - 1) / 2) * (all.length > 4 ? 0.42 : 0.55);
        return { c, x: cx + Math.cos(a) * 250, y: cy + Math.sin(a) * 215 };
      });

    const nodes: DotNode[] = [
      { id: "you", type: "dot", position: { x: cx - 18, y: cy - 18 }, data: { label: "You", size: 36, fill: "var(--color-sunset-apricot)" } },
      ...labels.map((l): DotNode => {
        const m = mids.get(l)!;
        return { id: m.id, type: "dot", position: { x: m.x - 14, y: m.y - 14 }, data: { label: l, size: 28, fill: m.fill, labelAbove: true } };
      }),
      ...targets.map(({ c, x, y }): DotNode => {
        const size = c.isStrong ? 22 : 16;
        return {
          id: `c:${c.candidateRowId}`,
          type: "dot",
          position: { x: x - size / 2, y: y - size / 2 },
          data: { label: c.displayLabel.length > 18 ? "Someone" : c.displayLabel, size, fill: c.ref.kind === "profile" ? "var(--color-water-teal)" : "var(--color-ui-background)", stroke: "var(--color-deep-water)", muted: true },
        };
      }),
    ];
    const edges: Edge[] = [
      ...labels.map((l): Edge => ({ id: `e:you:${mids.get(l)!.id}`, source: "you", target: mids.get(l)!.id, style: { stroke: "var(--color-moss-accent)", strokeOpacity: 0.5, strokeWidth: 2 } })),
      ...targets.flatMap(({ c }) =>
        c.paths.map((p, j): Edge => {
          const active = hover === c.candidateRowId;
          return {
            id: `e:${c.candidateRowId}:${j}`,
            source: mids.get(label(p))?.id ?? "you",
            target: `c:${c.candidateRowId}`,
            style: { stroke: active ? "var(--color-goose-bill)" : "var(--color-deep-water)", strokeOpacity: active ? 0.9 : 0.35, strokeWidth: active ? 2.5 : 1.5, strokeDasharray: p.verified ? undefined : "5 5" },
          };
        }),
      ),
    ];
    return { nodes, edges };
  }, [islands, candidates, routeLabels, hover]);

  return (
    <div className="h-[460px] w-full" role="img" aria-label="Journey graph of suggested routes">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.3 }}
        defaultEdgeOptions={{ type: "straight" }}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        zoomOnScroll={false}
        preventScrolling={false}
        onNodeMouseEnter={(_, n) => n.id.startsWith("c:") && setHover(n.id.slice(2))}
        onNodeMouseLeave={() => setHover(null)}
      />
    </div>
  );
}
