"use client";
import { GooseAvatar } from "@/features/world/GooseAvatar";
import { useRef, useState } from "react";
import type { Candidate } from "@/shared/contracts";
import type { ExpiryChoice } from "@/server/bottles/expiry";
import { summarizeReach } from "@/server/bottles/preview";
import { ExpiryPicker } from "./ExpiryPicker";
import { MAX_RECIPIENTS, type ComposeAction, type ComposeState } from "./flow";
import { MatchResearchPanel } from "@/features/world/islands/MatchResearchPanel";
import { routeLine, whyBullets } from "./matchCopy";
import { useAutoGrow } from "./useAutoGrow";

/** The message grows to show all of it, up to 40% of the screen; the card scrolls beyond that. */
const bodyMaxPx = () => Math.max(120, Math.round(window.innerHeight * 0.4));

function InkIcon({ kind }: { kind: "people" | "clock" }) {
  return (
    <svg viewBox="0 0 20 20" className="size-4 shrink-0 text-deep-water" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {kind === "people" ? (
        <>
          <circle cx="7.5" cy="7" r="2.6" />
          <path d="M2.8 16c.6-2.6 2.4-4 4.7-4s4.1 1.4 4.7 4" />
          <circle cx="13.6" cy="7.6" r="2.1" />
          <path d="M13.2 11.6c2 0 3.4 1.2 4 3.6" />
        </>
      ) : (
        <>
          <circle cx="10" cy="10.5" r="6.5" />
          <path d="M10 6.8v3.9l2.6 1.6M8.2 2.6h3.6" />
        </>
      )}
    </svg>
  );
}

type Props = {
  state: ComposeState;
  dispatch: (a: ComposeAction) => void;
  onRelease: () => void;
  blocker: string | null;
  /** Offer "Research this match" under each person's "Why?" (needs the real discovery API). */
  research?: boolean;
};

function expiryText(e: ExpiryChoice) {
  if (e.kind === "custom") return `Expires ${new Date(e.at).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}`;
  return `Expires in ${e.hours} ${e.hours === 1 ? "hour" : "hours"}`;
}

/**
 * "Your message is ready" (spec §2 step 4): the exact message, who it reaches, when it expires,
 * one button. The sender approves all four before anything leaves.
 */
