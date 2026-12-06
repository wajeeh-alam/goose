import { describe, expect, it } from "vitest";
import { appUrl, lanAddress } from "./public-url";

const lan = () => "192.168.1.20";

describe("appUrl", () => {
  it("uses NEXT_PUBLIC_APP_URL when it is a real address", () => {
    expect(appUrl({ NODE_ENV: "development", NEXT_PUBLIC_APP_URL: "https://goose.example/" }, lan)).toBe("https://goose.example");
  });
  it("swaps localhost for the Wi-Fi address in dev so phones can open links", () => {
    expect(appUrl({ NODE_ENV: "development", PORT: "3000" }, lan)).toBe("http://192.168.1.20:3000");
    expect(appUrl({ NODE_ENV: "development", NEXT_PUBLIC_APP_URL: "http://localhost:3001" }, lan)).toBe("http://192.168.1.20:3001");
  });
  it("keeps localhost in dev when there is no network", () => {
    expect(appUrl({ NODE_ENV: "development", PORT: "3000" }, () => null)).toBe("http://localhost:3000");
  });
  it("never guesses in production or tests", () => {
    expect(appUrl({ NODE_ENV: "production", PORT: "10000" }, lan)).toBe("http://localhost:10000");
    expect(appUrl({ NODE_ENV: "test", NEXT_PUBLIC_APP_URL: "http://localhost:3000" }, lan)).toBe("http://localhost:3000");
  });
});

describe("lanAddress", () => {
  const iface = (address: string, internal = false) => ({ address, internal, family: "IPv4" as const, netmask: "", mac: "", cidr: null });
  it("prefers Wi-Fi/Ethernet private addresses and skips loopback and public ones", () => {
    expect(lanAddress({ lo0: [iface("127.0.0.1", true)], utun3: [iface("10.8.0.2")], en0: [iface("192.168.0.5")] })).toBe("192.168.0.5");
    expect(lanAddress({ en0: [iface("8.8.8.8")] })).toBeNull();
  });
});
