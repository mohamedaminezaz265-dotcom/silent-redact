#!/usr/bin/env node
import { generateKeyPairSync } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { isAbsolute, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const arg = process.argv.indexOf("--out-dir");
const outArg = arg >= 0 ? process.argv[arg + 1] : "";
if (!outArg || !isAbsolute(outArg)) throw new Error("Pass --out-dir with an absolute directory outside the repository.");
const outDir = resolve(outArg);
if (outDir === root || outDir.startsWith(`${root}${sep}`)) throw new Error("Private keys must be generated outside the repository.");
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const publicRaw = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64");
await mkdir(outDir, { recursive: true });
await writeFile(resolve(outDir, "silent-redact-ed25519-private.pem"), privateKey.export({ format: "pem", type: "pkcs8" }), { flag: "wx", mode: 0o600 });
await writeFile(resolve(outDir, "silent-redact-ed25519-public.txt"), `${publicRaw}\n`, { flag: "wx" });
process.stdout.write(`Public key (pin in src/shared/license.ts): ${publicRaw}\nPrivate key written only to the requested external directory.\n`);
