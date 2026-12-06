"use client";
/**
 * Sent bottles (spec §2 step 5): a calm countdown and, per route, where the goose is and what
 * happens next. Status only; no popularity counts. Names are the ones the sender already saw on
 * their own release card; an intermediary's own pick stays "someone they know".
 */
import { useEffect, useRef, useState } from "react";
import { BottleJourneyGraph } from "@/features/network/BottleJourneyGraph";
import type { Bottle } from "@/shared/contracts";
import { formatRemaining } from "@/server/bottles/expiry";
import type { RouteStatus } from "@/server/delivery/service";
import { EmptyState } from "./EmptyState";

const STATUS_TEXT: Record<Bottle["status"], string> = { draft: "Draft", active: "On the water", expired: "Drifted away", withdrawn: "Withdrawn" };

type Tone = "waiting" | "action" | "done" | "quiet";
type Line = { title: string; detail: string; tone: Tone; step: number };

/** The four stages a route moves through, for the little progress dots. */
const STEPS_IN_APP = ["Delivered", "Opened", "Replied"];
const STEPS_FORWARDED = ["Asked a friend", "Invitation shared", "Opened", "Replied"];

export function describeRoute(r: RouteStatus): Line {
  const via = r.via ?? "a friend";
  const who = r.target ?? (r.channel === "forwarded" ? `someone ${via} knows` : "them");
  if (r.channel === "in_app") {
    switch (r.status) {
      case "sent":
        return { title: `Delivered to ${who} in Goose`, detail: "It's in their inbox. Nothing for you to do: Goose flies back when they reply.", tone: "waiting", step: 0 };
      case "opened":
        return { title: `${cap(who)} opened it`, detail: "Waiting for their reply.", tone: "waiting", step: 1 };
      case "replied":
        return { title: `${cap(who)} replied`, detail: "Your chat is open.", tone: "done", step: 2 };
      case "passed":
        return { title: `${cap(who)} passed this time`, detail: "No reason is shared, and that's fine.", tone: "quiet", step: 0 };
      default:
        return { title: "Expired", detail: "The message drifted away before a reply.", tone: "quiet", step: 0 };
    }
  }
  switch (r.status) {
    case "pending_forward":
      return {
        title: `Waiting for ${via} to pass it on${r.target ? ` to ${r.target}` : ""}`,
        detail: `${via} has a request in their Goose inbox. They confirm they know them, then share a private invitation. You don't need to do anything.`,
        tone: "action",
        step: 0,
      };
    case "link_issued":
      return { title: `${via} made an invitation for ${who}`, detail: `${via} shares it in their own DM. Waiting for it to be opened.`, tone: "waiting", step: 1 };
    case "sent":
    case "opened":
      return { title: `${cap(who)} opened the invitation`, detail: "Waiting for their reply.", tone: "waiting", step: 2 };
    case "replied":
      return { title: `${cap(who)} replied`, detail: "Your chat is open.", tone: "done", step: 3 };
    case "declined":
      return { title: `${via} didn't pass it on`, detail: "No reason is shared, and that's fine.", tone: "quiet", step: 0 };
    case "passed":
      return { title: `${cap(who)} passed this time`, detail: "No reason is shared, and that's fine.", tone: "quiet", step: 2 };
    default:
      return { title: "Expired", detail: "The message drifted away before a reply.", tone: "quiet", step: 0 };
  }
}

/** One line on what happens next for the whole bottle. */
export function nextStep(routes: RouteStatus[]): string | null {
  if (!routes.length) return null;
  if (routes.some((r) => r.status === "replied")) return "A reply came back. Open the chat below.";
  const waitingOn = [...new Set(routes.filter((r) => r.status === "pending_forward").map((r) => r.via ?? "a friend"))];
  if (waitingOn.length) return `Next: ${list(waitingOn)} ${waitingOn.length === 1 ? "passes" : "pass"} it on. Goose comes back when someone replies.`;
  if (routes.some((r) => r.status === "link_issued")) return "Next: the invitation gets opened. Goose comes back when someone replies.";
  if (routes.some((r) => r.status === "sent" || r.status === "opened")) return "Delivered. Goose comes back when someone replies.";
  return "No open routes left on this one.";
}

