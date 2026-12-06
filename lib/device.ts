/**
 * Browser helpers that also work on a phone opening the laptop over plain http on demo Wi-Fi
 * (http://192.168.x.x:3000 is not a "secure context", so crypto.randomUUID and the async
 * clipboard API are missing there).
 */

/** A random v4 UUID, without needing a secure context. */
export function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Copies text. Falls back to a hidden textarea, then to a prompt the person can copy from. Resolves true when copied. */
export async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    /* blocked: try the old way */
  }
  try {
    const t = document.createElement("textarea");
    t.value = value;
    t.setAttribute("readonly", "");
    t.style.position = "fixed";
    t.style.opacity = "0";
    document.body.appendChild(t);
    t.select();
    t.setSelectionRange(0, value.length);
    const ok = document.execCommand("copy");
    t.remove();
    if (ok) return true;
  } catch {
    /* fall through */
  }
  window.prompt("Copy this:", value);
  return false;
}
