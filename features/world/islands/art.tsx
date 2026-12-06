"use client";
/**
 * Original 2.5D cozy island art (W1). Everything is hand-built SVG in the spec §4 sunset palette:
 * chunky earth cliffs, sandy rims, soft grass tops, puffy round trees, little homes, wooden bridges
 * and one small prop per shared interest. Decorative: aria-hidden; the caller labels the scene.
 */
import { Tree as NatureTree } from "../art/nature";
import { useId, type ReactNode } from "react";
import type { StaticImageData } from "next/image";
import { SQUASH, propFor, type IslandSpot, type PropKind } from "./layout";
import propCode from "@/assets/world/islands/props/code.webp";
import propArt from "@/assets/world/islands/props/art.webp";
import propMusic from "@/assets/world/islands/props/music.webp";
import propBooks from "@/assets/world/islands/props/books.webp";
import propSport from "@/assets/world/islands/props/sport.webp";
import propFilm from "@/assets/world/islands/props/film.webp";
import propGarden from "@/assets/world/islands/props/garden.webp";
import propCooking from "@/assets/world/islands/props/cooking.webp";
import propGames from "@/assets/world/islands/props/games.webp";
import propPitch from "@/assets/world/islands/props/pitch.webp";
import propRunning from "@/assets/world/islands/props/running.webp";
import propBanner from "@/assets/world/islands/props/banner.webp";
import spriteMe from "@/assets/world/islands/me.webp";
import spriteFriendA from "@/assets/world/islands/friend-a.webp";
import spriteFriendB from "@/assets/world/islands/friend-b.webp";
import spriteFound from "@/assets/world/islands/found.webp";
import bridge0 from "@/assets/world/islands/bridge-0.webp";
import bridge20 from "@/assets/world/islands/bridge-20.webp";
import bridge40 from "@/assets/world/islands/bridge-40.webp";
import bridge60 from "@/assets/world/islands/bridge-60.webp";
import bridge90 from "@/assets/world/islands/bridge-90.webp";
import foamImg from "@/assets/world/islands/foam.webp";
import surfCollarImg from "@/assets/world/islands/surf-collar.webp";

