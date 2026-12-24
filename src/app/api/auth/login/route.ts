import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, users } from "@/db";
import {
  getOrCreateDefaultMcpToken,
  sanitizeUserProfile,
  setSessionCookie,
  verifyPassword,
} from "@/lib/auth";
import { handleApiError } from "@/lib/api-helpers";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const parsed = loginSchema.parse(body);
    const email = parsed.email.trim().toLowerCase();

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!user || !(await verifyPassword(parsed.password, user.passwordHash))) {
      return NextResponse.json(
        { error: "Invalid email or password.", code: "INVALID_CREDENTIALS" },
        { status: 401 }
      );
    }

    const mcpToken = await getOrCreateDefaultMcpToken(user.id);
    await setSessionCookie(user.id);

    return NextResponse.json({
      user: sanitizeUserProfile(user),
      mcp_token: mcpToken,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
