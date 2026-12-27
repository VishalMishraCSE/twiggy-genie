"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { CartPanel } from "@/components/CartPanel";
import { ChatCards } from "@/components/ChatCards";
import {
  IconBan,
  IconCheckCircle,
  IconCompass,
  IconLeaf,
  IconPin,
  IconPlus,
  IconSend,
  IconShieldCheck,
  IconSparkles,
  IconUser,
  IconUsers,
  IconUtensils,
  IconZap,
} from "@/components/Icons";
import { SafeMarkdown } from "@/components/SafeMarkdown";
import { ToolTrace } from "@/components/ToolTrace";
import { VoiceControls } from "@/components/VoiceControls";
import { API_BASE_URL, ApiClientError, apiFetch, formatRupees, getCsrfHeader } from "@/lib/api";
import { formatAllergen, formatDiet, formatFsmLabel } from "@/lib/format";
import type { CartView, ChatMessageView, ToolTraceEntry, UiCardPayload } from "@/lib/types";

const NEW_CHAT_FLAG = "twiggy_new_chat_mode";

function extractCards(trace: ToolTraceEntry[]): UiCardPayload[] {
  const cards: UiCardPayload[] = [];
  for (const t of trace) {
    if (t.uiData) cards.push(t.uiData);
  }
  return cards;
}

function getFallbackChips(diet: string) {
  const dietChip =
    diet === "jain"
      ? { label: "Light Jain meal", prompt: "Get me a light Jain meal" }
      : diet === "eggetarian"
        ? { label: "Egg dish under ₹300", prompt: "Find a tasty egg dish under ₹300" }
        : diet === "nonveg"
          ? { label: "Spicy biryani under ₹350", prompt: "Find a spicy biryani under ₹350" }
          : { label: "Quick veg meal under ₹300", prompt: "Find a quick vegetarian meal under ₹300" };
  return [
    { label: "Spicy under ₹300", prompt: "Show spicy options under ₹300" },
    dietChip,
    { label: "Dessert under ₹150", prompt: "Show a safe dessert under ₹150" },
  ];
}

