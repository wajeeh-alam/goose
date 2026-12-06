"use client";
/**
 * Sent bottles (spec §2 step 5): a calm countdown and, per route, the path at a glance
 * (You → friend → person) with a short status and progress bar. Status only; no popularity counts.
 * Names are the ones the sender already saw on their own release card, each shown once; an
 * intermediary's own pick stays "someone they know". Withdrawn and expired bottles fold to one line
 * (their chats stay in the inbox).
 */
import { useEffect, useRef, useState } from "react";
import { BottleJourneyGraph } from "@/features/network/BottleJourneyGraph";
import type { Bottle } from "@/shared/contracts";
import { formatRemaining } from "@/server/bottles/expiry";
import type { RouteStatus } from "@/server/delivery/service";
import { EmptyState } from "./EmptyState";

const STATUS_TEXT: Record<Bottle["status"], string> = { draft: "Draft", active: "On the water", expired: "Drifted away", withdrawn: "Withdrawn" };

type Tone = "waiting" | "action" | "done" | "quiet";
/** One route at a glance: the hops (each name once), a short status and how far along it is. */
export type RouteLine = { hops: string[]; status: string; tone: Tone; step: number; steps: number; detail?: string };

export function describeRoute(r: RouteStatus): RouteLine {
  if (r.channel === "in_app") {
    const hops = [r.target ?? "them"];
    const at = (status: string, tone: Tone, step: number): RouteLine => ({ hops, status, tone, step, steps: 3 });
    switch (r.status) {
      case "sent":
        return { ...at("Delivered", "waiting", 0), detail: "It's in their inbox" };
      case "opened":
        return at("Opened", "waiting", 1);
      case "replied":
        return at("Replied", "done", 2);
      case "passed":
        return at("Passed", "quiet", 0);
      default:
        return at("Expired", "quiet", 0);
    }
  }
  const via = r.via ?? "a friend";
  const hops = [via, r.target ?? "someone they know"];
  const at = (status: string, tone: Tone, step: number): RouteLine => ({ hops, status, tone, step, steps: 4 });
  switch (r.status) {
    case "pending_forward":
      return at("Asked to pass on", "action", 0);
    case "link_issued":
      return at("Invite shared", "waiting", 1);
    case "sent":
    case "opened":
      return at("Opened", "waiting", 2);
    case "replied":
      return at("Replied", "done", 3);
    case "declined":
      return at("Not passed on", "quiet", 0);
    case "passed":
      return at("Passed", "quiet", 2);
    default:
      return at("Expired", "quiet", 0);
  }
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
  // Withdrawn and expired bottles can be cleared from the panel. Hidden on this device only; nothing is deleted.
  // The panel only renders in the browser, after the session loads, so reading storage here is safe.
  const [hidden, setHidden] = useState<string[]>(readHidden);
  const remove = (id: string) => {
    const next = [...new Set([...hidden, id])].slice(-HIDDEN_CAP);
    setHidden(next);
    writeHidden(next);
  };
  const shown = bottles.filter((b) => b.status === "active" || !hidden.includes(b.id));

  if (shown.length === 0) return <EmptyState title="No bottles on the water" line="Tell Goose who you'd like to meet. Each message you send waits here until it's answered or drifts away." action="Tell Goose" />;
  return (
    <ul className="space-y-3">
      {shown.map((b) => (
        <li key={b.id} className="paper rounded-2xl p-3 text-sm">
          <p className={b.status === "active" ? "line-clamp-2" : "line-clamp-1 text-ui-muted"}>{b.body}</p>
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
            {(b.status === "withdrawn" || b.status === "expired") && (
              <button type="button" onClick={() => remove(b.id)} className="underline underline-offset-2 hover:text-ui-ink focus-visible:outline-deep-water">
                Remove
              </button>
            )}
          </div>
          {loadRoutes && b.status === "active" && <Routes bottleId={b.id} body={b.body} load={loadRoutes} refreshKey={refreshKey} onOpenConversation={onOpenConversation} />}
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
  return (
    <div className="mt-2.5 border-t border-ui-muted/15 pt-2.5">
      {mapOpen && <JourneyOverlay body={body} routes={routes} onClose={() => setMapOpen(false)} />}
      <ul className="space-y-1.5">
        {routes.map((r) => {
          const line = describeRoute(r);
          return (
            <li key={r.deliveryId} className={`rounded-xl px-2.5 py-2 ${line.tone === "action" ? "bg-sunset-apricot/20 ring-1 ring-sunset-apricot/40" : line.tone === "done" ? "bg-moss-accent/15" : "bg-goose-cream/60"} ${line.tone === "quiet" ? "opacity-60" : ""}`}>
              <div className="flex min-w-0 items-center gap-1.5">
                <Hop name="You" you />
                {line.hops.map((h, i) => (
                  <span key={h} className={`flex items-center gap-1.5 ${i === line.hops.length - 1 ? "min-w-0" : "shrink-0"}`}>
                    <span aria-hidden className="text-ui-muted">→</span>
                    <Hop name={h} />
                  </span>
                ))}
              </div>
              {line.detail && <p className="mt-1 text-xs text-ui-muted">{line.detail}</p>}
              <div className="mt-1.5 flex items-center gap-2">
                {line.tone !== "quiet" && (
                  <ol className="flex flex-1 items-center gap-1" aria-label={`Step ${line.step + 1} of ${line.steps}`}>
                    {Array.from({ length: line.steps }, (_, i) => (
                      <li key={i} className={`h-1 flex-1 rounded-full ${i <= line.step ? (line.tone === "done" ? "bg-moss-accent" : "bg-sunset-apricot") : "bg-ui-muted/20"}`} />
                    ))}
                  </ol>
                )}
                <span className="ml-auto shrink-0 text-xs font-medium text-ui-muted">{line.status}</span>
              </div>
              {r.status === "replied" && r.conversationId && onOpenConversation && (
                <button type="button" onClick={() => onOpenConversation(r.conversationId!)} className="mt-2 paper-btn paper-btn-teal px-3 py-1">
                  Open chat
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <button type="button" onClick={() => setMapOpen(true)} className="mt-2 text-xs text-ui-muted underline underline-offset-2 hover:text-ui-ink focus-visible:outline-deep-water">
        Journey map
      </button>
    </div>
  );
}

/** A person on the route: an initial bubble and their name, shown once. "You" is the bubble alone. */
function Hop({ name, you = false }: { name: string; you?: boolean }) {
  const initial = you ? "You" : name.replace(/^@/, "").charAt(0).toUpperCase() || "?";
  return (
    <span className={`flex items-center gap-1 ${you ? "shrink-0" : "min-w-0"}`} title={name}>
      <span aria-hidden={!you} className={`grid h-5 shrink-0 place-items-center rounded-full text-[10px] font-semibold ${you ? "bg-water-teal px-1.5 text-white" : "w-5 bg-sunset-apricot/60 text-ui-ink"}`}>
        {initial}
      </span>
      {!you && <span className="truncate text-sm font-medium">{name}</span>}
    </span>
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


const HIDDEN_KEY = "goose.sent.hidden";
const HIDDEN_CAP = 200;

function readHidden(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const v = JSON.parse(window.localStorage.getItem(HIDDEN_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function writeHidden(ids: string[]) {
  try {
    window.localStorage.setItem(HIDDEN_KEY, JSON.stringify(ids));
  } catch {
    /* storage may be unavailable */
  }
}
