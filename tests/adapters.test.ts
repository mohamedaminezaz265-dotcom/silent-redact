import { describe, expect, it } from "vitest";
import {
  evaluatePageCapabilities,
  resolveAdapterForHost,
} from "../src/content/adapters/registry";
import { writeComposerText } from "../src/content/adapters/types";
import { isSupportedAiHost } from "../src/shared/storage";

interface MockElementSpec {
  readonly tagName: string;
  readonly attrs?: Record<string, string>;
  readonly textContent?: string;
}

class MockElement {
  readonly tagName: string;
  readonly attrs: Record<string, string>;
  value = "";
  textContent: string | null;
  dispatchedEvents: string[] = [];
  readonly ownerDocument = { defaultView: { Event } };

  constructor(spec: MockElementSpec) {
    this.tagName = spec.tagName.toUpperCase();
    this.attrs = spec.attrs ?? {};
    this.textContent = spec.textContent ?? "";
  }

  hasAttribute(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.attrs, name);
  }

  getAttribute(name: string): string | null {
    return this.attrs[name] ?? null;
  }

  matches(selector: string): boolean {
    if (selector.includes("aria-label*='Envoyer'")) {
      return this.tagName === "BUTTON" && /envoyer/i.test(this.attrs["aria-label"] ?? "");
    }
    return false;
  }

  dispatchEvent(event: Event): boolean {
    this.dispatchedEvents.push(event.type);
    return true;
  }
}

function createMockDocument(selectorMap: Record<string, MockElement[]>): Document {
  return {
    querySelector(selector: string) {
      return selectorMap[selector]?.[0] ?? null;
    },
    querySelectorAll(selector: string) {
      return selectorMap[selector] ?? [];
    },
  } as unknown as Document;
}

