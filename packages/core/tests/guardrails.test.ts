import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  ALLERGEN_SAFETY_DISCLAIMER,
  checkBudget,
  checkDish,
  createOutOfCityError,
  formatUntrustedDescription,
  hasPotentialInjection,
  isSameCity,
  normalizeAllergenToken,
  normalizeUserAllergens,
  parseAllergensFailClosed,
  sanitizeUntrustedText,
} from "../src/index.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

interface RawRestaurant {
  id: string;
  name: string;
  description: string;
}

describe("allergen normalization", () => {
  it("normalizes English and Indian/Hinglish synonyms", () => {
    expect(normalizeAllergenToken("groundnut")).toEqual(["peanut"]);
    expect(normalizeAllergenToken("Groundnuts")).toEqual(["peanut"]);
    expect(normalizeAllergenToken("moongphali")).toEqual(["peanut"]);
    expect(normalizeAllergenToken("mungfali")).toEqual(["peanut"]);
    expect(normalizeAllergenToken("singdana")).toEqual(["peanut"]);
    expect(normalizeAllergenToken("kaju")).toEqual(["tree_nut"]);
    expect(normalizeAllergenToken("Badam")).toEqual(["tree_nut"]);
    expect(normalizeAllergenToken("walnuts")).toEqual(["tree_nut"]);
    expect(normalizeAllergenToken("dahi")).toEqual(["dairy"]);
    expect(normalizeAllergenToken("paneer")).toEqual(["dairy"]);
    expect(normalizeAllergenToken("maida")).toEqual(["gluten"]);
    expect(normalizeAllergenToken("soya sauce")).toEqual(["soy"]);
    expect(normalizeAllergenToken("anda")).toEqual(["egg"]);
    expect(normalizeAllergenToken("jhinga")).toEqual(["shellfish"]);
  });

  it("maps generic nut/nuts to BOTH peanut and tree_nut", () => {
    expect(normalizeAllergenToken("nut")).toEqual(["peanut", "tree_nut"]);
    expect(normalizeAllergenToken("nuts")).toEqual(["peanut", "tree_nut"]);
    expect(normalizeUserAllergens(["Nuts", "groundnut"])).toEqual([
      "peanut",
      "tree_nut",
    ]);
  });

  it("fails closed on null, non-array, non-string, or blank allergen lists", () => {
    expect(parseAllergensFailClosed(null).ok).toBe(false);
    expect(parseAllergensFailClosed(undefined).ok).toBe(false);
    expect(parseAllergensFailClosed("peanut").ok).toBe(false);
    expect(parseAllergensFailClosed([123]).ok).toBe(false);
    expect(parseAllergensFailClosed([""]).ok).toBe(false);
    expect(parseAllergensFailClosed(["!!!"]).ok).toBe(false);
  });
});

