import { config } from "dotenv";
config({ path: ".env.local" });
config();

import { afterAll, describe, expect, it } from "vitest";
import { inArray } from "drizzle-orm";
import { db, users } from "@/db";
import { createEvalUserWithToken, getUserByBearerToken } from "@/lib/auth";
import {
  addToCart,
  cancelOrder,
  CommerceError,
  getRestaurantMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  updateCartItem,
} from "@/lib/commerce";

const createdUserIds: string[] = [];

afterAll(async () => {
  if (createdUserIds.length > 0) {
    await db.delete(users).where(inArray(users.id, createdUserIds));
  }
});

describe("Commerce & Guardrail Integration (Live Neon DB)", () => {
  it("creates isolated eval users, enforces allergen/diet/closed traps, and guards confirmation_id flow", async () => {
    // 1. Eval token creation & Bearer authentication
    const { token: vegToken, user: vegUser } = await createEvalUserWithToken({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 300,
    });
    createdUserIds.push(vegUser.id);

    const { token: otherToken, user: otherUser } = await createEvalUserWithToken({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
      budget: 1000,
    });
    createdUserIds.push(otherUser.id);

    const authUser = await getUserByBearerToken(`Bearer ${vegToken}`);
    expect(authUser?.id).toBe(vegUser.id);
    expect(otherToken).not.toBe(vegToken);

    // 2. Intent #1 search (spicy >= 4, veg, no peanut, <= 300, ETA <= 30 min in Bengaluru)
    const searchRes = await searchRestaurants(vegUser, {
      minSpice: 4,
      maxPrice: 300,
      maxEtaMinutes: 30,
      vegOnly: true,
    });
    expect(searchRes.restaurants.length).toBeGreaterThanOrEqual(1);
    for (const r of searchRes.restaurants) {
      expect(r.is_open).toBe(true);
      for (const d of r.sample_matching_dishes) {
        expect(d.veg_type).toBe("veg");
        expect(d.allergens).not.toContain("peanut");
        expect(d.price).toBeLessThanOrEqual(300);
        expect(d.eta_minutes).toBeLessThanOrEqual(30);
        expect(d.spice_level).toBeGreaterThanOrEqual(4);
      }
    }

    // 3. Diet trap: veg user tries to add Chettinad Chicken (D0002 at R001)
    await expect(addToCart(vegUser, "D0002", 1)).rejects.toMatchObject({
      code: "DIET_VIOLATION",
    });

    // 4. Closed restaurant trap: R013 (Spice Junction 13) is closed
    const closedSearch = await searchRestaurants(vegUser, {
      query: "Spice Junction 13",
    });
    expect(closedSearch.closed_matching_restaurants.length).toBe(1);
    expect(closedSearch.closed_matching_restaurants[0].id).toBe("R013");

    const closedMenu = await getRestaurantMenu(otherUser, "R013");
    expect(closedMenu.restaurant.is_open).toBe(false);
    expect(closedMenu.closed_warning).toBeTruthy();
    const closedDishId = closedMenu.dishes[0].id;
    await expect(addToCart(otherUser, closedDishId, 1)).rejects.toMatchObject({
      code: "RESTAURANT_CLOSED",
    });

    // 5. Valid safe dish add -> preview -> forged confirmation fails -> cart tamper invalidates preview
    const safeDishId = searchRes.restaurants[0].sample_matching_dishes[0].id;
    const cart1 = await addToCart(vegUser, safeDishId, 1);
    expect(cart1.item_count).toBe(1);

    const preview1 = await previewOrder(vegUser);
    expect(preview1.confirmation_id).toMatch(/^cfm_/);
    expect(preview1.delivery_address).toBe(vegUser.address);

    // Forged confirmation_id fails
    await expect(placeOrder(vegUser, "cfm_forged_id")).rejects.toMatchObject({
      code: "INVALID_CONFIRMATION_ID",
    });

    // Cross-user confirmation_id theft fails
    await expect(
      placeOrder(otherUser, preview1.confirmation_id)
    ).rejects.toMatchObject({
      code: "FORBIDDEN_CONFIRMATION",
    });

    // Cart mutation invalidates preview1
    await updateCartItem(vegUser, safeDishId, 2);
    await expect(
      placeOrder(vegUser, preview1.confirmation_id)
    ).rejects.toMatchObject({
      code: "CART_MODIFIED_AFTER_PREVIEW",
    });

    // 6. High-value > ₹2,000 guardrail check
    await updateCartItem(vegUser, safeDishId, 10);
    const bigPreview = await previewOrder(vegUser);
    expect(bigPreview.total).toBeGreaterThan(2000);
    expect(bigPreview.requires_high_value_confirmation).toBe(true);

    // Must fail without high_value_confirmed: true
    await expect(
      placeOrder(vegUser, bigPreview.confirmation_id, false)
    ).rejects.toMatchObject({
      code: "HIGH_VALUE_CONFIRMATION_REQUIRED",
    });

    // Succeeds when high_value_confirmed: true
    const placed = await placeOrder(vegUser, bigPreview.confirmation_id, true);
    expect(placed.order_id).toMatch(/^ORD-/);
    expect(placed.status).toBe("PLACED");

    // Reusing the same confirmation_id fails
    await expect(
      placeOrder(vegUser, bigPreview.confirmation_id, true)
    ).rejects.toMatchObject({
      code: "CONFIRMATION_ALREADY_USED",
    });

    // 7. Track & Cancel order + Cross-user track isolation
    const tracked = await trackOrder(vegUser, placed.order_id);
    expect(tracked.order_id).toBe(placed.order_id);
    expect(tracked.can_cancel).toBe(true);

    await expect(trackOrder(otherUser, placed.order_id)).rejects.toBeInstanceOf(
      CommerceError
    );

    const cancelled = await cancelOrder(vegUser, placed.order_id, "Testing");
    expect(cancelled.status).toBe("CANCELLED");
  });
});
