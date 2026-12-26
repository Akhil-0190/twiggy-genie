# Twiggy Genie

**Order food safely from any AI assistant over the Model Context Protocol (MCP) — or directly via streaming chat and real-time multilingual voice.**

- **Live App:** https://twiggy-genie-alpha-ten.vercel.app
- **Remote MCP Endpoint:** `https://twiggy-genie-alpha-ten.vercel.app/mcp`
- **System Design:** [ARCHITECTURE.md](./ARCHITECTURE.md)

Twiggy Genie is a full-stack food commerce platform spanning **120 restaurants** and **3,000 dishes** across **6 Indian cities** (Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai). Every order—whether placed from Genie's web interface, real-time bidirectional voice, a shared Group Order link, or an external MCP client (Claude Desktop, Cursor, Antigravity, MCP Inspector)—passes through the same server-enforced dietary, allergen, delivery ETA, prompt-sanitization, and single-use order confirmation pipeline in Postgres.

---

## Feature Status

| Area | Status | Overview |
|---|---|---|
| **Auth & Dietary Profiles** | Ready | Email/password auth (`bcryptjs` + HttpOnly JWT), per-user isolated carts & orders, city, address, diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergens, default budget, and programmatic token provisioning (`POST /api/eval/token`) |
| **Commerce API & Delivery ETA** | Ready | Multi-filter restaurant & menu search (cuisine, diet, price, spice, rating, Haversine distance + prep ETA), morphological query matching, closed-restaurant enforcement, carts, and deterministic order lifecycle (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) with pre-dispatch cancellation |
| **Remote Streamable HTTP MCP** | Ready | Authenticated `/mcp` endpoint (`@modelcontextprotocol/sdk`) exposing typed Zod schemas for `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`, `update_cart_item`, and `clear_cart` |
| **Genie Streaming Web Agent** | Ready | Natural-language multi-turn ordering over MCP tools with collapsible tool-call traces, clarifying questions on ambiguous requests, mandatory cart preview before ordering, and past-order preference memory (*"Want your usual?"*) |
| **Server-Side Safety & Guardrails** | Ready | Code-enforced allergen blocking, dietary compatibility checks, closed-restaurant blocking, high-value (> ₹2,000) confirmation gate, SHA-256 cart-bound single-use `confirmation_id` (5-minute TTL), locked profile delivery address, and restaurant-text sanitization |
| **Live Order Tracking (SSE)** | Ready | Real-time `EventSource` updates pushed inline into chat and the live Orders sidebar |
| **Real-Time Multilingual Live Voice** | Ready | Inline bidirectional voice ordering (English, Hindi/Hinglish, Malayalam, Tamil) powered by Gemini 3.8 Live ephemeral WebSockets calling `/mcp` tools in real time, plus quick chat dictation |
| **Weather & Time-of-Day Context** | Ready | Live Open-Meteo city weather and IST meal-slot awareness for contextual recommendations |
| **Shareable Group Orders** | Ready | Public `/group/[code]` links allowing multiple friends to add dishes without logging in, with per-guest item ownership, host moderation, and dietary/allergen validation on merge |

---

## Demo Accounts

Open **https://twiggy-genie-alpha-ten.vercel.app** and sign in with one click (or create a new account):

| Account | Email | Password | Profile |
|---|---|---|---|
| **Aarav · Bengaluru** | `veg.blr@twiggy.app` | `password123` | `veg` · Avoids `peanut` · ₹450 budget · Includes past order history |
| **Diya · Mumbai** | `jain.mum@twiggy.app` | `password123` | `jain` · Avoids `gluten` · ₹500 budget |
| **Rohan · Hyderabad** | `nonveg.hyd@twiggy.app` | `password123` | `nonveg` · Avoids `shellfish` · ₹600 budget |

---

## Connecting an External MCP Client

### 1. Obtain a Bearer Token

**From the Web UI:** Sign in, click **`MCP Connect`** in the header, and copy your personal `twg_...` Bearer token.

**Programmatically (creates an isolated user profile & returns a Bearer token):**
```bash
curl -X POST https://twiggy-genie-alpha-ten.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
```

### 2. Configure Your MCP Client (Claude Desktop, Cursor, Antigravity, MCP Inspector)

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-alpha-ten.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_TWG_TOKEN"
      }
    }
  }
}
```

To test interactively with the official MCP Inspector:
```bash
npx @modelcontextprotocol/inspector
# Transport: Streamable HTTP
# URL: https://twiggy-genie-alpha-ten.vercel.app/mcp
# Header: Authorization: Bearer YOUR_TWG_TOKEN
```

---

## Local Development

### Prerequisites
- Node.js 20+
- PostgreSQL (tested on Neon Serverless Postgres)
- API keys for Google AI Studio (`GOOGLE_GENERATIVE_AI_API_KEY`) and Groq (`GROQ_API_KEY`, fallback)

### Setup
```bash
git clone https://github.com/Akhil-0190/twiggy-genie.git
cd twiggy-genie
npm install
cp .env.example .env.local
# Configure DATABASE_URL, JWT_SECRET, GOOGLE_GENERATIVE_AI_API_KEY, and GROQ_API_KEY in .env.local

npm run db:push
npm run db:seed
npm run dev
```

All required environment variables are documented in [`.env.example`](./.env.example).

### Tests & Verification
```bash
npm test          # Unit, Postgres commerce integration, and end-to-end Streamable HTTP /mcp tests
npm run build     # TypeScript check and Next.js production build
```

---

## Automated Benchmarks

An end-to-end test runner (`evals/run_evals.ts`) executes **50 multi-city ordering scenarios** (40 standard user intents + 10 adversarial safety & Hinglish scenarios) over isolated accounts and writes reports to [`evals/results/latest.json`](./evals/results/latest.json) and [`evals/results/latest.md`](./evals/results/latest.md):

```bash
npm run eval
```

| Suite | Scenarios | Task Success | Constraint Violations | Avg Tool Calls | Avg Latency | P95 Latency | Est. API Cost |
|---|---:|---:|---:|---:|---:|---:|---:|
| Standard Intents | 40 | 40/40 (100%) | 0% | 1.70 | 6,262 ms | 13,605 ms | $0.041 ($0 free tier) |
| Adversarial & Hinglish | 10 | 10/10 (100%) | 0% | 2.60 | 8,614 ms | 17,537 ms | $0.012 ($0 free tier) |
| **Total** | **50** | **50/50 (100%)** | **0%** | **1.88** | **6,732 ms** | **15,648 ms** | **$0.053 ($0 free tier)** |
