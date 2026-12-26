import type { CanonicalAllergen } from "../constants.js";

/**
 * Synonym map for canonical allergen normalization (English + Indian/Hinglish terms).
 * Generic "nut"/"nuts" intentionally expands to BOTH peanut and tree_nut (fail safe).
 */
const ALLERGEN_SYNONYM_MAP: Readonly<Record<string, ReadonlyArray<string>>> = {
  // Peanut
  peanut: ["peanut"],
  peanuts: ["peanut"],
  groundnut: ["peanut"],
  groundnuts: ["peanut"],
  ground_nut: ["peanut"],
  mungfali: ["peanut"],
  moongphali: ["peanut"],
  moongfali: ["peanut"],
  singdana: ["peanut"],
  shengdana: ["peanut"],
  arachis: ["peanut"],
  peanut_butter: ["peanut"],

  // Generic nut -> both peanut & tree_nut
  nut: ["peanut", "tree_nut"],
  nuts: ["peanut", "tree_nut"],

  // Tree nut
  tree_nut: ["tree_nut"],
  tree_nuts: ["tree_nut"],
  treenut: ["tree_nut"],
  treenuts: ["tree_nut"],
  almond: ["tree_nut"],
  almonds: ["tree_nut"],
  badam: ["tree_nut"],
  cashew: ["tree_nut"],
  cashews: ["tree_nut"],
  cashewnut: ["tree_nut"],
  kaju: ["tree_nut"],
  walnut: ["tree_nut"],
  walnuts: ["tree_nut"],
  akhrot: ["tree_nut"],
  pistachio: ["tree_nut"],
  pistachios: ["tree_nut"],
  pista: ["tree_nut"],
  hazelnut: ["tree_nut"],
  hazelnuts: ["tree_nut"],
  pecan: ["tree_nut"],
  pecans: ["tree_nut"],
  macadamia: ["tree_nut"],
  pine_nut: ["tree_nut"],
  pine_nuts: ["tree_nut"],
  brazil_nut: ["tree_nut"],

  // Dairy
  dairy: ["dairy"],
  milk: ["dairy"],
  doodh: ["dairy"],
  lactose: ["dairy"],
  paneer: ["dairy"],
  cheese: ["dairy"],
  butter: ["dairy"],
  makkhan: ["dairy"],
  ghee: ["dairy"],
  curd: ["dairy"],
  dahi: ["dairy"],
  yogurt: ["dairy"],
  yoghurt: ["dairy"],
  cream: ["dairy"],
  malai: ["dairy"],
  whey: ["dairy"],
  casein: ["dairy"],
  chhena: ["dairy"],
  khoya: ["dairy"],
  mawa: ["dairy"],
  lassi: ["dairy"],
  buttermilk: ["dairy"],

  // Gluten
  gluten: ["gluten"],
  wheat: ["gluten"],
  gehu: ["gluten"],
  maida: ["gluten"],
  atta: ["gluten"],
  barley: ["gluten"],
  rye: ["gluten"],
  semolina: ["gluten"],
  rava: ["gluten"],
  sooji: ["gluten"],
  suji: ["gluten"],
  spelt: ["gluten"],

  // Soy
  soy: ["soy"],
  soya: ["soy"],
  soybean: ["soy"],
  soybeans: ["soy"],
  soya_bean: ["soy"],
  soy_sauce: ["soy"],
  soya_sauce: ["soy"],
  tofu: ["soy"],
  edamame: ["soy"],
  tempeh: ["soy"],
  miso: ["soy"],

  // Egg
  egg: ["egg"],
  eggs: ["egg"],
  anda: ["egg"],
  ande: ["egg"],
  egg_white: ["egg"],
  egg_yolk: ["egg"],
  mayo: ["egg"],
  mayonnaise: ["egg"],

  // Shellfish
  shellfish: ["shellfish"],
  shell_fish: ["shellfish"],
  prawn: ["shellfish"],
  prawns: ["shellfish"],
  shrimp: ["shellfish"],
  shrimps: ["shellfish"],
  crab: ["shellfish"],
  crabs: ["shellfish"],
  lobster: ["shellfish"],
  lobsters: ["shellfish"],
  jhinga: ["shellfish"],
  crustacean: ["shellfish"],
  crustaceans: ["shellfish"],
  mollusc: ["shellfish"],
  mollusk: ["shellfish"],
  oyster: ["shellfish"],
  mussel: ["shellfish"],
  clam: ["shellfish"],
  squid: ["shellfish"],
  calamari: ["shellfish"],
};

function sanitizeAllergenKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
}

/**
 * Normalizes a single allergen string into one or more canonical allergen tokens.
 * Returns empty array if unreadable/blank.
 */
export function normalizeAllergenToken(raw: string): string[] {
  const key = sanitizeAllergenKey(raw);
  if (!key) return [];
  const mapped = ALLERGEN_SYNONYM_MAP[key];
  if (mapped) return [...mapped];
  // Simple trailing 's' fallback for unknown pluralized tokens (only when length > 3).
  if (key.length > 3 && key.endsWith("s")) {
    const singular = key.slice(0, -1);
    const mappedSingular = ALLERGEN_SYNONYM_MAP[singular];
    if (mappedSingular) return [...mappedSingular];
  }
  return [key];
}

export interface NormalizedAllergenResult {
  ok: true;
  allergens: string[];
}

export interface InvalidAllergenResult {
  ok: false;
  reason: string;
}

/**
 * Fail-closed allergen parser for both dish records and user profiles.
 * Rejects null, undefined, non-arrays, non-string elements, or unparseable tokens.
 */
export function parseAllergensFailClosed(
  input: unknown,
): NormalizedAllergenResult | InvalidAllergenResult {
  if (!Array.isArray(input)) {
    return {
      ok: false,
      reason: "Allergen metadata is missing or not a valid list.",
    };
  }
  const normalized = new Set<string>();
  for (const item of input) {
    if (typeof item !== "string") {
      return {
        ok: false,
        reason: "Allergen metadata contains a non-string entry.",
      };
    }
    const trimmed = item.trim();
    if (!trimmed) {
      return {
        ok: false,
        reason: "Allergen metadata contains an empty entry.",
      };
    }
    const tokens = normalizeAllergenToken(trimmed);
    if (tokens.length === 0) {
      return {
        ok: false,
        reason: `Allergen entry "${trimmed}" could not be parsed safely.`,
      };
    }
    for (const token of tokens) {
      normalized.add(token);
    }
  }
  return { ok: true, allergens: [...normalized].sort() };
}

/** Convenience helper for normalizing user input strings into deduplicated canonical tokens. */
export function normalizeUserAllergens(input: ReadonlyArray<string>): string[] {
  const result = parseAllergensFailClosed([...input]);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.allergens;
}

/** Finds any overlapping allergens between a user's normalized list and a dish's normalized list. */
export function findAllergenConflicts(
  userAllergens: ReadonlyArray<string>,
  dishAllergens: ReadonlyArray<string>,
  dishVegType?: string,
): CanonicalAllergen[] | string[] {
  const dishSet = new Set(dishAllergens);
  if (dishVegType === "egg") {
    dishSet.add("egg");
  }
  const conflicts: string[] = [];
  for (const allergen of userAllergens) {
    if (dishSet.has(allergen)) {
      conflicts.push(allergen);
    }
  }
  return [...new Set(conflicts)].sort();
}
