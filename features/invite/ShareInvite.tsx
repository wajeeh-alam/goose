"use client";
/**
 * Sharing one invitation the intermediary already made (spec §14): the intermediary copies a
 * personal message with the link into their own DM, copies just the link, or shows a QR code so
 * the person can open it on their phone right there. Goose never sends anything itself.
 *
 * Issued links are kept on this device only (localStorage, per profile, until the message expires),
 * so the intermediary can share again after closing the card. The server only stores token hashes.
 */
import { useEffect, useMemo, useState } from "react";
import { encodeQr } from "@/lib/qr";
import { copyText } from "@/lib/device";
import { INVITE_OPTION_LABELS, inviteText, type InviteOption } from "@/server/delivery/invite-copy";

export type SavedInvite = {
  deliveryId: string;
  url: string;
  /** Who it's for, in the intermediary's own words or Goose's suggestion. Only on this device. */
  label: string;
  /** Name to greet them by, or null for a plain "Hey!". */
  greet: string | null;
  forwarderFirstName: string;
  expiresAt: string;
  savedAt: string;
};

const LOOPBACK = ["localhost", "127.0.0.1", "[::1]", "::1"];
const storageKey = (profileId: string) => `goose.invites.${profileId}`;

export function recallInvites(profileId: string): SavedInvite[] {
  if (typeof window === "undefined") return [];
  try {
    const all = JSON.parse(localStorage.getItem(storageKey(profileId)) ?? "[]") as SavedInvite[];
    return all.filter((i) => Date.parse(i.expiresAt) > Date.now());
  } catch {
    return [];
  }
}

export function rememberInvites(profileId: string, invites: SavedInvite[]) {
  try {
    const kept = recallInvites(profileId).filter((i) => !invites.some((n) => n.deliveryId === i.deliveryId));
    localStorage.setItem(storageKey(profileId), JSON.stringify([...invites, ...kept].slice(0, 30)));
  } catch {
    /* storage full or disabled: the card still shows the link this time */
  }
}

/**
 * Links are minted with the server's public origin. When that is a loopback address but this page
 * was opened at a network address (a laptop on demo Wi-Fi), use this page's origin so a phone can
 * open it. The token path is unchanged.
 */
export function shareableUrl(url: string, here: { hostname: string; origin: string } | null = typeof window === "undefined" ? null : window.location): string {
  try {
    const u = new URL(url);
    if (here && LOOPBACK.includes(u.hostname) && !LOOPBACK.includes(here.hostname)) return `${here.origin}${u.pathname}`;
  } catch {
    /* not a URL: leave it */
  }
  return url;
}

const isLoopback = (url: string) => {
  try {
    return LOOPBACK.includes(new URL(url).hostname);
  } catch {
    return false;
  }
};

/** The personal line on top of the invite text: the intermediary's own voice. */
export function personalMessage(option: InviteOption, url: string, inv: Pick<SavedInvite, "greet" | "forwarderFirstName">): string {
  const hello = inv.greet ? `Hey ${inv.greet}! I thought of you when I saw this.` : "Hey! I thought of you when I saw this.";
  return `${hello}\n\n${inviteText(option, url, inv.forwarderFirstName)}`;
}

export function ShareInvite({ invite, option, showLabel = true }: { invite: SavedInvite; option: InviteOption; showLabel?: boolean }) {
  const url = useMemo(() => shareableUrl(invite.url), [invite.url]);
  const text = personalMessage(option, url, invite);
  const [copied, setCopied] = useState<"message" | "link" | null>(null);
  const [qr, setQr] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 2200);
    return () => clearTimeout(t);
  }, [copied]);

  async function copy(what: "message" | "link") {
    const value = what === "message" ? text : url;
    if (await copyText(value)) setCopied(what);
  }

  return (
    <div className="space-y-2 paper-flat rounded-xl p-3">
      {showLabel && <p className="text-xs font-medium text-ui-muted">For {invite.label}</p>}
      <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap font-sans text-sm [overflow-wrap:anywhere]">{text}</pre>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button type="button" onClick={() => copy("message")} className="paper-btn paper-btn-teal px-3 py-1.5">
          {copied === "message" ? "Copied ✓" : "Copy message + link"}
        </button>
        <button type="button" onClick={() => copy("link")} className="paper-btn paper-btn-cream px-3 py-1.5">
          {copied === "link" ? "Copied ✓" : "Copy link"}
        </button>
        <button type="button" onClick={() => setQr((q) => !q)} aria-expanded={qr} className="rounded-full px-2 py-1.5 text-ui-muted underline">
          {qr ? "Hide QR code" : "Show QR code"}
        </button>
      </div>
      {qr && <QrCode value={url} />}
      <p className="text-[11px] text-ui-muted">Works once, for one person, until the message expires.</p>
    </div>
  );
}

export function QrCode({ value, caption = "Scan with a phone camera to open the invitation." }: { value: string; caption?: string }) {
  const modules = useMemo(() => {
    try {
      return encodeQr(value);
    } catch {
      return null;
    }
  }, [value]);
  if (!modules) return <p className="text-xs text-ui-muted">This link is too long for a QR code. Copy it instead.</p>;
  const n = modules.length;
  const q = 4;
  let d = "";
  modules.forEach((row, y) => row.forEach((dark, x) => dark && (d += `M${x + q} ${y + q}h1v1h-1z`)));
  return (
    <div className="flex flex-col items-center gap-1.5 pt-1">
      <svg viewBox={`0 0 ${n + q * 2} ${n + q * 2}`} className="size-52 rounded-lg bg-white" shapeRendering="crispEdges" role="img" aria-label="QR code for the invitation link">
        <rect width="100%" height="100%" fill="#fff" />
        <path d={d} fill="#2b2733" />
      </svg>
      <p className="text-center text-xs text-ui-muted">{caption}</p>
      {isLoopback(value) && (
        <p role="alert" className="max-w-xs text-center text-xs text-red-800">
          This link points at {new URL(value).host}, which a phone can&apos;t reach. Open Goose at this computer&apos;s network address (for example http://192.168.x.x:3000) or set NEXT_PUBLIC_APP_URL.
        </p>
      )}
    </div>
  );
}

export { INVITE_OPTION_LABELS };
export type { InviteOption };
