import type {
  ActiveSessionContext,
  CapabilityStatus,
  ProtectionStatus,
  SessionExpirationReason,
  SiteCapabilities,
  VaultSummary,
  UserSettings,
} from "./contracts";

export type RuntimeMessage =
  | { readonly type: "GET_ACTIVE_SESSION_CONTEXT" }
  | { readonly type: "GET_TAB_CAPABILITIES" }
  | { readonly type: "GET_VAULT_SUMMARY" }
  | { readonly type: "CLEAR_VAULT" }
  | { readonly type: "CONTENT_GET_VAULT_SUMMARY" }
  | { readonly type: "CONTENT_CLEAR_VAULT" }
  | { readonly type: "CONTENT_VAULT_SUMMARY"; readonly summary: VaultSummary }
  | {
      readonly type: "CONTENT_CAPABILITIES_CHANGED";
      readonly tabId: number;
      readonly capabilities: SiteCapabilities;
    }
  | { readonly type: "SET_PAUSED"; readonly paused: boolean }
  | {
      readonly type: "UPDATE_SETTINGS";
      readonly settings: Partial<UserSettings>;
    }
  | { readonly type: "OPEN_SIDE_PANEL"; readonly windowId?: number }
  | {
      readonly type: "SEND_MASKED_TO_TAB";
      readonly tabId: number;
      readonly conversationId: string;
      readonly maskedText: string;
    }
  | {
      readonly type: "CONTENT_INSERT_MASKED_PROMPT";
      readonly conversationId: string;
      readonly maskedText: string;
    }
  | {
      readonly type: "CONTENT_AI_RESPONSE";
      readonly tabId: number;
      readonly conversationId: string;
      readonly responseText: string;
    }
  | {
      readonly type: "SESSION_EXPIRED";
      readonly tabId: number;
      readonly conversationId?: string;
      readonly reason: SessionExpirationReason;
    }
  | {
      readonly type: "PROTECTION_STATUS_CHANGED";
      readonly status: ProtectionStatus;
    }
  | {
      readonly type: "SETTINGS_UPDATED";
      readonly settings: UserSettings;
    };

export type MessageResponse<T = unknown> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: string };

const EXPIRATION_REASONS = new Set<SessionExpirationReason>([
  "tab_closed",
  "tab_reloaded",
  "navigation",
  "conversation_switched",
  "manual_clear",
  "panel_closed",
]);

const CAPABILITY_STATUSES = new Set<CapabilityStatus>([
  "Verified",
  "Limited",
  "Unavailable",
]);

