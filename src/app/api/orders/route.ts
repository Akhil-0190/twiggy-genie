import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/auth";
import { listOrders, placeOrder } from "@/lib/commerce";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

const placeSchema = z.object({
  confirmation_id: z.string().min(1),
  high_value_confirmed: z.boolean().optional().default(false),
});

export async function GET(request: Request) {
  try {
    const user = await authenticateRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const list = await listOrders(user);
    return NextResponse.json({ orders: list });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const user = await authenticateRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await request.json();
    const parsed = placeSchema.parse(body);
    const order = await placeOrder(
      user,
      parsed.confirmation_id,
      parsed.high_value_confirmed
    );
    return NextResponse.json(order, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
