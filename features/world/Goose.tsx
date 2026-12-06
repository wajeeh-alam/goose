"use client";
/**
 * Original goose rig (W1). Separate body, wing, neck, head, bill, feet and envelope layers
 * so simple transforms give it personality. Local origin = waterline under the body; faces right,
 * lit by a low sun from the right (lavender shadow).
 */
import { motion } from "motion/react";
import type { GooseMode } from "./sceneMachine";

type Props = { mode: GooseMode; standing: boolean; carrying: boolean; moving: boolean; reduced: boolean; glow?: boolean };

const CREAM = "var(--goose-cream)";
const BILL = "var(--goose-bill)";
const INK = "var(--ui-ink)";
const SHADOW = "var(--lavender-haze)";

/** Gouache texture for the vector rig: soft shading, feather rows. Same shapes and motion as before. */
type Look = {
  filter: string;
  body: string;
  wing: string;
  outline?: string;
  feathers?: string;
  hatch?: boolean;
};
const LOOK: Look = { filter: "gz-gouache", body: "url(#gz-body)", wing: "url(#gz-wing)", feathers: "#cdbfc3" };

export function Goose(props: Props) {
  return <GooseVector {...props} look={LOOK} />;
}

const BODY_D = "M -64 -52 Q -84 -76 -54 -66 Q -22 -90 30 -80 Q 66 -70 62 -42 Q 58 -12 10 -8 Q -42 -6 -60 -30 Q -66 -40 -64 -52 Z";
const BELLY_D = "M -58 -30 Q -40 -8 10 -8 Q 50 -10 60 -34 Q 40 -20 0 -20 Q -36 -20 -58 -30 Z";
const WING_D = "M -46 -58 Q -10 -76 30 -60 Q 18 -36 -22 -34 Q -46 -36 -56 -48 Z";
const NECK_D = "M 32 -64 C 50 -92 28 -112 50 -136";
/** Scalloped covert-feather rows across the wing. */
const FEATHERS_D = "M -38 -46 q 6 5 12 0 q 6 5 12 0 q 6 5 12 0 M -30 -40 q 6 5 12 0 q 6 5 12 0 M -46 -52 q 5 4 10 0";

function GooseVector({ mode, standing, carrying, moving, reduced, glow = false, look }: Props & { look: Look }) {
  const line = look.outline ? { stroke: look.outline, strokeWidth: 2.2, strokeLinejoin: "round" as const } : {};
  const loop = (duration: number) => (reduced ? { duration: 0 } : { duration, repeat: Infinity, ease: "easeInOut" as const });

  // Head: idle glances, listening tilt, delivering looks down at the letter.
  const head =
    mode === "listening" ? { rotate: -14, y: 2 } :
    mode === "delivering" ? { rotate: 16, y: 6 } :
    mode === "idle" && !reduced ? { rotate: [0, 0, -8, -8, 0, 0], transition: { duration: 7, repeat: Infinity, times: [0, 0.45, 0.5, 0.7, 0.75, 1] } } :
    { rotate: 0, y: 0 };

  const waddle = standing && mode === "preparing" && !reduced;
  const celebrate = mode === "celebrating" && !reduced;

  return (
    <motion.g
      filter={`url(#${look.filter})`}
      animate={celebrate ? { y: [0, -18, 0, -8, 0] } : standing ? { y: 0 } : { y: reduced ? 0 : [0, -2.5, 0] }}
      transition={celebrate ? { duration: 1.1 } : standing ? { duration: 0.3 } : loop(2.6)}
    >
      <TextureDefs look={look} />
      {/* contact shadow / water ring */}
      {standing ? (
        <ellipse cx="4" cy="2" rx="52" ry="8" fill={SHADOW} opacity="0.45" />
      ) : (
        <ellipse cx="0" cy="-2" rx="66" ry="9" fill="var(--deep-water)" opacity="0.2" style={{ filter: "blur(3px)" }} />
      )}

      {/* wake while swimming */}
      {!standing && moving && !reduced && (
        <motion.g animate={{ opacity: [0.2, 0.5, 0.2] }} transition={loop(1.6)} style={{ filter: "blur(1.5px)" }}>
          <path d="M -70 -2 Q -130 6 -190 22" stroke="var(--goose-cream)" strokeWidth="3" fill="none" strokeLinecap="round" opacity="0.8" />
          <path d="M -70 4 Q -125 18 -170 40" stroke="var(--goose-cream)" strokeWidth="2.5" fill="none" strokeLinecap="round" opacity="0.55" />
        </motion.g>
      )}

      {/* feet (standing only) */}
      {standing && (
        <motion.g animate={waddle ? { rotate: [-4, 4, -4] } : { rotate: 0 }} transition={waddle ? loop(0.5) : { duration: 0.2 }} style={{ originX: "0px", originY: "0px" }}>
          <path d="M -12 -14 L -14 0 L -26 2 L -10 3 Z" fill={BILL} />
          <path d="M 14 -14 L 12 0 L 0 2 L 18 3 Z" fill={BILL} />
          <path d="M -12 -18 L -12 -2 M 14 -18 L 13 -2" stroke={BILL} strokeWidth="4" strokeLinecap="round" />
        </motion.g>
      )}

      <g transform={standing ? "translate(0 -16)" : "translate(0 6)"}>
        {/* body, breathing */}
        <motion.g animate={mode === "idle" && !reduced ? { scaleY: [1, 1.025, 1] } : { scaleY: 1 }} transition={loop(3.4)} style={{ originX: "0px", originY: "-10px" }}>
          <path d={BODY_D} fill={look.body} {...line} />
          {/* lavender shadow underside */}
          <path d={BELLY_D} fill={SHADOW} opacity="0.4" />
          {look.hatch && <path d={BELLY_D} fill="url(#gz-hatch)" opacity="0.7" />}
          {/* wing */}
          <motion.path
            d={WING_D}
            fill={look.wing}
            {...line}
            animate={celebrate ? { rotate: [0, -16, 0, -10, 0] } : { rotate: 0 }}
            transition={{ duration: 1.1 }}
            style={{ originX: "30px", originY: "-60px" }}
          />
          <path d="M -40 -50 Q -14 -60 14 -52" stroke={look.outline ?? "#d8ccc8"} strokeWidth="1.6" fill="none" strokeLinecap="round" opacity={look.outline ? 0.6 : 1} />
          {look.feathers && <path d={FEATHERS_D} stroke={look.feathers} strokeWidth="1.3" fill="none" strokeLinecap="round" opacity="0.85" />}
        </motion.g>

        {/* neck + head */}
        <motion.g animate={head} transition={{ duration: 0.5 }} style={{ originX: "34px", originY: "-66px" }}>
          {look.outline && (
            <g clipPath="url(#gz-neck-clip)">
              <path d={NECK_D} stroke={look.outline} strokeWidth="27.4" fill="none" strokeLinecap="round" />
              <circle cx="54" cy="-140" r="18.2" fill={look.outline} />
            </g>
          )}
          <path d={NECK_D} stroke={look.body === CREAM ? CREAM : "url(#gz-neck)"} strokeWidth="23" fill="none" strokeLinecap="round" />
          <circle cx="54" cy="-140" r="16" fill={look.body === CREAM ? CREAM : "url(#gz-head)"} />
          <circle cx="60" cy="-144" r="2.8" fill={INK} />
          <circle cx="60.8" cy="-145" r="0.9" fill="#fff" />
          <path d="M 66 -143 Q 82 -142 92 -136 Q 80 -131 66 -131 Z" fill={BILL} {...(look.outline ? { stroke: "#a0582c", strokeWidth: 1.4, strokeLinejoin: "round" as const } : {})} />
          <path d="M 67 -136 Q 80 -136 90 -136" stroke="#c9833f" strokeWidth="1.2" fill="none" opacity="0.7" />

          {/* envelope in beak */}
          {carrying && (
            <motion.g initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: reduced ? 0 : 0.4 }} style={{ originX: "92px", originY: "-134px" }}>
              <g transform="translate(84 -134) rotate(14)">
                {/* the glow lives with the letter so it stays centred as the head moves */}
                {glow && <circle className={reduced ? "" : "lk-pulse"} cx="15" cy="1" r="46" fill="url(#lk-glow)" aria-hidden="true" />}
                <rect x="0" y="-9" width="30" height="20" rx="2.5" fill="#fffaf0" stroke="#d9c7b5" strokeWidth="1.2" />
                <path d="M 1 -8 L 15 3 L 29 -8" stroke="var(--dusty-rose)" strokeWidth="1.6" fill="none" />
              </g>
            </motion.g>
          )}
        </motion.g>
      </g>
    </motion.g>
  );
}