export default function GenieChatPage() {
  const { user, loading: authLoading } = useAuth();
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [input, setInput] = useState("");
  const [voiceStopSignal, setVoiceStopSignal] = useState(0);
  const [cart, setCart] = useState<CartView | null>(null);
  const [fsmState, setFsmState] = useState<string>("browsing");
  const [awaitingHighValue, setAwaitingHighValue] = useState(false);
  const [hasPendingConfirmation, setHasPendingConfirmation] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [liveTrace, setLiveTrace] = useState<ToolTraceEntry[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [contextChips, setContextChips] = useState<Array<{ label: string; prompt: string }>>([]);
  const [usuals, setUsuals] = useState<Array<{ restaurantId: string; restaurantName: string; allSafeNow: boolean }>>([]);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [whyNot, setWhyNot] = useState<{
    dishName: string;
    checks: Array<{ rule: string; passed: boolean; message: string }>;
    disclaimer: string;
  } | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const restoredRef = useRef(false);

  const loadCart = useCallback(async () => {
    if (!user) return null;
    try {
      const data = await apiFetch<CartView>("/api/cart");
      setCart(data);
      return data;
    } catch {
      return null;
    }
  }, [user]);

  useEffect(() => {
    if (!user || restoredRef.current) return;
    restoredRef.current = true;
    void (async () => {
      const loadedCart = await loadCart();
      const skipRestore =
        typeof window !== "undefined" && window.sessionStorage.getItem(NEW_CHAT_FLAG) === "1";

      if (!skipRestore) {
        try {
          const list = await apiFetch<{ conversations: Array<{ id: string }> }>("/api/conversations");
          const latestId = list.conversations[0]?.id;
          if (latestId) {
            const detail = await apiFetch<{
              conversation: {
                id: string;
                fsmState: string;
                hasPendingConfirmation: boolean;
                awaitingHighValue: boolean;
                staleConfirmationNotice?: string | null;
              };
              messages: ChatMessageView[];
            }>(`/api/conversations/${latestId}`);
            setConversationId(detail.conversation.id);
            setMessages(detail.messages ?? []);
            const serverState = detail.conversation.fsmState || "browsing";
            const fallbackState = loadedCart && loadedCart.items.length > 0 ? "cart" : "browsing";
            setFsmState(serverState === "browsing" && loadedCart && loadedCart.items.length > 0 ? "cart" : serverState || fallbackState);
            setHasPendingConfirmation(Boolean(detail.conversation.hasPendingConfirmation));
            setAwaitingHighValue(Boolean(detail.conversation.awaitingHighValue));
            if (detail.conversation.staleConfirmationNotice) {
              setNoticeMsg(detail.conversation.staleConfirmationNotice);
            }
          } else if (loadedCart && loadedCart.items.length > 0) {
            setFsmState("cart");
          }
        } catch {
          if (loadedCart && loadedCart.items.length > 0) setFsmState("cart");
        }
      } else if (loadedCart && loadedCart.items.length > 0) {
        setFsmState("cart");
      }
    })();

    void apiFetch<{ suggestions: Array<{ label: string; prompt: string }> }>("/api/suggestions")
      .then((r) => setContextChips(r.suggestions))
      .catch(() => {});
    void apiFetch<{ usuals: Array<{ restaurantId: string; restaurantName: string; allSafeNow: boolean }> }>("/api/preferences/usuals")
      .then((r) => setUsuals(r.usuals))
      .catch(() => {});
  }, [loadCart, user]);

  useEffect(() => {
    if (!user) restoredRef.current = false;
  }, [user]);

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

    if (typeof window !== "undefined") {
      window.sessionStorage.removeItem(NEW_CHAT_FLAG);
    }
    setErrorMsg(null);
    setNoticeMsg(null);
    setVoiceStopSignal((n) => n + 1);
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
        let errText = `Chat failed (${res.status}).`;
        try {
          const j = (await res.json()) as { error?: { message?: string } };
          if (j.error?.message) errText = j.error.message;
        } catch {
          // keep generic message
        }
        throw new Error(errText);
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
          } else if (evName === "status" && typeof data.message === "string") {
            setNoticeMsg(data.message);
          } else if (evName === "done") {
            receivedTerminal = true;
            setNoticeMsg(null);
            const finalReply = String(data.reply ?? "");
            const finalTrace = (data.toolTrace as ToolTraceEntry[]) ?? collectedTrace;
            setLiveTrace([]);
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
            setLiveTrace([]);
            const errText = String(data.message ?? "Streaming error.");
            setErrorMsg(errText);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId && !m.content.trim()
                  ? { ...m, content: `Unable to finish reply: ${errText}`, toolTrace: collectedTrace }
                  : m,
              ),
            );
          }
        }
      }

      if (!receivedTerminal) {
        let orderNote = "";
        try {
          const ordersRes = await apiFetch<{ orders: Array<{ id: string; status: string; createdAt: string }> }>("/api/orders");
          const latest = ordersRes.orders[0];
          if (latest && Date.now() - new Date(latest.createdAt).getTime() < 2 * 60_000) {
            orderNote = ` Recent order detected: #${latest.id.slice(0, 8)} (${latest.status}) — check Orders before retrying.`;
          }
        } catch {
          // ignore order check error
        }
        const recoveredMsg = `Genie's response stream ended unexpectedly. Your cart and orders have been re-checked.${orderNote}`;
        setErrorMsg(recoveredMsg);
        setLiveTrace([]);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: partialText || recoveredMsg,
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
      setErrorMsg(`${err instanceof Error ? err.message : "Failed to reach Genie."}${orderNote}`);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId && !m.content.trim()
            ? { ...m, content: "Could not reach Genie right now. Please try again or use Browse." }
            : m,
        ),
      );
      await loadCart();
    } finally {
      setStreaming(false);
      setLiveTrace([]);
    }
  };

  const handleCardAdd = async (dishId: string, dishName: string, replaceCart = false) => {
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const updated = await apiFetch<CartView>("/api/cart/items", {
        method: "POST",
        body: JSON.stringify({ dishId, quantity: 1, replaceCart }),
      });
      setCart(updated);
      setHasPendingConfirmation(false);
      setAwaitingHighValue(false);
      setFsmState("cart");
      setNoticeMsg(`Added ${dishName} to your ticket. Preview before confirming.`);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "CART_RESTAURANT_CONFLICT") {
        if (window.confirm(`${err.message}\n\nReplace your current ticket with this restaurant?`)) {
          await handleCardAdd(dishId, dishName, true);
        }
        return;
      }
      setErrorMsg(err instanceof ApiClientError ? err.message : "Could not add dish.");
    }
  };

  const handleWhyDish = async (dishId: string) => {
    try {
      const res = await apiFetch<{
        dishName: string;
        checks: Array<{ rule: string; passed: boolean; message: string }>;
        disclaimer: string;
      }>(`/api/dishes/${dishId}/why-not`);
      setWhyNot(res);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Could not load safety receipt.");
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
      if (updated.items.length > 0) {
        setNoticeMsg("Ticket updated — request a new preview before confirming.");
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Update failed.");
    }
  };

  const handleClearCart = async () => {
    const updated = await apiFetch<CartView>("/api/cart", { method: "DELETE" });
    setCart(updated);
    setHasPendingConfirmation(false);
    setAwaitingHighValue(false);
    setFsmState("browsing");
    setSheetOpen(false);
  };

  if (authLoading) {
    return (
      <div className="mx-auto max-w-3xl py-20 text-center text-sm text-[var(--text-muted)]">
        Loading Twiggy Genie…
      </div>
    );
  }

  if (!user) {
    return (
      <section className="hero-wave-bg relative mx-auto my-8 max-w-3xl overflow-hidden rounded-3xl border border-[var(--border-strong)] px-6 py-16 text-center shadow-[var(--shadow-card)] sm:px-12">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--plum-text)]/40 bg-[var(--plum-soft)] px-3.5 py-1 text-xs font-semibold text-[var(--plum-text)]">
          <IconShieldCheck className="h-3.5 w-3.5" />
          Guardrails in Code · Live Order Ticket
        </span>
        <h1 className="mt-5 font-display text-4xl font-bold tracking-tight text-[var(--text)] sm:text-5xl">
          Safe Indian food ordering,{" "}
          <span className="text-[var(--plum-text)]">by conversation</span>.
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-[var(--text-muted)]">
          Every dish is verified against your diet, allergens, budget, and opening hours in code
          — never just a prompt. Sign in or try a seeded demo account to start.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link
            href="/login"
            className="btn-plum rounded-xl px-6 py-3 text-sm font-semibold text-white transition"
          >
            Log in / Try Demo Account
          </Link>
          <Link
            href="/signup"
            className="rounded-xl border border-[var(--border-strong)] bg-[var(--surface)]/80 px-6 py-3 text-sm font-semibold text-[var(--text)] transition hover:border-[var(--plum-text)]"
          >
            Create Account
          </Link>
        </div>
      </section>
    );
  }

  const awaitingConfirmation =
    fsmState === "awaiting_yes" || fsmState === "awaiting_second_yes";
  const itemCount = cart?.items.reduce((s, i) => s + i.quantity, 0) ?? 0;
  const lastActiveId = messages.at(-1)?.id;
  const activeAssistantHasTrace = Boolean(
    messages.at(-1)?.role === "assistant" && (messages.at(-1)?.toolTrace.length ?? 0) > 0,
  );
  const chips = contextChips.length > 0 ? contextChips : getFallbackChips(user.diet);

  return (
    <div className="pb-16 lg:pb-0">
      <div className="grid grid-cols-1 gap-4 lg:h-[calc(100dvh-5rem)] lg:grid-cols-[minmax(0,1fr)_370px] xl:grid-cols-[minmax(0,1fr)_390px]">
        {/* Main Genie Chat Column — bounded to browser viewport height so header & input stay visible */}
        <section
          aria-label="Genie chat"
          className="flex h-[calc(100dvh-11rem)] min-h-[460px] w-full min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)]/95 shadow-[var(--shadow-card)] lg:h-full lg:min-h-0"
        >
          {/* Glowing Silk Wave Hero Header */}
          <div className="hero-wave-bg relative flex shrink-0 flex-wrap items-center justify-between gap-2.5 overflow-hidden border-b border-[var(--border)] px-4 py-3 sm:px-5">
            {/* Decorative translucent violet wave SVG (aria-hidden) */}
            <svg
              aria-hidden="true"
              viewBox="0 0 600 140"
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-y-0 right-0 h-full w-3/4 opacity-45"
            >
              <defs>
                <linearGradient id="genieWave" x1="0" y1="0" x2="1" y2="0.4">
                  <stop offset="0%" stopColor="#f97316" stopOpacity="0" />
                  <stop offset="45%" stopColor="#fb923c" stopOpacity="0.42" />
                  <stop offset="100%" stopColor="#c2410c" stopOpacity="0.08" />
                </linearGradient>
              </defs>
              <path d="M0,120 C140,35 280,130 430,45 C500,8 555,22 600,10 L600,140 L0,140 Z" fill="url(#genieWave)" />
              <path d="M40,90 C190,10 310,120 490,30 C540,8 575,18 600,12" fill="none" stroke="#fdba74" strokeWidth="1.5" strokeOpacity="0.45" />
              <path d="M110,130 C250,40 370,110 530,22" fill="none" stroke="#f97316" strokeWidth="1.2" strokeOpacity="0.35" />
            </svg>

            <div className="relative z-10 flex min-w-0 items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#fb923c]/45 bg-gradient-to-br from-[#ea580c] to-[#9a3412] text-white shadow-[0_0_24px_-4px_rgba(249,115,22,0.75)]">
                <IconSparkles className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <h1 className="font-display text-lg font-bold tracking-tight text-[var(--text)] sm:text-xl">
                  Genie Ordering Assistant
                </h1>
                <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--text-muted)]">
                  <span className="inline-flex items-center gap-1">
                    <IconPin className="h-3.5 w-3.5 text-[var(--plum-text)]" />
                    {user.city}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-[var(--leaf-text)]">
                    <IconLeaf className="h-3.5 w-3.5" />
                    {formatDiet(user.diet)}
                  </span>
                  {user.allergens.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <IconBan className="h-3.5 w-3.5 text-[var(--chilli-text)]" />
                        No {user.allergens.map(formatAllergen).join(", ")}
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <IconCheckCircle className="h-3.5 w-3.5 text-[var(--plum-text)]" />
                    {formatFsmLabel(fsmState)}
                  </span>
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                if (typeof window !== "undefined") {
                  window.sessionStorage.setItem(NEW_CHAT_FLAG, "1");
                }
                setConversationId(undefined);
                setMessages([]);
                setNoticeMsg(null);
                setErrorMsg(null);
                setFsmState(cart?.items.length ? "cart" : "browsing");
                setHasPendingConfirmation(false);
                setAwaitingHighValue(false);
              }}
              className="relative z-10 inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface)]/75 px-4 py-2 text-xs font-semibold text-[var(--text)] backdrop-blur-md transition hover:border-[var(--plum-text)]"
            >
              <IconPlus className="h-3.5 w-3.5" />
              <span>New chat</span>
            </button>
          </div>

          {/* Message Feed */}
          <div className="flex min-h-0 flex-1 flex-col space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
            {messages.length === 0 && (
              <div className="my-auto py-4 text-center">
                <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-[var(--plum-text)]/35 bg-[var(--plum-soft)] text-[var(--plum-text)] shadow-[var(--shadow-glow)]">
                  <IconSparkles className="h-7 w-7" />
                </span>
                <p className="mt-4 font-display text-2xl font-bold text-[var(--text)]">
                  What are you craving in {user.city}?
                </p>
                <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                  Filtered automatically for {formatDiet(user.diet)}
                  {user.allergens.length > 0
                    ? ` and blocking ${user.allergens.map(formatAllergen).join(", ")}`
                    : ""}
                  {user.defaultBudgetRupees !== null
                    ? ` · default budget ${formatRupees(Math.round(user.defaultBudgetRupees * 100))}`
                    : ""}
                </p>
                <div className="mx-auto mt-6 flex max-w-xl flex-wrap justify-center gap-2">
                  {usuals.map((u) => (
                    <button
                      key={u.restaurantId}
                      type="button"
                      disabled={!u.allSafeNow}
                      onClick={() => void sendMessage(`Show my usual from ${u.restaurantName} and preview it`)}
                      className="rounded-full border border-[var(--leaf)]/45 bg-[var(--leaf-soft)] px-4 py-2 text-xs font-semibold text-[var(--leaf-text)] transition hover:brightness-110 disabled:opacity-50"
                    >
                      {u.allSafeNow ? `Your usual from ${u.restaurantName}?` : `${u.restaurantName} unavailable`}
                    </button>
                  ))}
                  {chips.map((chip) => (
                    <button
                      key={chip.prompt}
                      type="button"
                      onClick={() => void sendMessage(chip.prompt)}
                      className="rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)]/80 px-4 py-2 text-xs font-medium text-[var(--text)] transition hover:border-[var(--plum-text)] hover:bg-[var(--plum-soft)]"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => {
              const isActiveAssistant = streaming && m.id === lastActiveId && m.role === "assistant";
              const cards = m.role === "assistant" ? extractCards(m.toolTrace) : [];
              return (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}
                >
                  {m.role === "user" ? (
                    <div className="flex max-w-[90%] items-center gap-2.5 sm:max-w-[78%]">
                      <div className="btn-plum rounded-2xl rounded-br-md px-4 py-2.5 text-sm leading-relaxed text-white">
                        {m.content}
                      </div>
                      <span
                        aria-hidden="true"
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--text-muted)]"
                      >
                        <IconUser className="h-4 w-4" />
                      </span>
                    </div>
                  ) : (
                    <div className="w-full">
                      <div className="flex items-start gap-3">
                        <span
                          aria-hidden="true"
                          className="btn-plum mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl font-display text-sm font-bold text-white"
                        >
                          T
                        </span>
                        <div className="min-w-0 flex-1 rounded-2xl rounded-tl-md border border-[var(--border-strong)] bg-[var(--surface-elevated)]/85 px-4 py-3 text-[var(--text)] shadow-[var(--shadow-card)]">
                          {m.content ? (
                            <SafeMarkdown content={m.content} isStreaming={isActiveAssistant} />
                          ) : isActiveAssistant ? (
                            <p className="text-sm text-[var(--text-muted)]">Checking safe options…</p>
                          ) : null}
                        </div>
                      </div>

                      <div className="mt-0.5 sm:pl-12">
                        {cards.length > 0 && (
                          <ChatCards
                            cards={cards}
                            busy={streaming}
                            onAddDish={(dishId, name) => handleCardAdd(dishId, name)}
                            onWhyDish={handleWhyDish}
                            onExploreRestaurant={(name) => void sendMessage(`Show the safe menu from ${name}`)}
                          />
                        )}

                        {m.toolTrace.length > 0 && <ToolTrace trace={m.toolTrace} />}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {streaming && liveTrace.length > 0 && !activeAssistantHasTrace && (
              <div className="sm:pl-12">
                <ToolTrace trace={liveTrace} />
              </div>
            )}

            {awaitingConfirmation && !streaming && (
              <div
                role="status"
                className={`flex flex-wrap items-center gap-3 rounded-2xl border p-3.5 text-xs sm:ml-12 ${
                  awaitingHighValue || fsmState === "awaiting_second_yes"
                    ? "border-[var(--turmeric)]/60 bg-[var(--turmeric-soft)] text-[var(--turmeric-text)]"
                    : "border-[var(--leaf)]/45 bg-[var(--leaf-soft)] text-[var(--text)]"
                }`}
              >
                <span className="flex-1 font-medium">
                  {fsmState === "awaiting_second_yes"
                    ? "Final confirmation (2/2) needed to place this order above ₹2,000."
                    : awaitingHighValue
                      ? "Above ₹2,000: please give confirmation 1 of 2 to continue."
                      : hasPendingConfirmation
                        ? "Preview ready. Confirm to place your order?"
                        : "Acknowledge the warning above to get a fresh preview."}
                </span>
                <button
                  type="button"
                  onClick={() => void sendMessage("Yes, confirm order.", "confirm")}
                  className="rounded-xl bg-[var(--leaf)] px-4 py-1.5 font-semibold text-white hover:brightness-105"
                >
                  {fsmState === "awaiting_second_yes"
                    ? "Place Order (2/2)"
                    : awaitingHighValue
                      ? "Confirm (1/2)"
                      : "Yes, Confirm"}
                </button>
                <button
                  type="button"
                  onClick={() => void sendMessage("Cancel confirmation.", "cancel")}
                  className="rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 font-medium text-[var(--text)]"
                >
                  Edit / Cancel
                </button>
              </div>
            )}

            {noticeMsg && (
              <div
                role="status"
                className="rounded-xl border border-[var(--plum-text)]/40 bg-[var(--plum-soft)] px-3.5 py-2 text-xs font-medium text-[var(--plum-text)] sm:ml-12"
              >
                {noticeMsg}
              </div>
            )}

            {errorMsg && (
              <div
                role="alert"
                className="rounded-xl border border-[var(--chilli)]/45 bg-[var(--chilli-soft)] px-3.5 py-2 text-xs font-medium text-[var(--chilli-text)] sm:ml-12"
              >
                {errorMsg}
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {/* Sleek Dark Glass Input Bar — always visible at bottom of viewport */}
          <div className="shrink-0 space-y-2 border-t border-[var(--border)] bg-[var(--surface)]/95 px-3 py-2.5 sm:px-5 sm:py-3">
            <VoiceControls
              currentInput={input}
              stopSignal={voiceStopSignal}
              onLiveTranscript={(text) => setInput(text)}
              onTranscriptReady={(t) => void sendMessage(t)}
              lastAssistantReply={messages.filter((m) => m.role === "assistant").at(-1)?.content}
            />
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage(input);
              }}
              className="flex items-center gap-2 rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-input)] p-1.5 focus-within:border-[var(--plum-text)]"
            >
              <label htmlFor="genie-input" className="sr-only">
                Message Genie
              </label>
              <input
                id="genie-input"
                name="message"
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask Genie (spicy, veg, under ₹300)"
                disabled={streaming}
                className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:opacity-60"
              />
              <button
                type="submit"
                aria-label="Send message"
                disabled={streaming || !input.trim()}
                className="btn-plum inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-4 text-sm font-semibold text-white transition disabled:opacity-45"
              >
                <IconSend className="h-4 w-4" />
                <span className="hidden sm:inline">{streaming ? "…" : "Send"}</span>
              </button>
            </form>
          </div>
        </section>

        {/* Desktop Fixed Right Column: Live Order Ticket + Quick Actions fit inside viewport */}
        <div className="hidden lg:flex lg:h-full lg:min-h-0 lg:flex-col lg:gap-3 lg:overflow-hidden">
          <div className="flex min-h-0 flex-1 flex-col">
            <CartPanel
              cart={cart}
              fsmState={fsmState}
              hasPendingConfirmation={hasPendingConfirmation}
              awaitingHighValue={awaitingHighValue}
              busy={streaming}
              onUpdateQty={handleUpdateQty}
              onClear={handleClearCart}
              onPreview={() => sendMessage("preview my order")}
              onConfirm={() => sendMessage("Yes, confirm order.", "confirm")}
            />
          </div>

          {itemCount === 0 && (
            <section
              aria-label="Quick actions"
              className="shrink-0 rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-card)]/90 p-2.5 shadow-[var(--shadow-card)]"
            >
              <div className="flex items-center gap-1.5 font-display text-xs font-bold text-[var(--text)]">
                <IconZap className="h-3.5 w-3.5 text-[var(--plum-text)]" />
                <span>Quick Actions</span>
              </div>
              <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                <Link
                  href="/browse"
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]/70 p-2 transition hover:border-[var(--plum-text)]"
                >
                  <IconUtensils className="h-3.5 w-3.5 text-[var(--plum-text)]" />
                  <p className="mt-0.5 text-xs font-bold text-[var(--text)]">Browse Menus</p>
                  <p className="text-[10px] text-[var(--text-muted)]">Find dishes near you</p>
                </Link>
                <Link
                  href="/solver"
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]/70 p-2 transition hover:border-[var(--plum-text)]"
                >
                  <IconCompass className="h-3.5 w-3.5 text-[var(--plum-text)]" />
                  <p className="mt-0.5 text-xs font-bold text-[var(--text)]">Meal Solver</p>
                  <p className="text-[10px] text-[var(--text-muted)]">Multi-diner &amp; budget</p>
                </Link>
                <Link
                  href="/group"
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]/70 p-2 transition hover:border-[var(--plum-text)]"
                >
                  <IconUsers className="h-3.5 w-3.5 text-[var(--plum-text)]" />
                  <p className="mt-0.5 text-xs font-bold text-[var(--text)]">Group Order</p>
                  <p className="text-[10px] text-[var(--text-muted)]">Exact paise split</p>
                </Link>
                <Link
                  href="/profile"
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]/70 p-2 transition hover:border-[var(--plum-text)]"
                >
                  <IconUser className="h-3.5 w-3.5 text-[var(--plum-text)]" />
                  <p className="mt-0.5 text-xs font-bold text-[var(--text)]">Update Profile</p>
                  <p className="text-[10px] text-[var(--text-muted)]">Diet &amp; allergens</p>
                </Link>
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Mobile Sticky Bottom Cart Bar */}
      <div className="fixed right-0 bottom-0 left-0 z-30 border-t border-[var(--border-strong)] bg-[var(--bg)]/95 px-4 py-2.5 backdrop-blur-xl lg:hidden">
        <button
          type="button"
          onClick={() => setSheetOpen(true)}
          className="btn-plum flex w-full items-center justify-between rounded-xl px-4 py-2.5 text-sm font-semibold text-white"
        >
          <span>
            Order Ticket · {itemCount} item{itemCount === 1 ? "" : "s"}
          </span>
          <span className="tabular-nums">
            {cart ? formatRupees(cart.pricing.totalPaise) : "₹0"}
          </span>
        </button>
      </div>

      {/* Mobile Bottom Sheet Order Ticket */}
      {sheetOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Order ticket drawer"
          className="fixed inset-0 z-50 flex items-end bg-black/60 backdrop-blur-sm lg:hidden"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSheetOpen(false);
          }}
        >
          <div className="max-h-[85vh] w-full overflow-y-auto rounded-t-3xl bg-[var(--surface-ticket)] p-1">
            <CartPanel
              cart={cart}
              fsmState={fsmState}
              hasPendingConfirmation={hasPendingConfirmation}
              awaitingHighValue={awaitingHighValue}
              busy={streaming}
              onUpdateQty={handleUpdateQty}
              onClear={handleClearCart}
              onPreview={async () => {
                setSheetOpen(false);
                await sendMessage("preview my order");
              }}
              onConfirm={async () => {
                setSheetOpen(false);
                await sendMessage("Yes, confirm order.", "confirm");
              }}
              onCloseSheet={() => setSheetOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Safety Receipt Modal */}
      {whyNot && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Safety receipt details"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-5 text-xs shadow-[var(--shadow-ticket)]">
            <div className="flex items-start justify-between gap-2">
              <h2 className="font-display text-base font-bold text-[var(--text)]">
                Diet &amp; Allergen Receipt: {whyNot.dishName}
              </h2>
              <button
                type="button"
                aria-label="Close safety receipt"
                onClick={() => setWhyNot(null)}
                className="rounded px-2 py-0.5 text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                ✕
              </button>
            </div>
            <ul className="mt-3 space-y-2">
              {whyNot.checks.map((c) => (
                <li
                  key={c.rule}
                  className="flex items-start gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-card)] p-2.5"
                >
                  <span
                    className={`font-bold ${c.passed ? "text-[var(--leaf-text)]" : "text-[var(--chilli-text)]"}`}
                  >
                    {c.passed ? "✓" : "✕"}
                  </span>
                  <span>
                    <strong className="uppercase text-[var(--text)]">{c.rule}:</strong>{" "}
                    <span className="text-[var(--text-muted)]">{c.message}</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[11px] leading-snug text-[var(--text-muted)]">
              {whyNot.disclaimer}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
