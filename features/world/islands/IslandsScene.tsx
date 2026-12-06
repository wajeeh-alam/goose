"use client";
/**
 * Friend islands (W1): you, your friends as islands joined by wooden bridges, and the people your
 * latest search found as misty islands on a rope line behind the friend they're reached through.
 * Zoom with the buttons, drag to look around when the islands don't all fit, tap an island to see what they share.
 *
 * Data: /api/goose/islands (you + accepted friends, shared interests only) and the sender's own
 * DiscoveryResult. Research glow follows real `discovery.*` events via the scene state.
 */
import { Fragment, useEffect, useRef, useState } from "react";
import type { Candidate } from "@/shared/contracts";
import { AMBIENCE_CSS, Clouds, Flock } from "../Ambience";
import { NATURE_CSS, NatureDefs } from "../art/nature";
import seaAnimated from "@/assets/world/sea-anim.webp";
import seaStill from "@/assets/world/sea-still.webp";
import { whyBullets } from "@/features/compose/matchCopy";
import { Goose } from "../Goose";
import { ScenePlate } from "../ScenePlate";
import type { Island as ResearchIsland } from "../sceneMachine";
import { BridgeArt, Island, IslandDefs, IslandPlate, ISLAND_CSS, rng } from "./art";
import { MatchResearchPanel, platformName, ReasonList, type Result as ResearchResult } from "./MatchResearchPanel";
import { bounds, CENTER, layoutIslands, mutualSpots, scoutSpots, SQUASH, type IslandSpot, type Person, signIconFor, type SignIcon } from "./layout";
import iconCode from "@/assets/world/islands/icons/code.webp";
import iconArt from "@/assets/world/islands/icons/art.webp";
import iconMusic from "@/assets/world/islands/icons/music.webp";
import iconBooks from "@/assets/world/islands/icons/books.webp";
import iconSport from "@/assets/world/islands/icons/sport.webp";
import iconFilm from "@/assets/world/islands/icons/film.webp";
import iconGarden from "@/assets/world/islands/icons/garden.webp";
import iconCooking from "@/assets/world/islands/icons/cooking.webp";
import iconGames from "@/assets/world/islands/icons/games.webp";
import iconPitch from "@/assets/world/islands/icons/pitch.webp";
import iconRunning from "@/assets/world/islands/icons/running.webp";
import iconStar from "@/assets/world/islands/icons/star.webp";
import iconCity from "@/assets/world/islands/icons/city.webp";
import iconPeople from "@/assets/world/islands/icons/people.webp";
import iconYoga from "@/assets/world/islands/icons/yoga.webp";
import iconHeart from "@/assets/world/islands/icons/heart.webp";
import { SWARM_CSS, SwarmLayer, type SwarmAnchor } from "./swarm";

type IslandsData = { me: Person; friends: Person[] };

type Props = {
  found: Candidate[];
  /** The discovery run the found people came from (for "Research this match"). */
  foundRunId?: string | null;
  /** What the sender is looking for, to focus the research. */
  goal?: string | null;
  research: ResearchIsland[];
  /** The discovery run `research` belongs to (the swarm clears once that run's results are in). */
  researchRunId?: string | null;
  reduced: boolean;
  refreshKey?: number;
  onOpenFriends?: () => void;
  /** A card sits on the right (wide screens): fit the islands into the space left of it. */
  rightPanel?: boolean;
  /** While the message can still be edited: put a researched opener into it. */
  onUseOpener?: (text: string) => void;
};

const VIEW = { w: 1600, h: 900 };

type Camera = { x: number; y: number; z: number };

/** How long the keep/sink animation plays after a search's results land, before the swarm clears. */
const SWARM_LINGER_MS = 3200;

