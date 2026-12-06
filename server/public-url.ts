/**
 * The origin used in links people open on another device (invite, forward and join links, QR codes).
 *
 * NEXT_PUBLIC_APP_URL wins. In development (`next dev`), a missing or loopback value (localhost) is swapped
 * for this computer's Wi-Fi address, so a phone on the same network can open the link even when the
 * laptop itself is browsing http://localhost:3000. Production and tests never guess.
 */
import { networkInterfaces } from "node:os";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0"]);

/** This machine's first private IPv4 address (Wi-Fi or Ethernet), or null. */
export function lanAddress(nets: ReturnType<typeof networkInterfaces> = networkInterfaces()): string | null {
  const candidates: string[] = [];
  for (const [name, list] of Object.entries(nets)) {
    for (const n of list ?? []) {
      if (n.family !== "IPv4" || n.internal) continue;
      if (!/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address)) continue;
      // Prefer the usual Wi-Fi/Ethernet interfaces over VPNs and bridges.
      if (/^(en|eth|wl)/.test(name)) candidates.unshift(n.address);
      else candidates.push(n.address);
    }
  }
  return candidates[0] ?? null;
}

export function appUrl(env: NodeJS.ProcessEnv = process.env, lan: () => string | null = lanAddress): string {
  const configured = env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  const port = env.PORT || "3000";
  if (env.NODE_ENV !== "development") return configured || `http://localhost:${port}`;
  let url: URL;
  try {
    url = new URL(configured || `http://localhost:${port}`);
  } catch {
    return configured || `http://localhost:${port}`;
  }
  if (!LOOPBACK.has(url.hostname)) return configured!;
  const ip = lan();
  if (!ip) return url.origin;
  url.hostname = ip;
  return url.origin;
}
