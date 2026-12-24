import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { previewOrder } from "@/lib/commerce";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const user = await authenticateRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const preview = await previewOrder(user);
    return NextResponse.json(preview);
  } catch (err) {
    return handleApiError(err);
  }
}
