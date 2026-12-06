import { describe, expect, it } from "vitest";
import type { RouteStatus } from "@/server/delivery/service";
import { layoutBottleJourney, routeStage } from "./BottleJourneyGraph";

const route = (over: Partial<RouteStatus>): RouteStatus => ({ deliveryId: "d1", channel: "forwarded", status: "pending_forward", via: "Sunny", target: "@dana.edits", conversationId: null, ...over });

describe("bottle journey graph", () => {
  it("never draws a route as delivered before it is", () => {
    expect(routeStage(route({ status: "pending_forward" }))).toBe("waiting");
    expect(routeStage(route({ status: "link_issued" }))).toBe("invited");
    expect(routeStage(route({ status: "sent" }))).toBe("delivered");
    expect(routeStage(route({ status: "replied" }))).toBe("replied");
    expect(routeStage(route({ status: "declined" }))).toBe("closed");
  });

  it("lays out You → each friend once → each recipient, with own picks unnamed", () => {
    const { nodes, edges } = layoutBottleJourney([
      route({ deliveryId: "d1" }),
      route({ deliveryId: "d2", target: null, status: "link_issued" }),
      route({ deliveryId: "d3", channel: "in_app", via: "Jay", target: "Ricky Patel", status: "replied" }),
    ]);
    expect(nodes.map((n) => n.id)).toEqual(["you", "via:Sunny", "via:Jay", "t:d1", "t:d2", "t:d3", "spacer"]);
    expect(nodes.find((n) => n.id === "t:d2")!.data.label).toBe("Someone");
    expect(edges.filter((e) => e.source === "you").map((e) => e.target)).toEqual(["via:Sunny", "via:Jay"]);
    expect(edges.find((e) => e.target === "t:d3")!.source).toBe("via:Jay");
  });
});
