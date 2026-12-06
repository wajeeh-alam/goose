/**
 * MessagingService (J2): persistent one-to-one chat that starts with a first reply (spec §6).
 *
 * - Membership is checked on every read and write. A profile that a guest upgraded to
 *   is a member of that guest's conversations.
 * - Bottle expiry never closes an existing conversation.
 * - Sends are idempotent per (conversation, client_nonce).
 * - Blocking (or closing a conversation with a guest) stops new messages both ways.
 * - Text is plain: control characters stripped, never rendered as HTML.
 */
import type { Actor, Conversation, Message, MessagingService, Participant } from "@/shared/contracts";
import { fail } from "@/server/auth/errors";
import type { Publish } from "@/server/auth/event-bus";
import type { GuestSessionRepo } from "@/server/auth/guest";
import type { FriendshipService } from "@/server/profiles/friendship-service";
import type { BlockRepo, ProfileRepo, ReportRepo } from "@/server/profiles/repo";
import { identitiesOf, scopeOf } from "@/server/delivery/identity";
import { cleanText } from "@/server/delivery/invite-copy";
import type { BottleReader, DeliveryStore } from "@/server/delivery/store";

export type MessagingDeps = {
  store: DeliveryStore;
  bottles: BottleReader;
  profiles: ProfileRepo;
  blocks: BlockRepo;
  reports: ReportRepo;
  guests: GuestSessionRepo;
  friendships: FriendshipService;
  publish: Publish;
  now?: () => Date;
  newId?: () => string;
};

export type ConversationSummary = Conversation & {
  unread: number;
  lastMessage: Message | null;
  /** How the other person is shown to me. */
  title: string;
  /** The other person's profile id, when they have one (for "connect"). */
  otherProfileId: string | null;
  /** Already friends with them (accepted), so there's nothing to connect. */
  connected: boolean;
  /** The bottle message that started it. */
  bottleBody: string | null;
  closed: boolean;
  mine: Participant;
};

export class RealMessagingService implements MessagingService {
  private now: () => Date;
  private newId: () => string;
  constructor(private deps: MessagingDeps) {
    this.now = deps.now ?? (() => new Date());
    this.newId = deps.newId ?? (() => crypto.randomUUID());
  }

  /** Returns my side of the conversation, or throws not_found if I'm not in it. */
  private async member(actor: Actor, conversationId: string): Promise<{ c: Conversation; me: Participant; other: Participant }> {
    const c = await this.deps.store.getConversation(conversationId);
    const ids = await identitiesOf(actor, this.deps.guests);
    if (!c) return fail("not_found", "conversation not found");
    if (ids.includes(c.participantA.id)) return { c, me: c.participantA, other: c.participantB };
    if (ids.includes(c.participantB.id)) return { c, me: c.participantB, other: c.participantA };
    return fail("not_found", "conversation not found");
  }

  private async profileIdOf(p: Participant): Promise<string | null> {
    if (p.kind === "profile") return p.id;
    return (await this.deps.guests.get(p.id))?.upgradedProfileId ?? null;
  }

  private async connected(me: Participant, other: Participant): Promise<boolean> {
    const [a, b] = [await this.profileIdOf(me), await this.profileIdOf(other)];
    return !!a && !!b && (await this.deps.friendships.areFriends(a, b));
  }

  private async blocked(c: Conversation): Promise<boolean> {
    if (await this.deps.store.closedBy(c.id)) return true;
    const [a, b] = [await this.profileIdOf(c.participantA), await this.profileIdOf(c.participantB)];
    return !!a && !!b && (await this.deps.blocks.isBlockedEitherWay(a, b));
  }

  private async titleFor(c: Conversation, other: Participant, isSenderSide: boolean): Promise<string> {
    const pid = await this.profileIdOf(other);
    const p = pid ? await this.deps.profiles.get(pid) : null;
    if (p) return p.displayName;
    if (!isSenderSide) return "Someone in your extended circle";
    return (await this.labelSenderSaw(c.deliveryId)) ?? "Someone your goose reached";
  }

  /**
   * The name the sender already saw for this person when releasing (their public @handle),
   * the same label as the Sent panel's route target. Someone the intermediary picked on their own
   * was never shown to the sender, so they stay anonymous.
   */
  private async labelSenderSaw(deliveryId: string): Promise<string | null> {
    const d = await this.deps.store.getDelivery(deliveryId);
    if (!d?.candidateRowId || !d.forwardRequestId) return null;
    const fr = await this.deps.store.getForwardRequest(d.forwardRequestId);
    return fr?.suggestions.find((s) => s.candidateRowId === d.candidateRowId)?.label ?? null;
  }