/** Deterministic pseudo-random sequence from a seed in [0,1). */
export function rng(seed: number) {
  let s = Math.floor(seed * 2147483646) + 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** A soft, irregular closed blob around (0,0): radius r, squashed for the ground plane. */
export function blob(r: number, seed: number, points = 12, wobble = 0.09): string {
  const rand = rng(seed);
  const pts = Array.from({ length: points }, (_, i) => {
    const a = (i / points) * Math.PI * 2;
    const k = 1 + (rand() * 2 - 1) * wobble;
    return [Math.cos(a) * r * k, Math.sin(a) * r * k * SQUASH * 1.1] as const;
  });
  // Closed Catmull-Rom → cubic Bézier.
  let d = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < points; i++) {
    const p0 = pts[(i - 1 + points) % points], p1 = pts[i], p2 = pts[(i + 1) % points], p3 = pts[(i + 2) % points];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C ${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return `${d} Z`;
}

type IslandProps = {
  spot: IslandSpot;
  selected: boolean;
  /** Goose's research is exploring this friend's network right now. */
  researching: boolean;
  reduced: boolean;
  children?: ReactNode;
};

/** Painted island art; anchor (cx, cy) is the centre of the grass top, half its half-width (px). */
const SPRITES = {
  me: { img: spriteMe, cx: 279, cy: 332, half: 276, bottom: 527, smoke: { x: 348, y: 88 } },
  "friend-a": { img: spriteFriendA, cx: 239.5, cy: 225, half: 236.5, bottom: 409, smoke: { x: 308, y: 34 } },
  "friend-b": { img: spriteFriendB, cx: 239.5, cy: 257, half: 236.5, bottom: 451, smoke: { x: 257, y: 57 } },
  found: { img: spriteFound, cx: 239.5, cy: 218, half: 236.5, bottom: 402, smoke: null },
} as const;

function spriteFor(spot: IslandSpot) {
  if (spot.kind === "me") return SPRITES.me;
  if (spot.kind === "found") return SPRITES.found;
  return spot.seed < 0.5 ? SPRITES["friend-a"] : SPRITES["friend-b"];
}

/** One island, drawn around its own origin: painted island and interest props. */
/** Where an island's name plate sits, below its grass top (island-local px). */
function plateY(spot: IslandSpot) {
  const art = spriteFor(spot);
  const k = spot.r / art.half;
  const ry = spot.r * SQUASH * 1.1;
  const depth = (art.bottom - art.cy) * k - ry;
  return ry + depth * (spot.kind === "me" ? 0.22 : 0.45);
}

/** The island's name plate, drawn in its own layer so bridges never cover it. */
export function IslandPlate({ spot }: { spot: IslandSpot }) {
  return <NamePlate y={plateY(spot)} label={spot.label} kind={spot.kind} />;
}

export function Island({ spot, selected, researching, reduced, children }: IslandProps) {
  const { r, seed, kind } = spot;
  const found = kind === "found";
  // Someone Goose only guessed at (no evidence) stays faint; a real match is bright and glowing.
  const faint = found && !spot.strong;
  const art = spriteFor(spot);
  const k = r / art.half;
  const at = (p: { x: number; y: number }) => ({ x: (p.x - art.cx) * k, y: (p.y - art.cy) * k });
  const base = (art.bottom - art.cy) * k;
  const ry = r * SQUASH * 1.1;
  const depth = base - ry;
  // The painted ring's open centre spans ~84% of its width and ends ~74% down; fit that hole to the cliff foot.
  const foamW = r * 2.24;
  const foamH = foamW * 0.33;
  const foamY = base - r * 0.02 - foamH * 0.74;
  const chimney = art.smoke && at(art.smoke);
  // Up to three painted props, one per distinct interest kind.
  const props = [...new Map(spot.interests.map((label) => [propFor(label), { kind: propFor(label), label }])).values()]
    .filter((p, _, all) => p.kind !== "banner" || all.length === 1)
    .slice(0, 3);

  return (
    <g opacity={faint ? 0.72 : 1}>
      {/* glow while Goose researches this friend's network, or when selected */}
      {(researching || selected || spot.strong) && (
        <ellipse
          className={researching && !reduced ? "is-pulse" : ""}
          cx="0" cy={depth * 0.6} rx={r * 1.45} ry={r * 0.9}
          fill="url(#is-halo)"
          opacity={researching ? 1 : selected ? 0.8 : 0.7}
        />
      )}
      {/* water shadow and lapping foam around the base */}
      <ellipse cx={r * 0.06} cy={depth + 6} rx={r * 1.12} ry={r * 0.6} fill="#2f5f6a" opacity="0.22" style={{ filter: "blur(6px)" }} />
      <image href={foamImg.src} x={-foamW / 2} y={foamY} width={foamW} height={foamH} preserveAspectRatio="none" opacity="0.55" className={reduced ? "" : "is-ripple"} />

      <g className={reduced ? "" : "is-bob"} style={{ animationDelay: `${-seed * 6}s` }}>
        <image href={art.img.src} x={-art.cx * k} y={-art.cy * k} width={art.img.width * k} height={art.img.height * k} />
        <Surf r={r} base={base} seed={seed} reduced={reduced} />
        {chimney && <Smoke x={chimney.x} y={chimney.y} reduced={reduced} delay={seed * 4} />}
        {!found && Array.from({ length: kind === "me" ? 2 : seed > 0.45 ? 1 : 0 }, (_, i) => (
          <Butterfly key={i} x={(i ? -1 : 1) * r * (0.3 + seed * 0.2)} y={-r * SQUASH * (0.1 + i * 0.25)} color={["#f6c6cf", "#fff1c9", "#d9c2ec"][(i + Math.floor(seed * 3)) % 3]} delay={seed * 9 + i * 3} reduced={reduced} />
        ))}

        {props.map((p, i) => {
          const [px, py] = (kind === "me" ? PROP_SPOTS_ME : PROP_SPOTS)[i]!;
          return <Prop key={p.kind} kind={p.kind} label={p.label} x={px * r} y={py * r * SQUASH} size={r * 0.58} />;
        })}

        {children}
      </g>
    </g>
  );
}

/**
 * Surf breaking against the front of the cliff: a painted collar pre-curved to the cliff foot. Two
 * copies surge up the wall and fall back out of step, so the water keeps hitting the rock.
 */
// collar.webp is 1000px wide; its arc has rx 490px and the arc top sits 105px from the image top.
const COLLAR = { w: 1000, rx: 490, top: 105 };
function Surf({ r, base, seed, reduced }: { r: number; base: number; seed: number; reduced: boolean }) {
  // Pulled in to the cliff foot (and riding with the island) so the surf breaks on the rock.
  const rx = r * 0.96, ry = r * 0.47;
  const k = rx / COLLAR.rx;
  const w = COLLAR.w * k, h = surfCollarImg.height * k;
  const x = -w / 2, y = base - ry - COLLAR.top * k - r * 0.03;
  const d = seed * 3;
  return (
    <g aria-hidden="true">
      <g className={reduced ? "" : "is-surge"} style={{ animationDelay: `${-d}s` }}>
        <image href={surfCollarImg.src} x={x} y={y} width={w} height={h} />
      </g>
      {!reduced && (
        <g className="is-surge" style={{ animationDelay: `${-(d + 1.6)}s` }} opacity="0.75">
          <image href={surfCollarImg.src} x={x} y={y} width={w} height={h} transform={`scale(-1 1)`} style={{ transformOrigin: "0 0" }} />
        </g>
      )}
    </g>
  );
}

function NamePlate({ y, label, kind }: { y: number; label: string; kind: IslandSpot["kind"] }) {
  const short = label.length > 30 ? `${label.slice(0, 29)}…` : label;
  const text = kind === "me" ? "You" : short;
  const fs = kind === "me" ? 21 : kind === "found" ? 18 : 19;
  const w = Math.max(86, text.length * fs * 0.5 + 36);
  const fill = kind === "found" ? "#f4eef8" : "#fffaf0";
  // A cut-paper tag: a darker sheet offset below, then the cream tag with a thin edge.
  return (
    <g transform={`translate(0 ${y})`}>
      <rect x={-w / 2 + 1.5} y={-fs * 0.85 + 3} width={w} height={fs * 1.7} rx={fs * 0.6} fill={kind === "found" ? "#a99cc4" : "#8f6a4a"} opacity="0.45" />
      <rect x={-w / 2} y={-fs * 0.85} width={w} height={fs * 1.7} rx={fs * 0.6} fill={fill} stroke={kind === "found" ? "#cbbfe0" : "#d8c09a"} strokeWidth="1.3" />
      <text y={fs * 0.34} textAnchor="middle" fontSize={fs} className="font-display" fill="var(--ui-ink)" style={{ letterSpacing: 0.2 }}>
        {text}
      </text>
    </g>
  );
}

export function Tree({ x, y, s, fruit, reduced, delay }: { x: number; y: number; s: number; fruit: boolean; reduced: boolean; delay: number }) {
  return (
    <g transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`}>
      <NatureTree s={s * 0.72} seed={(x * 7.31 + y * 3.17) % 1} fruit={fruit} reduced={reduced} delay={delay} kind={delay % 3 === 2 ? "sage" : "green"} />
    </g>
  );
}

/** Three soft puffs drifting up from a chimney. */
function Smoke({ x, y, reduced, delay = 0 }: { x: number; y: number; reduced: boolean; delay?: number }) {
  if (reduced) return null;
  return (
    <g transform={`translate(${x} ${y})`} fill="#f7efe6">
      {[0, 1, 2].map((i) => (
        <circle key={i} r={4 + i} className="is-smoke" style={{ animationDelay: `${-(delay + i * 1.6)}s` }} />
      ))}
    </g>
  );
}

/** A butterfly flitting around a small loop over the grass. */
function Butterfly({ x, y, color, delay, reduced }: { x: number; y: number; color: string; delay: number; reduced: boolean }) {
  return (
    <g transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`}>
      <g className={reduced ? "" : "is-flit"} style={{ animationDelay: `${-delay}s` }}>
        <g className={reduced ? "" : "is-flap"} style={{ animationDelay: `${-delay * 0.37}s` }}>
          <path d="M 0 0 Q -6 -7 -7 -2 Q -6 2 0 0 Z M 0 0 Q -5 4 -3 6 Q 0 5 0 0 Z" fill={color} />
          <path d="M 0 0 Q 6 -7 7 -2 Q 6 2 0 0 Z M 0 0 Q 5 4 3 6 Q 0 5 0 0 Z" fill={color} />
        </g>
        <path d="M 0 -3 V 4" stroke="#6b5a5a" strokeWidth="1" strokeLinecap="round" />
      </g>
    </g>
  );
}

/** Interest props sit on the open front grass, clear of the house (and the goose on your island). */
const PROP_SPOTS: Array<[number, number]> = [[-0.44, 0.36], [0.4, 0.4], [-0.02, 0.74]];
const PROP_SPOTS_ME: Array<[number, number]> = [[-0.46, 0.42], [0.02, 0.7], [-0.74, 0.0]];

const PROP_IMG: Record<PropKind, StaticImageData> = {
  code: propCode, art: propArt, music: propMusic, books: propBooks, sport: propSport, film: propFilm,
  garden: propGarden, cooking: propCooking, games: propGames, pitch: propPitch, running: propRunning, banner: propBanner,
};

/** One painted prop per interest, anchored at its base. `label` becomes the tooltip. */
export function Prop({ kind, x, y, size, label }: { kind: PropKind; x: number; y: number; size: number; label?: string }) {
  const img = PROP_IMG[kind];
  const k = size / Math.max(img.width, img.height);
  const w = img.width * k, h = img.height * k;
  return (
    <g transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`}>
      {label && <title>{label}</title>}
      <ellipse cx="0" cy="-1" rx={w * 0.42} ry={w * 0.1} fill="#4f6b45" opacity="0.28" style={{ filter: "blur(2px)" }} />
      <image href={img.src} x={-w / 2} y={-h} width={w} height={h} />
    </g>
  );
}

/**
 * A wooden plank bridge (built friendship), a narrow footbridge (someone you know elsewhere, e.g. an
 * Instagram mutual) or a glowing rope line (someone found, not connected).
 */
/**
 * Painted bridges at five angles (flat, gentle, diagonal, steep, straight back), posts and ropes
 * painted in, so the posts always stand upright. Each one's deck runs from p0 (lower left) to p1
 * (upper right) in image px; `thick` is its painted width across the deck. The deck repeats every
 * `period` px along it; `cut` is where along it a repeat joins with no visible seam.
 */
const BRIDGES = [
  { img: bridge0, w: 640, p0: [20.3, 135.7], p1: [618.9, 140.4], thick: 184.8, period: 141, cut: 243 },
  { img: bridge20, w: 640, p0: [22.0, 343.0], p1: [620.4, 66.9], thick: 163.3, period: 120, cut: 212 },
  { img: bridge40, w: 640, p0: [43.0, 514.2], p1: [621.0, 80.4], thick: 219.6, period: 131, cut: 503 },
  { img: bridge60, w: 424, p0: [52.7, 594.0], p1: [381.2, 37.4], thick: 163.3, period: 124, cut: 261 },
  { img: bridge90, w: 351, p0: [174.9, 623.0], p1: [174.5, 16.6], thick: 288.0, period: 80, cut: 395 },
].map((v) => ({ ...v, rise: (-Math.atan2(v.p1[1] - v.p0[1], v.p1[0] - v.p0[0]) * 180) / Math.PI }));

/**
 * A painted bridge (built friendship) or a lighter one (someone you know elsewhere, e.g. an Instagram
 * mutual). `width` is the painted width across the deck. Long bridges repeat a middle section of the
 * painting between its two ends, joined where the deck repeats, so they read as one unbroken span.
 */
export function BridgeArt({ a, b, kind, width, reduced, active }: { a: { x: number; y: number }; b: { x: number; y: number }; kind: "built" | "possible" | "mutual"; width: number; reduced: boolean; active: boolean }) {
  const id = useId();
  // Nobody is connected until they reply: someone Goose found has no bridge yet.
  if (kind === "possible") return null;
  const [p, q] = b.x < a.x ? [b, a] : [a, b];
  const dx = q.x - p.x, dy = q.y - p.y;
  const len = Math.hypot(dx, dy) || 1;
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  const rise = Math.abs(deg);
  // Bridges that fall to the right use the mirrored painting.
  const mirror = deg > 0.5 && rise < 89.5;
  const v = BRIDGES.reduce((best, c) => (Math.abs(c.rise - rise) < Math.abs(best.rise - rise) ? c : best));
  const L0 = Math.hypot(v.p1[0] - v.p0[0], v.p1[1] - v.p0[1]);
  const ux = (v.p1[0] - v.p0[0]) / L0, uy = (v.p1[1] - v.p0[1]) / L0;
  const s = width / v.thick;
  const k = Math.max(0, Math.round((len / s - L0) / v.period));
  const P1 = [v.p1[0] + ux * k * v.period, v.p1[1] + uy * k * v.period];
  const S = mirror ? [v.w - P1[0], P1[1]] : v.p0;
  const E = mirror ? [v.w - v.p0[0], v.p0[1]] : P1;
  const vDeg = (Math.atan2(E[1] - S[1], E[0] - S[0]) * 180) / Math.PI;
  const sl = len / (L0 + k * v.period);
  // Clip bands across the deck, in the painting's own px: before the cut, one period, from the cut on.
  // Each band starts a pixel early so neighbouring pieces overlap instead of leaving a hairline.
  const band = (lo: number, hi: number) => {
    const at = (t: number, m: number) => `${(v.p0[0] + ux * t - uy * m).toFixed(1)},${(v.p0[1] + uy * t + ux * m).toFixed(1)}`;
    return [at(lo, -2000), at(hi, -2000), at(hi, 2000), at(lo, 2000)].join(" ");
  };
  const pieces: { shift: number; clip: string }[] = [
    { shift: 0, clip: "a" },
    ...Array.from({ length: k }, (_, j) => ({ shift: j * v.period, clip: "m" })),
    { shift: k * v.period, clip: "z" },
  ];
  const tail = `rotate(${deg.toFixed(2)}) scale(${sl.toFixed(4)} ${s.toFixed(4)}) rotate(${(-vDeg).toFixed(2)}) translate(${-S[0]} ${-S[1]})${mirror ? ` matrix(-1 0 0 1 ${v.w} 0)` : ""}`;
  return (
    <g className={reduced ? "" : "is-reveal"} opacity={kind === "mutual" ? 0.85 : 1}>
      <defs>
        <clipPath id={`${id}a`} clipPathUnits="userSpaceOnUse"><polygon points={band(-5000, v.cut)} /></clipPath>
        <clipPath id={`${id}m`} clipPathUnits="userSpaceOnUse"><polygon points={band(v.cut - 1.5, v.cut + v.period)} /></clipPath>
        <clipPath id={`${id}z`} clipPathUnits="userSpaceOnUse"><polygon points={band(v.cut - 1.5, 5000)} /></clipPath>
      </defs>
      <g transform={`translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) rotate(${deg.toFixed(2)})`}>
        <rect x="4" y={width * 0.05} width={len - 8} height={width * 0.4} rx={width * 0.2} fill="#2f5f6a" opacity="0.28" style={{ filter: "blur(4px)" }} />
        {active && <rect x="0" y={-width * 0.4} width={len} height={width * 0.8} rx={width * 0.35} fill="#ffe2b0" opacity="0.45" style={{ filter: "blur(7px)" }} />}
      </g>
      <g transform={`translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) ${tail}`}>
        {pieces.map((pc, i) => (
          <g key={i} transform={`translate(${(ux * pc.shift).toFixed(2)} ${(uy * pc.shift).toFixed(2)})`}>
            <g clipPath={`url(#${id}${pc.clip})`}>
              <image href={v.img.src} width={v.img.width} height={v.img.height} />
            </g>
          </g>
        ))}
      </g>
    </g>
  );
}

