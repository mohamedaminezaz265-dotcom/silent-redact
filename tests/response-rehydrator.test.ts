import { describe, expect, it, vi } from "vitest";
import { DirectAutoMaskController } from "../src/content/directAutoMask";
import { rehydrateResponseElement, ResponseRehydratorController } from "../src/content/responseRehydrator";
import { DEFAULT_USER_SETTINGS } from "../src/shared/storage";

interface MockNode {
  readonly nodeType: number;
  nodeValue?: string | null;
  childNodes?: MockNode[];
}

class MockTextNode implements MockNode {
  readonly nodeType = 3;
  nodeValue: string | null;

  constructor(text: string) {
    this.nodeValue = text;
  }
}

class MockElementNode implements MockNode {
  readonly nodeType = 1;
  readonly tagName: string;
  readonly attrs: Record<string, string>;
  readonly childNodes: MockNode[];
  value = "";
  selectionStart: number | null = 0;
  selectionEnd: number | null = 0;
  dispatchedEvents: string[] = [];
  readonly ownerDocument = { defaultView: { Event } };

  constructor(
    tagName: string,
    attrs: Record<string, string> = {},
    children: MockNode[] = [],
  ) {
    this.tagName = tagName.toUpperCase();
    this.attrs = attrs;
    this.childNodes = children;
  }

  get textContent(): string {
    return this.childNodes
      .map((c) => (c.nodeType === 3 ? (c.nodeValue ?? "") : (c as MockElementNode).textContent))
      .join("");
  }

  set textContent(val: string) {
    this.childNodes.length = 0;
    if (val) this.childNodes.push(new MockTextNode(val));
  }

  hasAttribute(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.attrs, name);
  }

  getAttribute(name: string): string | null {
    return this.attrs[name] ?? null;
  }

  matches(selector: string): boolean {
    const attrMatch = selector.match(/^\[([^=]+)='([^']+)'\]$/);
    if (attrMatch) return this.attrs[attrMatch[1]] === attrMatch[2];
    if (selector.startsWith(".")) {
      return (this.attrs.class ?? "").split(/\s+/).includes(selector.slice(1));
    }
    return selector.toLowerCase() === this.tagName.toLowerCase();
  }

  contains(other: unknown): boolean {
    if (other === this) return true;
    return this.childNodes.some(
      (c) => c === other || (c.nodeType === 1 && (c as MockElementNode).contains(other)),
    );
  }

  dispatchEvent(event: Event): boolean {
    this.dispatchedEvents.push(event.type);
    return true;
  }

  normalize(): void {
    const merged: MockNode[] = [];
    for (const child of this.childNodes) {
      if (child.nodeType === 3) {
        const prev = merged[merged.length - 1];
        if (prev && prev.nodeType === 3) {
          prev.nodeValue = (prev.nodeValue ?? "") + (child.nodeValue ?? "");
        } else {
          merged.push(new MockTextNode(child.nodeValue ?? ""));
        }
      } else {
        (child as MockElementNode).normalize();
        merged.push(child);
      }
    }
    this.childNodes.length = 0;
    this.childNodes.push(...merged);
  }
}

function createMockDoc(selectorMap: Record<string, MockElementNode[]>): Document {
  return {
    querySelector(selector: string) {
      return selectorMap[selector]?.[0] ?? null;
    },
    querySelectorAll(selector: string) {
      return selectorMap[selector] ?? [];
    },
  } as unknown as Document;
}

