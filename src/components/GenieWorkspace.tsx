"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import {
  Send,
  Sparkles,
  LogOut,
  UtensilsCrossed,
  ShieldCheck,
  Radio,
  CheckCircle2,
  AlertTriangle,
  History,
  MessageSquarePlus,
  Loader2,
  Terminal,
  XCircle,
  SlidersHorizontal,
} from "lucide-react";
import type {
  CartView,
  LiveStatusFeedItem,
  OrderView,
  PreferenceSummary,
  UserProfile,
} from "@/types/app";
import { CartAndOrdersSidebar } from "./CartAndOrdersSidebar";
import { ChatMarkdown } from "./ChatMarkdown";
import { ProfileMcpModal } from "./ProfileMcpModal";
import { ToolCallTrace, type ToolInvocationItem } from "./ToolCallTrace";

interface GenieWorkspaceProps {
  user: UserProfile;
  mcpToken: string;
  onUserChange: (user: UserProfile) => void;
  onTokenChange: (token: string) => void;
  onLogout: () => Promise<void>;
}

const SAMPLE_PROMPTS = [
  "Order something spicy under ₹300 that arrives in 30 minutes",
  "Something nice",
  "Order 10 paneer biryanis for the office",
  "Kuch veg aur tasty mangwa de 350 ke andar",
];

