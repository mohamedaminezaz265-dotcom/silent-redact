import { describe, expect, it } from "vitest";
import {
  MAX_BATCH_BYTES,
  MAX_FILE_BYTES,
  scanAndSanitizeFile,
  scanFileBatch,
  type ScannableFile,
} from "../src/engine/fileScanner";
import { SessionVault } from "../src/engine/sessionVault";

function mockTextFile(name: string, content: string, overrideSize?: number): ScannableFile {
  const bytes = new TextEncoder().encode(content);
  return {
    name,
    size: overrideSize ?? bytes.byteLength,
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  };
}

function mockBinaryFile(name: string, bytes: Uint8Array): ScannableFile {
  return {
    name,
    size: bytes.byteLength,
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  };
}

describe("local text-file scanner and sanitizer", () => {
  const scope = { tabId: 1, conversationId: "conv-1" };

  it("sanitizes .txt, .csv, .json, .env, and .log with generic aliases and preserves original", async () => {
    const vault = new SessionVault();
    const files: ScannableFile[] = [
      mockTextFile("customer-secret-notes.txt", "Email alice@example.com"),
      mockTextFile("users.csv", "name,email\nBob,bob@example.com"),
      mockTextFile("config.json", '{"contact":"carol@example.com"}'),
      mockTextFile("prod.env", "API_KEY=sk-1234567890123456789012"),
      mockTextFile("app.log", "User +1 (415) 555-2671 logged in"),
    ];

    const results = await scanFileBatch(files, scope, vault, {
      glossary: ["Project-Orion"],
    });
    expect(results).toHaveLength(5);
    expect(results.map((r) => r.aliasName)).toEqual([
      "attachment_1.txt",
      "attachment_2.csv",
      "attachment_3.json",
      "attachment_4.env",
      "attachment_5.log",
    ]);
    for (const res of results) {
      expect(res.ok).toBe(true);
      if (res.ok) {
        const text = await res.sanitizedBlob.text();
        expect(text).not.toContain("example.com");
        expect(text).not.toContain("sk-1234567890123456789012");
      }
    }
    expect(files[0].name).toBe("customer-secret-notes.txt");
  });

  it("fails closed on unsupported formats, binary/NUL bytes, malformed UTF-8, and malformed JSON", async () => {
    const vault = new SessionVault();

    const pdf = await scanAndSanitizeFile(mockTextFile("secret.pdf", "%PDF-1.7"), 1, scope, vault);
    expect(pdf.ok).toBe(false);
    if (!pdf.ok) expect(pdf.code).toBe("unsupported_format");

    const nul = await scanAndSanitizeFile(
      mockBinaryFile("data.txt", new Uint8Array([65, 0, 66])),
      1,
      scope,
      vault,
    );
    expect(nul.ok).toBe(false);
    if (!nul.ok) expect(nul.code).toBe("binary_content");

    const badUtf8 = await scanAndSanitizeFile(
      mockBinaryFile("bad.log", new Uint8Array([0xff, 0xfe, 0xfd])),
      1,
      scope,
      vault,
    );
    expect(badUtf8.ok).toBe(false);
    if (!badUtf8.ok) expect(badUtf8.code).toBe("malformed_utf8");

    const badJson = await scanAndSanitizeFile(
      mockTextFile("broken.json", "{not valid json"),
      1,
      scope,
      vault,
    );
    expect(badJson.ok).toBe(false);
    if (!badJson.ok) expect(badJson.code).toBe("malformed_json");
  });

  it("enforces 10 MiB per-file and 20 MiB per-batch limits", async () => {
    const vault = new SessionVault();

    const oversized = await scanAndSanitizeFile(
      mockTextFile("huge.txt", "small", MAX_FILE_BYTES + 1),
      1,
      scope,
      vault,
    );
    expect(oversized.ok).toBe(false);
    if (!oversized.ok) expect(oversized.code).toBe("file_too_large");

    const batch = [
      mockTextFile("a.txt", "a@example.com", MAX_FILE_BYTES),
      mockTextFile("b.txt", "b@example.com", MAX_FILE_BYTES),
      mockTextFile("c.txt", "c@example.com", 1024),
    ];
    const batchResults = await scanFileBatch(batch, scope, vault);
    expect(batchResults[0].ok).toBe(true);
    expect(batchResults[1].ok).toBe(true);
    expect(batchResults[2].ok).toBe(false);
    if (!batchResults[2].ok) {
      expect(batchResults[2].code).toBe("batch_too_large");
    }
    expect(MAX_BATCH_BYTES).toBe(20 * 1024 * 1024);
  });

  it("masks local glossary terms inside files without exposing them", async () => {
    const vault = new SessionVault();
    const res = await scanAndSanitizeFile(
      mockTextFile("notes.txt", "Deploy Project-Orion by Friday"),
      1,
      scope,
      vault,
      { glossary: ["Project-Orion"] },
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      const sanitized = await res.sanitizedBlob.text();
      expect(sanitized).toBe("Deploy [SECRET_1] by Friday");
    }
  });
});
