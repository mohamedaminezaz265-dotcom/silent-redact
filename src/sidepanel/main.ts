import type { ActiveSessionContext, Finding, SessionExpirationReason } from "../shared/contracts";
import { recordActivityEntries } from "../shared/activityHistory";
import { parseRuntimeMessage, sendRuntimeMessage } from "../shared/messaging";
import { SidePanelSessionController } from "./sessionController";

const controller = new SidePanelSessionController();

const statusDot = document.getElementById("status-dot") as HTMLElement;
const statusBadge = document.getElementById("status-badge") as HTMLElement;
const capabilityBadge = document.getElementById("capability-badge") as HTMLElement;
const hostLabel = document.getElementById("host-label") as HTMLElement;
const pausedBanner = document.getElementById("paused-banner") as HTMLElement;
const expiredBanner = document.getElementById("expired-banner") as HTMLElement;
const expiredMessage = document.getElementById("expired-message") as HTMLElement;
const resumeBtn = document.getElementById("resume-btn") as HTMLButtonElement;

const rawPromptEl = document.getElementById("raw-prompt") as HTMLTextAreaElement;
const findingsRow = document.getElementById("findings-row") as HTMLElement;
const maskedPreviewEl = document.getElementById("masked-preview") as HTMLElement;
const vaultCountEl = document.getElementById("vault-count") as HTMLElement;
const copyMaskedBtn = document.getElementById("copy-masked-btn") as HTMLButtonElement;
const sendMaskedBtn = document.getElementById("send-masked-btn") as HTMLButtonElement;
const clearComposerBtn = document.getElementById("clear-composer-btn") as HTMLButtonElement;
const composerFeedback = document.getElementById("composer-feedback") as HTMLElement;

const aiResponseEl = document.getElementById("ai-response") as HTMLTextAreaElement;
const rehydratedOutputEl = document.getElementById("rehydrated-output") as HTMLElement;
const copyRehydratedBtn = document.getElementById("copy-rehydrated-btn") as HTMLButtonElement;
const clearVaultBtn = document.getElementById("clear-vault-btn") as HTMLButtonElement;
const rehydrateFeedback = document.getElementById("rehydrate-feedback") as HTMLElement;
const openOptionsBtn = document.getElementById("open-options-btn") as HTMLButtonElement;
const fileInput = document.getElementById("file-input") as HTMLInputElement;
const fileResultsEl = document.getElementById("file-results") as HTMLElement;

let activeContext: ActiveSessionContext | null = null;
let latestMaskedText = "";
let latestFindings: readonly Finding[] = [];
let latestBlocked = false;

function formatExpirationReason(reason: SessionExpirationReason): string {
  switch (reason) {
    case "tab_closed":
      return "Tab closed — volatile vault cleared.";
    case "tab_reloaded":
      return "Page reloaded — volatile vault cleared.";
    case "navigation":
      return "Navigated to a new page/conversation — volatile vault cleared.";
    case "conversation_switched":
      return "Switched tab/conversation — volatile vault cleared.";
    case "manual_clear":
      return "Vault cleared manually.";
    case "panel_closed":
      return "Side panel closed — volatile vault cleared.";
  }
}

function updateVaultCounter(): void {
  const count = controller.vaultTokenCount;
  vaultCountEl.textContent = `${count} token${count === 1 ? "" : "s"} in volatile vault`;
  clearVaultBtn.disabled = count === 0;
}

function renderStatus(): void {
  const paused = controller.settings.paused;
  statusDot.classList.toggle("paused", paused);
  statusBadge.classList.toggle("paused", paused);
  statusBadge.textContent = paused ? "Standard masking paused" : "Protection active";
  pausedBanner.classList.toggle("hidden", !paused);

  if (activeContext) {
    const caps = activeContext.capabilities;
    hostLabel.textContent = activeContext.hostname
      ? `${activeContext.hostname} • ${caps.label}`
      : "No active AI tab";
    capabilityBadge.textContent = caps.overall;
    capabilityBadge.title = caps.reason ?? `${caps.label} adapter (${caps.overall})`;
    capabilityBadge.classList.toggle("paused", caps.overall === "Unavailable");
  }

  const canOutput = !paused && !latestBlocked && latestMaskedText.trim().length > 0;
  copyMaskedBtn.disabled = !canOutput;
  sendMaskedBtn.disabled =
    !canOutput ||
    !activeContext ||
    activeContext.capabilities.overall === "Unavailable";
}

