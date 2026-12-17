import { resolveAction, type Action } from "../engine/policyFloor";
import { verifyProLicense } from "./license";
import {
  SUPPORTED_AI_HOSTS,
  type ProtectionStatus,
  type RiskLevel,
  type UserSettings,
} from "./contracts";

const SETTINGS_STORAGE_KEY = "silentRedact.settings.v1";

export const DEFAULT_USER_SETTINGS: UserSettings = {
  paused: false,
  proUnlocked: false,
  proLicense: "",
  language: "en",
  enabledLevels: { L1: true, L2: true, L3: true, L4: true },
  maskOnSend: true,
  autoRehydrate: true,
  actions: {
    L1: "mask",
    L2: "mask",
    L3: "mask",
    L4: "mask",
  },
  glossary: [],
  historyEnabled: true,
};

const RISK_LEVELS: readonly RiskLevel[] = ["L1", "L2", "L3", "L4"];
const VALID_ACTIONS = new Set<Action>(["allow", "mask", "review", "block"]);
const LANGUAGES = new Set(["en", "zh-CN", "hi", "es", "ar", "fr", "bn", "pt", "ru", "ur", "id", "de", "ja", "mr", "tr"]);

function normalizeAction(value: unknown): Action | undefined {
  return typeof value === "string" && VALID_ACTIONS.has(value as Action)
    ? (value as Action)
    : undefined;
}

/** Enforces the immutable local L1-L4 floor so stored settings can never weaken protection. */
export function normalizeUserSettings(raw: unknown): UserSettings {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rawActions = (input.actions && typeof input.actions === "object"
    ? input.actions
    : {}) as Record<string, unknown>;

  const actions = {} as Record<RiskLevel, Action>;
  for (const level of RISK_LEVELS) {
    actions[level] = resolveAction(level, normalizeAction(rawActions[level]));
  }

  const glossary = Array.isArray(input.glossary)
    ? Array.from(
        new Set(
          input.glossary
            .filter((term): term is string => typeof term === "string")
            .map((term) => term.trim())
            .filter((term) => term.length >= 2 && term.length <= 120),
        ),
      )
    : [];

  return {
    paused: Boolean(input.paused),
    // Persisted entitlement flags are untrusted and never grant Pro.
    proUnlocked: false,
    proLicense: typeof input.proLicense === "string" ? input.proLicense.slice(0, 16_384) : "",
    language: typeof input.language === "string" && LANGUAGES.has(input.language) ? input.language as UserSettings["language"] : "en",
    enabledLevels: {
      L1: typeof (input.enabledLevels as Record<string, unknown> | undefined)?.L1 === "boolean" ? (input.enabledLevels as Record<string, boolean>).L1 : true,
      L2: typeof (input.enabledLevels as Record<string, unknown> | undefined)?.L2 === "boolean" ? (input.enabledLevels as Record<string, boolean>).L2 : true,
      L3: typeof (input.enabledLevels as Record<string, unknown> | undefined)?.L3 === "boolean" ? (input.enabledLevels as Record<string, boolean>).L3 : true,
      L4: typeof (input.enabledLevels as Record<string, unknown> | undefined)?.L4 === "boolean" ? (input.enabledLevels as Record<string, boolean>).L4 : true,
    },
    maskOnSend: typeof input.maskOnSend === "boolean" ? input.maskOnSend : true,
    autoRehydrate: typeof input.autoRehydrate === "boolean" ? input.autoRehydrate : true,
    actions,
    glossary,
    historyEnabled:
      typeof input.historyEnabled === "boolean" ? input.historyEnabled : true,
  };
}

export function getProtectionStatus(settings: UserSettings): ProtectionStatus {
  return settings.paused ? "paused" : "active";
}

export function isSupportedAiHost(hostname: string | null): boolean {
  if (!hostname) return false;
  const lower = hostname.toLowerCase();
  return SUPPORTED_AI_HOSTS.some(
    (allowed) => lower === allowed || lower.endsWith(`.${allowed}`),
  );
}

export function deriveConversationId(urlString: string | null): string {
  if (!urlString) return "default";
  try {
    const url = new URL(urlString);
    return `${url.origin}${url.pathname}`;
  } catch {
    return "default";
  }
}

export interface StorageAdapter {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

function defaultStorageAdapter(): StorageAdapter {
  return {
    get: (key) => chrome.storage.local.get(key),
    set: (items) => chrome.storage.local.set(items),
  };
}

export async function loadUserSettings(
  adapter: StorageAdapter = defaultStorageAdapter(),
): Promise<UserSettings> {
  const stored = await adapter.get(SETTINGS_STORAGE_KEY);
  const settings = normalizeUserSettings(stored[SETTINGS_STORAGE_KEY]);
  return { ...settings, proUnlocked: await verifyProLicense(settings.proLicense) };
}

export async function saveUserSettings(
  patch: Partial<UserSettings>,
  adapter: StorageAdapter = defaultStorageAdapter(),
): Promise<UserSettings> {
  const current = await loadUserSettings(adapter);
  const merged = normalizeUserSettings({
    paused: patch.paused ?? current.paused,
    proUnlocked: false,
    proLicense: patch.proLicense ?? current.proLicense,
    language: patch.language ?? current.language,
    enabledLevels: patch.enabledLevels ? { ...current.enabledLevels, ...patch.enabledLevels } : current.enabledLevels,
    maskOnSend: patch.maskOnSend ?? current.maskOnSend,
    autoRehydrate: patch.autoRehydrate ?? current.autoRehydrate,
    actions: patch.actions ? { ...current.actions, ...patch.actions } : current.actions,
    glossary: patch.glossary ?? current.glossary,
    historyEnabled: patch.historyEnabled ?? current.historyEnabled,
  });
  // Store the signed artifact, never a trusted true entitlement bit.
  await adapter.set({ [SETTINGS_STORAGE_KEY]: { ...merged, proUnlocked: false } });
  return { ...merged, proUnlocked: await verifyProLicense(merged.proLicense) };
}

export async function loadManagedPolicyRaw(): Promise<string | null> {
  try {
    if (!chrome?.storage?.managed) return null;
    const data = await chrome.storage.managed.get("policyPackage");
    return typeof data.policyPackage === "string" && data.policyPackage.trim().length > 0
      ? data.policyPackage
      : null;
  } catch {
    return null;
  }
}
