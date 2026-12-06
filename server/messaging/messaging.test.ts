import type { InMemoryReportRepo } from "@/server/profiles/repo";
import { describe, expect, it } from "vitest";
import { FIXTURE_ACTORS } from "@/shared/fixtures";
import { as, harness } from "@/server/delivery/test-helpers";

async function chat() {
  const h = harness();
  const { deliveries } = await h.release();
  const d = deliveries.find((x) => x.channel === "in_app")!;
  const target = as("demo_target_2");
  const { conversationId } = await h.ctx.delivery.reply(target, d.id, "hey there", "n0");
  return { h, target, conversationId };
}

describe("messaging", () => {
  it("lists conversations with unread counts, titles and the originating bottle", async () => {
    const { h, target, conversationId } = await chat();
    const [mine] = await h.ctx.messaging.listConversations(FIXTURE_ACTORS.sender);
    expect(mine).toMatchObject({ id: conversationId, unread: 1, title: "Priya S", otherProfileId: "demo_target_2", bottleBody: "Anyone into game design?", closed: false });
    await h.ctx.messaging.markRead(FIXTURE_ACTORS.sender, conversationId);
    expect((await h.ctx.messaging.listConversations(FIXTURE_ACTORS.sender))[0].unread).toBe(0);
    h.advance(1000);
    await h.ctx.messaging.send(target, conversationId, "you there?", "n1");
    expect((await h.ctx.messaging.listConversations(FIXTURE_ACTORS.sender))[0].unread).toBe(1);
    expect((await h.ctx.messaging.listConversations(target))[0].unread).toBe(0);
  });

  it("sends are idempotent by client nonce and emit message.received to both sides", async () => {
    const { h, conversationId } = await chat();
    const a = await h.ctx.messaging.send(FIXTURE_ACTORS.sender, conversationId, "<b>hi</b>\u0000", "same");
    const b = await h.ctx.messaging.send(FIXTURE_ACTORS.sender, conversationId, "<b>hi</b>", "same");
    expect(b.id).toBe(a.id);
    expect(a.body).toBe("<b>hi</b>"); // stored as plain text; never rendered as HTML
    const ev = h.auth.bus.all().filter((e) => e.type === "message.received");
    expect(ev).toHaveLength(1);
    expect(ev[0].scope.sort()).toEqual(["demo_sender", "demo_target_2"]);
  });

  it("non-members can't read or write", async () => {
    const { h, conversationId } = await chat();
    await expect(h.ctx.messaging.listMessages(as("demo_friend_a"), conversationId)).rejects.toThrow(/not found/);
    await expect(h.ctx.messaging.send(as("demo_friend_a"), conversationId, "hi", "x")).rejects.toThrow(/not found/);
    await expect(h.ctx.messaging.send(FIXTURE_ACTORS.sender, conversationId, "   ", "y")).rejects.toThrow(/write/);
  });

  it("blocking closes the conversation both ways", async () => {
    const { h, target, conversationId } = await chat();
    await h.ctx.messaging.block(FIXTURE_ACTORS.sender, conversationId);
    await expect(h.ctx.messaging.send(target, conversationId, "hello?", "n9")).rejects.toThrow(/closed/);
    await expect(h.ctx.messaging.send(FIXTURE_ACTORS.sender, conversationId, "bye", "n8")).rejects.toThrow(/closed/);
    expect(await h.auth.repos.blocks.isBlockedEitherWay("demo_sender", "demo_target_2")).toBe(true);
  });

  it("reports need an account and a reason", async () => {
    const { h, conversationId } = await chat();
    await expect(h.ctx.messaging.report(FIXTURE_ACTORS.sender, conversationId, " ")).rejects.toThrow(/what happened/);
    await h.ctx.messaging.report(FIXTURE_ACTORS.sender, conversationId, "spam");
    expect((h.auth.repos.reports as InMemoryReportRepo).rows).toHaveLength(1);
  });

  it("connecting from a chat needs the other person to accept", async () => {
    const { h, target, conversationId } = await chat();
    const { friendshipId, status } = await h.ctx.messaging.requestConnection(FIXTURE_ACTORS.sender, conversationId);
    expect(status).toBe("pending");
    expect(await h.auth.friendshipService.areFriends("demo_sender", "demo_target_2")).toBe(false);
    expect((await h.ctx.messaging.listConversations(FIXTURE_ACTORS.sender))[0].connected).toBe(false);
    await h.auth.friendshipService.accept(target, friendshipId);
    expect(await h.auth.friendshipService.areFriends("demo_sender", "demo_target_2")).toBe(true);
    // Both sides' inboxes stop offering "Connect" once it's accepted.
    expect((await h.ctx.messaging.listConversations(FIXTURE_ACTORS.sender))[0].connected).toBe(true);
    expect((await h.ctx.messaging.listConversations(target))[0].connected).toBe(true);
  });

  it("someone the intermediary picked on their own stays anonymous to the sender", async () => {
    const h = harness();
    await h.release();
    const [fr] = await h.ctx.store.listForwardRequests({});
    const [inv] = await h.ctx.delivery.accept(as("demo_friend_b"), { id: fr.id }, [{ candidateRowId: null, confirmedKnown: true, label: "Sam from climbing" }]);
    const guest = await h.verifiedGuest("sam@x.co");
    const { deliveryId } = await h.ctx.delivery.redeemInvite(guest, h.tokenOf(inv.url));
    await h.ctx.delivery.reply(guest, deliveryId, "hi", "n");
    const [summary] = await h.ctx.messaging.listConversations(FIXTURE_ACTORS.sender);
    expect(summary.title).toBe("Someone your goose reached");
  });

  it("a guest can't connect until they create an account", async () => {
    const h = harness();
    await h.release();
    const [fr] = await h.ctx.store.listForwardRequests({});
    const view = await h.ctx.delivery.viewForward(as("demo_friend_b"), { id: fr.id });
    const [inv] = await h.ctx.delivery.accept(as("demo_friend_b"), { id: fr.id }, view.suggestions.map((s) => ({ candidateRowId: s.candidateRowId, confirmedKnown: true as const, label: s.label })));
    const guest = await h.verifiedGuest("g@x.co");
    const { deliveryId } = await h.ctx.delivery.redeemInvite(guest, h.tokenOf(inv.url));
    const { conversationId } = await h.ctx.delivery.reply(guest, deliveryId, "hi", "n");
    await expect(h.ctx.messaging.requestConnection(guest, conversationId)).rejects.toThrow(/account/);
    await expect(h.ctx.messaging.requestConnection(FIXTURE_ACTORS.sender, conversationId)).rejects.toThrow(/haven't created/);
    const [summary] = await h.ctx.messaging.listConversations(FIXTURE_ACTORS.sender);
    // The sender sees the public @handle they already saw when releasing; the guest sees no name for them.
    expect(summary.title).toBe(view.suggestions[0].label);
    expect(summary.title).toMatch(/^@/);
    const [guestSide] = await h.ctx.messaging.listConversations(guest);
    expect(guestSide.title).not.toBe(view.suggestions[0].label);
  });
});
