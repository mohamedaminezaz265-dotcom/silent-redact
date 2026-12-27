import { describe, expect, it } from "vitest";
import {
  billingBadge,
  billingFooterLabel,
  parseBillingDisplay,
  portalUrl,
} from "../src/shared/billingDisplay";

describe("billing display", () => {
  it("labels trial, active and free states", () => {
    expect(billingBadge("trialing")).toBe("FREE TRIAL · 7D");
    expect(billingBadge("active")).toBe("PRO");
    expect(billingBadge("none")).toBe("FREE");
    expect(billingBadge("canceled")).toBe("FREE");
    expect(billingBadge("past_due")).toBe("FREE");
  });

  it("formats footer billing link labels for trial/free vs active states", () => {
    expect(billingFooterLabel("active")).toBe("Manage billing");
    expect(billingFooterLabel("trialing")).toBe("7-day trial & billing");
    expect(billingFooterLabel("none")).toBe("7-day trial & billing");
    expect(billingFooterLabel("canceled")).toBe("7-day trial & billing");
  });

  it("handles missing status and portal links safely", () => {
    expect(parseBillingDisplay(undefined).status).toBe("none");
    expect(parseBillingDisplay({ status: "active", managePortalUrl: "http://example.com" }))
      .toEqual({ status: "active", managePortalUrl: undefined });
    expect(parseBillingDisplay({ status: "active", managePortalUrl: "https://user:pass@example.com/portal" }))
      .toEqual({ status: "active", managePortalUrl: undefined });
    const parsed = parseBillingDisplay({ status: "active", managePortalUrl: "https://example.com/portal" });
    expect(parsed.managePortalUrl).toBe("https://example.com/portal");
    expect(portalUrl(parsed)).toBe("https://example.com/portal");
  });
});
