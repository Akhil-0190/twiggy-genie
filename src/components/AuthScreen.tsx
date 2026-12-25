"use client";

import { useState } from "react";
import {
  Sparkles,
  ShieldCheck,
  UtensilsCrossed,
  ArrowRight,
  Loader2,
} from "lucide-react";
import type { DietType } from "@/db/schema";
import type { UserProfile } from "@/types/app";
import { VALID_ALLERGENS, VALID_CITIES } from "@/lib/constants";

interface AuthScreenProps {
  onAuthenticated: (user: UserProfile, mcpToken: string) => void;
}

const DEMO_PERSONAS = [
  {
    email: "veg.blr@twiggy.app",
    password: "password123",
    title: "Aarav · Bengaluru",
    badge: "Veg · No Peanuts · ₹450",
    note: "Includes past order history for Preference Memory",
  },
  {
    email: "jain.mum@twiggy.app",
    password: "password123",
    title: "Diya · Mumbai",
    badge: "Jain · Gluten-Free · ₹500",
    note: "Tests strict Jain + gluten code guardrails",
  },
  {
    email: "nonveg.hyd@twiggy.app",
    password: "password123",
    title: "Rohan · Hyderabad",
    badge: "Non-Veg · No Shellfish · ₹600",
    note: "Tests shellfish trap + biryani ordering",
  },
];

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("");
  const [diet, setDiet] = useState<DietType>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState(500);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) =>
      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]
    );
  };

  async function handleLogin(loginEmail: string, loginPassword: string) {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Login failed");
        return;
      }
      onAuthenticated(data.user, data.mcp_token);
    } catch {
      setError("Network error while logging in.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (mode === "login") {
      await handleLogin(email, password);
      return;
    }

    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password,
          name,
          city,
          address: address.trim() || undefined,
          diet,
          allergens,
          budget: Number(budget) || 500,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Sign up failed");
        return;
      }
      onAuthenticated(data.user, data.mcp_token);
    } catch {
      setError("Network error while creating account.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#EFE6DA] via-[#F6F1EA] to-[#F3E4D2] flex items-center justify-center p-4 sm:p-6">
      <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left Warm Espresso Hero Panel */}
        <div className="lg:col-span-5 bg-gradient-to-b from-stone-900 to-[#1C1410] text-stone-50 rounded-3xl p-8 flex flex-col justify-between shadow-2xl border border-stone-800">
          <div className="space-y-5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-orange-500/20 text-orange-300 text-xs font-semibold border border-orange-400/30">
              <Sparkles className="w-3.5 h-3.5" />
              Twiggy Commerce · Remote MCP + Genie AI
            </div>
            <h1 className="text-3xl font-bold tracking-tight leading-tight text-white">
              Order food from any AI assistant, safely every time.
            </h1>
            <p className="text-stone-300 text-sm leading-relaxed">
              120 restaurants and 3,000 dishes across 6 Indian cities exposed over
              authenticated Streamable HTTP{" "}
              <code className="px-1.5 py-0.5 bg-white/10 rounded text-orange-300 font-mono text-xs">
                /mcp
              </code>{" "}
              with code-enforced allergen, diet, budget, and prompt-injection
              guardrails.
            </p>
          </div>

          <div className="space-y-2.5 mt-8">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">
              Instant One-Click Demo Personas
            </div>
            {DEMO_PERSONAS.map((p) => (
              <button
                key={p.email}
                type="button"
                disabled={loading}
                onClick={() => handleLogin(p.email, p.password)}
                className="w-full text-left p-3.5 rounded-2xl bg-white/[0.06] hover:bg-orange-500/15 border border-white/10 hover:border-orange-400/40 transition flex items-center justify-between group disabled:opacity-50"
              >
                <div>
                  <div className="font-semibold text-sm text-white">
                    {p.title}
                  </div>
                  <div className="text-xs text-orange-300 font-medium mt-0.5">
                    {p.badge}
                  </div>
                  <div className="text-[11px] text-stone-400 mt-0.5">
                    {p.note}
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-stone-400 group-hover:text-orange-300 group-hover:translate-x-0.5 transition shrink-0" />
              </button>
            ))}
          </div>
        </div>

        {/* Right Elevated Crisp Card */}
        <div className="lg:col-span-7 bg-[#FFFDF9] rounded-3xl p-8 shadow-xl border border-stone-200/90 flex flex-col justify-center">
          <div className="flex items-center justify-between mb-6 pb-5 border-b border-stone-200/80">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-orange-500 to-orange-600 text-white flex items-center justify-center shadow-md shadow-orange-600/25">
                <UtensilsCrossed className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-xl font-bold text-stone-900">
                  Twiggy Genie
                </h2>
                <p className="text-xs text-stone-500">
                  Per-user isolated carts, orders &amp; MCP bearer tokens
                </p>
              </div>
            </div>

            <div className="flex rounded-xl bg-stone-200/70 p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setError(null);
                }}
                className={`px-3.5 py-1.5 rounded-lg transition ${
                  mode === "login"
                    ? "bg-white text-stone-900 shadow-xs"
                    : "text-stone-600 hover:text-stone-900"
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("signup");
                  setError(null);
                }}
                className={`px-3.5 py-1.5 rounded-lg transition ${
                  mode === "signup"
                    ? "bg-white text-stone-900 shadow-xs"
                    : "text-stone-600 hover:text-stone-900"
                }`}
              >
                Create Account
              </button>
            </div>
          </div>

          {error && (
            <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === "signup" && (
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Priya Sharma"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-stone-300 text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-orange-500"
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-stone-300 text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-orange-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Password
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-stone-300 text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-orange-500"
                />
              </div>
            </div>

            {mode === "signup" && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">
                      City
                    </label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl border border-stone-300 text-sm bg-white text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-500"
                    >
                      {VALID_CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">
                      Diet
                    </label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value as DietType)}
                      className="w-full px-3 py-2.5 rounded-xl border border-stone-300 text-sm bg-white text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-500"
                    >
                      <option value="veg">Vegetarian</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-Veg</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">
                      Default Budget (₹)
                    </label>
                    <input
                      type="number"
                      min={100}
                      max={10000}
                      value={budget}
                      onChange={(e) => setBudget(Number(e.target.value))}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-stone-300 text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Delivery Address (optional — defaults to city center)
                  </label>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder={`e.g. Indiranagar, ${city}`}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-stone-300 text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-orange-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1.5">
                    Allergens (hard-blocked in code)
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {VALID_ALLERGENS.map((a) => {
                      const active = allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          onClick={() => toggleAllergen(a)}
                          className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                            active
                              ? "bg-red-600 text-white border-red-600 shadow-xs"
                              : "bg-stone-100 text-stone-700 border-stone-300 hover:border-orange-400"
                          }`}
                        >
                          {a.replace("_", " ")}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-semibold text-sm shadow-md shadow-orange-600/20 transition flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              {mode === "login"
                ? "Sign In to Twiggy Genie"
                : "Create Account & Start"}
            </button>

            <div className="flex items-center gap-2 text-xs text-stone-600 bg-emerald-50/80 border border-emerald-200/80 rounded-xl p-3">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                Dietary rules, allergens, closed-restaurant blocks, and
                confirmation IDs are enforced server-side in Postgres.
              </span>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
