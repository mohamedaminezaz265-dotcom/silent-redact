import { unavailableCapabilities } from "../content/adapters/registry";
import type { ProtectionStatus, SiteCapabilities } from "../shared/contracts";
import type { MessageResponse, RuntimeMessage } from "../shared/messaging";
import {
  getProtectionStatus,
  isSupportedAiHost,
  loadUserSettings,
  migrateLegacyStorage,
  saveUserSettings,
} from "../shared/storage";
import { computeBadgeState } from "./badge";
import { createMessageRouter } from "./router";

async function updateBadge(
  status: ProtectionStatus,
  capabilities?: SiteCapabilities | null,
  supportedHost = false,
): Promise<void> {
  const badge = computeBadgeState(status, capabilities, supportedHost);
  await chrome.action.setBadgeText({ text: badge.text });
  if (badge.text) {
    await chrome.action.setBadgeBackgroundColor({ color: badge.color });
  }
}

async function syncActiveTabBadge(): Promise<void> {
  const settings = await loadUserSettings();
  const status = getProtectionStatus(settings);
  if (status === "paused") {
    await updateBadge(status);
    return;
  }

  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id || !tab.url?.startsWith("http")) {
    await updateBadge(status, null, false);
    return;
  }

  let hostname: string | null = null;
  try {
    hostname = new URL(tab.url).hostname;
  } catch {
    hostname = null;
  }
  const supportedHost = isSupportedAiHost(hostname);
  const capabilities = await queryTabCapabilities(tab.id);
  await updateBadge(status, capabilities, supportedHost);
}

async function broadcast(message: RuntimeMessage): Promise<void> {
  try {
    await chrome.runtime.sendMessage(message);
  } catch {
    // No active extension UI listeners (e.g., side panel closed) — safe to ignore.
  }
}

async function queryTabCapabilities(tabId: number): Promise<SiteCapabilities> {
  try {
    const res = (await chrome.tabs.sendMessage(tabId, {
      type: "GET_TAB_CAPABILITIES",
    })) as MessageResponse<SiteCapabilities> | undefined;
    if (res?.ok) return res.data;
  } catch {
    // Content script may not be injected yet on a newly permitted optional host.
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ["dist/content.js"],
      });
      const retry = (await chrome.tabs.sendMessage(tabId, {
        type: "GET_TAB_CAPABILITIES",
      })) as MessageResponse<SiteCapabilities> | undefined;
      if (retry?.ok) return retry.data;
    } catch {
      return unavailableCapabilities(
        "No Site Access",
        "Content bridge unavailable or site permission not granted.",
      );
    }
  }
  return unavailableCapabilities();
}

const routeMessage = createMessageRouter({
  loadSettings: () => loadUserSettings(),
  saveSettings: (patch) => saveUserSettings(patch),
  getActiveTab: async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return tab ? { id: tab.id, windowId: tab.windowId, url: tab.url } : null;
  },
  getTabById: async (tabId) => {
    try {
      const tab = await chrome.tabs.get(tabId);
      return { id: tab.id, windowId: tab.windowId, url: tab.url };
    } catch {
      return null;
    }
  },
  queryTabCapabilities,
  sendToTab: async (tabId, message) => {
    const res = (await chrome.tabs.sendMessage(tabId, message)) as
      | MessageResponse<unknown>
      | undefined;
    return res;
  },
  broadcast,
  openSidePanel: async (windowId) => {
    if (windowId === undefined) {
      throw new Error("No active browser window found.");
    }
    await chrome.sidePanel.open({ windowId });
  },
  updateBadge,
});

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") {
    void chrome.tabs.create({ url: chrome.runtime.getURL("dist/welcome.html") });
  }
  void migrateLegacyStorage().then(() => syncActiveTabBadge());
});

chrome.runtime.onStartup.addListener(() => {
  void migrateLegacyStorage().then(() => syncActiveTabBadge());
});

void migrateLegacyStorage().then(() => syncActiveTabBadge());

chrome.tabs.onActivated.addListener(() => {
  void syncActiveTabBadge();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  void (async () => {
    const result = await routeMessage(message, {
      tabId: sender.tab?.id,
      extensionId: sender.id,
    });
    sendResponse(result);
  })();
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void broadcast({
    type: "SESSION_EXPIRED",
    tabId,
    reason: "tab_closed",
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url) {
    void broadcast({
      type: "SESSION_EXPIRED",
      tabId,
      reason: "navigation",
    });
  } else if (changeInfo.status === "loading") {
    void broadcast({
      type: "SESSION_EXPIRED",
      tabId,
      reason: "tab_reloaded",
    });
  }
  if (changeInfo.status === "complete" || changeInfo.url) {
    void syncActiveTabBadge();
  }
});
