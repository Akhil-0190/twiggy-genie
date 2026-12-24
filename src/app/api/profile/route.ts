import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, users } from "@/db";
import { authenticateRequest, sanitizeUserProfile } from "@/lib/auth";
import { getCityDefaults, normalizeAllergens, normalizeDiet } from "@/lib/constants";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

const updateProfileSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  city: z.string().min(1).optional(),
  address: z.string().min(3).max(200).optional(),
  diet: z.preprocess(
    (val) => (val == null ? undefined : normalizeDiet(val) ?? val),
    z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional()
  ),
  allergens: z.array(z.string()).optional(),
  budget: z.number().int().min(50).max(50000).optional(),
});

export async function GET(request: Request) {
  const user = await authenticateRequest(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ profile: sanitizeUserProfile(user) });
}

export async function PATCH(request: Request) {
  try {
    const user = await authenticateRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const parsed = updateProfileSchema.parse(body);

    const updates: Partial<typeof users.$inferInsert> = {};
    if (parsed.name !== undefined) updates.name = parsed.name.trim();
    if (parsed.diet !== undefined) updates.diet = parsed.diet;
    if (parsed.allergens !== undefined) {
      updates.allergens = normalizeAllergens(parsed.allergens);
    }
    if (parsed.budget !== undefined) updates.budget = parsed.budget;

    if (parsed.city !== undefined) {
      const cityInfo = getCityDefaults(parsed.city);
      updates.city = cityInfo.city;
      updates.lat = cityInfo.lat;
      updates.lng = cityInfo.lng;
      if (parsed.address === undefined && cityInfo.city !== user.city) {
        updates.address = cityInfo.address;
      }
    }
    if (parsed.address !== undefined) {
      updates.address = parsed.address.trim();
    }

    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, user.id))
      .returning();

    return NextResponse.json({ profile: sanitizeUserProfile(updated) });
  } catch (err) {
    return handleApiError(err);
  }
}
