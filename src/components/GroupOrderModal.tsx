"use client";

import { useCallback, useEffect, useState } from "react";
import {
  X,
  Users,
  Copy,
  Check,
  ExternalLink,
  ShoppingCart,
  Loader2,
  ShieldAlert,
  Sparkles,
  Store,
  XCircle,
  RotateCcw,
} from "lucide-react";

interface GroupSessionSummary {
  code: string;
  restaurantId: string;
  restaurantName: string;
  restaurantCity: string;
  status: "OPEN" | "MERGED" | "CLOSED";
  itemCount: number;
  guestCount: number;
}

interface OpenRestaurantOption {
  id: string;
  name: string;
  cuisine: string;
  rating: number;
}

interface GroupOrderModalProps {
  currentRestaurantId?: string | null;
  currentRestaurantName?: string | null;
  city: string;
  onClose: () => void;
  onMergedIntoCart: (summaryMsg: string) => Promise<void>;
}

export function GroupOrderModal({
  currentRestaurantId,
  currentRestaurantName,
  city,
  onClose,
  onMergedIntoCart,
}: GroupOrderModalProps) {
  const [sessions, setSessions] = useState<GroupSessionSummary[]>([]);
  const [openRestaurants, setOpenRestaurants] = useState<OpenRestaurantOption[]>(
    []
  );
  const [selectedRestId, setSelectedRestId] = useState<string>(
    currentRestaurantId || ""
  );
  const [listTab, setListTab] = useState<"active" | "history">("active");
  const [creating, setCreating] = useState(false);
  const [mergingCode, setMergingCode] = useState<string | null>(null);
  const [togglingCode, setTogglingCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mergeResult, setMergeResult] = useState<{
    merged_count: number;
    blocked: { guest_name: string; dish_name: string; reason: string }[];
  } | null>(null);

  const origin =
    typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";

  const loadSessions = useCallback(async () => {
    const res = await fetch("/api/group", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setSessions(data.sessions ?? []);
      const rests: OpenRestaurantOption[] = data.open_restaurants ?? [];
      setOpenRestaurants(rests);
      setSelectedRestId((prev) => prev || currentRestaurantId || rests[0]?.id || "");
    }
  }, [currentRestaurantId]);

  useEffect(() => {
    loadSessions();
    const timer = setInterval(loadSessions, 4000);
    return () => clearInterval(timer);
  }, [loadSessions]);

  async function startGroupOrder() {
    setError(null);
    setCreating(true);
    try {
      const res = await fetch("/api/group", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          restaurant_id: selectedRestId || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not start group order.");
        return;
      }
      setListTab("active");
      await loadSessions();
    } finally {
      setCreating(false);
    }
  }

  async function setSessionStatus(code: string, status: "OPEN" | "CLOSED") {
    setError(null);
    setTogglingCode(code);
    try {
      const res = await fetch(`/api/group/${code}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || "Could not update group order.");
        return;
      }
      await loadSessions();
    } finally {
      setTogglingCode(null);
    }
  }

  async function copyShareLink(code: string) {
    const url = `${origin}/group/${code}`;
    await navigator.clipboard.writeText(url);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 1800);
  }

  async function mergeSession(code: string) {
    setError(null);
    setMergeResult(null);
    setMergingCode(code);
    try {
      const res = await fetch(`/api/group/${code}/merge`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not sync group items.");
        return;
      }
      setMergeResult({
        merged_count: data.merged_count,
        blocked: data.blocked ?? [],
      });
      await loadSessions();
      await onMergedIntoCart(
        `Synced ${data.merged_count} safe group dish(es) from ${code} into cart.`
      );
    } finally {
      setMergingCode(null);
    }
  }

  const chosenRest = openRestaurants.find((r) => r.id === selectedRestId);
  const activeSessions = sessions.filter((s) => s.status !== "CLOSED");
  const closedSessions = sessions.filter((s) => s.status === "CLOSED");
  const displayedSessions =
    listTab === "active" ? activeSessions : closedSessions;

  return (
    <div className="fixed inset-0 z-50 bg-stone-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-[#FFFDF9] rounded-3xl max-w-lg w-full shadow-2xl border border-stone-300 overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 bg-[#FAF4EC] border-b border-stone-200">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-orange-600" />
            <h2 className="font-bold text-sm text-stone-950">
              Group Orders (Shareable Link)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-stone-200/70 text-stone-600"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
          <p className="text-xs text-stone-600 leading-relaxed">
            Pick an open restaurant in <strong>{city}</strong> and share one
            link with friends (no login needed). To add your own dishes too,
            open the link (<span className="font-mono">↗</span>) and tap{" "}
            <strong>Add as Host</strong> — or sync friends&apos; picks first and
            ask Genie to add yours!
          </p>

          {/* Compact Host Restaurant Picker + Create */}
          <div className="p-3.5 rounded-2xl bg-[#FAF4EC] border border-stone-200 space-y-2.5">
            <label className="text-xs font-bold text-stone-700 flex items-center gap-1.5">
              <Store className="w-3.5 h-3.5 text-orange-600" />
              New Group Order in {city}
            </label>
            <select
              value={selectedRestId}
              onChange={(e) => setSelectedRestId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-white border border-stone-300 text-xs font-medium text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-500"
            >
              {openRestaurants.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.cuisine} · ★ {r.rating})
                  {r.id === currentRestaurantId ? " — Current Cart" : ""}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={creating || !selectedRestId}
              onClick={startGroupOrder}
              className="w-full py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 shadow-sm transition disabled:opacity-50"
            >
              {creating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              {chosenRest
                ? `Create Group Link for ${chosenRest.name}`
                : currentRestaurantName
                  ? `Create Group Link for ${currentRestaurantName}`
                  : "Create Group Link"}
            </button>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
              {error}
            </div>
          )}

          {mergeResult && (
            <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs space-y-2">
              <div className="font-bold text-emerald-900">
                Synced {mergeResult.merged_count} safe dish(es) into your Live
                Cart!
              </div>
              {mergeResult.blocked.length > 0 && (
                <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-800 space-y-1">
                  <div className="font-bold flex items-center gap-1">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Skipped due to your dietary/allergy preferences:
                  </div>
                  {mergeResult.blocked.map((b, i) => (
                    <div key={i} className="text-[11px]">
                      • <strong>{b.guest_name}</strong>’s {b.dish_name}:{" "}
                      {b.reason}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Clean Active vs Closed History Tabs */}
          <div className="flex items-center justify-between pt-1">
            <div className="inline-flex rounded-xl bg-stone-200/70 p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setListTab("active")}
                className={`px-3 py-1 rounded-lg transition ${
                  listTab === "active"
                    ? "bg-white text-stone-900 shadow-2xs"
                    : "text-stone-600 hover:text-stone-900"
                }`}
              >
                Active ({activeSessions.length})
              </button>
              <button
                type="button"
                onClick={() => setListTab("history")}
                className={`px-3 py-1 rounded-lg transition ${
                  listTab === "history"
                    ? "bg-white text-stone-900 shadow-2xs"
                    : "text-stone-600 hover:text-stone-900"
                }`}
              >
                Closed ({closedSessions.length})
              </button>
            </div>
          </div>

          {/* Sessions List */}
          <div className="space-y-2.5">
            {displayedSessions.length === 0 ? (
              <p className="text-xs text-stone-500 text-center py-4">
                {listTab === "active"
                  ? "No active group orders. Create one above to share with friends!"
                  : "No closed group orders yet."}
              </p>
            ) : (
              displayedSessions.map((s) => {
                const shareUrl = `${origin}/group/${s.code}`;
                const isClosed = s.status === "CLOSED";
                return (
                  <div
                    key={s.code}
                    className={`p-3.5 rounded-2xl border space-y-2.5 ${
                      isClosed
                        ? "bg-stone-100/70 border-stone-200 opacity-85"
                        : "bg-[#FAF4EC] border-stone-200"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-xs text-stone-900">
                          {s.restaurantName}{" "}
                          <span className="font-mono text-orange-700">
                            ({s.code})
                          </span>
                        </div>
                        <div className="text-[11px] text-stone-600 mt-0.5">
                          {s.guestCount} friend(s) · {s.itemCount} item(s) added
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            isClosed
                              ? "bg-stone-200 text-stone-700"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {isClosed ? "CLOSED" : "ACTIVE"}
                        </span>

                        {isClosed ? (
                          <button
                            type="button"
                            disabled={togglingCode === s.code}
                            onClick={() => setSessionStatus(s.code, "OPEN")}
                            className="p-1 rounded-lg hover:bg-stone-200 text-stone-600 hover:text-emerald-700 transition"
                            title="Reopen group order"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={togglingCode === s.code}
                            onClick={() => setSessionStatus(s.code, "CLOSED")}
                            className="p-1 rounded-lg hover:bg-red-100 text-stone-500 hover:text-red-700 transition"
                            title="Close / Cancel group order"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {!isClosed && (
                      <>
                        <div className="flex items-center gap-1.5">
                          <code className="flex-1 px-2.5 py-1.5 rounded-lg bg-white border border-stone-200 text-[11px] font-mono text-stone-700 truncate">
                            {shareUrl}
                          </code>
                          <button
                            type="button"
                            onClick={() => copyShareLink(s.code)}
                            className="px-2.5 py-1.5 rounded-lg bg-white border border-stone-300 hover:bg-stone-100 text-xs font-semibold text-stone-700"
                            title="Copy share link"
                          >
                            {copiedCode === s.code ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <a
                            href={`/group/${s.code}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2.5 py-1.5 rounded-lg bg-white border border-stone-300 hover:bg-stone-100 text-xs font-semibold text-stone-700"
                            title="Open friend link"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>

                        <button
                          type="button"
                          disabled={mergingCode === s.code || s.itemCount === 0}
                          onClick={() => mergeSession(s.code)}
                          className="w-full py-2 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-40"
                        >
                          {mergingCode === s.code ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <ShoppingCart className="w-3.5 h-3.5 text-orange-400" />
                          )}
                          {s.itemCount === 0
                            ? "Waiting for friends to add items..."
                            : `Sync ${s.itemCount} Group Item(s) into My Cart`}
                        </button>
                      </>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
