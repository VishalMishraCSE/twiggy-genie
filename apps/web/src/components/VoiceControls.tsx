"use client";

import { useEffect, useRef, useState } from "react";
import { IconMic } from "./Icons";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
  isFinal?: boolean;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
  resultIndex?: number;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous?: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort?: () => void;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev?: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

interface VoiceControlsProps {
  currentInput?: string;
  stopSignal?: number;
  onLiveTranscript?: (text: string) => void;
  onTranscriptReady: (text: string) => void;
  lastAssistantReply?: string;
}

const SPOKEN_CONFIRM_RE =
  /^\s*(yes|yeah|yep|haan|haanji|ha|confirm|place it|place the order|order it|kar do)\b/i;

export function VoiceControls({
  currentInput = "",
  stopSignal = 0,
  onLiveTranscript,
  onTranscriptReady,
  lastAssistantReply,
}: VoiceControlsProps) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [livePreview, setLivePreview] = useState("");
  const [pendingSpokenYes, setPendingSpokenYes] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const userInitiatedRef = useRef(false);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const baseTextRef = useRef("");
  const latestSpokenRef = useRef("");

  useEffect(() => {
    const win = window as unknown as {
      SpeechRecognition?: unknown;
      webkitSpeechRecognition?: unknown;
    };
    setSupported(Boolean(win.SpeechRecognition || win.webkitSpeechRecognition));
    return () => {
      try {
        recRef.current?.abort?.();
        recRef.current?.stop();
      } catch {
        // ignore cleanup error
      }
      recRef.current = null;
    };
  }, []);

  // Automatically stop listening when the parent submits a message (discarding stale spoken-yes dialog)
  useEffect(() => {
    if (stopSignal > 0 && recRef.current) {
      latestSpokenRef.current = "";
      setLivePreview("");
      try {
        recRef.current.stop();
      } catch {
        // ignore
      }
    }
  }, [stopSignal]);

  const stopListening = () => {
    const rec = recRef.current;
    if (!rec) {
      setListening(false);
      return;
    }
    try {
      rec.stop();
    } catch {
      setListening(false);
      recRef.current = null;
    }
  };

  const startListening = () => {
    if (listening) {
      stopListening();
      return;
    }
    setVoiceError(null);
    setLivePreview("");
    setPendingSpokenYes(null);
    baseTextRef.current = currentInput.trim();
    latestSpokenRef.current = "";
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
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    recRef.current = rec;
    setListening(true);

    rec.onresult = (ev) => {
      const finals: string[] = [];
      const interims: string[] = [];
      for (let i = 0; i < ev.results.length; i += 1) {
        const res = ev.results[i];
        const txt = res?.[0]?.transcript?.trim() ?? "";
        if (!txt) continue;
        if (res.isFinal) finals.push(txt);
        else interims.push(txt);
      }
      const spoken = [...finals, ...interims].join(" ").trim();
      latestSpokenRef.current = spoken;
      setLivePreview(spoken);

      // Show every spoken word being typed live inside the message input box
      const combined = [baseTextRef.current, spoken].filter(Boolean).join(" ").trim();
      if (onLiveTranscript && combined) {
        onLiveTranscript(combined);
      }
    };

    rec.onerror = (ev) => {
      if (userInitiatedRef.current && ev?.error !== "aborted" && ev?.error !== "no-speech") {
        setVoiceError("Could not capture speech — you can type instead.");
      }
      setListening(false);
      recRef.current = null;
      userInitiatedRef.current = false;
    };

    rec.onend = () => {
      const spoken = latestSpokenRef.current.trim();
      setListening(false);
      setLivePreview("");
      recRef.current = null;
      userInitiatedRef.current = false;

      if (spoken && !baseTextRef.current && SPOKEN_CONFIRM_RE.test(spoken)) {
        // Keep confirmation safe: never auto-send a spoken yes without on-screen approval
        setPendingSpokenYes(spoken);
        onLiveTranscript?.("");
      }
    };

    try {
      rec.start();
    } catch {
      setVoiceError("Could not start microphone — check browser permissions.");
      setListening(false);
      recRef.current = null;
      userInitiatedRef.current = false;
    }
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
      {!listening ? (
        <button
          type="button"
          onClick={startListening}
          aria-label="Speak order request"
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface-card)] px-2.5 py-1 text-xs font-medium text-[var(--text-muted)] transition hover:border-[var(--plum-text)] hover:text-[var(--text)]"
        >
          <IconMic className="h-3.5 w-3.5" />
          <span>Voice</span>
        </button>
      ) : (
        <>
          <span
            aria-live="polite"
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--plum-text)]/50 bg-[var(--plum-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--plum-text)]"
          >
            <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--chilli)]" aria-hidden="true" />
            <span>Listening…</span>
          </span>
          <button
            type="button"
            onClick={stopListening}
            aria-label="Stop listening"
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--chilli)]/60 bg-[var(--chilli-soft)] px-3 py-1 text-xs font-semibold text-[var(--chilli-text)] transition hover:brightness-110"
          >
            <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-current" aria-hidden="true" />
            <span>Stop</span>
          </button>
          {livePreview && (
            <span
              aria-live="polite"
              className="max-w-full truncate rounded-full border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] text-[var(--text)] sm:max-w-[340px]"
            >
              &ldquo;{livePreview}&rdquo;
            </span>
          )}
        </>
      )}

      {!listening && lastAssistantReply && (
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
