"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { CartPanel } from "@/components/CartPanel";
import { ToolTrace } from "@/components/ToolTrace";
import { VoiceControls } from "@/components/VoiceControls";
import { API_BASE_URL, ApiClientError, apiFetch, getCsrfHeader } from "@/lib/api";
import type { CartView, ChatMessageView, ToolTraceEntry } from "@/lib/types";

const QUICK_PROMPTS = [
  "Order something spicy under ₹300 that arrives in 30 minutes",
  "Get me a light Jain lunch",
  "I want prawn curry",
  "Show me a dessert under ₹150",
];

export default function GenieChatPage() {
  const { user, loading: authLoading } = useAuth();
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [input, setInput] = useState("");
  const [cart, setCart] = useState<CartView | null>(null);
  const [fsmState, setFsmState] = useState<string>("browsing");
  const [awaitingHighValue, setAwaitingHighValue] = useState(false);
  const [hasPendingConfirmation, setHasPendingConfirmation] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [liveTrace, setLiveTrace] = useState<ToolTraceEntry[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [contextChips, setContextChips] = useState<Array<{ label: string; prompt: string }>>([]);
  const [usuals, setUsuals] = useState<Array<{ restaurantId: string; restaurantName: string; allSafeNow: boolean }>>([]);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const loadCart = useCallback(async () => {
    if (!user) return;
    try {
      const data = await apiFetch<CartView>("/api/cart");
      setCart(data);
    } catch {
      // ignore if unauthenticated
    }
  }, [user]);

  useEffect(() => {
    void loadCart();
    if (!user) return;
    void apiFetch<{ suggestions: Array<{ label: string; prompt: string }> }>("/api/suggestions")
      .then((r) => setContextChips(r.suggestions))
      .catch(() => {});
    void apiFetch<{ usuals: Array<{ restaurantId: string; restaurantName: string; allSafeNow: boolean }> }>("/api/preferences/usuals")
      .then((r) => setUsuals(r.usuals))
      .catch(() => {});
  }, [loadCart, user]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streaming, liveTrace]);

  const sendMessage = async (
    text: string,
    confirmAction?: "confirm" | "cancel",
  ) => {
    if (!user || streaming) return;
    const content = text.trim();
    if (!content && !confirmAction) return;

    setErrorMsg(null);
    setStreaming(true);
    setLiveTrace([]);

    const userBubble: ChatMessageView = {
      id: `u-${Date.now()}`,
      role: "user",
      content:
        content ||
        (confirmAction === "confirm" ? "Yes, confirm order." : "Cancel confirmation."),
      toolTrace: [],
    };
    const assistantId = `a-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      userBubble,
      { id: assistantId, role: "assistant", content: "", toolTrace: [] },
    ]);
    setInput("");

    try {
      const res = await fetch(`${API_BASE_URL}/api/chat`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...getCsrfHeader(),
        },
        body: JSON.stringify({
          conversationId,
          message: content,
          confirmAction,
        }),
      });

      if (!res.ok || !res.body) {
        throw new Error(`Chat failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let receivedTerminal = false;
      let partialText = "";
      const collectedTrace: ToolTraceEntry[] = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const evMatch = /^event:\s*(.+)$/m.exec(frame);
          const dataMatch = /^data:\s*(.+)$/m.exec(frame);
          if (!evMatch || !dataMatch) continue;
          const evName = evMatch[1]!.trim();
          let data: Record<string, unknown>;
          try {
            data = JSON.parse(dataMatch[1]!.trim()) as Record<string, unknown>;
          } catch {
            continue;
          }

          if (evName === "conversation" && typeof data.conversationId === "string") {
            setConversationId(data.conversationId);
          } else if (evName === "token" && typeof data.text === "string") {
            partialText += data.text;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: m.content + data.text } : m,
              ),
            );
          } else if (evName === "tool_result" && data.entry) {
            const entry = data.entry as ToolTraceEntry;
            collectedTrace.push(entry);
            setLiveTrace([...collectedTrace]);
          } else if (evName === "cart_update" && data.cart) {
            setCart(data.cart as CartView);
          } else if (evName === "state_update") {
            setFsmState(String(data.fsmState ?? "browsing"));
            setAwaitingHighValue(Boolean(data.awaitingHighValue));
            setHasPendingConfirmation(Boolean(data.hasPendingConfirmation));
          } else if (evName === "done") {
            receivedTerminal = true;
            const finalReply = String(data.reply ?? "");
            const finalTrace = (data.toolTrace as ToolTraceEntry[]) ?? collectedTrace;
            setFsmState(String(data.fsmState ?? "browsing"));
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, content: finalReply, toolTrace: finalTrace, fsmState: String(data.fsmState ?? "") }
                  : m,
              ),
            );
          } else if (evName === "error") {
            receivedTerminal = true;
            const errText = String(data.message ?? "Streaming error.");
            setErrorMsg(errText);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId && !m.content.trim()
                  ? { ...m, content: `Error: ${errText}`, toolTrace: collectedTrace }
                  : m,
              ),
            );
          }
        }
      }

      if (!receivedTerminal) {
        // Re-check BOTH cart AND recent orders before offering retry so users never duplicate an order!
        let orderNote = "";
        try {
          const ordersRes = await apiFetch<{ orders: Array<{ id: string; status: string; createdAt: string }> }>("/api/orders");
          const latest = ordersRes.orders[0];
          if (latest && Date.now() - new Date(latest.createdAt).getTime() < 2 * 60_000) {
            orderNote = ` Recent order detected: #${latest.id.slice(0, 8)} (${latest.status}) — check /orders before retrying.`;
          }
        } catch {
          // ignore order check error; still show recovery alert
        }
        const recoveredMsg = `Genie's response stream ended unexpectedly (server runtime interrupted). Your cart and orders have been re-checked.${orderNote} Please verify before retrying.`;
        setErrorMsg(recoveredMsg);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: partialText
                    ? `${partialText}\n\n[Stream interrupted — cart & orders re-checked.${orderNote}]`
                    : `[${recoveredMsg}]`,
                  toolTrace: collectedTrace,
                }
              : m,
          ),
        );
      }
      await loadCart();
    } catch (err) {
      let orderNote = "";
      try {
        const ordersRes = await apiFetch<{ orders: Array<{ id: string; status: string; createdAt: string }> }>("/api/orders");
        const latest = ordersRes.orders[0];
        if (latest && Date.now() - new Date(latest.createdAt).getTime() < 2 * 60_000) {
          orderNote = ` Recent order detected: #${latest.id.slice(0, 8)} (${latest.status}).`;
        }
      } catch { /* ignore */ }
      const msg = `${err instanceof Error ? err.message : "Failed to reach Genie."}${orderNote}`;
      setErrorMsg(msg);
      await loadCart();
    } finally {
      setStreaming(false);
      setLiveTrace([]);
    }
  };

  const handleUpdateQty = async (dishId: string, quantity: number) => {
    setErrorMsg(null);
    try {
      const updated = await apiFetch<CartView>(`/api/cart/items/${dishId}`, {
        method: "PATCH",
        body: JSON.stringify({ quantity }),
      });
      setCart(updated);
      setHasPendingConfirmation(false);
      setAwaitingHighValue(false);
      setFsmState(updated.items.length > 0 ? "cart" : "browsing");
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Update failed.");
    }
  };

  const handleClearCart = async () => {
    const updated = await apiFetch<CartView>("/api/cart", { method: "DELETE" });
    setCart(updated);
    setHasPendingConfirmation(false);
    setAwaitingHighValue(false);
    setFsmState("browsing");
  };

  if (authLoading) {
    return (
      <div className="py-20 text-center text-sm text-[var(--text-muted)]">
        Loading Twiggy Genie…
      </div>
    );
  }

  if (!user) {
    return (
      <section className="mx-auto max-w-2xl py-16 text-center">
        <span className="inline-flex items-center rounded-full border border-[var(--accent)]/30 bg-[var(--accent)]/10 px-3 py-1 text-xs font-medium text-[var(--accent)]">
          MCP-powered · Guardrails in Code
        </span>
        <h1 className="mt-5 text-4xl font-bold tracking-tight text-white sm:text-5xl">
          Order food safely with <span className="text-[var(--accent)]">Genie</span>.
        </h1>
        <p className="mt-4 text-base text-[var(--text-muted)]">
          Every dish is checked against your diet, allergens, budget, and opening hours in code
          — never just a prompt. Sign in or try one of our seeded demo accounts to start.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link
            href="/login"
            className="rounded-xl bg-[var(--accent)] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[var(--accent-hover)]"
          >
            Log in / Try Demo Account
          </Link>
          <Link
            href="/signup"
            className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-6 py-3 text-sm font-semibold text-white transition hover:border-neutral-500"
          >
            Create Account
          </Link>
        </div>
      </section>
    );
  }

  const awaitingConfirmation =
    fsmState === "awaiting_yes" || fsmState === "awaiting_second_yes";

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_360px]">
      {/* Streaming Chat Panel (G1) */}
      <section
        aria-label="Genie chat"
        className="flex min-h-[70vh] flex-col rounded-2xl border border-[var(--border)] bg-[var(--surface)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
          <div>
            <h1 className="text-sm font-semibold text-white">Genie Ordering Assistant</h1>
            <p className="text-xs text-[var(--text-muted)]">
              State: <span className="font-mono text-[var(--accent)]">{fsmState}</span> ·
              All tool calls run over HTTP <span className="font-mono">/mcp</span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setConversationId(undefined);
              setMessages([]);
              setFsmState(cart?.items.length ? "cart" : "browsing");
              setHasPendingConfirmation(false);
              setAwaitingHighValue(false);
            }}
            className="rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--text-muted)] hover:text-white"
          >
            New chat
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {messages.length === 0 && (
            <div className="py-10 text-center">
              <p className="text-sm font-medium text-white">
                What are you craving in {user.city}?
              </p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Protected by {user.diet.toUpperCase()} diet
                {user.allergens.length > 0
                  ? ` and blocking ${user.allergens.join(", ")}`
                  : ""}
                {user.defaultBudgetRupees !== null
                  ? ` · default budget ₹${user.defaultBudgetRupees}`
                  : ""}
              </p>
              <div className="mx-auto mt-5 flex max-w-xl flex-wrap justify-center gap-2">
                {usuals.map((u) => (
                  <button
                    key={u.restaurantId}
                    type="button"
                    disabled={!u.allSafeNow}
                    onClick={() => void sendMessage(`Show my usual from ${u.restaurantName} (${u.restaurantId}) and preview it`)}
                    className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-200 disabled:opacity-50"
                  >
                    {u.allSafeNow ? `Your usual from ${u.restaurantName}?` : `${u.restaurantName} usual blocked/closed`}
                  </button>
                ))}
                {(contextChips.length > 0 ? contextChips : QUICK_PROMPTS.map((p) => ({ label: p, prompt: p }))).map((chip) => (
                  <button
                    key={chip.prompt}
                    type="button"
                    onClick={() => void sendMessage(chip.prompt)}
                    className="rounded-full border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs text-neutral-200 transition hover:border-[var(--accent)] hover:text-white"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}
            >
              <div
                className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                  m.role === "user"
                    ? "bg-[var(--accent)] text-white"
                    : "border border-[var(--border)] bg-[var(--surface-elevated)] text-neutral-100"
                }`}
              >
                {m.content || (streaming && m.role === "assistant" ? "Thinking…" : "")}
              </div>
              {m.role === "assistant" && m.toolTrace.length > 0 && (
                <div className="w-full max-w-[85%]">
                  <ToolTrace trace={m.toolTrace} />
                </div>
              )}
            </div>
          ))}

          {streaming && liveTrace.length > 0 && (
            <div className="max-w-[85%]">
              <ToolTrace trace={liveTrace} />
            </div>
          )}

          {awaitingConfirmation && !streaming && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              <span className="flex-1">
                {fsmState === "awaiting_second_yes"
                  ? "Final confirmation (2/2) needed to place this order above ₹2,000."
                  : awaitingHighValue
                    ? "High-value order (> ₹2,000). Give confirmation 1 of 2 to continue."
                    : hasPendingConfirmation
                      ? "Preview ready. Confirm to place your order?"
                      : "Acknowledge warning to proceed."}
              </span>
              <button
                type="button"
                onClick={() => void sendMessage("Yes, confirm order.", "confirm")}
                className="rounded-lg bg-[var(--safe)] px-3 py-1.5 font-semibold text-neutral-950"
              >
                {fsmState === "awaiting_second_yes" ? "Place Order (2/2)" : "Yes, Confirm"}
              </button>
              <button
                type="button"
                onClick={() => void sendMessage("Cancel confirmation.", "cancel")}
                className="rounded-lg border border-neutral-600 px-3 py-1.5 text-neutral-200"
              >
                Edit / Cancel
              </button>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
            >
              {errorMsg}
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        <div className="border-t border-[var(--border)] p-3 space-y-2">
          <VoiceControls
            onTranscriptReady={(t) => void sendMessage(t)}
            lastAssistantReply={messages.filter((m) => m.role === "assistant").at(-1)?.content}
          />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input);
            }}
            className="flex gap-2"
          >
            <label htmlFor="genie-input" className="sr-only">
              Message Genie
            </label>
            <input
              id="genie-input"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="e.g. spicy veg under ₹300, or 'kuch teekha 300 ke andar'..."
              disabled={streaming}
              className="flex-1 rounded-xl border border-[var(--border)] bg-[#0f1115] px-4 py-2.5 text-sm text-white placeholder:text-neutral-500 focus:border-[var(--accent)] focus:outline-none disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={streaming || !input.trim()}
              className="rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {streaming ? "…" : "Send"}
            </button>
          </form>
        </div>
      </section>

      {/* Live Cart Panel */}
      <CartPanel
        cart={cart}
        fsmState={fsmState}
        busy={streaming}
        onUpdateQty={handleUpdateQty}
        onClear={handleClearCart}
        onPreview={() => sendMessage("preview my order")}
        onConfirm={() => sendMessage("Yes, confirm order.", "confirm")}
      />
    </div>
  );
}
