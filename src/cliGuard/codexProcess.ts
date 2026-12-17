import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { maskText } from "../core";
import type { CodexExecRequest, CodexExecResult } from "./index";

export interface ProcessBoundary { readonly directInteractiveTerminal: boolean; readonly reconstruct: boolean }
export type SpawnFunction = typeof spawn;

/** Spawns only the verified stdin mode. Prompt text is never placed in argv. */
export function spawnCodex(request: CodexExecRequest, boundary?: ProcessBoundary, spawnProcess: SpawnFunction = spawn, executable = "codex"): Promise<CodexExecResult> {
  const effectiveBoundary = boundary ?? { directInteractiveTerminal: !!process.stdin.isTTY && !!process.stdout.isTTY, reconstruct: request.allowReconstruction === true };
  if (request.args.join(" ") !== "exec - --json") return Promise.reject(new Error("Unsupported Codex invocation"));
  return new Promise((resolve, reject) => {
    const child = spawnProcess(executable, ["exec", "-", "--json"], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true, shell: false }) as ChildProcessWithoutNullStreams;
    const stdout: Buffer[] = [], stderr: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(Buffer.from(chunk)));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(Buffer.from(chunk)));
    child.once("error", reject);
    child.once("close", (code) => {
      const raw = Buffer.concat(stdout).toString("utf8");
      // Reconstruction is permitted only when explicitly requested on an interactive TTY.
      const safeOutput = effectiveBoundary.directInteractiveTerminal && effectiveBoundary.reconstruct ? raw : maskText(raw).maskedText;
      resolve({ stdout: safeOutput, exitCode: code ?? 1, stderr: maskText(Buffer.concat(stderr).toString("utf8")).maskedText });
    });
    child.stdin.end(request.stdin, "utf8");
  });
}
