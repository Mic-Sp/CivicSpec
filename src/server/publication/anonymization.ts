import "server-only";
import type { AnonymousInput } from "./validation";

const lookalikes: Record<string, string> = { а: "a", е: "e", о: "o", р: "p", с: "c", у: "y", х: "x", і: "i", ј: "j", α: "a", β: "b", ε: "e", η: "h", ι: "i", κ: "k", μ: "m", ν: "n", ο: "o", ρ: "p", τ: "t", χ: "x" };
export function identityText(value: string) {
  const normalized = value.normalize("NFKD").replace(/[\p{M}\p{Cf}]/gu, "").toLowerCase();
  return Array.from(normalized, ch => lookalikes[ch] ?? ch).join("").replace(/[^\p{L}\p{N}]/gu, "");
}
export type Identity = { names: string[]; contacts: string[]; registration: string[] };
const common = new Set(["the", "and", "community", "group", "foundation", "nonprofit", "organization", "synthetic", "test", "individual", "inc", "llc"]);
export function scanAnonymous(profile: AnonymousInput, identity: Identity) {
  const known = new Set(identity.contacts.map(identityText).filter(value => value.length >= 4));
  for (const contact of identity.contacts) {
    try { const host = new URL(contact).hostname; if (host) known.add(identityText(host)); } catch { /* Email-only contacts are checked separately. */ }
    if (contact.includes("@")) known.add(identityText(contact.split("@").at(-1)!));
  }
  for (const name of identity.names) {
    const full = identityText(name);
    if (full.length >= 3) known.add(full);
    for (const part of name.split(/[^\p{L}\p{N}]+/u)) {
      const token = identityText(part);
      if (token.length >= 3 && !common.has(token)) known.add(token);
    }
  }
  for (const registration of identity.registration) {
    const normalized = identityText(registration);
    if (normalized.length >= 4) known.add(normalized);
  }
  const rules: [string, RegExp][] = [
    ["email or contact detail", /[\w.+-]+\s*(?:@|\[at\]|\(at\))\s*[\w.-]+(?:\s*(?:\.|\[dot\]|\(dot\))\s*[a-z]{2,})?/i],
    ["web address, domain, or account handle", /(?:[a-z][a-z\d+.-]*:\/\/|www\.|mailto:|github\.com|@[\w-]{2,}|\b[\w-]+\s*\.\s*(?:com|org|net|gov|edu|io|dev|app|co|us|uk|ai)\b)/i],
    ["phone or sensitive numeric identifier", /(?:\+?\d[\d ().-]{6,}\d|\b\d{3}[- ]\d{2}[- ]\d{4}\b|\b\d{2}-\d{7}\b)/],
    ["street address", /\b\d{1,6}\s+(?:[\p{L}\d.'-]+\s+){0,5}(?:street|st|avenue|ave|road|rd|lane|ln|drive|dr|court|ct|boulevard|blvd|way|suite)\b/iu],
    ["postal address or location coordinates", /(?:\bP\.?\s*O\.?\s*Box\s*\d+|\b\d{5}(?:-\d{4})?\b|\b[A-Z]\d[A-Z]\s?\d[A-Z]\d\b|\b-?\d{1,3}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,})/i],
    ["personal name or credential", /(?:\b(?:Mr|Mrs|Ms|Dr)\.\s+[\p{L}]+|\b(?:ssn|social security|date of birth|api[_ -]?key|password|secret token)\b)/iu],
    ["hidden, encoded, or markup content", /(?:[\p{Cf}]|<[^>]+>|&#?\w+;|%[a-f\d]{2}|data:|base64)/iu],
  ];
  const issues: string[] = [];
  for (const [field, value] of Object.entries(profile)) {
    if (typeof value !== "string" && !Array.isArray(value)) continue;
    const content = Array.isArray(value) ? value.join(" ") : value;
    const normalized = identityText(content);
    if ([...known].some(identifier => normalized.includes(identifier))) issues.push(`${field}: remove a known stakeholder or organization identifier.`);
    for (const [label, expression] of rules) if (expression.test(content.normalize("NFKC"))) issues.push(`${field}: remove ${label}.`);
  }
  return [...new Set(issues)];
}

// Explicit allowlist for future catalog consumers; no project/owner/repository joins.
export function anonymousDto(profile: AnonymousInput) {
  return {
    publicTitle: profile.publicTitle, sanitizedProblem: profile.sanitizedProblem, sanitizedObjective: profile.sanitizedObjective,
    sanitizedScope: profile.sanitizedScope, sanitizedCriteria: profile.sanitizedCriteria, communityImpact: profile.communityImpact,
    dependenciesSummary: profile.dependenciesSummary, technicalStack: profile.technicalStack, publicCategory: profile.publicCategory,
    publicSkills: [...profile.publicSkills], complexity: profile.complexity,
    estimatedHoursMin: profile.estimatedHoursMin, estimatedHoursMax: profile.estimatedHoursMax,
  };
}
