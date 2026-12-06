"use client";
/**
 * The quiet lake (W1, spec §3–4). Original layered SVG: lavender sky, apricot horizon, sun bloom,
 * hazy research islands, teal water with a reflection strip, a grassy shore, dock and reeds.
 * Decoration is aria-hidden; state is announced through an HTML live region by the caller.
 */
import { animate } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AMBIENCE_CSS, Clouds, Flock } from "./Ambience";
import lakeAnimated from "@/assets/world/lake-anim.webp";
import lakeStill from "@/assets/world/lake-still.webp";
import { ScenePlate } from "./ScenePlate";
import { NATURE_CSS, NatureDefs } from "./art/nature";
import { clipMs, HOME_SWIM_END, homePath, isStanding, OFF_DOCK_END, onDock, randomWaterSpot, restingSpot, roamPath, roamSeconds, SPOTS, waterSpot, type Spot } from "./choreography";
import { Goose } from "./Goose";
import type { Island, SceneState } from "./sceneMachine";

type Props = {
  scene: SceneState;
  reduced: boolean;
  onEnvelope: () => void;
  onRippleDone: (bottleId: string) => void;
  /** Playful taps on the scene (decoration only; never changes app state). */
  onPoke?: (what: "goose" | "water" | "flock" | "cloud") => void;
};

/** The plate's three hazy far islands: the friends' networks Goose explores and swims out to. */
const ISLAND_SPOTS = [
  { x: 770, y: 476, w: 120 },
  { x: 1010, y: 472, w: 150 },
  { x: 1340, y: 478, w: 130 },
];


const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const bez = (a: number, c: number, b: number, t: number) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * c + t * t * b;
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** Position along the clip for progress p in [0,1]. */
function pathFor(mode: SceneState["mode"], from: Spot): ((p: number) => Spot) | null {
  if (mode === "departing") {
    const { dockEdge, nearWater, midLake, horizon } = SPOTS;
    return (p) => {
      if (p < 0.28) {
        const t = ease(p / 0.28);
        return { x: lerp(from.x, dockEdge.x, t), y: lerp(from.y, dockEdge.y, t), scale: lerp(from.scale, dockEdge.scale, t) };
      }
      if (p < 0.4) {
        // a little hop off the dock into the water
        const t = (p - 0.28) / 0.12;
        return { x: lerp(dockEdge.x, nearWater.x, t), y: lerp(dockEdge.y, nearWater.y, t) - Math.sin(t * Math.PI) * 26, scale: lerp(dockEdge.scale, nearWater.scale, t) };
      }
      const t = ease((p - 0.4) / 0.6);
      return { x: bez(nearWater.x, midLake.x, horizon.x, t), y: bez(nearWater.y, midLake.y + 60, horizon.y, t), scale: lerp(nearWater.scale, horizon.scale, t * t * (3 - 2 * t)) };
    };
  }
  if (mode === "returning") {
    // From wherever the goose is (usually the horizon) along a smooth curve to the dock.
    const { midLake, nearWater } = SPOTS;
    return (p) => {
      const t = ease(p);
      return { x: bez(from.x, midLake.x - 40, nearWater.x, t), y: bez(from.y, midLake.y + 80, nearWater.y, t), scale: lerp(from.scale, nearWater.scale, t * t) };
    };
  }
  return null;
}

/** Narrow screens keep the goose and dock in frame instead of cropping to the lake's center. */
function useViewBox(ref: React.RefObject<SVGSVGElement | null>) {
  const [viewBox, setViewBox] = useState("0 0 1600 900");
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (!width || !height) return;
      const aspect = width / height;
      if (aspect >= 1.5) return setViewBox("0 0 1600 900");
      const w = Math.max(480, 900 * aspect);
      const x = Math.min(1600 - w, Math.max(0, 570 - w / 2));
      setViewBox(`${x.toFixed(0)} 0 ${w.toFixed(0)} 900`);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return viewBox;
}