export function SentPanel({
  bottles,
  now,
  onWithdraw,
  loadRoutes,
  refreshKey = 0,
  onOpenConversation,
}: {
  bottles: Bottle[];
  now: () => Date;
  onWithdraw?: (id: string) => void;
  /** Per-route status for one bottle (J2's GET /api/deliveries?bottleId=). Omit to show status only. */
  loadRoutes?: (bottleId: string) => Promise<RouteStatus[]>;
  /** Bump to refetch routes (live events). */
  refreshKey?: number;
  onOpenConversation?: (conversationId: string) => void;
}) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  if (bottles.length === 0) return <EmptyState title="No bottles on the water" line="Tell Goose who you'd like to meet. Each message you send waits here until it's answered or drifts away." action="Tell Goose" />;
  return (
    <ul className="space-y-3">
      {bottles.map((b) => (
        <li key={b.id} className="paper rounded-2xl p-3 text-sm">
          <p className="line-clamp-2">{b.body}</p>
          <div className="mt-1.5 flex items-center justify-between text-xs text-ui-muted">
            <span>
              {STATUS_TEXT[b.status]}
              {b.status === "active" && b.expiresAt && ` · ${formatRemaining(b.expiresAt, now())}`}
            </span>
            {b.status === "active" && onWithdraw && (
              <button type="button" onClick={() => onWithdraw(b.id)} className="rounded px-1.5 py-0.5 hover:bg-ui-background hover:text-ui-ink">
                Withdraw
              </button>
            )}
          </div>
          {loadRoutes && <Routes bottleId={b.id} body={b.body} load={loadRoutes} refreshKey={refreshKey} onOpenConversation={onOpenConversation} />}
        </li>
      ))}
    </ul>
  );
}

function Routes({ bottleId, body, load, refreshKey, onOpenConversation }: { bottleId: string; body: string; load: (id: string) => Promise<RouteStatus[]>; refreshKey: number; onOpenConversation?: (id: string) => void }) {
  const [routes, setRoutes] = useState<RouteStatus[] | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  useEffect(() => {
    let live = true;
    load(bottleId)
      .then((r) => live && setRoutes(r))
      .catch(() => live && setRoutes([]));
    return () => {
      live = false;
    };
  }, [bottleId, load, refreshKey]);
  if (!routes) return <p className="mt-2 text-xs text-ui-muted">Checking where your goose went…</p>;
  if (!routes.length) return null;
  const next = nextStep(routes);
  return (
    <div className="mt-2.5 border-t border-ui-muted/15 pt-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-ui-muted">Where your goose went</p>
        <button type="button" onClick={() => setMapOpen(true)} className="text-xs text-ui-muted underline underline-offset-2 hover:text-ui-ink focus-visible:outline-deep-water">
          Journey map
        </button>
      </div>
      {mapOpen && <JourneyOverlay body={body} routes={routes} onClose={() => setMapOpen(false)} />}
      {next && <p className="mt-1 text-sm font-medium text-ui-ink">{next}</p>}
      <ul className="mt-2 space-y-2">
        {routes.map((r) => {
          const line = describeRoute(r);
          const steps = r.channel === "in_app" ? STEPS_IN_APP : STEPS_FORWARDED;
          return (
            <li key={r.deliveryId} className={`rounded-xl px-3 py-2 ${line.tone === "action" ? "bg-sunset-apricot/20 ring-1 ring-sunset-apricot/40" : line.tone === "done" ? "bg-moss-accent/15" : "bg-goose-cream/60"} ${line.tone === "quiet" ? "opacity-70" : ""}`}>
              <div className="flex items-start gap-2">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium leading-snug">{line.title}</span>
                  <span className="mt-0.5 block text-xs leading-snug text-ui-muted">{line.detail}</span>
                </span>
                <span className="shrink-0 paper-chip px-2 py-0.5 text-[10px] font-medium text-ui-muted">{r.channel === "in_app" ? "In Goose" : "Via a friend"}</span>
              </div>
              {line.tone !== "quiet" && (
                <ol className="mt-1.5 flex items-center gap-1" aria-label={`Step ${line.step + 1} of ${steps.length}: ${steps[line.step]}`}>
                  {steps.map((s, i) => (
                    <li key={s} title={s} className={`h-1 flex-1 rounded-full ${i <= line.step ? (line.tone === "done" ? "bg-moss-accent" : "bg-sunset-apricot") : "bg-ui-muted/20"}`} />
                  ))}
                </ol>
              )}
              {r.status === "replied" && r.conversationId && onOpenConversation && (
                <button type="button" onClick={() => onOpenConversation(r.conversationId!)} className="mt-2 paper-btn paper-btn-teal px-3 py-1">
                  Open chat
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The journey map floats over the lake, like the release card. Esc or Close returns to the panel. */
function JourneyOverlay({ body, routes, onClose }: { body: string; routes: RouteStatus[]; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="journey-title" className="fixed inset-x-3 top-16 z-50 mx-auto max-w-2xl paper rounded-3xl p-4 text-ui-ink sm:top-20">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="journey-title" className="font-display text-xl">Your goose&apos;s journey</h2>
          <p className="line-clamp-1 text-xs text-ui-muted">&ldquo;{body}&rdquo;</p>
        </div>
        <button ref={closeRef} type="button" onClick={onClose} className="paper-btn paper-btn-cream px-3 py-1 text-sm">
          Close
        </button>
      </div>
      <div className="mt-2">
        <BottleJourneyGraph routes={routes} />
      </div>
      <p className="mt-1 text-xs text-ui-muted">Only the real hops: you, the friend each route goes through, and the people your goose was sent to. People research looked at but didn&apos;t keep are never shown.</p>
    </div>
  );
}

const cap = (s: string) => (s.startsWith("@") ? s : s.charAt(0).toUpperCase() + s.slice(1));
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
