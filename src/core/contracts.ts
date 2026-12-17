export type RiskLevel = "L1" | "L2" | "L3" | "L4";
export type EntityType = "EMAIL" | "PHONE" | "GOV_ID" | "HEALTH_DATA" | "CARD" | "API_KEY" | "SECRET" | "PRIVATE_KEY";
export type DetectionConfidence = "high" | "medium" | "low";
export interface Finding { readonly type: EntityType; readonly level: RiskLevel; readonly confidence: DetectionConfidence; readonly start: number; readonly end: number }
export interface MaskResult { readonly maskedText: string; readonly findings: readonly Finding[]; readonly counts: Readonly<Partial<Record<EntityType, number>>> }
export interface SessionScope { readonly tabId: number; readonly conversationId: string }
export interface DetectionOptions { readonly glossary?: readonly string[]; readonly languageHints?: readonly string[] }
