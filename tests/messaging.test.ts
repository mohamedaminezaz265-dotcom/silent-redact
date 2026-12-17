import { describe, expect, it, vi } from "vitest";
import { createMessageRouter } from "../src/background/router";
import type {
  ProtectionStatus,
  SiteCapabilities,
  UserSettings,
} from "../src/shared/contracts";
import { parseRuntimeMessage, type RuntimeMessage } from "../src/shared/messaging";
import { DEFAULT_USER_SETTINGS, normalizeUserSettings } from "../src/shared/storage";

const VERIFIED_CAPS: SiteCapabilities = {
  adapterId: "chatgpt",
  label: "ChatGPT",
  promptInsert: "Verified",
  responseCapture: "Verified",
  fileUploadGuard: "Verified",
  overall: "Verified",
};

const UNAVAILABLE_CAPS: SiteCapabilities = {
  adapterId: "generic",
  label: "Generic AI Site",
  promptInsert: "Unavailable",
  responseCapture: "Unavailable",
  fileUploadGuard: "Unavailable",
  overall: "Unavailable",
  reason: "No compatible prompt field found on page.",
};

function createTestRouter(initialSettings: UserSettings = DEFAULT_USER_SETTINGS) {
  let settings = initialSettings;
  const sentToTab: Array<{ tabId: number; message: RuntimeMessage }> = [];
  const broadcasts: RuntimeMessage[] = [];
  const badges: ProtectionStatus[] = [];

  const router = createMessageRouter({
    loadSettings: async () => settings,
    saveSettings: async (patch) => {
      settings = normalizeUserSettings({
        paused: patch.paused ?? settings.paused,
        actions: patch.actions ? { ...settings.actions, ...patch.actions } : settings.actions,
        glossary: patch.glossary ?? settings.glossary,
      });
      return settings;
    },
    getActiveTab: async () => ({
      id: 42,
      windowId: 7,
      url: "https://chatgpt.com/c/abc-123",
    }),
    getTabById: async (tabId) =>
      tabId === 42
        ? { id: 42, windowId: 7, url: "https://chatgpt.com/c/abc-123" }
        : { id: 99, windowId: 7, url: "https://example.com" },
    queryTabCapabilities: async (tabId) =>
      tabId === 42 ? VERIFIED_CAPS : UNAVAILABLE_CAPS,
    sendToTab: async (tabId, message) => {
      sentToTab.push({ tabId, message });
    },
    broadcast: async (message) => {
      broadcasts.push(message);
    },
    openSidePanel: vi.fn(async () => {}),
    updateBadge: async (status) => {
      badges.push(status);
    },
  });

  return { router, sentToTab, broadcasts, badges };
}

describe("messaging validation and service worker routing", () => {
  it("rejects malformed or unknown runtime messages", async () => {
    expect(parseRuntimeMessage(null)).toBeNull();
    expect(parseRuntimeMessage({ type: "UNKNOWN_ACTION" })).toBeNull();
    expect(parseRuntimeMessage({ type: "SET_PAUSED", paused: "yes" })).toBeNull();

    const { router } = createTestRouter();
    const res = await router({ type: "SEND_MASKED_TO_TAB", tabId: -1 });
    expect(res.ok).toBe(false);
  });

  it("never weakens L1-L4 floor via UPDATE_SETTINGS", async () => {
    const { router } = createTestRouter();
    const res = await router({
      type: "UPDATE_SETTINGS",
      settings: {
        actions: { L1: "allow", L2: "allow", L3: "review", L4: "block" },
      },
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      const updated = res.data as UserSettings;
      expect(updated.actions.L1).toBe("mask");
      expect(updated.actions.L2).toBe("mask");
      expect(updated.actions.L3).toBe("review");
      expect(updated.actions.L4).toBe("block");
    }
  });

  it("fails closed when paused and never forwards unmasked or paused prompts", async () => {
    const { router, sentToTab, broadcasts, badges } = createTestRouter();
    await router({ type: "SET_PAUSED", paused: true });
    expect(badges).toEqual(["paused"]);
    expect(broadcasts.some((m) => m.type === "PROTECTION_STATUS_CHANGED" && m.status === "paused")).toBe(true);

    const sendRes = await router({
      type: "SEND_MASKED_TO_TAB",
      tabId: 42,
      conversationId: "https://chatgpt.com/c/abc-123",
      maskedText: "Hello [EMAIL_1]",
    });
    expect(sendRes.ok).toBe(false);
    expect(sentToTab).toHaveLength(0);
  });

  it("fails closed for unsupported hosts and forwards only maskedText for supported hosts", async () => {
    const { router, sentToTab } = createTestRouter();

    const unsupported = await router({
      type: "SEND_MASKED_TO_TAB",
      tabId: 99,
      conversationId: "default",
      maskedText: "Hello [EMAIL_1]",
    });
    expect(unsupported.ok).toBe(false);
    expect(sentToTab).toHaveLength(0);

    const supported = await router({
      type: "SEND_MASKED_TO_TAB",
      tabId: 42,
      conversationId: "https://chatgpt.com/c/abc-123",
      maskedText: "Hello [EMAIL_1]",
    });
    expect(supported.ok).toBe(true);
    expect(sentToTab).toEqual([
      {
        tabId: 42,
        message: {
          type: "CONTENT_INSERT_MASKED_PROMPT",
          conversationId: "https://chatgpt.com/c/abc-123",
          maskedText: "Hello [EMAIL_1]",
        },
      },
    ]);
  });
});
