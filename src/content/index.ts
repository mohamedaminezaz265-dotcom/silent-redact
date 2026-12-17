import type { SiteCapabilities } from "../shared/contracts";
import { recordActivityEntries } from "../shared/activityHistory";
import { parseRuntimeMessage } from "../shared/messaging";
import { loadUserSettings } from "../shared/storage";
import { evaluatePageCapabilities } from "./adapters/registry";
import { DirectAutoMaskController } from "./directAutoMask";
import { ResponseRehydratorController } from "./responseRehydrator";


const TOKEN_PATTERN =
  /\[(?:EMAIL|PHONE|GOV_ID|HEALTH_DATA|CARD|API_KEY|SECRET|PRIVATE_KEY)_\d+\]/;

let lastResponseText = "";
let lastCapabilitiesKey = "";
let settledScanTimer: number | undefined;
let rehydrateFrame: number | undefined;
let safetyScanInterval: number | undefined;
let safetyScanExpiresAt = 0;
const mutationObservers: MutationObserver[] = [];

function currentConversationId(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

const directAutoMask = new DirectAutoMaskController({
  doc: document,
  getHostname: () => window.location.hostname,
  getConversationId: currentConversationId,
  onActivity: (entries) => {
    void recordActivityEntries(entries, directAutoMask.settings.historyEnabled);
  },
});

const responseRehydrator = new ResponseRehydratorController({
  doc: document,
  getHostname: () => window.location.hostname,
  getVaultSnapshot: () => {
    const snapshot = directAutoMask.getVaultSnapshot();
    return snapshot;
  },
  isPaused: () => directAutoMask.settings.paused,
  isEnabled: () => directAutoMask.settings.autoRehydrate,
});

void loadUserSettings().then((settings) => {
  directAutoMask.setSettings(settings);
});

if (chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes["silentRedact.settings.v1"]?.newValue) void loadUserSettings().then((settings) => directAutoMask.setSettings(settings));
  });
}

function getCapabilities() {
  return evaluatePageCapabilities(window.location.hostname, document);
}

function capabilitiesSignature(caps: SiteCapabilities): string {
  return `${caps.adapterId}:${caps.overall}:${caps.promptInsert}:${caps.responseCapture}:${caps.fileUploadGuard}`;
}

function notifyCapabilitiesIfChanged(caps: SiteCapabilities): void {
  const sig = capabilitiesSignature(caps);
  if (sig === lastCapabilitiesKey) return;
  lastCapabilitiesKey = sig;
  void chrome.runtime
    .sendMessage({
      type: "CONTENT_CAPABILITIES_CHANGED",
      tabId: 0,
      capabilities: caps,
    })
    .catch(() => {
      // Side panel / SW may be inactive; ignore cleanly.
    });
}

function scanForAiResponse(): void {
  const { adapter, capabilities } = getCapabilities();
  notifyCapabilitiesIfChanged(capabilities);

  if (capabilities.responseCapture !== "Unavailable") {
    const latest = adapter.extractLatestResponse(document);
    if (latest && latest !== lastResponseText && TOKEN_PATTERN.test(latest)) {
      lastResponseText = latest;
      void chrome.runtime
        .sendMessage({
          type: "CONTENT_AI_RESPONSE",
          tabId: 0,
          conversationId: currentConversationId(),
          responseText: latest,
        })
        .catch(() => {
          // Side panel may be closed; never store responses in content script.
        });
    }
  }

  // Restore original values locally in assistant DOM text nodes only.
  responseRehydrator.rehydrateAll();
  discardExtensionMutations();
}

function scheduleScan(): void {
  if (rehydrateFrame === undefined) {
    rehydrateFrame = window.requestAnimationFrame(() => {
      rehydrateFrame = undefined;
      responseRehydrator.rehydrateAll();
      discardExtensionMutations();
    });
  }
  if (settledScanTimer !== undefined) {
    window.clearTimeout(settledScanTimer);
  }
  settledScanTimer = window.setTimeout(() => {
    settledScanTimer = undefined;
    scanForAiResponse();
  }, 240);
}

function discardExtensionMutations(): void {
  for (const observer of mutationObservers) observer.takeRecords();
}

function startVaultSafetyScans(): void {
  safetyScanExpiresAt = Date.now() + 5000;
  if (safetyScanInterval !== undefined) return;
  safetyScanInterval = window.setInterval(() => {
    if (Date.now() >= safetyScanExpiresAt || directAutoMask.vaultTokenCount === 0) {
      window.clearInterval(safetyScanInterval);
      safetyScanInterval = undefined;
      return;
    }
    scanForAiResponse();
  }, 1000);
}

function handleSend(event: KeyboardEvent | MouseEvent, trigger: "enter" | "click"): void {
  const outcome = directAutoMask.handleBeforeSend(event, trigger);
  if ((outcome === "masked" || outcome === "clean") && directAutoMask.vaultTokenCount > 0) {
    startVaultSafetyScans();
  }
}

function handleSpaNavigation(): void {
  directAutoMask.onNavigation();
  lastResponseText = "";
  scheduleScan();
}

