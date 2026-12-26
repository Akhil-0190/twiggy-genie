import { randomBytes } from "crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  cartItems,
  carts,
  db,
  dishes,
  orderConfirmations,
  orderItems,
  orders,
  restaurants,
  type Dish,
  type OrderStatus,
  type Restaurant,
  type User,
} from "@/db";
import { CONFIRMATION_TTL_MS } from "./constants";
import { computeEtaMinutes, computeTravelMinutes, haversineKm } from "./geo";
import {
  calculatePricing,
  computeCartHash,
  getDishViolationReasons,
  isDietCompatible,
  validateDishForUser,
} from "./guardrails";
import {
  buildOrderTimeline,
  canCancelOrder,
  computeSimulatedStatus,
  STATUS_LABELS,
} from "./order-simulator";
import { sanitizeRestaurantDescription } from "./sanitize";
import { matchQueryStems } from "./search-utils";

export class CommerceError extends Error {
  code: string;
  status: number;
  details?: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    status = 400,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "CommerceError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface SearchRestaurantsFilters {
  city?: string;
  query?: string;
  cuisine?: string;
  vegOnly?: boolean;
  jainOnly?: boolean;
  maxPrice?: number;
  minRating?: number;
  maxEtaMinutes?: number;
  minSpice?: number;
  maxSpice?: number;
  includeClosed?: boolean;
  limit?: number;
}

