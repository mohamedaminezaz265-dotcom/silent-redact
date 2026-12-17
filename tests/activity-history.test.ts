import { describe, expect, it } from "vitest";
import {
  clearActivityHistory,
  loadActivityHistory,
  recordActivityEntries,
  SEVEN_DAYS_MS,
} from "../src/shared/activityHistory";
import type { StorageAdapter } from "../src/shared/storage";
import { SidePanelSessionController } from "../src/sidepanel/sessionController";

function createMemoryStorage(): { adapter: StorageAdapter; dump: () => string } {
  const store: Record<string, unknown> = {};
  return {
    adapter: {
      get: async (key) => ({ [key]: store[key] }),
      set: async (items) => {
        Object.assign(store, items);
      },
    },
    dump: () => JSON.stringify(store),
  };
}

describe("7-day local metadata activity history & local glossary", () => {
  it("records only metadata (zero raw prompts, values, tokens, filenames, or URLs) and prunes >7 days", async () => {
    const { adapter, dump } = createMemoryStorage();
    const now = 1_700_000_000_000;
    const eightDaysAgo = now - SEVEN_DAYS_MS - 1000;

    await recordActivityEntries(
      [
        {
          timestamp: eightDaysAgo,
          source: "prompt",
          category: "EMAIL",
          level: "L1",
          count: 1,
          action: "mask",
          coverageState: "Verified",
        },
        {
          timestamp: now - 60_000,
          source: "file",
          category: "API_KEY",
          level: "L4",
          count: 2,
          action: "block",
          coverageState: "Verified",
        },
      ],
      true,
      adapter,
      now,
    );

    const loaded = await loadActivityHistory(adapter, now);
    expect(loaded).toHaveLength(1);
    expect(loaded[0]).toEqual({
      timestamp: now - 60_000,
      source: "file",
      category: "API_KEY",
      level: "L4",
      count: 2,
      action: "block",
      coverageState: "Verified",
    });

    const serialized = dump();
    expect(serialized).not.toContain("http");
    expect(serialized).not.toContain("[API_KEY_1]");
  });

  it("respects disable toggle and clear control", async () => {
    const { adapter } = createMemoryStorage();
    const now = 1_700_000_000_000;

    await recordActivityEntries(
      [
        {
          timestamp: now,
          source: "prompt",
          category: "EMAIL",
          level: "L1",
          count: 1,
          action: "mask",
          coverageState: "Verified",
        },
      ],
      false,
      adapter,
      now,
    );
    expect(await loadActivityHistory(adapter, now)).toHaveLength(0);

    await recordActivityEntries(
      [
        {
          timestamp: now,
          source: "prompt",
          category: "EMAIL",
          level: "L1",
          count: 1,
          action: "mask",
          coverageState: "Verified",
        },
      ],
      true,
      adapter,
      now,
    );
    expect(await loadActivityHistory(adapter, now)).toHaveLength(1);

    await clearActivityHistory(adapter);
    expect(await loadActivityHistory(adapter, now)).toHaveLength(0);
  });

  it("builds metadata-only activity entries from SidePanelSessionController with local glossary", () => {
    const controller = new SidePanelSessionController();
    controller.setScope({ tabId: 2, conversationId: "c2" });
    controller.setSettings({
      paused: false,
      proUnlocked: true,
      proLicense: "",
      language: "en",
      enabledLevels: { L1: true, L2: true, L3: true, L4: true },
      maskOnSend: true,
      autoRehydrate: true,
      actions: { L1: "mask", L2: "mask", L3: "mask", L4: "review" },
      glossary: ["SecretProjectX"],
      historyEnabled: true,
    });

    const composed = controller.maskPrompt("Contact alice@example.com on SecretProjectX");
    expect(composed.result.maskedText).toBe("Contact [EMAIL_1] on [SECRET_1]");

    const entries = controller.buildActivityEntries(
      "prompt",
      composed.result.findings,
      "Verified",
      123456,
    );
    const json = JSON.stringify(entries);
    expect(json).not.toContain("alice@example.com");
    expect(json).not.toContain("SecretProjectX");
    expect(json).not.toContain("[EMAIL_1]");
    expect(entries).toHaveLength(2);
  });
});
