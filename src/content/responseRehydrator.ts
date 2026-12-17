import { rehydrateText } from "../engine/rehydrator";
import { evaluatePageCapabilities } from "./adapters/registry";

const TOKEN_PATTERN =
  /\[(?:EMAIL|PHONE|GOV_ID|HEALTH_DATA|CARD|API_KEY|SECRET|PRIVATE_KEY)_\d+\]/;
const EMAIL_TEXT_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}/;
const EMAIL_TEXT_GLOBAL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}/g;

const SKIPPED_TAGS = new Set(["SCRIPT", "STYLE", "TEXTAREA", "INPUT", "NOSCRIPT", "TEMPLATE"]);
const USER_BUBBLE_SELECTORS = [
  "[data-message-author-role='user']", "[data-role='user']", "[data-message-type='user']",
  "[data-testid='user-message']", "[data-testid*='user-message' i]",
  "user-query", ".user-query", ".user-query-container", "[data-test-id='user-query']",
  ".ds-user-message", ".ds-chat-message-user", ".query-text",
  "[data-testid*='user-query' i]", "[data-content='user-message']", ".from-user",
  ".message-user", "[data-author='user']",
  "[data-testid*='user' i]", "[class*='user-message' i]",
  ".chat-message.user", ".message--user", "[data-sender='user']",
  "[data-side='user']", "[data-testid='user-message-content']",
  "[class*='userMessage' i]", "[class*='message_user' i]",
  "[aria-label*='Votre message' i]", "[aria-label*='Your message' i]",
];
const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

function isUserBubbleElement(element: Element, hostname: string): boolean {
  if (USER_BUBBLE_SELECTORS.some((selector) => element.matches?.(selector))) return true;
  if (hostname.toLowerCase() !== "poe.com" && !hostname.toLowerCase().endsWith(".poe.com")) {
    return false;
  }

  // Poe localizes the user turn label. It may be preceded by UI copy or
  // rendered in a separate direct child, so inspect only this element's local
  // text/children rather than searching all descendants (which could classify
  // a shared conversation root containing assistant output as a user bubble).
  const hasMaskedContent = TOKEN_PATTERN.test(element.textContent ?? "");
  if (!hasMaskedContent) return false;

  const localizedLabel = /\b(?:Votre message|Your message)\b/i;
  const directText = Array.from(element.childNodes)
    .filter((child) => child.nodeType === TEXT_NODE)
    .map((child) => child.nodeValue ?? "")
    .join(" ");
  if (localizedLabel.test(directText)) return true;

  const directChildren = Array.from(element.childNodes).filter(
    (child): child is Element => child.nodeType === ELEMENT_NODE,
  );
  const labelChild = directChildren.find((child) => {
    const text = child.textContent ?? "";
    return localizedLabel.test(text) && !TOKEN_PATTERN.test(text);
  });
  if (!labelChild) return false;

  return directChildren.some(
    (child) => child !== labelChild && TOKEN_PATTERN.test(child.textContent ?? ""),
  );
}

export interface ResponseRehydratorDeps {
  readonly doc: Document;
  readonly getHostname: () => string;
  readonly getVaultSnapshot: () => ReadonlyMap<string, string>;
  readonly isPaused: () => boolean;
  readonly isEnabled?: () => boolean;
}

/**
 * Restores masked tokens inside an assistant response container's text nodes only,
 * preserving Markdown tables, code blocks, and formatting while never touching
 * the user input composer or form controls.
 */
export function rehydrateResponseElement(
  root: Element,
  tokenMap: ReadonlyMap<string, string>,
  composer: Element | null,
  hostname = "",
): number {
  if (tokenMap.size === 0) return 0;
  if (typeof root.normalize === "function") {
    root.normalize();
  }
  let updatedCount = 0;

  function walk(node: Node): void {
    if (composer && node === composer) {
      return;
    }

    if (node.nodeType === ELEMENT_NODE) {
      const tag = (node as Element).tagName?.toUpperCase?.() ?? "";
      if (SKIPPED_TAGS.has(tag)) {
        return;
      }
      if (isUserBubbleElement(node as Element, hostname)) {
        return;
      }
      if ((node as Element).getAttribute?.("contenteditable") === "true") {
        return;
      }
    }

    if (node.nodeType === TEXT_NODE) {
      const original = node.nodeValue ?? "";
      if (TOKEN_PATTERN.test(original) || EMAIL_TEXT_PATTERN.test(original)) {
        const containsToken = TOKEN_PATTERN.test(original);
        const knownTokensRestored = rehydrateText(original, tokenMap);
        const emailValues = new Set(
          Array.from(tokenMap.entries())
            .filter(([token, value]) => /^\[EMAIL_\d+\]$/.test(token) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
            .map(([, value]) => value),
        );
        const soleEmail = emailValues.size === 1 ? Array.from(emailValues)[0] : undefined;
        const restored = soleEmail
          ? containsToken
            ? knownTokensRestored.replace(/\[EMAIL_\d+\]/g, (token) => tokenMap.get(token) ?? soleEmail)
              : knownTokensRestored.replace(EMAIL_TEXT_GLOBAL_PATTERN, (candidate) => {
                  if (candidate === soleEmail) return candidate;
                  const suffixMatch = candidate.match(/([a-z]{2,})([A-Z][a-z]+)$/);
                  const suffix = suffixMatch?.[2] ?? "";
                  return `${soleEmail}${suffix}`;
                })
          : knownTokensRestored;
        if (restored !== original) {
          node.nodeValue = restored;
          updatedCount++;
        }
      }
      return;
    }

    const children = node.childNodes;
    if (!children) return;
    for (let i = 0; i < children.length; i++) {
      walk(children[i]);
    }
  }

  walk(root);
  return updatedCount;
}

export class ResponseRehydratorController {
  readonly #deps: ResponseRehydratorDeps;

  constructor(deps: ResponseRehydratorDeps) {
    this.#deps = deps;
  }

  rehydrateAll(): number {
    if (this.#deps.isPaused() || this.#deps.isEnabled?.() === false) {
      return 0;
    }
    const tokenMap = this.#deps.getVaultSnapshot();
    if (tokenMap.size === 0) return 0;

    const { adapter } = evaluatePageCapabilities(
      this.#deps.getHostname(),
      this.#deps.doc,
    );

    const composer = adapter.findComposer(this.#deps.doc).element;
    const containers = new Set(adapter.findResponseElements(this.#deps.doc));
    for (const selector of [
      "model-response", ".prose", ".markdown", "[data-message-author-role='assistant']",
      "[data-role='assistant']", "[data-testid*='assistant' i]", "[data-testid*='message' i]",
    ]) {
      try { this.#deps.doc.querySelectorAll(selector).forEach(el => containers.add(el)); } catch { /* invalid host selector */ }
    }

    let totalUpdated = 0;
    // Scan the rendered document as a fallback because sites frequently move
    // response content outside adapter-specific roots.
    if (this.#deps.doc.body) containers.add(this.#deps.doc.body);
    for (const container of containers) {
      if (composer && container === composer) {
        continue;
      }
      totalUpdated += rehydrateResponseElement(container, tokenMap, composer, this.#deps.getHostname());
      const visitShadow = (el: Element) => {
        const shadow = el.shadowRoot;
        if (!shadow) return;
        totalUpdated += rehydrateResponseElement(shadow as unknown as Element, tokenMap, composer, this.#deps.getHostname());
        for (const child of Array.from(shadow.querySelectorAll("*"))) visitShadow(child);
      };
      for (const child of Array.from(container.querySelectorAll?.("*") ?? [])) visitShadow(child);
    }
    return totalUpdated;
  }
}