/** Shared gradients and keyframes for the island scene. */
export function IslandDefs() {
  return (
    <defs>
      <linearGradient id="is-grass" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#bcd986" />
        <stop offset="1" stopColor="#92bd68" />
      </linearGradient>
      <linearGradient id="is-grass-found" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#c9d8b8" />
        <stop offset="1" stopColor="#a6bba5" />
      </linearGradient>
      <linearGradient id="is-cliff-shade" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#4a2f3a" stopOpacity="0.22" />
        <stop offset="0.55" stopColor="#4a2f3a" stopOpacity="0.04" />
        <stop offset="1" stopColor="#fff1d6" stopOpacity="0.12" />
      </linearGradient>
      <radialGradient id="is-halo">
        <stop offset="0" stopColor="#ffe2b0" stopOpacity="0.85" />
        <stop offset="1" stopColor="#ffe2b0" stopOpacity="0" />
      </radialGradient>
      <filter id="is-watercolor" x="-15%" y="-25%" width="130%" height="150%" colorInterpolationFilters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves="1" seed="4" result="warp" />
        <feDisplacementMap in="SourceGraphic" in2="warp" scale="4" xChannelSelector="R" yChannelSelector="G" result="wob" />
        <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="1" seed="9" result="grain" />
        <feColorMatrix in="grain" type="matrix" values="0 0 0 0 0.42  0 0 0 0 0.34  0 0 0 0 0.4  0 0 0 0.28 0" result="grainTint" />
        <feComposite in="grainTint" in2="wob" operator="in" result="grainIn" />
        <feMerge>
          <feMergeNode in="wob" />
          <feMergeNode in="grainIn" />
        </feMerge>
      </filter>
      <linearGradient id="is-sea" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#d9b8b6" />
        <stop offset="0.12" stopColor="#a9c0bf" />
        <stop offset="0.45" stopColor="var(--water-teal)" />
        <stop offset="1" stopColor="var(--deep-water)" />
      </linearGradient>
      <linearGradient id="is-sky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#b4a9cf" />
        <stop offset="0.55" stopColor="var(--dusty-rose)" />
        <stop offset="1" stopColor="var(--sunset-apricot)" />
      </linearGradient>
      <radialGradient id="is-sun">
        <stop offset="0" stopColor="#fff4e4" stopOpacity="1" />
        <stop offset="0.3" stopColor="#ffd9b8" stopOpacity="0.7" />
        <stop offset="1" stopColor="#ffd9b8" stopOpacity="0" />
      </radialGradient>
    </defs>
  );
}

