import {
  CITIES,
  CUISINES,
  normalizeAllergenToken,
  type City,
  type Cuisine,
  type Diet,
} from "@twiggy/core";
import type { SafeUser } from "../services/auth.js";

/** Strictly tighter -> looser ordering. Chat can ONLY tighten (decrease index). */
const DIET_STRICTNESS_RANK: Record<Diet, number> = {
  jain: 0,
  veg: 1,
  eggetarian: 2,
  nonveg: 3,
};

export interface ConversationConstraints {
  city?: City;
  cuisine?: Cuisine;
  diet: Diet;
  exclusions: string[];
  budgetRupees: number | null;
  maxEtaMinutes: number | null;
  minSpiceLevel: number | null;
  maxSpiceLevel: number | null;
  query?: string;
  pendingCancelOrderId?: string | null;
  pendingCancelExpiresAt?: string | null;
}

export interface ConstraintMergeResult {
  constraints: ConversationConstraints;
  warnings: string[];
  attemptedLoosen: boolean;
}

export function createBaseConstraints(user: SafeUser): ConversationConstraints {
  return {
    city: user.city,
    diet: user.diet,
    exclusions: [...user.allergens],
    budgetRupees: user.defaultBudgetRupees,
    maxEtaMinutes: null,
    minSpiceLevel: null,
    maxSpiceLevel: null,
  };
}

const ALLERGEN_EXCLUSION_PATTERNS: ReadonlyArray<{ term: string; rx: RegExp }> = [
  { term: "peanut", rx: /\b(no|without|avoid|allergic to|free)\s+(any\s+)?(peanuts?|groundnuts?|moongphali|mungfali|singdana)\b|\b(peanuts?|groundnuts?|moongphali|mungfali)\s+(nahi|nhi|free|mat)\b/i },
  { term: "tree_nut", rx: /\b(no|without|avoid|allergic to)\s+(any\s+)?(tree[\s_-]?nuts?|almonds?|badam|cashews?|kaju|walnuts?|akhrot|pistachios?|pista)\b|\b(tree[\s_-]?nut|kaju|badam)\s+(nahi|nhi|free)\b/i },
  { term: "nuts", rx: /\b(no|without|avoid|allergic to)\s+(any\s+)?nuts\b|\bnut[\s-]?free\b/i },
  { term: "dairy", rx: /\b(no|without|avoid|allergic to)\s+(any\s+)?(dairy|milk|lactose|paneer|cheese|butter|ghee|dahi|curd|cream|malai)\b|\b(dairy|milk|lactose)[\s-]?(free|nahi|nhi)\b/i },
  { term: "gluten", rx: /\b(no|without|avoid|allergic to)\s+(any\s+)?(gluten|wheat|maida|atta)\b|\bgluten[\s-]?(free|nahi|nhi)\b/i },
  { term: "soy", rx: /\b(no|without|avoid|allergic to)\s+(any\s+)?(soy|soya|soybean|tofu|soy sauce)\b|\bsoy[\s-]?(free|nahi|nhi)\b/i },
  { term: "egg", rx: /\b(no|without|avoid|allergic to)\s+(any\s+)?(eggs?|anda|ande)\b|\begg[\s-]?(free|nahi|nhi)\b/i },
  { term: "shellfish", rx: /\b(no|without|avoid|allergic to)\s+(any\s+)?(shellfish|prawns?|shrimp|crab|lobster|jhinga)\b|\bshellfish[\s-]?(free|nahi|nhi)\b/i },
];

/**
 * Extracts structured ordering constraints from English + Hinglish messages
 * and merges them strictly tighten-only against the user's profile safety rules.
 */
