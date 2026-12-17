import type { SessionScope } from "./contracts";

/** Volatile-only store. It deliberately has no serialization or storage adapter. */
export class SessionVault {
  readonly #scopes = new Map<string, Map<string, string>>();
  private scopeKey(scope: SessionScope): string { return `${scope.tabId}\u0000${scope.conversationId}`; }

  put(scope: SessionScope, token: string, original: string): void {
    const key = this.scopeKey(scope);
    let map = this.#scopes.get(key);
    if (!map) { map = new Map(); this.#scopes.set(key, map); }
    map.set(token, original);
  }

  get(scope: SessionScope, token: string): string | undefined { return this.#scopes.get(this.scopeKey(scope))?.get(token); }
  snapshot(scope: SessionScope): ReadonlyMap<string, string> { return new Map(this.#scopes.get(this.scopeKey(scope)) ?? []); }
  clearConversation(scope: SessionScope): void { this.#scopes.delete(this.scopeKey(scope)); }
  clearTab(tabId: number): void {
    for (const key of this.#scopes.keys()) if (key.startsWith(`${tabId}\u0000`)) this.#scopes.delete(key);
  }
  clearAll(): void { this.#scopes.clear(); }
  get scopeCount(): number { return this.#scopes.size; }
}
