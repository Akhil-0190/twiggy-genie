import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  db,
  dishes,
  groupSessionItems,
  groupSessions,
  restaurants,
  users,
} from "@/db";
import { authenticateRequest } from "@/lib/auth";
import { sanitizeRestaurantDescription } from "@/lib/sanitize";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

const patchSessionSchema = z.object({
  status: z.enum(["OPEN", "CLOSED"]),
});

/**
 * Host can close/cancel a group order session (or reopen it from history).
 */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const user = await authenticateRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { code } = await context.params;
    const normalizedCode = code.trim().toUpperCase();
    const body = await request.json();
    const parsed = patchSessionSchema.parse(body);

    const updated = await db
      .update(groupSessions)
      .set({ status: parsed.status })
      .where(
        and(
          eq(groupSessions.code, normalizedCode),
          eq(groupSessions.hostUserId, user.id)
        )
      )
      .returning();

    if (updated.length === 0) {
      return NextResponse.json(
        { error: "Group order session not found for your account." },
        { status: 404 }
      );
    }

    return NextResponse.json({ session: updated[0] });
  } catch (err) {
    return handleApiError(err);
  }
}

/**
 * Public read endpoint so friends opening /group/[code] in any browser (even Incognito!)
 * can view the restaurant menu and add their items without creating an account.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await context.params;
    const normalizedCode = code.trim().toUpperCase();

    const sessionRows = await db
      .select({
        code: groupSessions.code,
        status: groupSessions.status,
        restaurantId: groupSessions.restaurantId,
        hostUserId: groupSessions.hostUserId,
        hostName: users.name,
        hostDiet: users.diet,
        hostAllergens: users.allergens,
        createdAt: groupSessions.createdAt,
      })
      .from(groupSessions)
      .innerJoin(users, eq(groupSessions.hostUserId, users.id))
      .where(eq(groupSessions.code, normalizedCode))
      .limit(1);

    const session = sessionRows[0];
    if (!session) {
      return NextResponse.json(
        { error: "Group order session not found." },
        { status: 404 }
      );
    }

    const viewer = await authenticateRequest(_request);
    const isHost = Boolean(viewer && viewer.id === session.hostUserId);

    const [restaurant] = await db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, session.restaurantId))
      .limit(1);

    if (!restaurant) {
      return NextResponse.json(
        { error: "Restaurant not found." },
        { status: 404 }
      );
    }

    const menuDishes = await db
      .select()
      .from(dishes)
      .where(eq(dishes.restaurantId, restaurant.id));

    const addedRows = await db
      .select({
        id: groupSessionItems.id,
        guestName: groupSessionItems.guestName,
        dishId: groupSessionItems.dishId,
        quantity: groupSessionItems.quantity,
        dishName: dishes.name,
        unitPrice: dishes.price,
        vegType: dishes.vegType,
        allergens: dishes.allergens,
      })
      .from(groupSessionItems)
      .innerJoin(dishes, eq(groupSessionItems.dishId, dishes.id))
      .where(eq(groupSessionItems.sessionCode, normalizedCode));

    const sanitized = sanitizeRestaurantDescription(restaurant.description);
    const total = addedRows.reduce(
      (sum, r) => sum + r.unitPrice * r.quantity,
      0
    );

    const uniqueGuests = Array.from(
      new Set(addedRows.map((r) => r.guestName))
    );

    return NextResponse.json({
      session: {
        code: session.code,
        status: session.status,
        host_name: session.hostName,
        host_diet: session.hostDiet,
        host_allergens: session.hostAllergens,
        is_host: isHost,
        guests: uniqueGuests,
        created_at: session.createdAt,
      },
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
        cuisine: restaurant.cuisine,
        description: sanitized.cleanText,
        rating: restaurant.rating,
        is_open: restaurant.isOpen,
      },
      menu: menuDishes
        .sort((a, b) => b.rating - a.rating)
        .map((d) => ({
          id: d.id,
          name: d.name,
          price: d.price,
          veg_type: d.vegType,
          jain_friendly: d.jainFriendly,
          spice_level: d.spiceLevel,
          allergens: d.allergens,
          rating: d.rating,
        })),
      items: addedRows.map((r) => ({
        id: r.id,
        guest_name: r.guestName,
        dish_id: r.dishId,
        dish_name: r.dishName,
        unit_price: r.unitPrice,
        quantity: r.quantity,
        line_total: r.unitPrice * r.quantity,
        veg_type: r.vegType,
        allergens: r.allergens,
      })),
      total,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
