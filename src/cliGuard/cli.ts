#!/usr/bin/env node
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { loadProEntitlement } from "./license";
import { runGuardedCodex, type CliPolicy } from "./index";
import { spawnCodex } from "./codexProcess";
import { codexAdapter } from "./agents/codex";
import { stdioAdapter } from "./agents/stdio";
import { claudeAdapter } from "./agents/claude";
import { geminiAdapter } from "./agents/gemini";
import { resolveAgentExecutable } from "./agentAdapter";
import { maskText } from "../core";

async function main(): Promise<void> {
  const direct = !!stdin.isTTY && !!stdout.isTTY;
  const args = process.argv.slice(2);
  const legacyCodex = process.argv[1]?.includes("silent-redact-codex");
  const agentName = legacyCodex ? "codex" : valueAfter(args, "--agent") ?? "codex";
  const adapters = [codexAdapter, stdioAdapter, claudeAdapter, geminiAdapter];
  const adapter = adapters.find(item => item.name === agentName);
  if (!adapter) throw new Error(`Unknown agent: ${agentName}`);
  const executable = resolveAgentExecutable(agentName, valueAfter(args, "--agent-path"), process.env);
  const reconstruct = args.includes("--reconstruct");
  const prompt = await readInput();
  const proUnlocked = await loadProEntitlement();
  const actions = { L1: "mask", L2: "mask", L3: args.includes("--review-l3") ? "review" : "mask", L4: args.includes("--block-l4") ? "block" : "mask" } as const;
  const policy: CliPolicy = { proUnlocked, paused: false, actions };
  const confirm = async (masked: string) => {
    if (!direct) return false;
    const rl = createInterface({ input: stdin, output: stdout });
    try { stdout.write(`Review sanitized prompt:\n${masked}\nRun agent? [y/N] `); return (await rl.question("")).trim().toLowerCase() === "y"; }
    finally { rl.close(); }
  };
  try {
    if (!adapter.stdinPrompt) throw new Error(`Agent "${agentName}" has no verified stdin prompt mode.`);
    const result = await runGuardedCodex(prompt, policy, (request) => adapter.name === "codex" ? spawnCodex(request, undefined, undefined, executable) : adapter.execute(request, executable, direct, reconstruct), confirm, direct, reconstruct);
    if (result.blocked) { process.exitCode = result.exitCode; return; }
    if (result.stderr && result.exitCode !== 0) {
      process.stderr.write(`Silent Redact: Agent launch failed (${maskText(result.stderr).maskedText})\n`);
    }
    stdout.write(result.stdout);
    process.exitCode = result.exitCode;
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown error";
    process.stderr.write(`Silent Redact: Agent launch failed (${maskText(detail).maskedText})\n`);
    process.exitCode = 1;
  }
}

function valueAfter(args:string[],name:string):string|undefined{const i=args.indexOf(name);return i>=0?args[i+1]:undefined;}

async function readInput(): Promise<string> {
  if (stdin.isTTY) {
    const rl = createInterface({ input: stdin, output: stdout });
    try { return await rl.question("Prompt for Codex: "); } finally { rl.close(); }
  }
  let text = "";
  for await (const chunk of stdin) text += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
  return text;
}
void main();