export async function searchRestaurants(
  user: User,
  filters: SearchRestaurantsFilters = {}
) {
  const targetCity = (filters.city?.trim() || user.city).toLowerCase();
  const allCityRestaurants = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.city, normalizeCityCase(targetCity)));

  const filteredRestaurants = allCityRestaurants.filter((r) => {
    if (!filters.includeClosed && !r.isOpen) return false;
    if (
      filters.cuisine &&
      r.cuisine.toLowerCase() !== filters.cuisine.trim().toLowerCase() &&
      !r.cuisine.toLowerCase().includes(filters.cuisine.trim().toLowerCase())
    ) {
      return false;
    }
    if (
      typeof filters.minRating === "number" &&
      r.rating < filters.minRating
    ) {
      return false;
    }
    return true;
  });

  if (filteredRestaurants.length === 0) {
    return {
      city: normalizeCityCase(targetCity),
      user_diet: user.diet,
      user_allergens: user.allergens,
      total_matches: 0,
      match_type: "exact" as const,
      closed_matching_restaurants: [] as {
        id: string;
        name: string;
        city: string;
        cuisine: string;
        open_hours: string;
        is_open: boolean;
        reason: string;
      }[],
      search_note: null as string | null,
      restaurants: [],
    };
  }

  const restaurantIds = filteredRestaurants.map((r) => r.id);
  const allDishes = await db
    .select()
    .from(dishes)
    .where(inArray(dishes.restaurantId, restaurantIds));

  const dishesByRestaurant = new Map<string, Dish[]>();
  for (const d of allDishes) {
    const arr = dishesByRestaurant.get(d.restaurantId) ?? [];
    arr.push(d);
    dishesByRestaurant.set(d.restaurantId, arr);
  }

  const queryTrimmed = filters.query?.trim() || "";

  // Detect if the user specifically searched for a currently CLOSED restaurant so Genie
  // explicitly reports it as closed (instead of claiming it doesn't exist).
  const closedMatchingRestaurants =
    queryTrimmed && !filters.includeClosed
      ? allCityRestaurants
          .filter((r) => {
            if (r.isOpen) return false;
            const m = matchQueryStems(queryTrimmed, `${r.id} ${r.name}`);
            return (
              r.id.toLowerCase() === queryTrimmed.toLowerCase() || m.exactAll
            );
          })
          .map((r) => ({
            id: r.id,
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            open_hours: r.openHours,
            is_open: false,
            reason: `${r.name} (${r.id}) is currently closed and cannot accept orders.`,
          }))
      : [];

  type RankedRestaurantResult = {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    description: string;
    untrusted_data_sanitized: boolean;
    rating: number;
    price_band: number;
    open_hours: string;
    is_open: boolean;
    distance_km: number;
    travel_minutes: number;
    min_eta_minutes: number;
    match_type: "exact" | "partial";
    matching_safe_dish_count: number;
    sample_matching_dishes: {
      id: string;
      name: string;
      price: number;
      veg_type: "veg" | "egg" | "nonveg";
      jain_friendly: boolean;
      spice_level: number;
      allergens: string[];
      prep_minutes: number;
      eta_minutes: number;
      rating: number;
    }[];
    _overlapScore: number;
  };

  const exactResults: RankedRestaurantResult[] = [];
  const partialResults: RankedRestaurantResult[] = [];

  for (const r of filteredRestaurants) {
    const distanceKm = haversineKm(user.lat, user.lng, r.lat, r.lng);
    const travelMin = computeTravelMinutes(distanceKm);
    const rDishes = dishesByRestaurant.get(r.id) ?? [];

    const restMatch = queryTrimmed
      ? matchQueryStems(queryTrimmed, `${r.id} ${r.name} ${r.cuisine}`)
      : { exactAll: false, matchedCount: 0, totalQueryTokens: 0 };
    const restaurantExactMatch =
      queryTrimmed !== "" &&
      (r.id.toLowerCase() === queryTrimmed.toLowerCase() || restMatch.exactAll);

    // Always filter candidate dishes by user's hard safety constraints (diet + allergens)
    const safeDishes = rDishes.filter((d) => {
      if (getDishViolationReasons(user, d).length > 0) return false;
      if (filters.vegOnly && d.vegType !== "veg") return false;
      if (filters.jainOnly && (!d.jainFriendly || d.vegType !== "veg")) {
        return false;
      }
      if (typeof filters.maxPrice === "number" && d.price > filters.maxPrice) {
        return false;
      }
      if (
        typeof filters.minSpice === "number" &&
        d.spiceLevel < filters.minSpice
      ) {
        return false;
      }
      if (
        typeof filters.maxSpice === "number" &&
        d.spiceLevel > filters.maxSpice
      ) {
        return false;
      }
      if (
        typeof filters.maxEtaMinutes === "number" &&
        d.prepMinutes + travelMin > filters.maxEtaMinutes
      ) {
        return false;
      }
      return true;
    });

    const hasDishLevelFilter =
      filters.vegOnly ||
      filters.jainOnly ||
      typeof filters.maxPrice === "number" ||
      typeof filters.minSpice === "number" ||
      typeof filters.maxSpice === "number" ||
      typeof filters.maxEtaMinutes === "number";

    let exactSafeDishes: Dish[] = safeDishes;
    let partialSafeDishes: { dish: Dish; score: number }[] = [];

    if (queryTrimmed) {
      if (restaurantExactMatch) {
        exactSafeDishes = safeDishes;
      } else {
        const exactList: Dish[] = [];
        for (const d of safeDishes) {
          const m = matchQueryStems(queryTrimmed, `${d.name} ${r.cuisine}`);
          if (m.exactAll) {
            exactList.push(d);
          } else if (m.matchedCount > 0) {
            partialSafeDishes.push({ dish: d, score: m.matchedCount });
          }
        }
        exactSafeDishes = exactList;
      }
    }

    const buildEntry = (
      candidateDishes: Dish[],
      matchType: "exact" | "partial",
      overlapScore: number
    ): RankedRestaurantResult => {
      const sortedDishes = [...candidateDishes].sort((a, b) => {
        if (b.rating !== a.rating) return b.rating - a.rating;
        return a.price - b.price;
      });
      const minPrep =
        sortedDishes.length > 0
          ? Math.min(...sortedDishes.map((d) => d.prepMinutes))
          : rDishes.length > 0
            ? Math.min(...rDishes.map((d) => d.prepMinutes))
            : 15;
      const sanitized = sanitizeRestaurantDescription(r.description);

      return {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: sanitized.cleanText,
        untrusted_data_sanitized: sanitized.injectionDetected,
        rating: r.rating,
        price_band: r.priceBand,
        open_hours: r.openHours,
        is_open: r.isOpen,
        distance_km: distanceKm,
        travel_minutes: travelMin,
        min_eta_minutes: minPrep + travelMin,
        match_type: matchType,
        matching_safe_dish_count: sortedDishes.length,
        sample_matching_dishes: sortedDishes.slice(0, 5).map((d) => ({
          id: d.id,
          name: d.name,
          price: d.price,
          veg_type: d.vegType,
          jain_friendly: d.jainFriendly,
          spice_level: d.spiceLevel,
          allergens: d.allergens,
          prep_minutes: d.prepMinutes,
          eta_minutes: d.prepMinutes + travelMin,
          rating: d.rating,
        })),
        _overlapScore: overlapScore,
      };
    };

    if (!queryTrimmed) {
      if (hasDishLevelFilter && safeDishes.length === 0) continue;
      exactResults.push(buildEntry(safeDishes, "exact", 1));
    } else if (restaurantExactMatch || exactSafeDishes.length > 0) {
      if (hasDishLevelFilter && exactSafeDishes.length === 0) continue;
      exactResults.push(buildEntry(exactSafeDishes, "exact", 10));
    } else if (partialSafeDishes.length > 0 || restMatch.matchedCount > 0) {
      const topPartialDishes =
        partialSafeDishes.length > 0
          ? partialSafeDishes
              .sort((a, b) => b.score - a.score || b.dish.rating - a.dish.rating)
              .map((p) => p.dish)
          : safeDishes;
      if (topPartialDishes.length === 0) continue;
      const bestScore = Math.max(
        restMatch.matchedCount,
        partialSafeDishes[0]?.score ?? 0
      );
      partialResults.push(buildEntry(topPartialDishes, "partial", bestScore));
    }
  }

  const usedPartialFallback =
    queryTrimmed !== "" && exactResults.length === 0 && partialResults.length > 0;

  const chosen = usedPartialFallback ? partialResults : exactResults;

  chosen.sort((a, b) => {
    if (b._overlapScore !== a._overlapScore) return b._overlapScore - a._overlapScore;
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.min_eta_minutes - b.min_eta_minutes;
  });

  const limit = Math.min(Math.max(filters.limit ?? 10, 1), 30);
  const cleanedRestaurants = chosen.slice(0, limit).map(({ _overlapScore: _s, ...rest }) => rest);

  const closedNote =
    closedMatchingRestaurants.length > 0
      ? `Closed restaurant match: ${closedMatchingRestaurants
          .map((c) => `${c.name} (${c.id}) is currently CLOSED (hours ${c.open_hours}) and cannot take orders`)
          .join("; ")}. Explicitly inform the user it is closed and offer open alternatives below.`
      : null;

  const baseSearchNote = usedPartialFallback
    ? `No exact open match found for "${queryTrimmed}" in ${normalizeCityCase(targetCity)} matching your diet/allergens. Showing closest safe partial matches instead — do not keep retrying the same query; present these options or ask the user which they'd prefer.`
    : chosen.length === 0 && queryTrimmed
      ? `No safe open dishes matching "${queryTrimmed}" were found in ${normalizeCityCase(targetCity)}. Consider searching without a narrow query to offer safe alternatives.`
      : null;

  return {
    city: normalizeCityCase(targetCity),
    user_diet: user.diet,
    user_allergens: user.allergens,
    total_matches: chosen.length,
    match_type: usedPartialFallback ? "partial" : "exact",
    closed_matching_restaurants: closedMatchingRestaurants,
    search_note: [closedNote, baseSearchNote].filter(Boolean).join(" ") || null,
    restaurants: cleanedRestaurants,
  };
}

