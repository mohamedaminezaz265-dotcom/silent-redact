import { unavailableCapabilities } from "../content/adapters/registry";
import type {
  ActiveSessionContext,
  ProtectionStatus,
  SiteCapabilities,
  UserSettings,
  VaultSummary,
} from "../shared/contracts";
import {
  parseRuntimeMessage,
  type MessageResponse,
  type RuntimeMessage,
} from "../shared/messaging";
import {
  deriveConversationId,
  getProtectionStatus,
  isSupportedAiHost,
} from "../shared/storage";

export interface TabSnapshot {
  readonly id?: number;
  readonly windowId?: number;
  readonly url?: string;
}

export interface RouterDeps {
  readonly loadSettings: () => Promise<UserSettings>;
  readonly saveSettings: (patch: Partial<UserSettings>) => Promise<UserSettings>;
  readonly getActiveTab: () => Promise<TabSnapshot | null>;
  readonly getTabById: (tabId: number) => Promise<TabSnapshot | null>;
  readonly queryTabCapabilities: (tabId: number) => Promise<SiteCapabilities>;
  readonly sendToTab: (
    tabId: number,
    message: RuntimeMessage,
  ) => Promise<MessageResponse<unknown> | void>;
  readonly broadcast: (message: RuntimeMessage) => Promise<void>;
  readonly openSidePanel: (windowId?: number) => Promise<void>;
  readonly updateBadge: (
    status: ProtectionStatus,
    capabilities?: SiteCapabilities | null,
    supportedHost?: boolean,
  ) => Promise<void>;
}

export interface MessageSenderContext {
  readonly tabId?: number;
  readonly extensionId?: string;
}

function extractHostname(urlString: string | null): string | null {
  if (!urlString) return null;
  try {
    return new URL(urlString).hostname;
  } catch {
    return null;
  }
}

