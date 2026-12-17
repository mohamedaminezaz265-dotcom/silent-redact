import type { CliAgentAdapter } from "../agentAdapter";
import { executeStdio } from "./stdio";

const CLAUDE_HEADLESS_ARGS = ["-p", "Respond to the request supplied on stdin."] as const;

/** Claude's documented print mode accepts piped stdin as input context. */
export const claudeAdapter: CliAgentAdapter = {
  name: "claude",
  defaultExecutable: "claude",
  stdinPrompt: true,
  buildArgs: () => CLAUDE_HEADLESS_ARGS,
  execute: (request, executable, directTty, reconstruct) =>
    executeStdio(
      { ...request, args: [...CLAUDE_HEADLESS_ARGS] },
      executable,
      directTty,
      reconstruct,
    ),
};
