import type {
  ActivityEntry,
  ActivitySource,
  CapabilityStatus,
  EntityType,
  PolicyAction,
  RiskLevel,
} from "./contracts";
import type { StorageAdapter } from "./storage";

const HISTORY_STORAGE_KEY = "silentRedact.activityHistory.v1";
export const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_HISTORY_ENTRIES = 500;

const VALID_SOURCES = new Set<ActivitySource>(["prompt", "file"]);
const VALID_CATEGORIES = new Set<EntityType>([
  "EMAIL",
  "PHONE",
  "GOV_ID",
  "HEALTH_DATA",
  "CARD",
  "API_KEY",
  "SECRET",
  "PRIVATE_KEY",
]);
const VALID_LEVELS = new Set<RiskLevel>(["L1", "L2", "L3", "L4"]);
const VALID_ACTIONS = new Set<PolicyAction>(["mask", "review", "block"]);
const VALID_COVERAGE = new Set<CapabilityStatus>([
  "Verified",
  "Limited",
  "Unavailable",
]);

function defaultStorageAdapter(): StorageAdapter {
  return {
    get: (key) => chrome.storage.local.get(key),
    set: (items) => chrome.storage.local.set(items),
  };
}

function sanitizeEntry(raw: unknown): ActivityEntry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (
    typeof r.timestamp !== "number" ||
    !Number.isFinite(r.timestamp) ||
    r.timestamp <= 0 ||
    !VALID_SOURCES.has(r.source as ActivitySource) ||
    !VALID_CATEGORIES.has(r.category as EntityType) ||
    !VALID_LEVELS.has(r.level as RiskLevel) ||
    typeof r.count !== "number" ||
    !Number.isInteger(r.count) ||
    r.count <= 0 ||
    !VALID_ACTIONS.has(r.action as PolicyAction) ||
    !VALID_COVERAGE.has(r.coverageState as CapabilityStatus)
  ) {
    return null;
  }

  // Construct a fresh object with only allowed metadata fields.
  return {
    timestamp: r.timestamp,
    source: r.source as ActivitySource,
    category: r.category as EntityType,
    level: r.level as RiskLevel,
    count: r.count,
    action: r.action as PolicyAction,
    coverageState: r.coverageState as CapabilityStatus,
  };
}

export function pruneHistoryEntries(
  entries: readonly unknown[],
  now = Date.now(),
): ActivityEntry[] {
  const cutoff = now - SEVEN_DAYS_MS;
  return entries
    .map(sanitizeEntry)
    .filter((e): e is ActivityEntry => e !== null && e.timestamp >= cutoff)
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, MAX_HISTORY_ENTRIES);
}

export async function loadActivityHistory(
  adapter: StorageAdapter = defaultStorageAdapter(),
  now = Date.now(),
): Promise<ActivityEntry[]> {
  const stored = await adapter.get(HISTORY_STORAGE_KEY);
  const rawList = Array.isArray(stored[HISTORY_STORAGE_KEY])
    ? stored[HISTORY_STORAGE_KEY]
    : [];
  const pruned = pruneHistoryEntries(rawList, now);
  if (pruned.length !== rawList.length) {
    await adapter.set({ [HISTORY_STORAGE_KEY]: pruned });
  }
  return pruned;
}

export async function recordActivityEntries(
  newEntries: readonly ActivityEntry[],
  enabled: boolean,
  adapter: StorageAdapter = defaultStorageAdapter(),
  now = Date.now(),
): Promise<ActivityEntry[]> {
  if (!enabled || newEntries.length === 0) {
    return loadActivityHistory(adapter, now);
  }
  const existing = await loadActivityHistory(adapter, now);
  const combined = pruneHistoryEntries([...newEntries, ...existing], now);
  await adapter.set({ [HISTORY_STORAGE_KEY]: combined });
  return combined;
}

export async function clearActivityHistory(
  adapter: StorageAdapter = defaultStorageAdapter(),
): Promise<void> {
  await adapter.set({ [HISTORY_STORAGE_KEY]: [] });
}