export function ReleaseCard({ state, dispatch, onRelease, blocker, research = false }: Props) {
  const [editExpiry, setEditExpiry] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(bodyRef, state.body, bodyMaxPx);
  const { result } = state;
  if (!result) return null;
  const releasing = state.phase === "releasing";
  const isFixture = result.source === "fixture" || result.limitations.some((l) => /fixture/i.test(l));
  const empty = result.candidates.length === 0;
  const reach = summarizeReach(result.candidates, state.selected);
  const notes = result.limitations.filter((l) => !/fixture/i.test(l));

  return (
    <section
      aria-label="Your message is ready"
      className="pointer-events-auto mx-auto flex max-h-[60dvh] w-full max-w-md flex-col overflow-hidden paper rounded-[1.75rem] md:max-h-[calc(100dvh-5rem)] text-ui-ink"
    >
      {/* On phones the card is capped so the islands stay in view; the details scroll, the button doesn't. */}
      <div className="min-h-0 overflow-y-auto px-5 pt-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-xl">{empty ? "No one to carry this to yet" : "Your message is ready"}</h2>
          {isFixture && <span className="rounded-full bg-lavender-haze/40 px-2 py-0.5 text-[10px] text-ui-ink">demo data</span>}
        </div>

        {empty ? (
          <p className="mt-2 text-sm text-ui-muted">
            Goose couldn&apos;t find anyone for this. Try other words, or ask a friend to pass it on.
          </p>
        ) : (
          <>
            <label className="mt-3 block">
              <span className="sr-only">Message</span>
              <textarea
                ref={bodyRef}
                value={state.body}
                onChange={(e) => dispatch({ type: "edit_body", body: e.target.value })}
                rows={3}
                maxLength={2000}
                disabled={releasing}
                className="paper-field w-full resize-none rounded-2xl px-3.5 py-2.5 text-[15px] leading-snug focus:outline-2 focus:outline-deep-water/50"
              />
            </label>

            <fieldset className="mt-2 min-w-0">
              <legend className="sr-only">Who Goose carries it to</legend>
              <ul className="space-y-1.5">
                {result.candidates.map((c) => (
                  <MatchRow
                    key={c.candidateRowId}
                    c={c}
                    checked={state.selected.includes(c.candidateRowId)}
                    full={!state.selected.includes(c.candidateRowId) && state.selected.length >= MAX_RECIPIENTS}
                    disabled={releasing}
                    open={open === c.candidateRowId}
                    onOpen={() => setOpen((o) => (o === c.candidateRowId ? null : c.candidateRowId))}
                    onToggle={() => dispatch({ type: "toggle_candidate", id: c.candidateRowId })}
                    research={research && result.runId ? { runId: result.runId, goal: state.goal?.goal ?? null } : null}
                    onUseOpener={releasing ? undefined : (body) => dispatch({ type: "edit_body", body })}
                  />
                ))}
              </ul>
            </fieldset>

            <div className="mt-3 space-y-1 text-sm">
              <p className="flex items-center gap-2">
                <InkIcon kind="people" />
                {reach.selected === 0
                  ? "No one picked yet"
                  : `${reach.selected} ${reach.selected === 1 ? "person" : "people"} · through ${reach.intermediaries} ${reach.intermediaries === 1 ? "friend" : "friends"}`}
              </p>
              <p className="flex items-center gap-2">
                <InkIcon kind="clock" />
                {expiryText(state.expiry)}
                <button type="button" onClick={() => setEditExpiry((v) => !v)} disabled={releasing} className="text-xs text-deep-water underline-offset-2 hover:underline">
                  {editExpiry ? "done" : "change"}
                </button>
              </p>
              {editExpiry && <ExpiryPicker value={state.expiry} onChange={(expiry) => dispatch({ type: "set_expiry", expiry })} />}
              {notes.length > 0 && <p className="text-xs text-ui-muted">{notes[0]}</p>}
            </div>
          </>
        )}
      </div>

      <div className="mt-3 flex shrink-0 flex-col gap-1.5 px-5 pb-4">
        {!empty && (
          <button
            type="button"
            onClick={onRelease}
            disabled={!!blocker || releasing}
            title={blocker ?? undefined}
            className="paper-btn w-full py-3 text-base"
          >
            {releasing ? "Goose is taking off…" : "Release Goose"}
          </button>
        )}
        {blocker && !releasing && !empty && <p className="text-center text-xs text-ui-muted">{blocker}</p>}
        <button type="button" onClick={() => dispatch({ type: "back_to_chat" })} disabled={releasing} className="mx-auto rounded-full px-3 py-1 text-sm text-ui-muted hover:text-ui-ink">
          {empty ? "Try other words" : "Back"}
        </button>
        {state.error && (
          <p role="alert" className="text-center text-sm text-ui-ink">
            {state.error}
          </p>
        )}
      </div>
    </section>
  );
}

/** One person Goose found: name, how they connect, and (tap) why Goose kept them. No scores. */
function MatchRow({ c, checked, full, disabled, open, onOpen, onToggle, research, onUseOpener }: { c: Candidate; checked: boolean; full: boolean; disabled: boolean; open: boolean; onOpen: () => void; onToggle: () => void; research: { runId: string; goal: string | null } | null; onUseOpener?: (body: string) => void }) {
  const noEvidence = c.evidence.length === 0;
  return (
    <li className={`rounded-2xl border px-3 py-2 transition ${checked ? "border-transparent paper-flat" : "border-[var(--paper-edge)] bg-transparent"} ${full || noEvidence ? "opacity-55" : ""}`}>
      <div className="flex items-center gap-2.5">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled || full || noEvidence}
          onChange={onToggle}
          aria-label={`Send to ${c.displayLabel}`}
          className="size-4 shrink-0 accent-deep-water"
        />
        <GooseAvatar name={c.displayLabel} className="size-9" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{c.displayLabel}</span>
          <span className="block truncate text-xs text-ui-muted">{noEvidence ? "Not enough to go on yet" : routeLine(c)}</span>
        </span>
        {!noEvidence && (
          <button type="button" onClick={onOpen} aria-expanded={open} className="shrink-0 rounded-full px-2 py-0.5 text-xs text-deep-water underline underline-offset-2 hover:bg-white">
            {open ? "Hide" : "Why?"}
          </button>
        )}
      </div>
      {open && (
        <div className="mt-2 pl-[3.25rem]">
          <p className="text-[11px] font-medium uppercase tracking-wide text-ui-muted">Why Goose found them</p>
          <ul className="mt-1 space-y-0.5 text-xs">
            {whyBullets(c).map((b) => (
              <li key={b} className="flex gap-1.5">
                <span aria-hidden className="text-[#4f8a57]">✓</span>
                {b}
              </li>
            ))}
          </ul>
          {research && <MatchResearchPanel runId={research.runId} candidateRowId={c.candidateRowId} goal={research.goal} onUseOpener={onUseOpener} />}
        </div>
      )}
    </li>
  );
}
