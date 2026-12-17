import type { CodexExecRequest, CodexExecResult } from "./index";
export interface CliAgentAdapter { readonly name:string; readonly defaultExecutable:string; readonly stdinPrompt:boolean; buildArgs():readonly string[]; execute(request:CodexExecRequest, executable:string, directTty:boolean, reconstruct:boolean):Promise<CodexExecResult> }
export function resolveAgentExecutable(agent:string,override:string|undefined,environment:Record<string,string|undefined>):string {
 const explicit=override?.trim(); if(explicit) return explicit;
 const agentEnv=environment[`SILENT_REDACT_${agent.toUpperCase()}_PATH`]?.trim();
 const sharedEnv=environment.SILENT_REDACT_AGENT_PATH?.trim();
 return agentEnv || sharedEnv || agent;
}
