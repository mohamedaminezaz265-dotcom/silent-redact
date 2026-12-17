import type { CliAgentAdapter } from "../agentAdapter";
import { executeStdio } from "./stdio";

const GEMINI_HEADLESS_ARGS = ["-p", "Respond to the request supplied on stdin."] as const;

/** Gemini headless mode accepts piped stdin as context alongside a fixed prompt. */
export const geminiAdapter: CliAgentAdapter = {
  name: "gemini",
  defaultExecutable: "gemini",
  stdinPrompt: true,
  buildArgs: () => GEMINI_HEADLESS_ARGS,
  execute: (request, executable, directTty, reconstruct) =>
    executeStdio(
      { ...request, args: [...GEMINI_HEADLESS_ARGS] },
      executable,
      directTty,
      reconstruct,
    ),
};
