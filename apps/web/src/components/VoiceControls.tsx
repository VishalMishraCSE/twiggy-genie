"use client";

import { useEffect, useRef, useState } from "react";
import { IconMic } from "./Icons";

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
  onerror: ((ev?: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

interface VoiceControlsProps {
  onTranscriptReady: (text: string) => void;
  lastAssistantReply?: string;
}

const SPOKEN_CONFIRM_RE =
  /^\s*(yes|yeah|yep|haan|haanji|ha|confirm|place it|place the order|order it|kar do)\b/i;

export function VoiceControls({
  onTranscriptReady,
  lastAssistantReply,
}: VoiceControlsProps) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [pendingSpokenYes, setPendingSpokenYes] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const userInitiatedRef = useRef(false);

  useEffect(() => {
    const win = window as unknown as {
      SpeechRecognition?: unknown;
      webkitSpeechRecognition?: unknown;
    };
    setSupported(Boolean(win.SpeechRecognition || win.webkitSpeechRecognition));
  }, []);

  const startListening = () => {
    setVoiceError(null);
    userInitiatedRef.current = true;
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
        setPendingSpokenYes(transcript);
      } else {
        onTranscriptReady(transcript);
      }
    };
    rec.onerror = (ev) => {
      if (userInitiatedRef.current && ev?.error !== "aborted") {
        setVoiceError("Could not capture speech — you can type instead.");
      }
      setListening(false);
      userInitiatedRef.current = false;
    };
    rec.onend = () => {
      setListening(false);
      userInitiatedRef.current = false;
    };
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
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={startListening}
        disabled={listening}
        aria-label="Speak order request"
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
          listening
            ? "border-[var(--plum)] bg-[var(--plum-soft)] text-[var(--plum-text)]"
            : "border-[var(--border-strong)] bg-[var(--surface-card)] text-[var(--text-muted)] hover:border-[var(--plum-text)] hover:text-[var(--text)]"
        }`}
      >
        <IconMic className="h-3.5 w-3.5" />
        <span>{listening ? "Listening…" : "Voice"}</span>
      </button>
      {lastAssistantReply && (
        <button
          type="button"
          onClick={speakLastReply}
          aria-label="Read last reply aloud"
          className="rounded-full border border-[var(--border)] bg-[var(--surface-card)] px-2.5 py-1 text-xs font-medium text-[var(--text-muted)] hover:border-[var(--plum-text)] hover:text-[var(--text)]"
        >
          Speak reply
        </button>
      )}
      {voiceError && <span className="text-[11px] text-[var(--turmeric-text)]">{voiceError}</span>}
      {pendingSpokenYes && (
        <div
          role="dialog"
          aria-label="Review spoken confirmation"
          className="flex w-full flex-wrap items-center gap-2 rounded-xl border border-[var(--turmeric)]/60 bg-[var(--turmeric-soft)] px-3 py-2 text-xs text-[var(--turmeric-text)]"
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
            className="rounded-lg bg-[var(--leaf)] px-2.5 py-1 font-semibold text-white"
          >
            Approve Transcript
          </button>
          <button
            type="button"
            onClick={() => setPendingSpokenYes(null)}
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-1 text-[var(--text)]"
          >
            Discard
          </button>
        </div>
      )}
    </div>
  );
}
