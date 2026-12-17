import { spawn } from "node:child_process";
import { maskText } from "../../core";
import type { CliAgentAdapter } from "../agentAdapter";
import type { SpawnFunction } from "../codexProcess";
import type { CodexExecResult, CodexExecRequest } from "../index";
export function executeStdio(request: CodexExecRequest, executable: string, directTty: boolean, reconstruct: boolean, spawnProcess: SpawnFunction = spawn): Promise<CodexExecResult> {
  return new Promise((resolve, reject) => {
    if (!executable) return reject(new Error("Agent executable is required (--agent-path or SILENT_REDACT_AGENT_PATH)."));
    // Adapters may supply fixed mode/instruction flags, but never the user's
    // prompt. Keep this check at the spawn boundary as a last safety guard.
    if (request.stdin.length > 0 && request.args.some((arg) => arg.includes(request.stdin))) {
      return reject(new Error("Unsafe agent invocation: prompt data must be sent through stdin."));
    }
    const child = spawnProcess(executable, [...request.args], {
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(Buffer.from(chunk)));
    child.stderr.on("data", (chunk: Buffer) => err.push(Buffer.from(chunk)));
    child.once("error", (error) => reject(error));
    child.once("close", (code) => {
      const safeStderr = maskText(Buffer.concat(err).toString("utf8")).maskedText;
      const exitCode = code ?? 1;
      if (exitCode !== 0) {
        const details = safeStderr.trim() || `agent exited with code ${exitCode}`;
        reject(new Error(details));
        return;
      }
      const rawStdout = Buffer.concat(out).toString("utf8");
      const safeStdout = directTty && reconstruct
        ? rawStdout
        : maskText(rawStdout).maskedText;
      resolve({ stdout: safeStdout, stderr: safeStderr, exitCode });
    });
    child.stdin.end(request.stdin, "utf8");
  });
}
export const stdioAdapter:CliAgentAdapter={name:"stdio",defaultExecutable:"",stdinPrompt:true,buildArgs:()=>[],execute:(request,executable,directTty,reconstruct)=>executeStdio(request,executable,directTty,reconstruct)};
