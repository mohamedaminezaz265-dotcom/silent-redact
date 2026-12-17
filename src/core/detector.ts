import type { DetectionOptions, EntityType, Finding, RiskLevel } from "./contracts";

interface Candidate extends Finding { readonly priority: number }
const patterns: Array<{ type: EntityType; level: RiskLevel; confidence: Finding["confidence"]; regex: RegExp; priority: number }> = [
  { type: "PRIVATE_KEY", level: "L4", confidence: "high", regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----[\s\S]{20,}?-----END (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g, priority: 100 },
  // API keys are not always long production credentials: test and sandbox
  // keys often use short `sk-test...` forms. Detect these before any send.
  { type: "API_KEY", level: "L4", confidence: "high", regex: /\b(?:sk-(?:(?:test|live)[_-]?[A-Za-z0-9_-]{4,}|[A-Za-z0-9_-]{8,})|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b/gi, priority: 90 },
  { type: "SECRET", level: "L4", confidence: "medium", regex: /\b(?:password|passwd|secret|token|api[_-]?key)\s*[:=]\s*["']?[^\s"']{8,}/gi, priority: 80 },
  { type: "CARD", level: "L3", confidence: "high", regex: /\b(?:\d[ -]*?){13,19}\b/g, priority: 70 },
  { type: "EMAIL", level: "L1", confidence: "high", regex: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, priority: 60 },
  { type: "GOV_ID", level: "L2", confidence: "medium", regex: /(?:\b(?:passport|national\s*id|tax\s*id|ssn|government\s*id|nin|cni|cin|num[eé]ro\s*(?:de\s*)?(?:carte\s*)?identit[eé]|n[°o]\s*fiscal)\s*(?:number|no\.?|#)?\s*[:=]?\s*[A-Z0-9-]{5,20}\b|(?:رقم\s*(?:البطاقة\s*الوطنية|الهوية|جواز\s*السفر))\s*[:=]?\s*[A-Z0-9-]{5,20})/gi, priority: 50 },
  { type: "PHONE", level: "L1", confidence: "low", regex: /(?<!\w)\+?\d(?:[\d ()./-]{6,}\d)(?!\w)/g, priority: 40 },
];
const HEALTH_TERMS = /\b(?:diagnosed with|medical record|patient|prescription|blood pressure|diabetes|cancer|hiv|mental health|dossier m[eé]dical|patient|ordonnance|diab[eè]te|cancer|sant[eé] mentale)\b|(?:ملف\s*طبي|مريض|وصفة\s*طبية|ضغط\s*الدم|السكري|الصحة\s*النفسية)/gi;

function normalizeDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, digit => {
    const code = digit.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

function luhn(candidate: string): boolean {
  const digits = candidate.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0, double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (double && (n *= 2) > 9) n -= 9;
    sum += n; double = !double;
  }
  return sum % 10 === 0;
}

function isExplicitInternationalPhone(candidate: Candidate, text: string): boolean {
  return candidate.type === "PHONE" && text[candidate.start] === "+";
}

function splitAdjacentTimestamp(candidate: Candidate, text: string): {
  readonly phone: Candidate;
  readonly coverageEnd: number;
} {
  if (!isExplicitInternationalPhone(candidate, text)) {
    return { phone: candidate, coverageEnd: candidate.end };
  }

  // Flattened DOM text can join an international phone directly to HH:MM,
  // e.g. +21269876543212:17. The phone regex sees the hour digits as part of
  // the number; keep those digits in the overlap guard for card detection,
  // but exclude them from the masked phone span.
  const timestampFollows = /^:\d{2}(?:$|\D)/.test(text.slice(candidate.end));
  const matchedNumber = text.slice(candidate.start, candidate.end);
  const hour = matchedNumber.match(/\d{2}$/)?.[0];
  if (!timestampFollows || !hour) {
    return { phone: candidate, coverageEnd: candidate.end };
  }

  const phoneEnd = candidate.end - hour.length;
  const phoneDigits = text.slice(candidate.start, phoneEnd).replace(/\D/g, "");
  if (phoneDigits.length < 7) {
    return { phone: candidate, coverageEnd: candidate.end };
  }

  return {
    phone: { ...candidate, end: phoneEnd },
    coverageEnd: candidate.end,
  };
}

export function detect(text: string, options: DetectionOptions = {}): readonly Finding[] {
  const normalizedText = normalizeDigits(text);
  const candidates: Candidate[] = [];
  for (const rule of patterns) {
    rule.regex.lastIndex = 0;
    for (const match of normalizedText.matchAll(rule.regex)) {
      const value = match[0];
      if (!value) continue;
      if (rule.type === "CARD" && !luhn(value)) continue;
      const start = match.index ?? 0;
      candidates.push({ type: rule.type, level: rule.level, confidence: rule.confidence, start, end: start + value.length, priority: rule.priority });
    }
  }
  HEALTH_TERMS.lastIndex = 0;
  for (const match of normalizedText.matchAll(HEALTH_TERMS)) {
    const start = match.index ?? 0;
    candidates.push({ type: "HEALTH_DATA", level: "L2", confidence: "low", start, end: start + match[0].length, priority: 30 });
  }
  for (const term of options.glossary ?? []) {
    if (term.length < 2) continue;
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(escaped, "giu");
    for (const match of normalizedText.matchAll(re)) {
      const start = match.index ?? 0;
      candidates.push({ type: "SECRET", level: "L4", confidence: "high", start, end: start + match[0].length, priority: 110 });
    }
  }
  // A plus-prefixed international phone can contain a digit run that happens
  // to pass Luhn when adjacent extension/context digits are included. Split a
  // directly attached HH:MM timestamp from the phone while retaining the
  // original span as a card-overlap guard.
  const phoneSpans = new Map<Candidate, { readonly phone: Candidate; readonly coverageEnd: number }>();
  for (const candidate of candidates) {
    if (candidate.type === "PHONE" && text[candidate.start] === "+") {
      phoneSpans.set(candidate, splitAdjacentTimestamp(candidate, normalizedText));
    }
  }
  const normalizedCandidates = candidates.map((candidate) => phoneSpans.get(candidate)?.phone ?? candidate);
  const nonPhoneCandidates = normalizedCandidates.filter((candidate) => {
    if (candidate.type !== "CARD") return true;
    return ![...phoneSpans.values()].some((phone) =>
      phone.phone.start <= candidate.start && phone.coverageEnd >= candidate.end,
    );
  });
  nonPhoneCandidates.sort((a, b) => b.priority - a.priority || a.start - b.start || b.end - a.end);
  const accepted: Candidate[] = [];
  for (const candidate of nonPhoneCandidates) {
    if (!accepted.some(item => candidate.start < item.end && item.start < candidate.end)) accepted.push(candidate);
  }
  return accepted.sort((a, b) => a.start - b.start).map(({ priority: _priority, ...finding }) => finding);
}
