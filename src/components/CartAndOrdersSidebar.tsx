"use client";

import { useState } from "react";
import {
  ShoppingBag,
  Clock,
  Trash2,
  Plus,
  Minus,
  AlertTriangle,
  Package,
  MapPin,
  XCircle,
  CheckCircle2,
  Radio,
} from "lucide-react";
import type { CartView, OrderView } from "@/types/app";

interface CartAndOrdersSidebarProps {
  cart: CartView | null;
  orders: OrderView[];
  activeOrder: OrderView | null;
  sseConnected: boolean;
  onUpdateQty: (dishId: string, qty: number) => Promise<void>;
  onClearCart: () => Promise<void>;
  onAskGeniePreview: () => void;
  onCancelOrder: (orderId: string) => Promise<void>;
}

const ORDER_STEPS = [
  { key: "PLACED", label: "Placed" },
  { key: "ACCEPTED", label: "Accepted" },
  { key: "PREPARING", label: "Preparing" },
  { key: "OUT_FOR_DELIVERY", label: "On the Way" },
  { key: "DELIVERED", label: "Delivered" },
] as const;

export function CartAndOrdersSidebar({
  cart,
  orders,
  activeOrder,
  sseConnected,
  onUpdateQty,
  onClearCart,
  onAskGeniePreview,
  onCancelOrder,
}: CartAndOrdersSidebarProps) {
  const [tab, setTab] = useState<"cart" | "orders">("cart");
  const [busyId, setBusyId] = useState<string | null>(null);

  const activeOrderCount = orders.filter(
    (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED"
  ).length;

  async function handleQty(dishId: string, qty: number) {
    setBusyId(dishId);
    try {
      await onUpdateQty(dishId, qty);
    } finally {
      setBusyId(null);
    }
  }

  async function handleCancel(orderId: string) {
    setBusyId(orderId);
    try {
      await onCancelOrder(orderId);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <aside className="w-full lg:w-[370px] xl:w-[400px] bg-[#FAF4EC] border-l border-stone-300/80 flex flex-col h-full shrink-0">
      {/* Segmented Tabs */}
      <div className="p-3 bg-[#F3EAE0] border-b border-stone-300/70 flex gap-2">
        <button
          type="button"
          onClick={() => setTab("cart")}
          className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition ${
            tab === "cart"
              ? "bg-orange-600 text-white shadow-sm"
              : "bg-white text-stone-700 border border-stone-200 hover:bg-stone-50"
          }`}
        >
          <ShoppingBag className="w-3.5 h-3.5" />
          Live Cart
          {cart && cart.item_count > 0 && (
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                tab === "cart"
                  ? "bg-white/25 text-white"
                  : "bg-orange-600 text-white"
              }`}
            >
              {cart.item_count}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setTab("orders")}
          className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition ${
            tab === "orders"
              ? "bg-orange-600 text-white shadow-sm"
              : "bg-white text-stone-700 border border-stone-200 hover:bg-stone-50"
          }`}
        >
          <Package className="w-3.5 h-3.5" />
          Orders
          {activeOrderCount > 0 && (
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          )}
        </button>
      </div>

      {/* Live Active Order Banner when viewing Cart tab */}
      {tab === "cart" &&
        activeOrder &&
        activeOrder.status !== "DELIVERED" &&
        activeOrder.status !== "CANCELLED" && (
          <div
            onClick={() => setTab("orders")}
            className="mx-3 mt-3 p-3.5 rounded-2xl bg-emerald-600 text-white cursor-pointer hover:bg-emerald-700 transition shadow-sm"
          >
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="inline-flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5 text-emerald-100 animate-pulse" />
                Live · {activeOrder.status_label}
              </span>
              <span className="font-mono text-[11px] bg-white/15 px-1.5 py-0.5 rounded">
                {activeOrder.order_id}
              </span>
            </div>
            <div className="text-[11px] text-emerald-50 mt-1">
              {activeOrder.restaurant.name} · ~
              {activeOrder.eta_remaining_minutes ?? activeOrder.eta_minutes} min
              left (click to track)
            </div>
          </div>
        )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4">
        {tab === "cart" ? (
          !cart || cart.empty ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-12 px-4">
              <div className="w-14 h-14 rounded-2xl bg-orange-100 text-orange-600 border border-orange-200 flex items-center justify-center mb-3 shadow-2xs">
                <ShoppingBag className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-bold text-stone-800">
                Your cart is empty
              </h3>
              <p className="text-xs text-stone-500 mt-1 max-w-[230px] leading-relaxed">
                Ask Genie for anything you’re craving and your safe cart will
                sync here live.
              </p>
            </div>
          ) : (
            <div className="space-y-3.5">
              {/* Restaurant Card */}
              {cart.restaurant && (
                <div className="p-3.5 rounded-2xl bg-stone-900 text-white shadow-sm">
                  <div className="flex items-center justify-between">
                    <div className="font-bold text-sm">
                      {cart.restaurant.name}
                    </div>
                    <span className="text-[11px] font-mono text-orange-300 bg-white/10 px-2 py-0.5 rounded-md">
                      {cart.restaurant.id}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5 text-xs text-stone-300 mt-1">
                    <span>{cart.restaurant.cuisine}</span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1 font-semibold text-orange-300">
                      <Clock className="w-3.5 h-3.5" />
                      {cart.eta_minutes} min ETA
                    </span>
                  </div>
                </div>
              )}

              {/* Warnings */}
              {cart.requires_high_value_confirmation && (
                <div className="p-3 rounded-xl bg-amber-100 border border-amber-300 text-amber-950 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <span>
                    <strong>Large order (&gt; ₹2,000):</strong> Genie will
                    ask for your confirmation before placing this order.
                  </span>
                </div>
              )}

              {cart.exceeds_user_budget &&
                !cart.requires_high_value_confirmation && (
                  <div className="p-2.5 rounded-xl bg-orange-100/80 border border-orange-300 text-orange-950 text-xs flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 text-orange-700 shrink-0 mt-0.5" />
                    <span>
                      Exceeds your default budget of ₹{cart.user_budget}.
                    </span>
                  </div>
                )}

              {/* Line Items */}
              <div className="space-y-2.5">
                {cart.items.map((item) => (
                  <div
                    key={item.dish_id}
                    className="p-3.5 rounded-2xl border border-stone-200/90 bg-white shadow-2xs flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`w-2.5 h-2.5 rounded-xs border shrink-0 ${
                            item.veg_type === "veg"
                              ? "border-emerald-700 bg-emerald-600"
                              : item.veg_type === "egg"
                                ? "border-amber-700 bg-amber-500"
                                : "border-red-700 bg-red-600"
                          }`}
                        />
                        <span className="text-sm font-semibold text-stone-900 truncate">
                          {item.name}
                        </span>
                      </div>
                      <div className="text-[11px] text-stone-500 mt-0.5 flex items-center gap-2">
                        <span>₹{item.unit_price} each</span>
                        {item.jain_friendly && (
                          <span className="px-1.5 py-0.2 bg-emerald-100 text-emerald-800 rounded text-[10px] font-semibold">
                            Jain
                          </span>
                        )}
                        {item.spice_level > 0 && (
                          <span>Spice {item.spice_level}/5</span>
                        )}
                        {item.added_by_name && (
                          <span className="px-1.5 py-0.2 bg-orange-100 text-orange-800 rounded text-[10px] font-semibold">
                            by {item.added_by_name}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1.5 shrink-0">
                      <div className="font-bold text-sm text-stone-900">
                        ₹{item.line_total}
                      </div>
                      <div className="inline-flex items-center rounded-lg border border-stone-300 bg-stone-50">
                        <button
                          type="button"
                          disabled={busyId === item.dish_id}
                          onClick={() => handleQty(item.dish_id, item.quantity - 1)}
                          className="p-1 text-stone-700 hover:text-orange-600 disabled:opacity-40"
                          aria-label="Decrease quantity"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="px-2 text-xs font-bold text-stone-900">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          disabled={busyId === item.dish_id}
                          onClick={() => handleQty(item.dish_id, item.quantity + 1)}
                          className="p-1 text-stone-700 hover:text-orange-600 disabled:opacity-40"
                          aria-label="Increase quantity"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Totals & Delivery */}
              <div className="p-4 rounded-2xl bg-white border border-stone-200/90 shadow-2xs space-y-2 text-xs">
                <div className="flex justify-between text-stone-600">
                  <span>Item Subtotal (tax-inclusive)</span>
                  <span className="font-medium text-stone-800">₹{cart.subtotal}</span>
                </div>
                <div className="flex justify-between text-stone-600">
                  <span>Twiggy Genie Delivery</span>
                  <span className="text-emerald-700 font-bold">FREE</span>
                </div>
                <div className="pt-2 border-t border-stone-200 flex justify-between text-sm font-bold text-stone-950">
                  <span>Total</span>
                  <span>₹{cart.total}</span>
                </div>
                <div className="pt-1.5 flex items-start gap-1.5 text-[11px] text-stone-600 bg-stone-50 p-2 rounded-xl border border-stone-200/70">
                  <MapPin className="w-3.5 h-3.5 text-orange-600 shrink-0 mt-0.5" />
                  <span>{cart.delivery_address}</span>
                </div>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onAskGeniePreview}
                  className="flex-1 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold shadow-sm transition"
                >
                  Preview Order via Genie
                </button>
                <button
                  type="button"
                  onClick={onClearCart}
                  className="px-3 py-2.5 rounded-xl bg-white border border-stone-300 hover:bg-red-50 hover:text-red-600 hover:border-red-300 text-stone-600 transition"
                  title="Clear cart"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          )
        ) : (
          <div className="space-y-4">
            {/* Active Order Tracker Card */}
            {activeOrder && (
              <div className="p-4 rounded-2xl border border-stone-200 bg-white shadow-xs space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div
                      className={`inline-flex items-center gap-1.5 text-xs font-bold ${
                        activeOrder.status === "CANCELLED"
                          ? "text-red-700"
                          : activeOrder.status === "DELIVERED"
                            ? "text-emerald-700"
                            : "text-orange-700"
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          activeOrder.status === "CANCELLED"
                            ? "bg-red-500"
                            : sseConnected
                              ? "bg-emerald-500 animate-pulse"
                              : "bg-orange-500"
                        }`}
                      />
                      {activeOrder.status_label}
                    </div>
                    <div className="text-sm font-bold text-stone-900 mt-0.5">
                      {activeOrder.restaurant.name}
                    </div>
                  </div>
                  <span className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-stone-100 border border-stone-200 text-stone-700">
                    {activeOrder.order_id}
                  </span>
                </div>

                {activeOrder.status !== "CANCELLED" ? (
                  <div className="space-y-1.5 pt-1">
                    {ORDER_STEPS.map((step, idx) => {
                      const activeIdx = ORDER_STEPS.findIndex(
                        (s) => s.key === activeOrder.status
                      );
                      const completed = activeIdx >= idx;
                      const current = activeIdx === idx;
                      return (
                        <div
                          key={step.key}
                          className="flex items-center gap-2 text-xs"
                        >
                          <CheckCircle2
                            className={`w-3.5 h-3.5 shrink-0 ${
                              current
                                ? "text-orange-600"
                                : completed
                                  ? "text-emerald-600"
                                  : "text-stone-300"
                            }`}
                          />
                          <span
                            className={
                              current
                                ? "font-bold text-stone-950"
                                : completed
                                  ? "text-stone-700"
                                  : "text-stone-400"
                            }
                          >
                            {step.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-xs text-red-700 font-semibold bg-red-50 border border-red-200 rounded-xl p-2.5">
                    This order was cancelled.
                  </div>
                )}

                <div className="pt-2 border-t border-stone-200 flex items-center justify-between text-xs text-stone-600">
                  <span>
                    Total:{" "}
                    <strong className="text-stone-950">
                      ₹{activeOrder.total}
                    </strong>
                  </span>
                  {activeOrder.status !== "DELIVERED" &&
                    activeOrder.status !== "CANCELLED" && (
                      <span className="font-medium text-orange-700">
                        ~
                        {activeOrder.eta_remaining_minutes ??
                          activeOrder.eta_minutes}
                        m left
                      </span>
                    )}
                </div>

                {activeOrder.can_cancel && (
                  <button
                    type="button"
                    disabled={busyId === activeOrder.order_id}
                    onClick={() => handleCancel(activeOrder.order_id)}
                    className="w-full py-2 rounded-xl border border-red-300 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    {busyId === activeOrder.order_id
                      ? "Cancelling..."
                      : "Cancel Order"}
                  </button>
                )}
              </div>
            )}

            {/* Past Orders List */}
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-stone-500 mb-2">
                Order History ({orders.length})
              </div>
              {orders.length === 0 ? (
                <p className="text-xs text-stone-500">No orders placed yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {orders.map((o) => (
                    <div
                      key={o.order_id}
                      className="p-3.5 rounded-2xl border border-stone-200 bg-white shadow-2xs space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-stone-900">
                          {o.restaurant.name}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            o.status === "DELIVERED"
                              ? "bg-emerald-100 text-emerald-800"
                              : o.status === "CANCELLED"
                                ? "bg-red-100 text-red-800"
                                : "bg-orange-100 text-orange-800"
                          }`}
                        >
                          {o.status_label}
                        </span>
                      </div>
                      <div className="text-[11px] text-stone-600">
                        {o.items
                          .map((i) => `${i.quantity}x ${i.name}`)
                          .join(", ")}
                      </div>
                      <div className="flex justify-between text-[11px] text-stone-500 pt-1">
                        <span className="font-mono">{o.order_id}</span>
                        <span className="font-bold text-stone-800">
                          ₹{o.total}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
