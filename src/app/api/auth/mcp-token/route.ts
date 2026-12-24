import { NextResponse } from "next/server";
import { authenticateRequest, mintMcpToken } from "@/lib/auth";
import { handleApiError } from "@/lib/api-helpers";

export async function POST(request: Request) {
  try {
    const user = await authenticateRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await request.json().catch(() => ({}));
    const label =
      typeof body?.label === "string" && body.label.trim()
        ? body.label.trim().slice(0, 40)
        : "manual";
    const token = await mintMcpToken(user.id, label);
    return NextResponse.json({ token, label }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
