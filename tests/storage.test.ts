import { describe, expect, it } from "vitest";
import { loadUserSettings, saveUserSettings, type StorageAdapter } from "../src/shared/storage";

function memoryStorage(initial: Record<string, unknown> = {}): StorageAdapter {
  let values = { ...initial };
  return {
    async get(key) { return { [key]: values[key] }; },
    async set(items) { values = { ...values, ...items }; },
  };
}

describe("local settings persistence", () => {
  it("preserves L3/L4 policy choices and masking preferences across pause changes", async () => {
    const storage = memoryStorage();
    await saveUserSettings({
      proUnlocked: true,
      enabledLevels: { L1: false, L2: true, L3: true, L4: true },
      actions: { L1: "mask", L2: "mask", L3: "review", L4: "block" },
      maskOnSend: false,
      autoRehydrate: true,
    }, storage);
    const paused = await saveUserSettings({ paused: true }, storage);
    expect(paused.actions.L3).toBe("review");
    expect(paused.proUnlocked).toBe(false);
    expect(paused.enabledLevels.L1).toBe(false);
    expect(paused.actions.L4).toBe("block");
    expect(paused.maskOnSend).toBe(false);
    const resumed = await saveUserSettings({ paused: false }, storage);
    expect(resumed.actions.L3).toBe("review");
    expect(resumed.proUnlocked).toBe(false);
    expect(resumed.enabledLevels.L1).toBe(false);
    expect(resumed.actions.L4).toBe("block");
    expect(resumed.maskOnSend).toBe(false);
    expect((await loadUserSettings(storage)).paused).toBe(false);
  });

  it("defaults Pro access to locked", async () => {
    expect((await loadUserSettings(memoryStorage())).proUnlocked).toBe(false);
    expect((await loadUserSettings(memoryStorage())).language).toBe("en");
  });

  it("never trusts a persisted Pro boolean and keeps free levels enabled", async () => {
    const stored = memoryStorage({ "silentRedact.settings.v1": { proUnlocked: true, enabledLevels: { L1: true, L2: true } } });
    const settings = await loadUserSettings(stored);
    expect(settings.proUnlocked).toBe(false);
    expect(settings.enabledLevels.L1).toBe(true);
    expect(settings.enabledLevels.L2).toBe(true);
  });

  it("persists a selected UI language locally", async () => {
    const storage = memoryStorage();
    const saved = await saveUserSettings({ language: "ur" }, storage);
    expect(saved.language).toBe("ur");
    expect((await loadUserSettings(storage)).language).toBe("ur");
  });
});
