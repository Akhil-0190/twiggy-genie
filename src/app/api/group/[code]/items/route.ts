import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, dishes, groupSessionItems, groupSessions } from "@/db";
import { authenticateRequest } from "@/lib/auth";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

const addItemSchema = z.object({
  guest_name: z.string().min(1, "Enter your name").max(40),
  dish_id: z.string().min(1),
  quantity: z.number().int().min(1).max(20).optional().default(1),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await context.params;
    const normalizedCode = code.trim().toUpperCase();

    const [session] = await db
      .select()
      .from(groupSessions)
      .where(eq(groupSessions.code, normalizedCode))
      .limit(1);

    if (!session) {
      return NextResponse.json(
        { error: "Group order session not found." },
        { status: 404 }
      );
    }
    if (session.status === "CLOSED") {
      return NextResponse.json(
        { error: "This group order has been closed by the host." },
        { status: 409 }
      );
    }

    const body = await request.json();
    const parsed = addItemSchema.parse(body);

    const dishId = parsed.dish_id.trim().toUpperCase();
    const [dish] = await db
      .select()
      .from(dishes)
      .where(
        and(eq(dishes.id, dishId), eq(dishes.restaurantId, session.restaurantId))
      )
      .limit(1);

    if (!dish) {
      return NextResponse.json(
        { error: "Dish does not belong to this group order's restaurant." },
        { status: 400 }
      );
    }

    // Case-insensitive canonical guest name matching (e.g. "karan" -> "Karan" if already in session)
    const trimmedName = parsed.guest_name.trim();
    const existingItems = await db
      .select({ guestName: groupSessionItems.guestName })
      .from(groupSessionItems)
      .where(eq(groupSessionItems.sessionCode, normalizedCode));

    const canonicalName =
      existingItems.find(
        (row) => row.guestName.toLowerCase() === trimmedName.toLowerCase()
      )?.guestName ?? trimmedName;

    const [inserted] = await db
      .insert(groupSessionItems)
      .values({
        sessionCode: normalizedCode,
        guestName: canonicalName,
        dishId: dish.id,
        quantity: parsed.quantity,
      })
      .returning();

    return NextResponse.json(
      { item: inserted, canonical_guest_name: canonicalName },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}

/**
 * Only the Host OR the guest who added that item (verified by matching guest_name) can remove an item.
 */
export async function DELETE(
  request: Request,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await context.params;
    const normalizedCode = code.trim().toUpperCase();
    const { searchParams } = new URL(request.url);
    const itemId = searchParams.get("item_id");
    const requesterName = searchParams.get("guest_name")?.trim().toLowerCase() ?? "";
    const asHostRequested = searchParams.get("as_host") === "true";

    if (!itemId) {
      return NextResponse.json(
        { error: "item_id query parameter is required." },
        { status: 400 }
      );
    }

    const [session] = await db
      .select()
      .from(groupSessions)
      .where(eq(groupSessions.code, normalizedCode))
      .limit(1);

    if (!session) {
      return NextResponse.json(
        { error: "Group order session not found." },
        { status: 404 }
      );
    }

    const [targetItem] = await db
      .select()
      .from(groupSessionItems)
      .where(
        and(
          eq(groupSessionItems.id, itemId),
          eq(groupSessionItems.sessionCode, normalizedCode)
        )
      )
      .limit(1);

    if (!targetItem) {
      return NextResponse.json({ error: "Item not found." }, { status: 404 });
    }

    const viewer = await authenticateRequest(request);
    const isAuthenticatedHost = Boolean(viewer && viewer.id === session.hostUserId);
    const allowHostOverride = isAuthenticatedHost && asHostRequested;
    const isOwnerGuest =
      Boolean(requesterName) &&
      targetItem.guestName.toLowerCase() === requesterName;

    if (!allowHostOverride && !isOwnerGuest) {
      return NextResponse.json(
        {
          error:
            "Only the friend who added this dish (or the Host in Host Mode) can remove it.",
        },
        { status: 403 }
      );
    }

    await db
      .delete(groupSessionItems)
      .where(eq(groupSessionItems.id, targetItem.id));

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
