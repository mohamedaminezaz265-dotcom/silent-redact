import type { SiteCapabilities } from "../../shared/contracts";
import {
  extractLatestText,
  extractMatchingElements,
  findUnambiguousComposer,
  matchesAnySelector,
  writeComposerText,
  type ComposerLookup,
  type InsertResult,
  type SiteAdapter,
} from "./types";

const GENERIC_COMPOSER_SELECTORS = [
  "textarea",
  "input[type='text']",
  "input:not([type])",
  "div[role='textbox'][contenteditable='true']",
  "[role='textbox']",
  "[contenteditable]:not([contenteditable='false'])",
] as const;

const GENERIC_RESPONSE_SELECTORS = [
  "[data-message-author-role='assistant']",
  "[role='article']",
  "main article",
] as const;

/**
 * Automatic fail-closed fallback for permitted non-dedicated sites.
 * Never guesses across ambiguous inputs and always blocks unverified uploads.
 */
export const GENERIC_ADAPTER: SiteAdapter = {
  id: "generic",
  label: "Generic AI Site",

  matches(): boolean {
    return true;
  },

  findComposer(doc: Document): ComposerLookup {
    return findUnambiguousComposer(doc, GENERIC_COMPOSER_SELECTORS);
  },

  findResponseElements(doc: Document): Element[] {
    return extractMatchingElements(doc, GENERIC_RESPONSE_SELECTORS);
  },

  isSendButton(target: Element | null): boolean {
    return matchesAnySelector(target, [
      "button[type='submit']",
      "input[type='submit']",
      "[role='button'][type='submit']",
      "button[data-testid*='send' i]",
      "button[data-testid*='submit' i]",
      "button[title*='send' i]",
      "button[title*='envoyer' i]",
      "button[aria-label*='Send' i]",
      "button[aria-label*='Submit' i]",
      "button[aria-label*='Envoyer' i]",
      "[role='button'][aria-label*='Send' i]",
      "[role='button'][aria-label*='Submit' i]",
      "[role='button'][aria-label*='Envoyer' i]",
    ]);
  },

  detectCapabilities(doc: Document): SiteCapabilities {
    const lookup = findUnambiguousComposer(doc, GENERIC_COMPOSER_SELECTORS);
    if (lookup.ambiguous) {
      return {
        adapterId: "generic",
        label: "Generic AI Site",
        promptInsert: "Unavailable",
        responseCapture: "Unavailable",
        fileUploadGuard: "Unavailable",
        overall: "Unavailable",
        reason: "Multiple ambiguous text fields found; generic adapter failed closed.",
      };
    }
    if (!lookup.element) {
      return {
        adapterId: "generic",
        label: "Generic AI Site",
        promptInsert: "Unavailable",
        responseCapture: "Unavailable",
        fileUploadGuard: "Unavailable",
        overall: "Unavailable",
        reason: "No compatible prompt field found on page.",
      };
    }

    return {
      adapterId: "generic",
      label: "Generic AI Site",
      promptInsert: "Limited",
      responseCapture: "Limited",
      fileUploadGuard: "Unavailable",
      overall: "Limited",
      reason: "Generic fallback active; unverified file uploads are blocked.",
    };
  },

  insertMaskedPrompt(doc: Document, maskedText: string): InsertResult {
    const lookup = findUnambiguousComposer(doc, GENERIC_COMPOSER_SELECTORS);
    if (lookup.ambiguous || !lookup.element) {
      return {
        ok: false,
        error: lookup.ambiguous
          ? "Ambiguous prompt fields on generic site; failing closed."
          : "No unambiguous prompt field found; failing closed.",
      };
    }
    const wrote = writeComposerText(lookup.element, maskedText);
    return wrote
      ? { ok: true }
      : { ok: false, error: "Could not write to prompt field; failing closed." };
  },

  extractLatestResponse(doc: Document): string | null {
    return extractLatestText(doc, GENERIC_RESPONSE_SELECTORS);
  },
};
