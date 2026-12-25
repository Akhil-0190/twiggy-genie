import { convertToCoreMessages, createDataStreamResponse, streamText } from "ai";
import { authenticateRequest } from "@/lib/auth";
import { getModelWaterfall, isRetryableLlmError } from "@/lib/llm";
import {
  buildGenieSystemPrompt,
  createMcpToolBridge,
} from "@/lib/mcp-agent";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  const user = await authenticateRequest(request);
  if (!user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  let body: { messages?: unknown[]; extraContext?: string };
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
  const extraContext =
    typeof body?.extraContext === "string" ? body.extraContext : undefined;

  const coreMessages = convertToCoreMessages(
    rawMessages as Parameters<typeof convertToCoreMessages>[0]
  );
  const candidates = getModelWaterfall();

  return createDataStreamResponse({
    execute: async (dataStream) => {
      const bridge = await createMcpToolBridge(user);
      const system = await buildGenieSystemPrompt(user, extraContext);

      try {
        let lastError: unknown;
        for (let i = 0; i < candidates.length; i++) {
          const candidate = candidates[i];
          try {
            const result = streamText({
              model: candidate.model,
              system,
              messages: coreMessages,
              tools: bridge.tools,
              maxSteps: 10,
              temperature: 0.2,
            });

            result.mergeIntoDataStream(dataStream, {
              sendReasoning: false,
            });

            const [finalText, steps] = await Promise.all([
              result.text,
              result.steps,
            ]);

            // Never finish silently if all maxSteps were consumed by tool calls
            if (!finalText?.trim() && steps.length > 0) {
              const lastToolSummary = steps
                .slice(-3)
                .map((s) => ({
                  calls: s.toolCalls.map((c) => c.toolName),
                  results: s.toolResults,
                }));

              const fallback = streamText({
                model: candidate.model,
                system,
                messages: [
                  ...coreMessages,
                  {
                    role: "assistant",
                    content: `Recent MCP tool results: ${JSON.stringify(lastToolSummary)}`,
                  },
                  {
                    role: "user",
                    content:
                      "Please give a clear, concise response to the user based on the tool results above without calling any more tools.",
                  },
                ],
                temperature: 0.2,
              });

              fallback.mergeIntoDataStream(dataStream, {
                sendReasoning: false,
              });
              await fallback.finishReason;
            }
            return;
          } catch (err) {
            lastError = err;
            const hasNext = i < candidates.length - 1;
            if (hasNext && isRetryableLlmError(err)) {
              console.warn(
                `[Genie Stream Fallback] ${candidate.provider}/${candidate.modelId} failed, switching to ${candidates[i + 1].provider}/${candidates[i + 1].modelId}`
              );
              continue;
            }
            throw err;
          }
        }
        throw lastError ?? new Error("All LLM providers failed.");
      } finally {
        await bridge.close();
      }
    },
    onError: (error) => {
      console.error("[/api/chat Stream Error]", error);
      return error instanceof Error
        ? error.message
        : "Genie ran into a temporary issue. Please try again.";
    },
  });
}
