"use client";
import { EmptyState } from "@/features/world/EmptyState";
import { useEffect, useMemo, useState } from "react";
import { newId } from "@/lib/device";
import type { ForwardRequestView } from "@/shared/contracts";
import { api, ApiError, type SessionInfo } from "@/features/onboarding/api";
import { ForwardCard } from "@/features/invite/ForwardCard";
import { recallInvites, ShareInvite, type SavedInvite } from "@/features/invite/ShareInvite";
import type { ConversationSummary } from "@/server/messaging/service";
import type { IncomingLetter } from "@/server/delivery/service";
import { Conversation } from "./Conversation";
import { useGooseEvents } from "./useGooseEvents";
import { GooseAvatar } from "@/features/world/GooseAvatar";

/**
 * Inbox panel (J2): forward requests to act on, letters waiting for a reply, and conversations.
 * Works with animation disabled; this is the accessible equivalent of the goose's envelope.
 */
export function Inbox({ session, onArrival, openRequest }: {
  session: SessionInfo;
  onArrival?: (conversationId: string) => void;
  /** Open this conversation now (e.g. from the goose's envelope). `n` changes on every request. */
  openRequest?: { id: string; n: number } | null;
}) {
  const [forwards, setForwards] = useState<ForwardRequestView[]>([]);
  // Cards the intermediary just acted on stay visible (with their invite links) until dismissed.
  const [pinned, setPinned] = useState<Record<string, ForwardRequestView>>({});
  const [letters, setLetters] = useState<IncomingLetter[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [tick, setTick] = useState(0);
  const load = () => setTick((t) => t + 1);
  const [lastRequest, setLastRequest] = useState(0);
  if (openRequest && openRequest.n !== lastRequest) {
    setLastRequest(openRequest.n);
    setOpen(openRequest.id);
    load();
  }
  const isProfile = session.actor?.kind === "profile";
  useEffect(() => {
    let live = true;
    Promise.all([
      isProfile ? api<{ requests: ForwardRequestView[] }>("/api/forward") : Promise.resolve({ requests: [] as ForwardRequestView[] }),
      api<{ letters: IncomingLetter[] }>("/api/deliveries"),
      api<{ conversations: ConversationSummary[] }>("/api/conversations"),
    ])
      .then(([f, l, c]) => {
        if (!live) return;
        setForwards(f.requests);
        setLetters(l.letters);
        setConversations(c.conversations);
        setError(null);
      })
      .catch((e) => live && setError(e instanceof ApiError ? e.message : "Couldn't load your inbox"));
    return () => {
      live = false;
    };
  }, [isProfile, tick]);
  const mode = useGooseEvents((e) => {
    if (e?.type === "reply.received") onArrival?.(e.payload.conversationId);
    load();
  });

  const current = conversations?.find((c) => c.id === open);
  if (current) {
    return (
      <Conversation
        key={current.id} conversationId={current.id} title={current.title} otherProfileId={current.otherProfileId}
        canConnect={session.actor?.kind === "profile" && !current.connected} closed={current.closed} bottleBody={current.bottleBody} onBack={() => { setOpen(null); load(); }}
      />
    );
  }

  const shownForwards = [...Object.values(pinned), ...forwards.filter((f) => !pinned[f.request.id])];
  const first = session.profile?.displayName.split(/\s+/)[0] ?? "a friend";
  const myId = session.actor?.kind === "profile" ? session.actor.profileId : null;
  return (
    <div className="space-y-5 text-sm">
      {error && <p role="alert" className="text-red-800">{error}</p>}
      {shownForwards.length > 0 && (
        <section aria-label="Requests to pass on" className="space-y-2">
          {shownForwards.map((v) => (
            <ForwardCard
              key={v.request.id} view={v} fref={{ id: v.request.id }} forwarderFirstName={first} profileId={myId ?? undefined}
              onActed={() => { setPinned((p) => ({ ...p, [v.request.id]: v })); load(); }}
              onDismiss={() => setPinned((p) => Object.fromEntries(Object.entries(p).filter(([id]) => id !== v.request.id)))}
            />
          ))}
        </section>
      )}
      {myId && <PassedOn profileId={myId} refreshKey={tick} hide={Object.values(pinned).length > 0} />}
      {letters.length > 0 && (
        <section aria-label="Letters" className="space-y-2">
          <h3 className="font-display text-base">A goose brought you something</h3>
          {letters.map((l) => <Letter key={l.deliveryId} letter={l} onDone={(cid) => { load(); if (cid) setOpen(cid); }} />)}
        </section>
      )}
      <section aria-label="Conversations" className="space-y-1">
        <h3 className="font-display text-base">Conversations</h3>
        {!conversations && <p className="text-ui-muted">Loading…</p>}
        {conversations?.length === 0 && (letters.length === 0 ? <EmptyState title="No replies yet" line="When someone answers your goose, your conversation with them lands here." action="Send a goose" /> : <p className="text-ui-muted">No conversations yet. When someone replies to your goose, it shows up here.</p>)}
        <ul className="space-y-2">
          {conversations?.map((c, i) => (
            <li key={c.id} className="rise-in" style={{ animationDelay: `${Math.min(i, 8) * 45}ms` }}>
              <button onClick={() => setOpen(c.id)} className="painted group flex w-full items-center gap-3 px-3 py-2.5 text-left transition duration-200 hover:-translate-y-0.5 active:translate-y-0">
                <span className="transition-transform duration-200 group-hover:-rotate-6"><GooseAvatar name={c.title} /></span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate font-display text-base ${c.unread ? "font-semibold" : ""}`}>{c.title}</span>
                  <span className="block truncate text-xs text-ui-muted">{c.lastMessage?.body ?? ""}</span>
                  {c.bottleBody && <span className="block truncate text-[11px] italic text-ui-muted/80">From your goose: “{c.bottleBody}”</span>}
                </span>
                {c.unread > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-goose-bill px-1.5 text-xs font-semibold text-white ring-2 ring-[#fbf6ec]" aria-label={`${c.unread} unread`}>{c.unread}</span>}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <p className="text-[11px] text-ui-muted/70">{mode === "live" ? "Live" : mode === "polling" ? "Checking every few seconds" : "Connecting…"}</p>
    </div>
  );
}

function Letter({ letter, onDone }: { letter: IncomingLetter; onDone: (conversationId?: string) => void }) {
  const [text, setText] = useState("");
  const [nonce] = useState(() => newId());
  const [error, setError] = useState<string | null>(null);
  async function reply(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = await api<{ conversationId: string }>(`/api/deliveries/${letter.deliveryId}/reply`, { body: { text, clientNonce: nonce } });
      onDone(r.conversationId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't send");
    }
  }
  async function pass() {
    await api(`/api/deliveries/${letter.deliveryId}/pass`, { body: {} }).catch(() => {});
    onDone();
  }
  return (
    <div className="painted painted-teal space-y-2 p-3.5">
      {letter.viaFirstName && <p className="text-xs font-medium text-moss-accent">Reached you through {letter.viaFirstName}</p>}
      <p className="whitespace-pre-wrap">{letter.messageBody}</p>
      <form onSubmit={reply} className="flex gap-2">
        <label className="sr-only" htmlFor={`reply-${letter.deliveryId}`}>Reply</label>
        <input id={`reply-${letter.deliveryId}`} value={text} onChange={(e) => setText(e.target.value)} placeholder="Reply privately" className="paper-field min-w-0 flex-1 rounded-full px-3 py-1.5" />
        <button disabled={!text.trim()} className="paper-btn paper-btn-teal px-3.5 py-1.5">Reply</button>
        <button type="button" onClick={pass} className="text-xs text-ui-muted underline">Pass</button>
      </form>
      {error && <p role="alert" className="text-xs text-red-800">{error}</p>}
    </div>
  );
}

type InviteState = "open" | "used" | "yours" | "expired" | "withdrawn" | "gone";
const STATE_TEXT: Record<InviteState, string> = { open: "Not opened yet", used: "Opened", yours: "Opened", expired: "Expired", withdrawn: "Withdrawn", gone: "No longer valid" };

/**
 * Invitations this person already passed on (kept on this device), so they can share one again:
 * copy it, or show its QR code to someone standing next to them.
 */
function PassedOn({ profileId, refreshKey, hide }: { profileId: string; refreshKey: number; hide: boolean }) {
  // Rendered only after the session loads (client side), so localStorage is available.
  const saved = useMemo<SavedInvite[]>(() => (refreshKey >= 0 ? recallInvites(profileId) : []), [profileId, refreshKey]);
  const [states, setStates] = useState<Record<string, InviteState>>({});
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    for (const inv of saved) {
      const token = inv.url.split("/invite/")[1];
      if (!token) continue;
      api<{ state: InviteState }>("/api/invite/view", { body: { token } })
        .then((v) => live && setStates((s) => ({ ...s, [inv.deliveryId]: v.state })))
        // The server no longer knows this link (e.g. a dev restart wiped memory): don't offer to share it.
        .catch((e) => live && e instanceof ApiError && e.status === 404 && setStates((s) => ({ ...s, [inv.deliveryId]: "gone" })));
    }
    return () => {
      live = false;
    };
  }, [saved]);
  if (hide || saved.length === 0) return null;
  return (
    <section aria-label="Invitations you passed on" className="space-y-1.5">
      <h3 className="font-display text-base">Invitations you passed on</h3>
      <ul className="space-y-1.5">
        {saved.map((inv) => {
          const state = states[inv.deliveryId];
          const shareable = !state || state === "open";
          return (
            <li key={inv.deliveryId} className="paper-flat rounded-xl px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">For {inv.label}</span>
                <span className="text-xs text-ui-muted">{state ? STATE_TEXT[state] : ""}</span>
                {shareable && (
                  <button type="button" onClick={() => setOpen(open === inv.deliveryId ? null : inv.deliveryId)} className="paper-btn paper-btn-cream px-2.5 py-0.5 text-xs">
                    {open === inv.deliveryId ? "Close" : "Share again"}
                  </button>
                )}
              </div>
              {open === inv.deliveryId && shareable && <div className="mt-2"><ShareInvite invite={inv} option="A" showLabel={false} /></div>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
