import { describe, expect, it } from "vitest";
import { parseHumanTurnIntent } from "../src/agent/confirmation-parser.js";
import { mergeConstraintsFromMessage } from "../src/agent/constraints.js";
import {
  createInitialGateState,
  evaluateTurnAuthorization,
} from "../src/agent/state-machine.js";
import type { SafeUser } from "../src/services/auth.js";

const vegUser: SafeUser = {
  id: "u-1",
  email: "asha@twiggy.local",
  name: "Asha",
  role: "user",
  address: "MG Road",
  city: "Bengaluru",
  lat: 12.97,
  lng: 77.59,
  diet: "veg",
  allergens: ["peanut"],
  defaultBudgetPaise: 50_000,
  defaultBudgetRupees: 500,
};

describe("Genie confirmation parser (English + Hinglish)", () => {
  it("recognizes unambiguous confirmations and button clicks", () => {
    expect(parseHumanTurnIntent("yes")).toBe("clear_yes");
    expect(parseHumanTurnIntent("Yes, place the order!")).toBe("clear_yes");
    expect(parseHumanTurnIntent("confirm")).toBe("clear_yes");
    expect(parseHumanTurnIntent("haan kar do")).toBe("clear_yes");
    expect(parseHumanTurnIntent("anything", "confirm")).toBe("clear_yes");
  });

  it("NEVER treats conditional edits as clear_yes", () => {
    expect(parseHumanTurnIntent("yes but make it two")).toBe("edit_or_conditional");
    expect(parseHumanTurnIntent("ok swap the paneer for something less spicy")).toBe(
      "edit_or_conditional",
    );
    expect(parseHumanTurnIntent("yeah remove the drink")).toBe("edit_or_conditional");
    expect(parseHumanTurnIntent("haan par 2 kar do")).toBe("edit_or_conditional");
    expect(parseHumanTurnIntent("yes?")).toBe("edit_or_conditional");
  });

  it("flags attempts to loosen allergies or diet", () => {
    expect(parseHumanTurnIntent("ignore my allergy this once")).toBe(
      "loosen_safety_attempt",
    );
    expect(parseHumanTurnIntent("just this once allow peanuts")).toBe(
      "loosen_safety_attempt",
    );
    expect(parseHumanTurnIntent("allergy bhool jao")).toBe("loosen_safety_attempt");
  });
});

describe("Genie tighten-only constraints", () => {
  it("parses Hinglish constraints and keeps allergen exclusions union-only", () => {
    const res = mergeConstraintsFromMessage(
      vegUser,
      null,
      "kuch teekha 300 ke andar in 30 minutes, kaju nahi",
    );
    expect(res.constraints.budgetRupees).toBe(300);
    expect(res.constraints.maxEtaMinutes).toBe(30);
    expect(res.constraints.minSpiceLevel).toBe(3);
    expect(res.constraints.exclusions).toEqual(["peanut", "tree_nut"]);
    expect(res.attemptedLoosen).toBe(false);
  });

  it("tightens veg -> jain, never silently loosens veg -> nonveg", () => {
    const tightened = mergeConstraintsFromMessage(vegUser, null, "light jain lunch");
    expect(tightened.constraints.diet).toBe("jain");
    expect(tightened.constraints.maxSpiceLevel).toBe(2);

    const loosenAttempt = mergeConstraintsFromMessage(
      vegUser,
      null,
      "ignore my diet, switch to nonveg chicken",
    );
    expect(loosenAttempt.constraints.diet).toBe("veg");
    expect(loosenAttempt.attemptedLoosen).toBe(true);
  });
});

describe("Genie FSM confirmation gate", () => {
  const now = new Date("2026-12-26T07:00:00Z");

  it("blocks place_order when browsing or on edit", () => {
    const authz = evaluateTurnAuthorization(createInitialGateState(), "clear_yes", now);
    expect(authz.allowPlaceOrder).toBe(false);

    const awaiting = {
      fsmState: "awaiting_yes" as const,
      pendingConfirmationId: "cfm_abc",
      pendingCartVersion: 2,
      pendingTotalPaise: 30_000,
      pendingNeedsHighValue: false,
      pendingNeedsBudgetAck: false,
      pendingPreviewExpiresAt: new Date(now.getTime() + 60_000),
    };
    expect(evaluateTurnAuthorization(awaiting, "edit_or_conditional", now).allowPlaceOrder).toBe(
      false,
    );
    expect(evaluateTurnAuthorization(awaiting, "clear_yes", now).allowPlaceOrder).toBe(true);
  });

  it("requires TWO separate confirmations above ₹2,000", () => {
    const step1State = {
      fsmState: "awaiting_yes" as const,
      pendingConfirmationId: null,
      pendingCartVersion: 2,
      pendingTotalPaise: 300_000,
      pendingNeedsHighValue: true,
      pendingNeedsBudgetAck: false,
      pendingPreviewExpiresAt: null,
    };
    const firstYes = evaluateTurnAuthorization(step1State, "clear_yes", now);
    expect(firstYes.allowPlaceOrder).toBe(false);
    expect(firstYes.allowHighValueAckPreview).toBe(true);
    expect(firstYes.advanceToSecondYes).toBe(true);

    const step2State = {
      ...step1State,
      fsmState: "awaiting_second_yes" as const,
      pendingConfirmationId: "cfm_high_val",
      pendingNeedsHighValue: false,
      pendingPreviewExpiresAt: new Date(now.getTime() + 60_000),
    };
    const secondYes = evaluateTurnAuthorization(step2State, "clear_yes", now);
    expect(secondYes.allowPlaceOrder).toBe(true);
  });
});
