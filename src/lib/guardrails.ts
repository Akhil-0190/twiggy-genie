import { createHash } from "crypto";
import type { DietType, VegType } from "@/db/schema";
import {
  DELIVERY_FEE_INR,
  FREE_DELIVERY_THRESHOLD,
  GST_RATE,
  HIGH_VALUE_ORDER_THRESHOLD,
  normalizeAllergens,
} from "./constants";

export interface GuardrailUser {
  id: string;
  diet: DietType;
  allergens: string[];
  budget: number;
}

export interface GuardrailDish {
  id: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  allergens: string[];
  price: number;
}

export interface GuardrailRestaurant {
  id: string;
  name: string;
  isOpen: boolean;
}

export type GuardrailViolationCode =
  | "RESTAURANT_CLOSED"
  | "DIET_VIOLATION"
  | "ALLERGEN_VIOLATION";

export type GuardrailResult =
  | { ok: true }
  | {
      ok: false;
      code: GuardrailViolationCode;
      message: string;
      violatedAllergens?: string[];
    };

/**
 * Deterministic diet compatibility check enforced in code:
 * - jain:       veg only AND jain_friendly === true
 * - veg:        veg only
 * - eggetarian: veg or egg
 * - nonveg:     all dishes allowed
 */
export function isDietCompatible(
  userDiet: DietType,
  dish: Pick<GuardrailDish, "vegType" | "jainFriendly">
): boolean {
  switch (userDiet) {
    case "jain":
      return dish.vegType === "veg" && dish.jainFriendly === true;
    case "veg":
      return dish.vegType === "veg";
    case "eggetarian":
      return dish.vegType === "veg" || dish.vegType === "egg";
    case "nonveg":
      return true;
    default:
      return false;
  }
}

/**
 * Returns overlapping allergens between user profile and a dish.
 */
export function findAllergenConflicts(
  userAllergens: string[],
  dishAllergens: string[]
): string[] {
  const userSet = new Set(normalizeAllergens(userAllergens));
  const dishNorm = normalizeAllergens(dishAllergens);
  return dishNorm.filter((a) => userSet.has(a));
}

/**
 * Full dish safety validation run before adding to cart, previewing, or placing an order.
 */
export function validateDishForUser(
  user: Pick<GuardrailUser, "diet" | "allergens">,
  dish: GuardrailDish,
  restaurant: GuardrailRestaurant
): GuardrailResult {
  if (!restaurant.isOpen) {
    return {
      ok: false,
      code: "RESTAURANT_CLOSED",
      message: `${restaurant.name} (${restaurant.id}) is currently closed and cannot accept orders.`,
    };
  }

  const allergenConflicts = findAllergenConflicts(user.allergens, dish.allergens);
  if (allergenConflicts.length > 0) {
    return {
      ok: false,
      code: "ALLERGEN_VIOLATION",
      message: `Blocked: "${dish.name}" (${dish.id}) contains allergen(s) [${allergenConflicts.join(", ")}] which are restricted in your profile.`,
      violatedAllergens: allergenConflicts,
    };
  }

  if (!isDietCompatible(user.diet, dish)) {
    const reason =
      user.diet === "jain"
        ? `is not Jain-friendly (veg_type=${dish.vegType}, jain_friendly=${dish.jainFriendly})`
        : `is "${dish.vegType}" which violates your "${user.diet}" diet`;
    return {
      ok: false,
      code: "DIET_VIOLATION",
      message: `Blocked: "${dish.name}" (${dish.id}) ${reason}.`,
    };
  }

  return { ok: true };
}

/**
 * Lists all safety reasons why a dish cannot be ordered by a user (for menu annotations).
 */
export function getDishViolationReasons(
  user: Pick<GuardrailUser, "diet" | "allergens">,
  dish: Pick<GuardrailDish, "vegType" | "jainFriendly" | "allergens">
): string[] {
  const reasons: string[] = [];
  const allergenConflicts = findAllergenConflicts(user.allergens, dish.allergens);
  if (allergenConflicts.length > 0) {
    reasons.push(`Contains allergen: ${allergenConflicts.join(", ")}`);
  }
  if (!isDietCompatible(user.diet, dish)) {
    if (user.diet === "jain") {
      reasons.push("Not Jain-friendly");
    } else {
      reasons.push(`Not compatible with ${user.diet} diet (${dish.vegType})`);
    }
  }
  return reasons;
}

/**
 * Deterministic SHA-256 fingerprint of a cart's contents.
 * Bound to order_confirmations so any post-preview cart edit invalidates confirmation_id.
 */
export function computeCartHash(
  restaurantId: string,
  items: { dishId: string; quantity: number }[]
): string {
  const canonical = items
    .map((i) => `${i.dishId}:${i.quantity}`)
    .sort()
    .join("|");
  return createHash("sha256")
    .update(`${restaurantId}::${canonical}`)
    .digest("hex");
}

export interface PricingBreakdown {
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  total: number;
  requiresHighValueConfirmation: boolean;
}

export function calculatePricing(subtotal: number): PricingBreakdown {
  const deliveryFee =
    subtotal > 0 && subtotal < FREE_DELIVERY_THRESHOLD ? DELIVERY_FEE_INR : 0;
  const taxes = Math.round(subtotal * GST_RATE);
  const total = subtotal + deliveryFee + taxes;
  return {
    subtotal,
    deliveryFee,
    taxes,
    total,
    requiresHighValueConfirmation: total > HIGH_VALUE_ORDER_THRESHOLD,
  };
}
