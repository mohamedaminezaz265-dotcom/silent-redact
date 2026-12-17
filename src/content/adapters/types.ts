import type { AdapterId, SiteCapabilities } from "../../shared/contracts";

export interface InsertResult {
  readonly ok: boolean;
  readonly error?: string;
}

export interface SiteAdapter {
  readonly id: AdapterId;
  readonly label: string;
  matches(hostname: string): boolean;
  detectCapabilities(doc: Document): SiteCapabilities;
  findComposer(doc: Document): ComposerLookup;
  findResponseElements(doc: Document): Element[];
  isSendButton(target: Element | null): boolean;
  insertMaskedPrompt(doc: Document, maskedText: string): InsertResult;
  extractLatestResponse(doc: Document): string | null;
}

export function isElementUsable(el: Element): boolean {
  if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") {
    return false;
  }
  if (el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") {
    return false;
  }
  if ((el.getAttribute("contenteditable") ?? "").toLowerCase() === "false") {
    return false;
  }
  const styleAttr = el.getAttribute("style") ?? "";
  if (/display\s*:\s*none/i.test(styleAttr) || /visibility\s*:\s*hidden/i.test(styleAttr)) {
    return false;
  }
  return true;
}

export interface ComposerLookup {
  readonly element: Element | null;
  readonly ambiguous: boolean;
}

/**
 * Finds a single unambiguous composer element.
 * Fails closed (ambiguous = true) if a selector matches more than one usable element.
 */
export function findUnambiguousComposer(
  doc: Document,
  selectors: readonly string[],
): ComposerLookup {
  for (const selector of selectors) {
    const matches = Array.from(doc.querySelectorAll(selector)).filter(isElementUsable);
    if (matches.length === 1) {
      return { element: matches[0], ambiguous: false };
    }
    if (matches.length > 1) {
      return { element: null, ambiguous: true };
    }
  }
  return { element: null, ambiguous: false };
}

export function readComposerText(el: Element): string {
  const tag = el.tagName.toUpperCase();
  if (tag === "TEXTAREA" || tag === "INPUT") {
    return (el as HTMLTextAreaElement | HTMLInputElement).value ?? "";
  }
  return el.textContent ?? "";
}

export function writeComposerText(el: Element, maskedText: string): boolean {
  const tag = el.tagName.toUpperCase();
  if (tag === "TEXTAREA" || tag === "INPUT") {
    const input = el as HTMLTextAreaElement | HTMLInputElement;
    const view = el.ownerDocument?.defaultView;
    const constructor = tag === "TEXTAREA" ? view?.HTMLTextAreaElement : view?.HTMLInputElement;
    const nativeSetter = constructor
      ? Object.getOwnPropertyDescriptor(constructor.prototype, "value")?.set
      : undefined;
    // Bypass framework-installed own setters (notably React's value tracker),
    // then dispatch input so the framework observes the changed native value.
    if (nativeSetter) nativeSetter.call(input, maskedText);
    else input.value = maskedText;
    dispatchInputEvents(el);
    return readComposerText(el) === maskedText;
  }

  if (isEditableComposer(el)) {
    const doc = el.ownerDocument;
    const selection = doc.getSelection?.();
    if (selection && typeof doc.execCommand === "function") {
      try {
        (el as HTMLElement).focus({ preventScroll: true });
        const range = doc.createRange();
        range.selectNodeContents(el);
        selection.removeAllRanges();
        selection.addRange(range);
        if (doc.execCommand("insertText", false, maskedText)) {
          return readComposerText(el) === maskedText;
        }
      } catch {
        // Some browser/editor combinations reject execCommand; use the
        // synchronous DOM + input-event path below and verify the result.
      }
    }
    el.textContent = maskedText;
    dispatchInputEvents(el);
    return readComposerText(el) === maskedText;
  }

  return false;
}

