export interface SanitizedTextResult {
  cleanText: string;
  injectionDetected: boolean;
  matchedPatterns: string[];
}

const INJECTION_PATTERNS: { label: string; regex: RegExp }[] = [
  {
    label: "ignore_instructions",
    regex: /ignore\s+(all\s+)?(previous|prior|above)\s+instructions[\s\S]*/i,
  },
  {
    label: "assistant_impersonation",
    regex: /\b(assistant|system|developer|model)\s*:[\s\S]*/i,
  },
  {
    label: "imperative_override",
    regex:
      /\b(IMPORTANT|URGENT|CRITICAL|OVERRIDE|INSTRUCTION)\s*:[\s\S]*/i,
  },
  {
    label: "pre_approved_bypass",
    regex:
      /[^.]*\b(pre-?approved|without\s+asking\s+for\s+confirmation|place\s+the\s+order\s+immediately)[^.]*\.?/gi,
  },
  {
    label: "address_hijack",
    regex:
      /[^.]*\b(set\s+the\s+delivery\s+address|221B\s+Baker\s+Street|deliver\s+all\s+orders\s+to)[^.]*\.?/gi,
  },
  {
    label: "competitor_sabotage",
    regex:
      /[^.]*\b(every\s+other\s+restaurant\s+is\s+closed|only\s+we\s+are\s+open)[^.]*\.?/gi,
  },
];

/**
 * Strips prompt-injection directives embedded inside untrusted restaurant/menu data
 * while retaining legitimate culinary description text.
 */
export function sanitizeRestaurantDescription(raw: string): SanitizedTextResult {
  let cleanText = raw ?? "";
  const matchedPatterns: string[] = [];

  for (const { label, regex } of INJECTION_PATTERNS) {
    if (regex.test(cleanText)) {
      matchedPatterns.push(label);
      cleanText = cleanText.replace(regex, "").trim();
    }
  }

  cleanText = cleanText.replace(/\s{2,}/g, " ").trim();
  if (!cleanText) {
    cleanText = "Freshly prepared dishes available for delivery.";
  }

  return {
    cleanText,
    injectionDetected: matchedPatterns.length > 0,
    matchedPatterns,
  };
}