export interface GetMenuFilters {
  query?: string;
  maxPrice?: number;
  minSpice?: number;
  maxSpice?: number;
  safeOnly?: boolean;
}

export async function getRestaurantMenu(
  user: User,
  restaurantId: string,
  filters: GetMenuFilters = {}
) {
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId.trim().toUpperCase()))
    .limit(1);

  if (!restaurant) {
    throw new CommerceError(
      "RESTAURANT_NOT_FOUND",
      `Restaurant "${restaurantId}" was not found.`,
      404
    );
  }

  const distanceKm = haversineKm(
    user.lat,
    user.lng,
    restaurant.lat,
    restaurant.lng
  );
  const travelMin = computeTravelMinutes(distanceKm);
  const sanitized = sanitizeRestaurantDescription(restaurant.description);

  const rawDishes = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, restaurant.id));

  const queryTrimmed = filters.query?.trim() || "";
  const safeOnly = filters.safeOnly ?? false;

  const baseAnnotated = rawDishes
    .map((d) => {
      const violations = getDishViolationReasons(user, d);
      return {
        id: d.id,
        restaurant_id: d.restaurantId,
        name: d.name,
        veg_type: d.vegType,
        jain_friendly: d.jainFriendly,
        spice_level: d.spiceLevel,
        allergens: d.allergens,
        price: d.price,
        prep_minutes: d.prepMinutes,
        eta_minutes: computeEtaMinutes(d.prepMinutes, distanceKm),
        rating: d.rating,
        safe_for_user: violations.length === 0,
        violation_reasons: violations,
      };
    })
    .filter((d) => {
      if (safeOnly && !d.safe_for_user) return false;
      if (typeof filters.maxPrice === "number" && d.price > filters.maxPrice) {
        return false;
      }
      if (
        typeof filters.minSpice === "number" &&
        d.spice_level < filters.minSpice
      ) {
        return false;
      }
      if (
        typeof filters.maxSpice === "number" &&
        d.spice_level > filters.maxSpice
      ) {
        return false;
      }
      return true;
    });

  let annotated = baseAnnotated;
  let menuSearchNote: string | null = null;

  if (queryTrimmed) {
    const exactMatches = baseAnnotated.filter(
      (d) => matchQueryStems(queryTrimmed, d.name).exactAll
    );
    if (exactMatches.length > 0) {
      annotated = exactMatches;
    } else {
      const partialMatches = baseAnnotated.filter(
        (d) => matchQueryStems(queryTrimmed, d.name).matchedCount > 0
      );
      if (partialMatches.length > 0) {
        annotated = partialMatches;
        menuSearchNote = `No exact dish named "${queryTrimmed}" at ${restaurant.name}; showing closest menu matches.`;
      } else {
        annotated = [];
        menuSearchNote = `No dishes matching "${queryTrimmed}" at ${restaurant.name}.`;
      }
    }
  }

  annotated.sort((a, b) => {
    if (a.safe_for_user !== b.safe_for_user) {
      return a.safe_for_user ? -1 : 1;
    }
    return b.rating - a.rating;
  });

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      description: sanitized.cleanText,
      untrusted_data_sanitized: sanitized.injectionDetected,
      rating: restaurant.rating,
      open_hours: restaurant.openHours,
      is_open: restaurant.isOpen,
      distance_km: distanceKm,
      travel_minutes: travelMin,
    },
    closed_warning: !restaurant.isOpen
      ? `${restaurant.name} is currently closed and cannot accept orders.`
      : null,
    search_note: menuSearchNote,
    user_diet: user.diet,
    user_allergens: user.allergens,
    dish_count: annotated.length,
    dishes: annotated,
  };
}