describe("site adapters and generic fallback", () => {
  it("resolves dedicated adapters for verified sites and generic fallback for added AI platforms", () => {
    expect(resolveAdapterForHost("chatgpt.com").id).toBe("chatgpt");
    expect(resolveAdapterForHost("chat.openai.com").id).toBe("chatgpt");
    expect(resolveAdapterForHost("claude.ai").id).toBe("claude");
    expect(resolveAdapterForHost("gemini.google.com").id).toBe("gemini");
    expect(resolveAdapterForHost("perplexity.ai").id).toBe("perplexity");
    expect(resolveAdapterForHost("copilot.microsoft.com").id).toBe("copilot");
    expect(resolveAdapterForHost("chat.deepseek.com").id).toBe("deepseek");
    for (const host of ["poe.com", "chat.mistral.ai", "grok.com"]) {
      expect(isSupportedAiHost(host)).toBe(true);
      expect(resolveAdapterForHost(host).id).toBe("generic");
    }
    expect(resolveAdapterForHost("internal-ai.corp.example").id).toBe("generic");
  });

  it("reports Verified for dedicated adapter with composer + response and inserts safely", () => {
    const composer = new MockElement({ tagName: "TEXTAREA" });
    const response = new MockElement({
      tagName: "DIV",
      textContent: "Hello [EMAIL_1]",
    });
    const doc = createMockDocument({
      "#prompt-textarea": [composer],
      "[data-message-author-role='assistant'] .markdown": [response],
    });

    const { adapter, capabilities } = evaluatePageCapabilities("chatgpt.com", doc);
    expect(capabilities.overall).toBe("Verified");
    expect(capabilities.promptInsert).toBe("Verified");
    expect(capabilities.responseCapture).toBe("Verified");
    expect(capabilities.fileUploadGuard).toBe("Verified");

    const insertRes = adapter.insertMaskedPrompt(doc, "Check [EMAIL_1]");
    expect(insertRes.ok).toBe(true);
    expect(composer.value).toBe("Check [EMAIL_1]");
    expect(composer.dispatchedEvents).toEqual(["input", "change"]);
    expect(adapter.extractLatestResponse(doc)).toBe("Hello [EMAIL_1]");
  });

  it("automatically downgrades to Limited when no response exists yet", () => {
    const composer = new MockElement({
      tagName: "DIV",
      attrs: { contenteditable: "true" },
    });
    const doc = createMockDocument({
      "div.ProseMirror[contenteditable='true']": [composer],
    });

    const { adapter, capabilities } = evaluatePageCapabilities("claude.ai", doc);
    expect(capabilities.overall).toBe("Limited");
    expect(capabilities.promptInsert).toBe("Verified");
    expect(capabilities.responseCapture).toBe("Limited");

    const insertRes = adapter.insertMaskedPrompt(doc, "Masked [API_KEY_1]");
    expect(insertRes.ok).toBe(true);
    expect(composer.textContent).toBe("Masked [API_KEY_1]");
  });

  it("fails closed (Unavailable) when multiple ambiguous composers exist", () => {
    const doc = createMockDocument({
      textarea: [
        new MockElement({ tagName: "TEXTAREA" }),
        new MockElement({ tagName: "TEXTAREA" }),
      ],
    });

    const { adapter, capabilities } = evaluatePageCapabilities("unknown-ai.example", doc);
    expect(adapter.id).toBe("generic");
    expect(capabilities.overall).toBe("Unavailable");
    expect(capabilities.promptInsert).toBe("Unavailable");
    expect(capabilities.fileUploadGuard).toBe("Unavailable");

    const insertRes = adapter.insertMaskedPrompt(doc, "Should not insert");
    expect(insertRes.ok).toBe(false);
  });

  it("supports unambiguous Generic Adapter with Limited status and blocked uploads", () => {
    const composer = new MockElement({ tagName: "TEXTAREA" });
    const doc = createMockDocument({ textarea: [composer] });

    const { adapter, capabilities } = evaluatePageCapabilities("custom-llm.example", doc);
    expect(capabilities.overall).toBe("Limited");
    expect(capabilities.promptInsert).toBe("Limited");
    expect(capabilities.fileUploadGuard).toBe("Unavailable");
    expect(adapter.insertMaskedPrompt(doc, "Safe [PHONE_1]").ok).toBe(true);
    expect(composer.value).toBe("Safe [PHONE_1]");
  });

  it("recognizes generic icon send buttons by accessible metadata", () => {
    const sendButton = new MockElement({
      tagName: "BUTTON",
      attrs: { "aria-label": "Submit prompt" },
    });
    const doc = createMockDocument({ textarea: [new MockElement({ tagName: "TEXTAREA" })] });
    const { adapter } = evaluatePageCapabilities("grok.com", doc);
    expect(adapter.isSendButton(sendButton as unknown as Element)).toBe(true);
  });

  it("recognizes Poe's localized Envoyer control", () => {
    const sendButton = new MockElement({ tagName: "BUTTON", attrs: { "aria-label": "Envoyer le message" } });
    const doc = createMockDocument({ textarea: [new MockElement({ tagName: "TEXTAREA" })] });
    const { adapter } = evaluatePageCapabilities("poe.com", doc);
    expect(adapter.isSendButton(sendButton as unknown as Element)).toBe(true);
  });

  it("discovers plaintext-only composers on generic sites and recognizes unnamed submit controls", () => {
    const composer = new MockElement({ tagName: "DIV", attrs: { contenteditable: "plaintext-only" } });
    const doc = createMockDocument({
      "[contenteditable]:not([contenteditable='false'])": [composer],
    });
    const { adapter, capabilities } = evaluatePageCapabilities("poe.com", doc);
    expect(capabilities.promptInsert).toBe("Limited");
    expect(adapter.findComposer(doc).element).toBe(composer as unknown as Element);
    expect(adapter.isSendButton(new MockElement({ tagName: "BUTTON", attrs: { type: "submit" } }) as unknown as Element)).toBe(true);
  });

  it("uses the native textarea value setter before dispatching framework input", () => {
    let domValue = "Raw draft";
    let frameworkSetterCalls = 0;
    let inputEvents = 0;
    class NativeTextArea {
      get value(): string { return domValue; }
      set value(value: string) { domValue = value; }
    }
    const element = {
      tagName: "TEXTAREA",
      ownerDocument: {
        defaultView: {
          HTMLTextAreaElement: NativeTextArea,
          Event,
        },
      },
      get value() { return domValue; },
      set value(value: string) { frameworkSetterCalls++; domValue = value; },
      getAttribute: () => null,
      dispatchEvent: (event: Event) => {
        if (event.type === "input") inputEvents++;
        return true;
      },
    };

    expect(writeComposerText(element as unknown as Element, "[EMAIL_1]")).toBe(true);
    expect(domValue).toBe("[EMAIL_1]");
    expect(frameworkSetterCalls).toBe(0);
    expect(inputEvents).toBe(1);
  });
});
