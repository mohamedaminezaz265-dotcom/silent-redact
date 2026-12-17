import type { AdapterId, SiteCapabilities } from "../../shared/contracts";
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

interface DedicatedAdapterConfig {
  readonly id: Exclude<AdapterId, "generic">;
  readonly label: string;
  readonly hosts: readonly string[];
  readonly composerSelectors: readonly string[];
  readonly responseSelectors: readonly string[];
  readonly sendButtonSelectors: readonly string[];
}

function createDedicatedAdapter(config: DedicatedAdapterConfig): SiteAdapter {
  return {
    id: config.id,
    label: config.label,

    matches(hostname: string): boolean {
      const lower = hostname.toLowerCase();
      return config.hosts.some(
        (host) => lower === host || lower.endsWith(`.${host}`),
      );
    },

    findComposer(doc: Document): ComposerLookup {
      return findUnambiguousComposer(doc, config.composerSelectors);
    },

    findResponseElements(doc: Document): Element[] {
      return extractMatchingElements(doc, config.responseSelectors);
    },

    isSendButton(target: Element | null): boolean {
      return matchesAnySelector(target, config.sendButtonSelectors);
    },

    detectCapabilities(doc: Document): SiteCapabilities {
      const lookup = findUnambiguousComposer(doc, config.composerSelectors);
      if (lookup.ambiguous) {
        return {
          adapterId: config.id,
          label: config.label,
          promptInsert: "Unavailable",
          responseCapture: "Unavailable",
          fileUploadGuard: "Unavailable",
          overall: "Unavailable",
          reason: "Multiple ambiguous prompt fields detected (fail-closed).",
        };
      }
      if (!lookup.element) {
        return {
          adapterId: config.id,
          label: config.label,
          promptInsert: "Unavailable",
          responseCapture: "Limited",
          fileUploadGuard: "Verified",
          overall: "Unavailable",
          reason: "Prompt composer not found on page.",
        };
      }

      const hasResponseTarget = config.responseSelectors.some(
        (sel) => doc.querySelector(sel) !== null,
      );

      return {
        adapterId: config.id,
        label: config.label,
        promptInsert: "Verified",
        responseCapture: hasResponseTarget ? "Verified" : "Limited",
        fileUploadGuard: "Verified",
        overall: hasResponseTarget ? "Verified" : "Limited",
        reason: hasResponseTarget
          ? undefined
          : "Composer ready; awaiting first assistant response.",
      };
    },

    insertMaskedPrompt(doc: Document, maskedText: string): InsertResult {
      const lookup = findUnambiguousComposer(doc, config.composerSelectors);
      if (lookup.ambiguous || !lookup.element) {
        return {
          ok: false,
          error: lookup.ambiguous
            ? "Ambiguous prompt fields detected; failing closed."
            : "Prompt composer not found; failing closed.",
        };
      }
      const wrote = writeComposerText(lookup.element, maskedText);
      return wrote
        ? { ok: true }
        : { ok: false, error: "Unsupported composer element; failing closed." };
    },

    extractLatestResponse(doc: Document): string | null {
      return extractLatestText(doc, config.responseSelectors);
    },
  };
}

export const DEDICATED_ADAPTERS: readonly SiteAdapter[] = [
  createDedicatedAdapter({
    id: "chatgpt",
    label: "ChatGPT",
    hosts: ["chatgpt.com", "chat.openai.com"],
    composerSelectors: [
      "#prompt-textarea",
      "textarea[data-id='root']",
      "div.ProseMirror[contenteditable='true']",
      "div.ProseMirror[contenteditable='plaintext-only']",
      "div[role='textbox'][contenteditable='plaintext-only']",
    ],
    responseSelectors: [
      "[data-message-author-role='assistant'] .markdown",
      "[data-message-author-role='assistant']",
      "article[data-testid^='conversation-turn-'] [data-message-author-role='assistant']",
    ],
    sendButtonSelectors: [
      "button[type='submit']",
      "button[data-testid='send-button']",
      "button[aria-label*='Send' i]",
    ],
  }),
  createDedicatedAdapter({
    id: "claude",
    label: "Claude",
    hosts: ["claude.ai"],
    composerSelectors: [
      "div.ProseMirror[contenteditable='true']",
      "div.ProseMirror[contenteditable='plaintext-only']",
      "[contenteditable='true'][aria-label*='Claude' i]",
      "fieldset [contenteditable='true']",
    ],
    responseSelectors: [
      "[data-is-streaming='false'] .font-claude-message",
      ".font-claude-message",
      ".font-claude-response",
      "[data-testid='assistant-message']",
    ],
    sendButtonSelectors: [
      "button[type='submit']",
      "button[aria-label*='Send' i]",
      "fieldset button[type='button']",
    ],
  }),
  createDedicatedAdapter({
    id: "gemini",
    label: "Gemini",
    hosts: ["gemini.google.com"],
    composerSelectors: [
      "rich-textarea .ql-editor[contenteditable='true']",
      "rich-textarea .ql-editor[contenteditable='plaintext-only']",
      ".ql-editor[contenteditable='true']",
      ".ql-editor[contenteditable='plaintext-only']",
      "div[role='textbox'][contenteditable='true']",
      "div[role='textbox'][contenteditable='plaintext-only']",
    ],
    responseSelectors: [
      "model-response .markdown",
      "message-content .markdown",
      ".model-response-text",
      "model-response",
    ],
    sendButtonSelectors: [
      "button[type='submit']",
      "button.send-button",
      "button[aria-label*='Send' i]",
    ],
  }),
  createDedicatedAdapter({
    id: "perplexity",
    label: "Perplexity",
    hosts: ["perplexity.ai"],
    composerSelectors: [
      "textarea[placeholder*='Ask' i]",
      "textarea[autofocus]",
      "div[role='textbox'][contenteditable='true']",
      "div[role='textbox'][contenteditable='plaintext-only']",
    ],
    responseSelectors: [".prose", "[data-testid='answer']", "main article"],
    sendButtonSelectors: [
      "button[type='submit']",
      "button[aria-label*='Submit' i]",
      "button[aria-label*='Send' i]",
    ],
  }),
  createDedicatedAdapter({
    id: "copilot",
    label: "Microsoft Copilot",
    hosts: ["copilot.microsoft.com"],
    composerSelectors: [
      "textarea#userInput",
      "textarea[name='searchbox']",
      "div[role='textbox'][contenteditable='true']",
      "div[role='textbox'][contenteditable='plaintext-only']",
    ],
    responseSelectors: [
      "[data-content='ai-message']",
      ".ac-textBlock",
      "[data-testid='bot-message']",
    ],
    sendButtonSelectors: [
      "button[type='submit']",
      "button[aria-label*='Submit' i]",
      "button[aria-label*='Send' i]",
    ],
  }),
  createDedicatedAdapter({
    id: "deepseek",
    label: "DeepSeek",
    hosts: ["chat.deepseek.com"],
    composerSelectors: [
      "textarea#chat-input",
      "textarea[placeholder*='DeepSeek' i]",
      "textarea",
      "[contenteditable='plaintext-only']",
    ],
    responseSelectors: [
      ".ds-markdown",
      "[data-role='assistant']",
      ".markdown-body",
    ],
    sendButtonSelectors: [
      "button[type='submit']",
      "div[role='button'][aria-label*='Send' i]",
      "button[aria-label*='Send' i]",
    ],
  }),
];
