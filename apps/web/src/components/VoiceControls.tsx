"use client";

import { useEffect, useState } from "react";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

interface VoiceControlsProps {
  onTranscriptReady: (text: string) => void;
  lastAssistantReply?: string;
}

const SPOKEN_CONFIRM_RE =
  /^\s*(yes|yeah|yep|haan|haanji|ha|confirm|place it|place the order|order it|kar do)\b/i;

/**
 * Bonus: Web Speech API Voice In/Out with graceful text fallback.
 * Safety rule: a spoken "yes" is NEVER auto-submitted to place_order —
 * it is displayed in an on-screen review banner for human confirmation first.
 */
export function VoiceControls({
  onTranscriptReady,
  lastAssistantReply,
}: VoiceControlsProps) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [pendingSpokenYes, setPendingSpokenYes] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  useEffect(() => {
    const win = window as unknown as {
      SpeechRecognition?: unknown;
      webkitSpeechRecognition?: unknown;
    };
    setSupported(Boolean(win.SpeechRecognition || win.webkitSpeechRecognition));
  }, []);

  const startListening = () => {
    setVoiceError(null);
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!Ctor) {
      setVoiceError("Voice input unavailable in this browser — use text input.");
      return;
    }
    const rec = new Ctor();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    setListening(true);

    rec.onresult = (ev) => {
      const transcript = ev.results[0]?.[0]?.transcript?.trim() ?? "";
      if (!transcript) return;
      if (SPOKEN_CONFIRM_RE.test(transcript)) {
        // Hold spoken confirmations on screen before sending!
        setPendingSpokenYes(transcript);
      } else {
        onTranscriptReady(transcript);
      }
    };
    rec.onerror = () => {
      setVoiceError("Could not capture speech — you can type instead.");
      setListening(false);
    };
    rec.onend = () => setListening(false);
    rec.start();
  };

  const speakLastReply = () => {
    if (!lastAssistantReply || typeof window === "undefined" || !("speechSynthesis" in window)) {
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(lastAssistantReply.slice(0, 400));
    utter.lang = "en-IN";
    window.speechSynthesis.speak(utter);
  };

  if (!supported) {
    return (
      <span className="text-[10px] text-neutral-500">
        Voice fallback: text mode
      </span>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={startListening}
        disabled={listening}
        aria-label="Speak order request"
        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
          listening
            ? "border-[var(--accent)] bg-[var(--accent)]/20 text-[var(--accent)]"
            : "border-[var(--border)] bg-[var(--surface-elevated)] text-neutral-200 hover:border-[var(--accent)]"
        }`}
      >
        {listening ? "Listening…" : "Mic"}
      </button>
      {lastAssistantReply && (
        <button
          type="button"
          onClick={speakLastReply}
          aria-label="Read last reply aloud"
          className="rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs text-neutral-300 hover:text-white"
        >
          Speak reply
        </button>
      )}
      {voiceError && <span className="text-[10px] text-amber-400">{voiceError}</span>}
      {pendingSpokenYes && (
        <div
          role="dialog"
          aria-label="Review spoken confirmation"
          className="flex w-full flex-wrap items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
        >
          <span>
            Heard: <strong>&ldquo;{pendingSpokenYes}&rdquo;</strong> — confirm on screen before ordering:
          </span>
          <button
            type="button"
            onClick={() => {
              onTranscriptReady(pendingSpokenYes);
              setPendingSpokenYes(null);
            }}
            className="rounded bg-[var(--safe)] px-2.5 py-1 font-semibold text-neutral-950"
          >
            Approve Transcript
          </button>
          <button
            type="button"
            onClick={() => setPendingSpokenYes(null)}
            className="rounded border border-neutral-600 px-2 py-1 text-neutral-200"
          >
            Discard
          </button>
        </div>
      )}
    </div>
  );
}
