import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  carts,
  db,
  groupSessionItems,
  groupSessions,
  restaurants,
} from "@/db";
import { authenticateRequest } from "@/lib/auth";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

const createGroupSchema = z.object({
  restaurant_id: z.string().optional(),
});

/**
 * GET /api/group -> lists the host user's recent group order sessions.
 */
export async function GET(request: Request) {
  try {
    const user = await authenticateRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const sessions = await db
      .select({
        code: groupSessions.code,
        restaurantId: groupSessions.restaurantId,
        restaurantName: restaurants.name,
        restaurantCity: restaurants.city,
        status: groupSessions.status,
        createdAt: groupSessions.createdAt,
      })
      .from(groupSessions)
      .innerJoin(restaurants, eq(groupSessions.restaurantId, restaurants.id))
      .where(eq(groupSessions.hostUserId, user.id))
      .orderBy(desc(groupSessions.createdAt))
      .limit(15);

    const enriched = await Promise.all(
      sessions.map(async (s) => {
        const items = await db
          .select()
          .from(groupSessionItems)
          .where(eq(groupSessionItems.sessionCode, s.code));
        return {
          ...s,
          itemCount: items.reduce((acc, i) => acc + i.quantity, 0),
          guestCount: new Set(items.map((i) => i.guestName)).size,
        };
      })
    );

    const openRestaurants = await db
      .select({
        id: restaurants.id,
        name: restaurants.name,
        cuisine: restaurants.cuisine,
        rating: restaurants.rating,
      })
      .from(restaurants)
      .where(
        and(eq(restaurants.city, user.city), eq(restaurants.isOpen, true))
      )
      .orderBy(desc(restaurants.rating));

    return NextResponse.json({
      sessions: enriched,
      open_restaurants: openRestaurants,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

/**
 * POST /api/group -> creates a shareable Group Order link for an open restaurant.
 */
export async function POST(request: Request) {
  try {
    const user = await authenticateRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const parsed = createGroupSchema.parse(body);

    let restaurantId = parsed.restaurant_id?.trim().toUpperCase();

    // Default to current cart's restaurant, or the highest-rated open restaurant in the user's city
    if (!restaurantId) {
      const [cart] = await db
        .select()
        .from(carts)
        .where(eq(carts.userId, user.id))
        .limit(1);
      if (cart?.restaurantId) {
        restaurantId = cart.restaurantId;
      }
    }

    if (!restaurantId) {
      const [openRest] = await db
        .select()
        .from(restaurants)
        .where(
          and(eq(restaurants.city, user.city), eq(restaurants.isOpen, true))
        )
        .orderBy(desc(restaurants.rating))
        .limit(1);
      if (openRest) {
        restaurantId = openRest.id;
      }
    }

    if (!restaurantId) {
      return NextResponse.json(
        { error: "No open restaurant found in your city." },
        { status: 404 }
      );
    }

    const [restaurant] = await db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId))
      .limit(1);

    if (!restaurant || !restaurant.isOpen) {
      return NextResponse.json(
        { error: "Selected restaurant is closed or not found." },
        { status: 422 }
      );
    }

    const code = `GRP-${randomBytes(3).toString("hex").toUpperCase()}`;
    await db.insert(groupSessions).values({
      code,
      hostUserId: user.id,
      restaurantId: restaurant.id,
      status: "OPEN",
    });

    return NextResponse.json(
      {
        code,
        share_path: `/group/${code}`,
        restaurant: {
          id: restaurant.id,
          name: restaurant.name,
          city: restaurant.city,
          cuisine: restaurant.cuisine,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