/** Gradients, patterns and filters for the textured looks. Same shared-watercolor idea, different pigment. */
function TextureDefs({ look }: { look: Look }) {
  return (
    <defs>
      <radialGradient id="gz-body" cx="68%" cy="18%" r="95%">
        <stop offset="0" stopColor="#fffbf2" />
        <stop offset="0.5" stopColor="#f6efe2" />
        <stop offset="1" stopColor="#e6dade" />
      </radialGradient>
      <linearGradient id="gz-wing" x1="0" y1="0" x2="0.4" y2="1">
        <stop offset="0" stopColor="#efe5e3" />
        <stop offset="1" stopColor="#d9cbd2" />
      </linearGradient>
      <linearGradient id="gz-neck" x1="0" y1="0" x2="1" y2="0" gradientUnits="userSpaceOnUse" gradientTransform="translate(26 0) scale(34 1)">
        <stop offset="0" stopColor="#ebe1e2" />
        <stop offset="0.6" stopColor="#f8f2e7" />
        <stop offset="1" stopColor="#fffaf1" />
      </linearGradient>
      <radialGradient id="gz-head" cx="65%" cy="30%" r="80%">
        <stop offset="0" stopColor="#fffbf3" />
        <stop offset="1" stopColor="#ece2e0" />
      </radialGradient>
      <pattern id="gz-hatch" width="4.5" height="4.5" patternUnits="userSpaceOnUse" patternTransform="rotate(38)">
        <line x1="0" y1="0" x2="0" y2="4.5" stroke={look.outline ?? "#a8949f"} strokeWidth="1" opacity="0.55" />
      </pattern>
      <clipPath id="gz-neck-clip">
        <rect x="0" y="-200" width="140" height="122" />
      </clipPath>
      {look.filter === "gz-gouache" && (
        <filter id="gz-gouache" x="-25%" y="-25%" width="150%" height="150%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves="2" seed="3" result="warp" />
          <feDisplacementMap in="SourceGraphic" in2="warp" scale="1.6" xChannelSelector="R" yChannelSelector="G" result="wob" />
          <feTurbulence type="fractalNoise" baseFrequency="0.5" numOctaves="3" seed="11" result="grain" />
          <feColorMatrix in="grain" type="matrix" values="0 0 0 0 0.55  0 0 0 0 0.47  0 0 0 0 0.5  0 0 0 0.12 0" result="tint" />
          <feComposite in="tint" in2="wob" operator="in" result="grainIn" />
          <feMerge><feMergeNode in="wob" /><feMergeNode in="grainIn" /></feMerge>
        </filter>
      )}
    </defs>
  );
}
