"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  Users,
  UtensilsCrossed,
  Plus,
  Trash2,
  ShieldAlert,
  Loader2,
  ArrowLeft,
  CheckCircle2,
  Star,
} from "lucide-react";

interface GroupPageData {
  session: {
    code: string;
    status: "OPEN" | "MERGED" | "CLOSED";
    host_name: string;
    host_diet: string;
    host_allergens: string[];
    is_host?: boolean;
    guests?: string[];
  };
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    description: string;
    rating: number;
    is_open: boolean;
  };
  menu: {
    id: string;
    name: string;
    price: number;
    veg_type: "veg" | "egg" | "nonveg";
    jain_friendly: boolean;
    spice_level: number;
    allergens: string[];
    rating: number;
  }[];
  items: {
    id: string;
    guest_name: string;
    dish_id: string;
    dish_name: string;
    unit_price: number;
    quantity: number;
    line_total: number;
    veg_type: string;
    allergens: string[];
  }[];
  total: number;
}

export default function GroupOrderPage() {
  const params = useParams<{ code: string }>();
  const code = (params?.code || "").toUpperCase();

  const [data, setData] = useState<GroupPageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [guestName, setGuestName] = useState("");
  const [hostModerationMode, setHostModerationMode] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [justAdded, setJustAdded] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/group/${code}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Group session not found");
        return;
      }
      setData(json);
    } catch {
      setError("Failed to load group order.");
    } finally {
      setLoading(false);
    }
  }, [code]);

  useEffect(() => {
    load();
    const interval = setInterval(load, 5000);
    return () => clearInterval(interval);
  }, [load]);

  async function addDish(dishId: string) {
    if (!guestName.trim()) {
      setError("Please enter your name first before adding a dish.");
      return;
    }
    setError(null);
    setAddingId(dishId);
    try {
      const res = await fetch(`/api/group/${code}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          guest_name: guestName.trim(),
          dish_id: dishId,
          quantity: 1,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not add dish.");
        return;
      }
      const canonical = json.canonical_guest_name || guestName.trim();
      setGuestName(canonical);
      setJustAdded(dishId);
      setTimeout(() => setJustAdded(null), 1500);
      await load();
    } finally {
      setAddingId(null);
    }
  }

  async function removeItem(itemId: string) {
    setError(null);
    const asHostFlag =
      data?.session.is_host && hostModerationMode ? "&as_host=true" : "";
    const res = await fetch(
      `/api/group/${code}/items?item_id=${encodeURIComponent(
        itemId
      )}&guest_name=${encodeURIComponent(guestName.trim())}${asHostFlag}`,
      { method: "DELETE" }
    );
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      setError(json.error || "You can only remove items you added.");
      return;
    }
    await load();
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F5EFE6] flex items-center justify-center">
        <div className="inline-flex items-center gap-2 text-sm text-stone-700">
          <Loader2 className="w-4 h-4 animate-spin text-orange-600" />
          Loading Group Order {code}...
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-[#F5EFE6] flex items-center justify-center p-4">
        <div className="bg-white rounded-3xl p-8 max-w-md w-full border border-stone-200 shadow-lg text-center space-y-4">
          <h1 className="text-xl font-bold text-stone-900">
            Group Order Not Found
          </h1>
          <p className="text-sm text-stone-600">{error}</p>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-orange-600 text-white text-sm font-semibold"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Twiggy Genie
          </Link>
        </div>
      </div>
    );
  }

  const hostAllergens = new Set(data.session.host_allergens);

  return (
    <div className="min-h-screen bg-[#F5EFE6] pb-12">
      {/* Header */}
      <header className="bg-[#FFFDF9] border-b border-stone-300/80 px-4 py-3.5 sticky top-0 z-10">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-orange-600 text-white flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
            <div>
              <div className="font-bold text-sm text-stone-950">
                Twiggy Group Order ·{" "}
                <span className="font-mono text-orange-700">{code}</span>
              </div>
              <div className="text-xs text-stone-500">
                Hosted by <strong>{data.session.host_name}</strong> ·{" "}
                {data.restaurant.name} ({data.restaurant.city})
              </div>
            </div>
          </div>

          <Link
            href="/"
            className="px-3 py-1.5 rounded-xl bg-stone-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-stone-800"
          >
            <UtensilsCrossed className="w-3.5 h-3.5 text-orange-400" />
            Open Genie
          </Link>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 mt-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Guest Name + Menu */}
        <div className="lg:col-span-8 space-y-5">
          {/* Restaurant Hero + Name Input */}
          <div className="bg-[#FFFDF9] rounded-3xl p-6 border border-stone-200 shadow-xs space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="text-2xl font-bold text-stone-950">
                  {data.restaurant.name}
                </h1>
                <p className="text-xs text-stone-600 mt-1">
                  {data.restaurant.cuisine} · {data.restaurant.city} ·{" "}
                  <span className="inline-flex items-center gap-0.5 font-semibold text-amber-700">
                    <Star className="w-3 h-3 fill-amber-500 text-amber-500" />
                    {data.restaurant.rating}
                  </span>
                </p>
                <p className="text-xs text-stone-500 mt-1">
                  {data.restaurant.description}
                </p>
              </div>
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold ${
                  data.session.status !== "CLOSED"
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-stone-200 text-stone-700"
                }`}
              >
                {data.session.status !== "CLOSED"
                  ? "Open for All Friends"
                  : "Closed"}
              </span>
            </div>

            {data.session.host_allergens.length > 0 && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  Host dietary preferences: Diet{" "}
                  <strong className="uppercase">{data.session.host_diet}</strong>
                  , Allergens:{" "}
                  <strong>{data.session.host_allergens.join(", ")}</strong>.
                  Conflicting items will be flagged when merging.
                </span>
              </div>
            )}

            {data.session.status !== "CLOSED" && (
              <div className="space-y-2">
                <label className="block text-xs font-bold text-stone-700">
                  Your Name (multiple friends can open this link at the same
                  time!)
                </label>
                <input
                  value={guestName}
                  onChange={(e) => {
                    setGuestName(e.target.value);
                    setError(null);
                  }}
                  placeholder="e.g. Priya, Karan, Sneha..."
                  className="w-full sm:max-w-sm px-4 py-2.5 rounded-xl bg-white border border-stone-300 text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {data.session.is_host && (
                    <button
                      type="button"
                      onClick={() => {
                        setGuestName(`${data.session.host_name.split(" ")[0]} (Host)`);
                        setError(null);
                      }}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                        guestName.trim().toLowerCase() ===
                        `${data.session.host_name.split(" ")[0]} (Host)`.toLowerCase()
                          ? "bg-stone-900 text-white border-stone-900"
                          : "bg-orange-50 text-orange-800 border-orange-300 hover:bg-orange-100"
                      }`}
                    >
                      + Add my own dishes as {data.session.host_name.split(" ")[0]} (Host)
                    </button>
                  )}
                  {data.session.guests && data.session.guests.length > 0 && (
                    <>
                      <span className="text-[11px] text-stone-500 font-medium">
                        Already in bag (tap if returning):
                      </span>
                      {data.session.guests.map((g) => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => {
                            setGuestName(g);
                            setError(null);
                          }}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                            guestName.trim().toLowerCase() === g.toLowerCase()
                              ? "bg-orange-600 text-white border-orange-600"
                              : "bg-stone-100 text-stone-700 border-stone-300 hover:border-orange-400"
                          }`}
                        >
                          {g}
                        </button>
                      ))}
                    </>
                  )}
                </div>
              </div>
            )}

            {error && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                {error}
              </div>
            )}
          </div>

          {/* Menu Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {data.menu.map((dish) => {
              const hasHostAllergen = dish.allergens.some((a) =>
                hostAllergens.has(a)
              );
              return (
                <div
                  key={dish.id}
                  className="p-4 rounded-2xl bg-white border border-stone-200/90 shadow-2xs flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`w-2.5 h-2.5 rounded-xs shrink-0 ${
                            dish.veg_type === "veg"
                              ? "bg-emerald-600"
                              : dish.veg_type === "egg"
                                ? "bg-amber-500"
                                : "bg-red-600"
                          }`}
                        />
                        <h3 className="text-sm font-bold text-stone-900">
                          {dish.name}
                        </h3>
                      </div>
                      <span className="font-bold text-sm text-stone-950 shrink-0">
                        ₹{dish.price}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[11px] text-stone-500">
                      <span>★ {dish.rating}</span>
                      <span>· Spice {dish.spice_level}/5</span>
                      {dish.jain_friendly && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold text-[10px]">
                          Jain
                        </span>
                      )}
                      {dish.allergens.length > 0 && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                            hasHostAllergen
                              ? "bg-red-100 text-red-800 font-semibold"
                              : "bg-stone-100 text-stone-600"
                          }`}
                        >
                          Contains: {dish.allergens.join(", ")}
                        </span>
                      )}
                    </div>
                  </div>

                  {data.session.status !== "CLOSED" && (
                    <button
                      type="button"
                      disabled={addingId === dish.id}
                      onClick={() => addDish(dish.id)}
                      className={`w-full py-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition ${
                        justAdded === dish.id
                          ? "bg-emerald-600 text-white"
                          : "bg-orange-600 hover:bg-orange-700 text-white"
                      } disabled:opacity-50`}
                    >
                      {justAdded === dish.id ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Added!
                        </>
                      ) : addingId === dish.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <>
                          <Plus className="w-3.5 h-3.5" />
                          Add to Group Bag
                        </>
                      )}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Shared Group Bag */}
        <aside className="lg:col-span-4">
          <div className="bg-[#FFFDF9] rounded-3xl p-5 border border-stone-200 shadow-xs sticky top-20 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold text-sm text-stone-950 flex items-center gap-2">
                <Users className="w-4 h-4 text-orange-600" />
                Shared Group Bag ({data.items.length})
              </h2>
              <span className="font-bold text-sm text-orange-700">
                ₹{data.total}
              </span>
            </div>

            {data.session.is_host && data.session.status !== "CLOSED" && (
              <div className="px-3 py-2 rounded-xl bg-stone-100 border border-stone-200 space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-stone-800 font-bold">
                    Host Moderation Mode
                  </span>
                  <button
                    type="button"
                    onClick={() => setHostModerationMode((v) => !v)}
                    className={`px-2.5 py-0.5 rounded-full font-bold transition ${
                      hostModerationMode
                        ? "bg-orange-600 text-white"
                        : "bg-white text-stone-600 border border-stone-300"
                    }`}
                  >
                    {hostModerationMode ? "ON (Can remove any)" : "OFF"}
                  </button>
                </div>
                <p className="text-[10px] text-stone-500">
                  Only visible to you (logged-in Host). Guests in other browsers
                  never see this toggle.
                </p>
              </div>
            )}

            {data.items.length === 0 ? (
              <p className="text-xs text-stone-500 py-6 text-center">
                No items added yet. Enter your name and pick dishes from the
                menu!
              </p>
            ) : (
              <div className="space-y-2.5 max-h-[60vh] overflow-y-auto pr-1">
                {data.items.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-2xl bg-[#FAF4EC] border border-stone-200 flex items-start justify-between gap-2"
                  >
                    <div>
                      <div className="text-xs font-bold text-stone-900">
                        {item.quantity}x {item.dish_name}
                      </div>
                      <div className="text-[11px] text-orange-700 font-semibold mt-0.5">
                        Added by {item.guest_name}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-bold text-stone-800">
                        ₹{item.line_total}
                      </span>
                      {data.session.status !== "CLOSED" &&
                        ((data.session.is_host && hostModerationMode) ||
                          (guestName.trim() !== "" &&
                            item.guest_name.toLowerCase() ===
                              guestName.trim().toLowerCase())) && (
                          <button
                            type="button"
                            onClick={() => removeItem(item.id)}
                            className="p-1 text-stone-400 hover:text-red-600"
                            title={
                              data.session.is_host && hostModerationMode
                                ? "Remove item (Host Mode)"
                                : "Remove your item"
                            }
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <p className="text-[11px] text-stone-500 leading-relaxed pt-2 border-t border-stone-200">
              Updates sync automatically every 5 seconds. Once everyone has
              added their dishes,{" "}
              <strong>{data.session.host_name.split(" ")[0]}</strong> can merge
              this bag into their Twiggy cart and order via Genie!
            </p>
          </div>
        </aside>
      </main>
    </div>
  );
}
