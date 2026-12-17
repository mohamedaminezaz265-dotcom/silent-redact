import {
  scanFileBatch,
  type FileScanResult,
  type ScannableFile,
} from "../engine/fileScanner";
import { maskForSession } from "../engine/maskForSession";
import { resolveAction, type Action } from "../engine/policyFloor";
import { rehydrateText } from "../engine/rehydrator";
import { SessionVault } from "../engine/sessionVault";
import type {
  ActivityEntry,
  ActivitySource,
  CapabilityStatus,
  EntityType,
  Finding,
  MaskResult,
  RiskLevel,
  SessionExpirationReason,
  SessionScope,
  UserSettings,
} from "../shared/contracts";
import { DEFAULT_USER_SETTINGS } from "../shared/storage";

const TOKEN_PATTERN =
  /\[(?:EMAIL|PHONE|GOV_ID|HEALTH_DATA|CARD|API_KEY|SECRET|PRIVATE_KEY)_\d+\]/;

export interface ComposeOutcome {
  readonly result: MaskResult;
  readonly strongestAction: Action;
  readonly blocked: boolean;
  readonly requiresReview: boolean;
  readonly vaultTokenCount: number;
}

export interface RehydrateOutcome {
  readonly outputText: string;
  readonly missingTokens: boolean;
  readonly vaultTokenCount: number;
}

/**
 * Owns the volatile SessionVault inside the Side Panel only.
 * Never persists mappings or exposes them to the Service Worker.
 */
export class SidePanelSessionController {
  readonly #vault = new SessionVault();
  #scope: SessionScope = { tabId: 0, conversationId: "default" };
  #settings: UserSettings = DEFAULT_USER_SETTINGS;
  #lastExpirationReason: SessionExpirationReason | null = null;

  get scope(): SessionScope {
    return this.#scope;
  }

  get settings(): UserSettings {
    return this.#settings;
  }

  get lastExpirationReason(): SessionExpirationReason | null {
    return this.#lastExpirationReason;
  }

  get vaultTokenCount(): number {
    return this.#vault.snapshot(this.#scope).size;
  }

  setSettings(settings: UserSettings): void {
    this.#settings = settings;
  }

  /** Switches active scope and clears previous conversation mappings if scope changed. */
  setScope(nextScope: SessionScope): boolean {
    const changed =
      this.#scope.tabId !== nextScope.tabId ||
      this.#scope.conversationId !== nextScope.conversationId;
    if (changed) {
      this.#vault.clearConversation(this.#scope);
      this.#scope = nextScope;
      this.#lastExpirationReason = "conversation_switched";
    }
    return changed;
  }

  handleExpiration(
    tabId: number,
    reason: SessionExpirationReason,
    conversationId?: string,
  ): boolean {
    if (tabId !== this.#scope.tabId) {
      this.#vault.clearTab(tabId);
      return false;
    }
    if (conversationId && conversationId !== this.#scope.conversationId) {
      this.#vault.clearConversation({ tabId, conversationId });
      return false;
    }
    this.#vault.clearTab(tabId);
    this.#lastExpirationReason = reason;
    return true;
  }

  clearCurrentVault(reason: SessionExpirationReason = "manual_clear"): void {
    this.#vault.clearConversation(this.#scope);
    this.#lastExpirationReason = reason;
  }

  clearAllOnClose(): void {
    this.#vault.clearAll();
    this.#lastExpirationReason = "panel_closed";
  }

  maskPrompt(rawText: string): ComposeOutcome {
    const result = maskForSession(rawText, this.#scope, this.#vault, {
      glossary: this.#settings.glossary,
    });

    let strongestAction: Action = "mask";
    let blocked = false;
    let requiresReview = false;

    for (const finding of result.findings) {
      const action = resolveAction(
        finding.level,
        this.#settings.actions[finding.level],
      );
      if (action === "block") {
        blocked = true;
        strongestAction = "block";
      } else if (action === "review" && strongestAction !== "block") {
        requiresReview = true;
        strongestAction = "review";
      }
    }

    if (result.findings.length > 0) {
      this.#lastExpirationReason = null;
    }

    return {
      result,
      strongestAction,
      blocked,
      requiresReview,
      vaultTokenCount: this.vaultTokenCount,
    };
  }

  rehydrateResponse(responseText: string): RehydrateOutcome {
    const snapshot = this.#vault.snapshot(this.#scope);
    const outputText = rehydrateText(responseText, snapshot);
    const missingTokens = snapshot.size === 0 && TOKEN_PATTERN.test(responseText);
    return {
      outputText,
      missingTokens,
      vaultTokenCount: snapshot.size,
    };
  }

  async sanitizeFiles(files: readonly ScannableFile[]): Promise<FileScanResult[]> {
    const results = await scanFileBatch(files, this.#scope, this.#vault, {
      glossary: this.#settings.glossary,
    });
    if (results.some((r) => r.ok && r.maskResult.findings.length > 0)) {
      this.#lastExpirationReason = null;
    }
    return results;
  }

  buildActivityEntries(
    source: ActivitySource,
    findings: readonly Finding[],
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
        source,
        category: item.category,
        level: item.level,
        count: item.count,
        action: resolveAction(item.level, this.#settings.actions[item.level]),
        coverageState,
      });
    }
    return entries;
  }
}
