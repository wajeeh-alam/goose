import { describe, expect, it } from "vitest";
import type { RouteStatus } from "@/server/delivery/service";
import { describeRoute } from "./SentPanel";

const route = (r: Partial<RouteStatus>): RouteStatus => ({ deliveryId: "d1", channel: "in_app", status: "sent", via: null, target: null, conversationId: null, ...r });

describe("describeRoute", () => {
  it("shows an in-app route as one hop with a short status", () => {
    expect(describeRoute(route({ target: "Theo G" }))).toMatchObject({ hops: ["Theo G"], status: "Delivered", detail: "It's in their inbox", step: 0, steps: 3 });
  });

  it("shows a forwarded route as friend then person, each name once", () => {
    const line = describeRoute(route({ channel: "forwarded", status: "link_issued", via: "Sunny", target: "@dana.edits" }));
    expect(line).toMatchObject({ hops: ["Sunny", "@dana.edits"], status: "Invite shared", step: 1, steps: 4 });
    expect(line.status).not.toContain("Sunny");
  });

  it("keeps an intermediary's own pick private", () => {
    expect(describeRoute(route({ channel: "forwarded", status: "pending_forward", via: "Jay" })).hops).toEqual(["Jay", "someone they know"]);
  });
});

describe("route names", () => {
  it("never repeats a name in the status", () => {
    for (const status of ["pending_forward", "link_issued", "sent", "replied", "declined", "passed", "expired"] as const) {
      const line = describeRoute(route({ channel: "forwarded", status, via: "Sunny", target: "@dana.edits" }));
      expect(line.status).not.toMatch(/Sunny|dana/);
    }
  });
});