function isSiteCapabilities(value: unknown): value is SiteCapabilities {
  if (!isRecord(value)) return false;
  return (
    typeof value.adapterId === "string" &&
    typeof value.label === "string" &&
    CAPABILITY_STATUSES.has(value.promptInsert as CapabilityStatus) &&
    CAPABILITY_STATUSES.has(value.responseCapture as CapabilityStatus) &&
    CAPABILITY_STATUSES.has(value.fileUploadGuard as CapabilityStatus) &&
    CAPABILITY_STATUSES.has(value.overall as CapabilityStatus) &&
    (value.reason === undefined || typeof value.reason === "string")
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isPositiveTabId(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** Validates untrusted runtime messages at the boundary; returns null if invalid. */
export function parseRuntimeMessage(value: unknown): RuntimeMessage | null {
  if (!isRecord(value) || typeof value.type !== "string") return null;

  switch (value.type) {
    case "GET_ACTIVE_SESSION_CONTEXT":
      return { type: "GET_ACTIVE_SESSION_CONTEXT" };

    case "GET_TAB_CAPABILITIES":
      return { type: "GET_TAB_CAPABILITIES" };
    case "GET_VAULT_SUMMARY":
    case "CLEAR_VAULT":
    case "CONTENT_GET_VAULT_SUMMARY":
    case "CONTENT_CLEAR_VAULT":
      return { type: value.type };
    case "CONTENT_VAULT_SUMMARY":
      if (!isRecord(value.summary) || !Number.isInteger(value.summary.totalTokens) || (value.summary.totalTokens as number) < 0 || !isRecord(value.summary.byCategory)) return null;
      if (Object.values(value.summary.byCategory).some((n) => !Number.isInteger(n) || (n as number) < 0)) return null;
      return { type: "CONTENT_VAULT_SUMMARY", summary: value.summary as unknown as VaultSummary };

    case "CONTENT_CAPABILITIES_CHANGED":
      if (!isPositiveTabId(value.tabId) || !isSiteCapabilities(value.capabilities)) {
        return null;
      }
      return {
        type: "CONTENT_CAPABILITIES_CHANGED",
        tabId: value.tabId,
        capabilities: value.capabilities,
      };

    case "SET_PAUSED":
      if (typeof value.paused !== "boolean") return null;
      return { type: "SET_PAUSED", paused: value.paused };

    case "UPDATE_SETTINGS":
      if (!isRecord(value.settings)) return null;
      return {
        type: "UPDATE_SETTINGS",
        settings: value.settings as Partial<UserSettings>,
      };

    case "OPEN_SIDE_PANEL":
      if (
        value.windowId !== undefined &&
        (typeof value.windowId !== "number" || !Number.isInteger(value.windowId))
      ) {
        return null;
      }
      return { type: "OPEN_SIDE_PANEL", windowId: value.windowId };

    case "SEND_MASKED_TO_TAB":
      if (
        !isPositiveTabId(value.tabId) ||
        !isNonEmptyString(value.conversationId) ||
        !isNonEmptyString(value.maskedText)
      ) {
        return null;
      }
      return {
        type: "SEND_MASKED_TO_TAB",
        tabId: value.tabId,
        conversationId: value.conversationId,
        maskedText: value.maskedText,
      };

    case "CONTENT_INSERT_MASKED_PROMPT":
      if (!isNonEmptyString(value.conversationId) || !isNonEmptyString(value.maskedText)) {
        return null;
      }
      return {
        type: "CONTENT_INSERT_MASKED_PROMPT",
        conversationId: value.conversationId,
        maskedText: value.maskedText,
      };

    case "CONTENT_AI_RESPONSE":
      if (
        !isPositiveTabId(value.tabId) ||
        !isNonEmptyString(value.conversationId) ||
        typeof value.responseText !== "string"
      ) {
        return null;
      }
      return {
        type: "CONTENT_AI_RESPONSE",
        tabId: value.tabId,
        conversationId: value.conversationId,
        responseText: value.responseText,
      };

    case "SESSION_EXPIRED":
      if (
        !isPositiveTabId(value.tabId) ||
        !EXPIRATION_REASONS.has(value.reason as SessionExpirationReason) ||
        (value.conversationId !== undefined && typeof value.conversationId !== "string")
      ) {
        return null;
      }
      return {
        type: "SESSION_EXPIRED",
        tabId: value.tabId,
        conversationId: value.conversationId,
        reason: value.reason as SessionExpirationReason,
      };

    case "PROTECTION_STATUS_CHANGED":
      if (value.status !== "active" && value.status !== "paused") return null;
      return { type: "PROTECTION_STATUS_CHANGED", status: value.status };

    case "SETTINGS_UPDATED":
      if (!isRecord(value.settings)) return null;
      return { type: "SETTINGS_UPDATED", settings: value.settings as unknown as UserSettings };

    default:
      return null;
  }
}

export async function sendRuntimeMessage<T = unknown>(
  message: RuntimeMessage,
): Promise<MessageResponse<T>> {
  try {
    const response = (await chrome.runtime.sendMessage(message)) as MessageResponse<T> | undefined;
    if (!response || typeof response.ok !== "boolean") {
      return { ok: false, error: "Invalid response from extension background" };
    }
    return response;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Extension messaging failed",
    };
  }
}

export type ActiveSessionContextResponse = MessageResponse<ActiveSessionContext>;
