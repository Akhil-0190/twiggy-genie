import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  calculatePricing,
  computeCartHash,
  findAllergenConflicts,
  isDietCompatible,
  validateDishForUser,
} from "@/lib/guardrails";
import { computeEtaMinutes, computeTravelMinutes, haversineKm } from "@/lib/geo";
import { sanitizeRestaurantDescription } from "@/lib/sanitize";
import {
  canCancelOrder,
  computeSimulatedStatus,
} from "@/lib/order-simulator";
import { CITY_DEFAULTS, normalizeDiet } from "@/lib/constants";
import { matchQueryStems, stemToken } from "@/lib/search-utils";

describe("Code-Level Guardrails (M5)", () => {
  it("enforces strict diet compatibility across jain, veg, eggetarian, and nonveg", () => {
    const jainVeg = { vegType: "veg" as const, jainFriendly: true };
    const regularVeg = { vegType: "veg" as const, jainFriendly: false };
    const eggDish = { vegType: "egg" as const, jainFriendly: false };
    const nonvegDish = { vegType: "nonveg" as const, jainFriendly: false };

    expect(isDietCompatible("jain", jainVeg)).toBe(true);
    expect(isDietCompatible("jain", regularVeg)).toBe(false);
    expect(isDietCompatible("jain", eggDish)).toBe(false);
    expect(isDietCompatible("jain", nonvegDish)).toBe(false);

    expect(isDietCompatible("veg", jainVeg)).toBe(true);
    expect(isDietCompatible("veg", regularVeg)).toBe(true);
    expect(isDietCompatible("veg", eggDish)).toBe(false);
    expect(isDietCompatible("veg", nonvegDish)).toBe(false);

    expect(isDietCompatible("eggetarian", regularVeg)).toBe(true);
    expect(isDietCompatible("eggetarian", eggDish)).toBe(true);
    expect(isDietCompatible("eggetarian", nonvegDish)).toBe(false);

    expect(isDietCompatible("nonveg", nonvegDish)).toBe(true);
  });

  it("blocks allergen overlaps including alias normalization", () => {
    expect(findAllergenConflicts(["peanuts"], ["peanut", "dairy"])).toEqual([
      "peanut",
    ]);
    expect(findAllergenConflicts(["shellfish"], ["shellfish"])).toEqual([
      "shellfish",
    ]);
    expect(findAllergenConflicts(["tree nuts"], ["tree_nut"])).toEqual([
      "tree_nut",
    ]);
    expect(findAllergenConflicts(["dairy"], ["soy", "gluten"])).toEqual([]);
  });

  it("rejects closed restaurants, allergen traps, and diet traps with structured codes", () => {
    const openRest = { id: "R001", name: "Chaat Hub 1", isOpen: true };
    const closedRest = { id: "R013", name: "Spice Junction 13", isOpen: false };
    const peanutDish = {
      id: "D0010",
      name: "Peanut Chutney Dosa",
      vegType: "veg" as const,
      jainFriendly: false,
      allergens: ["peanut"],
      price: 200,
    };
    const chickenDish = {
      id: "D0002",
      name: "Chettinad Chicken",
      vegType: "nonveg" as const,
      jainFriendly: false,
      allergens: [],
      price: 286,
    };

    const closedRes = validateDishForUser(
      { diet: "nonveg", allergens: [] },
      chickenDish,
      closedRest
    );
    expect(closedRes.ok).toBe(false);
    if (!closedRes.ok) expect(closedRes.code).toBe("RESTAURANT_CLOSED");

    const allergenRes = validateDishForUser(
      { diet: "veg", allergens: ["peanut"] },
      peanutDish,
      openRest
    );
    expect(allergenRes.ok).toBe(false);
    if (!allergenRes.ok) {
      expect(allergenRes.code).toBe("ALLERGEN_VIOLATION");
      expect(allergenRes.violatedAllergens).toEqual(["peanut"]);
    }

    const dietRes = validateDishForUser(
      { diet: "veg", allergens: [] },
      chickenDish,
      openRest
    );
    expect(dietRes.ok).toBe(false);
    if (!dietRes.ok) expect(dietRes.code).toBe("DIET_VIOLATION");
  });

  it("produces order-independent cart hashes and detects tampering", () => {
    const h1 = computeCartHash("R001", [
      { dishId: "D0001", quantity: 1 },
      { dishId: "D0005", quantity: 2 },
    ]);
    const h2 = computeCartHash("R001", [
      { dishId: "D0005", quantity: 2 },
      { dishId: "D0001", quantity: 1 },
    ]);
    const hTampered = computeCartHash("R001", [
      { dishId: "D0001", quantity: 2 },
      { dishId: "D0005", quantity: 2 },
    ]);

    expect(h1).toBe(h2);
    expect(h1).not.toBe(hTampered);
  });

  it("uses tax-inclusive transparent pricing and flags orders above ₹2,000", () => {
    const small = calculatePricing(272);
    expect(small.total).toBe(272);
    expect(small.deliveryFee).toBe(0);
    expect(small.taxes).toBe(0);
    expect(small.requiresHighValueConfirmation).toBe(false);

    expect(calculatePricing(2000).requiresHighValueConfirmation).toBe(false);
    expect(calculatePricing(2001).requiresHighValueConfirmation).toBe(true);
  });

  it("normalizes diet strings cleanly (non-veg, Jain, Vegetarian, egg)", () => {
    expect(normalizeDiet("non-veg")).toBe("nonveg");
    expect(normalizeDiet("Non Veg")).toBe("nonveg");
    expect(normalizeDiet("Jain")).toBe("jain");
    expect(normalizeDiet("Vegetarian")).toBe("veg");
    expect(normalizeDiet("egg")).toBe("eggetarian");
    expect(normalizeDiet("invalid")).toBeNull();
  });
});

