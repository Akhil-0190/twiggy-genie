"use client";

import { useEffect, useState } from "react";
import { Loader2, UtensilsCrossed } from "lucide-react";
import type { UserProfile } from "@/types/app";
import { AuthScreen } from "./AuthScreen";
import { GenieWorkspace } from "./GenieWorkspace";

export function TwiggyApp() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [mcpToken, setMcpToken] = useState<string>("");
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    fetch("/api/auth/me", { cache: "no-store" })
      .then(async (res) => {
        if (res.ok) {
          const data = await res.json();
          setUser(data.user);
          setMcpToken(data.mcp_token || "");
        }
      })
      .finally(() => setChecking(false));
  }, []);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    setUser(null);
    setMcpToken("");
  }

  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-orange-50/40">
        <div className="flex flex-col items-center gap-3 text-neutral-600">
          <div className="w-11 h-11 rounded-2xl bg-orange-500 text-white flex items-center justify-center shadow-md">
            <UtensilsCrossed className="w-5 h-5" />
          </div>
          <div className="inline-flex items-center gap-2 text-xs font-medium">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-500" />
            Loading Twiggy Genie...
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        onAuthenticated={(u, token) => {
          setUser(u);
          setMcpToken(token);
        }}
      />
    );
  }

  return (
    <GenieWorkspace
      user={user}
      mcpToken={mcpToken}
      onUserChange={setUser}
      onTokenChange={setMcpToken}
      onLogout={handleLogout}
    />
  );
}
