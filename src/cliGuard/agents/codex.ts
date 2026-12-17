import type { CliAgentAdapter } from "../agentAdapter";
import { spawnCodex } from "../codexProcess";
export const codexAdapter:CliAgentAdapter={name:"codex",defaultExecutable:"codex",stdinPrompt:true,buildArgs:()=>["exec","-","--json"],execute:(request,executable,directTty,reconstruct)=>spawnCodex({...request,args:["exec","-","--json"]},{directInteractiveTerminal:directTty,reconstruct},undefined,executable)};