describe("ResponseRehydratorController", () => {
  it("restores tokens in plain text and Markdown tables while preserving structure and isolating composer", () => {
    const composer = new MockElementNode("TEXTAREA", {}, [
      new MockTextNode("Keep [EMAIL_1] masked here"),
    ]);
    composer.value = "Send [EMAIL_1] and [API_KEY_1]";

    const tdEmail = new MockElementNode("TD", {}, [new MockTextNode("[EMAIL_1]")]);
    const tdKey = new MockElementNode("TD", {}, [new MockTextNode("[API_KEY_1]")]);
    const table = new MockElementNode("TABLE", {}, [
      new MockElementNode("TR", {}, [tdEmail, tdKey]),
    ]);
    const paragraph = new MockElementNode("P", {}, [
      new MockTextNode("Contact [EMAIL_1] for support."),
    ]);
    const responseContainer = new MockElementNode("DIV", {}, [paragraph, table]);

    const doc = createMockDoc({
      "#prompt-textarea": [composer],
      "[data-message-author-role='assistant'] .markdown": [responseContainer],
    });

    const autoMask = new DirectAutoMaskController({
      doc,
      getHostname: () => "chatgpt.com",
      getConversationId: () => "https://chatgpt.com/c/1",
    });
    autoMask.setSettings({ ...DEFAULT_USER_SETTINGS, proUnlocked: true });

    // Populate the volatile vault at the send boundary (Step 2D).
    composer.value = "Send alice@example.com and sk-1234567890123456789012";
    autoMask.handleBeforeSend({
      key: "Enter",
      shiftKey: false,
      isComposing: false,
      target: composer,
      preventDefault: vi.fn(),
      stopImmediatePropagation: vi.fn(),
    } as unknown as KeyboardEvent, "enter");
    expect(composer.value).toBe("Send [EMAIL_1] and [API_KEY_1]");

    const rehydrator = new ResponseRehydratorController({
      doc,
      getHostname: () => "chatgpt.com",
      getVaultSnapshot: () => autoMask.getVaultSnapshot(),
      isPaused: () => autoMask.settings.paused,
    });

    const updated = rehydrator.rehydrateAll();
    expect(updated).toBe(3);
    expect(paragraph.textContent).toBe("Contact alice@example.com for support.");
    expect(tdEmail.textContent).toBe("alice@example.com");
    expect(tdKey.textContent).toBe("sk-1234567890123456789012");

    // Composer remains untouched by response rehydration
    expect(composer.childNodes[0].nodeValue).toBe("Keep [EMAIL_1] masked here");
  });

  it("does not rehydrate when paused or after conversation switch clears the vault", () => {
    let conv = "https://claude.ai/chat/1";
    let paused = false;

    const composer = new MockElementNode("DIV", { contenteditable: "true" });
    composer.textContent = "alice@example.com";

    const responseText = new MockTextNode("Hello [EMAIL_1]");
    const responseContainer = new MockElementNode("DIV", {}, [responseText]);

    const doc = createMockDoc({
      "div.ProseMirror[contenteditable='true']": [composer],
      ".font-claude-message": [responseContainer],
    });

    const autoMask = new DirectAutoMaskController({
      doc,
      getHostname: () => "claude.ai",
      getConversationId: () => conv,
    });

    autoMask.handleBeforeSend(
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

    const rehydrator = new ResponseRehydratorController({
      doc,
      getHostname: () => "claude.ai",
      getVaultSnapshot: () => autoMask.getVaultSnapshot(),
      isPaused: () => paused,
    });

    // Paused: no rehydration
    paused = true;
    expect(rehydrator.rehydrateAll()).toBe(0);
    expect(responseText.nodeValue).toBe("Hello [EMAIL_1]");

    // Conversation switch clears vault: no rehydration
    paused = false;
    conv = "https://claude.ai/chat/2";
    expect(rehydrator.rehydrateAll()).toBe(0);
    expect(responseText.nodeValue).toBe("Hello [EMAIL_1]");
  });

  it("preserves vault when new-chat URL promotes to thread and normalizes split text nodes in tables", () => {
    let conv = "https://chatgpt.com/";

    const composer = new MockElementNode("TEXTAREA");
    composer.value = "Email alice@example.com";

    // Simulate streamed/split adjacent text nodes inside a Markdown table cell
    const tdSplit = new MockElementNode("TD", {}, [
      new MockTextNode("["),
      new MockTextNode("EMAIL_1"),
      new MockTextNode("]"),
    ]);
    const table = new MockElementNode("TABLE", {}, [
      new MockElementNode("TR", {}, [tdSplit]),
    ]);
    const responseContainer = new MockElementNode("DIV", {}, [table]);

    const doc = createMockDoc({
      "#prompt-textarea": [composer],
      "[data-message-author-role='assistant'] .markdown": [responseContainer],
    });

    const autoMask = new DirectAutoMaskController({
      doc,
      getHostname: () => "chatgpt.com",
      getConversationId: () => conv,
    });

    // User sends first prompt on new-chat root "/"
    const sendOutcome = autoMask.handleBeforeSend(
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
    expect(sendOutcome).toBe("masked");
    expect(composer.value).toBe("Email [EMAIL_1]");

    // SPA promotes "/" -> "/c/thread-999" via history.pushState
    conv = "https://chatgpt.com/c/thread-999";

    const rehydrator = new ResponseRehydratorController({
      doc,
      getHostname: () => "chatgpt.com",
      getVaultSnapshot: () => autoMask.getVaultSnapshot(),
      isPaused: () => autoMask.settings.paused,
    });

    const updated = rehydrator.rehydrateAll();
    expect(updated).toBe(1);
    expect(tdSplit.textContent).toBe("alice@example.com");

    // Switching back to "/" (new chat) clears the vault
    conv = "https://chatgpt.com/";
    expect(autoMask.vaultTokenCount).toBe(0);
  });

  it("rehydrates an email token rendered directly inside a table cell", () => {
    const composer = new MockElementNode("TEXTAREA");
    const cell = new MockElementNode("TD", {}, [new MockTextNode("[EMAIL_1]")]);
    const header = new MockElementNode("TH", {}, [new MockTextNode("Contact")]);
    const table = new MockElementNode("TABLE", {}, [new MockElementNode("TR", {}, [header, cell])]);
    const response = new MockElementNode("DIV", {}, [table]);
    const doc = createMockDoc({
      "#prompt-textarea": [composer],
      "[data-message-author-role='assistant'] .markdown": [response],
    });
    const controller = new DirectAutoMaskController({
      doc,
      getHostname: () => "chatgpt.com",
      getConversationId: () => "https://chatgpt.com/c/table-case",
    });
    composer.value = "alice@example.com";
    controller.handleBeforeSend({
      key: "Enter", shiftKey: false, isComposing: false, target: composer,
      preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(),
    } as unknown as KeyboardEvent, "enter");
    const rehydrator = new ResponseRehydratorController({
      doc,
      getHostname: () => "chatgpt.com",
      getVaultSnapshot: () => controller.getVaultSnapshot(),
      isPaused: () => false,
    });
    expect(rehydrator.rehydrateAll()).toBe(1);
    expect(cell.textContent).toBe("alice@example.com");
  });

  it("restores exact phone and card tokens without changing adjacent punctuation or suffixes", () => {
    const text = new MockTextNode("[PHONE_1]:02; card=[CARD_1].");
    const response = new MockElementNode("P", {}, [text]);
    const updated = rehydrateResponseElement(
      response as unknown as Element,
      new Map([
        ["[PHONE_1]", "+212698765432"],
        ["[CARD_1]", "4111 1111 1111 1111"],
      ]),
      null,
    );

    expect(updated).toBe(1);
    expect(response.textContent).toBe("+212698765432:02; card=4111 1111 1111 1111.");
  });

  it.each(["poe.com", "chat.mistral.ai", "grok.com", "chatgpt.com"])(
    "restores a phone token adjacent to a timestamp on %s",
    (hostname) => {
      const response = new MockElementNode("P", {}, [new MockTextNode("[PHONE_1]12:17")]);
      const updated = rehydrateResponseElement(
        response as unknown as Element,
        new Map([["[PHONE_1]", "+212698765432"]]),
        null,
        hostname,
      );

      expect(updated).toBe(1);
      expect(response.textContent).toBe("+21269876543212:17");
    },
  );

  it("rehydrates Mistral generic response tables while excluding user content", () => {
    const userMessage = new MockElementNode("DIV", { "data-sender": "user" }, [
      new MockTextNode("Prompt [EMAIL_1]"),
    ]);
    const cell = new MockElementNode("TD", {}, [new MockTextNode("[EMAIL_1]")]);
    const assistant = new MockElementNode("DIV", { "data-sender": "assistant" }, [
      new MockElementNode("TABLE", {}, [new MockElementNode("TR", {}, [cell])]),
    ]);
    const root = new MockElementNode("MAIN", {}, [userMessage, assistant]);

    const updated = rehydrateResponseElement(
      root as unknown as Element,
      new Map([["[EMAIL_1]", "ahmed.test@example.com"]]),
      null,
    );

    expect(updated).toBe(1);
    expect(cell.textContent).toBe("ahmed.test@example.com");
    expect(userMessage.textContent).toBe("Prompt [EMAIL_1]");
  });

  it("keeps Poe's localized 'Votre message' prompt masked while restoring the assistant response", () => {
    const cell = new MockElementNode("TD", {}, [new MockTextNode("[EMAIL_1] / [PHONE_1]")]);
    const assistant = new MockElementNode("DIV", { "data-sender": "assistant" }, [
      new MockElementNode("TABLE", {}, [new MockElementNode("TR", {}, [cell])]),
    ]);
    const userMessage = new MockElementNode("DIV", {}, [
      new MockTextNode("Votre message: Contact [EMAIL_1] at [PHONE_1]"),
    ]);
    const root = new MockElementNode("MAIN", {}, [assistant, userMessage]);

    const updated = rehydrateResponseElement(
      root as unknown as Element,
      new Map([
        ["[EMAIL_1]", "ahmed.test@example.com"],
        ["[PHONE_1]", "+212612345678"],
      ]),
      null,
      "poe.com",
    );

    expect(updated).toBe(1);
    expect(cell.textContent).toBe("ahmed.test@example.com / +212612345678");
    expect(userMessage.textContent).toBe("Votre message: Contact [EMAIL_1] at [PHONE_1]");
  });

  it.each([
    ["a localized label after preceding UI text", [new MockTextNode("Prompt · Votre message: Contact [EMAIL_1]")]],
    ["a separate localized label element", [
      new MockElementNode("SPAN", {}, [new MockTextNode("Votre message")]),
      new MockElementNode("DIV", {}, [new MockTextNode("Contact [EMAIL_1]")]),
    ]],
  ])("keeps Poe user tokens masked with %s and restores assistant content", (_case, userChildren) => {
    const userMessage = new MockElementNode("DIV", {}, userChildren);
    const assistantCell = new MockElementNode("TD", {}, [new MockTextNode("Reply: [EMAIL_1]")]);
    const assistant = new MockElementNode("DIV", { "data-sender": "assistant" }, [
      new MockElementNode("TABLE", {}, [new MockElementNode("TR", {}, [assistantCell])]),
    ]);
    const root = new MockElementNode("MAIN", {}, [userMessage, assistant]);

    const updated = rehydrateResponseElement(
      root as unknown as Element,
      new Map([["[EMAIL_1]", "ahmed.test@example.com"]]),
      null,
      "poe.com",
    );

    expect(updated).toBe(1);
    expect(userMessage.textContent).toContain("[EMAIL_1]");
    expect(userMessage.textContent).not.toContain("ahmed.test@example.com");
    expect(assistantCell.textContent).toBe("Reply: ahmed.test@example.com");
  });

  it("uses the sole vault email for an assistant-rewritten unmapped email token", () => {
    const responseText = new MockTextNode("Amira.NameEmailAmira[EMAIL_9]");
    const response = new MockElementNode("DIV", {}, [responseText]);

    const updated = rehydrateResponseElement(
      response as unknown as Element,
      new Map([["[EMAIL_2]", "amira.demo@example.com"]]),
      null,
    );

    expect(updated).toBe(1);
    expect(response.textContent).toBe("Amira.NameEmailAmiraamira.demo@example.com");
  });

  it("maps multiple rewritten email strings to the sole distinct vault email", () => {
    const cell = new MockElementNode("TD", {}, [
      new MockTextNode("Contact: salma.demo@example.comNote; alternate: salma.demo@example.com."),
    ]);
    const response = new MockElementNode("DIV", {}, [
      new MockElementNode("TABLE", {}, [new MockElementNode("TR", {}, [cell])]),
    ]);

    rehydrateResponseElement(
      response as unknown as Element,
      new Map([
        ["[EMAIL_1]", "amira.demo@example.com"],
        ["[EMAIL_2]", "amira.demo@example.com"],
      ]),
      null,
    );

    expect(cell.textContent).toBe("Contact: amira.demo@example.comNote; alternate: amira.demo@example.com.");
  });

  it("rehydrates Claude assistant table and paragraph text from the send controller vault", () => {
    const composer = new MockElementNode("DIV", { contenteditable: "true" });
    composer.textContent = "Amira.NameEmailAmiraamira.demo@example.com";
    const doc = createMockDoc({
      "div.ProseMirror[contenteditable='true']": [composer],
    });
    const controller = new DirectAutoMaskController({
      doc,
      getHostname: () => "claude.ai",
      getConversationId: () => "https://claude.ai/chat/thread-1",
    });

    expect(controller.handleBeforeSend({
      key: "Enter", shiftKey: false, isComposing: false, target: composer,
      preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(),
    } as unknown as KeyboardEvent, "enter")).toBe("masked");

    const userBubble = new MockElementNode("DIV", { "data-testid": "user-message" }, [
      new MockTextNode("Amira.NameEmailAmiraamira.demo@example.com"),
    ]);
    const cell = new MockElementNode("TD", {}, [new MockTextNode("salma.demo@example.com")]);
    const table = new MockElementNode("TABLE", {}, [new MockElementNode("TR", {}, [cell])]);
    const paragraph = new MockElementNode("P", {}, [new MockTextNode("salma.demo@example.com")]);
    const assistant = new MockElementNode("DIV", { class: "font-claude-message" }, [table, paragraph]);
    const thread = new MockElementNode("MAIN", {}, [userBubble, assistant]);

    const updated = rehydrateResponseElement(
      thread as unknown as Element,
      controller.getVaultSnapshot(),
      composer as unknown as Element,
    );

    expect(updated).toBe(2);
    expect(userBubble.textContent).toBe("Amira.NameEmailAmiraamira.demo@example.com");
    expect(cell.textContent).toBe("Amira.NameEmailAmiraamira.demo@example.com");
    expect(paragraph.textContent).toBe("Amira.NameEmailAmiraamira.demo@example.com");

  });

  it("rehydrates a delayed Claude table after /new promotion using the active send vault", async () => {
    let conversation = "https://claude.ai/new";
    const composer = new MockElementNode("DIV", { contenteditable: "true" });
    composer.textContent = "Amira.NameEmailAmiraamira.demo@example.com";
    const userBubble = new MockElementNode("DIV", { "data-testid": "user-message" }, [
      new MockTextNode("Amira.NameEmailAmiraamira.demo@example.com"),
    ]);
    const thread = new MockElementNode("MAIN", {}, [userBubble]);
    const selectorMap: Record<string, MockElementNode[]> = {
      "div.ProseMirror[contenteditable='true']": [composer],
      ".font-claude-message": [],
    };
    const doc = createMockDoc(selectorMap);

    const autoMask = new DirectAutoMaskController({
      doc,
      getHostname: () => "claude.ai",
      getConversationId: () => conversation,
    });
    expect(autoMask.handleBeforeSend({
      key: "Enter", shiftKey: false, isComposing: false, target: composer,
      preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(),
    } as unknown as KeyboardEvent, "enter")).toBe("masked");

    Object.defineProperty(doc, "body", { value: thread });
    conversation = "https://claude.ai/chat/delayed-thread";
    autoMask.onNavigation();
    const rehydrator = new ResponseRehydratorController({
      doc,
      getHostname: () => "claude.ai",
      getVaultSnapshot: () => autoMask.getVaultSnapshot(),
      isPaused: () => false,
    });
    expect(rehydrator.rehydrateAll()).toBe(0);

    await new Promise((resolve) => setTimeout(resolve, 10));
    const cell = new MockElementNode("TD", {}, [new MockTextNode("salma.demo@example.com")]);
    const table = new MockElementNode("TABLE", {}, [new MockElementNode("TR", {}, [cell])]);
    const paragraph = new MockElementNode("P", {}, [new MockTextNode("salma.demo@example.com")]);
    const assistant = new MockElementNode("DIV", { class: "font-claude-message" }, [table, paragraph]);
    thread.childNodes.push(assistant);
    selectorMap[".font-claude-message"].push(assistant);

    expect(rehydrator.rehydrateAll()).toBe(2);
    expect(userBubble.textContent).toBe("Amira.NameEmailAmiraamira.demo@example.com");
    expect(cell.textContent).toBe("Amira.NameEmailAmiraamira.demo@example.com");
    expect(paragraph.textContent).toBe("Amira.NameEmailAmiraamira.demo@example.com");

    // Simulate Claude replacing the restored React DOM text after a later render.
    cell.textContent = "salma.demo@example.com";
    expect(rehydrator.rehydrateAll()).toBe(1);
    expect(cell.textContent).toBe("Amira.NameEmailAmiraamira.demo@example.com");
  });

  it.each([
    ["Claude", new MockElementNode("DIV", { "data-testid": "user-message" })],
    ["Gemini", new MockElementNode("USER-QUERY")],
    ["Gemini query container", new MockElementNode("DIV", { class: "user-query-container" })],
  ])("keeps %s user prompt tokens masked while restoring the assistant table", (_site, userBubble) => {
    userBubble.childNodes.push(new MockTextNode("Prompt [EMAIL_1]"));
    const cell = new MockElementNode("TD", {}, [new MockTextNode("[EMAIL_1]")]);
    const assistant = new MockElementNode("DIV", {}, [
      new MockElementNode("TABLE", {}, [new MockElementNode("TR", {}, [cell])]),
    ]);
    const root = new MockElementNode("MAIN", {}, [userBubble, assistant]);

    const updated = rehydrateResponseElement(root as unknown as Element,
      new Map([["[EMAIL_1]", "alice@example.com"]]), null);

    expect(updated).toBe(1);
    expect(userBubble.textContent).toBe("Prompt [EMAIL_1]");
    expect(cell.textContent).toBe("alice@example.com");
  });
});
