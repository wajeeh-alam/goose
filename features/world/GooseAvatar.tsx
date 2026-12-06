import { useId } from "react";

/**
 * The goose portrait standing in for a person (W1): the head, neck and shoulder of the lake goose,
 * in the same gouache shading (cream to lavender, feather row, orange bill). The goose is always the
 * same; each name gets its own stable background colour so people are easy to tell apart without initials.
 * Light blue (#a9c1d9) is kept for Goose itself (the favicon), so no person gets it.
 * Drawn in the goose rig's own coordinates, so it stays in step with the rig.
 */
const BACKS = ["#f2b99a", "#dda7a9", "#b6aecf", "#78a9ad", "#a3b99a", "#e8c97e", "#e5a05e", "#527c8d", "#c98a8c"];

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function GooseAvatar({ name, className = "size-10" }: { name: string; className?: string }) {
  const back = BACKS[hash(name.trim().toLowerCase() || "goose") % BACKS.length]!;
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  return (
    <svg aria-hidden="true" viewBox="-6 -168 108 108" className={`${className} shrink-0 rounded-full ring-2 ring-[#fbf6ec]`}>
      <GoosePortrait id={id} back={back} />
    </svg>
  );
}

/** The portrait itself (also the favicon, app/icon.svg). */
export function GoosePortrait({ id, back }: { id: string; back: string }) {
  return (
    <>
      <defs>
        <clipPath id={`${id}c`}><circle cx="48" cy="-114" r="54" /></clipPath>
        <radialGradient id={`${id}b`} cx="68%" cy="18%" r="95%">
          <stop offset="0" stopColor="#fffbf2" />
          <stop offset="0.5" stopColor="#f6efe2" />
          <stop offset="1" stopColor="#e6dade" />
        </radialGradient>
        <linearGradient id={`${id}n`} x1="0" y1="0" x2="1" y2="0" gradientUnits="userSpaceOnUse" gradientTransform="translate(26 0) scale(34 1)">
          <stop offset="0" stopColor="#ebe1e2" />
          <stop offset="0.6" stopColor="#f8f2e7" />
          <stop offset="1" stopColor="#fffaf1" />
        </linearGradient>
        <radialGradient id={`${id}h`} cx="65%" cy="30%" r="80%">
          <stop offset="0" stopColor="#fffbf3" />
          <stop offset="1" stopColor="#ece2e0" />
        </radialGradient>
      </defs>
      <circle cx="48" cy="-114" r="54" fill={back} />
      <g clipPath={`url(#${id}c)`}>
        <ellipse cx="34" cy="-60" rx="40" ry="10" fill="#34464a" opacity="0.12" />
        <path d="M -64 -52 Q -84 -76 -54 -66 Q -22 -90 30 -80 Q 66 -70 62 -42 Q 58 -12 10 -8 Q -42 -6 -60 -30 Q -66 -40 -64 -52 Z" fill={`url(#${id}b)`} />
        <path d="M -46 -58 Q -10 -76 30 -60 Q 18 -36 -22 -34 Q -46 -36 -56 -48 Z" fill="#e2d6dc" />
        <path d="M -30 -62 q 6 5 12 0 q 6 5 12 0 q 6 5 12 0" stroke="#cdbfc3" strokeWidth="1.8" fill="none" strokeLinecap="round" />
        <path d="M 32 -64 C 50 -92 28 -112 50 -136" stroke={`url(#${id}n)`} strokeWidth="23" fill="none" strokeLinecap="round" />
        <circle cx="54" cy="-140" r="16" fill={`url(#${id}h)`} />
        <path d="M 22 -76 C 36 -96 24 -108 40 -128" stroke="#fff" strokeOpacity="0.5" strokeWidth="3" fill="none" strokeLinecap="round" />
        <circle cx="60" cy="-144" r="3.2" fill="#34464a" />
        <circle cx="61" cy="-145.2" r="1" fill="#fff" />
        <path d="M 66 -143 Q 82 -142 92 -136 Q 80 -131 66 -131 Z" fill="#e5a05e" />
        <path d="M 67 -136 Q 80 -136 90 -136" stroke="#c9833f" strokeWidth="1.4" fill="none" opacity="0.7" />
      </g>
    </>
  );
}