function renderFindings(counts: Readonly<Record<string, number | undefined>>, blocked: boolean, requiresReview: boolean): void {
  findingsRow.innerHTML = "";
  const entries = Object.entries(counts).filter(([, count]) => (count ?? 0) > 0);
  if (entries.length === 0) {
    const empty = document.createElement("span");
    empty.className = "muted";
    empty.textContent = "No sensitive entities detected yet.";
    findingsRow.appendChild(empty);
    return;
  }

  for (const [type, count] of entries) {
    const chip = document.createElement("span");
    chip.className = `chip${blocked ? " block" : requiresReview ? " review" : ""}`;
    chip.textContent = `${type}: ${count}`;
    findingsRow.appendChild(chip);
  }
}

function runMaskPreview(): void {
  const raw = rawPromptEl.value;
  if (!raw.trim()) {
    latestMaskedText = "";
    latestFindings = [];
    latestBlocked = false;
    maskedPreviewEl.textContent = "Masked output will appear here…";
    renderFindings({}, false, false);
    composerFeedback.textContent = "";
    renderStatus();
    return;
  }

  if (controller.settings.paused) {
    latestMaskedText = "";
    latestBlocked = true;
    maskedPreviewEl.textContent = "Paused / Unprotected — resume protection to mask.";
    renderFindings({}, false, false);
    composerFeedback.textContent = "Fail-closed: unmasked prompts will not be sent.";
    renderStatus();
    return;
  }

  const outcome = controller.maskPrompt(raw);
  latestMaskedText = outcome.result.maskedText;
  latestFindings = outcome.result.findings;
  latestBlocked = outcome.blocked;
  maskedPreviewEl.textContent = outcome.result.maskedText;
  renderFindings(outcome.result.counts, outcome.blocked, outcome.requiresReview);
  updateVaultCounter();

  if (outcome.blocked) {
    composerFeedback.textContent = "Blocked by policy: remove restricted data before sending.";
  } else if (outcome.requiresReview) {
    composerFeedback.textContent = "Review recommended before sending.";
  } else {
    composerFeedback.textContent = "";
  }
  renderStatus();
}

function runRehydrate(): void {
  const response = aiResponseEl.value;
  if (!response.trim()) {
    rehydratedOutputEl.textContent = "Reconstructed output will appear here…";
    rehydrateFeedback.textContent = "";
    return;
  }

  const outcome = controller.rehydrateResponse(response);
  rehydratedOutputEl.textContent = outcome.outputText;
  if (outcome.missingTokens) {
    rehydrateFeedback.textContent =
      "Vault is empty or expired for this conversation; tokens remain masked.";
  } else {
    rehydrateFeedback.textContent =
      outcome.vaultTokenCount > 0
        ? "Reconstructed locally from volatile vault."
        : "";
  }
}

async function refreshContext(): Promise<void> {
  const res = await sendRuntimeMessage<ActiveSessionContext>({
    type: "GET_ACTIVE_SESSION_CONTEXT",
  });
  if (!res.ok) {
    hostLabel.textContent = "Unable to read tab context";
    capabilityBadge.textContent = "Unavailable";
    capabilityBadge.classList.add("paused");
    updateVaultCounter();
    renderStatus();
    return;
  }

  activeContext = res.data;
  controller.setSettings(res.data.settings);
  const changed = controller.setScope({
    tabId: res.data.tabId,
    conversationId: res.data.conversationId,
  });
  if (changed) {
    expiredMessage.textContent = formatExpirationReason("conversation_switched");
    expiredBanner.classList.remove("hidden");
    runRehydrate();
  }
  updateVaultCounter();
  runMaskPreview();
}

rawPromptEl.addEventListener("input", runMaskPreview);
aiResponseEl.addEventListener("input", runRehydrate);

clearComposerBtn.addEventListener("click", () => {
  rawPromptEl.value = "";
  runMaskPreview();
});

clearVaultBtn.addEventListener("click", () => {
  controller.clearCurrentVault("manual_clear");
  updateVaultCounter();
  expiredMessage.textContent = formatExpirationReason("manual_clear");
  expiredBanner.classList.remove("hidden");
  runMaskPreview();
  runRehydrate();
});

resumeBtn.addEventListener("click", () => {
  void sendRuntimeMessage({ type: "SET_PAUSED", paused: false }).then(() => refreshContext());
});

copyMaskedBtn.addEventListener("click", () => {
  if (!latestMaskedText || controller.settings.paused || latestBlocked) return;
  void navigator.clipboard.writeText(latestMaskedText).then(() => {
    composerFeedback.textContent = "Masked prompt copied to clipboard.";
  });
});

