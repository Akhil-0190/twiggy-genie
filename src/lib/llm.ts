import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import type { LanguageModelV1 } from "ai";

export interface ModelCandidate {
  provider: "google" | "groq";
  modelId: string;
  model: LanguageModelV1;
}

/**
 * Gemini 3.x models return a `thoughtSignature` alongside `functionCall` parts and require
 * that exact signature to be echoed back in subsequent tool-result turns.
 * `@ai-sdk/google` v1 drops `thoughtSignature` during internal message normalization.
 *
 * This lightweight per-request fetch middleware preserves the exact `thoughtSignature`
 * returned by Gemini (for both JSON and SSE responses) and re-attaches it on follow-up
 * turns — keeping full Gemini 3.5 / 3.1 Flash Lite compatibility with AI SDK streaming.
 */
function createThoughtSignatureFetch(): typeof fetch {
  const sigByCallKey = new Map<string, string>();
  const sigByName = new Map<string, string>();
  let lastSig: string | undefined;

  const callKey = (fc: { name?: string; args?: unknown }) =>
    `${fc.name ?? ""}::${JSON.stringify(fc.args ?? {})}`;

  const recordSignaturesFromPayload = (payload: unknown) => {
    if (!payload || typeof payload !== "object") return;
    const candidates = (payload as { candidates?: unknown[] }).candidates;
    if (!Array.isArray(candidates)) return;
    for (const cand of candidates) {
      const parts = (cand as { content?: { parts?: unknown[] } })?.content
        ?.parts;
      if (!Array.isArray(parts)) continue;
      for (const part of parts) {
        if (!part || typeof part !== "object") continue;
        const p = part as {
          thoughtSignature?: string;
          functionCall?: { name?: string; args?: unknown };
        };
        if (p.thoughtSignature) {
          lastSig = p.thoughtSignature;
          if (p.functionCall?.name) {
            sigByCallKey.set(callKey(p.functionCall), p.thoughtSignature);
            sigByName.set(p.functionCall.name, p.thoughtSignature);
          }
        }
      }
    }
  };

  return async (input, init) => {
    let nextInit = init;

    // 1. Re-attach preserved thoughtSignature on outgoing model functionCall parts
    if (init?.body && typeof init.body === "string") {
      try {
        const parsed = JSON.parse(init.body) as {
          contents?: Array<{
            role?: string;
            parts?: Array<{
              functionCall?: { name?: string; args?: unknown };
              thoughtSignature?: string;
            }>;
          }>;
        };
        if (Array.isArray(parsed.contents)) {
          let mutated = false;
          for (const msg of parsed.contents) {
            if (msg.role !== "model" || !Array.isArray(msg.parts)) continue;
            for (const part of msg.parts) {
              if (part.functionCall && !part.thoughtSignature) {
                const sig =
                  sigByCallKey.get(callKey(part.functionCall)) ??
                  (part.functionCall.name
                    ? sigByName.get(part.functionCall.name)
                    : undefined) ??
                  lastSig ??
                  "skip_thought_signature_validator";
                part.thoughtSignature = sig;
                mutated = true;
              }
            }
          }
          if (mutated) {
            nextInit = { ...init, body: JSON.stringify(parsed) };
          }
        }
      } catch {
        // non-JSON body, pass through unchanged
      }
    }

    const response = await fetch(input, nextInit);
    const contentType = response.headers.get("content-type") ?? "";

    // 2. Tap response (JSON or SSE) to record thoughtSignatures returned by Gemini 3.x
    if (contentType.includes("application/json")) {
      const clone = response.clone();
      clone
        .json()
        .then((data) => recordSignaturesFromPayload(data))
        .catch(() => {});
      return response;
    }

    if (contentType.includes("text/event-stream") && response.body) {
      const [streamForCaller, streamForTap] = response.body.tee();
      (async () => {
        const reader = streamForTap.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";
            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed.startsWith("data:")) continue;
              const jsonStr = trimmed.slice(5).trim();
              if (!jsonStr || jsonStr === "[DONE]") continue;
              try {
                recordSignaturesFromPayload(JSON.parse(jsonStr));
              } catch {
                // ignore partial/non-JSON SSE frames
              }
            }
          }
        } catch {
          // ignore tap close errors
        } finally {
          reader.releaseLock();
        }
      })();

      return new Response(streamForCaller, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    }

    return response;
  };
}

/**
 * Returns the ordered free-tier LLM waterfall verified against the user's live quotas:
 * 1. Google AI Studio: gemini-3.5-flash-lite (15 RPM / 250K TPM / 500 RPD)
 * 2. Google AI Studio: gemini-3.1-flash-lite (15 RPM / 250K TPM / 500 RPD)
 * 3. Groq Free Tier:   qwen/qwen3.8-27b      (fast automatic fallback on 429/outage)
 */
export function getModelWaterfall(): ModelCandidate[] {
  const candidates: ModelCandidate[] = [];

  const geminiKey =
    process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY;
  if (geminiKey && geminiKey.trim()) {
    const google = createGoogleGenerativeAI({
      apiKey: geminiKey.trim(),
      fetch: createThoughtSignatureFetch(),
    });
    const primary = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
    const fallback =
      process.env.GEMINI_FALLBACK_MODEL?.trim() || "gemini-3.1-flash-lite";

    candidates.push({
      provider: "google",
      modelId: primary,
      model: google(primary),
    });

    if (fallback && fallback !== primary) {
      candidates.push({
        provider: "google",
        modelId: fallback,
        model: google(fallback),
      });
    }
  }

  const groqKey = process.env.GROQ_API_KEY;
  if (groqKey && groqKey.trim()) {
    const groq = createGroq({ apiKey: groqKey.trim() });
    const groqModel = process.env.GROQ_MODEL?.trim() || "qwen/qwen3.8-27b";
    candidates.push({
      provider: "groq",
      modelId: groqModel,
      model: groq(groqModel),
    });
  }

  if (candidates.length === 0) {
    throw new Error(
      "No LLM API key configured. Set GOOGLE_GENERATIVE_AI_API_KEY and/or GROQ_API_KEY in .env.local."
    );
  }

  return candidates;
}

export function isRetryableLlmError(err: unknown): boolean {
  if (!err) return false;
  const msg = String(err instanceof Error ? err.message : err).toLowerCase();
  const status =
    (err as { statusCode?: number; status?: number })?.statusCode ??
    (err as { statusCode?: number; status?: number })?.status;
  return (
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    msg.includes("429") ||
    msg.includes("quota") ||
    msg.includes("rate limit") ||
    msg.includes("resource_exhausted") ||
    msg.includes("overloaded") ||
    msg.includes("temporarily unavailable") ||
    msg.includes("not found")
  );
}
