import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const CULINARY_PROMPT =
  "Indian food delivery order in English or Hinglish. Common words: bhai, kuch, spicy, mangwa de, order kar do, veg, non-veg, Jain, biryani, paneer, dosa, masala, chole bhature, butter chicken, gulab jamun, idli, vada, rupees, make it two, cancel.";

async function transcribeWithGemini(
  audioBuffer: ArrayBuffer,
  mimeType: string,
  model: string,
  apiKey: string
): Promise<string> {
  const base64 = Buffer.from(audioBuffer).toString("base64");
  const cleanMime = (mimeType || "audio/webm").split(";")[0];

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
      apiKey
    )}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              {
                text: `You are an ultra-accurate speech-to-text transcriber for an Indian food delivery assistant (Twiggy Genie).
Listen carefully to the audio clip and transcribe the user's exact spoken words.
Rules:
- The speaker may speak English, Hinglish (Hindi + English mix like "bhai kuch spicy veg mangwa de 300 ke andar"), Hindi, or another Indian language (Tamil, Telugu, Kannada, Marathi, etc.).
- Output ONLY the clean transcript in English or natural Romanized Hinglish (Latin alphabet only — NEVER output Devanagari or non-Latin scripts).
- Do NOT answer the request, do NOT add quotes, labels, or explanations.
- If the clip is silent, static, or contains no clear human speech, output the exact token: [SILENCE]
- NEVER invent or guess words if the audio is silent or unintelligible.`,
              },
              {
                inlineData: {
                  mimeType: cleanMime,
                  data: base64,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
        },
      }),
    }
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Gemini ${model} audio HTTP ${res.status}: ${errText}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const raw =
    data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? "")
      .join(" ")
      .replace(/^["']|["']$/g, "")
      .trim() ?? "";
  if (!raw || /^\[?silence\]?$/i.test(raw)) return "";
  return raw;
}

async function transcribeWithGroq(
  audioBuffer: ArrayBuffer,
  mimeType: string,
  model: string,
  apiKey: string
): Promise<string> {
  const ext = mimeType.includes("mp4")
    ? "m4a"
    : mimeType.includes("ogg")
      ? "ogg"
      : mimeType.includes("wav")
        ? "wav"
        : "webm";

  const form = new FormData();
  form.append(
    "file",
    new Blob([audioBuffer], { type: mimeType || "audio/webm" }),
    `voice-order.${ext}`
  );
  form.append("model", model);
  form.append("prompt", CULINARY_PROMPT);
  form.append("response_format", "json");
  form.append("temperature", "0");

  const res = await fetch(
    "https://api.groq.com/openai/v1/audio/transcriptions",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: form,
    }
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Groq ${model} HTTP ${res.status}: ${errText}`);
  }

  const data = (await res.json()) as { text?: string };
  return (data.text ?? "").trim();
}

export async function POST(request: Request) {
  const user = await authenticateRequest(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const formData = await request.formData();
    const file = formData.get("audio");
    if (!(file instanceof Blob) || file.size === 0) {
      return NextResponse.json(
        { error: "No audio recording received. Please try speaking again." },
        { status: 400 }
      );
    }

    if (file.size > 10 * 1024 * 1024) {
      return NextResponse.json(
        { error: "Audio clip too large (max 10 MB)." },
        { status: 413 }
      );
    }

    const audioBuffer = await file.arrayBuffer();
    const mimeType = file.type || "audio/webm";
    const geminiKey = (
      process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY
    )?.trim();
    const groqKey = process.env.GROQ_API_KEY?.trim();

    const errors: string[] = [];

    // 1. Primary: Gemini 3.5 / 3.1 Flash Lite native multimodal audio (handles Hinglish, English & Indian languages cleanly!)
    if (geminiKey) {
      const primary = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
      const fallback =
        process.env.GEMINI_FALLBACK_MODEL?.trim() || "gemini-3.1-flash-lite";
      const geminiModels = primary === fallback ? [primary] : [primary, fallback];

      for (const model of geminiModels) {
        try {
          const text = await transcribeWithGemini(
            audioBuffer,
            mimeType,
            model,
            geminiKey
          );
          if (text) {
            return NextResponse.json({ text, provider: "google", model });
          }
          // Gemini succeeded and explicitly confirmed silence — do NOT fall through to Whisper (which hallucinates on silence!)
          return NextResponse.json(
            {
              error:
                "Did not catch clear speech in that clip. Please speak closer to the mic and try again.",
            },
            { status: 422 }
          );
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }
    }

    // 2. Fallback: Groq Whisper Large v3 (full multilingual model) -> turbo
    if (groqKey) {
      for (const model of ["whisper-large-v3", "whisper-large-v3-turbo"]) {
        try {
          const text = await transcribeWithGroq(
            audioBuffer,
            mimeType,
            model,
            groqKey
          );
          if (text) {
            return NextResponse.json({ text, provider: "groq", model });
          }
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }
    }

    if (errors.length > 0) {
      console.error("[Voice Transcribe Errors]", errors);
      return NextResponse.json(
        { error: "Could not transcribe audio right now. Please try again." },
        { status: 502 }
      );
    }

    return NextResponse.json(
      {
        error:
          "Did not catch any speech in that clip. Please speak closer to the mic and try again.",
      },
      { status: 422 }
    );
  } catch (err) {
    console.error("[/api/voice/transcribe Error]", err);
    return NextResponse.json(
      { error: "Failed to process voice recording." },
      { status: 500 }
    );
  }
}