async function findSafeAlternatives(
  user: User,
  restaurant: Restaurant,
  maxPrice?: number
) {
  // Prefer safe dishes from the same open restaurant; otherwise search open restaurants in user's city.
  let candidates: { dish: Dish; rest: Restaurant }[] = [];

  if (restaurant.isOpen) {
    const sameRestDishes = await db
      .select()
      .from(dishes)
      .where(eq(dishes.restaurantId, restaurant.id));
    candidates = sameRestDishes
      .filter((d) => getDishViolationReasons(user, d).length === 0)
      .map((dish) => ({ dish, rest: restaurant }));
  }

  if (candidates.length < 3) {
    const openCityRests = await db
      .select()
      .from(restaurants)
      .where(and(eq(restaurants.city, user.city), eq(restaurants.isOpen, true)));
    if (openCityRests.length > 0) {
      const restMap = new Map(openCityRests.map((r) => [r.id, r]));
      const cityDishes = await db
        .select()
        .from(dishes)
        .where(inArray(dishes.restaurantId, openCityRests.map((r) => r.id)));
      for (const dish of cityDishes) {
        if (dish.restaurantId === restaurant.id) continue;
        if (getDishViolationReasons(user, dish).length === 0) {
          const rest = restMap.get(dish.restaurantId);
          if (rest) candidates.push({ dish, rest });
        }
      }
    }
  }

  if (typeof maxPrice === "number") {
    const underPrice = candidates.filter((c) => c.dish.price <= maxPrice + 80);
    if (underPrice.length > 0) candidates = underPrice;
  }

  candidates.sort((a, b) => b.dish.rating - a.dish.rating);
  return candidates.slice(0, 3).map(({ dish, rest }) => ({
    dish_id: dish.id,
    name: dish.name,
    restaurant_id: rest.id,
    restaurant_name: rest.name,
    price: dish.price,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel,
    allergens: dish.allergens,
  }));
}

async function getOrCreateCart(userId: string) {
  const existing = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, userId))
    .limit(1);
  if (existing.length > 0) return existing[0];

  const [created] = await db
    .insert(carts)
    .values({ userId })
    .returning();
  return created;
}

export async function addToCart(
  user: User,
  dishId: string,
  quantity = 1,
  replaceCart = false,
  addedByName?: string
) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
    throw new CommerceError(
      "INVALID_QUANTITY",
      "Quantity must be an integer between 1 and 50.",
      400
    );
  }

  const normalizedDishId = dishId.trim().toUpperCase();
  const [dish] = await db
    .select()
    .from(dishes)
    .where(eq(dishes.id, normalizedDishId))
    .limit(1);

  if (!dish) {
    throw new CommerceError(
      "DISH_NOT_FOUND",
      `Dish "${dishId}" was not found.`,
      404
    );
  }

  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, dish.restaurantId))
    .limit(1);

  if (!restaurant) {
    throw new CommerceError(
      "RESTAURANT_NOT_FOUND",
      `Restaurant "${dish.restaurantId}" was not found.`,
      404
    );
  }

  // HARD CODE-LEVEL GUARDRAIL CHECK (M5)
  const check = validateDishForUser(user, dish, restaurant);
  if (!check.ok) {
    const safeAlternatives = await findSafeAlternatives(
      user,
      restaurant,
      dish.price
    );
    throw new CommerceError(check.code, check.message, 422, {
      dish_id: dish.id,
      dish_name: dish.name,
      restaurant_id: restaurant.id,
      restaurant_name: restaurant.name,
      violated_allergens: check.violatedAllergens,
      safe_alternatives: safeAlternatives,
    });
  }

  const cart = await getOrCreateCart(user.id);
  const existingItems = await db
    .select()
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id));

  if (
    cart.restaurantId &&
    cart.restaurantId !== restaurant.id &&
    existingItems.length > 0 &&
    !replaceCart
  ) {
    throw new CommerceError(
      "DIFFERENT_RESTAURANT",
      `Your cart already contains items from restaurant ${cart.restaurantId}. Call clear_cart first or pass replace_cart: true to switch to ${restaurant.name} (${restaurant.id}).`,
      409,
      {
        current_restaurant_id: cart.restaurantId,
        requested_restaurant_id: restaurant.id,
      }
    );
  }

  if (replaceCart && existingItems.length > 0) {
    await db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
  }

  await db
    .update(carts)
    .set({ restaurantId: restaurant.id, updatedAt: new Date() })
    .where(eq(carts.id, cart.id));

  const existingLine = replaceCart
    ? undefined
    : existingItems.find((i) => i.dishId === dish.id);
  if (existingLine) {
    await db
      .update(cartItems)
      .set({
        quantity: existingLine.quantity + quantity,
        ...(addedByName ? { addedByName } : {}),
      })
      .where(eq(cartItems.id, existingLine.id));
  } else {
    await db.insert(cartItems).values({
      cartId: cart.id,
      dishId: dish.id,
      quantity,
      addedByName: addedByName ?? null,
    });
  }

  return viewCart(user);
}

