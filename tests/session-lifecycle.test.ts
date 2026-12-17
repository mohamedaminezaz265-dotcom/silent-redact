import { describe, expect, it } from "vitest";
import { SidePanelSessionController } from "../src/sidepanel/sessionController";
import { DEFAULT_USER_SETTINGS } from "../src/shared/storage";

describe("side panel volatile session lifecycle", () => {
  it("masks locally and reconstructs AI responses without persisting mappings", () => {
    const controller = new SidePanelSessionController();
    controller.setScope({ tabId: 10, conversationId: "https://chatgpt.com/c/1" });

    const composed = controller.maskPrompt("Send report to alice@example.com");
    expect(composed.result.maskedText).toBe("Send report to [EMAIL_1]");
    expect(composed.vaultTokenCount).toBe(1);
    expect(composed.blocked).toBe(false);

    const rehydrated = controller.rehydrateResponse("Sent to [EMAIL_1].");
    expect(rehydrated.outputText).toBe("Sent to alice@example.com.");
    expect(rehydrated.missingTokens).toBe(false);
  });

  it("clears volatile vault on conversation switch, reload expiration, and panel close", () => {
    const controller = new SidePanelSessionController();
    controller.setScope({ tabId: 10, conversationId: "https://chatgpt.com/c/1" });
    controller.maskPrompt("Contact bob@example.com");
    expect(controller.vaultTokenCount).toBe(1);

    // Conversation switch clears prior vault
    controller.setScope({ tabId: 10, conversationId: "https://chatgpt.com/c/2" });
    expect(controller.vaultTokenCount).toBe(0);
    expect(controller.lastExpirationReason).toBe("conversation_switched");

    // New conversation masks and then expires on reload
    controller.maskPrompt("Contact carol@example.com");
    expect(controller.vaultTokenCount).toBe(1);
    const affected = controller.handleExpiration(10, "tab_reloaded");
    expect(affected).toBe(true);
    expect(controller.vaultTokenCount).toBe(0);

    const afterExpiry = controller.rehydrateResponse("Reply for [EMAIL_1]");
    expect(afterExpiry.outputText).toBe("Reply for [EMAIL_1]");
    expect(afterExpiry.missingTokens).toBe(true);

    // Panel close clears everything
    controller.maskPrompt("Contact dave@example.com");
    controller.clearAllOnClose();
    expect(controller.vaultTokenCount).toBe(0);
    expect(controller.lastExpirationReason).toBe("panel_closed");
  });

  it("enforces block policy floor in Safe Composer", () => {
    const controller = new SidePanelSessionController();
    controller.setScope({ tabId: 5, conversationId: "conv" });
    controller.setSettings({
      ...DEFAULT_USER_SETTINGS,
      actions: { L1: "mask", L2: "mask", L3: "mask", L4: "block" },
    });

    const outcome = controller.maskPrompt("Key sk-1234567890123456789012");
    expect(outcome.strongestAction).toBe("block");
    expect(outcome.blocked).toBe(true);
  });
});