copyRehydratedBtn.addEventListener("click", () => {
  const text = rehydratedOutputEl.textContent ?? "";
  if (!text || text === "Reconstructed output will appear here…") return;
  void navigator.clipboard.writeText(text).then(() => {
    rehydrateFeedback.textContent = "Reconstructed output copied.";
  });
});

sendMaskedBtn.addEventListener("click", () => {
  if (!activeContext || !latestMaskedText || controller.settings.paused || latestBlocked) {
    return;
  }
  const entries = controller.buildActivityEntries(
    "prompt",
    latestFindings,
    activeContext.capabilities.overall,
  );
  void recordActivityEntries(entries, controller.settings.historyEnabled);

  void sendRuntimeMessage({
    type: "SEND_MASKED_TO_TAB",
    tabId: activeContext.tabId,
    conversationId: activeContext.conversationId,
    maskedText: latestMaskedText,
  }).then((res) => {
    composerFeedback.textContent = res.ok
      ? "Masked prompt sent to active AI tab."
      : res.error;
  });
});

fileInput.addEventListener("change", () => {
  const files = Array.from(fileInput.files ?? []);
  if (files.length === 0) return;

  if (controller.settings.paused) {
    fileResultsEl.textContent = "Paused / Unprotected: resume protection to scan files.";
    fileInput.value = "";
    return;
  }

  void (async () => {
    const results = await controller.sanitizeFiles(files);
    updateVaultCounter();
    fileResultsEl.innerHTML = "";
    const coverageState = activeContext?.capabilities.overall ?? "Unavailable";

    for (const res of results) {
      const item = document.createElement("div");
      item.className = `file-item${res.ok ? "" : " error"}`;

      const label = document.createElement("span");
      if (res.ok) {
        label.textContent = `${res.aliasName} (${res.maskResult.findings.length} masked)`;
        const entries = controller.buildActivityEntries(
          "file",
          res.maskResult.findings,
          coverageState,
        );
        void recordActivityEntries(entries, controller.settings.historyEnabled);

        const actions = document.createElement("div");
        actions.className = "file-actions";

        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "btn-link";
        copyBtn.textContent = "Copy";
        copyBtn.addEventListener("click", () => {
          void navigator.clipboard.writeText(res.maskResult.maskedText);
        });

        const dlBtn = document.createElement("button");
        dlBtn.type = "button";
        dlBtn.className = "btn-link";
        dlBtn.textContent = "Download";
        dlBtn.addEventListener("click", () => {
          const url = URL.createObjectURL(res.sanitizedBlob);
          const a = document.createElement("a");
          a.href = url;
          a.download = res.aliasName;
          a.click();
          URL.revokeObjectURL(url);
        });

        actions.append(copyBtn, dlBtn);
        item.append(label, actions);
      } else {
        label.textContent = `${res.aliasName}: ${res.error}`;
        item.append(label);
      }
      fileResultsEl.appendChild(item);
    }

    fileInput.value = "";
  })();
});

openOptionsBtn.addEventListener("click", () => {
  void chrome.runtime.openOptionsPage();
});

chrome.runtime.onMessage.addListener((raw) => {
  const msg = parseRuntimeMessage(raw);
  if (!msg) return;

  if (msg.type === "SESSION_EXPIRED") {
    const affected = controller.handleExpiration(msg.tabId, msg.reason, msg.conversationId);
    if (affected) {
      updateVaultCounter();
      expiredMessage.textContent = formatExpirationReason(msg.reason);
      expiredBanner.classList.remove("hidden");
      runRehydrate();
    }
  } else if (msg.type === "PROTECTION_STATUS_CHANGED" || msg.type === "SETTINGS_UPDATED") {
    void refreshContext();
  } else if (msg.type === "CONTENT_CAPABILITIES_CHANGED") {
    if (activeContext && msg.tabId === activeContext.tabId) {
      activeContext = { ...activeContext, capabilities: msg.capabilities };
      renderStatus();
    }
  } else if (msg.type === "CONTENT_AI_RESPONSE") {
    if (
      activeContext &&
      msg.tabId === activeContext.tabId &&
      msg.conversationId === activeContext.conversationId
    ) {
      aiResponseEl.value = msg.responseText;
      runRehydrate();
    }
  }
});

chrome.tabs.onActivated.addListener(() => {
  void refreshContext();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (activeContext && tabId === activeContext.tabId && (changeInfo.url || changeInfo.status === "complete")) {
    void refreshContext();
  }
});

window.addEventListener("pagehide", () => {
  controller.clearAllOnClose();
});

void refreshContext();