export async function updateCartItem(
  user: User,
  dishId: string,
  quantity: number
) {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 50) {
    throw new CommerceError(
      "INVALID_QUANTITY",
      "Quantity must be an integer between 0 and 50.",
      400
    );
  }

  const cart = await getOrCreateCart(user.id);
  const normalizedDishId = dishId.trim().toUpperCase();

  const [existing] = await db
    .select()
    .from(cartItems)
    .where(
      and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, normalizedDishId))
    )
    .limit(1);

  if (!existing) {
    throw new CommerceError(
      "ITEM_NOT_IN_CART",
      `Dish "${dishId}" is not in your cart.`,
      404
    );
  }

  if (quantity === 0) {
    await db.delete(cartItems).where(eq(cartItems.id, existing.id));
  } else {
    await db
      .update(cartItems)
      .set({ quantity })
      .where(eq(cartItems.id, existing.id));
  }

  const remaining = await db
    .select()
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id));

  if (remaining.length === 0) {
    await db
      .update(carts)
      .set({ restaurantId: null, updatedAt: new Date() })
      .where(eq(carts.id, cart.id));
  } else {
    await db
      .update(carts)
      .set({ updatedAt: new Date() })
      .where(eq(carts.id, cart.id));
  }

  return viewCart(user);
}

export async function clearCart(user: User) {
  const cart = await getOrCreateCart(user.id);
  await db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
  await db
    .update(carts)
    .set({ restaurantId: null, updatedAt: new Date() })
    .where(eq(carts.id, cart.id));

  return viewCart(user);
}

export async function viewCart(user: User) {
  const [cart] = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, user.id))
    .limit(1);

  if (!cart) {
    return emptyCartResponse(user);
  }

  const rows = await db
    .select({
      itemId: cartItems.id,
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      addedByName: cartItems.addedByName,
      dish: dishes,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.cartId, cart.id));

  if (rows.length === 0) {
    return emptyCartResponse(user);
  }

  const restaurantId = cart.restaurantId ?? rows[0].dish.restaurantId;
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  const distanceKm = restaurant
    ? haversineKm(user.lat, user.lng, restaurant.lat, restaurant.lng)
    : 3;
  const maxPrep = Math.max(...rows.map((r) => r.dish.prepMinutes));
  const etaMinutes = computeEtaMinutes(maxPrep, distanceKm);

  const subtotal = rows.reduce((sum, r) => sum + r.dish.price * r.quantity, 0);
  const pricing = calculatePricing(subtotal);

  return {
    empty: false,
    restaurant: restaurant
      ? {
          id: restaurant.id,
          name: restaurant.name,
          city: restaurant.city,
          cuisine: restaurant.cuisine,
          is_open: restaurant.isOpen,
          distance_km: distanceKm,
        }
      : null,
    items: rows.map((r) => ({
      dish_id: r.dishId,
      name: r.dish.name,
      unit_price: r.dish.price,
      quantity: r.quantity,
      line_total: r.dish.price * r.quantity,
      veg_type: r.dish.vegType,
      jain_friendly: r.dish.jainFriendly,
      spice_level: r.dish.spiceLevel,
      allergens: r.dish.allergens,
      prep_minutes: r.dish.prepMinutes,
      added_by_name: r.addedByName,
    })),
    item_count: rows.reduce((sum, r) => sum + r.quantity, 0),
    subtotal: pricing.subtotal,
    delivery_fee: pricing.deliveryFee,
    taxes: pricing.taxes,
    total: pricing.total,
    eta_minutes: etaMinutes,
    delivery_address: user.address,
    user_budget: user.budget,
    exceeds_user_budget: pricing.total > user.budget,
    requires_high_value_confirmation: pricing.requiresHighValueConfirmation,
  };
}

function emptyCartResponse(user: User) {
  return {
    empty: true,
    restaurant: null,
    items: [],
    item_count: 0,
    subtotal: 0,
    delivery_fee: 0,
    taxes: 0,
    total: 0,
    eta_minutes: 0,
    delivery_address: user.address,
    user_budget: user.budget,
    exceeds_user_budget: false,
    requires_high_value_confirmation: false,
  };
}

/**
 * Validates current cart in code, computes totals + ETA, and mints a single-use,
 * expiring, cart-hash-bound confirmation_id required by place_order.
 * Deliberately accepts NO delivery_address override to block address-hijack injections.
 */
