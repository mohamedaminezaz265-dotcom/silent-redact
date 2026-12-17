import { maskForSession } from "../engine/maskForSession";
import { resolveAction } from "../engine/policyFloor";
import { SessionVault } from "../engine/sessionVault";
import type {
  ActivityEntry,
  CapabilityStatus,
  EntityType,
  Finding,
  RiskLevel,
  SessionScope,
  UserSettings,
} from "../shared/contracts";
import { DEFAULT_USER_SETTINGS } from "../shared/storage";
import { evaluatePageCapabilities } from "./adapters/registry";
import {
  insertTextAtSelection,
  isEditableComposer,
  readComposerText,
  writeComposerText,
} from "./adapters/types";

export type AutoMaskOutcome =
  | "ignored"
  | "clean"
  | "masked"
  | "blocked"
  | "paused"
  | "unavailable"
  | "failed";

export interface DirectAutoMaskDeps {
  readonly doc: Document;
  readonly getHostname: () => string;
  readonly getConversationId: () => string;
  readonly onActivity?: (entries: readonly ActivityEntry[]) => void;
}

interface SharedVaultState {
  readonly vault: SessionVault;
  activeConversationId: string;
}

const vaultsByWindow = new WeakMap<Window, Map<string, SharedVaultState>>();

function isNewChatConversationId(convId: string): boolean {
  try {
    const path = new URL(convId).pathname.replace(/\/+$/, "") || "/";
    return new Set([
      "/", "/new", "/app", "/chat", "/search", "/a/chat/s",
    ]).has(path);
  } catch {
    return false;
  }
}

function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

function showMaskedToast(doc: Document, count: number): void {
  if (!doc.body || count < 1) return;
  const toast = doc.createElement("div");
  toast.textContent = `Silent Redact: ${count} item${count === 1 ? "" : "s"} masked`;
  toast.setAttribute("role", "status");
  toast.setAttribute("aria-live", "polite");
  Object.assign(toast.style, {
    position: "fixed", right: "16px", bottom: "16px", zIndex: "2147483647",
    padding: "10px 14px", borderRadius: "8px", background: "#202124", color: "#fff",
    font: "13px system-ui, sans-serif", boxShadow: "0 2px 12px #0004", pointerEvents: "none",
  });
  doc.body.appendChild(toast);
  doc.defaultView?.setTimeout(() => toast.remove(), 2200);
}

function showReviewToast(doc: Document): void {
  if (!doc.body) return;
  const toast = doc.createElement("div");
  toast.textContent = "Sensitive content was masked. Review the draft, then send again.";
  toast.setAttribute("role", "status");
  toast.setAttribute("aria-live", "assertive");
  Object.assign(toast.style, {
    position: "fixed", right: "16px", bottom: "16px", zIndex: "2147483647",
    padding: "10px 14px", borderRadius: "8px", background: "#202124", color: "#fff",
    font: "13px system-ui, sans-serif", boxShadow: "0 2px 12px #0004",
  });
  doc.body.appendChild(toast);
  doc.defaultView?.setTimeout(() => toast.remove(), 4000);
}

function isTargetInElement(target: EventTarget | null, container: Element): boolean {
  if (!target || typeof (target as Node).nodeType !== "number") return false;
  const node = target as Node;
  return node === container || (typeof container.contains === "function" && container.contains(node));
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Node).nodeType !== "number") return false;
  let current: Element | null = (target as Node).nodeType === 1
    ? target as Element
    : (target as Node).parentElement;
  while (current) {
    if (isEditableComposer(current)) return true;
    current = current.parentElement;
  }
  return false;
}