/** Honks the goose may say when tapped. */
const HONKS = ["Honk!", "Honk honk!", "Hm?", "Honk."];

export function LakeScene({ scene, reduced, onEnvelope, onRippleDone, onPoke }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const viewBox = useViewBox(svgRef);
  const gooseRef = useRef<SVGGElement>(null);
  const pos = useRef<Spot>(SPOTS.dock);
  const [facing, setFacing] = useState<1 | -1>(1);
  const [swimming, setSwimming] = useState(false);
  const [moving, setMoving] = useState(false);
  const [hidden, setHidden] = useState(false);
  const { mode, instant } = scene;
  const [taps, setTaps] = useState<Array<{ id: number; x: number; y: number }>>([]);
  const [honk, setHonk] = useState<{ id: number; text: string } | null>(null);
  const tapId = useRef(0);
  /** Where the idle goose is paddling to (decoration only; any real mode change cancels it). */
  const [roam, setRoam] = useState<{ id: number; to: Spot | "dock" } | null>(null);
  const place = useCallback((s: Spot) => {
    pos.current = s;
    gooseRef.current?.setAttribute("transform", `translate(${s.x.toFixed(1)} ${s.y.toFixed(1)}) scale(${s.scale.toFixed(3)})`);
  }, []);

  function tapWater(e: React.MouseEvent<SVGElement>) {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    const id = ++tapId.current;
    setTaps((t) => [...t.slice(-5), { id, x: p.x, y: p.y }]);
    setTimeout(() => setTaps((t) => t.filter((r) => r.id !== id)), 1900);
    // An idle goose paddles over to see what the fuss is about.
    if (mode === "idle") setRoam({ id, to: waterSpot(p.x, p.y) });
    onPoke?.("water");
  }

  function tapGoose() {
    if (mode === "delivering") return onEnvelope();
    const id = ++tapId.current;
    setHonk({ id, text: HONKS[id % HONKS.length] });
    setTimeout(() => setHonk((h) => (h?.id === id ? null : h)), 1300);
    onPoke?.("goose");
  }

  // Move the goose. Transforms are written straight to the DOM: no re-render per frame.
  useEffect(() => {
    const apply = place;
    const from = { ...pos.current };
    const target = restingSpot(mode);
    // Coming home to the dock from the water (after roaming or a trip): swim, hop up, walk.
    const swimHome = !instant && !reduced && target === SPOTS.dock && !onDock(from);
    const path = pathFor(mode, from) ?? (swimHome ? homePath(from) : null);
    // Replayed history (reloads, reconnects) appears in place; only live events travel.
    const still = instant || reduced;
    const duration = still ? 0 : swimHome ? roamSeconds(from, target) : path ? (clipMs(mode, reduced) ?? 0) / 1000 : Math.min(3.6, Math.hypot(target.x - from.x, target.y - from.y) / 220);
    const end = swimHome ? target : path && !instant ? path(1) : path ? (mode === "departing" ? SPOTS.horizon : SPOTS.nearWater) : target;
    const timers: ReturnType<typeof setTimeout>[] = [];
    // Defer state updates out of the effect body (react-hooks/set-state-in-effect).
    timers.push(setTimeout(() => {
      setFacing(mode === "departing" ? 1 : end.x < from.x - 4 ? -1 : mode === "idle" || mode === "listening" || mode === "preparing" ? 1 : facingFor(mode));
      setSwimming(mode === "departing" ? false : swimHome || !isStanding(mode));
      setMoving(duration > 0);
      setRoam(null);
    }, 0));
    if (swimHome) timers.push(setTimeout(() => setSwimming(false), (duration * 1000 * HOME_SWIM_END) | 0));
    if (mode === "departing") timers.push(setTimeout(() => setSwimming(true), (duration * 1000 * 0.33) | 0));
    if (duration === 0) {
      apply(end);
      return () => timers.forEach(clearTimeout);
    }
    const controls = animate(0, 1, {
      duration,
      ease: "linear",
      onUpdate: (p) => apply(path ? path(p) : { x: lerp(from.x, target.x, ease(p)), y: lerp(from.y, target.y, ease(p)), scale: lerp(from.scale, target.scale, ease(p)) }),
      onComplete: () => {
        setMoving(false);
        if (mode === "idle" || mode === "listening" || mode === "preparing") setFacing(1);
      },
    });
    return () => {
      controls.stop();
      timers.forEach(clearTimeout);
    };
  }, [mode, reduced, instant, place]);

  // Roaming: only while idle. The next real mode change stops it and brings the goose home.
  useEffect(() => {
    if (!roam || mode !== "idle") return;
    const from = { ...pos.current };
    const home = roam.to === "dock";
    const to = home ? SPOTS.dock : (roam.to as Spot);
    if (home && onDock(from)) return;
    const path = home ? homePath(from) : roamPath(from, to);
    const duration = reduced ? 0 : roamSeconds(from, to);
    const startsOnDock = onDock(from);
    const timers: ReturnType<typeof setTimeout>[] = [];
    timers.push(setTimeout(() => {
      setFacing(to.x < from.x - 4 ? -1 : 1);
      setSwimming(home || !startsOnDock);
      setMoving(duration > 0);
    }, 0));
    if (!home && startsOnDock) timers.push(setTimeout(() => setSwimming(true), (duration * 1000 * OFF_DOCK_END) | 0));
    if (home) timers.push(setTimeout(() => setSwimming(false), (duration * 1000 * HOME_SWIM_END) | 0));
    if (duration === 0) {
      place(path(1));
      timers.push(setTimeout(() => { setMoving(false); setSwimming(!home); if (home) setFacing(1); }, 0));
      return () => timers.forEach(clearTimeout);
    }
    const controls = animate(0, 1, {
      duration,
      ease: "linear",
      onUpdate: (p) => place(path(p)),
      onComplete: () => {
        setMoving(false);
        if (home) {
          setSwimming(false);
          setFacing(1);
        }
      },
    });
    return () => {
      controls.stop();
      timers.forEach(clearTimeout);
    };
  }, [roam, mode, reduced, place]);

  // Left alone, the goose wanders: a paddle now and then, and back to the dock sometimes.
  useEffect(() => {
    if (mode !== "idle" || reduced || hidden) return;
    const t = setInterval(() => {
      const id = ++tapId.current;
      const goHome = !onDock(pos.current) && Math.random() < 0.35;
      setRoam({ id, to: goHome ? "dock" : randomWaterSpot() });
    }, 11_000);
    return () => clearInterval(t);
  }, [mode, reduced, hidden]);

  // Pause decorative loops while the tab is hidden.
  useEffect(() => {
    const onVis = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  // Each quiet ripple shows once, then clears.
  useEffect(() => {
    if (!scene.ripples.length) return;
    const t = setTimeout(() => scene.ripples.forEach(onRippleDone), reduced ? 400 : 3200);
    return () => clearTimeout(t);
  }, [scene.ripples, onRippleDone, reduced]);

  const standing = !swimming;
  const carrying = mode === "preparing" || mode === "departing" || mode === "returning" || mode === "delivering";
  const delivering = mode === "delivering";

  const foreground = (
    <svg
      ref={svgRef}
      viewBox={viewBox}
      preserveAspectRatio="xMidYMid slice"
      className={`absolute inset-0 size-full select-none ${hidden || reduced ? "lk-paused" : ""}`}
      role="img"
      aria-label="A quiet lake at sunset with a goose by a little dock"
    >
      <defs>
        <linearGradient id="lk-far-haze" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f3d6cf" stopOpacity="0" />
          <stop offset="0.7" stopColor="#f3d6cf" stopOpacity="0.28" />
          <stop offset="1" stopColor="#f3d6cf" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="lk-glow">
          <stop offset="0" stopColor="#ffe2c4" stopOpacity="0.95" />
          <stop offset="1" stopColor="#ffe2c4" stopOpacity="0" />
        </radialGradient>
      </defs>
      <NatureDefs />
      <style>{SCENE_CSS + AMBIENCE_CSS + NATURE_CSS}</style>

      {/* drifting clouds and the occasional flock: tappable, decorative */}
      <g aria-hidden="true">
        <Clouds onPoke={() => onPoke?.("cloud")} />
        <Flock onPoke={() => onPoke?.("flock")} />
      </g>
      <g aria-hidden="true">
        <rect x="0" y="440" width="1600" height="60" fill="url(#lk-far-haze)" pointerEvents="none" />
        {scene.islands.map((island) => (
          <ResearchIsland key={island.slot} island={island} {...ISLAND_SPOTS[island.slot]} reduced={reduced} />
        ))}

        {/* water */}
        <rect y="480" width="1600" height="420" fill="transparent" onClick={tapWater} className="cursor-pointer" />
        {/* ripples where the water was tapped */}
        <g fill="none" stroke="#fdf6ec" strokeOpacity="0.6" strokeWidth="3" strokeLinecap="round" pointerEvents="none" style={{ filter: "blur(1.2px)" }}>
          {taps.map((t) => (
            <g key={t.id}>
              <ellipse className="lk-tap" cx={t.x} cy={t.y} rx="30" ry="4.5" />
              <ellipse className="lk-tap" style={{ animationDelay: ".35s", opacity: 0 }} cx={t.x} cy={t.y} rx="20" ry="3" />
            </g>
          ))}
        </g>

      </g>

      {/* the goose */}
      <g ref={gooseRef} transform={`translate(${SPOTS.dock.x} ${SPOTS.dock.y})`}>
        <g transform={`scale(${facing} 1)`}>
          <g key={honk?.id ?? 0} className={honk && !reduced ? "lk-hop" : ""} onClick={tapGoose} style={{ cursor: "pointer" }}>
            <Goose mode={mode} standing={standing} carrying={carrying} moving={moving} reduced={reduced} glow={delivering} />
          </g>
          {delivering && (
            // Pointer target only: the HTML "Open it" button is the accessible, keyboard equivalent.
            <g onClick={onEnvelope} aria-hidden="true" className="cursor-pointer">
              <circle cx="100" cy={swimming ? -127 : -149} r="36" fill="transparent" stroke="transparent" strokeWidth="3" strokeDasharray="6 6" />
            </g>
          )}
        </g>
        {honk && (
          <g key={honk.id} className={reduced ? "" : "lk-bubble"} aria-hidden="true" pointerEvents="none">
            <rect x={facing === 1 ? 70 : -150} y={swimming ? -210 : -235} width="96" height="34" rx="17" fill="#fffaf2" opacity="0.95" />
            <text x={facing === 1 ? 118 : -102} y={swimming ? -188 : -213} textAnchor="middle" fontSize="17" fontWeight="600" fill="var(--ui-ink)">
              {honk.text}
            </text>
          </g>
        )}
      </g>

      {/* quiet expiry ripples at the horizon */}
      {scene.ripples.map((b, i) => (
        <g key={b} fill="none" stroke="#f6efe6" strokeWidth="2" aria-hidden="true">
          <ellipse className="lk-expire" cx={SPOTS.horizon.x + i * 30} cy={SPOTS.horizon.y + 6} rx="30" ry="4" />
          <ellipse className="lk-expire lk-d2" cx={SPOTS.horizon.x + i * 30} cy={SPOTS.horizon.y + 6} rx="30" ry="4" />
        </g>
      ))}

      {/* sun glints twinkling along the reflection */}
      {!reduced && (
        <g aria-hidden="true" fill="#fff6e4" pointerEvents="none">
          {[[1060, 492, 0], [1128, 520, 1.1], [1084, 556, 2.3], [1150, 584, 0.6], [1040, 612, 1.8], [1112, 640, 2.9]].map(([x, y, d], i) => (
            <path key={i} className="lk-glint" style={{ animationDelay: `${-d}s` }} d={`M ${x} ${y - 7} L ${x + 1.6} ${y - 1.6} L ${x + 7} ${y} L ${x + 1.6} ${y + 1.6} L ${x} ${y + 7} L ${x - 1.6} ${y + 1.6} L ${x - 7} ${y} L ${x - 1.6} ${y - 1.6} Z`} />
          ))}
        </g>
      )}
      {/* foreground reeds */}
      <VectorReeds reduced={reduced} />
    </svg>
  );

  return (
    <>
      <ScenePlate src={reduced ? lakeStill.src : lakeAnimated.src} viewBox={viewBox} />
      {foreground}
    </>
  );
}

/** Shore reeds: vector leaf blades and cattails, painted with a watercolor filter (no flat sticks). */
const BLADES: Array<[number, number, number, number]> = [
  // x, height, lean, width
  [136, 70, -16, 9], [146, 96, -6, 10], [156, 110, 4, 11], [166, 84, 14, 9], [176, 104, -4, 10], [188, 76, 18, 9], [198, 98, 2, 10], [210, 66, 14, 8], [222, 88, -8, 9], [234, 60, 12, 8],
  [1306, 64, -14, 8], [1318, 92, -4, 10], [1330, 108, 6, 11], [1342, 80, -16, 9], [1354, 100, 4, 10], [1366, 72, 16, 9], [1378, 96, -6, 10], [1392, 84, 12, 9], [1406, 104, 2, 10], [1420, 70, 16, 8], [1432, 58, -10, 8],
];
const CATTAILS: Array<[number, number, number]> = [[160, 118, 3], [202, 104, -5], [1336, 122, 5], [1398, 110, -4]];

function VectorReeds({ reduced }: { reduced: boolean }) {
  const base = 906;
  return (
    <g aria-hidden="true" pointerEvents="none" filter="url(#rd-wc)">
      <defs>
        <filter id="rd-wc" x="-20%" y="-20%" width="140%" height="140%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves="2" seed="7" result="warp" />
          <feDisplacementMap in="SourceGraphic" in2="warp" scale="4" xChannelSelector="R" yChannelSelector="G" result="wob" />
          <feTurbulence type="fractalNoise" baseFrequency="0.7" numOctaves="2" seed="2" result="grain" />
          <feColorMatrix in="grain" type="matrix" values="0 0 0 0 0.2  0 0 0 0 0.28  0 0 0 0 0.18  0 0 0 0.22 0" result="tint" />
          <feComposite in="tint" in2="wob" operator="in" result="grainIn" />
          <feMorphology in="wob" operator="erode" radius="1.2" result="inner" />
          <feComposite in="wob" in2="inner" operator="out" result="edge" />
          <feColorMatrix in="edge" type="matrix" values="0.7 0 0 0 0  0 0.75 0 0 0  0 0 0.7 0 0  0 0 0 0.5 0" result="edgeDark" />
          <feMerge><feMergeNode in="wob" /><feMergeNode in="grainIn" /><feMergeNode in="edgeDark" /></feMerge>
        </filter>
        <linearGradient id="rd-blade" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#5f7a52" />
          <stop offset="1" stopColor="#a7b886" />
        </linearGradient>
      </defs>
      {BLADES.map(([x, h, lean, w], i) => (
        <g key={i} className={reduced ? "" : `lk-sway ${["", "lk-d2", "lk-d3"][i % 3]}`} style={{ transformOrigin: `${x}px ${base}px` }}>
          <path
            d={`M ${x - w / 2} ${base} Q ${x - w / 2 + lean * 0.3} ${base - h * 0.55} ${x + lean} ${base - h} Q ${x + w / 2 + lean * 0.35} ${base - h * 0.5} ${x + w / 2} ${base} Z`}
            fill={i % 2 ? "url(#rd-blade)" : "#7f9566"}
            opacity={i % 3 === 2 ? 0.8 : 1}
          />
        </g>
      ))}
      {CATTAILS.map(([x, h, lean], i) => (
        <g key={`c${i}`} className={reduced ? "" : `lk-sway ${i % 2 ? "lk-d3" : "lk-d2"}`} style={{ transformOrigin: `${x}px ${base}px` }}>
          <path d={`M ${x} ${base} Q ${x + lean * 0.4} ${base - h / 2} ${x + lean} ${base - h}`} stroke="#6b7f55" strokeWidth="3" fill="none" strokeLinecap="round" />
          <rect x={x + lean - 4.5} y={base - h - 22} width="9" height="26" rx="4.5" fill="#7d5a42" />
          <rect x={x + lean - 2} y={base - h - 19} width="2.5" height="18" rx="1.25" fill="#a98266" opacity="0.8" />
          <path d={`M ${x + lean} ${base - h - 22} l 0.5 -9`} stroke="#6b7f55" strokeWidth="2" strokeLinecap="round" />
        </g>
      ))}
    </g>
  );
}

function facingFor(mode: SceneState["mode"]): 1 | -1 {
  return mode === "returning" || mode === "delivering" || mode === "celebrating" ? -1 : 1;
}

function ResearchIsland({ island, x, y, w, reduced }: { island: Island; x: number; y: number; w: number; reduced: boolean }) {
  const lit = island.status === "lit";
  const done = island.status === "done";
  const failed = island.status === "failed";
  return (
    <g>
      {island.label && <title>{`${island.label}'s network: ${island.status === "lit" ? "exploring" : island.status}`}</title>}
      {(lit || done) && (
        <ellipse className={lit && !reduced ? "lk-pulse" : ""} cx={x} cy={y - 8} rx={w * 0.75} ry={34} fill="url(#lk-glow)" opacity={done ? 0.75 : 1} />
      )}
      {/* The plate already paints the far islands; research only tints them with a soft wash. */}
      {(lit || done || failed) && (
        <ellipse
          cx={x} cy={y - 8} rx={w * 0.55} ry={16}
          fill={failed ? "#8f8aa3" : "#a3b99a"}
          opacity={failed ? 0.35 : 0.55}
          style={{ filter: "blur(5px)", mixBlendMode: "multiply", transition: "fill 1.2s ease, opacity 1.2s ease" }}
        />
      )}
    </g>
  );
}

const SCENE_CSS = `
.lk-drift { animation: lk-drift 90s ease-in-out infinite alternate; }
.lk-shimmer { animation: lk-shimmer 4.5s ease-in-out infinite; }
.lk-glint { animation: lk-glint 3.4s ease-in-out infinite; transform-box: fill-box; transform-origin: center; opacity: 0; }
@keyframes lk-glint { 0%,100% { opacity: 0; transform: scale(.3); } 45%,55% { opacity: .9; transform: scale(1); } }
.lk-ripple { animation: lk-ripple 7s ease-out infinite; transform-box: fill-box; transform-origin: center; }
.lk-expire { animation: lk-ripple 2.8s ease-out 1 forwards; transform-box: fill-box; transform-origin: center; }
.lk-sway { animation: lk-sway 6s ease-in-out infinite alternate; }
.lk-pulse { animation: lk-pulse 2.4s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
.lk-d2 { animation-delay: -2.3s; }
.lk-d3 { animation-delay: -4.6s; }
.lk-paused * , .lk-paused { animation-play-state: paused !important; }
@keyframes lk-drift { from { transform: translateX(-30px); } to { transform: translateX(40px); } }
@keyframes lk-shimmer { 0%,100% { opacity: .75; } 50% { opacity: 1; } }
@keyframes lk-ripple { 0% { transform: scale(.4); opacity: 0; } 15% { opacity: .7; } 100% { transform: scale(2.4); opacity: 0; } }
@keyframes lk-sway { from { transform: rotate(-2.5deg); } to { transform: rotate(2.5deg); } }
@keyframes lk-pulse { 0%,100% { transform: scale(.92); opacity: .75; } 50% { transform: scale(1.06); opacity: 1; } }
`;
