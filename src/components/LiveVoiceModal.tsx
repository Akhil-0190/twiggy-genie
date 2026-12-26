"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  GoogleGenAI,
  Modality,
  Type,
  Behavior,
  StartSensitivity,
  type FunctionDeclaration,
  type LiveServerMessage,
  type Session,
} from "@google/genai";
import {
  Mic,
  MicOff,
  PhoneOff,
  Radio,
  Wrench,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Sparkles,
  Volume2,
  ArrowLeft,
} from "lucide-react";
import { romanizeIndicText } from "@/lib/transliterate";

interface LiveVoiceModalProps {
  userName: string;
  city: string;
  mcpToken: string;
  extraContext?: string;
  onClose: () => void;
  onCartOrOrderUpdated: () => Promise<void>;
}

interface TranscriptEntry {
  id: string;
  role: "user" | "assistant" | "tool";
  text: string;
  toolName?: string;
  isError?: boolean;
}

const TWIGGY_LIVE_TOOLS: FunctionDeclaration[] = [
  {
    name: "search_restaurants",
    description:
      "Search open Twiggy restaurants and safe dishes in the user's city with filters (query, cuisine, veg_only, jain_only, max_price, min_spice, max_spice, min_rating, max_eta_minutes).",
    behavior: Behavior.BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: "Dish keyword, restaurant name, or cuisine keyword.",
        },
        cuisine: { type: Type.STRING, description: "Cuisine filter." },
        veg_only: { type: Type.BOOLEAN },
        jain_only: { type: Type.BOOLEAN },
        max_price: { type: Type.NUMBER, description: "Max dish price in INR." },
        min_spice: { type: Type.NUMBER, description: "Min spice level 0-5." },
        max_spice: { type: Type.NUMBER, description: "Max spice level 0-5." },
        min_rating: { type: Type.NUMBER, description: "Min rating 0-5." },
        max_eta_minutes: {
          type: Type.NUMBER,
          description: "Max delivery ETA in minutes.",
        },
      },
    },
  },
  {
    name: "get_menu",
    description:
      "Get the full menu of a restaurant by restaurant_id (e.g. R001) or exact restaurant name.",
    behavior: Behavior.BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        restaurant_id: {
          type: Type.STRING,
          description: "Restaurant ID (e.g. R085) or name.",
        },
        safe_only: {
          type: Type.BOOLEAN,
          description: "If true, return only dishes safe for user's diet & allergens.",
        },
      },
      required: ["restaurant_id"],
    },
  },
  {
    name: "add_to_cart",
    description:
      "Add a dish to the user's cart using dish_id (e.g. D2114). Enforces diet, allergen, and open-restaurant rules server-side.",
    behavior: Behavior.BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        dish_id: { type: Type.STRING, description: "Exact dish ID like D2114." },
        quantity: { type: Type.NUMBER, description: "Quantity (default 1)." },
        replace_cart: {
          type: Type.BOOLEAN,
          description: "True to replace existing cart if switching restaurants.",
        },
      },
      required: ["dish_id"],
    },
  },
  {
    name: "update_cart_item",
    description:
      "Update quantity of a dish already in the cart (quantity 0 removes it).",
    behavior: Behavior.BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        dish_id: { type: Type.STRING },
        quantity: { type: Type.NUMBER },
      },
      required: ["dish_id", "quantity"],
    },
  },
  {
    name: "clear_cart",
    description: "Remove all items from the user's cart.",
    behavior: Behavior.BLOCKING,
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: "view_cart",
    description: "Inspect the user's current cart items, total, and ETA.",
    behavior: Behavior.BLOCKING,
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: "preview_order",
    description:
      "Validate cart safety and generate a short-lived confirmation_id. Must be called BEFORE place_order, and you must speak the summary & ask for confirmation right after.",
    behavior: Behavior.BLOCKING,
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: "place_order",
    description:
      "Place the order using the confirmation_id from preview_order ONLY AFTER the user explicitly confirms verbally.",
    behavior: Behavior.BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        confirmation_id: {
          type: Type.STRING,
          description: "Exact confirmation_id returned by preview_order.",
        },
        high_value_confirmed: {
          type: Type.BOOLEAN,
          description: "Set true ONLY if total > ₹2,000 and user explicitly confirmed.",
        },
      },
      required: ["confirmation_id"],
    },
  },
  {
    name: "track_order",
    description: "Check live order status and ETA (optional order_id).",
    behavior: Behavior.BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        order_id: { type: Type.STRING },
      },
    },
  },
  {
    name: "cancel_order",
    description:
      "Cancel an order before it is OUT_FOR_DELIVERY (optional order_id).",
    behavior: Behavior.BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        order_id: { type: Type.STRING },
      },
    },
  },
  {
    name: "end_call",
    description:
      "Disconnect and close the current live voice call whenever the user says goodbye, hang up, end the call, or finishes talking.",
    behavior: Behavior.BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        reason: { type: Type.STRING, description: "Optional brief reason." },
      },
    },
  },
];

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToInt16Array(base64: string): Int16Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(
    bytes.buffer,
    bytes.byteOffset,
    Math.floor(bytes.byteLength / 2)
  );
}