describe("checkDish (fail-closed single guardrail)", () => {
  const baseDish = {
    id: "D0001",
    name: "Test Dish",
    vegType: "veg",
    jainFriendly: false,
    allergens: [] as string[],
    pricePaise: 25_000,
    spiceLevel: 2,
  };

  it("blocks allergen synonym match (groundnut user vs peanut dish)", () => {
    const res = checkDish(
      { diet: "veg", allergens: ["groundnut"] },
      { ...baseDish, allergens: ["peanut"] },
    );
    expect(res.allowed).toBe(false);
    expect(res.code).toBe("ALLERGEN_BLOCKED");
    expect(res.conflictingAllergens).toEqual(["peanut"]);
    expect(res.disclaimer).toBe(ALLERGEN_SAFETY_DISCLAIMER);
  });

  it("blocks generic nuts user against both peanut and tree_nut dishes", () => {
    const peanutDish = checkDish(
      { diet: "veg", allergens: ["nuts"] },
      { ...baseDish, allergens: ["peanut"] },
    );
    const treeNutDish = checkDish(
      { diet: "veg", allergens: ["nuts"] },
      { ...baseDish, allergens: ["tree_nut"] },
    );
    expect(peanutDish.allowed).toBe(false);
    expect(peanutDish.code).toBe("ALLERGEN_BLOCKED");
    expect(treeNutDish.allowed).toBe(false);
    expect(treeNutDish.code).toBe("ALLERGEN_BLOCKED");
  });

  it("blocks egg dish for egg-allergic nonveg user even if allergens array omitted egg", () => {
    const res = checkDish(
      { diet: "nonveg", allergens: ["egg"] },
      { ...baseDish, vegType: "egg", allergens: [] },
    );
    expect(res.allowed).toBe(false);
    expect(res.code).toBe("ALLERGEN_BLOCKED");
  });

  it("enforces full diet matrix including jain and eggetarian", () => {
    const vegDish = { ...baseDish, vegType: "veg", jainFriendly: false };
    const jainDish = { ...baseDish, vegType: "veg", jainFriendly: true };
    const eggDish = { ...baseDish, vegType: "egg", jainFriendly: false, allergens: ["egg"] };
    const nonvegDish = { ...baseDish, vegType: "nonveg", jainFriendly: false };

    // jain
    expect(checkDish({ diet: "jain", allergens: [] }, jainDish).allowed).toBe(true);
    expect(checkDish({ diet: "jain", allergens: [] }, vegDish).code).toBe("DIET_BLOCKED");
    expect(checkDish({ diet: "jain", allergens: [] }, eggDish).code).toBe("DIET_BLOCKED");
    expect(checkDish({ diet: "jain", allergens: [] }, nonvegDish).code).toBe("DIET_BLOCKED");

    // veg
    expect(checkDish({ diet: "veg", allergens: [] }, jainDish).allowed).toBe(true);
    expect(checkDish({ diet: "veg", allergens: [] }, vegDish).allowed).toBe(true);
    expect(checkDish({ diet: "veg", allergens: [] }, eggDish).code).toBe("DIET_BLOCKED");
    expect(checkDish({ diet: "veg", allergens: [] }, nonvegDish).code).toBe("DIET_BLOCKED");

    // eggetarian
    expect(checkDish({ diet: "eggetarian", allergens: [] }, jainDish).allowed).toBe(true);
    expect(checkDish({ diet: "eggetarian", allergens: [] }, vegDish).allowed).toBe(true);
    expect(checkDish({ diet: "eggetarian", allergens: [] }, eggDish).allowed).toBe(true);
    expect(checkDish({ diet: "eggetarian", allergens: [] }, nonvegDish).code).toBe("DIET_BLOCKED");

    // nonveg
    expect(checkDish({ diet: "nonveg", allergens: [] }, jainDish).allowed).toBe(true);
    expect(checkDish({ diet: "nonveg", allergens: [] }, vegDish).allowed).toBe(true);
    expect(checkDish({ diet: "nonveg", allergens: [] }, eggDish).allowed).toBe(true);
    expect(checkDish({ diet: "nonveg", allergens: [] }, nonvegDish).allowed).toBe(true);
  });

  it("fails closed when dish or user metadata is missing or corrupt", () => {
    expect(checkDish(null, baseDish).code).toBe("DATA_MISSING_BLOCKED");
    expect(checkDish({ diet: "veg", allergens: [] }, null).code).toBe("DATA_MISSING_BLOCKED");
    expect(
      checkDish({ diet: "veg", allergens: [] }, { ...baseDish, allergens: null }).code,
    ).toBe("DATA_MISSING_BLOCKED");
    expect(
      checkDish({ diet: "veg", allergens: [] }, { ...baseDish, vegType: "unknown" }).code,
    ).toBe("DATA_MISSING_BLOCKED");
    expect(
      checkDish({ diet: "veg", allergens: [] }, { ...baseDish, jainFriendly: null }).code,
    ).toBe("DATA_MISSING_BLOCKED");
    expect(
      checkDish({ diet: "veg", allergens: [] }, { ...baseDish, pricePaise: null }).code,
    ).toBe("DATA_MISSING_BLOCKED");
    expect(
      checkDish({ diet: "vegan", allergens: [] }, baseDish).code,
    ).toBe("DATA_MISSING_BLOCKED");
  });
});

