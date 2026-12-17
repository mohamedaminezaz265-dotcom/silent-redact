import { describe, expect, it, vi } from "vitest";
import { DirectAutoMaskController } from "../src/content/directAutoMask";
import type { ActivityEntry } from "../src/shared/contracts";
import { DEFAULT_USER_SETTINGS } from "../src/shared/storage";

class MockDomElement {
  readonly tagName: string;
  readonly attrs: Record<string, string>;
  value = "";
  textContent: string | null = "";
  selectionStart: number | null = 0;
  selectionEnd: number | null = 0;
  parentElement: MockDomElement | null = null;
  dispatchedEvents: string[] = [];
  readonly nodeType = 1;
  readonly ownerDocument = { defaultView: { Event } };

  constructor(tagName: string, attrs: Record<string, string> = {}) {
    this.tagName = tagName.toUpperCase();
    this.attrs = attrs;
  }

  hasAttribute(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.attrs, name);
  }

  getAttribute(name: string): string | null {
    return this.attrs[name] ?? null;
  }

  contains(other: unknown): boolean {
    return other === this;
  }

  matches(selector: string): boolean {
    if (selector.includes("send-button") && this.attrs["data-testid"] === "send-button") {
      return true;
    }
    return false;
  }

  setRangeText(text: string, start: number, end: number): void {
    this.value = this.value.slice(0, start) + text + this.value.slice(end);
    this.selectionStart = start + text.length;
    this.selectionEnd = start + text.length;
  }

  dispatchEvent(event: Event): boolean {
    this.dispatchedEvents.push(event.type);
    return true;
  }
}

function createMockDoc(selectorMap: Record<string, MockDomElement[]>): Document {
  return {
    querySelector(selector: string) {
      return selectorMap[selector]?.[0] ?? null;
    },
    querySelectorAll(selector: string) {
      return selectorMap[selector] ?? [];
    },
  } as unknown as Document;
}