function downsampleTo16kPcm(
  float32: Float32Array,
  inputSampleRate: number
): Int16Array {
  if (inputSampleRate === 16000) {
    const out = new Int16Array(float32.length);
    for (let i = 0; i < float32.length; i++) {
      const s = Math.max(-1, Math.min(1, float32[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputSampleRate / 16000;
  const newLength = Math.max(1, Math.round(float32.length / ratio));
  const out = new Int16Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < newLength) {
    const nextOffsetBuffer = Math.min(
      float32.length,
      Math.round((offsetResult + 1) * ratio)
    );
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += float32[i];
      count++;
    }
    const sample = count > 0 ? accum / count : 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[offsetResult] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return out;
}

/**
 * Calls our EXACT remote Streamable HTTP /mcp endpoint using JSON-RPC tools/call
 * so Live Voice has 100% protocol & safety parity with external MCP clients.
 */
async function invokeTwiggyMcpTool(
  mcpToken: string,
  toolName: string,
  args: Record<string, unknown>
): Promise<{ result: unknown; isError: boolean }> {
  const res = await fetch("/mcp", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${mcpToken}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method: "tools/call",
      params: {
        name: toolName,
        arguments: args ?? {},
      },
    }),
  });

  const rawText = await res.text();
  let rpcPayload: {
    result?: {
      isError?: boolean;
      content?: Array<{ type: string; text?: string }>;
    };
    error?: { message?: string };
  } | null = null;

  if (rawText.trim().startsWith("{")) {
    rpcPayload = JSON.parse(rawText);
  } else {
    const dataLine = rawText
      .split(/\r?\n/)
      .find((l) => l.startsWith("data:"));
    if (dataLine) {
      rpcPayload = JSON.parse(dataLine.slice(5).trim());
    }
  }

  if (!res.ok || rpcPayload?.error) {
    return {
      isError: true,
      result: {
        error: rpcPayload?.error?.message || `MCP HTTP ${res.status}`,
      },
    };
  }

  const textPart = rpcPayload?.result?.content?.find(
    (c) => c.type === "text"
  )?.text;
  let parsed: unknown = textPart ?? rpcPayload?.result ?? {};
  if (typeof textPart === "string") {
    try {
      parsed = JSON.parse(textPart);
    } catch {
      parsed = { text: textPart };
    }
  }

  return {
    isError: Boolean(rpcPayload?.result?.isError),
    result: parsed,
  };
}

/**
 * Inline Main-Window Live Voice Panel (sits right beside your Live Cart & Orders sidebar!).
 */
export function LiveVoiceModal({
  userName,
  city,
  mcpToken,
  extraContext,
  onClose,
  onCartOrOrderUpdated,
}: LiveVoiceModalProps) {
  const [phase, setPhase] = useState<
    "connecting" | "listening" | "tool" | "speaking" | "ending" | "error"
  >("connecting");
  const [activeToolName, setActiveToolName] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [scriptMode, setScriptMode] = useState<"romanized" | "native">(
    "romanized"
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [entries, setEntries] = useState<TranscriptEntry[]>([]);

  const mutedRef = useRef(false);
  mutedRef.current = muted;
  // Keep callback & prop refs stable so cart/order sidebar re-renders NEVER tear down the Live WebSocket!
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onCartOrOrderUpdatedRef = useRef(onCartOrOrderUpdated);
  onCartOrOrderUpdatedRef.current = onCartOrOrderUpdated;
  const extraContextRef = useRef(extraContext);
  extraContextRef.current = extraContext;
  const userNameRef = useRef(userName);
  userNameRef.current = userName;
  const cityRef = useRef(city);
  cityRef.current = city;

  const toolInFlightRef = useRef(false);
  const endingCallRef = useRef(false);
  const farewellTurnCompleteRef = useRef(false);
  const unmuteDebounceUntilRef = useRef(0);
  const postToolWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const postToolMicResumeRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sessionRef = useRef<Session | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);

  const playCtxRef = useRef<AudioContext | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const scheduledSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const greetedRef = useRef(false);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [entries]);

  const stopPlaybackQueue = useCallback(() => {
    for (const src of scheduledSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // already stopped
      }
    }
    scheduledSourcesRef.current.clear();
    nextPlayTimeRef.current = 0;
  }, []);

  const cleanupAll = useCallback(() => {
    if (postToolWatchdogRef.current) {
      clearTimeout(postToolWatchdogRef.current);
      postToolWatchdogRef.current = null;
    }
    if (postToolMicResumeRef.current) {
      clearTimeout(postToolMicResumeRef.current);
      postToolMicResumeRef.current = null;
    }
    stopPlaybackQueue();
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }
    if (micCtxRef.current) {
      micCtxRef.current.close().catch(() => {});
      micCtxRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (playCtxRef.current) {
      playCtxRef.current.close().catch(() => {});
      playCtxRef.current = null;
    }
    if (sessionRef.current) {
      try {
        sessionRef.current.close();
      } catch {
        // ignore
      }
      sessionRef.current = null;
    }
  }, [stopPlaybackQueue]);

  const scheduleAutoHangUp = useCallback(() => {
    endingCallRef.current = true;
    farewellTurnCompleteRef.current = false;
    setPhase("ending");
    // Wait until BOTH farewell turnComplete arrived AND every queued audio sample finished playing (+400ms tail)
    // so the goodbye sentence is NEVER cut off mid-word!
    const checkAndClose = () => {
      if (!mountedRef.current) return;
      if (
        farewellTurnCompleteRef.current &&
        scheduledSourcesRef.current.size === 0
      ) {
        setTimeout(() => {
          if (mountedRef.current) {
            cleanupAll();
            onCloseRef.current();
          }
        }, 450);
        return;
      }
      setTimeout(checkAndClose, 250);
    };
    setTimeout(checkAndClose, 500);
    // Generous 8.5s safety cap in case server never sends turnComplete
    setTimeout(() => {
      if (mountedRef.current && endingCallRef.current) {
        cleanupAll();
        onCloseRef.current();
      }
    }, 8500);
  }, [cleanupAll]);

  const enqueuePcm24kAudio = useCallback((base64Data: string) => {
    let ctx = playCtxRef.current;
    if (!ctx || ctx.state === "closed") {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      ctx = new AudioCtx({ sampleRate: 24000 });
      playCtxRef.current = ctx;
    }
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    const int16 = base64ToInt16Array(base64Data);
    if (int16.length === 0) return;

    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768;
    }

    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.copyToChannel(float32, 0);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, nextPlayTimeRef.current);
    nextPlayTimeRef.current = startAt + buffer.duration;

    scheduledSourcesRef.current.add(src);
    setPhase((cur) => (cur === "ending" ? "ending" : "speaking"));

    src.onended = () => {
      scheduledSourcesRef.current.delete(src);
      if (scheduledSourcesRef.current.size === 0 && mountedRef.current) {
        setPhase((cur) => (cur === "speaking" ? "listening" : cur));
      }
    };

    src.start(startAt);
  }, []);

  const appendOrUpdateTranscript = useCallback(
    (role: "user" | "assistant", chunk: string) => {
      if (!chunk) return;
      setEntries((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.role === role) {
          return [
            ...prev.slice(0, -1),
            { ...last, text: `${last.text}${chunk}` },
          ];
        }
        return [
          ...prev,
          {
            id: `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            role,
            text: chunk.trimStart(),
          },
        ];
      });
    },
    []
  );

  useEffect(() => {
    mountedRef.current = true;
    greetedRef.current = false;
    endingCallRef.current = false;
    let cancelled = false;

    async function connectLive() {
      try {
        const tokenRes = await fetch("/api/voice/live-token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ extraContext: extraContextRef.current }),
        });
        const tokenData = await tokenRes.json();
        if (!tokenRes.ok || !tokenData.token) {
          throw new Error(tokenData.error || "Could not obtain Live Voice token.");
        }
        if (cancelled) return;

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        micStreamRef.current = stream;

        const ai = new GoogleGenAI({
          apiKey: tokenData.token,
          httpOptions: { apiVersion: "v1alpha" },
        });

        const session = await ai.live.connect({
          model: tokenData.model || "gemini-3.8-live",
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: "Aoede" },
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            realtimeInputConfig: {
              automaticActivityDetection: {
                startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
              },
            },
            systemInstruction: {
              parts: [{ text: tokenData.systemInstruction }],
            },
            tools: [{ functionDeclarations: TWIGGY_LIVE_TOOLS }],
          },
          callbacks: {
            onopen: () => {
              if (!mountedRef.current) return;
              setPhase("listening");
            },
            onmessage: async (message: LiveServerMessage) => {
              if (!mountedRef.current) return;

              const content = message.serverContent;
              if (content) {
                if (content.interrupted && !endingCallRef.current) {
                  stopPlaybackQueue();
                  setPhase("listening");
                }

                if (content.modelTurn?.parts) {
                  for (const part of content.modelTurn.parts) {
                    if (
                      part.inlineData?.data &&
                      (part.inlineData.mimeType?.includes("audio") ?? true)
                    ) {
                      // Model began speaking after tool -> clear watchdog and allow barge-in again
                      if (postToolWatchdogRef.current) {
                        clearTimeout(postToolWatchdogRef.current);
                        postToolWatchdogRef.current = null;
                      }
                      if (postToolMicResumeRef.current) {
                        clearTimeout(postToolMicResumeRef.current);
                        postToolMicResumeRef.current = null;
                      }
                      toolInFlightRef.current = false;
                      enqueuePcm24kAudio(part.inlineData.data);
                    }
                  }
                }

                if (content.inputTranscription?.text) {
                  appendOrUpdateTranscript(
                    "user",
                    content.inputTranscription.text
                  );
                }
                if (content.outputTranscription?.text) {
                  appendOrUpdateTranscript(
                    "assistant",
                    content.outputTranscription.text
                  );
                }

                if (content.turnComplete && endingCallRef.current) {
                  farewellTurnCompleteRef.current = true;
                }
              }

              // Execute tool calls cleanly while pausing mic streaming so tool replies never get interrupted!
              if (message.toolCall?.functionCalls?.length) {
                if (postToolWatchdogRef.current) {
                  clearTimeout(postToolWatchdogRef.current);
                  postToolWatchdogRef.current = null;
                }
                if (postToolMicResumeRef.current) {
                  clearTimeout(postToolMicResumeRef.current);
                  postToolMicResumeRef.current = null;
                }
                toolInFlightRef.current = true;
                const calls = message.toolCall.functionCalls;
                const responses: Array<{
                  id?: string;
                  name?: string;
                  response: Record<string, unknown>;
                }> = [];

                let mutatesCartOrOrder = false;
                let shouldEndCall = false;
                let lastToolExecuted = "";

                for (const call of calls) {
                  const name = call.name || "unknown_tool";
                  lastToolExecuted = name;

                  if (name === "end_call") {
                    shouldEndCall = true;
                    responses.push({
                      id: call.id,
                      name,
                      response: {
                        ok: true,
                        message: "Call ending now. Say a 3-word warm goodbye.",
                      },
                    });
                    continue;
                  }

                  setPhase("tool");
                  setActiveToolName(name);

                  const args = (call.args ?? {}) as Record<string, unknown>;
                  const { result, isError } = await invokeTwiggyMcpTool(
                    mcpToken,
                    name,
                    args
                  );

                  if (
                    [
                      "add_to_cart",
                      "update_cart_item",
                      "clear_cart",
                      "place_order",
                      "cancel_order",
                    ].includes(name)
                  ) {
                    mutatesCartOrOrder = true;
                  }

                  setEntries((prev) => [
                    ...prev,
                    {
                      id: `tool-${call.id || Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                      role: "tool",
                      toolName: name,
                      isError,
                      text: isError ? `${name} blocked` : `${name} completed`,
                    },
                  ]);

                  responses.push({
                    id: call.id,
                    name,
                    response:
                      typeof result === "object" && result !== null
                        ? (result as Record<string, unknown>)
                        : { result },
                  });
                }

                  if (mutatesCartOrOrder) {
                    void onCartOrOrderUpdatedRef.current();
                  }

                  setActiveToolName(null);

                  if (sessionRef.current) {
                    sessionRef.current.sendToolResponse({
                      functionResponses: responses,
                    });
                  }

                  if (shouldEndCall) {
                    scheduleAutoHangUp();
                  } else {
                    setPhase("listening");
                    // Safety net: keep mic briefly paused while model starts speaking, and nudge via sendRealtimeInput ONLY if silent >3s
                    postToolWatchdogRef.current = setTimeout(() => {
                      postToolWatchdogRef.current = null;
                      if (
                        !mountedRef.current ||
                        endingCallRef.current ||
                        !sessionRef.current
                      ) {
                        return;
                      }
                      if (
                        [
                          "add_to_cart",
                          "preview_order",
                          "place_order",
                          "cancel_order",
                          "update_cart_item",
                        ].includes(lastToolExecuted)
                      ) {
                        try {
                          sessionRef.current.sendRealtimeInput({
                            text: `Please tell me the result of ${lastToolExecuted} now.`,
                          });
                        } catch {
                          // ignore
                        }
                      }
                      toolInFlightRef.current = false;
                    }, 3000);

                    postToolMicResumeRef.current = setTimeout(() => {
                      postToolMicResumeRef.current = null;
                      toolInFlightRef.current = false;
                    }, 3600);
                  }
              }
            },
            onerror: (err) => {
              if (!mountedRef.current) return;
              console.error("[Gemini Live WS Error]", err);
              setErrorMsg(
                "Live voice connection error. Please reconnect to try again."
              );
              setPhase("error");
            },
            onclose: (ev) => {
              if (!mountedRef.current || cancelled || endingCallRef.current) {
                return;
              }
              if (ev.code !== 1000 && ev.reason) {
                setErrorMsg(`Live session closed: ${ev.reason}`);
                setPhase("error");
              }
            },
          },
        });

        if (cancelled) {
          session.close();
          return;
        }
        sessionRef.current = session;
        setPhase("listening");

        // Greet warmly right after connect resolves (using sendRealtimeInput per Live API spec)
        if (!greetedRef.current) {
          greetedRef.current = true;
          try {
            session.sendRealtimeInput({
              text: `Hi Genie, I'm ${userNameRef.current.split(" ")[0]} in ${cityRef.current}. Greet me warmly in one very short sentence and ask what I'm craving!`,
            });
          } catch {
            // ignore
          }
        }

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        const micCtx = new AudioCtx();
        micCtxRef.current = micCtx;
        const source = micCtx.createMediaStreamSource(stream);
        const processor = micCtx.createScriptProcessor(4096, 1, 1);
        processorRef.current = processor;

        processor.onaudioprocess = (ev) => {
          if (
            mutedRef.current ||
            toolInFlightRef.current ||
            endingCallRef.current ||
            Date.now() < unmuteDebounceUntilRef.current ||
            !sessionRef.current
          ) {
            return;
          }
          const inputData = ev.inputBuffer.getChannelData(0);
          const pcm16 = downsampleTo16kPcm(inputData, micCtx.sampleRate);
          const base64 = arrayBufferToBase64(pcm16.buffer as ArrayBuffer);
          try {
            sessionRef.current.sendRealtimeInput({
              audio: {
                data: base64,
                mimeType: "audio/pcm;rate=16000",
              },
            });
          } catch {
            // session closed
          }
        };

        const silentGain = micCtx.createGain();
        silentGain.gain.value = 0;
        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(micCtx.destination);
      } catch (err) {
        if (!mountedRef.current || cancelled) return;
        const msg =
          err instanceof DOMException && err.name === "NotAllowedError"
            ? "Microphone permission was blocked. Allow mic access and try again."
            : err instanceof Error
              ? err.message
              : "Could not start Live Voice call.";
        setErrorMsg(msg);
        setPhase("error");
      }
    }

    void connectLive();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      cleanupAll();
    };
  }, [
    mcpToken,
    appendOrUpdateTranscript,
    cleanupAll,
    enqueuePcm24kAudio,
    scheduleAutoHangUp,
    stopPlaybackQueue,
  ]);

  // Pure client-side script toggle — works instantly on BOTH user & Genie transcripts
  // with ZERO injected turns into Gemini (so toggling can never accidentally confirm/place an order!)
  const toggleScriptMode = (next: "romanized" | "native") => {
    setScriptMode(next);
  };

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      if (!next) {
        // Ignore 350ms of hardware click/switch noise when unmuting
        unmuteDebounceUntilRef.current = Date.now() + 350;
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Escape") {
        e.preventDefault();
        cleanupAll();
        onClose();
      } else if (e.code === "KeyM" && !e.repeat && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        toggleMute();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cleanupAll, onClose, toggleMute]);

  const handleHangUp = () => {
    cleanupAll();
    onClose();
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#F5EFE6]">
      {/* Compact Inline Live Call Banner */}
      <div className="px-4 py-3 bg-stone-950 text-white flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center shadow-sm">
            <Radio className="w-4 h-4 text-white" />
          </div>
          <div>
            <div className="font-bold text-sm flex items-center gap-2">
              Genie Live Voice
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-semibold border border-emerald-500/30">
                Live · {city}
              </span>
            </div>
            <div className="text-[11px] text-stone-400">
              Speak naturally in English, Hindi, or regional languages — your Live
              Cart &amp; Orders update on the right
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {/* Transcript display mode: ABC (uniform English letters for all bubbles) vs Native (original script) */}
          <div
            className="hidden sm:inline-flex items-center rounded-xl bg-stone-900 border border-stone-700 p-0.5 text-[11px]"
            title="ABC: uniform English letters for all bubbles · Native: original Hindi/Malayalam/Tamil script"
          >
            <button
              type="button"
              onClick={() => toggleScriptMode("romanized")}
              className={`px-2 py-1 rounded-lg font-semibold transition ${
                scriptMode === "romanized"
                  ? "bg-orange-600 text-white"
                  : "text-stone-400 hover:text-white"
              }`}
            >
              ABC
            </button>
            <button
              type="button"
              onClick={() => toggleScriptMode("native")}
              className={`px-2 py-1 rounded-lg font-semibold transition ${
                scriptMode === "native"
                  ? "bg-orange-600 text-white"
                  : "text-stone-400 hover:text-white"
              }`}
            >
              Native
            </button>
          </div>
          <button
            type="button"
            onClick={handleHangUp}
            className="px-3 py-1.5 rounded-xl bg-stone-800 hover:bg-stone-700 text-stone-200 text-xs font-semibold inline-flex items-center gap-1.5 transition"
            title="Back to text chat (Esc)"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Chat
          </button>
        </div>
      </div>

      {/* Live Voice Orb Status Header */}
      <div className="px-6 py-5 bg-gradient-to-b from-[#FAF3E8] to-[#F5EFE6] border-b border-stone-200 flex flex-col items-center text-center gap-2.5 shrink-0">
        <div className="relative flex items-center justify-center">
          {(phase === "listening" || phase === "speaking") && !muted && (
            <span
              className={`absolute w-20 h-20 rounded-full animate-ping opacity-20 ${
                phase === "speaking" ? "bg-emerald-500" : "bg-orange-500"
              }`}
            />
          )}
          <div
            className={`relative w-16 h-16 rounded-full flex items-center justify-center shadow-lg transition-all duration-300 ${
              phase === "error"
                ? "bg-red-600 text-white"
                : phase === "connecting" || phase === "ending"
                  ? "bg-stone-800 text-orange-300"
                  : phase === "tool"
                    ? "bg-amber-600 text-white"
                    : phase === "speaking"
                      ? "bg-emerald-600 text-white scale-105"
                      : muted
                        ? "bg-stone-400 text-white"
                        : "bg-gradient-to-br from-orange-500 to-orange-600 text-white"
            }`}
          >
            {phase === "connecting" || phase === "ending" ? (
              <Loader2 className="w-7 h-7 animate-spin" />
            ) : phase === "tool" ? (
              <Wrench className="w-7 h-7 animate-pulse" />
            ) : phase === "speaking" ? (
              <Volume2 className="w-7 h-7" />
            ) : muted ? (
              <MicOff className="w-7 h-7" />
            ) : (
              <Mic className="w-7 h-7" />
            )}
          </div>
        </div>

        <div>
          <div className="text-sm font-bold text-stone-900">
            {phase === "connecting" && "Connecting to Genie Live..."}
            {phase === "ending" && "Ending call — have a great meal!"}
            {phase === "listening" &&
              (muted
                ? "Microphone Muted (press M to unmute)"
                : `Listening to ${userName.split(" ")[0]} — speak naturally!`)}
            {phase === "tool" && `Checking Twiggy: ${activeToolName}...`}
            {phase === "speaking" && "Genie is speaking (interrupt anytime)..."}
            {phase === "error" && "Connection Issue"}
          </div>
          <p className="text-[11px] text-stone-500 mt-0.5">
            Say &ldquo;End the call&rdquo; anytime when you&apos;re done.
          </p>
        </div>

        {errorMsg && (
          <div className="max-w-lg w-full p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
            {errorMsg}
          </div>
        )}
      </div>

      {/* Live Scrolling Transcript + Tool Badges */}
      <div className="flex-1 overflow-y-auto px-4 py-5">
        <div className="max-w-3xl mx-auto space-y-3">
          {entries.length === 0 ? (
            <div className="bg-[#FFFDF9] rounded-3xl border border-stone-200 p-6 text-center text-xs text-stone-500 space-y-1.5">
              <Sparkles className="w-5 h-5 text-orange-500 mx-auto" />
              <div className="font-semibold text-stone-800">
                Your live voice conversation appears here
              </div>
              <p>
                Try saying: &ldquo;Order something spicy under ₹300 in 30
                minutes&rdquo; or &ldquo;Bhai kuch spicy mangwa de&rdquo;.
              </p>
            </div>
          ) : (
            entries.map((entry) => {
              if (entry.role === "tool") {
                return (
                  <div key={entry.id} className="flex justify-start">
                    <div
                      className={`px-3 py-1.5 rounded-xl text-[11px] font-medium inline-flex items-center gap-1.5 border ${
                        entry.isError
                          ? "bg-red-50 border-red-200 text-red-800"
                          : "bg-emerald-50 border-emerald-200 text-emerald-900"
                      }`}
                    >
                      {entry.isError ? (
                        <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      )}
                      <span className="font-mono font-bold">
                        {entry.toolName}
                      </span>
                      <span>
                        · {entry.isError ? "Blocked for safety" : "Done"}
                      </span>
                    </div>
                  </div>
                );
              }
              return (
                <div
                  key={entry.id}
                  className={`flex ${
                    entry.role === "user" ? "justify-end" : "justify-start"
                  }`}
                >
                  <div
                    className={`max-w-[82%] px-4 py-2.5 rounded-2xl text-sm leading-relaxed shadow-2xs ${
                      entry.role === "user"
                        ? "bg-stone-900 text-white rounded-tr-xs"
                        : "bg-white border border-stone-200 text-stone-900 rounded-tl-xs"
                    }`}
                  >
                    {scriptMode === "romanized"
                      ? romanizeIndicText(entry.text)
                      : entry.text}
                  </div>
                </div>
              );
            })
          )}
          <div ref={transcriptEndRef} />
        </div>
      </div>

      {/* Inline Call Controls Footer */}
      <div className="px-4 py-3.5 bg-[#FFFDF9] border-t border-stone-300/80 shrink-0">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div className="text-[11px] text-stone-500 hidden sm:flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-stone-100 border border-stone-300 font-mono text-[10px] text-stone-700">
                M
              </kbd>
              <span>Mute / Unmute</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-stone-100 border border-stone-300 font-mono text-[10px] text-stone-700">
                Esc
              </kbd>
              <span>End Call</span>
            </span>
          </div>

          <div className="flex items-center gap-2.5 ml-auto">
            <button
              type="button"
              onClick={toggleMute}
              className={`px-4 py-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border transition ${
                muted
                  ? "bg-amber-100 text-amber-900 border-amber-300"
                  : "bg-stone-100 hover:bg-stone-200 text-stone-800 border-stone-300"
              }`}
            >
              {muted ? (
                <>
                  <MicOff className="w-4 h-4" />
                  Unmute
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4" />
                  Mute Mic
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleHangUp}
              className="px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm transition"
            >
              <PhoneOff className="w-4 h-4" />
              End Call
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
