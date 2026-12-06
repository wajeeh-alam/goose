"use client";
/**
 * The home scene: lake + goose + composer + release card, wired to real events.
 * Animation and sound are presentation only; the live region and buttons work without them.
 */
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import type { Actor, Candidate, EventStream, GooseEvent } from "@/shared/contracts";
import { Composer, ReleaseCard, useComposeFlow, type ComposeAdapter } from "@/features/compose";
import { SoundToggle, useAudio } from "@/lib/audio/react";
import { MODE_TEXT } from "./choreography";
import { IslandsScene } from "./islands/IslandsScene";
import islandsIcon from "@/assets/world/icons/islands.webp";
import lakeIcon from "@/assets/world/icons/lake.webp";
import { LakeScene } from "./LakeScene";
import { ReplyReveal, type RevealData } from "./ReplyReveal";
import { useSceneController } from "./useSceneController";

type Props = {
  stream: EventStream;
  actor: Actor;
  adapter: ComposeAdapter;
  onOpenConversation?: (conversationId: string) => void;
  onReleased?: (bottleId: string) => void;
  /** Conversations the sender already read elsewhere (inbox): the goose stops offering them. */
  readConversationIds?: string[];
  /** Extra controls rendered top-right (dev tools, etc.). */
  corner?: React.ReactNode;
  /** Opens the friends panel (from the islands view's empty state). */
  onOpenFriends?: () => void;
  /** Where the scene remembers replies already played/opened (default: per actor). */
  storageKey?: string;
  /** Loads the reveal after the envelope opens (reply, who, route). Without it the chat opens directly. */
  loadReveal?: (conversationId: string) => Promise<RevealData>;
  /** Offer "Research this match" on the release card (real discovery API only). */
  research?: boolean;
};

export type WorldView = "lake" | "islands";