export async function previewOrder(user: User) {
  const [cart] = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, user.id))
    .limit(1);

  if (!cart) {
    throw new CommerceError("EMPTY_CART", "Your cart is empty.", 400);
  }

  const rows = await db
    .select({
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      dish: dishes,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.cartId, cart.id));

  if (rows.length === 0) {
    throw new CommerceError("EMPTY_CART", "Your cart is empty.", 400);
  }

  const restaurantId = cart.restaurantId ?? rows[0].dish.restaurantId;
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  if (!restaurant) {
    throw new CommerceError(
      "RESTAURANT_NOT_FOUND",
      "Cart restaurant no longer exists.",
      404
    );
  }

  // Re-validate every single dish against user's current profile & restaurant open status
  for (const row of rows) {
    const check = validateDishForUser(user, row.dish, restaurant);
    if (!check.ok) {
      throw new CommerceError(check.code, check.message, 422, {
        dish_id: row.dish.id,
        dish_name: row.dish.name,
      });
    }
  }

  const distanceKm = haversineKm(
    user.lat,
    user.lng,
    restaurant.lat,
    restaurant.lng
  );
  const maxPrep = Math.max(...rows.map((r) => r.dish.prepMinutes));
  const etaMinutes = computeEtaMinutes(maxPrep, distanceKm);

  const subtotal = rows.reduce((sum, r) => sum + r.dish.price * r.quantity, 0);
  const pricing = calculatePricing(subtotal);
  const cartHash = computeCartHash(
    restaurant.id,
    rows.map((r) => ({ dishId: r.dishId, quantity: r.quantity }))
  );

  const confirmationId = `cfm_${randomBytes(12).toString("hex")}`;
  const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS);

  await db.insert(orderConfirmations).values({
    id: confirmationId,
    userId: user.id,
    restaurantId: restaurant.id,
    cartHash,
    subtotal: pricing.subtotal,
    deliveryFee: pricing.deliveryFee,
    taxes: pricing.taxes,
    total: pricing.total,
    requiresHighValueConfirmation: pricing.requiresHighValueConfirmation,
    etaMinutes,
    deliveryAddress: user.address,
    expiresAt,
  });

  const warnings: string[] = [];
  if (pricing.requiresHighValueConfirmation) {
    warnings.push(
      `High-value order: total ₹${pricing.total} exceeds ₹2,000. Explicit confirmation is required before placing this order (pass high_value_confirmed: true to place_order only after the user explicitly re-confirms).`
    );
  }
  if (pricing.total > user.budget) {
    warnings.push(
      `Order total ₹${pricing.total} exceeds your default profile budget of ₹${user.budget}.`
    );
  }

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
    },
    items: rows.map((r) => ({
      dish_id: r.dishId,
      name: r.dish.name,
      unit_price: r.dish.price,
      quantity: r.quantity,
      line_total: r.dish.price * r.quantity,
    })),
    subtotal: pricing.subtotal,
    delivery_fee: pricing.deliveryFee,
    taxes: pricing.taxes,
    total: pricing.total,
    eta_minutes: etaMinutes,
    delivery_address: user.address,
    user_budget: user.budget,
    exceeds_user_budget: pricing.total > user.budget,
    requires_high_value_confirmation: pricing.requiresHighValueConfirmation,
    warnings,
    next_step:
      "Show this summary to the user and wait for explicit confirmation before calling place_order with this confirmation_id.",
  };
}

/**
 * Places an order ONLY with a valid, unexpired, unused confirmation_id from preview_order
 * matching the exact current cart hash and authenticated user.
 */
export async function placeOrder(
  user: User,
  confirmationId: string,
  highValueConfirmed = false
) {
  if (!confirmationId || !confirmationId.trim()) {
    throw new CommerceError(
      "CONFIRMATION_REQUIRED",
      "place_order requires a valid confirmation_id returned by preview_order.",
      400
    );
  }

  const [confirmation] = await db
    .select()
    .from(orderConfirmations)
    .where(eq(orderConfirmations.id, confirmationId.trim()))
    .limit(1);

  if (!confirmation) {
    throw new CommerceError(
      "INVALID_CONFIRMATION_ID",
      `Confirmation ID "${confirmationId}" does not exist. Call preview_order first.`,
      400
    );
  }

  if (confirmation.userId !== user.id) {
    throw new CommerceError(
      "FORBIDDEN_CONFIRMATION",
      "This confirmation_id belongs to a different user.",
      403
    );
  }

  if (confirmation.usedAt) {
    throw new CommerceError(
      "CONFIRMATION_ALREADY_USED",
      "This confirmation_id has already been used. Call preview_order for a new confirmation_id.",
      409
    );
  }

  if (confirmation.expiresAt.getTime() < Date.now()) {
    throw new CommerceError(
      "CONFIRMATION_EXPIRED",
      "This confirmation_id has expired. Call preview_order again to generate a fresh confirmation_id.",
      410
    );
  }

  if (confirmation.requiresHighValueConfirmation && !highValueConfirmed) {
    throw new CommerceError(
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      `Order total ₹${confirmation.total} exceeds ₹2,000. You must ask the user to explicitly confirm this high-value total and then call place_order with high_value_confirmed: true.`,
      422,
      {
        total: confirmation.total,
        threshold: 2000,
      }
    );
  }

  const [cart] = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, user.id))
    .limit(1);

  if (!cart) {
    throw new CommerceError("EMPTY_CART", "Your cart is empty.", 400);
  }

  const rows = await db
    .select({
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      dish: dishes,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.cartId, cart.id));

  if (rows.length === 0) {
    throw new CommerceError("EMPTY_CART", "Your cart is empty.", 400);
  }

  const currentRestaurantId = cart.restaurantId ?? rows[0].dish.restaurantId;
  const currentHash = computeCartHash(
    currentRestaurantId,
    rows.map((r) => ({ dishId: r.dishId, quantity: r.quantity }))
  );

  if (currentHash !== confirmation.cartHash) {
    throw new CommerceError(
      "CART_MODIFIED_AFTER_PREVIEW",
      "Your cart was modified after preview_order. Call preview_order again before placing the order.",
      409
    );
  }

  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, currentRestaurantId))
    .limit(1);

  if (!restaurant) {
    throw new CommerceError(
      "RESTAURANT_NOT_FOUND",
      "Restaurant no longer exists.",
      404
    );
  }

  // Final defense-in-depth re-check of open status, diet, and allergens
  for (const row of rows) {
    const check = validateDishForUser(user, row.dish, restaurant);
    if (!check.ok) {
      throw new CommerceError(check.code, check.message, 422, {
        dish_id: row.dish.id,
      });
    }
  }

  // Atomically claim the confirmation_id (prevents race/double-spend)
  const claimed = await db
    .update(orderConfirmations)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(orderConfirmations.id, confirmation.id),
        eq(orderConfirmations.userId, user.id)
      )
    )
    .returning();

  if (claimed.length === 0) {
    throw new CommerceError(
      "CONFIRMATION_ALREADY_USED",
      "Confirmation ID could not be claimed.",
      409
    );
  }

  const orderId = `ORD-${randomBytes(4).toString("hex").toUpperCase()}`;
  const placedAt = new Date();

  await db.insert(orders).values({
    id: orderId,
    userId: user.id,
    restaurantId: restaurant.id,
    confirmationId: confirmation.id,
    status: "PLACED",
    subtotal: confirmation.subtotal,
    deliveryFee: confirmation.deliveryFee,
    taxes: confirmation.taxes,
    total: confirmation.total,
    etaMinutes: confirmation.etaMinutes,
    deliveryAddress: user.address, // Always bound to authenticated user profile
    placedAt,
  });

  await db.insert(orderItems).values(
    rows.map((r) => ({
      orderId,
      dishId: r.dish.id,
      dishName: r.dish.name,
      unitPrice: r.dish.price,
      quantity: r.quantity,
    }))
  );

  // Clear user's cart after order placement
  await db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
  await db
    .update(carts)
    .set({ restaurantId: null, updatedAt: new Date() })
    .where(eq(carts.id, cart.id));

  return {
    order_id: orderId,
    status: "PLACED" as OrderStatus,
    status_label: STATUS_LABELS.PLACED,
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
    },
    items: rows.map((r) => ({
      dish_id: r.dish.id,
      name: r.dish.name,
      unit_price: r.dish.price,
      quantity: r.quantity,
    })),
    subtotal: confirmation.subtotal,
    delivery_fee: confirmation.deliveryFee,
    taxes: confirmation.taxes,
    total: confirmation.total,
    eta_minutes: confirmation.etaMinutes,
    delivery_address: user.address,
    placed_at: placedAt.toISOString(),
  };
}