  async listConversations(actor: Actor): Promise<ConversationSummary[]> {
    const ids = await identitiesOf(actor, this.deps.guests);
    const out: ConversationSummary[] = [];
    for (const c of await this.deps.store.listConversationsFor(ids)) {
      const iAmA = ids.includes(c.participantA.id);
      const me = iAmA ? c.participantA : c.participantB;
      const other = iAmA ? c.participantB : c.participantA;
      const msgs = await this.deps.store.listMessages(c.id);
      const lastRead = await this.deps.store.getLastRead(c.id, me.id);
      out.push({
        ...c,
        mine: me,
        unread: msgs.filter((m) => m.sender.id !== me.id && (!lastRead || m.createdAt > lastRead)).length,
        lastMessage: msgs.at(-1) ?? null,
        title: await this.titleFor(c, other, iAmA),
        otherProfileId: await this.profileIdOf(other),
        connected: await this.connected(me, other),
        bottleBody: (await this.deps.bottles.get(c.bottleId))?.body ?? null,
        closed: await this.blocked(c),
      });
    }
    return out.sort((x, y) => (y.lastMessage?.createdAt ?? y.createdAt).localeCompare(x.lastMessage?.createdAt ?? x.createdAt));
  }

  async listMessages(actor: Actor, conversationId: string): Promise<Message[]> {
    await this.member(actor, conversationId);
    return this.deps.store.listMessages(conversationId);
  }

  async markRead(actor: Actor, conversationId: string): Promise<void> {
    const { me } = await this.member(actor, conversationId);
    await this.deps.store.setLastRead(conversationId, me.id, this.now().toISOString());
  }

  async send(actor: Actor, conversationId: string, body: string, clientNonce: string): Promise<Message> {
    const { c, me, other } = await this.member(actor, conversationId);
    const text = cleanText(body, 4000);
    if (!text) fail("invalid", "write a message first");
    if (!clientNonce || clientNonce.length > 100) fail("invalid", "missing client nonce");
    const prior = (await this.deps.store.listMessages(c.id)).find((m) => m.clientNonce === clientNonce);
    if (prior) return prior;
    if (await this.blocked(c)) fail("forbidden", "this conversation is closed");
    const { message, created } = await this.deps.store.insertMessageIfAbsent({
      id: this.newId(), conversationId: c.id, sender: me, body: text, clientNonce, createdAt: this.now().toISOString(),
    });
    if (created) {
      await this.deps.store.setLastRead(c.id, me.id, message.createdAt);
      const scope = [...new Set([...(await scopeOf(other, this.deps.guests)), ...(await scopeOf(me, this.deps.guests))])];
      this.deps.publish({ type: "message.received", scope, payload: { conversationId: c.id, messageId: message.id } });
    }
    return message;
  }

  /** Block the other person (profiles) or close the conversation (guests). Either way no new messages. */
  async block(actor: Actor, conversationId: string): Promise<void> {
    const { c, me, other } = await this.member(actor, conversationId);
    const [mine, theirs] = [await this.profileIdOf(me), await this.profileIdOf(other)];
    if (mine && theirs) await this.deps.blocks.block(mine, theirs);
    await this.deps.store.closeConversation(c.id, me.id);
  }

  async report(actor: Actor, conversationId: string, reason: string): Promise<void> {
    const { c, me } = await this.member(actor, conversationId);
    const reporterId = await this.profileIdOf(me);
    if (!reporterId) fail("forbidden", "create a Goose account to report");
    const text = cleanText(reason, 500);
    if (!text) fail("invalid", "tell us what happened");
    await this.deps.reports.insert({ id: this.newId(), reporterId: reporterId!, targetType: "conversation", targetId: c.id, reason: text, createdAt: this.now().toISOString() });
  }

  /** Ask to connect with the other person. Becomes a friendship only when they accept. */
  async requestConnection(actor: Actor, conversationId: string): Promise<{ friendshipId: string; status: string }> {
    const { me, other } = await this.member(actor, conversationId);
    const mine = await this.profileIdOf(me);
    if (!mine) fail("forbidden", "create a Goose account to connect");
    const theirs = await this.profileIdOf(other);
    if (!theirs) fail("conflict", "they haven't created a Goose account yet");
    const f = await this.deps.friendships.request({ kind: "profile", profileId: mine! }, theirs!);
    return { friendshipId: f.id, status: f.status };
  }
}