export function GooseWorld({ stream, actor, adapter, onOpenConversation, onReleased, readConversationIds, corner, onOpenFriends, storageKey, loadReveal, research = false }: Props) {
  const reduced = !!useReducedMotion();
  const audio = useAudio();
  // The envelope opens into the reveal (when the host can load it), then the chat.
  const [reveal, setReveal] = useState<{ conversationId: string; data: RevealData | null } | null>(null);
  const onEnvelopeOpened = useCallback(
    (conversationId: string) => {
      if (!loadReveal) return onOpenConversation?.(conversationId);
      setReveal({ conversationId, data: null });
      loadReveal(conversationId)
        .then((data) => setReveal((r) => (r?.conversationId === conversationId ? { conversationId, data } : r)))
        .catch(() => {
          // Couldn't load the details: go straight to the chat rather than show a broken card.
          setReveal(null);
          onOpenConversation?.(conversationId);
        });
    },
    [loadReveal, onOpenConversation],
  );
  const { scene, dispatch, openEnvelope, markRead } = useSceneController({ stream, actor, audio, reduced, storageKey, onOpenConversation: onEnvelopeOpened });
  useEffect(() => {
    for (const id of readConversationIds ?? []) markRead(id);
  }, [readConversationIds, markRead]);
  // The workspace's event stream carries deliveries only; the search's own events come through the adapter.
  const onDiscoveryEvent = useCallback((event: GooseEvent) => dispatch({ type: "event", event }), [dispatch]);
  const compose = useComposeFlow(adapter, { onReleased, onDiscoveryEvent });
  const { phase } = compose.state;
  // One world: the lake zooms out to your friends' islands while Goose searches and you pick who to
  // reach, and back to the lake when Goose flies off. When idle you can peek at the islands yourself.
  const [peek, setPeek] = useState(false);
  const view: WorldView = phase === "searching" || phase === "review" || (peek && (phase === "idle" || phase === "thinking" || phase === "clarifying")) ? "islands" : "lake";
  const release = compose.release;
  const onRelease = useCallback(() => {
    setPeek(false);
    release();
  }, [release]);
  // The islands keep showing who the latest search found after the release card closes.
  const latestResult = compose.state.result;
  const latestGoal = compose.state.goal?.goal ?? null;
  const [found, setFound] = useState<{ candidates: Candidate[]; runId: string | null; goal: string | null }>({ candidates: [], runId: null, goal: null });
  useEffect(() => {
    if (!latestResult) return;
    const t = setTimeout(() => setFound({ candidates: latestResult.candidates, runId: latestResult.runId, goal: latestGoal }), 0);
    return () => clearTimeout(t);
  }, [latestResult, latestGoal]);

  // Compose phases → goose: releasing picks up the letter; a failed release puts it down.
  useEffect(() => {
    if (phase === "releasing") dispatch({ type: "ui.preparing" });
    if (phase === "review" && compose.state.error) dispatch({ type: "ui.release_failed" });
  }, [phase, compose.state.error, dispatch]);

  // After a release, the composer resets for the next thought.
  const composeDispatch = compose.dispatch;
  useEffect(() => {
    if (phase !== "released") return;
    const t = setTimeout(() => composeDispatch({ type: "reset" }), 1200);
    return () => clearTimeout(t);
  }, [phase, composeDispatch]);

  const useOpener = useCallback((body: string) => composeDispatch({ type: "edit_body", body }), [composeDispatch]);
  const onRippleDone = useCallback((bottleId: string) => dispatch({ type: "ripple.done", bottleId }), [dispatch]);
  const delivering = scene.mode === "delivering";
  // Taps are decoration: a sound if sound is on, nothing else.
  const onPoke = useCallback(
    (what: "goose" | "water" | "flock" | "cloud") => {
      if (what === "goose" || what === "flock") audio?.play("listen");
      else if (what === "water") audio?.play("research");
    },
    [audio],
  );

  return (
    <div className="absolute inset-0 overflow-hidden">
      <AnimatePresence initial={false}>
        {view === "lake" ? (
          <motion.div key="lake" className="absolute inset-0" {...zoom("lake", reduced)}>
            <LakeScene scene={scene} reduced={reduced} onEnvelope={openEnvelope} onRippleDone={onRippleDone} onPoke={onPoke} />
          </motion.div>
        ) : (
          <motion.div key="islands" className="absolute inset-0" {...zoom("islands", reduced)}>
            <IslandsScene found={found.candidates} foundRunId={found.runId} goal={found.goal} research={scene.islands} researchRunId={scene.runId} reduced={reduced} onOpenFriends={onOpenFriends} rightPanel={phase === "review" || phase === "releasing"} onUseOpener={phase === "review" ? useOpener : undefined} />
          </motion.div>
        )}
      </AnimatePresence>

      {/* the start screen: just the promise, the goose on the dock and the composer */}
      <AnimatePresence>
        {view === "lake" && phase === "idle" && compose.state.transcript.length === 0 && scene.mode === "idle" && (
          <motion.h1
            key="headline"
            initial={{ opacity: 0, y: reduced ? 0 : -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.6 }}
            className="pointer-events-none absolute inset-x-0 top-[13%] px-6 text-center font-display text-[clamp(2.2rem,5.4vw,4rem)] leading-[1.04] text-white [text-shadow:0_1px_2px_rgba(52,40,64,0.6),0_3px_10px_rgba(70,45,80,0.45),0_6px_32px_rgba(70,45,80,0.5)] [text-wrap:balance]"
          >
            Good people are closer{" "}
            <br className="max-md:hidden" />
            than you think.
          </motion.h1>
        )}
      </AnimatePresence>

      <p className="sr-only" role="status" aria-live="polite">
        {MODE_TEXT[scene.mode]}
      </p>

      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-3">
        {view === "lake" && (phase === "idle" || phase === "clarifying") && !delivering ? (
          <PeekButton onClick={() => setPeek(true)} label="Your islands" icon="islands" />
        ) : view === "islands" && peek && phase !== "searching" && phase !== "review" ? (
          <PeekButton onClick={() => setPeek(false)} label="Back to the lake" icon="lake" />
        ) : (
          <span />
        )}
        <div className="pointer-events-auto flex items-center gap-2">
          {corner}
          <SoundToggle />
        </div>
      </div>

      {/* Keyboard/no-animation equivalent of the envelope hotspot. */}
      <AnimatePresence>
        {delivering && (
          <motion.div
            key="reply"
            initial={{ opacity: 0, y: reduced ? 0 : -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="pointer-events-none absolute inset-x-0 top-16 flex justify-center px-4"
          >
            <button
              type="button"
              onClick={openEnvelope}
              className="paper pointer-events-auto flex items-center gap-3 rounded-[1.25rem] py-2.5 pl-3 pr-4 text-left text-ui-ink transition hover:-translate-y-px"
            >
              <span aria-hidden className="grid size-10 place-items-center rounded-xl bg-[#ffe7cf]">
                <svg viewBox="0 0 24 24" className="size-6">
                  <rect x="2.5" y="5.5" width="19" height="13" rx="2" fill="#fffaf2" stroke="#d9a77e" strokeWidth="1.4" />
                  <path d="M3 6.5 12 13l9-6.5" fill="none" stroke="#d9a77e" strokeWidth="1.4" strokeLinejoin="round" />
                  <circle cx="12" cy="13" r="2" fill="#f08a6c" />
                </svg>
              </span>
              <span>
                <span className="block text-base font-semibold">Goose brought you a reply.</span>
                <span className="block text-xs text-ui-muted">Tap to open it</span>
              </span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {reveal && (
          <ReplyReveal
            key="reveal"
            data={reveal.data}
            onOpenChat={() => {
              const id = reveal.conversationId;
              setReveal(null);
              onOpenConversation?.(id);
            }}
            onClose={() => setReveal(null)}
          />
        )}
      </AnimatePresence>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-3 px-4 pb-5 md:pb-8">
        {(phase === "review" || phase === "releasing") && (
          // Sits to the right on wide screens so it never covers the goose on the dock (spec §3).
          <div className="w-full md:ml-auto md:mr-[3%] md:w-[min(30rem,52%)]">
            <ReleaseCard state={compose.state} dispatch={compose.dispatch} onRelease={onRelease} blocker={compose.blocker} research={research} />
          </div>
        )}
        {phase === "searching" && (
          <p className="paper-flat mx-auto rounded-full px-4 py-1.5 text-sm font-medium text-ui-ink" role="status">
            Goose is asking around your friends&apos; islands…
          </p>
        )}
        <Composer
          phase={phase}
          transcript={compose.state.transcript}
          options={compose.state.turn?.clarifyingOptions ?? []}
          error={phase === "review" ? null : compose.state.error}
          onSay={compose.say}
          onListening={(on) => dispatch({ type: "ui.listening", on })}
        />
      </div>
    </div>
  );
}

/** Lake ⇄ islands camera move: the lake falls away into the distance as the archipelago comes in. */
function zoom(which: WorldView, reduced: boolean) {
  const away = which === "lake" ? { opacity: 0, scale: reduced ? 1 : 0.72 } : { opacity: 0, scale: reduced ? 1 : 1.14 };
  return { initial: away, animate: { opacity: 1, scale: 1 }, exit: away, transition: { duration: reduced ? 0.3 : 0.95, ease: [0.4, 0, 0.2, 1] as const } };
}

function PeekButton({ onClick, label, icon }: { onClick: () => void; label: string; icon: WorldView }) {
  const short = icon === "islands" ? "Islands" : "Lake";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="scene-ctl pointer-events-auto whitespace-nowrap px-3 font-medium transition hover:bg-[#fffaf1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-deep-water"
    >
      <span
        aria-hidden
        className="h-6 w-7 shrink-0 bg-contain bg-center bg-no-repeat"
        style={{ backgroundImage: `url(${(icon === "islands" ? islandsIcon : lakeIcon).src})` }}
      />
      <span className="md:hidden">{short}</span>
      <span className="max-md:hidden">{label}</span>
    </button>
  );
}
