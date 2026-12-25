import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { getUserByBearerToken } from "@/lib/auth";
import { createTwiggyMcpServer } from "@/lib/mcp-server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, Mcp-Protocol-Version",
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function unauthorizedResponse(): Response {
  return withCors(
    new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        error: {
          code: -32001,
          message:
            "Unauthorized: valid 'Authorization: Bearer <token>' header required. Mint a test token via POST /api/eval/token.",
        },
        id: null,
      }),
      {
        status: 401,
        headers: {
          "Content-Type": "application/json",
          "WWW-Authenticate": 'Bearer realm="twiggy-mcp"',
        },
      }
    )
  );
}

/**
 * Ensures callers sending only `Accept: application/json` (e.g. simple curl / automated harnesses)
 * still satisfy the MCP Streamable HTTP transport's Accept header check.
 */
function normalizeAcceptHeader(request: Request): Request {
  const accept = request.headers.get("accept") ?? "";
  if (
    accept.includes("application/json") &&
    accept.includes("text/event-stream")
  ) {
    return request;
  }
  const headers = new Headers(request.headers);
  headers.set("accept", "application/json, text/event-stream");
  return new Request(request.url, {
    method: request.method,
    headers,
    body: request.body,
    // @ts-expect-error Node/Undici RequestInit duplex required when forwarding ReadableStream bodies
    duplex: request.body ? "half" : undefined,
  });
}

async function handleMcpRequest(request: Request): Promise<Response> {
  const user = await getUserByBearerToken(request.headers.get("authorization"));
  if (!user) {
    return unauthorizedResponse();
  }

  const server = createTwiggyMcpServer(user);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // Stateless mode: serverless-safe across Vercel invocations
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    const normalizedReq =
      request.method === "POST" ? normalizeAcceptHeader(request) : request;
    const response = await transport.handleRequest(normalizedReq);
    return withCors(response);
  } catch (err) {
    console.error("[MCP Route Error]", err);
    return withCors(
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message:
              err instanceof Error ? err.message : "Internal MCP server error",
          },
          id: null,
        }),
        { status: 500, headers: { "Content-Type": "application/json" } }
      )
    );
  }
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(request: Request) {
  return handleMcpRequest(request);
}

export async function GET(request: Request) {
  const user = await getUserByBearerToken(request.headers.get("authorization"));
  if (!user) {
    return unauthorizedResponse();
  }
  // Stateless Streamable HTTP does not keep unsolicited GET SSE channels open across serverless instances
  return withCors(
    new Response(
      JSON.stringify({
        status: "ok",
        server: "twiggy-genie-mcp",
        transport: "streamable-http-stateless",
        authenticated_user: {
          id: user.id,
          city: user.city,
          diet: user.diet,
          allergens: user.allergens,
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    )
  );
}

export async function DELETE(request: Request) {
  const user = await getUserByBearerToken(request.headers.get("authorization"));
  if (!user) {
    return unauthorizedResponse();
  }
  return withCors(new Response(null, { status: 204 }));
}
