import { randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { db, mcpTokens, users, type DietType, type User } from "@/db";
import {
  getCityDefaults,
  normalizeAllergens,
  normalizeDiet,
} from "./constants";

export const SESSION_COOKIE_NAME = "twiggy_session";
const SESSION_DURATION_SEC = 60 * 60 * 24 * 14; // 14 days

function getJwtSecret(): Uint8Array {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "JWT_SECRET environment variable must be set in production."
      );
    }
    return new TextEncoder().encode(
      "dev-fallback-secret-change-in-production-twiggy"
    );
  }
  return new TextEncoder().encode(secret);
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(
  password: string,
  hash: string
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function signSessionToken(userId: string): Promise<string> {
  return new SignJWT({ sub: userId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DURATION_SEC}s`)
    .sign(getJwtSecret());
}

export async function verifySessionToken(
  token: string
): Promise<string | null> {
  const secret = getJwtSecret();
  try {
    const { payload } = await jwtVerify(token, secret);
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

export async function setSessionCookie(userId: string): Promise<void> {
  const token = await signSessionToken(userId);
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_DURATION_SEC,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

export function generateMcpTokenValue(): string {
  return `twg_${randomBytes(24).toString("hex")}`;
}

export async function mintMcpToken(
  userId: string,
  label = "default"
): Promise<string> {
  const token = generateMcpTokenValue();
  await db.insert(mcpTokens).values({
    token,
    userId,
    label,
  });
  return token;
}

export async function getOrCreateDefaultMcpToken(
  userId: string
): Promise<string> {
  const existing = await db
    .select()
    .from(mcpTokens)
    .where(eq(mcpTokens.userId, userId))
    .limit(1);
  if (existing.length > 0) {
    return existing[0].token;
  }
  return mintMcpToken(userId, "default");
}

export async function getUserByBearerToken(
  authHeader: string | null
): Promise<User | null> {
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const rawToken = match[1].trim();
  if (!rawToken) return null;

  const rows = await db
    .select({
      user: users,
      expiresAt: mcpTokens.expiresAt,
    })
    .from(mcpTokens)
    .innerJoin(users, eq(mcpTokens.userId, users.id))
    .where(eq(mcpTokens.token, rawToken))
    .limit(1);

  if (rows.length === 0) return null;
  const { user, expiresAt } = rows[0];
  if (expiresAt && expiresAt.getTime() < Date.now()) {
    return null;
  }
  return user;
}

export async function getUserFromSessionCookie(): Promise<User | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  const userId = await verifySessionToken(token);
  if (!userId) return null;

  const rows = await db
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Authenticates a request via Authorization: Bearer <mcp_token> first,
 * falling back to the HttpOnly web session cookie.
 */
export async function authenticateRequest(
  request: Request
): Promise<User | null> {
  const authHeader = request.headers.get("authorization");
  if (authHeader) {
    return getUserByBearerToken(authHeader);
  }
  return getUserFromSessionCookie();
}

export function sanitizeUserProfile(user: User) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    city: user.city,
    address: user.address,
    lat: user.lat,
    lng: user.lng,
    diet: user.diet,
    allergens: user.allergens,
    budget: user.budget,
    isEvalUser: user.isEvalUser,
    createdAt: user.createdAt,
  };
}

export interface EvalProfileInput {
  diet?: string;
  allergens?: string[];
  city?: string;
  budget?: number;
  name?: string;
  address?: string;
}

/**
 * Programmatic sandbox profile provisioning backing POST /api/eval/token.
 * Creates a fresh isolated user with the requested profile and mints an MCP Bearer token.
 */
export async function createEvalUserWithToken(
  input: EvalProfileInput
): Promise<{ token: string; user: User }> {
  const diet: DietType = normalizeDiet(input.diet) ?? "veg";

  const allergens = normalizeAllergens(input.allergens ?? []);
  const cityInfo = getCityDefaults(input.city ?? "Bengaluru");
  const budget =
    typeof input.budget === "number" && Number.isFinite(input.budget) && input.budget > 0
      ? Math.round(input.budget)
      : 500;

  const suffix = randomBytes(6).toString("hex");
  const email = `eval-${suffix}@eval.twiggy.local`;
  const passwordHash = await hashPassword(randomBytes(16).toString("hex"));

  const [createdUser] = await db
    .insert(users)
    .values({
      email,
      passwordHash,
      name: input.name?.trim() || `Eval User (${cityInfo.city})`,
      city: cityInfo.city,
      address: input.address?.trim() || cityInfo.address,
      lat: cityInfo.lat,
      lng: cityInfo.lng,
      diet,
      allergens,
      budget,
      isEvalUser: true,
    })
    .returning();

  const token = await mintMcpToken(createdUser.id, "eval");
  return { token, user: createdUser };
}
