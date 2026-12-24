export default function HomePage() {
  return (
    <main className="min-h-screen flex items-center justify-center bg-gradient-to-br from-orange-50 via-white to-amber-50 p-8">
      <div className="max-w-xl w-full bg-white rounded-2xl shadow-lg border border-orange-100 p-8 space-y-4">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-orange-100 text-orange-700 text-xs font-semibold">
          Twiggy Genie · Commerce API &amp; MCP Platform
        </div>
        <h1 className="text-3xl font-bold text-neutral-900">
          Twiggy Genie Backend Ready
        </h1>
        <p className="text-neutral-600 text-sm leading-relaxed">
          Phase 1 Commerce API, Auth, Eval Token Contract, and Deterministic
          Code Guardrails are live. Check{" "}
          <code className="px-1.5 py-0.5 rounded bg-neutral-100 text-orange-700">
            /api/health
          </code>{" "}
          to verify database connectivity.
        </p>
      </div>
    </main>
  );
}