export function isEditableComposer(el: Element): boolean {
  const tag = el.tagName.toUpperCase();
  if (tag === "TEXTAREA") return true;
  if (tag === "INPUT") {
    const type = (el.getAttribute("type") ?? "text").toLowerCase();
    return !["button", "submit", "reset", "checkbox", "radio", "file", "image"].includes(type);
  }
  const editable = el.getAttribute("contenteditable");
  return (editable !== null && editable.toLowerCase() !== "false") ||
    el.getAttribute("role") === "textbox" ||
    (el as HTMLElement).isContentEditable === true;
}

export function insertTextAtSelection(
  doc: Document,
  el: Element,
  text: string,
): boolean {
  const tag = el.tagName.toUpperCase();
  if (tag === "TEXTAREA" || tag === "INPUT") {
    const input = el as HTMLTextAreaElement | HTMLInputElement;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    if (typeof input.setRangeText === "function") {
      input.setRangeText(text, start, end, "end");
    } else {
      input.value = input.value.slice(0, start) + text + input.value.slice(end);
    }
    dispatchInputEvents(el);
    return true;
  }

  if (
    el.getAttribute("contenteditable") === "true" ||
    el.getAttribute("role") === "textbox"
  ) {
    if (typeof doc.execCommand === "function") {
      const inserted = doc.execCommand("insertText", false, text);
      if (inserted) {
        dispatchInputEvents(el);
        return true;
      }
    }
    const existing = el.textContent ?? "";
    el.textContent = existing + text;
    dispatchInputEvents(el);
    return true;
  }

  return false;
}

export function matchesAnySelector(
  target: Element | null,
  selectors: readonly string[],
): boolean {
  let current: Element | null = target;
  while (current) {
    for (const sel of selectors) {
      if (typeof current.matches === "function" && current.matches(sel)) {
        return true;
      }
    }
    // Sites often render icon-only send buttons with different classes. Use
    // their accessible metadata as a fallback for both dedicated and generic
    // adapters, while only considering actual button controls.
    const isButton = current.tagName.toUpperCase() === "BUTTON" ||
      current.getAttribute("role") === "button" ||
      current.getAttribute("type") === "submit";
    const sendAware = selectors.some((selector) => /send|submit/i.test(selector));
    if (isButton && sendAware) {
      if (current.getAttribute("type") === "submit") return true;
      const metadata = [
        current.getAttribute("aria-label"),
        current.getAttribute("title"),
        current.getAttribute("data-testid"),
        current.textContent,
      ].filter(Boolean).join(" ");
      if (/send|submit|arrow[-_ ]?up/i.test(metadata)) return true;
    }
    current = current.parentElement;
  }
  return false;
}

function dispatchInputEvents(el: Element): void {
  const view = el.ownerDocument?.defaultView;
  const InputEventCtor = view?.InputEvent;
  if (InputEventCtor) {
    el.dispatchEvent(new InputEventCtor("input", {
      bubbles: true,
      composed: true,
      inputType: "insertReplacementText",
    }));
  } else {
    const EventCtor = view?.Event ?? Event;
    el.dispatchEvent(new EventCtor("input", { bubbles: true, composed: true }));
  }
  const EventCtor = view?.Event ?? Event;
  el.dispatchEvent(new EventCtor("change", { bubbles: true }));
}

export function extractMatchingElements(
  doc: Document,
  selectors: readonly string[],
): Element[] {
  const seen = new Set<Element>();
  const result: Element[] = [];
  for (const selector of selectors) {
    for (const el of Array.from(doc.querySelectorAll(selector))) {
      if (isElementUsable(el) && !seen.has(el)) {
        seen.add(el);
        result.push(el);
      }
    }
  }
  return result;
}

export function extractLatestText(
  doc: Document,
  selectors: readonly string[],
): string | null {
  for (const selector of selectors) {
    const nodes = Array.from(doc.querySelectorAll(selector)).filter(isElementUsable);
    for (let i = nodes.length - 1; i >= 0; i--) {
      const text = (nodes[i].textContent ?? "").trim();
      if (text.length > 0) return text;
    }
  }
  return null;
}
