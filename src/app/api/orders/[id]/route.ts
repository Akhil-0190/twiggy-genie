import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { trackOrder } from "@/lib/commerce";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await authenticateRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await context.params;
    const status = await trackOrder(user, id);
    return NextResponse.json(status);
  } catch (err) {
    return handleApiError(err);
  }
}