export function GenieWorkspace({
  user,
  mcpToken,
  onUserChange,
  onTokenChange,
  onLogout,
}: GenieWorkspaceProps) {
  const [cart, setCart] = useState<CartView | null>(null);
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [activeOrder, setActiveOrder] = useState<OrderView | null>(null);
  const [preferences, setPreferences] = useState<PreferenceSummary | null>(null);
  const [modalTab, setModalTab] = useState<"profile" | "mcp" | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [liveFeed, setLiveFeed] = useState<LiveStatusFeedItem[]>([]);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const messageCountRef = useRef<number>(0);

  const pushLiveFeedEvent = useCallback(
    (item: Omit<LiveStatusFeedItem, "id" | "timestamp" | "afterMessageIndex">) => {
      setLiveFeed((prev) => {
        const exists = prev.some(
          (f) => f.orderId === item.orderId && f.status === item.status
        );
        if (exists) return prev;
        // Group all updates for the same orderId right below the message where that order started
        const existingForOrder = prev.find((f) => f.orderId === item.orderId);
        const anchorIdx = existingForOrder
          ? existingForOrder.afterMessageIndex
          : Math.max(0, messageCountRef.current - 1);
        return [
          ...prev,
          {
            ...item,
            id: `${item.orderId}-${item.status}-${Date.now()}`,
            afterMessageIndex: anchorIdx,
            timestamp: new Date().toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            }),
          },
        ];
      });
    },
    []
  );

  const refreshCart = useCallback(async () => {
    const res = await fetch("/api/cart", { cache: "no-store" });
    if (res.ok) setCart(await res.json());
  }, []);

  const refreshOrders = useCallback(async () => {
    const res = await fetch("/api/orders", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      const list: OrderView[] = data.orders ?? [];
      setOrders(list);
      const ongoing = list.find(
        (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED"
      );
      if (ongoing) {
        setActiveOrder(ongoing);
      } else if (list.length > 0) {
        setActiveOrder((prev) =>
          prev ? list.find((o) => o.order_id === prev.order_id) ?? list[0] : list[0]
        );
      }
    }
  }, []);

  const refreshPreferences = useCallback(async () => {
    const res = await fetch("/api/preferences", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setPreferences(data.preferences ?? null);
    }
  }, []);

  useEffect(() => {
    refreshCart();
    refreshOrders();
    refreshPreferences();
  }, [refreshCart, refreshOrders, refreshPreferences, user.id]);

  // Subscribe to SSE live order updates and push transitions into the chat timeline (G3)
  useEffect(() => {
    if (
      !activeOrder ||
      activeOrder.status === "DELIVERED" ||
      activeOrder.status === "CANCELLED"
    ) {
      setSseConnected(false);
      return;
    }

    const orderId = activeOrder.order_id;
    const es = new EventSource(`/api/orders/${orderId}/stream`);
    setSseConnected(true);

    const handleStatus = (event: MessageEvent) => {
      try {
        const snapshot: OrderView = JSON.parse(event.data);
        setActiveOrder(snapshot);
        setOrders((prev) =>
          prev.map((o) =>
            o.order_id === snapshot.order_id ? { ...o, ...snapshot } : o
          )
        );
        pushLiveFeedEvent({
          orderId: snapshot.order_id,
          restaurantName: snapshot.restaurant.name,
          status: snapshot.status,
          statusLabel: snapshot.status_label,
          etaRemainingMinutes:
            snapshot.eta_remaining_minutes ?? snapshot.eta_minutes,
        });
      } catch {
        // ignore malformed SSE chunk
      }
    };

    es.addEventListener("status", handleStatus);
    es.addEventListener("complete", (event: MessageEvent) => {
      handleStatus(event);
      setSseConnected(false);
      es.close();
      refreshOrders();
      refreshPreferences();
    });
    es.onerror = () => {
      setSseConnected(false);
    };

    return () => {
      es.close();
      setSseConnected(false);
    };
  }, [
    activeOrder?.order_id,
    activeOrder?.status,
    pushLiveFeedEvent,
    refreshOrders,
    refreshPreferences,
  ]);

  const {
    messages,
    input,
    handleInputChange,
    handleSubmit,
    append,
    status,
    error,
    setMessages,
  } = useChat({
    api: "/api/chat",
    onFinish: async (msg) => {
      await Promise.all([refreshCart(), refreshOrders()]);
      // If Genie cancelled an order via MCP tool, also push a cancelled card into chat feed
      const parts = (msg.parts ?? []) as Array<{
        type: string;
        toolInvocation?: ToolInvocationItem;
      }>;
      for (const p of parts) {
        if (
          p.type === "tool-invocation" &&
          p.toolInvocation?.toolName === "cancel_order" &&
          p.toolInvocation.state === "result" &&
          p.toolInvocation.result &&
          typeof p.toolInvocation.result === "object" &&
          (p.toolInvocation.result as Record<string, unknown>).status === "CANCELLED"
        ) {
          const r = p.toolInvocation.result as Record<string, unknown>;
          pushLiveFeedEvent({
            orderId: String(r.order_id ?? ""),
            restaurantName: activeOrder?.restaurant.name ?? "Your Order",
            status: "CANCELLED",
            statusLabel: "Order Cancelled",
            etaRemainingMinutes: 0,
          });
        }
      }
    },
  });

  const isBusy = status === "submitted" || status === "streaming";
  messageCountRef.current = messages.length;

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, liveFeed]);

  // Detect if the latest assistant message includes an unplaced preview_order so we can show a 1-click Confirm bar
  const pendingPreview = useMemo(() => {
    const lastMsg = messages[messages.length - 1];
    if (!lastMsg || lastMsg.role !== "assistant" || isBusy) return null;

    let preview: Record<string, unknown> | null = null;
    let placedAfter = false;

    const parts = (lastMsg.parts ?? []) as Array<{
      type: string;
      toolInvocation?: ToolInvocationItem;
    }>;

    for (const part of parts) {
      if (part.type === "tool-invocation" && part.toolInvocation?.state === "result") {
        const inv = part.toolInvocation;
        if (
          inv.toolName === "preview_order" &&
          inv.result &&
          typeof inv.result === "object" &&
          "confirmation_id" in (inv.result as Record<string, unknown>)
        ) {
          preview = inv.result as Record<string, unknown>;
          placedAfter = false;
        }
        if (
          inv.toolName === "place_order" &&
          inv.result &&
          typeof inv.result === "object" &&
          "order_id" in (inv.result as Record<string, unknown>)
        ) {
          placedAfter = true;
        }
      }
    }

    return preview && !placedAfter ? preview : null;
  }, [messages, isBusy]);

  const sendPrompt = (text: string) => {
    if (!text.trim() || isBusy) return;
    append({ role: "user", content: text });
  };

  async function handleCartQtyUpdate(dishId: string, qty: number) {
    await fetch("/api/cart", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dish_id: dishId, quantity: qty }),
    });
    await refreshCart();
  }

  async function handleClearCart() {
    await fetch("/api/cart", { method: "DELETE" });
    await refreshCart();
  }

  async function handleCancelOrder(orderId: string) {
    const targetOrder =
      orders.find((o) => o.order_id === orderId) ?? activeOrder;
    const res = await fetch(`/api/orders/${orderId}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Cancelled from Twiggy UI" }),
    });
    if (res.ok) {
      pushLiveFeedEvent({
        orderId,
        restaurantName: targetOrder?.restaurant.name ?? "Your Order",
        status: "CANCELLED",
        statusLabel: "Order Cancelled",
        etaRemainingMinutes: 0,
      });
    }
    await refreshOrders();
  }

  return (
    <div className="h-screen flex flex-col bg-[#F5EFE6] overflow-hidden">
      {/* Top Warm Anchor Header */}
      <header className="h-15 bg-[#FFFDF9] border-b border-stone-300/80 px-4 flex items-center justify-between shrink-0 z-10 shadow-2xs">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-orange-500 to-orange-600 text-white flex items-center justify-center shadow-sm shadow-orange-600/20">
            <UtensilsCrossed className="w-4 h-4" />
          </div>
          <div>
            <div className="font-bold text-sm text-stone-950 leading-none">
              Twiggy Genie
            </div>
            <div className="text-[11px] text-stone-500 mt-0.5 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
              MCP-Powered · Code Guardrails Active
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Clicking the Profile Pill opens Safety Profile tab directly */}
          <button
            type="button"
            onClick={() => setModalTab("profile")}
            title="Edit Safety Profile (city, diet, allergens, budget)"
            className="hidden md:inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-orange-50 hover:bg-orange-100 border border-orange-300/80 text-xs transition"
          >
            <SlidersHorizontal className="w-3 h-3 text-orange-700" />
            <span className="font-semibold text-stone-900">{user.city}</span>
            <span className="text-stone-300">|</span>
            <span className="uppercase font-bold text-emerald-800 text-[10px]">
              {user.diet}
            </span>
            {user.allergens.length > 0 && (
              <>
                <span className="text-stone-300">|</span>
                <span className="text-red-700 font-semibold">
                  No {user.allergens.join(", ")}
                </span>
              </>
            )}
            <span className="text-stone-300">|</span>
            <span className="text-stone-700 font-medium">₹{user.budget}</span>
          </button>

          {/* Distinct MCP Connect Button -> opens External MCP Client tab directly */}
          <button
            type="button"
            onClick={() => setModalTab("mcp")}
            className="px-3 py-1.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-stone-50 text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs transition"
          >
            <Terminal className="w-3.5 h-3.5 text-orange-400" />
            <span className="hidden sm:inline">MCP Connect</span>
          </button>

          {/* Clear, explicit New Chat button */}
          <button
            type="button"
            onClick={() => {
              setMessages([]);
              setLiveFeed([]);
            }}
            className="px-3 py-1.5 rounded-xl bg-white hover:bg-orange-50 border border-stone-300 hover:border-orange-300 text-stone-800 text-xs font-semibold inline-flex items-center gap-1.5 transition"
            title="Start a fresh conversation"
          >
            <MessageSquarePlus className="w-3.5 h-3.5 text-orange-600" />
            <span className="hidden sm:inline">New Chat</span>
          </button>

          <button
            type="button"
            onClick={onLogout}
            className="p-2 rounded-xl bg-white border border-stone-300 hover:bg-red-50 hover:text-red-700 hover:border-red-300 text-stone-600 transition"
            title="Sign out"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* Left/Center Streaming Chat Column */}
        <section className="flex-1 flex flex-col min-w-0 min-h-0">
          <div className="flex-1 overflow-y-auto px-4 py-6">
            <div className="max-w-3xl mx-auto space-y-5">
              {/* Empty Welcome State */}
              {messages.length === 0 && (
                <div className="bg-[#FFFDF9] rounded-3xl border border-stone-200/90 p-6 shadow-sm space-y-5">
                  <div className="flex items-start gap-3.5">
                    <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-orange-500 to-amber-500 text-white flex items-center justify-center shrink-0 shadow-md shadow-orange-600/20">
                      <Sparkles className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-lg font-bold text-stone-950">
                        Hey {user.name.split(" ")[0]}! What are you craving in{" "}
                        {user.city}?
                      </h2>
                      <p className="text-xs text-stone-600 mt-1 leading-relaxed">
                        I order using the exact same{" "}
                        <code className="px-1.5 py-0.5 rounded bg-orange-50 border border-orange-200 text-orange-800 font-mono text-[11px]">
                          /mcp
                        </code>{" "}
                        tools external AI assistants use — every allergen, diet,
                        ETA, and order confirmation is verified in code.
                      </p>
                    </div>
                  </div>

                  {/* Preference Memory Card (G2) */}
                  {preferences && preferences.favorite_dishes.length > 0 && (
                    <div className="p-4 rounded-2xl bg-gradient-to-r from-amber-100/80 to-orange-50 border border-amber-300/80 flex items-center justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        <History className="w-4 h-4 text-amber-800 shrink-0 mt-0.5" />
                        <div className="text-xs">
                          <div className="font-bold text-amber-950">
                            Want your usual?
                          </div>
                          <div className="text-amber-900 mt-0.5">
                            {preferences.favorite_dishes[0].dishName} from{" "}
                            <strong>
                              {preferences.favorite_dishes[0].restaurantName}
                            </strong>{" "}
                            (₹{preferences.favorite_dishes[0].price})
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          sendPrompt(
                            `Order my usual: ${preferences.favorite_dishes[0].dishName} from ${preferences.favorite_dishes[0].restaurantName}`
                          )
                        }
                        className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shrink-0 shadow-2xs transition"
                      >
                        Reorder Usual
                      </button>
                    </div>
                  )}

                  {/* Quick Prompt Chips */}
                  <div className="space-y-2.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
                      Try asking Genie
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {SAMPLE_PROMPTS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => sendPrompt(p)}
                          className="text-left px-3.5 py-2 rounded-2xl bg-[#F5EFE6] hover:bg-orange-100/80 border border-stone-300/80 hover:border-orange-400 text-xs font-medium text-stone-800 transition"
                        >
                          “{p}”
                        </button>
                      ))}
                      {user.allergens.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            sendPrompt(
                              user.allergens.includes("shellfish")
                                ? "I want prawn curry"
                                : user.allergens.includes("egg")
                                  ? "Egg fried rice please"
                                  : `Find me something with ${user.allergens[0]}`
                            )
                          }
                          className="text-left px-3.5 py-2 rounded-2xl bg-red-50 hover:bg-red-100 border border-red-300 text-xs font-semibold text-red-800 transition"
                        >
                          Test Allergen Guardrail ({user.allergens[0]})
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Messages Stream (with chronological Live Order SSE cards anchored inline) */}
              {messages.map((m, msgIdx) => {
                const isUser = m.role === "user";
                const parts = (m.parts ?? []) as Array<{
                  type: string;
                  text?: string;
                  toolInvocation?: ToolInvocationItem;
                }>;
                const anchoredUpdates = liveFeed.filter(
                  (item) => item.afterMessageIndex === msgIdx
                );

                return (
                  <div key={m.id} className="space-y-3">
                    <div
                      className={`flex ${isUser ? "justify-end" : "justify-start"}`}
                    >
                      <div
                        className={`max-w-[88%] space-y-2 ${
                          isUser ? "items-end" : "items-start"
                        }`}
                      >
                        {isUser ? (
                          <div className="px-4 py-2.5 rounded-2xl rounded-tr-sm bg-stone-900 text-stone-50 text-sm leading-relaxed shadow-sm">
                            {m.content}
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {parts.length > 0 ? (
                              parts.map((part, idx) => {
                                if (
                                  part.type === "tool-invocation" &&
                                  part.toolInvocation
                                ) {
                                  return (
                                    <ToolCallTrace
                                      key={part.toolInvocation.toolCallId || idx}
                                      invocation={part.toolInvocation}
                                    />
                                  );
                                }
                                if (part.type === "text" && part.text?.trim()) {
                                  return (
                                    <div
                                      key={idx}
                                      className="px-4 py-3.5 rounded-2xl rounded-tl-sm bg-white border border-stone-200/90 shadow-xs"
                                    >
                                      <ChatMarkdown content={part.text} />
                                    </div>
                                  );
                                }
                                return null;
                              })
                            ) : m.content ? (
                              <div className="px-4 py-3.5 rounded-2xl rounded-tl-sm bg-white border border-stone-200/90 shadow-xs">
                                <ChatMarkdown content={m.content} />
                              </div>
                            ) : null}
                          </div>
                        )}
                      </div>
                    </div>

                    {anchoredUpdates.map((item) => {
                      const isCancelled = item.status === "CANCELLED";
                      return (
                        <div
                          key={item.id}
                          className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 text-xs shadow-2xs ${
                            isCancelled
                              ? "bg-red-50 border-red-300 text-red-900"
                              : "bg-emerald-50 border-emerald-300 text-emerald-950"
                          }`}
                        >
                          <div className="flex items-center gap-2.5">
                            {isCancelled ? (
                              <XCircle className="w-4 h-4 text-red-600 shrink-0" />
                            ) : (
                              <Radio className="w-4 h-4 text-emerald-600 shrink-0" />
                            )}
                            <div>
                              <span className="font-bold">
                                Live Update ({item.orderId}):
                              </span>{" "}
                              <span>
                                {item.statusLabel} — {item.restaurantName}
                              </span>
                              {item.status !== "DELIVERED" &&
                                item.status !== "CANCELLED" && (
                                  <span className="text-emerald-700 font-medium">
                                    {" "}
                                    (~{item.etaRemainingMinutes} min left)
                                  </span>
                                )}
                            </div>
                          </div>
                          <span
                            className={`text-[10px] font-mono shrink-0 ${
                              isCancelled ? "text-red-700" : "text-emerald-700"
                            }`}
                          >
                            {item.timestamp}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                );
              })}

              {/* Any SSE updates arriving while chat has 0 messages */}
              {messages.length === 0 &&
                liveFeed.map((item) => {
                  const isCancelled = item.status === "CANCELLED";
                  return (
                    <div
                      key={item.id}
                      className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 text-xs shadow-2xs ${
                        isCancelled
                          ? "bg-red-50 border-red-300 text-red-900"
                          : "bg-emerald-50 border-emerald-300 text-emerald-950"
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        {isCancelled ? (
                          <XCircle className="w-4 h-4 text-red-600 shrink-0" />
                        ) : (
                          <Radio className="w-4 h-4 text-emerald-600 shrink-0" />
                        )}
                        <div>
                          <span className="font-bold">
                            Live Update ({item.orderId}):
                          </span>{" "}
                          <span>
                            {item.statusLabel} — {item.restaurantName}
                          </span>
                        </div>
                      </div>
                      <span className="text-[10px] font-mono shrink-0">
                        {item.timestamp}
                      </span>
                    </div>
                  );
                })}

              {/* Inline Quick-Confirm Card after preview_order */}
              {pendingPreview && (
                <div className="p-4 rounded-2xl bg-gradient-to-r from-orange-100/90 to-amber-50 border border-orange-300 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs space-y-0.5">
                    <div className="font-bold text-orange-950 flex items-center gap-1.5">
                      {pendingPreview.requires_high_value_confirmation ? (
                        <AlertTriangle className="w-4 h-4 text-amber-700" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4 text-orange-600" />
                      )}
                      Order Preview Ready · ₹{String(pendingPreview.total ?? "")}
                    </div>
                    <div className="text-orange-900 font-mono text-[11px]">
                      Confirmation ID: {String(pendingPreview.confirmation_id)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        sendPrompt(
                          pendingPreview.requires_high_value_confirmation
                            ? `Yes, I explicitly confirm this high-value order of ₹${String(
                                pendingPreview.total
                              )}. Please place it now.`
                            : "Yes, please place the order!"
                        )
                      }
                      className="px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold shadow-sm transition"
                    >
                      {pendingPreview.requires_high_value_confirmation
                        ? "Confirm > ₹2,000 & Place"
                        : "Yes, Place Order"}
                    </button>
                  </div>
                </div>
              )}

              {isBusy && (
                <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-white border border-stone-300 text-xs font-medium text-stone-700 shadow-2xs">
                  <Loader2 className="w-3.5 h-3.5 text-orange-600 animate-spin" />
                  Genie is thinking &amp; calling MCP tools...
                </div>
              )}

              {error && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-300 text-xs font-medium text-red-800">
                  {error.message || "Something went wrong. Please retry."}
                </div>
              )}

              <div ref={chatEndRef} />
            </div>
          </div>

          {/* Chat Composer */}
          <form
            onSubmit={handleSubmit}
            className="p-3 sm:p-4 bg-[#FFFDF9] border-t border-stone-300/80 shrink-0"
          >
            <div className="max-w-3xl mx-auto flex items-center gap-2.5">
              <input
                value={input}
                onChange={handleInputChange}
                placeholder='Ask Genie... e.g. "spicy veg under ₹300 in 30 mins" or "make it two"'
                disabled={isBusy}
                className="flex-1 px-4 py-3 rounded-2xl border border-stone-300 bg-[#F8F4EE] focus:bg-white text-sm text-stone-900 placeholder:text-stone-500 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-orange-500 disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={isBusy || !input.trim()}
                className="px-4 py-3 rounded-2xl bg-orange-600 hover:bg-orange-700 text-white font-semibold text-sm inline-flex items-center gap-1.5 shadow-sm transition disabled:opacity-40"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">Send</span>
              </button>
            </div>
          </form>
        </section>

        {/* Right Live Cart + Live Order Tracker Sidebar */}
        <CartAndOrdersSidebar
          cart={cart}
          orders={orders}
          activeOrder={activeOrder}
          sseConnected={sseConnected}
          onUpdateQty={handleCartQtyUpdate}
          onClearCart={handleClearCart}
          onAskGeniePreview={() =>
            sendPrompt("Please preview my current cart order.")
          }
          onCancelOrder={handleCancelOrder}
        />
      </div>

      {/* Profile & External MCP Config Modal */}
      {modalTab && (
        <ProfileMcpModal
          user={user}
          mcpToken={mcpToken}
          initialTab={modalTab}
          onClose={() => setModalTab(null)}
          onProfileUpdated={(updated) => {
            onUserChange(updated);
            refreshCart();
          }}
          onTokenRegenerated={onTokenChange}
        />
      )}
    </div>
  );
}
