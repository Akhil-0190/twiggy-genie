import { authenticateRequest } from "@/lib/auth";
import { trackOrder } from "@/lib/commerce";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Server-Sent Events (SSE) stream pushing live deterministic order status
 * transitions into the Genie UI and chat timeline (G3).
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await authenticateRequest(request);
  if (!user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { id } = await context.params;
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let lastStatus: string | null = null;
      const startedAt = Date.now();
      const maxStreamMs = 50_000; // Cleanly close before serverless timeout; EventSource auto-reconnects

      const send = (event: string, data: unknown) => {
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        );
      };

      try {
        while (!request.signal.aborted && Date.now() - startedAt < maxStreamMs) {
          const snapshot = await trackOrder(user, id);
          if (snapshot.status !== lastStatus) {
            lastStatus = snapshot.status;
            send("status", snapshot);
          } else {
            send("heartbeat", {
              order_id: snapshot.order_id,
              status: snapshot.status,
              eta_remaining_minutes: snapshot.eta_remaining_minutes,
            });
          }

          if (
            snapshot.status === "DELIVERED" ||
            snapshot.status === "CANCELLED"
          ) {
            send("complete", snapshot);
            break;
          }

          await new Promise((resolve) => setTimeout(resolve, 3000));
        }
      } catch (err) {
        send("error", {
          message: err instanceof Error ? err.message : "Order tracking error",
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