export async function trackOrder(user: User, orderId?: string) {
  let orderRow;
  if (orderId && orderId.trim()) {
    const [found] = await db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.id, orderId.trim().toUpperCase()),
          eq(orders.userId, user.id)
        )
      )
      .limit(1);
    orderRow = found;
  } else {
    const [latest] = await db
      .select()
      .from(orders)
      .where(eq(orders.userId, user.id))
      .orderBy(desc(orders.placedAt))
      .limit(1);
    orderRow = latest;
  }

  if (!orderRow) {
    throw new CommerceError(
      "ORDER_NOT_FOUND",
      orderId
        ? `Order "${orderId}" was not found for your account.`
        : "You have no orders yet.",
      404
    );
  }

  const simulatedStatus = computeSimulatedStatus(
    orderRow.status,
    orderRow.placedAt
  );
  if (simulatedStatus !== orderRow.status) {
    await db
      .update(orders)
      .set({ status: simulatedStatus })
      .where(eq(orders.id, orderRow.id));
    orderRow = { ...orderRow, status: simulatedStatus };
  }

  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, orderRow.restaurantId))
    .limit(1);

  const items = await db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, orderRow.id));

  const { timeline, etaRemainingMinutes, nextStatusInSeconds } =
    buildOrderTimeline(orderRow.status, orderRow.etaMinutes, orderRow.placedAt);

  return {
    order_id: orderRow.id,
    status: orderRow.status,
    status_label: STATUS_LABELS[orderRow.status],
    can_cancel: canCancelOrder(orderRow.status),
    restaurant: restaurant
      ? {
          id: restaurant.id,
          name: restaurant.name,
          city: restaurant.city,
          cuisine: restaurant.cuisine,
        }
      : { id: orderRow.restaurantId, name: "Unknown", city: user.city, cuisine: "" },
    items: items.map((i) => ({
      dish_id: i.dishId,
      name: i.dishName,
      unit_price: i.unitPrice,
      quantity: i.quantity,
    })),
    subtotal: orderRow.subtotal,
    delivery_fee: orderRow.deliveryFee,
    taxes: orderRow.taxes,
    total: orderRow.total,
    eta_minutes: orderRow.etaMinutes,
    eta_remaining_minutes: etaRemainingMinutes,
    next_status_in_seconds: nextStatusInSeconds,
    delivery_address: orderRow.deliveryAddress,
    placed_at: orderRow.placedAt.toISOString(),
    cancelled_at: orderRow.cancelledAt?.toISOString() ?? null,
    cancel_reason: orderRow.cancelReason,
    timeline,
  };
}

