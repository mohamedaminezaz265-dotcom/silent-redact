/** Runtime-neutral engine surface shared with desktop wrappers. */
export { detect } from "./detector";
export { maskText, maskFindings } from "./masker";
export { maskForSession } from "./maskForSession";
export { SessionVault } from "./sessionVault";
export { resolveAction, POLICY_FLOOR } from "./policyFloor";
export type { Action } from "./policyFloor";
export type { DetectionOptions, EntityType, Finding, RiskLevel, SessionScope, MaskResult } from "./contracts";
