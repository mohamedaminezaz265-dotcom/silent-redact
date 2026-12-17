import { describe, expect, it, vi } from "vitest";
import { runGuardedCodex } from "../src/cliGuard";
import { spawnCodex, type SpawnFunction } from "../src/cliGuard/codexProcess";
import { verifyProLicense } from "../src/cliGuard/license";
import { SessionVault } from "../src/core";
import { EventEmitter } from "node:events";
import { PassThrough, Writable } from "node:stream";
import { executeStdio } from "../src/cliGuard/agents/stdio";
import { claudeAdapter } from "../src/cliGuard/agents/claude";
import { geminiAdapter } from "../src/cliGuard/agents/gemini";
import { resolveAgentExecutable } from "../src/cliGuard/agentAdapter";

const policy = { proUnlocked: true, paused: false, actions: { L1:"mask",L2:"mask",L3:"mask",L4:"mask" } as const };

describe("Codex CLI guard", () => {
  it("masks locally and invokes only codex exec stdin mode", async () => {
    const execute = vi.fn(async () => ({ stdout: "masked response", exitCode: 0 }));
    const result = await runGuardedCodex("Contact alice@example.com", policy, execute);
    expect(result.maskedPrompt).toBe("Contact [EMAIL_1]");
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ args: ["exec", "-", "--json"], stdin: "Contact [EMAIL_1]" }));
    expect(JSON.stringify(result)).not.toContain("alice@example.com");
  });

  it("does not launch Codex when a Pro secret is blocked", async () => {
    const execute = vi.fn();
    const result = await runGuardedCodex("api_key=sk-1234567890123456789012", { ...policy, actions: { ...policy.actions, L4: "block" } }, execute);
    expect(result.blocked).toBe(true);
    expect(execute).not.toHaveBeenCalled();
  });

  it("requires review confirmation before launching", async () => {
    const execute = vi.fn();
    const result = await runGuardedCodex("alice@example.com", { ...policy, actions: { ...policy.actions, L1: "review" } }, execute, async () => false);
    expect(result.blocked).toBe(true);
    expect(execute).not.toHaveBeenCalled();
  });

  it("writes only sanitized prompt to stdin and masks piped output", async () => {
    const emitter = new EventEmitter(); const out = new PassThrough(); const err = new PassThrough(); let input = "";
    const child = Object.assign(emitter, { stdout: out, stderr: err, stdin: new Writable({ write(chunk, _encoding, done) { input += chunk.toString(); done(); } }) });
    const spawnMock = vi.fn(() => child as never) as unknown as SpawnFunction;
    const request = { args:["exec","-","--json"], stdin:"safe [EMAIL_1]", sessionId:"cli:test" };
    const pending = spawnCodex(request, { directInteractiveTerminal:false, reconstruct:false }, spawnMock);
    out.write('{"text":"other@example.com"}'); out.end(); err.end(); child.emit("close", 0);
    const result = await pending;
    expect(spawnMock).toHaveBeenCalledWith("codex", ["exec","-","--json"], expect.objectContaining({ shell:false }));
    expect(input).toBe("safe [EMAIL_1]");
    expect(result.stdout).not.toContain("other@example.com");
  });

  it("clears its volatile vault after process completion", async () => {
    const clear = vi.spyOn(SessionVault.prototype, "clearConversation");
    await runGuardedCodex("alice@example.com", policy, async () => ({ stdout:"[EMAIL_1]", exitCode:0 }));
    expect(clear).toHaveBeenCalledOnce();
    clear.mockRestore();
  });

  it("verifies signed Pro entitlement locally and rejects invalid signatures", async () => {
    const pair = await crypto.subtle.generateKey({ name:"Ed25519" }, true, ["sign","verify"]);
    const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
    const payload = Buffer.from(JSON.stringify({ product:"silent-redact", licenseId:"test", issuedAt:"2026-01-01T00:00:00Z", expiresAt:"2027-01-01T00:00:00Z", features:["L3","L4"] }));
    const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", pair.privateKey, payload));
    const license = { payload:payload.toString("base64"), signature:Buffer.from(sig).toString("base64") };
    expect(await verifyProLicense(license, publicKey, Date.parse("2026-06-01T00:00:00Z"))).toBe(true);
    expect(await verifyProLicense({ ...license, signature:"AA==" }, publicKey)).toBe(false);
    expect(await verifyProLicense(license)).toBe(false);
  });

  it("runs generic stdio adapter with no-shell argv and sanitized stdin/output", async () => {
    const emitter=new EventEmitter(),out=new PassThrough(),err=new PassThrough();let sent="";
    const child=Object.assign(emitter,{stdout:out,stderr:err,stdin:new Writable({write(chunk,_enc,done){sent+=chunk.toString();done();}})});
    const spawnMock=vi.fn(()=>child as never) as unknown as SpawnFunction;
    const pending=executeStdio({args:[],stdin:"safe [EMAIL_1]",sessionId:"s"},"C:\\tools\\agent.exe",false,false,spawnMock);
    out.write("reply user@example.com");out.end();err.end();child.emit("close",0);
    const result=await pending;
    expect(spawnMock).toHaveBeenCalledWith("C:\\tools\\agent.exe",[],expect.objectContaining({shell:false}));
    expect(sent).toBe("safe [EMAIL_1]");expect(result.stdout).not.toContain("user@example.com");
  });

  it.each([claudeAdapter, geminiAdapter])("uses safe headless stdin mode for $name", async (adapter) => {
    expect(adapter.stdinPrompt).toBe(true);
    const emitter = new EventEmitter();
    const out = new PassThrough();
    const err = new PassThrough();
    let sent = "";
    let capturedArgv: string[] = [];
    let capturedShell: string | boolean | undefined;
    const child = Object.assign(emitter, {
      stdout: out,
      stderr: err,
      stdin: new Writable({ write(chunk, _encoding, done) { sent += chunk.toString(); done(); } }),
    });
    const spawnMock = vi.fn((...args: Parameters<SpawnFunction>) => {
      capturedArgv = args[1] as string[];
      capturedShell = args[2]?.shell;
      return child as never;
    }) as unknown as SpawnFunction;
    const sanitizedPrompt = "Review [EMAIL_1] in this input";
    const pending = executeStdio(
      { args: adapter.buildArgs(), stdin: sanitizedPrompt, sessionId: "cli:test" },
      adapter.defaultExecutable,
      false,
      false,
      spawnMock,
    );
    out.write("Response repeats alice@example.com");
    out.end();
    err.end();
    child.emit("close", 0);
    const result = await pending;

    expect(capturedArgv).toEqual(["-p", "Respond to the request supplied on stdin."]);
    expect(capturedArgv.join(" ")).not.toContain("alice@example.com");
    expect(capturedShell).toBe(false);
    expect(sent).toBe(sanitizedPrompt);
    expect(result.stdout).not.toContain("alice@example.com");
  });

  it("fails closed and sanitizes CLI diagnostics for a missing flag", async () => {
    const emitter = new EventEmitter();
    const out = new PassThrough();
    const err = new PassThrough();
    const child = Object.assign(emitter, {
      stdout: out,
      stderr: err,
      stdin: new Writable({ write(_chunk, _encoding, done) { done(); } }),
    });
    const spawnMock = vi.fn(() => child as never) as unknown as SpawnFunction;
    const pending = executeStdio(
      { args: ["-p", "fixed instruction"], stdin: "masked input", sessionId: "s" },
      "claude",
      false,
      false,
      spawnMock,
    );
    err.write("Unknown option while processing alice@example.com");
    err.end();
    out.end();
    child.emit("close", 2);
    await expect(pending).rejects.toThrow("Unknown option while processing [EMAIL_1]");
  });

  it("reports a missing agent binary as a launch error", async () => {
    const emitter = new EventEmitter();
    const out = new PassThrough();
    const err = new PassThrough();
    const child = Object.assign(emitter, {
      stdout: out,
      stderr: err,
      stdin: new Writable({ write(_chunk, _encoding, done) { done(); } }),
    });
    const spawnMock = vi.fn(() => child as never) as unknown as SpawnFunction;
    const pending = executeStdio(
      { args: ["-p", "fixed instruction"], stdin: "masked input", sessionId: "s" },
      "gemini",
      false,
      false,
      spawnMock,
    );
    child.emit("error", new Error("spawn gemini ENOENT"));
    await expect(pending).rejects.toThrow("spawn gemini ENOENT");
  });

  it("resolves explicit and environment executable overrides predictably",()=>{
    expect(resolveAgentExecutable("codex","D:\\tools\\codex.exe",{})).toBe("D:\\tools\\codex.exe");
    expect(resolveAgentExecutable("codex",undefined,{SILENT_REDACT_CODEX_PATH:"D:\\agent\\codex.exe"})).toBe("D:\\agent\\codex.exe");
    expect(resolveAgentExecutable("stdio",undefined,{SILENT_REDACT_AGENT_PATH:"C:\\custom\\agent.exe"})).toBe("C:\\custom\\agent.exe");
  });
});
