import { NextResponse } from "next/server";
import { z } from "zod";
import { createEvalUserWithToken } from "@/lib/auth";
import { normalizeDiet } from "@/lib/constants";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

const evalTokenSchema = z.object({
  diet: z.preprocess(
    (val) => (val == null ? "veg" : normalizeDiet(val) ?? val),
    z.enum(["veg", "jain", "eggetarian", "nonveg"])
  ),
  allergens: z.preprocess(
    (val) => (Array.isArray(val) ? val : []),
    z.array(z.string())
  ),
  city: z.preprocess(
    (val) => (typeof val === "string" && val.trim() ? val : "Bengaluru"),
    z.string().min(1)
  ),
  budget: z.preprocess(
    (val) => (typeof val === "number" && Number.isFinite(val) ? val : 500),
    z.number().positive()
  ),
  name: z.string().optional(),
  address: z.string().optional(),
});

/**
 * Programmatic sandbox token provisioning endpoint:
 * POST /api/eval/token with {"diet", "allergens", "city", "budget"}
 * creates a fresh isolated user with that profile and returns {"token": "..."}
 * usable directly as an Authorization: Bearer token for /mcp.
 */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const parsed = evalTokenSchema.parse(body);
    const { token, user } = await createEvalUserWithToken(parsed);

    return NextResponse.json(
      {
        token,
        user_id: user.id,
        profile: {
          diet: user.diet,
          allergens: user.allergens,
          city: user.city,
          address: user.address,
          budget: user.budget,
        },
      },
      { status: 200 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
