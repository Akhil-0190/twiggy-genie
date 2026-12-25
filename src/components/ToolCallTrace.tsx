"use client";

import { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Loader2,
  CheckCircle2,
  ShieldAlert,
  Wrench,
} from "lucide-react";

export interface ToolInvocationItem {
  toolCallId: string;
  toolName: string;
  state: "partial-call" | "call" | "result";
  args?: unknown;
  result?: unknown;
}

function summarizeResult(toolName: string, result: unknown): string | null {
  if (!result || typeof result !== "object") return null;
  const r = result as Record<string, unknown>;

  if (r.is_guardrail_or_error || r.ok === false) {
    return `Guardrail Blocked (${String(r.code ?? "ERROR")})`;
  }

  switch (toolName) {
    case "search_restaurants": {
      const matchLabel =
        r.match_type === "partial" ? "closest safe matches" : "open matches";
      return `${String(r.total_matches ?? 0)} ${matchLabel} in ${String(r.city ?? "")}`;
    }
    case "get_menu": {
      const rest = r.restaurant as Record<string, unknown> | undefined;
      return `${String(rest?.name ?? "")} · ${String(r.dish_count ?? 0)} dishes${
        rest?.is_open === false ? " (CLOSED)" : ""
      }`;
    }
    case "add_to_cart":
    case "update_cart_item":
    case "view_cart":
    case "clear_cart":
      return r.empty
        ? "Cart empty"
        : `${String(r.item_count ?? 0)} item(s) · ₹${String(r.total ?? 0)}`;
    case "preview_order":
      return `${String(r.confirmation_id ?? "")} · ₹${String(r.total ?? 0)} · ETA ${String(
        r.eta_minutes ?? "?"
      )}m`;
    case "place_order":
      return `Placed ${String(r.order_id ?? "")} · ₹${String(r.total ?? 0)}`;
    case "track_order":
      return `${String(r.order_id ?? "")} · ${String(r.status_label ?? r.status ?? "")}`;
    case "cancel_order":
      return `Cancelled ${String(r.order_id ?? "")}`;
    default:
      return "Done";
  }
}

export function ToolCallTrace({
  invocation,
}: {
  invocation: ToolInvocationItem;
}) {
  const [open, setOpen] = useState(false);
  const isDone = invocation.state === "result";
  const isBlocked =
    isDone &&
    typeof invocation.result === "object" &&
    invocation.result !== null &&
    Boolean(
      (invocation.result as Record<string, unknown>).is_guardrail_or_error ||
        (invocation.result as Record<string, unknown>).ok === false
    );

  const summary = isDone
    ? summarizeResult(invocation.toolName, invocation.result)
    : "Running via MCP...";

  return (
    <div
      className={`rounded-xl border text-xs overflow-hidden transition shadow-2xs ${
        isBlocked
          ? "bg-red-50 border-red-300"
          : isDone
            ? "bg-[#EFE8DD] border-stone-300/80"
            : "bg-orange-100/70 border-orange-300"
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-black/[0.03]"
      >
        <div className="flex items-center gap-2 min-w-0">
          {!isDone ? (
            <Loader2 className="w-3.5 h-3.5 text-orange-600 animate-spin shrink-0" />
          ) : isBlocked ? (
            <ShieldAlert className="w-3.5 h-3.5 text-red-600 shrink-0" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
          )}
          <Wrench className="w-3 h-3 text-stone-500 shrink-0" />
          <span className="font-mono font-semibold text-stone-900 truncate">
            {invocation.toolName}
          </span>
          {summary && (
            <span
              className={`truncate ${
                isBlocked ? "text-red-700 font-semibold" : "text-stone-600"
              }`}
            >
              · {summary}
            </span>
          )}
        </div>
        {open ? (
          <ChevronDown className="w-3.5 h-3.5 text-stone-500 shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-stone-500 shrink-0" />
        )}
      </button>

      {open && (
        <div className="px-3 pb-2.5 pt-2 border-t border-stone-300/60 space-y-2 bg-[#FFFDF9]">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-stone-500 mb-1">
              MCP Tool Input
            </div>
            <pre className="p-2.5 rounded-lg bg-stone-900 text-stone-100 text-[11px] overflow-x-auto max-h-40 font-mono">
              {JSON.stringify(invocation.args ?? {}, null, 2)}
            </pre>
          </div>
          {isDone && (
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-stone-500 mb-1">
                MCP Tool Response
              </div>
              <pre className="p-2.5 rounded-lg bg-stone-900 text-emerald-300 text-[11px] overflow-x-auto max-h-56 font-mono">
                {JSON.stringify(invocation.result ?? {}, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