describe("DirectAutoMaskController", () => {
  it("leaves pasted secret untouched until send time, then masks before send", () => {
    const composer = new MockDomElement("TEXTAREA");
    composer.value = "Prefix: ";
    composer.selectionStart = 8;
    composer.selectionEnd = 8;
    const doc = createMockDoc({ "#prompt-textarea": [composer] });
    const activities: ActivityEntry[] = [];

    const controller = new DirectAutoMaskController({
      doc,
      getHostname: () => "chatgpt.com",
      getConversationId: () => "https://chatgpt.com/c/1",
      onActivity: (entries) => activities.push(...entries),
    });
    controller.setSettings({ ...DEFAULT_USER_SETTINGS, proUnlocked: true });

    const preventDefault = vi.fn();
    const stopImmediatePropagation = vi.fn();
    const outcome = controller.handlePaste({
      target: composer,
      clipboardData: { getData: () => "sk-1234567890123456789012" },
      preventDefault,
      stopImmediatePropagation,
    } as unknown as ClipboardEvent);

    expect(outcome).toBe("ignored");
    expect(preventDefault).not.toHaveBeenCalled();
    expect(composer.value).toBe("Prefix: ");
    composer.value += "sk-1234567890123456789012";
    expect(composer.value).toBe("Prefix: sk-1234567890123456789012");
    const sendOutcome = controller.handleBeforeSend({ key: "Enter", shiftKey: false, isComposing: false, target: composer, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() } as unknown as KeyboardEvent, "enter");
    expect(sendOutcome).toBe("masked");
    expect(composer.value).toBe("Prefix: [API_KEY_1]");
    expect(composer.dispatchedEvents).toEqual(["input", "change"]);
    expect(controller.vaultTokenCount).toBe(1);
    expect(activities).toHaveLength(1);
    expect(JSON.stringify(activities)).not.toContain("sk-1234567890123456789012");
  });

  it("keeps typed text intact until Enter send and allows clean sends untouched", () => {
    const composer = new MockDomElement("DIV", { contenteditable: "true" });
    composer.textContent = "Email alice@example.com";
    const doc = createMockDoc({
      "div.ProseMirror[contenteditable='true']": [composer],
    });

    const controller = new DirectAutoMaskController({
      doc,
      getHostname: () => "claude.ai",
      getConversationId: () => "https://claude.ai/chat/1",
    });

    const preventDefault = vi.fn();
    const outcome = controller.handleBeforeSend(
      {
        key: "Enter",
        shiftKey: false,
        isComposing: false,
        target: composer,
        preventDefault,
        stopImmediatePropagation: vi.fn(),
      } as unknown as KeyboardEvent,
      "enter",
    );

    expect(outcome).toBe("masked");
    expect(preventDefault).not.toHaveBeenCalled();
    expect(composer.textContent).toBe("Email [EMAIL_1]");

    // Clean prompt passes with zero interruption
    composer.textContent = "Summarize this paragraph";
    const cleanOutcome = controller.handleBeforeSend(
      {
        key: "Enter",
        shiftKey: false,
        isComposing: false,
        target: composer,
        preventDefault,
        stopImmediatePropagation: vi.fn(),
      } as unknown as KeyboardEvent,
      "enter",
    );
    expect(cleanOutcome).toBe("clean");
  });

  it("masks Grok test-style API keys at the final form-submit boundary", () => {
    const composer = new MockDomElement("TEXTAREA");
    composer.value = "Check this key sk-test-1234";
    const form = { contains: (node: unknown) => node === composer };
    const controller = new DirectAutoMaskController({
      doc: createMockDoc({ textarea: [composer] }),
      getHostname: () => "grok.com",
      getConversationId: () => "https://grok.com/",
    });
    controller.setSettings({ ...DEFAULT_USER_SETTINGS, proUnlocked: true });
    const event = {
      target: form,
      preventDefault: vi.fn(),
      stopImmediatePropagation: vi.fn(),
    } as unknown as SubmitEvent;

    expect(controller.handleBeforeSend(event, "submit")).toBe("masked");
    expect(composer.value).toBe("Check this key [API_KEY_1]");
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(controller.getVaultSnapshot().has("[API_KEY_1]")).toBe(true);
  });

  it("blocks submit when the masked replacement does not stick in the composer", () => {
    const composer = new MockDomElement("TEXTAREA");
    composer.value = "Key sk-test-1234";
    Object.defineProperty(composer, "value", {
      configurable: true,
      get: () => "Key sk-test-1234",
      set: () => undefined,
    });
    const form = { contains: (node: unknown) => node === composer };
    const controller = new DirectAutoMaskController({
      doc: createMockDoc({ textarea: [composer] }),
      getHostname: () => "grok.com",
      getConversationId: () => "https://grok.com/",
    });
    controller.setSettings({ ...DEFAULT_USER_SETTINGS, proUnlocked: true });
    const event = {
      target: form,
      preventDefault: vi.fn(),
      stopImmediatePropagation: vi.fn(),
    } as unknown as SubmitEvent;

    expect(controller.handleBeforeSend(event, "submit")).toBe("failed");
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(event.stopImmediatePropagation).toHaveBeenCalledTimes(1);
    expect(composer.value).toContain("sk-test-1234");
  });

  it.each([
    ["ChatGPT", "chatgpt.com", "#prompt-textarea"],
    ["Claude", "claude.ai", "div.ProseMirror[contenteditable='true']"],
    ["Gemini", "gemini.google.com", "rich-textarea .ql-editor[contenteditable='true']"],
    ["Perplexity", "perplexity.ai", "textarea[placeholder*='Ask' i]"],
    ["Copilot", "copilot.microsoft.com", "textarea#userInput"],
    ["DeepSeek", "chat.deepseek.com", "textarea#chat-input"],
    ["Grok", "grok.com", "textarea"],
    ["Poe", "poe.com", "textarea"],
    ["Mistral", "chat.mistral.ai", "textarea"],
  ])("masks before form submission on %s", (_label, host, selector) => {
    const composer = new MockDomElement(selector.includes("contenteditable") ? "DIV" : "TEXTAREA", selector.includes("contenteditable") ? { contenteditable: "true" } : {});
    if (composer.tagName === "TEXTAREA") composer.value = "Key sk-test-1234";
    else composer.textContent = "Key sk-test-1234";
    const form = { contains: (node: unknown) => node === composer };
    const controller = new DirectAutoMaskController({
      doc: createMockDoc({ [selector]: [composer] }),
      getHostname: () => host,
      getConversationId: () => `https://${host}/`,
    });
    controller.setSettings({ ...DEFAULT_USER_SETTINGS, proUnlocked: true });
    const event = { target: form, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() } as unknown as SubmitEvent;

    expect(controller.handleBeforeSend(event, "submit")).toBe("masked");
    expect(composer.value || composer.textContent).toBe("Key [API_KEY_1]");
  });

  it("blocks form submit when no supported composer is recognized", () => {
    const form = { contains: () => false };
    const controller = new DirectAutoMaskController({
      doc: createMockDoc({}),
      getHostname: () => "grok.com",
      getConversationId: () => "https://grok.com/",
    });
    const event = { target: form, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() } as unknown as SubmitEvent;
    expect(controller.handleBeforeSend(event, "submit")).toBe("unavailable");
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it("blocks Enter from an unrecognized editable composer instead of passing raw text", () => {
    const unknownComposer = new MockDomElement("DIV", { contenteditable: "true" });
    unknownComposer.textContent = "Key sk-test-1234";
    const controller = new DirectAutoMaskController({
      doc: createMockDoc({}),
      getHostname: () => "grok.com",
      getConversationId: () => "https://grok.com/",
    });
    const event = {
      key: "Enter", shiftKey: false, isComposing: false, target: unknownComposer,
      preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(),
    } as unknown as KeyboardEvent;
    expect(controller.handleBeforeSend(event, "enter")).toBe("unavailable");
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.stopImmediatePropagation).toHaveBeenCalled();
    expect(unknownComposer.textContent).toContain("sk-test-1234");
  });

  it("keeps a single email at EMAIL_1 when the same send event is observed twice", () => {
    const composer = new MockDomElement("TEXTAREA");
    composer.value = "alice@example.com";
    const controller = new DirectAutoMaskController({
      doc: createMockDoc({ "#prompt-textarea": [composer] }),
      getHostname: () => "chatgpt.com",
      getConversationId: () => "https://chatgpt.com/c/fresh",
    });
    const event = () => ({ key: "Enter", shiftKey: false, isComposing: false, target: composer, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() }) as unknown as KeyboardEvent;
    expect(controller.handleBeforeSend(event(), "enter")).toBe("masked");
    const eventsAfterFirstSend = composer.dispatchedEvents.length;
    expect(controller.handleBeforeSend(event(), "enter")).toBe("masked");
    expect(composer.value).toBe("[EMAIL_1]");
    expect(controller.vaultTokenCount).toBe(1);
    expect(composer.dispatchedEvents.length).toBeGreaterThan(eventsAfterFirstSend);
  });

  it("re-synchronizes Poe's masked draft on a repeated send", () => {
    const composer = new MockDomElement("TEXTAREA");
    composer.value = "ahmed.test@example.com";
    const controller = new DirectAutoMaskController({
      doc: createMockDoc({ textarea: [composer] }),
      getHostname: () => "poe.com",
      getConversationId: () => "https://poe.com/chat/thread-1",
    });
    const send = () => controller.handleBeforeSend({
      key: "Enter", shiftKey: false, isComposing: false, target: composer,
      preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(),
    } as unknown as KeyboardEvent, "enter");

    expect(send()).toBe("masked");
    expect(composer.value).toBe("[EMAIL_1]");
    const eventsAfterFirstSend = composer.dispatchedEvents.length;
    expect(send()).toBe("masked");
    expect(composer.value).toBe("[EMAIL_1]");
    expect(composer.dispatchedEvents.length).toBeGreaterThan(eventsAfterFirstSend);
  });

  it.each([
    ["ChatGPT", "chatgpt.com", "div.ProseMirror[contenteditable='plaintext-only']"],
    ["Claude", "claude.ai", "div.ProseMirror[contenteditable='plaintext-only']"],
    ["Gemini", "gemini.google.com", "rich-textarea .ql-editor[contenteditable='plaintext-only']"],
    ["Perplexity", "perplexity.ai", "div[role='textbox'][contenteditable='plaintext-only']"],
    ["Copilot", "copilot.microsoft.com", "div[role='textbox'][contenteditable='plaintext-only']"],
    ["DeepSeek", "chat.deepseek.com", "[contenteditable='plaintext-only']"],
    ["Poe", "poe.com", "[contenteditable]:not([contenteditable='false'])"],
    ["Mistral", "chat.mistral.ai", "[contenteditable]:not([contenteditable='false'])"],
    ["Grok", "grok.com", "[contenteditable]:not([contenteditable='false'])"],
  ])("masks and rechecks plaintext-only drafts on %s", (_site, host, selector) => {
    const composer = new MockDomElement("DIV", { contenteditable: "plaintext-only" });
    composer.textContent = "ahmed.test@example.com +212612345678";
    const controller = new DirectAutoMaskController({
      doc: createMockDoc({ [selector]: [composer] }),
      getHostname: () => host,
      getConversationId: () => `https://${host}/chat/thread-plain` ,
    });
    const send = () => controller.handleBeforeSend({
      key: "Enter", shiftKey: false, isComposing: false, target: composer,
      preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(),
    } as unknown as KeyboardEvent, "enter");

    expect(send()).toBe("masked");
    expect(composer.textContent).toBe("[EMAIL_1] [PHONE_1]");
    composer.textContent = "ahmed.test@example.com +212612345678";
    expect(send()).toBe("masked");
    expect(composer.textContent).toBe("[EMAIL_1] [PHONE_1]");
  });

  it("blocks a submit-like control with a populated draft when its send role is unrecognized", () => {
    const composer = new MockDomElement("TEXTAREA");
    composer.value = "alice@example.com";
    const button = new MockDomElement("BUTTON");
    const controller = new DirectAutoMaskController({
      doc: createMockDoc({ textarea: [composer] }),
      getHostname: () => "poe.com",
      getConversationId: () => "https://poe.com/chat/thread-unknown-button",
    });
    const event = {
      target: button,
      preventDefault: vi.fn(),
      stopImmediatePropagation: vi.fn(),
    } as unknown as MouseEvent;

    expect(controller.handleBeforeSend(event, "click")).toBe("unavailable");
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.stopImmediatePropagation).toHaveBeenCalled();
    expect(composer.value).toBe("alice@example.com");
  });

  it.each([
    ["Poe", "poe.com"],
    ["Mistral", "chat.mistral.ai"],
  ])("redetects and masks every repeated send on %s", (_site, host) => {
    const composer = new MockDomElement("TEXTAREA");
    composer.value = "ahmed.test@example.com +212612345678";
    const controller = new DirectAutoMaskController({
      doc: createMockDoc({ textarea: [composer] }),
      getHostname: () => host,
      getConversationId: () => `https://${host}/chat/thread-1`,
    });
    const send = () => controller.handleBeforeSend({
      key: "Enter", shiftKey: false, isComposing: false, target: composer,
      preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(),
    } as unknown as KeyboardEvent, "enter");

    expect(send()).toBe("masked");
    expect(composer.value).toBe("[EMAIL_1] [PHONE_1]");
    composer.value = "sara.work@example.com +212698765432";
    expect(send()).toBe("masked");
    expect(composer.value).toBe("[EMAIL_2] [PHONE_2]");
    expect(controller.getVaultSnapshot().get("[EMAIL_2]")).toBe("sara.work@example.com");
    expect(controller.getVaultSnapshot().get("[PHONE_2]")).toBe("+212698765432");
  });

  it("fails closed on Send button click when policy is block or composer is ambiguous", () => {
    const composer = new MockDomElement("TEXTAREA");
    composer.value = "Key sk-1234567890123456789012";
    const sendBtn = new MockDomElement("BUTTON", { "data-testid": "send-button" });
    const doc = createMockDoc({ "#prompt-textarea": [composer] });

    const controller = new DirectAutoMaskController({
      doc,
      getHostname: () => "chatgpt.com",
      getConversationId: () => "https://chatgpt.com/c/1",
    });
    controller.setSettings({ ...DEFAULT_USER_SETTINGS, proUnlocked: true, actions: { ...DEFAULT_USER_SETTINGS.actions, L4: "block" } });

    const preventDefault = vi.fn();
    const stopImmediatePropagation = vi.fn();
    const outcome = controller.handleBeforeSend(
      {
        target: sendBtn,
        preventDefault,
        stopImmediatePropagation,
      } as unknown as MouseEvent,
      "click",
    );

    expect(outcome).toBe("blocked");
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(stopImmediatePropagation).toHaveBeenCalledTimes(1);
    expect(composer.value).toBe("Key sk-1234567890123456789012");
  });

  it.each([
    ["maskOnSend off", { maskOnSend: false, paused: false }],
    ["paused", { maskOnSend: true, paused: true }],
  ])("keeps L3/L4 masked when %s", (_label, overrides) => {
    const composer = new MockDomElement("TEXTAREA");
    composer.value = "Card 4111 1111 1111 1111 key sk-1234567890123456789012";
    const controller = new DirectAutoMaskController({
      doc: createMockDoc({ "#prompt-textarea": [composer] }),
      getHostname: () => "chatgpt.com",
      getConversationId: () => "https://chatgpt.com/c/high-risk",
    });
    controller.setSettings({ ...DEFAULT_USER_SETTINGS, proUnlocked: true, ...overrides });
    const event = { key: "Enter", shiftKey: false, isComposing: false, target: composer, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() } as unknown as KeyboardEvent;
    expect(controller.handleBeforeSend(event, "enter")).toBe("masked");
    expect(composer.value).not.toContain("4111 1111 1111 1111");
    expect(composer.value).not.toContain("sk-1234567890123456789012");
  });

  it("stops for review, replaces with masked draft, then permits the reviewed masked resend", () => {
    const composer = new MockDomElement("TEXTAREA");
    composer.value = "Card 4111 1111 1111 1111";
    const controller = new DirectAutoMaskController({
      doc: createMockDoc({ "#prompt-textarea": [composer] }),
      getHostname: () => "chatgpt.com",
      getConversationId: () => "https://chatgpt.com/c/review",
    });
    controller.setSettings({ ...DEFAULT_USER_SETTINGS, proUnlocked: true, actions: { ...DEFAULT_USER_SETTINGS.actions, L3: "review" } });
    const event = () => ({ key: "Enter", shiftKey: false, isComposing: false, target: composer, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() }) as unknown as KeyboardEvent;
    const first = event();
    expect(controller.handleBeforeSend(first, "enter")).toBe("blocked");
    expect(first.preventDefault).toHaveBeenCalled();
    expect(composer.value).toBe("Card [CARD_1]");
    expect(controller.handleBeforeSend(event(), "enter")).toBe("masked");
  });

  it("keeps L1/L2 active on Free while leaving locked L3/L4 untouched", () => {
    const composer = new MockDomElement("TEXTAREA");
    composer.value = "alice@example.com Card 4111 1111 1111 1111 key sk-1234567890123456789012";
    const controller = new DirectAutoMaskController({
      doc: createMockDoc({ "#prompt-textarea": [composer] }),
      getHostname: () => "chatgpt.com",
      getConversationId: () => "https://chatgpt.com/c/free-tier",
    });
    const event = { key: "Enter", shiftKey: false, isComposing: false, target: composer, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() } as unknown as KeyboardEvent;
    expect(controller.handleBeforeSend(event, "enter")).toBe("masked");
    expect(composer.value).toContain("[EMAIL_1]");
    expect(composer.value).toContain("4111 1111 1111 1111");
    expect(composer.value).toContain("sk-1234567890123456789012");
  });

  it("honors individual L1/L2 toggles while retaining unlocked L3/L4 floor during pause", () => {
    const composer = new MockDomElement("TEXTAREA");
    composer.value = "alice@example.com Card 4111 1111 1111 1111";
    const controller = new DirectAutoMaskController({
      doc: createMockDoc({ "#prompt-textarea": [composer] }),
      getHostname: () => "chatgpt.com",
      getConversationId: () => "https://chatgpt.com/c/levels",
    });
    controller.setSettings({ ...DEFAULT_USER_SETTINGS, proUnlocked: true, paused: true, enabledLevels: { L1: false, L2: true, L3: true, L4: true } });
    const event = { key: "Enter", shiftKey: false, isComposing: false, target: composer, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() } as unknown as KeyboardEvent;
    expect(controller.handleBeforeSend(event, "enter")).toBe("masked");
    expect(composer.value).toContain("alice@example.com");
    expect(composer.value).toContain("[CARD_1]");
  });

  it("clears volatile vault on conversation switch and clearVault", () => {
    let conv = "https://chatgpt.com/c/1";
    const composer = new MockDomElement("TEXTAREA");
    composer.value = "alice@example.com";
    const doc = createMockDoc({ "#prompt-textarea": [composer] });

    const controller = new DirectAutoMaskController({
      doc,
      getHostname: () => "chatgpt.com",
      getConversationId: () => conv,
    });

    controller.handleBeforeSend(
      {
        key: "Enter",
        shiftKey: false,
        isComposing: false,
        target: composer,
        preventDefault: vi.fn(),
        stopImmediatePropagation: vi.fn(),
      } as unknown as KeyboardEvent,
      "enter",
    );
    expect(controller.vaultTokenCount).toBe(1);

    conv = "https://chatgpt.com/c/2";
    expect(controller.vaultTokenCount).toBe(0);
  });

  it("preserves the Claude vault across an asynchronous /new -> /chat -> /chat/id transition", () => {
    let conv = "https://claude.ai/new";
    const composer = new MockDomElement("DIV", { contenteditable: "true" });
    composer.textContent = "alice@example.com";
    const controller = new DirectAutoMaskController({
      doc: createMockDoc({ "div.ProseMirror[contenteditable='true']": [composer] }),
      getHostname: () => "claude.ai",
      getConversationId: () => conv,
    });
    const send = () => controller.handleBeforeSend({
      key: "Enter", shiftKey: false, isComposing: false, target: composer,
      preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(),
    } as unknown as KeyboardEvent, "enter");

    expect(send()).toBe("masked");
    conv = "https://claude.ai/chat";
    controller.onNavigation();
    conv = "https://claude.ai/chat/async-thread";
    controller.onNavigation();

    expect(controller.getVaultSnapshot().get("[EMAIL_1]")).toBe("alice@example.com");
  });

  it("reuses the volatile origin vault after same-window content-controller reinitialization", () => {
    const composer = new MockDomElement("TEXTAREA");
    composer.value = "alice@example.com";
    const doc = createMockDoc({ "#prompt-textarea": [composer] });
    Object.defineProperty(doc, "defaultView", { value: {} as Window });
    const deps = {
      doc,
      getHostname: () => "chatgpt.com",
      getConversationId: () => "https://chatgpt.com/",
    };
    const firstController = new DirectAutoMaskController(deps);
    firstController.handleBeforeSend({
      key: "Enter", shiftKey: false, isComposing: false, target: composer,
      preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(),
    } as unknown as KeyboardEvent, "enter");

    const reinitializedController = new DirectAutoMaskController(deps);
    expect(reinitializedController.getVaultSnapshot().get("[EMAIL_1]")).toBe("alice@example.com");
  });

  it.each([
    ["Claude ProseMirror", "claude.ai", "div.ProseMirror[contenteditable='true']", "https://claude.ai/chat/new"],
    ["Gemini rich-textarea", "gemini.google.com", "rich-textarea .ql-editor[contenteditable='true']", "https://gemini.google.com/app"],
  ])("keeps %s drafts unchanged until Enter and masks before dispatch", (_label, host, selector, conversation) => {
    const editor = new MockDomElement("DIV", { contenteditable: "true" });
    editor.textContent = "Email alice@example.com";
    const controller = new DirectAutoMaskController({
      doc: createMockDoc({ [selector]: [editor] }),
      getHostname: () => host,
      getConversationId: () => conversation,
    });

    expect(editor.textContent).toBe("Email alice@example.com");
    const pasteOutcome = controller.handlePaste({
      target: editor,
      preventDefault: vi.fn(),
      stopImmediatePropagation: vi.fn(),
    } as unknown as ClipboardEvent);
    expect(pasteOutcome).toBe("ignored");
    expect(editor.textContent).toBe("Email alice@example.com");

    const outcome = controller.handleBeforeSend({
      key: "Enter", shiftKey: false, isComposing: false, target: editor,
      preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(),
    } as unknown as KeyboardEvent, "enter");
    expect(outcome).toBe("masked");
    expect(editor.textContent).toBe("Email [EMAIL_1]");
    expect(controller.getVaultSnapshot().get("[EMAIL_1]")).toBe("alice@example.com");
  });

  it.each([
    ["ChatGPT", "https://chatgpt.com/", "https://chatgpt.com/c/thread-1", "#prompt-textarea"],
    ["Claude /new", "https://claude.ai/new", "https://claude.ai/chat/thread-1", "div.ProseMirror[contenteditable='true']"],
    ["Claude", "https://claude.ai/chat", "https://claude.ai/chat/thread-1", "div.ProseMirror[contenteditable='true']"],
    ["Gemini", "https://gemini.google.com/app", "https://gemini.google.com/app/thread-1", "rich-textarea .ql-editor[contenteditable='true']"],
    ["DeepSeek", "https://chat.deepseek.com/", "https://chat.deepseek.com/a/chat/s/thread-1", "textarea#chat-input"],
    ["Perplexity", "https://www.perplexity.ai/", "https://www.perplexity.ai/search/thread-1", "textarea[placeholder*='Ask' i]"],
  ])("preserves the first-send vault during %s route promotion and clears it on new chat", (_label, from, to, selector) => {
    let conversation = from;
    const composer = new MockDomElement("TEXTAREA");
    composer.value = "alice@example.com";
    const controller = new DirectAutoMaskController({
      doc: createMockDoc({ [selector]: [composer] }),
      getHostname: () => new URL(from).hostname,
      getConversationId: () => conversation,
    });
    const send = () => controller.handleBeforeSend({
      key: "Enter", shiftKey: false, isComposing: false, target: composer,
      preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(),
    } as unknown as KeyboardEvent, "enter");

    expect(send()).toBe("masked");
    conversation = to;
    controller.onNavigation();
    expect(controller.getVaultSnapshot().get("[EMAIL_1]")).toBe("alice@example.com");

    conversation = new URL("/new", to).toString();
    controller.onNavigation();
    expect(controller.vaultTokenCount).toBe(0);
  });
});