window.addEventListener("popstate", handleSpaNavigation);
window.addEventListener("hashchange", handleSpaNavigation);
for (const method of ["pushState", "replaceState"] as const) {
  const original = history[method].bind(history);
  history[method] = ((...args: [data: unknown, unused: string, url?: string | URL | null]) => {
    const previous = currentConversationId();
    const result = original(...args);
    if (previous !== currentConversationId()) handleSpaNavigation();
    return result;
  }) as History[typeof method];
}

const SANITIZED_ALIAS_PATTERN = /^attachment_\d+\.(?:txt|csv|json|env|log)$/;

// Fail-closed guard for unverified file uploads.
document.addEventListener(
  "change",
  (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || target.type !== "file") return;
    if (!target.files || target.files.length === 0) return;

    const { capabilities } = getCapabilities();
    const allSanitizedAliases = Array.from(target.files).every((f) =>
      SANITIZED_ALIAS_PATTERN.test(f.name),
    );
    if (capabilities.fileUploadGuard !== "Verified" || !allSanitizedAliases) {
      event.preventDefault();
      event.stopImmediatePropagation();
      target.value = "";
    }
  },
  true,
);

document.addEventListener(
  "drop",
  (event) => {
    if (!event.dataTransfer?.files || event.dataTransfer.files.length === 0) return;
    const { capabilities } = getCapabilities();
    const allSanitizedAliases = Array.from(event.dataTransfer.files).every((f) =>
      SANITIZED_ALIAS_PATTERN.test(f.name),
    );
    if (capabilities.fileUploadGuard !== "Verified" || !allSanitizedAliases) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },
  true,
);

chrome.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
  const message = parseRuntimeMessage(raw);
  if (!message) {
    sendResponse({ ok: false, error: "Invalid message payload." });
    return false;
  }

  if (message.type === "GET_TAB_CAPABILITIES") {
    const { capabilities } = getCapabilities();
    lastCapabilitiesKey = capabilitiesSignature(capabilities);
    sendResponse({ ok: true, data: capabilities });
    return false;
  }

  if (message.type === "CONTENT_GET_VAULT_SUMMARY") {
    sendResponse({ ok: true, data: directAutoMask.getVaultSummary() });
    return false;
  }
  if (message.type === "CONTENT_CLEAR_VAULT") {
    directAutoMask.clearVault();
    sendResponse({ ok: true, data: { cleared: true } });
    return false;
  }

  if (message.type === "CONTENT_INSERT_MASKED_PROMPT") {
    const { adapter, capabilities } = getCapabilities();
    if (
      capabilities.promptInsert === "Unavailable" ||
      capabilities.overall === "Unavailable"
    ) {
      sendResponse({
        ok: false,
        error:
          capabilities.reason ??
          "Prompt insertion is unavailable on this page; failing closed.",
      });
      return false;
    }

    const result = adapter.insertMaskedPrompt(document, message.maskedText);
    sendResponse(
      result.ok
        ? { ok: true, data: { inserted: true } }
        : { ok: false, error: result.error ?? "Failed to insert masked prompt." },
    );
    return false;
  }

  return false;
});

// Direct auto-masking on paste and before sending (Enter / Send button).
document.addEventListener(
  "paste",
  (event) => {
    directAutoMask.handlePaste(event);
  },
  true,
);

document.addEventListener(
  "keydown",
  (event) => {
    handleSend(event, "enter");
  },
  true,
);

document.addEventListener(
  "click",
  (event) => {
    handleSend(event, "click");
  },
  true,
);

// Last-chance guard for native form submission, including Enter/send routes
// that bypass a site's expected button or keyboard handlers.
document.addEventListener(
  "submit",
  (event) => {
    const outcome = directAutoMask.handleBeforeSend(event as SubmitEvent, "submit");
    if ((outcome === "masked" || outcome === "clean") && directAutoMask.vaultTokenCount > 0) {
      startVaultSafetyScans();
    }
  },
  true,
);

window.addEventListener("pagehide", () => {
  directAutoMask.clearVault();
});

const observedRoots = new WeakSet<Node>();

function observeRoot(root: Node): void {
  if (observedRoots.has(root)) return;
  observedRoots.add(root);
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const added of Array.from(record.addedNodes)) {
        if (added.nodeType === Node.ELEMENT_NODE) observeOpenShadowTrees(added as Element);
      }
    }
    scheduleScan();
  });
  mutationObservers.push(observer);
  observer.observe(root, { childList: true, subtree: true, characterData: true });
  if (root.nodeType === Node.ELEMENT_NODE) {
    observeOpenShadowTrees(root as Element);
  } else if (typeof (root as ParentNode).querySelectorAll === "function") {
    (root as ParentNode).querySelectorAll("*").forEach((element) => {
      if (element.shadowRoot) observeRoot(element.shadowRoot);
    });
  }
}

function observeOpenShadowTrees(root: Element): void {
  if (root.shadowRoot) observeRoot(root.shadowRoot);
  root.querySelectorAll("*").forEach((element) => {
    if (element.shadowRoot) observeRoot(element.shadowRoot);
  });
}

if (document.body) {
  observeRoot(document.body);
  scheduleScan();
} else {
  document.addEventListener("DOMContentLoaded", () => {
    if (!document.body) return;
    observeRoot(document.body);
    scheduleScan();
  }, { once: true });
}