export function createMessageRouter(deps: RouterDeps) {
  return async function routeMessage(
    raw: unknown,
    sender: MessageSenderContext = {},
  ): Promise<MessageResponse<unknown>> {
    const message = parseRuntimeMessage(raw);
    if (!message) {
      return { ok: false, error: "Invalid or unsupported message payload." };
    }

    switch (message.type) {
      case "GET_ACTIVE_SESSION_CONTEXT": {
        const [settings, tab] = await Promise.all([
          deps.loadSettings(),
          deps.getActiveTab(),
        ]);
        const url = tab?.url ?? null;
        const hostname = extractHostname(url);
        const capabilities =
          tab?.id !== undefined
            ? await deps.queryTabCapabilities(tab.id)
            : unavailableCapabilities("No Active Tab", "No active browser tab.");
        const context: ActiveSessionContext = {
          tabId: tab?.id ?? 0,
          windowId: tab?.windowId ?? 0,
          url,
          hostname,
          supportedHost:
            isSupportedAiHost(hostname) || capabilities.overall !== "Unavailable",
          conversationId: deriveConversationId(url),
          status: getProtectionStatus(settings),
          settings,
          capabilities,
        };
        return { ok: true, data: context };
      }

      case "GET_VAULT_SUMMARY":
      case "CLEAR_VAULT": {
        const empty: VaultSummary = { totalTokens: 0, byCategory: {} };
        const tab = await deps.getActiveTab();
        const hostname = extractHostname(tab?.url ?? null);
        if (!tab?.id || !isSupportedAiHost(hostname)) return { ok: true, data: message.type === "GET_VAULT_SUMMARY" ? empty : { cleared: false } };
        const caps = await deps.queryTabCapabilities(tab.id);
        if (caps.overall === "Unavailable") return { ok: true, data: message.type === "GET_VAULT_SUMMARY" ? empty : { cleared: false } };
        const result = await deps.sendToTab(tab.id, { type: message.type === "GET_VAULT_SUMMARY" ? "CONTENT_GET_VAULT_SUMMARY" : "CONTENT_CLEAR_VAULT" });
        if (message.type === "GET_VAULT_SUMMARY") return { ok: true, data: result?.ok && result.data ? result.data : empty };
        return { ok: true, data: result?.ok ? result.data : { cleared: false } };
      }

      case "SET_PAUSED": {
        const settings = await deps.saveSettings({ paused: message.paused });
        const status = getProtectionStatus(settings);
        if (status === "paused") {
          await deps.updateBadge(status);
        } else {
          const tab = await deps.getActiveTab();
          const hostname = extractHostname(tab?.url ?? null);
          const caps =
            tab?.id !== undefined && tab.url?.startsWith("http")
              ? await deps.queryTabCapabilities(tab.id)
              : null;
          await deps.updateBadge(status, caps, isSupportedAiHost(hostname));
        }
        await deps.broadcast({ type: "PROTECTION_STATUS_CHANGED", status });
        await deps.broadcast({ type: "SETTINGS_UPDATED", settings });
        return { ok: true, data: { status, settings } };
      }

      case "UPDATE_SETTINGS": {
        const settings = await deps.saveSettings(message.settings);
        const status = getProtectionStatus(settings);
        if (status === "paused") {
          await deps.updateBadge(status);
        } else {
          const tab = await deps.getActiveTab();
          const hostname = extractHostname(tab?.url ?? null);
          const caps =
            tab?.id !== undefined && tab.url?.startsWith("http")
              ? await deps.queryTabCapabilities(tab.id)
              : null;
          await deps.updateBadge(status, caps, isSupportedAiHost(hostname));
        }
        await deps.broadcast({ type: "SETTINGS_UPDATED", settings });
        return { ok: true, data: settings };
      }

      case "OPEN_SIDE_PANEL": {
        try {
          const activeTab =
            message.windowId === undefined ? await deps.getActiveTab() : null;
          const windowId = message.windowId ?? activeTab?.windowId;
          await deps.openSidePanel(windowId);
          return { ok: true, data: { opened: true } };
        } catch (err) {
          return {
            ok: false,
            error:
              err instanceof Error ? err.message : "Failed to open side panel.",
          };
        }
      }

      case "SEND_MASKED_TO_TAB": {
        const settings = await deps.loadSettings();
        if (settings.paused) {
          return {
            ok: false,
            error:
              "Silent Redact is Paused / Unprotected. Resume protection before sending.",
          };
        }

        const tab = await deps.getTabById(message.tabId);
        if (!tab || !tab.url?.startsWith("http")) {
          return {
            ok: false,
            error: "Target tab cannot be accessed. Failing closed.",
          };
        }

        const capabilities = await deps.queryTabCapabilities(message.tabId);
        if (
          capabilities.overall === "Unavailable" ||
          capabilities.promptInsert === "Unavailable"
        ) {
          return {
            ok: false,
            error:
              capabilities.reason ??
              "Site adapter is unavailable on this tab. Failing closed.",
          };
        }

        try {
          const tabResult = await deps.sendToTab(message.tabId, {
            type: "CONTENT_INSERT_MASKED_PROMPT",
            conversationId: message.conversationId,
            maskedText: message.maskedText,
          });
          if (tabResult && !tabResult.ok) {
            return { ok: false, error: tabResult.error };
          }
          return { ok: true, data: { delivered: true } };
        } catch {
          return {
            ok: false,
            error:
              "Content bridge is not active on this tab. Failing closed.",
          };
        }
      }

      case "CONTENT_CAPABILITIES_CHANGED": {
        const tabId = sender.tabId ?? message.tabId;
        const [settings, activeTab] = await Promise.all([
          deps.loadSettings(),
          deps.getActiveTab(),
        ]);
        if (activeTab?.id === tabId) {
          const hostname = extractHostname(activeTab.url ?? null);
          await deps.updateBadge(
            getProtectionStatus(settings),
            message.capabilities,
            isSupportedAiHost(hostname),
          );
        }
        await deps.broadcast({
          type: "CONTENT_CAPABILITIES_CHANGED",
          tabId,
          capabilities: message.capabilities,
        });
        return { ok: true, data: { relayed: true } };
      }

      case "GET_TAB_CAPABILITIES":
        return { ok: false, error: "Tab capability probe must target a tab." };

      case "CONTENT_AI_RESPONSE": {
        const tabId = sender.tabId ?? message.tabId;
        await deps.broadcast({
          type: "CONTENT_AI_RESPONSE",
          tabId,
          conversationId: message.conversationId,
          responseText: message.responseText,
        });
        return { ok: true, data: { relayed: true } };
      }

      case "SESSION_EXPIRED": {
        await deps.broadcast(message);
        return { ok: true, data: { cleared: true } };
      }

      case "CONTENT_INSERT_MASKED_PROMPT":
      case "CONTENT_GET_VAULT_SUMMARY":
      case "CONTENT_CLEAR_VAULT":
      case "CONTENT_VAULT_SUMMARY":
      case "PROTECTION_STATUS_CHANGED":
      case "SETTINGS_UPDATED":
        return { ok: false, error: "Broadcast-only message cannot be invoked directly." };
    }
  };
}
