"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, Square, Radio, Loader2 } from "lucide-react";

interface VoiceControlsProps {
  disabled: boolean;
  shortcutsDisabled?: boolean;
  onOpenLiveVoice: () => void;
  onTranscribed: (text: string) => void;
  onVoiceError: (message: string | null) => void;
}

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
}

export function VoiceControls({
  disabled,
  shortcutsDisabled = false,
  onOpenLiveVoice,
  onTranscribed,
  onVoiceError,
}: VoiceControlsProps) {
  const [supported, setSupported] = useState(false);
  const [recording, setRecording] = useState(false);
  const [heardSpeech, setHeardSpeech] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [seconds, setSeconds] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const vadRafRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const speechDetectedRef = useRef(false);
  const cancelledRef = useRef(false);

  const cleanupAudioMonitoring = useCallback(() => {
    if (vadRafRef.current !== null) {
      cancelAnimationFrame(vadRafRef.current);
      vadRafRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const stopRecording = useCallback((cancel = false) => {
    cancelledRef.current = cancel;
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
  }, []);

  const startRecording = useCallback(async () => {
    if (disabled || transcribing || recording) return;
    onVoiceError(null);
    setHeardSpeech(false);
    speechDetectedRef.current = false;
    cancelledRef.current = false;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      const mimeType = pickSupportedMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      recorder.onstop = async () => {
        cleanupAudioMonitoring();
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        setRecording(false);
        setHeardSpeech(false);
        setSeconds(0);

        if (cancelledRef.current) return;

        if (!speechDetectedRef.current) {
          onVoiceError(
            "No speech detected. Press Space or click mic and speak clearly."
          );
          return;
        }

        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });

        if (blob.size < 1200) {
          onVoiceError(
            "Recording was too short. Press Space or click mic and try again."
          );
          return;
        }

        setTranscribing(true);
        try {
          const form = new FormData();
          form.append("audio", blob, "voice.webm");
          const res = await fetch("/api/voice/transcribe", {
            method: "POST",
            body: form,
          });
          const data = await res.json();
          if (!res.ok) {
            onVoiceError(data.error || "Voice transcription failed.");
            return;
          }
          if (data.text && data.text.trim().length > 0) {
            onTranscribed(data.text.trim());
          } else {
            onVoiceError("Could not catch clear speech. Please try again.");
          }
        } catch {
          onVoiceError("Network error while transcribing voice.");
        } finally {
          setTranscribing(false);
        }
      };

      recorderRef.current = recorder;
      recorder.start(250);
      setRecording(true);
      setSeconds(0);

      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        const audioCtx = new AudioCtx();
        audioCtxRef.current = audioCtx;
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 1024;
        source.connect(analyser);

        const dataArray = new Uint8Array(analyser.fftSize);
        let consecutiveVoiceFrames = 0;
        let lastSoundAt = Date.now();
        const startedAt = Date.now();

        const SPEECH_RMS_THRESHOLD = 0.032;
        const REQUIRED_VOICE_FRAMES = 6;
        const SILENCE_AUTO_STOP_MS = 1500;
        const MAX_WAIT_WITHOUT_SPEECH_MS = 9000;

        const monitor = () => {
          if (recorder.state !== "recording") return;
          analyser.getByteTimeDomainData(dataArray);
          let sumSq = 0;
          for (let i = 0; i < dataArray.length; i++) {
            const norm = (dataArray[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / dataArray.length);
          const now = Date.now();

          if (rms > SPEECH_RMS_THRESHOLD) {
            lastSoundAt = now;
            consecutiveVoiceFrames++;
            if (
              !speechDetectedRef.current &&
              consecutiveVoiceFrames >= REQUIRED_VOICE_FRAMES
            ) {
              speechDetectedRef.current = true;
              setHeardSpeech(true);
            }
          } else {
            consecutiveVoiceFrames = 0;
          }

          if (
            speechDetectedRef.current &&
            now - lastSoundAt >= SILENCE_AUTO_STOP_MS
          ) {
            recorder.stop();
            return;
          }
          if (
            !speechDetectedRef.current &&
            now - startedAt >= MAX_WAIT_WITHOUT_SPEECH_MS
          ) {
            recorder.stop();
            return;
          }

          vadRafRef.current = requestAnimationFrame(monitor);
        };

        vadRafRef.current = requestAnimationFrame(monitor);
      } catch {
        speechDetectedRef.current = true;
      }

      timerRef.current = setInterval(() => {
        setSeconds((s) => {
          if (s >= 29) {
            if (recorder.state === "recording") recorder.stop();
            return 30;
          }
          return s + 1;
        });
      }, 1000);
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === "NotAllowedError"
          ? "Microphone permission was blocked. Allow mic access in your browser address bar and try again."
          : "Could not access microphone. Check that a mic is connected and enabled.";
      onVoiceError(msg);
      setRecording(false);
    }
  }, [
    cleanupAudioMonitoring,
    disabled,
    onTranscribed,
    onVoiceError,
    recording,
    transcribing,
  ]);

  useEffect(() => {
    setSupported(
      typeof window !== "undefined" &&
        typeof navigator !== "undefined" &&
        Boolean(navigator.mediaDevices?.getUserMedia) &&
        typeof MediaRecorder !== "undefined"
    );
    return () => {
      cleanupAudioMonitoring();
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [cleanupAudioMonitoring]);

  // Shortcuts (when not typing or in a modal): Space = quick voice dictate, V = Live Voice Call, Esc = cancel
  useEffect(() => {
    if (shortcutsDisabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isTyping =
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        Boolean(target?.isContentEditable);

      if (e.code === "Escape" && recording) {
        e.preventDefault();
        stopRecording(true);
        return;
      }

      if (isTyping || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.code === "Space" && supported) {
        e.preventDefault();
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        if (recording) {
          stopRecording(false);
        } else if (!disabled && !transcribing) {
          startRecording();
        }
      } else if (e.code === "KeyV" && supported && !recording) {
        e.preventDefault();
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        onOpenLiveVoice();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    supported,
    shortcutsDisabled,
    recording,
    disabled,
    transcribing,
    onOpenLiveVoice,
    startRecording,
    stopRecording,
  ]);

  return (
    <div className="flex items-center gap-1.5 shrink-0">
      {/* Live Voice Call (Gemini 3.8 Live bidirectional audio + MCP) */}
      <button
        type="button"
        disabled={!supported || recording}
        onClick={(e) => {
          e.currentTarget.blur();
          onOpenLiveVoice();
        }}
        title="Start real-time Gemini 3.8 Live voice call in English or Hindi (Shortcut: V)"
        className="px-3 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white border border-emerald-700 text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm transition focus:outline-none disabled:opacity-40"
        aria-label="Start Live Voice Call"
      >
        <Radio className="w-4 h-4" />
        <span className="hidden sm:inline">Live Voice</span>
      </button>

      {/* Quick voice dictation into text chat */}
      <button
        type="button"
        disabled={disabled || !supported || transcribing}
        onClick={(e) => {
          e.currentTarget.blur();
          if (recording) {
            stopRecording(false);
          } else {
            startRecording();
          }
        }}
        title={
          !supported
            ? "Microphone recording is not supported in this browser"
            : transcribing
              ? "Transcribing speech..."
              : recording
                ? "Auto-sends after you pause, Space to send now, Esc to cancel"
                : "Dictate a quick chat message (Shortcut: Space)"
        }
        className={`px-3 py-3 rounded-2xl border transition inline-flex items-center gap-1.5 text-xs font-semibold focus:outline-none ${
          recording
            ? heardSpeech
              ? "bg-red-600 text-white border-red-600 shadow-sm"
              : "bg-orange-600 text-white border-orange-600 shadow-sm"
            : transcribing
              ? "bg-orange-100 text-orange-800 border-orange-300"
              : "bg-[#F8F4EE] hover:bg-orange-100 text-stone-700 border-stone-300"
        } disabled:opacity-40`}
        aria-label={recording ? "Stop voice dictation" : "Dictate message"}
      >
        {transcribing ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            <span className="hidden sm:inline">Transcribing...</span>
          </>
        ) : recording ? (
          <>
            <Square className="w-3.5 h-3.5 fill-white animate-pulse" />
            <span className="hidden sm:inline">
              {heardSpeech ? "Listening" : "Speak now"}
            </span>
            <span className="font-mono">0:{String(seconds).padStart(2, "0")}</span>
          </>
        ) : (
          <Mic className="w-4 h-4" />
        )}
      </button>
    </div>
  );
}
