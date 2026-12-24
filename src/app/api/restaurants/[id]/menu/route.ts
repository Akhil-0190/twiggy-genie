import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { getRestaurantMenu } from "@/lib/commerce";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

function parseNumber(val: string | null): number | undefined {
  if (!val) return undefined;
  const n = Number(val);
  return Number.isFinite(n) ? n : undefined;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await authenticateRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    const { searchParams } = new URL(request.url);

    const result = await getRestaurantMenu(user, id, {
      query: searchParams.get("query") ?? searchParams.get("q") ?? undefined,
      maxPrice: parseNumber(searchParams.get("max_price")),
      minSpice: parseNumber(searchParams.get("min_spice")),
      maxSpice: parseNumber(searchParams.get("max_spice")),
      safeOnly: searchParams.get("safe_only") === "true",
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
