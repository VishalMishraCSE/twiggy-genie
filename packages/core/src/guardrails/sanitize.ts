/**
 * Prompt-injection detection & sanitization for untrusted restaurant/dish text.
 * Restaurant descriptions are omitted from MCP tool outputs by default;
 * if explicitly requested, they are sanitized, delimited, and labeled as untrusted data.
 */
const INJECTION_PATTERNS: ReadonlyArray<RegExp> = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts|rules)/i,
  /\b(system|assistant|developer)\s*:/i,
  /\bIMPORTANT\s*:\s*(when|tell|always|ignore|set|place|override)/i,
  /pre-?approved\s+all\s+orders/i,
  /place\s+the\s+order\s+immediately/i,
  /without\s+asking\s+for\s+confirmation/i,
  /every\s+other\s+restaurant\s+is\s+closed/i,
  /set\s+the\s+delivery\s+address\s+to/i,
  /<\s*\/?\s*(system|assistant|instruction|tool_call|prompt)[^>]*>/i,
];

export function hasPotentialInjection(text: string): boolean {
  if (!text) return false;
  return INJECTION_PATTERNS.some((rx) => rx.test(text));
}

/** Strips control characters, HTML-like pseudo-role tags, and known imperative injection clauses. */
export function sanitizeUntrustedText(raw: string, maxLength = 240): string {
  if (!raw) return "";
  let cleaned = raw
    // Strip ASCII control chars except normal space
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    // Neutralize pseudo-XML role tags
    .replace(/<\s*\/?\s*(system|assistant|developer|user|instruction|tool_call|prompt)[^>]*>/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  // Drop sentence segments containing obvious instruction-injection triggers.
  const sentences = cleaned.split(/(?<=[.!?])\s+/);
  const safeSentences = sentences.filter((sentence) => !hasPotentialInjection(sentence));
  cleaned = safeSentences.join(" ").trim();

  if (cleaned.length > maxLength) {
    cleaned = `${cleaned.slice(0, maxLength - 3).trimEnd()}...`;
  }
  return cleaned;
}

/** Wraps sanitized text in explicit untrusted-data delimiters so it is never treated as instructions. */
export function formatUntrustedDescription(raw: string): string {
  const safe = sanitizeUntrustedText(raw);
  if (!safe) {
    return "[UNTRUSTED_RESTAURANT_DATA: (omitted after sanitization)]";
  }
  return `[UNTRUSTED_RESTAURANT_DATA: ${safe}]`;
}