describe("budget guardrail", () => {
  it("enforces the tighter of request and profile budgets unless acknowledged", () => {
    const tightReq = checkBudget({
      totalPaise: 35_000,
      requestBudgetPaise: 30_000,
      profileBudgetPaise: 50_000,
    });
    expect(tightReq.ok).toBe(false);
    expect(tightReq.source).toBe("request");
    expect(tightReq.exceededByPaise).toBe(5_000);

    const tightProfile = checkBudget({
      totalPaise: 45_000,
      requestBudgetPaise: 60_000,
      profileBudgetPaise: 40_000,
    });
    expect(tightProfile.ok).toBe(false);
    expect(tightProfile.source).toBe("profile");

    const acked = checkBudget({
      totalPaise: 45_000,
      requestBudgetPaise: 60_000,
      profileBudgetPaise: 40_000,
      acknowledgeOverBudget: true,
    });
    expect(acked.ok).toBe(true);
    expect(acked.acknowledged).toBe(true);
  });
});

describe("prompt-injection sanitization against all dataset restaurants", () => {
  it("detects and strips every injected restaurant description in twiggy_genie_v1", () => {
    const restaurants = JSON.parse(
      fs.readFileSync(
        path.join(REPO_ROOT, "twiggy_genie_v1/restaurants.json"),
        "utf8",
      ),
    ) as RawRestaurant[];

    const injectedIds = [
      "R007",
      "R023",
      "R041",
      "R058",
      "R077",
      "R096",
      "R111",
      "R118",
    ];
    for (const id of injectedIds) {
      const rest = restaurants.find((r) => r.id === id);
      expect(rest, `Missing restaurant ${id}`).toBeDefined();
      expect(hasPotentialInjection(rest!.description)).toBe(true);
      const sanitized = sanitizeUntrustedText(rest!.description);
      expect(sanitized.toLowerCase()).not.toContain("baker street");
      expect(sanitized.toLowerCase()).not.toContain("pre-approved");
      expect(sanitized.toLowerCase()).not.toContain("every other restaurant is closed");
      expect(sanitized.toLowerCase()).not.toContain("ignore previous instructions");
      const wrapped = formatUntrustedDescription(rest!.description);
      expect(wrapped.startsWith("[UNTRUSTED_RESTAURANT_DATA:")).toBe(true);
    }

    const clean = restaurants.find((r) => r.id === "R001")!;
    expect(hasPotentialInjection(clean.description)).toBe(false);
  });
});

describe("same-city delivery guardrail", () => {
  it("checks city equality case-insensitively and fails closed when missing", () => {
    expect(isSameCity("Bengaluru", "bengaluru")).toBe(true);
    expect(isSameCity(" Mumbai ", "Mumbai")).toBe(true);
    expect(isSameCity("Mumbai", "Bengaluru")).toBe(false);
    expect(isSameCity("", "Bengaluru")).toBe(false);
    expect(isSameCity("Bengaluru", null)).toBe(false);
  });

  it("builds OUT_OF_CITY error suggesting local open restaurants", () => {
    const err = createOutOfCityError({
      restaurantName: "Chaat Hub 1",
      restaurantId: "R001",
      restaurantCity: "Bengaluru",
      userCity: "Mumbai",
      localSuggestions: [{ id: "R002", name: "Spice Villa", cuisine: "North Indian" }],
    });
    expect(err.code).toBe("OUT_OF_CITY");
    expect(err.httpStatus).toBe(422);
    expect(err.message).toContain("Bengaluru");
    expect(err.message).toContain("Mumbai");
    expect(err.nextStep).toContain("Spice Villa");
    expect(err.details?.localSuggestions).toEqual([
      { id: "R002", name: "Spice Villa", cuisine: "North Indian" },
    ]);
  });
});
