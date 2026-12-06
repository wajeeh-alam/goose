"use client";
import { useEffect, useRef, useState } from "react";
import type { ChatLine } from "@/server/goose-chat/schema";
import type { ComposePhase } from "./flow";
import { useAutoGrow } from "./useAutoGrow";
import { useSpeechInput } from "./useSpeechInput";

type Props = {
  phase: ComposePhase;
  transcript: ChatLine[];
  options: string[];
  error: string | null;
  onSay: (text: string) => void;
  /** Called on focus/typing so the scene can play `listening`. */
  onListening?: (listening: boolean) => void;
};

const PLACEHOLDER: Partial<Record<ComposePhase, string>> = {
  idle: "Find me a short-form content creator…",
  clarifying: "Or answer in your own words…",
  thinking: "Goose is thinking…",
  searching: "Goose is asking around your friends' islands…",
};

/** Bottom-center composer with a compact translucent transcript (spec §3). */
export function Composer({ phase, transcript, options, error, onSay, onListening }: Props) {
  const [text, setText] = useState("");
  const listRef = useRef<HTMLOListElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // One line when short; grows to about five lines, then scrolls.
  useAutoGrow(inputRef, text, 132);
  const voice = useSpeechInput(setText);
  const busy = phase === "thinking" || phase === "searching" || phase === "releasing";
  const hidden = phase === "review" || phase === "releasing" || phase === "released";

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [transcript.length]);

  function submit(value: string) {
    if (!value.trim() || busy) return;
    if (voice.listening) voice.stop();
    onSay(value);
    setText("");
  }

  // While Goose is out searching, only its latest line stays up so the islands can be seen.
  const recent = transcript.slice(phase === "searching" ? -1 : -4);

  return (
    <div className="pointer-events-auto mx-auto flex w-full max-w-2xl flex-col gap-2">
      {recent.length > 0 && !hidden && (
        <ol ref={listRef} aria-label="Conversation with Goose" aria-live="polite" className="flex max-h-48 flex-col gap-1.5 overflow-y-auto px-1">
          {recent.map((l, i) => (
            <li
              key={transcript.length - recent.length + i}
              className={`paper-flat max-w-[85%] rounded-2xl px-3.5 py-2 text-sm text-ui-ink ${
                l.role === "user" ? "self-end !bg-[#f6dccd]" : "self-start"
              }`}
            >
              {l.role === "goose" && <span className="sr-only">Goose: </span>}
              {l.text}
            </li>
          ))}
        </ol>
      )}

      {phase === "clarifying" && options.length > 0 && (
        <div className="flex flex-wrap justify-center gap-2" role="group" aria-label="Suggested answers">
          {options.map((o) => (
            <button
              key={o}
              type="button"
              onClick={() => submit(o)}
              className="paper-btn paper-btn-cream px-3.5 py-1 text-sm focus-visible:outline-2 focus-visible:outline-deep-water"
            >
              {o}
            </button>
          ))}
        </div>
      )}

      {voice.error && !hidden && (
        <p role="status" className="text-center text-xs text-ui-muted">
          {voice.error}
        </p>
      )}

      {error && !hidden && (
        <p role="alert" className="text-center text-sm text-ui-ink">
          {error}
        </p>
      )}

      {!hidden && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit(text);
          }}
          className="paper flex items-end gap-2 rounded-[1.75rem] py-2 pl-6 pr-2"
        >
          <label htmlFor="goose-composer" className="sr-only">
            Message to Goose
          </label>
          <textarea
            ref={inputRef}
            id="goose-composer"
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends, Shift+Enter adds a line; never mid-composition (IME).
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit(text);
              }
            }}
            onFocus={() => onListening?.(true)}
            onBlur={() => onListening?.(false)}
            disabled={busy}
            maxLength={2000}
            autoComplete="off"
            placeholder={PLACEHOLDER[phase] ?? PLACEHOLDER.idle}
            className="min-w-0 flex-1 resize-none self-center bg-transparent py-1.5 text-[17px] leading-snug text-ui-ink placeholder:text-ui-muted focus:outline-none disabled:opacity-70"
          />
          {voice.supported && (
            <button
              type="button"
              onClick={() => {
                if (voice.listening) voice.stop();
                else {
                  onListening?.(true);
                  voice.start(text);
                }
              }}
              disabled={busy}
              aria-pressed={voice.listening}
              aria-label={voice.listening ? "Stop listening" : "Speak to Goose"}
              title={voice.listening ? "Stop listening" : "Speak to Goose"}
              className={`grid size-8 shrink-0 place-items-center rounded-full transition disabled:opacity-40 ${
                voice.listening ? "animate-pulse bg-sunset-apricot text-ui-ink" : "text-ui-muted hover:bg-ui-background hover:text-ui-ink"
              }`}
            >
              <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                <rect x="9" y="3" width="6" height="11" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
              </svg>
            </button>
          )}
          <button
            type="submit"
            disabled={busy || !text.trim()}
            aria-label={busy ? "Goose is busy" : "Tell Goose"}
            title="Tell Goose"
            className="paper-btn paper-btn-teal size-11 shrink-0"
          >
            {busy ? (
              <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden />
            ) : (
              <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" />
              </svg>
            )}
          </button>
        </form>
      )}
    </div>
  );
}
