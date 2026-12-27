import { describe, expect, it } from "vitest";
import {
  LEGACY_STORAGE_KEYS,
  loadUserSettings,
  migrateLegacyStorage,
  saveUserSettings,
  type StorageAdapter,
} from "../src/shared/storage";

function memoryStorage(initial: Record<string, unknown> = {}): StorageAdapter & { snapshot(): Record<string, unknown> } {
  let values = { ...initial };
  return {
    async get(key) { return { [key]: values[key] }; },
    async set(items) { values = { ...values, ...items }; },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) delete values[k];
    },
    snapshot() { return { ...values }; },
  };
}

describe("local settings persistence", () => {
  it("preserves policy choices and masking preferences across pause changes", async () => {
    const storage = memoryStorage();
    await saveUserSettings({
      proUnlocked: true,
      actions: { L1: "mask", L2: "mask", L3: "review", L4: "block" },
      maskOnSend: false,
      autoRehydrate: true,
    }, storage);
    const paused = await saveUserSettings({ paused: true }, storage);
    expect(paused.actions.L3).toBe("review");
    expect(paused.proUnlocked).toBe(false);
    expect(paused.actions.L4).toBe("block");
    expect(paused.maskOnSend).toBe(false);
    const resumed = await saveUserSettings({ paused: false }, storage);
    expect(resumed.actions.L3).toBe("review");
    expect(resumed.proUnlocked).toBe(false);
    expect(resumed.actions.L4).toBe("block");
    expect(resumed.maskOnSend).toBe(false);
    expect((await loadUserSettings(storage)).paused).toBe(false);
  });

  it("defaults Pro access to locked and language to English", async () => {
    expect((await loadUserSettings(memoryStorage())).proUnlocked).toBe(false);
    expect((await loadUserSettings(memoryStorage())).language).toBe("en");
  });

  it("never trusts a persisted Pro boolean and strips legacy nested level keys", async () => {
    const stored = memoryStorage({
      "silentRedact.settings.v1": {
        proUnlocked: true,
        enabledLevels: { L1: false, L2: true },
        levels: ["L1"],
        activeTier: "free",
        sensitivityLevels: { L1: true },
        language: "fr",
      },
    });
    const settings = await loadUserSettings(stored);
    expect(settings.proUnlocked).toBe(false);
    expect(settings.language).toBe("fr");
    const persisted = stored.snapshot()["silentRedact.settings.v1"] as Record<string, unknown>;
    expect(persisted).not.toHaveProperty("enabledLevels");
    expect(persisted).not.toHaveProperty("levels");
    expect(persisted).not.toHaveProperty("activeTier");
    expect(persisted).not.toHaveProperty("sensitivityLevels");
  });

  it("migrates legacy top-level and nested keys on startup without breaking existing users", async () => {
    const stored = memoryStorage({
      levels: { L1: true, L2: false },
      activeTier: "pro",
      sensitivityLevels: ["L1", "L2"],
      "silentRedact.settings.v1": {
        paused: true,
        language: "es",
        maskOnSend: true,
        autoRehydrate: false,
        actions: { L1: "mask", L2: "mask", L3: "review", L4: "block" },
        glossary: ["Project-Orion"],
        historyEnabled: false,
        levels: ["L1", "L2"],
        activeTier: "free",
        sensitivityLevels: { L1: true },
        enabledLevels: { L1: false, L2: true, L3: true, L4: true },
      },
    });

    const migrated = await migrateLegacyStorage(stored);
    const snapshot = stored.snapshot();
    for (const legacyKey of LEGACY_STORAGE_KEYS) {
      expect(snapshot).not.toHaveProperty(legacyKey);
    }
    const saved = snapshot["silentRedact.settings.v1"] as Record<string, unknown>;
    expect(saved).not.toHaveProperty("levels");
    expect(saved).not.toHaveProperty("activeTier");
    expect(saved).not.toHaveProperty("sensitivityLevels");
    expect(saved).not.toHaveProperty("enabledLevels");

    expect(migrated.paused).toBe(true);
    expect(migrated.language).toBe("es");
    expect(migrated.maskOnSend).toBe(true);
    expect(migrated.autoRehydrate).toBe(false);
    expect(migrated.actions).toEqual({ L1: "mask", L2: "mask", L3: "review", L4: "block" });
    expect(migrated.glossary).toEqual(["Project-Orion"]);
    expect(migrated.historyEnabled).toBe(false);
  });

  it("persists a selected UI language locally", async () => {
    const storage = memoryStorage();
    const saved = await saveUserSettings({ language: "ur" }, storage);
    expect(saved.language).toBe("ur");
    expect((await loadUserSettings(storage)).language).toBe("ur");
  });
});