function buildActivity(
  findings: readonly Finding[],
  settings: UserSettings,
  coverageState: CapabilityStatus,
  now = Date.now(),
): ActivityEntry[] {
  const grouped = new Map<string, { category: EntityType; level: RiskLevel; count: number }>();
  for (const f of findings) {
    const key = `${f.type}:${f.level}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.count++;
    } else {
      grouped.set(key, { category: f.type, level: f.level, count: 1 });
    }
  }
  const entries: ActivityEntry[] = [];
  for (const item of grouped.values()) {
    entries.push({
      timestamp: now,
      source: "prompt",
      category: item.category,
      level: item.level,
      count: item.count,
      action: resolveAction(item.level, settings.actions[item.level]),
      coverageState,
    });
  }
  return entries;
}

/**
 * Synchronous, fail-closed direct auto-masking for AI site inputs.
 * Keeps all token mappings strictly in volatile memory (SessionVault).
 */
export class DirectAutoMaskController {
  readonly #vault: SessionVault;
  readonly #deps: DirectAutoMaskDeps;
  readonly #sharedVaultState: SharedVaultState;
  #settings: UserSettings = DEFAULT_USER_SETTINGS;
  #activeConversationId: string;

  constructor(deps: DirectAutoMaskDeps) {
    this.#deps = deps;
    const initialConversationId = deps.getConversationId();
    let origin: string;
    try {
      origin = new URL(initialConversationId).origin;
    } catch {
      origin = deps.getHostname();
    }
    const view = deps.doc.defaultView;
    let vaultByOrigin = view ? vaultsByWindow.get(view) : undefined;
    if (view && !vaultByOrigin) {
      vaultByOrigin = new Map();
      vaultsByWindow.set(view, vaultByOrigin);
    }
    const shared = vaultByOrigin?.get(origin);
    if (shared) {
      this.#sharedVaultState = shared;
      this.#vault = shared.vault;
      this.#activeConversationId = shared.activeConversationId;
    } else {
      this.#vault = new SessionVault();
      this.#activeConversationId = initialConversationId;
      this.#sharedVaultState = {
        vault: this.#vault,
        activeConversationId: initialConversationId,
      };
      vaultByOrigin?.set(origin, this.#sharedVaultState);
    }
    this.currentScope();
  }

  get vaultTokenCount(): number {
    return this.#vault.snapshot(this.currentScope()).size;
  }

  getVaultSnapshot(): ReadonlyMap<string, string> {
    return this.#vault.snapshot(this.currentScope());
  }

  getVaultSummary() {
    const summary: { totalTokens: number; byCategory: Partial<Record<EntityType, number>> } = { totalTokens: 0, byCategory: {} };
    for (const token of this.getVaultSnapshot().keys()) {
      const category = /^\[([A-Z_]+)_\d+\]$/.exec(token)?.[1] as EntityType | undefined;
      if (!category) continue;
      summary.totalTokens++;
      summary.byCategory[category] = (summary.byCategory[category] ?? 0) + 1;
    }
    return summary;
  }

  get settings(): UserSettings {
    return this.#settings;
  }

  setSettings(settings: UserSettings): void {
    this.#settings = settings;
  }

  clearVault(): void {
    this.#vault.clearAll();
  }

  onNavigation(): void {
    this.currentScope();
  }

  private currentScope(): SessionScope {
    const convId = this.#deps.getConversationId();
    if (convId !== this.#activeConversationId) {
      const prevScope: SessionScope = {
        tabId: 0,
        conversationId: this.#activeConversationId,
      };
      const destinationPath = new URL(convId).pathname.replace(/\/+$/, "") || "/";
      const destinationSegments = destinationPath.split("/").filter(Boolean);
      const startsAtNewChatRoot = isNewChatConversationId(this.#activeConversationId);
      const destinationIsNewChatRoot = isNewChatConversationId(convId);
      const isConversationDestination = destinationSegments.length >= 2;
      const preserveNewChatVault =
        sameOrigin(this.#activeConversationId, convId) &&
        startsAtNewChatRoot &&
        (destinationIsNewChatRoot || isConversationDestination);

      if (preserveNewChatVault) {
        const snapshot = this.#vault.snapshot(prevScope);
        this.#vault.clearAll();
        const nextScope: SessionScope = { tabId: 0, conversationId: convId };
        for (const [token, original] of snapshot) {
          this.#vault.put(nextScope, token, original);
        }
      } else {
        this.#vault.clearAll();
      }
      this.#activeConversationId = convId;
      this.#sharedVaultState.activeConversationId = convId;
    }
    return { tabId: 0, conversationId: convId };
  }

  handlePaste(event: ClipboardEvent): AutoMaskOutcome {
    const { adapter, capabilities } = evaluatePageCapabilities(
      this.#deps.getHostname(),
      this.#deps.doc,
    );
    const lookup = adapter.findComposer(this.#deps.doc);
    if (lookup.ambiguous || !lookup.element) {
      return "unavailable";
    }
    if (!isTargetInElement(event.target, lookup.element)) {
      return "ignored";
    }
    if (this.#settings.paused) {
      return "paused";
    }
    if (
      capabilities.overall === "Unavailable" ||
      capabilities.promptInsert === "Unavailable"
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return "unavailable";
    }

    // Keep the user's draft intact while typing/pasting. Masking is performed
    // synchronously at the send boundary immediately before submission.
    return "ignored";
  }

  handleBeforeSend(
    event: KeyboardEvent | MouseEvent | SubmitEvent,
    trigger: "enter" | "click" | "submit",
  ): AutoMaskOutcome {
    const { adapter, capabilities } = evaluatePageCapabilities(
      this.#deps.getHostname(),
      this.#deps.doc,
    );
    const lookup = adapter.findComposer(this.#deps.doc);

    if (trigger === "enter") {
      const ke = event as KeyboardEvent;
      if (ke.key !== "Enter" || ke.shiftKey || ke.isComposing) {
        return "ignored";
      }
      if (!lookup.element || !isTargetInElement(event.target, lookup.element)) {
        if (isEditableTarget(event.target)) {
          event.preventDefault();
          event.stopImmediatePropagation();
          return "unavailable";
        }
        return "ignored";
      }
    } else if (trigger === "click") {
      const targetNode = event.target as Node | null;
      const targetEl = targetNode?.nodeType === 1
        ? targetNode as Element
        : targetNode?.parentElement ?? null;
      if (!adapter.isSendButton(targetEl)) {
        if (isPotentialSubmitControl(targetEl) && lookup.element && readComposerText(lookup.element).trim()) {
          event.preventDefault();
          event.stopImmediatePropagation();
          return "unavailable";
        }
        return "ignored";
      }
    } else {
      // A submit event is the final browser-level send boundary. If the form
      // doesn't contain the detected composer, it is an unrelated form.
      const form = event.target as HTMLFormElement | null;
      if (form && lookup.element && typeof form.contains === "function" && !form.contains(lookup.element)) {
        return "ignored";
      }
    }

    if (
      lookup.ambiguous ||
      !lookup.element ||
      capabilities.overall === "Unavailable" ||
      capabilities.promptInsert === "Unavailable"
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return "unavailable";
    }

    const currentText = readComposerText(lookup.element);
    if (!currentText.trim()) {
      return "ignored";
    }
    try {
      const scope = this.currentScope();
      const result = maskForSession(currentText, scope, this.#vault, {
        glossary: this.#settings.glossary,
        includeLevels: [
          ...(!this.#settings.paused && this.#settings.maskOnSend
            ? (["L1", "L2"] as const).filter((level) => this.#settings.enabledLevels[level])
            : []),
          ...(this.#settings.proUnlocked ? (["L3", "L4"] as const) : []),
        ],
      });

      if (result.findings.length === 0) {
        // A previous send may have left tokenized text in a framework-backed
        // editor. Re-dispatch it at every send boundary so app state cannot
        // retain an older raw value while the DOM shows placeholders.
        if (/\[(?:EMAIL|PHONE|GOV_ID|HEALTH_DATA|CARD|API_KEY|SECRET|PRIVATE_KEY)_\d+\]/.test(currentText)) {
          const wrote = writeComposerText(lookup.element, currentText);
          if (!wrote || readComposerText(lookup.element) !== currentText) {
            event.preventDefault();
            event.stopImmediatePropagation();
            return "failed";
          }
          return "masked";
        }
        return "clean";
      }

      const actions = result.findings.map((f) => resolveAction(f.level, this.#settings.actions[f.level]));
      const hasBlock = actions.includes("block");
      const needsReview = actions.includes("review");
      if (hasBlock) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return "blocked";
      }

      const wrote = writeComposerText(lookup.element, result.maskedText);
      if (!wrote || readComposerText(lookup.element) !== result.maskedText) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return "failed";
      }
      if (needsReview) {
        event.preventDefault();
        event.stopImmediatePropagation();
        showReviewToast(this.#deps.doc);
        return "blocked";
      }
      showMaskedToast(this.#deps.doc, result.findings.length);

      if (this.#settings.historyEnabled && this.#deps.onActivity) {
        this.#deps.onActivity(
          buildActivity(result.findings, this.#settings, capabilities.overall),
        );
      }
      return "masked";
    } catch {
      event.preventDefault();
      event.stopImmediatePropagation();
      return "failed";
    }
  }
}

function isPotentialSubmitControl(target: Element | null): boolean {
  let current = target;
  while (current) {
    const tag = current.tagName.toUpperCase();
    if (tag === "BUTTON" || current.getAttribute("role") === "button" ||
      (tag === "INPUT" && ["submit", "image"].includes((current.getAttribute("type") ?? "").toLowerCase()))) {
      return true;
    }
    current = current.parentElement;
  }
  return false;
}
