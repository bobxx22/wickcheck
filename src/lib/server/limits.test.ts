import { describe, expect, it } from "vitest";

import { clientKey, fromAnotherSite, networkOf } from "./limits";

const req = (headers: Record<string, string>) => new Request("https://wickcheck.example/api/read", { method: "POST", headers });

describe("networkOf", () => {
  it("keeps an IPv4 address and takes the /64 of an IPv6 one", () => {
    expect(networkOf("203.0.113.7")).toBe("203.0.113.7");
    expect(networkOf("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(networkOf("2001:db8:abcd:12::1")).toBe("2001:db8:abcd:12::/64");
    expect(networkOf("2001:0db8:abcd:0012:ffff:1:2:3")).toBe("2001:db8:abcd:12::/64");
    expect(networkOf("2001:db8::7")).toBe("2001:db8:0:0::/64");
    expect(networkOf("[2001:db8:abcd:12::9%eth0]")).toBe("2001:db8:abcd:12::/64");
  });

  it("gives every address of one IPv6 /64 the same key", () => {
    const keys = new Set(Array.from({ length: 50 }, (_, i) => clientKey(req({ "x-forwarded-for": `2001:db8:abcd:12::${(i + 1).toString(16)}` }))));
    expect(keys.size).toBe(1);
    expect(clientKey(req({ "x-forwarded-for": "2001:db8:abcd:13::1" }))).not.toBe([...keys][0]);
  });
});

describe("fromAnotherSite", () => {
  it("turns away what another site's page sends, and lets the site's own page and plain tools through", () => {
    expect(fromAnotherSite(req({ "sec-fetch-site": "cross-site", origin: "https://evil.example" }))).toBe(true);
    expect(fromAnotherSite(req({ "sec-fetch-site": "same-site" }))).toBe(true);
    expect(fromAnotherSite(req({ origin: "https://evil.example", host: "wickcheck.example" }))).toBe(true);
    expect(fromAnotherSite(req({ "sec-fetch-site": "same-origin", origin: "https://wickcheck.example", host: "wickcheck.example" }))).toBe(false);
    expect(fromAnotherSite(req({}))).toBe(false);
  });
});