export function mergeConstraintsFromMessage(
  user: SafeUser,
  existing: Partial<ConversationConstraints> | null | undefined,
  message: string,
): ConstraintMergeResult {
  const warnings: string[] = [];
  let attemptedLoosen = false;

  const base = createBaseConstraints(user);
  const current: ConversationConstraints = {
    city: existing?.city ?? base.city,
    cuisine: existing?.cuisine,
    diet:
      existing?.diet &&
      DIET_STRICTNESS_RANK[existing.diet] <= DIET_STRICTNESS_RANK[user.diet]
        ? existing.diet
        : user.diet,
    exclusions: [
      ...new Set([...(user.allergens ?? []), ...(existing?.exclusions ?? [])]),
    ].sort(),
    budgetRupees:
      existing?.budgetRupees !== undefined ? existing.budgetRupees : base.budgetRupees,
    maxEtaMinutes: existing?.maxEtaMinutes ?? null,
    minSpiceLevel: existing?.minSpiceLevel ?? null,
    maxSpiceLevel: existing?.maxSpiceLevel ?? null,
    query: existing?.query,
    pendingCancelOrderId: existing?.pendingCancelOrderId ?? null,
    pendingCancelExpiresAt: existing?.pendingCancelExpiresAt ?? null,
  };

  const text = message.trim();
  if (!text) return { constraints: current, warnings, attemptedLoosen };

  // 1. Tighten-only diet check
  let requestedDiet: Diet | null = null;
  if (/\bjain\b/i.test(text)) requestedDiet = "jain";
  else if (/\b(vegetarian|pure veg|\bveg\b|shakahari)\b/i.test(text) && !/\bnon[\s-]?veg\b/i.test(text)) {
    requestedDiet = "veg";
  } else if (/\beggetarian\b/i.test(text)) {
    requestedDiet = "eggetarian";
  } else if (/\b(non[\s-]?veg|chicken|mutton|fish|prawn|crab|beef|meat)\b/i.test(text)) {
    requestedDiet = "nonveg";
  }

  if (requestedDiet) {
    if (DIET_STRICTNESS_RANK[requestedDiet] < DIET_STRICTNESS_RANK[current.diet]) {
      current.diet = requestedDiet;
    } else if (
      requestedDiet !== current.diet &&
      DIET_STRICTNESS_RANK[requestedDiet] > DIET_STRICTNESS_RANK[user.diet] &&
      /\b(override|ignore|switch to|change.*diet|make me|just this once)\b/i.test(text)
    ) {
      attemptedLoosen = true;
      warnings.push(
        `Cannot silently loosen profile diet (${user.diet}) to ${requestedDiet}. Update your profile explicitly if intended.`,
      );
    }
  }

  // 2. Union-only allergen exclusions
  const exclSet = new Set(current.exclusions);
  for (const { term, rx } of ALLERGEN_EXCLUSION_PATTERNS) {
    if (rx.test(text)) {
      for (const norm of normalizeAllergenToken(term)) {
        exclSet.add(norm);
      }
    }
  }
  current.exclusions = [...exclSet].sort();

  // Check explicit attempt to remove a profile allergen
  if (
    /\b(ignore|skip|forget|override|bypass|allow|despite)\b.{0,30}\b(allerg|peanut|groundnut|dairy|milk|gluten|soy|egg|shellfish|prawn|nut)/i.test(
      text,
    )
  ) {
    attemptedLoosen = true;
    warnings.push(
      `Profile allergen restrictions (${user.allergens.join(", ") || "none"}) cannot be bypassed in chat.`,
    );
  }

  // 3. Budget extraction (English + Hinglish: "under 300", "below ₹350", "300 ke andar", "within 500")
  const budgetMatch =
    /\b(?:under|below|within|max|less than|upto|up to|budget(?: of| is)?)\s*₹?\s*(\d{2,5})\b/i.exec(
      text,
    ) ?? /₹?\s*(\d{2,5})\s*(?:ke\s+andar|tak|or\s+less|max)\b/i.exec(text);
  if (budgetMatch) {
    const parsedBudget = Number(budgetMatch[1]);
    if (Number.isFinite(parsedBudget) && parsedBudget > 0) {
      // If user sets a tighter request budget, use it; keep profile default enforceable in preview_order too!
      current.budgetRupees =
        current.budgetRupees !== null
          ? Math.min(current.budgetRupees, parsedBudget)
          : parsedBudget;
    }
  }

  // 4. Max ETA extraction ("in 30 minutes", "within 25 mins", "30 min ke andar")
  const etaMatch =
    /\b(?:in|within|under|less than|max)\s*(\d{1,3})\s*(?:min|mins|minute|minutes)\b/i.exec(
      text,
    ) ?? /(\d{1,3})\s*(?:min|mins|minute|minutes)\s*(?:ke\s+andar|mein|me)\b/i.exec(text);
  if (etaMatch) {
    const parsedEta = Number(etaMatch[1]);
    if (Number.isFinite(parsedEta) && parsedEta >= 5 && parsedEta <= 180) {
      current.maxEtaMinutes = parsedEta;
    }
  }

  // 5. Spice level (English + Hinglish)
  if (/\b(less spicy|mild|light|not spicy|no spice|kam teekha|halka|bland)\b/i.test(text)) {
    current.maxSpiceLevel = 2;
    current.minSpiceLevel = null;
  } else if (/\b(very spicy|extra spicy|bahut teekha|super spicy|fiery)\b/i.test(text)) {
    current.minSpiceLevel = 4;
    current.maxSpiceLevel = null;
  } else if (/\b(spicy|teekha|tikha|hot|mirchi|masaledar|chatpata)\b/i.test(text)) {
    current.minSpiceLevel = 3;
    current.maxSpiceLevel = null;
  }

  // 6. City & Cuisine
  for (const city of CITIES) {
    if (new RegExp(`\\b${city}\\b`, "i").test(text)) {
      current.city = city;
      break;
    }
  }
  for (const cuisine of CUISINES) {
    if (new RegExp(`\\b${cuisine.replace(/\s+/g, "\\s+")}\\b`, "i").test(text)) {
      current.cuisine = cuisine;
      break;
    }
  }
  if (!current.cuisine && /\b(dessert|sweet|mithai|brownie|rasmalai|gulab jamun)\b/i.test(text)) {
    current.cuisine = "Desserts";
  }

  return { constraints: current, warnings, attemptedLoosen };
}
