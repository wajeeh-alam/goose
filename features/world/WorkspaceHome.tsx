"use client";
/**
 * The real app at `/`: J1 account gate → workspace shell with the lake (W1/W2), J2 inbox and chat,
 * J1 friends and profile. Everything goes over HTTP to the real routes; nothing here is a fixture.
 * In dev the backend runs on in-memory storage and labeled fixture discovery (see server/bottles/runtime.ts).
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Bottle } from "@/shared/contracts";
import type { RouteStatus } from "@/server/delivery/service";
import type { ConversationSummary } from "@/server/messaging/service";
import { createHttpComposeAdapter } from "@/features/compose/adapter";
import { FriendsPanel } from "@/features/friends/FriendsPanel";
import { Inbox } from "@/features/inbox/Inbox";
import { useGooseEvents } from "@/features/inbox/useGooseEvents";
import { api, getSession, type SessionInfo } from "@/features/onboarding/api";
import { LoginScreen, SignOutLink } from "@/features/onboarding/LoginScreen";
import { ProfileForm } from "@/features/onboarding/ProfileForm";
import { AudioProvider } from "@/lib/audio/react";
import { ensureDevDemoSession } from "./devSession";
import { GooseWorld } from "./GooseWorld";
import type { RevealData } from "./ReplyReveal";
import { SentPanel } from "./SentPanel";
import { createSseEventStream } from "./sseEventStream";
import { WorkspaceShell, type PanelId } from "./WorkspaceShell";

/** Dev-only identities from the labeled fixture graph, so two browsers can play sender and recipient. */
const DEV_IDENTITIES = [
  { id: "demo_sender", label: "Wajeeh Alam (sender)" },
  { id: "demo_target_3", label: "Omar K" },
  { id: "demo_target_2", label: "Priya S" },
  { id: "demo_friend_a", label: "James Hong (friend)" },
  { id: "demo_friend_b", label: "Jay Chopra (friend)" },
  { id: "demo_friend_c", label: "Sunny Wu (friend)" },
  { id: "demo_friend_d", label: "Lucas Vu (friend)" },
  { id: "demo_friend_e", label: "Fiona (friend)" },
  { id: "demo_real_angela", label: "Angela" },
  { id: "demo_real_ricky", label: "Ricky Patel" },
  { id: "demo_p_aisha", label: "Aisha B" },
  { id: "demo_p_marcus", label: "Marcus J" },
  { id: "demo_p_ethan", label: "Ethan W" },
];

export function WorkspaceHome() {
  const [backend, setBackend] = useState<SessionInfo | "checking" | "down">("checking");
  useEffect(() => {
    ensureDevDemoSession()
      .then(getSession)
      .then(setBackend)
      .catch(() => setBackend("down"));
  }, []);
  const reload = useCallback(() => {
    getSession().then(setBackend).catch(() => setBackend("down"));
  }, []);

  if (backend === "checking") return <Centered><p className="text-sm text-ui-muted">Waking the goose…</p></Centered>;
  if (backend === "down")
    return (
      <Centered>
        <h1 className="font-display text-4xl">Goose</h1>
        <p className="mt-2 text-sm text-ui-muted">Good people are closer than you think.</p>
        <p className="mt-4 text-sm">Goose isn&apos;t connected to its database yet. Check back soon.</p>
      </Centered>
    );

  return (
    <AudioProvider>
      {backend.actor?.kind === "profile" ? (
        <FullScreen><Workspace session={backend} /></FullScreen>
      ) : (
        <LoginScreen session={backend} onSignedIn={reload} />
      )}
    </AudioProvider>
  );
}

/** The workspace fills the screen. */
function FullScreen({ children }: { children: React.ReactNode }) {
  return <div className="fixed inset-0 z-0">{children}</div>;
}

