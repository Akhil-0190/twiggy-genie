import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { searchRestaurants } from "@/lib/commerce";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

function parseNumber(val: string | null): number | undefined {
  if (!val) return undefined;
  const n = Number(val);
  return Number.isFinite(n) ? n : undefined;
}

export async function GET(request: Request) {
  try {
    const user = await authenticateRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const result = await searchRestaurants(user, {
      city: searchParams.get("city") ?? undefined,
      query: searchParams.get("query") ?? searchParams.get("q") ?? undefined,
      cuisine: searchParams.get("cuisine") ?? undefined,
      vegOnly: searchParams.get("veg_only") === "true",
      jainOnly: searchParams.get("jain_only") === "true",
      maxPrice: parseNumber(searchParams.get("max_price")),
      minRating: parseNumber(searchParams.get("min_rating")),
      maxEtaMinutes: parseNumber(searchParams.get("max_eta")),
      minSpice: parseNumber(searchParams.get("min_spice")),
      maxSpice: parseNumber(searchParams.get("max_spice")),
      includeClosed: searchParams.get("include_closed") === "true",
      limit: parseNumber(searchParams.get("limit")),
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
