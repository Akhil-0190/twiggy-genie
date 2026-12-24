import { NextResponse } from "next/server";
import { count } from "drizzle-orm";
import { db, dishes, restaurants } from "@/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [{ value: restaurantCount }] = await db
      .select({ value: count() })
      .from(restaurants);
    const [{ value: dishCount }] = await db
      .select({ value: count() })
      .from(dishes);

    return NextResponse.json({
      ok: true,
      service: "twiggy-genie",
      restaurants: restaurantCount,
      dishes: dishCount,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error("[Health Check Failed]", err);
    return NextResponse.json(
      { ok: false, error: "Database unavailable" },
      { status: 503 }
    );
  }
}
