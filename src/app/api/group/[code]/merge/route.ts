import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, dishes, groupSessionItems, groupSessions } from "@/db";
import { authenticateRequest } from "@/lib/auth";
import { addToCart, CommerceError, viewCart } from "@/lib/commerce";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

/**
 * Host syncs/merges all friend items from a shared group session into their own cart.
 * - Keeps the group session OPEN so late friends can still add dishes and the host can re-sync cleanly!
 * - Aggregates multiple friends ordering the same dish cleanly (tagging all contributor names).
 * - Still runs EVERY guest item through the host's deterministic code guardrails.
 */
export async function POST(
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

    const [session] = await db
      .select()
      .from(groupSessions)
      .where(
        and(
          eq(groupSessions.code, normalizedCode),
          eq(groupSessions.hostUserId, user.id)
        )
      )
      .limit(1);

    if (!session) {
      return NextResponse.json(
        { error: "Group order session not found for your account." },
        { status: 404 }
      );
    }

    const items = await db
      .select({
        id: groupSessionItems.id,
        guestName: groupSessionItems.guestName,
        dishId: groupSessionItems.dishId,
        quantity: groupSessionItems.quantity,
        dishName: dishes.name,
      })
      .from(groupSessionItems)
      .innerJoin(dishes, eq(groupSessionItems.dishId, dishes.id))
      .where(eq(groupSessionItems.sessionCode, normalizedCode));

    if (items.length === 0) {
      return NextResponse.json(
        { error: "No friend items have been added to this group order yet." },
        { status: 400 }
      );
    }

    // Group by dishId so re-syncing cleanly sets exact combined quantity + contributor names
    const aggregated = new Map<
      string,
      { dishId: string; dishName: string; quantity: number; guests: Set<string> }
    >();
    for (const item of items) {
      const existing = aggregated.get(item.dishId);
      if (existing) {
        existing.quantity += item.quantity;
        existing.guests.add(item.guestName);
      } else {
        aggregated.set(item.dishId, {
          dishId: item.dishId,
          dishName: item.dishName,
          quantity: item.quantity,
          guests: new Set([item.guestName]),
        });
      }
    }

    const merged: { guest_name: string; dish_name: string; quantity: number }[] =
      [];
    const blocked: {
      guest_name: string;
      dish_name: string;
      code: string;
      reason: string;
    }[] = [];

    let firstSafe = true;
    for (const entry of aggregated.values()) {
      const guestLabel = Array.from(entry.guests).join(", ");
      try {
        await addToCart(
          user,
          entry.dishId,
          entry.quantity,
          firstSafe, // First safe item replaces prior cart cleanly so re-syncing never duplicates quantities!
          guestLabel
        );
        firstSafe = false;
        merged.push({
          guest_name: guestLabel,
          dish_name: entry.dishName,
          quantity: entry.quantity,
        });
      } catch (err) {
        if (err instanceof CommerceError) {
          blocked.push({
            guest_name: guestLabel,
            dish_name: entry.dishName,
            code: err.code,
            reason: err.message,
          });
        } else {
          throw err;
        }
      }
    }

    // Keep session OPEN so late friends aren't locked out and host can re-sync anytime
    if (session.status !== "OPEN") {
      await db
        .update(groupSessions)
        .set({ status: "OPEN" })
        .where(eq(groupSessions.code, normalizedCode));
    }

    const cart = await viewCart(user);
    return NextResponse.json({
      merged_count: merged.length,
      blocked_count: blocked.length,
      merged,
      blocked,
      cart,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
