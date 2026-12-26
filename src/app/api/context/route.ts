import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { getLiveDiningContext } from "@/lib/context-weather";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await authenticateRequest(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const context = await getLiveDiningContext(user.city, user.lat, user.lng);
  return NextResponse.json({ context });
}
