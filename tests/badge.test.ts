import { describe, expect, it } from "vitest";
import { computeBadgeState } from "../src/background/badge";
import type { SiteCapabilities } from "../src/shared/contracts";

const VERIFIED: SiteCapabilities = {
  adapterId: "chatgpt",
  label: "ChatGPT",
  promptInsert: "Verified",
  responseCapture: "Verified",
  fileUploadGuard: "Verified",
  overall: "Verified",
};

const LIMITED: SiteCapabilities = {
  adapterId: "generic",
  label: "Generic AI Site",
  promptInsert: "Limited",
  responseCapture: "Limited",
  fileUploadGuard: "Unavailable",
  overall: "Limited",
};

const UNAVAILABLE: SiteCapabilities = {
  adapterId: "generic",
  label: "No Site Access",
  promptInsert: "Unavailable",
  responseCapture: "Unavailable",
  fileUploadGuard: "Unavailable",
  overall: "Unavailable",
};

describe("action badge indicator state", () => {
  it("shows green ON badge when active and verified on supported AI site", () => {
    expect(computeBadgeState("active", VERIFIED, true)).toEqual({
      text: "ON",
      color: "#16a34a",
    });
    expect(computeBadgeState("active", { ...VERIFIED, overall: "Limited" }, true)).toEqual({
      text: "ON",
      color: "#16a34a",
    });
  });

  it("shows green ON while active regardless of site capability", () => {
    expect(computeBadgeState("active", LIMITED, false)).toEqual({
      text: "ON",
      color: "#16a34a",
    });
    expect(computeBadgeState("active", UNAVAILABLE, false)).toEqual({
      text: "ON",
      color: "#16a34a",
    });
    expect(computeBadgeState("active", null, false).text).toBe("ON");
  });

  it("shows red OFF badge when paused", () => {
    expect(computeBadgeState("paused", VERIFIED, true)).toEqual({
      text: "OFF",
      color: "#b91c1c",
    });
  });
});
