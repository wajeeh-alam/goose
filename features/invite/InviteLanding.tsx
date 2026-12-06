"use client";
import { useEffect, useState } from "react";
import { newId } from "@/lib/device";
import { motion, useReducedMotion } from "motion/react";
import { api, ApiError, getSession, type SessionInfo } from "@/features/onboarding/api";
import { GuestVerify } from "@/features/onboarding/GuestVerify";
import { ProfileForm } from "@/features/onboarding/ProfileForm";
import { Conversation } from "@/features/inbox/Conversation";
import type { InviteViewEx } from "@/server/delivery/service";
import { Envelope } from "./Envelope";
import { LakeScene } from "./LakeScene";

type Stage = "arrive" | "revealed" | "verify" | "compose" | "chat" | "passed";

/**
 * The mysterious invite (spec §14). Curiosity first, clarity second:
 * headline → CTA → envelope opens → "Reached you through <forwarder>", message, reply / pass.
 * Read without an account; a verified guest session is needed only to reply.
 * Silent: no audio on this page.
 */
export function InviteLanding({ token }: { token: string }) {
  const still = useReducedMotion();
  const [view, setView] = useState<InviteViewEx | null>(null);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>("arrive");
  const [showHow, setShowHow] = useState(false);
  const [ctaReady, setCtaReady] = useState(false);
  const [reply, setReply] = useState("");
  const [nonce] = useState(() => newId());
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [keep, setKeep] = useState(false);
  const [line, alertLine] = useState<string | null>(null);

  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    Promise.all([api<InviteViewEx>("/api/invite/view", { body: { token } }), getSession()])
      .then(([v, s]) => {
        if (!live) return;
        setView(v);
        setSession(s);
        if (v.conversationId) {
          setConversationId(v.conversationId);
          setStage("chat");
        }
      })
      // A cut-off or mistyped link fails validation ("invalid"); treat it like an unknown one.
      .catch((e) => live && setError(e instanceof ApiError && (e.code === "not_found" || e.code === "invalid") ? "missing" : "failed"));
    return () => {
      live = false;
    };
  }, [token, tick]);

  useEffect(() => {
    const t = setTimeout(() => setCtaReady(true), still ? 0 : 2600);
    return () => clearTimeout(t);
  }, [still]);

  async function startReply() {
    if (!session?.actor && session?.demoGuest) {
      // Demo: no email code. Start a guest session and go straight to writing.
      try {
        await api("/api/auth/guest/demo", { method: "POST", body: {} });
      } catch {
        return setStage("verify");
      }
    } else if (!session?.actor) return setStage("verify");
    await redeemThenCompose();
  }

  async function redeemThenCompose() {
    setBusy(true);
    try {
      await api("/api/invite/redeem", { body: { token } });
      setSession(await getSession());
      setStage("compose");
    } catch (e) {
      setView((v) => (v ? { ...v, canReply: false } : v));
      alertLine(e instanceof ApiError ? e.message : "Couldn't open this for replies");
    } finally {
      setBusy(false);
    }
  }


  async function sendReply(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r0 = await api<InviteViewEx>("/api/invite/view", { body: { token } });
      if (!r0.deliveryId) throw new ApiError("conflict", "This invite isn't open to you", 409);
      const r = await api<{ conversationId: string }>(`/api/deliveries/${r0.deliveryId}/reply`, { body: { text: reply, clientNonce: nonce } });
      setConversationId(r.conversationId);
      setStage("chat");
    } catch (err) {
      alertLine(err instanceof ApiError ? err.message : "Couldn't send your reply. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const card = "relative z-10 w-full max-w-lg paper rounded-3xl p-6";
  const fade = (delay: number) => (still ? {} : { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: { delay, duration: 0.8 } });

  let body: React.ReactNode;
  if (error === "missing") {
    body = <div className={card}><h1 className="font-display text-2xl">This goose seems lost.</h1><p className="mt-2 text-sm text-ui-muted">The link may be incomplete. Ask the person who sent it to copy it again.</p></div>;
  } else if (error) {
    body = <div className={card}><p className="text-sm">Something went wrong opening this. Try again in a moment.</p></div>;
  } else if (!view) {
    body = null;
  } else if (view.state === "expired" || view.state === "withdrawn") {
    body = (
      <div className={card}>
        <h1 className="font-display text-2xl">{view.state === "expired" ? "This goose has flown home." : "This goose was called back."}</h1>
        <p className="mt-2 text-sm text-ui-muted">{view.state === "expired" ? "Messages on Goose only travel for a little while, and this one's time is up." : "The sender withdrew this message before it reached you."} Nothing you need to do.</p>
      </div>
    );
  } else if (view.state === "used") {
    body = <div className={card}><h1 className="font-display text-2xl">This invite has already been opened.</h1><p className="mt-2 text-sm text-ui-muted">Each Goose invite is for one person. If it was meant for you, ask {view.forwarderFirstName} about it.</p></div>;
  } else if (stage === "arrive") {
    body = (
      <div className="relative z-10 flex w-full max-w-xl flex-col items-center gap-4 text-center">
        <motion.h1 {...fade(0.6)} className="scene-text font-display text-4xl sm:text-5xl">A stray goose has come to find you.</motion.h1>
        <motion.p {...fade(1.4)} className="scene-text max-w-md">Someone in your extended circle sent a message that drifted your way.</motion.p>
        <motion.p {...fade(1.9)} className="scene-text max-w-md text-xs">You weren&apos;t added to a mailing list. This is a one-time Goose delivery through a mutual connection.</motion.p>
        {ctaReady && (
          <motion.div {...fade(0)} className="flex flex-col items-center gap-2">
            <button onClick={() => setStage("revealed")} className="paper-btn paper-btn-teal px-6 py-3">See what the goose brought</button>
            <button onClick={() => setShowHow((s) => !s)} aria-expanded={showHow} className="scene-text text-sm underline">How did this reach me?</button>
          </motion.div>
        )}
        {showHow && <HowItWorks forwarder={view.forwarderFirstName} />}
      </div>
    );
  } else {
    body = (
      <div className="relative z-10 w-full max-w-3xl space-y-5">
        <h1 className="scene-text text-center font-display text-4xl sm:text-5xl">A stray goose has come to find you.</h1>
        <Envelope open>
          <p className="text-xs uppercase tracking-[0.14em] text-ui-muted">{view.senderLabel}</p>
          <p className="mt-1 font-display text-3xl text-moss-accent">Reached you through {view.forwarderFirstName}</p>
          <hr className="mx-auto my-4 w-2/3 border-[#e3d3b8]" />
          <p className="whitespace-pre-wrap font-display text-xl italic leading-relaxed">{view.messageBody}</p>
          {stage === "revealed" && (view.canReply ? (
            <div className="mt-5 flex items-center justify-center gap-5">
              <button disabled={busy} onClick={startReply} className="paper-btn bg-sunset-apricot px-10 py-2.5 font-display text-xl font-normal text-ui-ink hover:bg-[#eeab88]">Reply</button>
              <button onClick={() => setStage("passed")} className="font-display text-lg text-ui-muted underline">Pass</button>
            </div>
          ) : <p className="mt-4 text-sm text-ui-muted">Replies are closed for this message.</p>)}
          <p className="mt-4 text-xs text-ui-muted">
            Open for replies until {new Date(view.expiresAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}.
            {stage === "revealed" && <> <button onClick={() => setShowHow((s) => !s)} className="underline">How this works</button></>}
          </p>
        </Envelope>
        {(stage !== "revealed" || line || showHow) && <div className="paper rounded-2xl p-4">
          {stage === "verify" && <GuestVerify onVerified={() => void redeemThenCompose()} />}
          {stage === "compose" && (
            <form onSubmit={sendReply} className="space-y-2">
              <label htmlFor="invite-reply" className="text-sm font-medium">Your reply</label>
              <textarea id="invite-reply" required maxLength={4000} rows={3} value={reply} onChange={(e) => setReply(e.target.value)} className="w-full paper-field rounded-xl px-3 py-2 text-sm" placeholder="Say hi, share why this landed with you…" />
              <div className="flex items-center gap-3">
                <button disabled={busy || !reply.trim()} className="paper-btn paper-btn-teal px-5 py-2 disabled:opacity-40">Send reply</button>
                <span className="text-xs text-ui-muted">This opens a private conversation. Nothing is public.</span>
              </div>
            </form>
          )}
          {stage === "passed" && <p className="text-sm">No problem. The goose will drift on. Nobody is told who passed.</p>}
          {stage === "chat" && conversationId && (
            <div className="space-y-3">
              <div className="h-80"><Conversation conversationId={conversationId} title={`${view.senderLabel}`} /></div>
              {session?.actor?.kind === "guest" && (keep ? (
                <ProfileForm submitLabel="Create my Goose account" onSaved={() => { setKeep(false); setTick((t) => t + 1); }} />
              ) : (
                <p className="text-xs text-ui-muted">Want to keep this conversation and get your own goose? <button onClick={() => setKeep(true)} className="underline">Create a Goose account</button></p>
              ))}
            </div>
          )}
          {line && <p role="alert" className="mt-2 text-sm text-red-800">{line}</p>}
          {showHow && <div className="mt-3"><HowItWorks forwarder={view.forwarderFirstName} /></div>}
        </div>}
      </div>
    );
  }

  return (
    <main className="relative flex min-h-screen flex-1 flex-col items-center justify-center overflow-hidden p-4">
      <LakeScene />
      {body}
      <footer className="absolute inset-x-0 bottom-3 z-10 text-center text-xs scene-text">Delivered by Goose · shared via someone you know</footer>
    </main>
  );
}

function HowItWorks({ forwarder }: { forwarder: string }) {
  return (
    <div className="paper max-w-md rounded-xl p-4 text-left text-sm text-ui-ink">
      <p className="font-medium">How this reached you</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-ui-muted">
        <li>Someone wrote a message for people who might relate to it, and approved exactly who could get it.</li>
        <li>Goose found a route through people they know. {forwarder} knows you, and chose to pass it to you personally.</li>
        <li>This link works once, only for you, and stops working when the message expires.</li>
        <li>You can read without an account. Replying asks you to confirm your email, and opens a private one-to-one chat. Passing is fine and nobody is told.</li>
      </ul>
    </div>
  );
}
