import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { cancelOrder } from "@/lib/commerce";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await authenticateRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    const reason = typeof body?.reason === "string" ? body.reason : undefined;
    const result = await cancelOrder(user, id, reason);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
