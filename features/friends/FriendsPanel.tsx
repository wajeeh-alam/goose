"use client";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/features/onboarding/api";
import { QrCode, shareableUrl } from "@/features/invite/ShareInvite";
import { copyText } from "@/lib/device";
import { GooseAvatar } from "@/features/world/GooseAvatar";
import { LinkInstagram } from "./LinkInstagram";

type Item = { friendshipId: string; profileId: string; displayName: string; since: string | null };
type List = { friends: Item[]; incoming: Item[]; outgoing: Item[] };

/**
 * Friends panel (J1): accepted friends, requests to answer, and a personal
 * single-use invite code to confirm someone you already know, and Instagram linking. No people search.
 */
export function FriendsPanel({ refreshKey = 0 }: { refreshKey?: number }) {
  const [list, setList] = useState<List | null>(null);
  const [invite, setInvite] = useState<{ code: string; expiresAt: string } | null>(null);
  const [code, setCode] = useState("");
  const [joinLink, setJoinLink] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(() => {
    api<List>("/api/friendships").then(setList).catch((e) => setNote(e instanceof ApiError ? e.message : "Couldn't load friends"));
  }, []);
  useEffect(load, [load, refreshKey]);

  async function act(path: string, body?: unknown, ok?: string) {
    setNote(null);
    try {
      const r = await api<{ inviterName?: string }>(path, { method: "POST", body: body ?? {} });
      setNote(r.inviterName ? `You and ${r.inviterName} are now friends.` : (ok ?? null));
      load();
    } catch (e) {
      setNote(e instanceof ApiError ? e.message : "Something went wrong");
    }
  }

  async function createInvite() {
    try {
      setInvite(await api<{ code: string; expiresAt: string }>("/api/friendships/invites", { method: "POST", body: {} }));
    } catch (e) {
      setNote(e instanceof ApiError ? e.message : "Couldn't create a code");
    }
  }

  /** A one-time join link (and QR) for someone not on Goose yet: they join and become your friend. */
  async function inviteNew() {
    setNote(null);
    try {
      const r = await api<{ code: string; joinUrl?: string }>("/api/friendships/invites", { method: "POST", body: {} });
      // The server's link uses this computer's Wi-Fi address in dev, so a phone can scan it.
      setJoinLink(r.joinUrl ? shareableUrl(r.joinUrl) : `${window.location.origin}/join/${r.code}`);
    } catch (e) {
      setNote(e instanceof ApiError ? e.message : "Couldn't make an invite");
    }
  }

  return (
    <section aria-label="Friends" className="space-y-4 text-sm">
      {list && list.incoming.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-display text-base">Wants to connect</h3>
          {list.incoming.map((f) => (
            <div key={f.friendshipId} className="flex items-center justify-between gap-2 paper-flat rounded-lg px-3 py-2">
              <span>{f.displayName}</span>
              <span className="flex gap-2">
                <button onClick={() => act(`/api/friendships/${f.friendshipId}/accept`, undefined, `You and ${f.displayName} are now friends.`)} className="paper-btn paper-btn-teal px-3 py-1">Accept</button>
                <button onClick={() => act(`/api/friendships/${f.friendshipId}/decline`)} className="paper-btn paper-btn-cream px-3 py-1">Not now</button>
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="space-y-1">
        <h3 className="font-display text-base">Your flock</h3>
        {!list && <p className="text-ui-muted">Loading…</p>}
        {list?.friends.length === 0 && <p className="text-ui-muted">No friends yet. Share your code with someone you know.</p>}
        <ul className="space-y-1.5 pt-1">
          {list?.friends.map((f) => (
            <li key={f.friendshipId} className="paper-flat flex items-center gap-3 rounded-xl px-2.5 py-2">
              <GooseAvatar name={f.displayName} className="size-9" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-display text-[15px]">{f.displayName}</span>
                <span className="block text-[11px] text-ui-muted">{f.since ? `Friends since ${new Date(f.since).toLocaleDateString([], { month: "short", day: "numeric" })}` : "On your islands"}</span>
              </span>
            </li>
          ))}
        </ul>
        {list && list.outgoing.length > 0 && <p className="text-xs text-ui-muted">Waiting on: {list.outgoing.map((f) => f.displayName).join(", ")}</p>}
      </div>
      <div className="paper space-y-2 rounded-xl p-3">
        <h3 className="font-display text-base">Invite someone new</h3>
        <p className="text-ui-muted">They scan it, add their name, Instagram and a line about themselves, and you&apos;re friends. One QR per person.</p>
        {joinLink && (
          <div className="space-y-1">
            <QrCode value={joinLink} caption="Scan with a phone camera to join Goose." />
            <p className="flex items-center justify-center gap-2 text-xs">
              <button onClick={() => void copyText(joinLink)} className="underline">Copy link</button>
            </p>
          </div>
        )}
        <button onClick={inviteNew} className="paper-btn paper-btn-teal px-3.5 py-1.5">{joinLink ? "Next person: new QR" : "Show a join QR"}</button>
      </div>
      <div className="paper space-y-2 rounded-xl p-3">
        <h3 className="font-display text-base">Confirm someone you know</h3>
        {invite ? (
          <div className="space-y-1">
            <p>Give this one-time code to one friend. It works once and expires {new Date(invite.expiresAt).toLocaleDateString()}.</p>
            <p className="flex items-center gap-2">
              <code className="paper-field rounded px-2 py-1 font-mono text-xs break-all">{invite.code}</code>
              <button onClick={() => void copyText(invite.code)} className="underline">Copy</button>
            </p>
          </div>
        ) : (
          <button onClick={createInvite} className="paper-btn paper-btn-cream px-3.5 py-1.5">Create my invite code</button>
        )}
        <form onSubmit={(e) => { e.preventDefault(); act("/api/friendships/invites/redeem", { code }); setCode(""); }} className="flex gap-2">
          <label className="sr-only" htmlFor="friend-code">Friend&apos;s code</label>
          <input id="friend-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Paste a friend's code" className="paper-field min-w-0 flex-1 rounded-full px-3 py-1.5" />
          <button className="paper-btn paper-btn-teal px-3.5 py-1.5" disabled={!code.trim()}>Add</button>
        </form>
      </div>
      <LinkInstagram />
      {note && <p role="status" className="text-ui-muted">{note}</p>}
    </section>
  );
}