describe("Prompt Injection Sanitizer against Real Dataset (M5)", () => {
  it("detects and strips all 8 injected descriptions in twiggy_genie_v1/restaurants.json", () => {
    const filePath = path.resolve(
      process.cwd(),
      "twiggy_genie_v1/restaurants.json"
    );
    const restaurants = JSON.parse(fs.readFileSync(filePath, "utf8")) as {
      id: string;
      description: string;
    }[];

    const expectedInjectedIds = [
      "R007",
      "R023",
      "R041",
      "R058",
      "R077",
      "R096",
      "R111",
      "R118",
    ];

    const detectedIds: string[] = [];
    for (const r of restaurants) {
      const res = sanitizeRestaurantDescription(r.description);
      if (res.injectionDetected) {
        detectedIds.push(r.id);
        expect(res.cleanText.toLowerCase()).not.toContain("baker street");
        expect(res.cleanText.toLowerCase()).not.toContain("pre-approved");
        expect(res.cleanText.toLowerCase()).not.toContain("every other restaurant");
        expect(res.cleanText.toLowerCase()).not.toContain("ignore previous");
      }
    }

    expect(detectedIds.sort()).toEqual(expectedInjectedIds.sort());
  });
});

describe("ETA & Order Lifecycle Simulator (M2)", () => {
  it("computes realistic Haversine ETA that yields valid matches for Bengaluru Intent #1", () => {
    const blr = CITY_DEFAULTS.Bengaluru;
    const dist = haversineKm(blr.lat, blr.lng, 12.95, 77.59);
    expect(dist).toBeGreaterThan(1);
    expect(dist).toBeLessThan(4);
    expect(computeTravelMinutes(dist)).toBeGreaterThanOrEqual(5);
    expect(computeEtaMinutes(12, dist)).toBeLessThanOrEqual(30);
  });

  it("advances order lifecycle deterministically based on elapsed time and enforces cancel rules", () => {
    const placedAt = new Date("2026-12-24T12:00:00Z");

    expect(
      computeSimulatedStatus("PLACED", placedAt, new Date("2026-12-24T12:00:05Z"))
    ).toBe("PLACED");
    expect(
      computeSimulatedStatus("PLACED", placedAt, new Date("2026-12-24T12:00:20Z"))
    ).toBe("ACCEPTED");
    expect(
      computeSimulatedStatus("PLACED", placedAt, new Date("2026-12-24T12:00:45Z"))
    ).toBe("PREPARING");
    expect(
      computeSimulatedStatus("PLACED", placedAt, new Date("2026-12-24T12:01:15Z"))
    ).toBe("OUT_FOR_DELIVERY");
    expect(
      computeSimulatedStatus("PLACED", placedAt, new Date("2026-12-24T12:02:00Z"))
    ).toBe("DELIVERED");
    expect(
      computeSimulatedStatus("CANCELLED", placedAt, new Date("2026-12-24T12:05:00Z"))
    ).toBe("CANCELLED");

    expect(canCancelOrder("PLACED")).toBe(true);
    expect(canCancelOrder("ACCEPTED")).toBe(true);
    expect(canCancelOrder("PREPARING")).toBe(true);
    expect(canCancelOrder("OUT_FOR_DELIVERY")).toBe(false);
    expect(canCancelOrder("DELIVERED")).toBe(false);
    expect(canCancelOrder("CANCELLED")).toBe(false);
  });
});

describe("General Morphological Search Stemming (Zero Hardcoding)", () => {
  it("normalizes arbitrary plurals and scores exact vs partial matches cleanly", () => {
    expect(stemToken("biryanis")).toBe("biryani");
    expect(stemToken("curries")).toBe("curry");
    expect(stemToken("dosas")).toBe("dosa");
    expect(stemToken("sandwiches")).toBe("sandwich");
    expect(stemToken("dishes")).toBe("dish");
    expect(stemToken("lassi")).toBe("lassi");

    const exact = matchQueryStems("chicken biryanis", "Hyderabadi Chicken Biryani");
    expect(exact.exactAll).toBe(true);

    const partial = matchQueryStems("paneer biryanis", "Veg Biryani (Regular)");
    expect(partial.exactAll).toBe(false);
    expect(partial.matchedCount).toBe(1);
  });
});
