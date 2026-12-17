#!/usr/bin/env node
import { createPrivateKey, sign } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

function arg(name) { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : ""; }
const privatePath = arg("--private-key"), licenseId = arg("--license-id"), expiresAt = arg("--expires"), out = arg("--out");
if (!privatePath || !licenseId || !expiresAt || !out || !Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now()) {
  throw new Error("Usage: node scripts/sign-license.mjs --private-key <external PEM> --license-id <id> --expires <future ISO date> --out <license.json>");
}
const payload = Buffer.from(JSON.stringify({ product: "silent-redact", licenseId, issuedAt: new Date().toISOString(), expiresAt: new Date(expiresAt).toISOString(), features: ["L3", "L4"] }));
const signature = sign(null, payload, createPrivateKey(await readFile(resolve(privatePath))));
await writeFile(resolve(out), `${JSON.stringify({ payload: payload.toString("base64"), signature: signature.toString("base64") }, null, 2)}\n`, { flag: "wx" });
process.stdout.write("Signed Pro license created. Keep the private key offline.\n");
