import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { getUserPreferenceSummary } from "@/lib/commerce";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const user = await authenticateRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const summary = await getUserPreferenceSummary(user.id);
    return NextResponse.json({ preferences: summary });
  } catch (err) {
    return handleApiError(err);
  }
}
