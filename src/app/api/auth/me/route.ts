import { NextResponse } from "next/server";
import {
  authenticateRequest,
  getOrCreateDefaultMcpToken,
  sanitizeUserProfile,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await authenticateRequest(request);
  if (!user) {
    return NextResponse.json({ user: null }, { status: 401 });
  }
  const mcpToken = await getOrCreateDefaultMcpToken(user.id);
  return NextResponse.json({
    user: sanitizeUserProfile(user),
    mcp_token: mcpToken,
  });
}
