import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, users } from "@/db";
import {
  hashPassword,
  mintMcpToken,
  sanitizeUserProfile,
  setSessionCookie,
} from "@/lib/auth";
import { getCityDefaults, normalizeAllergens, normalizeDiet } from "@/lib/constants";
import { handleApiError } from "@/lib/api-helpers";

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6, "Password must be at least 6 characters"),
  name: z.string().min(1, "Name is required").max(80),
  city: z.string().optional().default("Bengaluru"),
  address: z.string().optional(),
  diet: z.preprocess(
    (val) => (val == null ? "veg" : normalizeDiet(val) ?? val),
    z.enum(["veg", "jain", "eggetarian", "nonveg"])
  ),
  allergens: z.array(z.string()).optional().default([]),
  budget: z.number().int().min(50).max(50000).optional().default(500),
});

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const parsed = signupSchema.parse(body);
    const email = parsed.email.trim().toLowerCase();

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existing.length > 0) {
      return NextResponse.json(
        { error: "An account with this email already exists.", code: "EMAIL_EXISTS" },
        { status: 409 }
      );
    }

    const cityInfo = getCityDefaults(parsed.city);
    const passwordHash = await hashPassword(parsed.password);
    const allergens = normalizeAllergens(parsed.allergens);

    const [created] = await db
      .insert(users)
      .values({
        email,
        passwordHash,
        name: parsed.name.trim(),
        city: cityInfo.city,
        address: parsed.address?.trim() || cityInfo.address,
        lat: cityInfo.lat,
        lng: cityInfo.lng,
        diet: parsed.diet,
        allergens,
        budget: parsed.budget,
        isEvalUser: false,
      })
      .returning();

    const mcpToken = await mintMcpToken(created.id, "default");
    await setSessionCookie(created.id);

    return NextResponse.json(
      {
        user: sanitizeUserProfile(created),
        mcp_token: mcpToken,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
