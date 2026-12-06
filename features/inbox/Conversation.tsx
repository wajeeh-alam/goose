"use client";
import { useEffect, useRef, useState } from "react";
import { newId } from "@/lib/device";
import type { Message } from "@/shared/contracts";
import { api, ApiError } from "@/features/onboarding/api";
import { useGooseEvents } from "./useGooseEvents";
import { GooseAvatar } from "@/features/world/GooseAvatar";

type Pending = { nonce: string; body: string; state: "sending" | "failed" };

/**
 * One private conversation: chronological messages, optimistic send with retry
 * (idempotent by client nonce), server timestamps, block/report and "connect".
 * Text is rendered as plain text, never HTML.
 */
export function Conversation({
  conversationId, title, otherProfileId, canConnect, closed: initiallyClosed, onBack, bottleBody,
}: { conversationId: string; title: string; otherProfileId?: string | null; canConnect?: boolean; closed?: boolean; onBack?: () => void; bottleBody?: string | null }) {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [mine, setMine] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [closed, setClosed] = useState(!!initiallyClosed);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState("");
  const bottom = useRef<HTMLDivElement>(null);

  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    Promise.all([
      api<{ messages: Message[] }>(`/api/conversations/${conversationId}/messages`),
      api<{ actor: { kind: string; profileId?: string; guestId?: string } | null }>("/api/auth/session"),
    ])
      .then(([m, s]) => {
        if (!live) return;
        setMessages(m.messages);
        setMine(s.actor ? (s.actor.profileId ?? s.actor.guestId ?? null) : null);
        void api(`/api/conversations/${conversationId}/read`, { method: "POST", body: {} }).catch(() => {});
      })
      .catch((e) => live && setNote(e instanceof ApiError ? e.message : "Couldn't load messages"));
    return () => {
      live = false;
    };
  }, [conversationId, tick]);
  useGooseEvents((e) => {
    if (!e || (e.type === "message.received" && e.payload.conversationId === conversationId)) setTick((t) => t + 1);
  });
  useEffect(() => {
    // Braces matter: newer browsers return a Promise from scroll methods, which React would treat as a cleanup.
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages, pending]);

  async function deliver(p: Pending) {
    setPending((xs) => xs.map((x) => (x.nonce === p.nonce ? { ...x, state: "sending" } : x)));
    try {
      const r = await api<{ message: Message }>(`/api/conversations/${conversationId}/messages`, { body: { text: p.body, clientNonce: p.nonce } });
      setPending((xs) => xs.filter((x) => x.nonce !== p.nonce));
      setMessages((ms) => (ms && !ms.some((m) => m.id === r.message.id) ? [...ms, r.message] : ms));
    } catch (e) {
      if (e instanceof ApiError && e.code === "forbidden") {
        setClosed(true);
        setPending((xs) => xs.filter((x) => x.nonce !== p.nonce));
        setNote(e.message);
      } else setPending((xs) => xs.map((x) => (x.nonce === p.nonce ? { ...x, state: "failed" } : x)));
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!body) return;
    const p: Pending = { nonce: newId(), body, state: "sending" };
    setPending((xs) => [...xs, p]);
    setDraft("");
    void deliver(p);
  }

  async function action(path: string, body: unknown, ok: string) {
    setNote(null);
    try {
      await api(`/api/conversations/${conversationId}/${path}`, { method: "POST", body });
      setNote(ok);
      if (path === "block") setClosed(true);
    } catch (e) {
      setNote(e instanceof ApiError ? e.message : "Something went wrong");
    }
  }

  const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return (
    <section aria-label={`Conversation with ${title}`} className="flex h-full min-h-80 flex-col text-sm">
      <header className="border-b border-ui-muted/20 pb-3">
        <div className="flex items-center gap-2">
          {onBack && <button onClick={onBack} className="rounded px-1 text-lg text-ui-muted hover:text-ui-ink" aria-label="Back to inbox">←</button>}
          <h3 className="flex-1 truncate font-display text-3xl">{title}</h3>
          {canConnect && otherProfileId && <button onClick={() => action("connect", {}, "Request sent. You'll be connected if they accept.")} className="paper-btn paper-btn-teal px-3.5 py-1.5 text-xs">Connect</button>}
        </div>
        <div className={`mt-1 flex gap-4 text-sm text-ui-muted ${onBack ? "pl-7" : ""}`}>
          <button onClick={() => setReporting((r) => !r)} className="underline hover:text-ui-ink">Report</button>
          {!closed && <button onClick={() => action("block", {}, "Blocked. Neither of you can send new messages.")} className="underline hover:text-ui-ink">Block</button>}
        </div>
      </header>
      {reporting && (
        <form onSubmit={(e) => { e.preventDefault(); void action("report", { reason }, "Thanks. We'll take a look."); setReporting(false); setReason(""); }} className="flex gap-2 py-2">
          <label className="sr-only" htmlFor={`report-${conversationId}`}>What happened?</label>
          <input id={`report-${conversationId}`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="What happened?" className="min-w-0 flex-1 paper-field rounded-xl px-2 py-1" />
          <button disabled={!reason.trim()} className="paper-btn paper-btn-cream px-2.5 py-1 disabled:opacity-40">Send report</button>
        </form>
      )}
      <ol className="flex-1 space-y-3 overflow-y-auto py-4" aria-live="polite">
        {bottleBody && (
          // The goose message this chat answers, so the first reply reads in context.
          <li className="mx-auto max-w-[92%] rounded-2xl border-2 border-dashed border-[#dcc6a4] px-4 py-3 text-center">
            <p className="text-[11px] uppercase tracking-[0.14em] text-ui-muted">The goose message</p>
            <p className="mt-1 whitespace-pre-wrap break-words font-display text-lg leading-snug text-ui-ink">“{bottleBody}”</p>
          </li>
        )}
        {!messages && <li className="text-ui-muted">Loading…</li>}
        {messages?.map((m) => {
          const me = m.sender.id === mine;
          return (
            <li key={m.id} className={`flex items-end gap-2 ${me ? "justify-end" : "justify-start"}`}>
              {!me && <GooseAvatar name={title} />}
              <div className={`max-w-[78%] rounded-[1.25rem] px-4 py-2.5 ${me ? "rounded-br-sm bg-[#3e7176] text-goose-cream" : "paper-flat rounded-bl-sm text-ui-ink"}`}>
                <p className="whitespace-pre-wrap break-words font-display text-base leading-snug">{m.body}</p>
                <p className={`mt-0.5 text-[10px] ${me ? "text-white/70" : "text-ui-muted"}`}><time dateTime={m.createdAt}>{time(m.createdAt)}</time></p>
              </div>
            </li>
          );
        })}
        {pending.map((p) => (
          <li key={p.nonce} className="flex justify-end">
            <div className="max-w-[78%] rounded-[1.25rem] rounded-br-sm bg-deep-water/60 px-4 py-2.5 text-goose-cream">
              <p className="whitespace-pre-wrap break-words font-display text-[15px] leading-snug">{p.body}</p>
              <p className="mt-0.5 text-[10px] text-white/80">
                {p.state === "sending" ? "Sending…" : <>Not sent. <button onClick={() => deliver(p)} className="underline">Retry</button></>}
              </p>
            </div>
          </li>
        ))}
        <div ref={bottom} />
      </ol>
      {note && <p role="status" className="pb-2 text-xs text-ui-muted">{note}</p>}
      {closed ? (
        <p className="paper-flat rounded-lg px-3 py-2 text-xs text-ui-muted">This conversation is closed.</p>
      ) : (
        <form onSubmit={submit} className="flex gap-2">
          <label className="sr-only" htmlFor={`compose-${conversationId}`}>Message</label>
          <textarea
            id={`compose-${conversationId}`} rows={1} maxLength={4000} value={draft} onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(e); } }}
            placeholder="Write a message…" className="min-w-0 flex-1 resize-none paper-field rounded-2xl px-4 py-2.5 font-display text-[15px]"
          />
          <button disabled={!draft.trim()} className="paper-btn paper-btn-teal px-5 py-2.5 font-display text-base font-normal disabled:opacity-40">Send</button>
        </form>
      )}
    </section>
  );
}
