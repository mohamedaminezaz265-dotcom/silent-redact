export type { RiskLevel, EntityType, DetectionConfidence, Finding, MaskResult, SessionScope, DetectionOptions } from "../core/contracts";
import type { EntityType, RiskLevel } from "../core/contracts";
export type UiLanguage = "en" | "zh-CN" | "hi" | "es" | "ar" | "fr" | "bn" | "pt" | "ru" | "ur" | "id" | "de" | "ja" | "mr" | "tr";

export type ProtectionStatus = "active" | "paused";

export type PolicyAction = "allow" | "mask" | "review" | "block";

export type CapabilityStatus = "Verified" | "Limited" | "Unavailable";

export type AdapterId =
  | "chatgpt"
  | "claude"
  | "gemini"
  | "perplexity"
  | "copilot"
  | "deepseek"
  | "generic";

export interface SiteCapabilities {
  readonly adapterId: AdapterId;
  readonly label: string;
  readonly promptInsert: CapabilityStatus;
  readonly responseCapture: CapabilityStatus;
  readonly fileUploadGuard: CapabilityStatus;
  readonly overall: CapabilityStatus;
  readonly reason?: string;
}

export const SUPPORTED_AI_HOSTS: readonly string[] = [
  "chatgpt.com",
  "chat.openai.com",
  "claude.ai",
  "gemini.google.com",
  "perplexity.ai",
  "copilot.microsoft.com",
  "chat.deepseek.com",
  "poe.com",
  "chat.mistral.ai",
  "grok.com",
];

/** Non-sensitive preferences persisted in chrome.storage.local (never vault mappings). */
export interface UserSettings {
  readonly paused: boolean;
  /** Runtime-derived from a valid signed license; never trusted from storage. */
  readonly proUnlocked: boolean;
  /** Serialized signed license supplied by the user; empty means Free. */
  readonly proLicense: string;
  readonly language: UiLanguage;
  readonly enabledLevels: Readonly<Record<RiskLevel, boolean>>;
  readonly maskOnSend: boolean;
  readonly autoRehydrate: boolean;
  readonly actions: Readonly<Record<RiskLevel, PolicyAction>>;
  readonly glossary: readonly string[];
  readonly historyEnabled: boolean;
}

export interface VaultSummary {
  readonly totalTokens: number;
  readonly byCategory: Readonly<Partial<Record<EntityType, number>>>;
}

export type ActivitySource = "prompt" | "file";

/** Strictly metadata-only 7-day activity entry (zero raw values, tokens, filenames, or URLs). */
export interface ActivityEntry {
  readonly timestamp: number;
  readonly source: ActivitySource;
  readonly category: EntityType;
  readonly level: RiskLevel;
  readonly count: number;
  readonly action: PolicyAction;
  readonly coverageState: CapabilityStatus;
}

export interface ActiveSessionContext {
  readonly tabId: number;
  readonly windowId: number;
  readonly url: string | null;
  readonly hostname: string | null;
  readonly supportedHost: boolean;
  readonly conversationId: string;
  readonly status: ProtectionStatus;
  readonly settings: UserSettings;
  readonly capabilities: SiteCapabilities;
}

export type SessionExpirationReason =
  | "tab_closed"
  | "tab_reloaded"
  | "navigation"
  | "conversation_switched"
  | "manual_clear"
  | "panel_closed";