function Centered({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6">{children}</main>;
}

function Workspace({ session }: { session: SessionInfo }) {
  const actor = session.actor as { kind: "profile"; profileId: string };
  // Real discovery (L1 local search, L2 swarm fallback) in dev and production alike.
  const adapter = useMemo(() => createHttpComposeAdapter({ discovery: "api" }), []);
  const stream = useMemo(() => createSseEventStream(), []);
  const [panel, setPanel] = useState<PanelId>("home");
  const [sent, setSent] = useState<Bottle[]>([]);
  const [newReply, setNewReply] = useState(false);
  const [friendsKey, setFriendsKey] = useState(0);
  const [routesKey, setRoutesKey] = useState(0);
  // A conversation to open straight away (from the goose's envelope or a "replied" route).
  const [openChat, setOpenChat] = useState<{ id: string; n: number } | null>(null);
  const showChat = useCallback((id: string) => {
    setNewReply(false);
    setOpenChat((c) => ({ id, n: (c?.n ?? 0) + 1 }));
    setPanel("inbox");
  }, []);
  const loadReveal = useCallback(async (conversationId: string): Promise<RevealData> => {
    const { conversations } = await api<{ conversations: ConversationSummary[] }>("/api/conversations");
    const c = conversations.find((x) => x.id === conversationId);
    if (!c) throw new Error("conversation not found");
    const routes = await api<{ routes: RouteStatus[] }>(`/api/deliveries?bottleId=${encodeURIComponent(c.bottleId)}`).then((r) => r.routes).catch(() => [] as RouteStatus[]);
    const route = routes.find((r) => r.conversationId === conversationId);
    const fromThem = c.lastMessage && c.lastMessage.sender.id !== c.mine.id ? c.lastMessage.body : null;
    return { name: route?.target ?? c.title, reply: fromThem ?? c.lastMessage?.body ?? "", bottleBody: c.bottleBody, via: route?.via ?? null };
  }, []);
  const loadRoutes = useCallback((bottleId: string) => api<{ routes: RouteStatus[] }>(`/api/deliveries?bottleId=${encodeURIComponent(bottleId)}`).then((r) => r.routes), []);

  const refreshSent = useCallback(() => {
    api<{ bottles: Bottle[] }>("/api/bottles").then((r) => setSent(r.bottles)).catch(() => {});
  }, []);
  useEffect(refreshSent, [refreshSent]);

  // Keep the side panels fresh from the same scoped stream the goose uses.
  useGooseEvents((e) => {
    if (!e || e.type.startsWith("bottle.")) refreshSent();
    // Route steps move on delivery, forward and reply events (and on the polling backstop).
    if (!e || /^(delivery|forward|reply)\./.test(e.type)) setRoutesKey((k) => k + 1);
    if (e?.type === "reply.received" && Date.parse(e.createdAt) > Date.now() - 15_000) setNewReply(true);
    if (e?.type.startsWith("friendship.")) setFriendsKey((k) => k + 1);
  });

  const withdraw = async (id: string) => {
    await api(`/api/bottles/${encodeURIComponent(id)}/withdraw`, { method: "POST", body: {} }).catch(() => {});
    refreshSent();
  };

  const devSwitcher = session.devMode ? (
    <label className="scene-ctl pl-3 pr-2">
      <span className="scene-ctl-label">Dev</span>
      <span className="scene-ctl-rule" aria-hidden />
      <select
        value={actor.profileId}
        onChange={async (e) => {
          await api("/api/auth/dev-login", { method: "POST", body: { profileId: e.target.value } }).catch(() => {});
          window.location.reload();
        }}
        className="bg-transparent"
        aria-label="Act as fixture identity"
      >
        {!DEV_IDENTITIES.some((d) => d.id === actor.profileId) && <option value={actor.profileId}>{session.profile?.displayName ?? "Me"}</option>}
        {DEV_IDENTITIES.map((d) => (
          <option key={d.id} value={d.id}>
            {d.label}
          </option>
        ))}
      </select>
    </label>
  ) : null;

  return (
    <WorkspaceShell
      active={panel}
      onActiveChange={(p) => {
        setPanel(p);
        if (p === "inbox") setNewReply(false);
      }}
      attention={{ inbox: newReply }}
      panels={{
        inbox: <Inbox session={session} openRequest={openChat} />,
        network: <FriendsPanel refreshKey={friendsKey} />,
        sent: <SentPanel bottles={sent} now={() => new Date()} onWithdraw={withdraw} loadRoutes={loadRoutes} refreshKey={routesKey} onOpenConversation={showChat} />,
        me: (
          <>
            <ProfileForm initial={session.profile as never} submitLabel="Save" />
            <div className="mt-6 border-t border-ui-muted/20 pt-3">
              <SignOutLink />
            </div>
          </>
        ),
      }}
    >
      <GooseWorld
        stream={stream}
        actor={actor}
        adapter={adapter}
        onReleased={() => {
          refreshSent();
          // The next step is the first thing the sender sees: where the goose went and who acts next.
          setPanel("sent");
        }}
        onOpenConversation={showChat}
        loadReveal={loadReveal}
        research
        corner={devSwitcher}
        onOpenFriends={() => setPanel("network")}
      />
    </WorkspaceShell>
  );
}
