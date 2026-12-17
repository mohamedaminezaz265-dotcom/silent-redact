import type {
  DetectionOptions,
  MaskResult,
  SessionScope,
} from "../shared/contracts";
import { maskForSession } from "./maskForSession";
import { SessionVault } from "./sessionVault";

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MiB
export const MAX_BATCH_BYTES = 20 * 1024 * 1024; // 20 MiB

export const SUPPORTED_FILE_EXTENSIONS = [
  ".txt",
  ".csv",
  ".json",
  ".env",
  ".log",
] as const;

export type SupportedFileExtension = (typeof SUPPORTED_FILE_EXTENSIONS)[number];

export type FileScanErrorCode =
  | "unsupported_format"
  | "file_too_large"
  | "batch_too_large"
  | "binary_content"
  | "malformed_utf8"
  | "malformed_json"
  | "encrypted_content"
  | "unreadable";

export interface ScannableFile {
  readonly name: string;
  readonly size: number;
  readonly type?: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type FileScanResult =
  | {
      readonly ok: true;
      readonly aliasName: string;
      readonly extension: SupportedFileExtension;
      readonly byteSize: number;
      readonly maskResult: MaskResult;
      readonly sanitizedBlob: Blob;
    }
  | {
      readonly ok: false;
      readonly aliasName: string;
      readonly code: FileScanErrorCode;
      readonly error: string;
    };

function extractExtension(filename: string): string {
  const idx = filename.lastIndexOf(".");
  return idx >= 0 ? filename.slice(idx).toLowerCase() : "";
}

function isSupportedExtension(ext: string): ext is SupportedFileExtension {
  return (SUPPORTED_FILE_EXTENSIONS as readonly string[]).includes(ext);
}

function mimeForExtension(ext: SupportedFileExtension): string {
  switch (ext) {
    case ".csv":
      return "text/csv;charset=utf-8";
    case ".json":
      return "application/json;charset=utf-8";
    default:
      return "text/plain;charset=utf-8";
  }
}

function hasBinaryBytes(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  let controlCount = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0) return true;
    if ((b < 0x09 || (b > 0x0d && b < 0x20)) && b !== 0x1b) {
      controlCount++;
    }
  }
  return controlCount / bytes.length > 0.05;
}

function looksEncrypted(text: string): boolean {
  return /-----BEGIN PGP MESSAGE-----|-----BEGIN ENCRYPTED PRIVATE KEY-----/i.test(
    text,
  );
}

export async function scanAndSanitizeFile(
  file: ScannableFile,
  index: number,
  scope: SessionScope,
  vault: SessionVault,
  options: DetectionOptions = {},
): Promise<FileScanResult> {
  const ext = extractExtension(file.name);
  const aliasBase = `attachment_${index}`;

  if (!isSupportedExtension(ext)) {
    return {
      ok: false,
      aliasName: aliasBase,
      code: "unsupported_format",
      error:
        "Unsupported file type. Only UTF-8 .txt, .csv, .json, .env, and .log files are allowed.",
    };
  }

  const aliasName = `${aliasBase}${ext}`;
  if (file.size > MAX_FILE_BYTES) {
    return {
      ok: false,
      aliasName,
      code: "file_too_large",
      error: "File exceeds the 10 MiB per-file limit (blocked).",
    };
  }

  let bytes: Uint8Array;
  try {
    const buf = await file.arrayBuffer();
    bytes = new Uint8Array(buf);
  } catch {
    return {
      ok: false,
      aliasName,
      code: "unreadable",
      error: "Could not read file bytes (blocked).",
    };
  }

  if (bytes.byteLength > MAX_FILE_BYTES) {
    return {
      ok: false,
      aliasName,
      code: "file_too_large",
      error: "File exceeds the 10 MiB per-file limit (blocked).",
    };
  }

  if (hasBinaryBytes(bytes)) {
    return {
      ok: false,
      aliasName,
      code: "binary_content",
      error: "Binary or NUL-byte content detected (blocked).",
    };
  }

  let decoded: string;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return {
      ok: false,
      aliasName,
      code: "malformed_utf8",
      error: "File is not valid UTF-8 text (blocked).",
    };
  }

  if (looksEncrypted(decoded)) {
    return {
      ok: false,
      aliasName,
      code: "encrypted_content",
      error: "Encrypted payload detected and cannot be scanned (blocked).",
    };
  }

  if (ext === ".json") {
    try {
      JSON.parse(decoded);
    } catch {
      return {
        ok: false,
        aliasName,
        code: "malformed_json",
        error: "Malformed JSON cannot be safely scanned (blocked).",
      };
    }
  }

  // Original file is never mutated; masking produces a new sanitized Blob/File.
  const maskResult = maskForSession(decoded, scope, vault, options);
  const mime = mimeForExtension(ext);
  const sanitizedBlob =
    typeof File === "function"
      ? new File([maskResult.maskedText], aliasName, { type: mime })
      : new Blob([maskResult.maskedText], { type: mime });

  return {
    ok: true,
    aliasName,
    extension: ext,
    byteSize: bytes.byteLength,
    maskResult,
    sanitizedBlob,
  };
}

export async function scanFileBatch(
  files: readonly ScannableFile[],
  scope: SessionScope,
  vault: SessionVault,
  options: DetectionOptions = {},
): Promise<FileScanResult[]> {
  let cumulativeBytes = 0;
  const results: FileScanResult[] = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const ext = extractExtension(file.name);
    const aliasName = isSupportedExtension(ext)
      ? `attachment_${i + 1}${ext}`
      : `attachment_${i + 1}`;

    cumulativeBytes += file.size;
    if (cumulativeBytes > MAX_BATCH_BYTES) {
      results.push({
        ok: false,
        aliasName,
        code: "batch_too_large",
        error: "Batch exceeds the 20 MiB total limit (blocked).",
      });
      continue;
    }

    results.push(await scanAndSanitizeFile(file, i + 1, scope, vault, options));
  }

  return results;
}