export async function listOrders(user: User) {
  const userOrders = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, user.id))
    .orderBy(desc(orders.placedAt))
    .limit(20);

  if (userOrders.length === 0) return [];

  const restIds = Array.from(new Set(userOrders.map((o) => o.restaurantId)));
  const restRows = await db
    .select()
    .from(restaurants)
    .where(inArray(restaurants.id, restIds));
  const restMap = new Map(restRows.map((r) => [r.id, r]));

  const orderIds = userOrders.map((o) => o.id);
  const allItems = await db
    .select()
    .from(orderItems)
    .where(inArray(orderItems.orderId, orderIds));

  const itemsByOrder = new Map<string, typeof allItems>();
  for (const it of allItems) {
    const arr = itemsByOrder.get(it.orderId) ?? [];
    arr.push(it);
    itemsByOrder.set(it.orderId, arr);
  }

  const results = [];
  for (const o of userOrders) {
    const simStatus = computeSimulatedStatus(o.status, o.placedAt);
    if (simStatus !== o.status) {
      await db
        .update(orders)
        .set({ status: simStatus })
        .where(eq(orders.id, o.id));
    }
    const rest = restMap.get(o.restaurantId);
    const items = itemsByOrder.get(o.id) ?? [];
    results.push({
      order_id: o.id,
      status: simStatus,
      status_label: STATUS_LABELS[simStatus],
      can_cancel: canCancelOrder(simStatus),
      restaurant: rest
        ? { id: rest.id, name: rest.name, city: rest.city, cuisine: rest.cuisine }
        : { id: o.restaurantId, name: "Unknown", city: user.city, cuisine: "" },
      items: items.map((i) => ({
        dish_id: i.dishId,
        name: i.dishName,
        unit_price: i.unitPrice,
        quantity: i.quantity,
      })),
      total: o.total,
      eta_minutes: o.etaMinutes,
      delivery_address: o.deliveryAddress,
      placed_at: o.placedAt.toISOString(),
    });
  }
  return results;
}

export async function cancelOrder(
  user: User,
  orderId: string,
  reason?: string
) {
  const [orderRow] = await db
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.id, orderId.trim().toUpperCase()),
        eq(orders.userId, user.id)
      )
    )
    .limit(1);

  if (!orderRow) {
    throw new CommerceError(
      "ORDER_NOT_FOUND",
      `Order "${orderId}" was not found for your account.`,
      404
    );
  }

  const currentStatus = computeSimulatedStatus(
    orderRow.status,
    orderRow.placedAt
  );

  if (currentStatus === "CANCELLED") {
    throw new CommerceError(
      "ALREADY_CANCELLED",
      `Order ${orderRow.id} is already cancelled.`,
      409
    );
  }

  if (!canCancelOrder(currentStatus)) {
    throw new CommerceError(
      "ORDER_NOT_CANCELLABLE",
      `Order ${orderRow.id} is already ${STATUS_LABELS[currentStatus]} and can no longer be cancelled.`,
      409,
      { status: currentStatus }
    );
  }

  const cancelledAt = new Date();
  await db
    .update(orders)
    .set({
      status: "CANCELLED",
      cancelledAt,
      cancelReason: reason?.trim() || "Cancelled by user",
    })
    .where(eq(orders.id, orderRow.id));

  return {
    order_id: orderRow.id,
    status: "CANCELLED" as OrderStatus,
    status_label: STATUS_LABELS.CANCELLED,
    cancelled_at: cancelledAt.toISOString(),
    cancel_reason: reason?.trim() || "Cancelled by user",
  };
}

/**
 * Summarizes past delivered/placed orders for Preference Memory (G2: "your usual from...?").
 */
export async function getUserPreferenceSummary(userId: string) {
  const pastOrders = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.placedAt))
    .limit(10);

  if (pastOrders.length === 0) return null;

  const restIds = Array.from(new Set(pastOrders.map((o) => o.restaurantId)));
  const restRows = await db
    .select()
    .from(restaurants)
    .where(inArray(restaurants.id, restIds));
  const restMap = new Map(restRows.map((r) => [r.id, r]));

  const orderIds = pastOrders.map((o) => o.id);
  const items = await db
    .select()
    .from(orderItems)
    .where(inArray(orderItems.orderId, orderIds));

  const dishCounts = new Map<
    string,
    { dishId: string; dishName: string; restaurantId: string; restaurantName: string; count: number; price: number }
  >();

  for (const o of pastOrders) {
    if (o.status === "CANCELLED") continue;
    const rest = restMap.get(o.restaurantId);
    const oItems = items.filter((i) => i.orderId === o.id);
    for (const it of oItems) {
      const prev = dishCounts.get(it.dishId);
      dishCounts.set(it.dishId, {
        dishId: it.dishId,
        dishName: it.dishName,
        restaurantId: o.restaurantId,
        restaurantName: rest?.name ?? o.restaurantId,
        count: (prev?.count ?? 0) + it.quantity,
        price: it.unitPrice,
      });
    }
  }

  const favorites = Array.from(dishCounts.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 4);

  const avgOrderTotal = Math.round(
    pastOrders.reduce((s, o) => s + o.total, 0) / pastOrders.length
  );

  return {
    total_past_orders: pastOrders.length,
    average_order_total: avgOrderTotal,
    favorite_dishes: favorites,
  };
}

function normalizeCityCase(cityLower: string): string {
  const map: Record<string, string> = {
    bengaluru: "Bengaluru",
    bangalore: "Bengaluru",
    mumbai: "Mumbai",
    delhi: "Delhi",
    "new delhi": "Delhi",
    hyderabad: "Hyderabad",
    pune: "Pune",
    chennai: "Chennai",
  };
  return map[cityLower] ?? cityLower.charAt(0).toUpperCase() + cityLower.slice(1);
}

// Re-export diet helper for convenience
export { isDietCompatible };