export const ISLAND_CSS = `
.is-sway { animation: is-sway 5.5s ease-in-out infinite alternate; }
.is-foam { animation: is-foam 4s ease-in-out infinite; }
.is-surge { animation: is-surge 3.2s ease-in-out infinite; transform-box: fill-box; transform-origin: 50% 100%; }
.is-ripple { animation: is-ripple 4s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
.is-pulse { animation: is-pulse 2.2s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
.is-flow { animation: is-flow 1.4s linear infinite; }
.is-twinkle { animation: is-twinkle 3.2s ease-in-out infinite; }
.is-wave { animation: is-wave 7s ease-in-out infinite alternate; }
.is-smoke { animation: is-smoke 4.8s ease-out infinite; transform-box: fill-box; transform-origin: center; opacity: 0; }
@keyframes is-smoke { 0% { transform: translate(0, 0) scale(.4); opacity: 0; } 20% { opacity: .65; } 100% { transform: translate(9px, -30px) scale(1.5); opacity: 0; } }
.is-flit { animation: is-flit 9s ease-in-out infinite; }
@keyframes is-flit { 0%,100% { transform: translate(0, 0); } 25% { transform: translate(16px, -10px); } 50% { transform: translate(4px, -20px); } 75% { transform: translate(-14px, -8px); } }
.is-flap { animation: is-flap .32s ease-in-out infinite alternate; transform-box: fill-box; transform-origin: center; }
@keyframes is-flap { from { transform: scaleX(1); } to { transform: scaleX(.35); } }
.is-reveal { animation: is-reveal 1.6s ease-out 1 both; }
@keyframes is-reveal { from { opacity: 0; } to { opacity: 1; } }
.is-bob { animation: is-bob 6s ease-in-out infinite; }
@keyframes is-bob { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-2.5px); } }
.is-paused *, .is-paused { animation-play-state: paused !important; }
@keyframes is-sway { from { transform: rotate(-1.8deg); } to { transform: rotate(1.8deg); } }
@keyframes is-ripple { 0%,100% { opacity: .65; transform: scale(1); } 50% { opacity: 1; transform: scale(1.03); } }
@keyframes is-surge { 0%,100% { transform: translateY(1.2%) scale(1.004,.96); opacity: .55; } 40% { transform: translateY(-1.6%) scale(1,1.024); opacity: 1; } 70% { transform: translateY(.4%) scale(1.006,.98); opacity: .8; } }
@keyframes is-foam { 0%,100% { opacity: .25; } 50% { opacity: .6; } }
@keyframes is-pulse { 0%,100% { opacity: .55; transform: scale(.95); } 50% { opacity: 1; transform: scale(1.05); } }
@keyframes is-flow { to { stroke-dashoffset: -22; } }
@keyframes is-twinkle { 0%,100% { opacity: 0; } 50% { opacity: .9; } }
@keyframes is-wave { from { transform: translateX(-12px); } to { transform: translateX(12px); } }
`;
