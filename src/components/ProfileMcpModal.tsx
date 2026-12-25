"use client";

import { useState } from "react";
import { X, Copy, Check, RefreshCw, Shield, Terminal, Save } from "lucide-react";
import type { DietType } from "@/db/schema";
import type { UserProfile } from "@/types/app";
import { VALID_ALLERGENS, VALID_CITIES } from "@/lib/constants";

interface ProfileMcpModalProps {
  user: UserProfile;
  mcpToken: string;
  initialTab?: "profile" | "mcp";
  onClose: () => void;
  onProfileUpdated: (user: UserProfile) => void;
  onTokenRegenerated: (token: string) => void;
}

export function ProfileMcpModal({
  user,
  mcpToken,
  initialTab = "profile",
  onClose,
  onProfileUpdated,
  onTokenRegenerated,
}: ProfileMcpModalProps) {
  const [tab, setTab] = useState<"profile" | "mcp">(initialTab);
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState<DietType>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(user.budget);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [minting, setMinting] = useState(false);

  const origin =
    typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
  const mcpUrl = `${origin}/mcp`;

  const clientConfigSnippet = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${mcpToken}`,
          },
        },
      },
    },
    null,
    2
  );

  const toggleAllergen = (a: string) => {
    setAllergens((prev) =>
      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]
    );
  };

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          city,
          address,
          diet,
          allergens,
          budget: Number(budget) || 500,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg(`Error: ${data.error || "Failed to save profile"}`);
        return;
      }
      onProfileUpdated(data.profile);
      setStatusMsg("Profile saved! Guardrails updated immediately.");
    } catch {
      setStatusMsg("Error saving profile.");
    } finally {
      setSaving(false);
    }
  }

  async function copyText(key: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  async function mintNewToken() {
    setMinting(true);
    try {
      const res = await fetch("/api/auth/mcp-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: "ui-generated" }),
      });
      const data = await res.json();
      if (res.ok && data.token) {
        onTokenRegenerated(data.token);
      }
    } finally {
      setMinting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-stone-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-[#FFFDF9] rounded-3xl max-w-xl w-full shadow-2xl border border-stone-300 overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 bg-[#FAF4EC] border-b border-stone-200">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setTab("profile")}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition ${
                tab === "profile"
                  ? "bg-orange-600 text-white shadow-xs"
                  : "bg-white text-stone-700 border border-stone-200 hover:bg-stone-100"
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              Safety Profile
            </button>
            <button
              type="button"
              onClick={() => setTab("mcp")}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition ${
                tab === "mcp"
                  ? "bg-orange-600 text-white shadow-xs"
                  : "bg-white text-stone-700 border border-stone-200 hover:bg-stone-100"
              }`}
            >
              <Terminal className="w-3.5 h-3.5" />
              Connect External MCP Client
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-stone-200/70 text-stone-600"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 max-h-[80vh] overflow-y-auto">
          {tab === "profile" ? (
            <form onSubmit={saveProfile} className="space-y-4">
              {statusMsg && (
                <div
                  className={`p-3 rounded-xl text-xs font-medium ${
                    statusMsg.startsWith("Error")
                      ? "bg-red-50 text-red-700 border border-red-200"
                      : "bg-emerald-50 text-emerald-800 border border-emerald-200"
                  }`}
                >
                  {statusMsg}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Display Name
                </label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-white border border-stone-300 text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    City
                  </label>
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm bg-white text-stone-900"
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
                    Diet (Code-Enforced)
                  </label>
                  <select
                    value={diet}
                    onChange={(e) => setDiet(e.target.value as DietType)}
                    className="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm bg-white text-stone-900"
                  >
                    <option value="veg">Vegetarian</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-Veg</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Budget (₹)
                  </label>
                  <input
                    type="number"
                    min={50}
                    max={50000}
                    value={budget}
                    onChange={(e) => setBudget(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-stone-300 text-sm text-stone-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Locked Delivery Address
                </label>
                <input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-white border border-stone-300 text-sm text-stone-900"
                />
                <p className="text-[11px] text-stone-500 mt-1">
                  Locked to your profile — restaurant prompt injections cannot
                  override your delivery address.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1.5">
                  Allergens (Zero Tolerance in Code)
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
                            ? "bg-red-600 text-white border-red-600"
                            : "bg-stone-100 text-stone-700 border-stone-300 hover:border-orange-400"
                        }`}
                      >
                        {a.replace("_", " ")}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="submit"
                disabled={saving}
                className="w-full py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                {saving ? "Saving..." : "Save Safety Profile"}
              </button>
            </form>
          ) : (
            <div className="space-y-4">
              <p className="text-xs text-stone-600 leading-relaxed">
                Connect <strong>MCP Inspector</strong>, <strong>Cursor</strong>,
                or <strong>Claude Desktop</strong> directly to your personal
                Twiggy MCP endpoint. All 8 tools run with your exact diet,
                allergen, and confirmation-ID guardrails.
              </p>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-semibold text-stone-700">
                    Streamable HTTP Endpoint
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText("url", mcpUrl)}
                    className="text-xs text-orange-700 font-semibold hover:underline inline-flex items-center gap-1"
                  >
                    {copiedKey === "url" ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedKey === "url" ? "Copied" : "Copy"}
                  </button>
                </div>
                <code className="block w-full p-2.5 rounded-xl bg-stone-100 border border-stone-200 text-xs text-stone-900 break-all font-mono">
                  {mcpUrl}
                </code>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-semibold text-stone-700">
                    Your Per-User Bearer Token
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={minting}
                      onClick={mintNewToken}
                      className="text-xs text-stone-600 hover:text-stone-900 inline-flex items-center gap-1"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${minting ? "animate-spin" : ""}`}
                      />
                      Mint New
                    </button>
                    <button
                      type="button"
                      onClick={() => copyText("token", mcpToken)}
                      className="text-xs text-orange-700 font-semibold hover:underline inline-flex items-center gap-1"
                    >
                      {copiedKey === "token" ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedKey === "token" ? "Copied" : "Copy"}
                    </button>
                  </div>
                </div>
                <code className="block w-full p-2.5 rounded-xl bg-stone-100 border border-stone-200 text-xs text-stone-900 break-all font-mono">
                  {mcpToken}
                </code>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-semibold text-stone-700">
                    Cursor / Claude MCP Config Snippet
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText("snippet", clientConfigSnippet)}
                    className="text-xs text-orange-700 font-semibold hover:underline inline-flex items-center gap-1"
                  >
                    {copiedKey === "snippet" ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedKey === "snippet" ? "Copied" : "Copy JSON"}
                  </button>
                </div>
                <pre className="p-3.5 rounded-xl bg-stone-900 text-emerald-300 text-[11px] overflow-x-auto font-mono">
                  {clientConfigSnippet}
                </pre>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