export function IslandsScene({ found, foundRunId = null, goal = null, research, researchRunId = null, reduced, refreshKey = 0, onOpenFriends, rightPanel = false, onUseOpener }: Props) {
  const [data, setData] = useState<IslandsData | null>(null);
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const camera = useRef<Camera>({ x: 0, y: 0, z: 1 });
  const archipelago = useRef<SVGGElement>(null);
  const panFrame = useRef<number | null>(null);
  const [hidden, setHidden] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  // What the camera may show: the islands' bounds and the strip of water they fit in. Drag-to-pan is
  // only on when the islands don't fit, and never lifts an island above the horizon.
  const frame = useRef<{ b: ReturnType<typeof bounds>; left: number; right: number; top: number; bottom: number } | null>(null);
  const [pannable, setPannable] = useState(false);
  // Tall (phone) screens may zoom out further, so the whole arc fits the width instead of being cropped.
  const [tall, setTall] = useState(false);
  useEffect(() => {
    const check = () => { const el = svgRef.current; setTall(!!el && el.clientHeight > el.clientWidth * 1.1); };
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);
  const drag = useRef<{ pointerId: number; x: number; y: number; origin: Camera; unitsPerPixel: number; next: Camera } | null>(null);
  const dragged = useRef(false);
  /** Island under the pointer, with where to show its preview (px inside the scene). */
  const [hover, setHover] = useState<{ key: string; left: number; top: number } | null>(null);
  /** Research already done this session, by island key (for the hover preview). */
  const [researched, setResearched] = useState<Record<string, ResearchResult>>({});
  const peeked = useRef(new Set<string>());

  useEffect(() => {
    let live = true;
    fetch("/api/goose/islands", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((d: IslandsData) => live && setData(d))
      .catch(() => live && setError(true));
    return () => {
      live = false;
    };
  }, [refreshKey]);

  useEffect(() => {
    const onVis = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  useEffect(() => () => {
    if (panFrame.current !== null) cancelAnimationFrame(panFrame.current);
  }, []);

  // Which go-between each research worker went through: a friend island, or (Instagram mutuals,
  // anyone not on Goose yet) an island of their own for this search.
  const friendKeyFor = (label: string | null) => {
    if (!data || !label) return null;
    const l = label.toLowerCase();
    const f = data.friends.find((p) => l === p.displayName.toLowerCase()) ?? data.friends.find((p) => l.includes(p.displayName.toLowerCase().split(" ")[0]!));
    return f ? `p:${f.id}` : null;
  };
  const active = research.filter((r) => r.status !== "dim" && !!r.label);
  const mutualKey = active.filter((r) => !friendKeyFor(r.label)).map((r) => `${r.slot}:${r.label}`).join("|");

  const { islands, bridges } = buildArchipelago(data, found, mutualKey);
  const byKey = new Map(islands.map((i) => [i.key, i]));
  const anchorKey = (r: ResearchIsland) => friendKeyFor(r.label) ?? `m:${r.slot}`;

  // The swarm shows while a search runs and briefly after its results land (keep/sink plays out).
  const [settledRun, setSettledRun] = useState<string | null>(null);
  const resultsIn = !!researchRunId && foundRunId === researchRunId;
  useEffect(() => {
    if (!resultsIn) return;
    const t = setTimeout(() => setSettledRun(researchRunId), SWARM_LINGER_MS);
    return () => clearTimeout(t);
  }, [resultsIn, researchRunId]);
  const me = data ? byKey.get(`p:${data.me.id}`) : undefined;
  const anchors: SwarmAnchor[] =
    me && researchRunId !== settledRun
      ? active.flatMap((r) => {
          const A = byKey.get(anchorKey(r));
          if (!A) return [];
          return [{ slot: r.slot, x: A.x, y: A.y, r: A.r, status: r.status as SwarmAnchor["status"], label: r.label ?? "a friend", scanned: r.scanned, kept: r.kept, from: edge(me, A), to: edge(A, me) }];
        })
      : [];

  // Keeps the islands inside the water strip: centred when they fit, otherwise pannable edge to edge.
  function clampCam(c: Camera) {
    const f = frame.current;
    if (!f) return c;
    const axis = (pos: number, lo: number, hi: number, min: number, max: number) =>
      (max - min) * c.z <= hi - lo ? (lo + hi) / 2 - ((min + max) / 2) * c.z : Math.min(lo - min * c.z, Math.max(hi - max * c.z, pos));
    return { z: c.z, x: axis(c.x, f.left, f.right, f.b.minX, f.b.maxX), y: axis(c.y, f.top, f.bottom, f.b.minY, f.b.maxY) };
  }
  // A camera move changes only this SVG group. React can keep the island artwork in place.
  function placeCamera(next: Camera) {
    camera.current = next;
    archipelago.current?.setAttribute("transform", `translate(${next.x.toFixed(1)} ${next.y.toFixed(1)}) scale(${next.z.toFixed(3)})`);
  }

  function stopPan() {
    drag.current = null;
    if (panFrame.current !== null) {
      cancelAnimationFrame(panFrame.current);
      panFrame.current = null;
    }
  }

  // Fit the camera whenever the set of islands changes.
  // Room is kept for a full fan of scout islets around each go-between, so the camera doesn't jump as they appear.
  const anchorFit = anchors.map((a) => `${a.slot}@${Math.round(a.x)},${Math.round(a.y)}`).join("|");
  const fitKey = islands.map((i) => i.key).join("|") + "#" + anchorFit + (rightPanel ? "#panel" : "") + (tall ? "#tall" : "");
  useEffect(() => {
    if (!islands.length) return;
    const scouts = anchors.flatMap((a) => scoutSpots(a, 10)).map((p) => ({ ...p, key: "", kind: "found" as const, label: "", interests: [], seed: 0 }));
    const b = bounds([...islands, ...scouts]);
    // Keep the archipelago between the horizon (y≈230) and the composer (bottom ~110px).
    // The part of the scene actually on screen (the svg is cropped to fill), minus the card if any.
    const el = svgRef.current;
    const aspect = el && el.clientHeight ? el.clientWidth / el.clientHeight : VIEW.w / VIEW.h;
    const vw = Math.min(VIEW.w, VIEW.h * aspect);
    const x0 = (VIEW.w - vw) / 2;
    const panel = rightPanel && !!el && el.clientWidth >= 768;
    // Narrow screens put the card along the bottom (at most 60% of the screen): fit the islands above it.
    const sheet = rightPanel && !!el && el.clientWidth < 768 && el.clientHeight > 0;
    const top = 240;
    const bottom = sheet ? Math.max(top + 160, VIEW.h * (1 - Math.min(0.62, 500 / el!.clientHeight))) : VIEW.h - 190;
    const room = panel ? vw * 0.5 : vw - 70;
    const midX = panel ? x0 + vw * 0.27 : VIEW.w / 2;
    // Always fit the height, so no island ever sits above the horizon; too wide at a readable size pans sideways.
    const z = Math.min(1.45, (bottom - top) / (b.maxY - b.minY + 70), Math.max(tall ? 0.12 : sheet ? 0.25 : 0.42, room / (b.maxX - b.minX)));
    const midY = (top + bottom) / 2;
    frame.current = { b, left: midX - room / 2, right: midX + room / 2, top, bottom };
    const t = setTimeout(() => {
      setPannable((b.maxX - b.minX) * z > room + 1 || (b.maxY - b.minY) * z > bottom - top + 1);
      stopPan();
      placeCamera(clampCam({ x: midX - CENTER.x * z, y: midY - CENTER.y * z, z }));
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  const researching = (s: IslandSpot) => active.some((r) => r.status === "lit" && anchorKey(r) === s.key);
  const anyResearch = research.some((r) => r.status === "lit");

  const showHover = (s: IslandSpot) => {
    const el = svgRef.current, ctm = el?.getScreenCTM();
    if (!el || !ctm) return;
    // Top of the island, through the camera and the svg's own scaling, in px inside the scene.
    const p = el.createSVGPoint();
    const cam = camera.current;
    p.x = s.x * cam.z + cam.x;
    p.y = (s.y - s.r * SQUASH * 1.25) * cam.z + cam.y;
    const q = p.matrixTransform(ctm), box = el.getBoundingClientRect();
    setHover({ key: s.key, left: q.x - box.left, top: q.y - box.top });
    // A look already done for a found person comes back for free (peek never runs a new one).
    if (s.kind === "found" && foundRunId && !peeked.current.has(s.key)) {
      peeked.current.add(s.key);
      fetch("/api/goose/research", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ runId: foundRunId, candidateRowId: s.key.replace(/^c:/, ""), peek: true }) })
        .then((res) => (res.status === 200 ? (res.json() as Promise<ResearchResult>) : null))
        .then((r) => r && setResearched((m) => ({ ...m, [s.key]: r })))
        .catch(() => {});
    }
  };

  const zoomBy = (k: number) => {
    stopPan();
    setHover(null);
    const c = camera.current;
    const z = Math.max(0.45, Math.min(1.6, c.z * k));
    const cx = VIEW.w / 2, cy = 525; // zoom around the middle of the view
    const f = frame.current;
    if (f) setPannable((f.b.maxX - f.b.minX) * z > f.right - f.left + 1 || (f.b.maxY - f.b.minY) * z > f.bottom - f.top + 1);
    placeCamera(clampCam({ z, x: cx - ((cx - c.x) * z) / c.z, y: cy - ((cy - c.y) * z) / c.z }));
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!e.isPrimary || e.button !== 0) return;
    dragged.current = false;
    if (!pannable) return;
    const el = e.currentTarget;
    const unitsPerPixel = 1 / Math.max(el.clientWidth / VIEW.w, el.clientHeight / VIEW.h);
    drag.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, origin: camera.current, unitsPerPixel, next: camera.current };
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    const mx = e.clientX - d.x, my = e.clientY - d.y;
    if (!dragged.current && Math.hypot(mx, my) < 5) return;
    if (!dragged.current) e.currentTarget.setPointerCapture(e.pointerId);
    dragged.current = true;
    setHover(null);
    d.next = { ...d.origin, x: d.origin.x + mx * d.unitsPerPixel, y: d.origin.y + my * d.unitsPerPixel };
    if (panFrame.current !== null) return;
    panFrame.current = requestAnimationFrame(() => {
      panFrame.current = null;
      placeCamera(clampCam(d.next));
    });
  };

  const endDrag = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    if (dragged.current) placeCamera(clampCam(d.next));
    stopPan();
  };

  const sel = selected ? byKey.get(selected) ?? null : null;
  const ordered = [...islands].sort((a, b) => a.y - b.y);

  return (
    <div className="absolute inset-0">
      <ScenePlate src={reduced ? seaStill.src : seaAnimated.src} viewBox={`0 0 ${VIEW.w} ${VIEW.h}`} />
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VIEW.w} ${VIEW.h}`}
        preserveAspectRatio="xMidYMid slice"
        className={`absolute inset-0 size-full touch-none select-none ${pannable ? "cursor-grab active:cursor-grabbing" : ""} ${hidden || reduced ? "is-paused lk-paused" : ""}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onPointerLeave={(e) => { if (!dragged.current) endDrag(e); }}
        onLostPointerCapture={endDrag}
        role="img"
        aria-label={`Your islands: you${data ? ` and ${data.friends.length} ${data.friends.length === 1 ? "friend" : "friends"}` : ""}${found.length ? `, plus ${found.length} ${found.length === 1 ? "person" : "people"} Goose found` : ""}.`}
      >
        <IslandDefs />
        <NatureDefs />
        <style>{ISLAND_CSS + AMBIENCE_CSS + SWARM_CSS + NATURE_CSS}</style>

        {/* sky band and sun on the horizon (does not pan: it's far away) */}
        <g aria-hidden="true">
          <g transform="translate(0 -70)">
            <clipPath id="is-skyclip">
              <rect width={VIEW.w} height="290" />
            </clipPath>
            <g clipPath="url(#is-skyclip)">
              <Clouds />
              <Flock />
            </g>
          </g>
          <Sea reduced={reduced} />
        </g>

        {/* the archipelago (pans and zooms) */}
        <g ref={archipelago}>
          {ordered.map((s) => (
            <Fragment key={s.key}>
            <g
              transform={`translate(${s.x.toFixed(1)} ${s.y.toFixed(1)})`}
              className="cursor-pointer"
              onClick={() => {
                if (dragged.current) return;
                setSelected((k) => (k === s.key ? null : s.key));
              }}
              onPointerEnter={(e) => e.pointerType === "mouse" && !drag.current && showHover(s)}
              onPointerLeave={() => setHover((h) => (h?.key === s.key ? null : h))}
              aria-hidden="true"
            >
              <Island spot={s} selected={selected === s.key} researching={researching(s)} reduced={reduced}>
                {s.kind === "me" && (
                  <g transform={`translate(${s.r * 0.42} ${s.r * SQUASH * 0.15}) scale(0.5)`}>
                    <Goose mode={anyResearch ? "listening" : "idle"} standing carrying={false} moving={false} reduced={reduced} />
                  </g>
                )}
              </Island>
            </g>
            {/* bridges run grass to grass: drawn over the farther island's cliff, under the nearer island */}
            <g aria-hidden="true">
              {bridges.map((b) => {
                const A = byKey.get(b.from), B = byKey.get(b.to);
                if (!A || !B || (A.y <= B.y ? A : B) !== s) return null;
                return <BridgeArt key={b.key} a={edge(A, B)} b={edge(B, A)} kind={b.kind} width={Math.min(A.r, B.r) * (b.kind === "mutual" ? 0.42 : 0.5)} reduced={reduced} active={selected === b.to || selected === b.from} />;
              })}
            </g>
            </Fragment>
          ))}
          <g aria-hidden="true" className="pointer-events-none">
            {ordered.map((s) => (
              <g key={s.key} transform={`translate(${s.x.toFixed(1)} ${s.y.toFixed(1)})`}>
                <IslandPlate spot={s} />
              </g>
            ))}
          </g>
          <SwarmLayer anchors={anchors} reduced={reduced} />
        </g>
      </svg>

      {/* camera controls */}
      <div className="scene-ctl pointer-events-auto absolute bottom-24 right-4 h-auto flex-col gap-0 overflow-hidden max-md:bottom-auto max-md:right-3 max-md:top-[7.2rem] max-md:flex-row">
        <button type="button" onClick={() => zoomBy(1.15)} className="grid size-9 place-items-center text-lg leading-none hover:bg-[#fffaf1] max-md:size-8" aria-label="Zoom in">+</button>
        <button type="button" onClick={() => zoomBy(1 / 1.15)} className="grid size-9 place-items-center border-t border-ui-muted/15 text-lg leading-none hover:bg-[#fffaf1] max-md:size-8 max-md:border-l max-md:border-t-0" aria-label="Zoom out">−</button>
      </div>

      {/* hover preview (mouse only; the card and the list below carry the same information) */}
      {hover && hover.key !== selected && byKey.get(hover.key) && (
        <IslandPreview spot={byKey.get(hover.key)!} byKey={byKey} research={researched[hover.key] ?? null} left={hover.left} top={hover.top} />
      )}

      {/* accessible list + details for the selected island */}
      <IslandCard spot={sel} byKey={byKey} match={sel ? found.find((c) => `c:${c.candidateRowId}` === sel.key) ?? null : null} runId={foundRunId} goal={goal} onUseOpener={onUseOpener} onResearched={(r) => sel && setResearched((m) => ({ ...m, [sel.key]: r }))} onClose={() => setSelected(null)} />
      {data && data.friends.length === 0 && !sel && !islands.some((i) => i.kind === "mutual") && (
        <div className="pointer-events-auto absolute left-1/2 top-20 w-[min(26rem,90%)] -translate-x-1/2 paper rounded-2xl px-4 py-3 text-center text-sm text-ui-ink">
          <p className="font-display text-lg">Your island is a little lonely.</p>
          <p className="mt-1 text-ui-muted">Bridges appear when friends accept your invite.</p>
          {onOpenFriends && (
            <button type="button" onClick={onOpenFriends} className="paper-btn paper-btn-teal mt-2 px-3 py-1 text-xs">
              Invite a friend
            </button>
          )}
        </div>
      )}
      {error && <p className="absolute left-1/2 top-20 -translate-x-1/2 paper-flat rounded-full px-3 py-1 text-sm text-ui-ink">Couldn&apos;t load your islands.</p>}
      <ul className="sr-only">
        {islands.map((s) => (
          <li key={s.key}>
            <button type="button" onClick={() => setSelected(s.key)}>
              {describe(s, byKey)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function buildArchipelago(data: IslandsData | null, found: Candidate[], mutualKey: string) {
  if (!data) return { islands: [] as IslandSpot[], bridges: [] as ReturnType<typeof layoutIslands>["bridges"] };
  const base = layoutIslands(data.me, data.friends, found);
  const mutuals = mutualKey ? mutualKey.split("|").map((k) => ({ slot: Number(k.split(":")[0]), label: k.slice(k.indexOf(":") + 1) })) : [];
  const m = mutualSpots(`p:${data.me.id}`, mutuals, data.friends.length);
  return { islands: [...base.islands, ...m.islands], bridges: [...m.bridges, ...base.bridges] };
}

/** Point on island A's rim facing island B (where a bridge lands). */
function edge(A: IslandSpot, B: IslandSpot) {
  const dx = B.x - A.x, dy = B.y - A.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const rx = A.r * 0.9, ry = A.r * SQUASH * 1.0;
  const t = 0.86 / Math.sqrt((ux / rx) ** 2 + (uy / ry) ** 2);
  return { x: A.x + ux * t, y: A.y + uy * t };
}

function describe(s: IslandSpot, byKey: Map<string, IslandSpot>) {
  if (s.kind === "me") return `Your island${s.interests.length ? `: ${s.interests.join(", ")}` : ""}`;
  if (s.kind === "friend") return `${s.label}, your friend${s.interests.length ? `, into ${s.interests.join(", ")}` : ""}`;
  if (s.kind === "mutual") return `${s.label}, someone you know off Goose. Goose looked through their network for this search`;
  const via = s.via ? byKey.get(s.via)?.label : null;
  return `${s.label}, found by Goose${via ? ` through ${via}` : ""}`;
}

const SIGN_ICONS: Record<SignIcon, { src: string }> = {
  code: iconCode, art: iconArt, music: iconMusic, books: iconBooks, sport: iconSport, film: iconFilm, garden: iconGarden, cooking: iconCooking, games: iconGames, pitch: iconPitch, running: iconRunning, star: iconStar, city: iconCity, people: iconPeople, yoga: iconYoga, heart: iconHeart,
};

/** A small note above the island under the mouse: who it is, and what a look at them found. */
function IslandPreview({ spot, byKey, research, left, top }: { spot: IslandSpot; byKey: Map<string, IslandSpot>; research: ResearchResult | null; left: number; top: number }) {
  const via = spot.via ? byKey.get(spot.via)?.label : null;
  const line =
    spot.kind === "me" ? "Your island"
    : spot.kind === "friend" ? `Your friend${spot.interests.length ? ` · into ${spot.interests.slice(0, 3).join(", ")}` : ""}`
    : spot.kind === "mutual" ? "Someone you know off Goose"
    : `Found by Goose${via ? ` through ${via}` : ""}`;
  const accounts = research?.accounts ?? [];
  const shared = research?.commonGround[0];
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute z-10 w-max max-w-[16rem] -translate-x-1/2 -translate-y-full paper rounded-2xl px-3 py-2 text-ui-ink"
      style={{ left, top }}
    >
      <p className="font-display text-sm leading-tight">{spot.label}</p>
      <p className="text-[11px] text-ui-muted">{line}</p>
      {spot.kind === "found" &&
        (research ? (
          <>
            {shared && <p className="mt-1 text-[11px] leading-snug">✿ {shared}</p>}
            {accounts.length > 0 && <p className="mt-0.5 text-[11px] text-ui-muted">Also on {accounts.map((a) => platformName(a.platform)).join(" · ")}</p>}
          </>
        ) : (
          <p className="mt-0.5 text-[11px] text-ui-muted">Click to see why, or research them</p>
        ))}
    </div>
  );
}

function IslandCard({ spot, byKey, match, runId, goal, onUseOpener, onResearched, onClose }: { spot: IslandSpot | null; byKey: Map<string, IslandSpot>; match: Candidate | null; runId: string | null; goal: string | null; onUseOpener?: (text: string) => void; onResearched?: (r: ResearchResult) => void; onClose: () => void }) {
  if (!spot) return null;
  const via = spot.via ? byKey.get(spot.via)?.label : null;
  const found = spot.kind === "found";
  // The route line already says how they're connected, so that bullet is left off.
  const reasons = match ? whyBullets(match).filter((b) => !/^Connected through/.test(b)) : [];
  const kindLine =
    spot.kind === "me" ? "Your island" : spot.kind === "mutual" ? "You know them off Goose" : null;
  return (
    <section
      aria-label={found ? "Why Goose found them" : "Island details"}
      className="pointer-events-auto absolute left-4 top-16 w-[min(21rem,calc(100%-2rem))] paper rounded-[1.5rem] p-4 text-ui-ink"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          {kindLine && <p className="text-[11px] uppercase tracking-wide text-ui-muted">{kindLine}</p>}
          <h2 className="font-display text-lg">{spot.label}</h2>
          {found && <p className="text-sm text-ui-muted">{via ? (spot.forwarded ? `One friend away · ${via} can pass it on` : `One friend away · through ${via}`) : "One friend away"}</p>}
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded-full px-2 text-ui-muted hover:text-ui-ink">×</button>
      </div>
      {found ? (
        <>
          {runId ? (
            <MatchResearchPanel key={spot.key} runId={runId} candidateRowId={spot.key.replace(/^c:/, "")} goal={goal} reasons={reasons} onUseOpener={onUseOpener} onResult={onResearched} />
          ) : (
            <ReasonList items={reasons} />
          )}
        </>
      ) : spot.interests.length > 0 ? (
        <ul className="mt-2.5 flex flex-wrap gap-1.5">
          {spot.interests.map((t) => (
            <li key={t} className="wood-board wood-board-light flex items-center gap-1.5 px-3 py-0.5 text-[11px] font-semibold [filter:drop-shadow(0_1px_1px_rgb(40_30_20/0.25))]">
              <span aria-hidden className="size-3.5 shrink-0 bg-contain bg-center bg-no-repeat" style={{ backgroundImage: `url(${SIGN_ICONS[signIconFor(t)].src})` }} />
              {t}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-ui-muted">No interests shared yet.</p>
      )}
    </section>
  );
}

/** Sparkles across the sea. Fixed positions so it never flickers. */
function Sea({ reduced }: { reduced: boolean }) {
  const rand = rng(0.4242);
  const sparkles = Array.from({ length: 18 }, () => ({ x: rand() * 1600, y: 260 + rand() * 640, d: rand() * 3.2 }));
  return (
    <g>
      {sparkles.map((s, i) => (
        <path key={i} className={reduced ? "" : "is-twinkle"} style={{ animationDelay: `${-s.d}s` }} d={`M ${s.x} ${s.y - 4} L ${s.x + 1.2} ${s.y} L ${s.x} ${s.y + 4} L ${s.x - 1.2} ${s.y} Z`} fill="#fffaf0" opacity="0" />
      ))}
    </g>
  );
}
