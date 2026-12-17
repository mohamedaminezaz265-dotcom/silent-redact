import { maskForSession, resolveAction, SessionVault } from "../core";
import { rehydrateText } from "../engine/rehydrator";
import type { PolicyAction, RiskLevel } from "../shared/contracts";

export interface CliPolicy {
  readonly proUnlocked: boolean;
  readonly paused: boolean;
  readonly actions: Readonly<Record<RiskLevel, PolicyAction>>;
  readonly glossary?: readonly string[];
}
export interface CodexExecRequest { readonly args: readonly string[]; readonly stdin: string; readonly sessionId: string; readonly allowReconstruction?: boolean }
export interface CodexExecResult { readonly stdout: string; readonly exitCode: number; readonly stderr?: string }
export type CodexExecutor = (request: CodexExecRequest) => Promise<CodexExecResult>;
export interface GuardedResult extends CodexExecResult { readonly maskedPrompt: string; readonly maskedCount: number; readonly blocked: boolean }

/** Guard for verified `codex exec -` mode. Each call owns and clears a volatile vault. */
export async function runGuardedCodex(prompt: string, policy: CliPolicy, execute: CodexExecutor, confirmReview?: (maskedPrompt: string) => Promise<boolean>, directInteractiveTerminal = false, reconstruct = false): Promise<GuardedResult> {
  const vault = new SessionVault();
  const scope = { tabId: 0, conversationId: `cli:${crypto.randomUUID()}` };
  try {
    const includeLevels: RiskLevel[] = [];
    if (!policy.paused) includeLevels.push("L1", "L2");
    if (policy.proUnlocked) includeLevels.push("L3", "L4");
    const masked = maskForSession(prompt, scope, vault, { glossary: policy.glossary, includeLevels });
    const actions = masked.findings.map(f => resolveAction(f.level, policy.actions[f.level]));
    if (actions.includes("block")) return { stdout: "", exitCode: 2, maskedPrompt: masked.maskedText, maskedCount: masked.findings.length, blocked: true };
    if (actions.includes("review") && !(await confirmReview?.(masked.maskedText))) return { stdout: "", exitCode: 3, maskedPrompt: masked.maskedText, maskedCount: masked.findings.length, blocked: true };
    // Codex CLI documents `exec -` as reading its initial prompt from stdin.
    const result = await execute({ args: ["exec", "-", "--json"], stdin: masked.maskedText, sessionId: scope.conversationId, allowReconstruction: directInteractiveTerminal && reconstruct });
    const output = directInteractiveTerminal && reconstruct ? rehydrateText(result.stdout, vault.snapshot(scope)) : result.stdout;
    return { ...result, stdout: output, maskedPrompt: masked.maskedText, maskedCount: masked.findings.length, blocked: false };
  } finally { vault.clearConversation(scope); }
}
