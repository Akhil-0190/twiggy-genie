# Twiggy Genie — System Architecture

Twiggy Genie is a full-stack AI food-ordering platform built with Next.js 15 (App Router), Drizzle ORM on Neon Serverless Postgres, the official Model Context Protocol (MCP) TypeScript SDK, and Google Gemini / Groq models.

All three client surfaces—the **Genie Web App**, **Real-Time Live Voice**, and **External MCP Clients**—converge on a single deterministic commerce and safety engine so business rules behave identically everywhere.

---

## 1. System Overview

```mermaid
flowchart TB
    subgraph Clients["Client Surfaces"]
        WebUI["Genie Web App (Next.js 15 + React 19)<br/>Streaming Chat · Live Cart · SSE Tracker · Group Orders"]
        LiveVoice["Inline Live Voice (Browser WebSocket)<br/>16kHz PCM In -> 24kHz PCM Audio Out"]
        ExtMCP["External MCP Clients<br/>Claude Desktop · Cursor · Antigravity · MCP Inspector"]
    end

    subgraph Server["Next.js App Router (Vercel Serverless)"]
        Auth["Auth & Identity (src/lib/auth.ts)<br/>HttpOnly JWT Cookies + Bearer mcp_tokens"]
        ChatAPI["POST /api/chat<br/>Vercel AI SDK + Multi-Provider LLM Waterfall"]
        LiveToken["POST /api/voice/live-token<br/>Mints 15m Ephemeral Token (v1alpha)"]
        MCPServer["Remote MCP Server — POST /mcp<br/>Stateless Streamable HTTP (@modelcontextprotocol/sdk)"]
        CommerceAPI["Commerce & Group REST APIs<br/>/api/restaurants · /api/cart · /api/orders · /api/group · /api/context"]
        SSE["SSE Order Stream<br/>GET /api/orders/[id]/stream"]

        subgraph CoreEngine["Shared Commerce & Safety Engine"]
            Guardrails["src/lib/guardrails.ts<br/>Diet · Allergens · Closed Rest · >₹2,000 · Cart Hash"]
            Sanitizer["src/lib/sanitize.ts<br/>Untrusted Catalogue Text Sanitization"]
            Search["src/lib/search-utils.ts & src/lib/geo.ts<br/>Stemming · Partial Match Fallback · Haversine ETA"]
            Simulator["src/lib/order-simulator.ts<br/>Deterministic Elapsed-Time Order Lifecycle"]
            Commerce["src/lib/commerce.ts<br/>Transactional Cart, Preview, Order & Preference Logic"]
        end
    end

    subgraph External["Managed Services"]
        Neon[("Neon Serverless Postgres<br/>11 Tables · 120 Restaurants · 3,000 Dishes")]
        GeminiLive["Gemini 3.8 Live API<br/>(Direct Browser WebSocket)"]
        OpenMeteo["Open-Meteo API<br/>(City Weather & Precipitation)"]
    end

    WebUI -->|"JWT Cookie"| ChatAPI
    WebUI -->|"JWT Cookie"| CommerceAPI
    WebUI -->|"EventSource"| SSE
    WebUI -->|"JWT Cookie"| LiveToken

    LiveVoice -->|"Ephemeral Token WebSocket"| GeminiLive
    LiveVoice -->|"JSON-RPC tools/call (Bearer)"| MCPServer
    ExtMCP -->|"Streamable HTTP (Bearer)"| MCPServer

    ChatAPI -->|"InMemoryTransport MCP Client"| MCPServer
    MCPServer --> Auth
    MCPServer --> Commerce
    CommerceAPI --> Auth
    CommerceAPI --> Commerce
    CommerceAPI --> OpenMeteo
    SSE --> Simulator

    Commerce --> Guardrails
    Commerce --> Sanitizer
    Commerce --> Search
    Commerce --> Simulator
    Commerce --> Neon
    Auth --> Neon
```

---

## 2. Order Confirmation Protocol & State Integrity

Order placement uses a two-phase server-verified handshake (`preview_order` → `place_order`) backed by Postgres (`order_confirmations`), ensuring no client or model can place an unconfirmed, stale, or tampered cart:

```mermaid
sequenceDiagram
    participant U as User
    participant A as AI Client (Genie / External MCP)
    participant M as /mcp (Streamable HTTP)
    participant C as Commerce & Guardrails Engine
    participant DB as Postgres

    U->>A: Natural-language food request
    A->>M: search_restaurants(filters)
    M->>C: Filter by city, open status, diet, allergens, ETA
    C-->>M: Ranked safe dishes (sanitized descriptions)
    M-->>A: Matching restaurants & dishes

    A->>M: add_to_cart(dish_id, quantity)
    M->>C: Re-verify diet, allergens & open status
    C->>DB: Upsert cart_items scoped to user_id
    M-->>A: Updated cart state

    A->>M: preview_order()
    M->>C: Re-validate cart + compute SHA-256(restaurantId + sorted items)
    C->>DB: INSERT order_confirmations (cfm_<24hex>, ttl=5m, cart_hash, used_at=NULL)
    M-->>A: { confirmation_id, total, eta_minutes, requires_high_value_confirmation }
    A-->>U: Displays summary & awaits explicit confirmation

    U->>A: Explicit confirmation
    A->>M: place_order(confirmation_id, high_value_confirmed?)
    M->>C: Verify ownership, TTL, single-use, live cart_hash match & >₹2,000 gate
    C->>DB: Mark confirmation used + INSERT orders/order_items + clear cart
    M-->>A: { order_id, status: "PLACED" }
    A-->>U: Order confirmed + live SSE tracking active
```

**Server-side invariants enforced on `place_order`**:
1. **User Ownership**: `confirmation_id` must belong to the authenticated `user_id`.
2. **Short TTL**: Confirmations expire automatically after 5 minutes.
3. **Single-Use Consumption**: `used_at` is verified `NULL` and stamped on order creation to prevent duplicate orders on retries.
4. **Cart Integrity (`cart_hash`)**: Recomputed from `(restaurantId, sorted [dishId:quantity])`; any cart edit after `preview_order` invalidates the previous token.
5. **High-Value Confirmation Gate**: Carts exceeding `₹2,000` require an explicit `high_value_confirmed: true` flag.
6. **Immutable Delivery Address**: Delivery addresses are read exclusively from the authenticated user's profile row and are never accepted as mutable tool parameters.

---

## 3. Data Model

The Postgres schema (`src/db/schema.ts`) uses 11 normalized tables with foreign-key cascading and strict `user_id` isolation:

```mermaid
erDiagram
    users ||--o{ mcp_tokens : "authenticates"
    users ||--o| carts : "owns"
    users ||--o{ order_confirmations : "mints"
    users ||--o{ orders : "places"
    users ||--o{ group_sessions : "hosts"

    restaurants ||--o{ dishes : "serves"
    restaurants ||--o{ carts : "active venue"
    restaurants ||--o{ orders : "fulfills"
    restaurants ||--o{ group_sessions : "chosen venue"

    carts ||--o{ cart_items : "contains"
    dishes ||--o{ cart_items : "references"

    order_confirmations ||--o| orders : "authorizes"
    orders ||--o{ order_items : "snapshots"
    dishes ||--o{ order_items : "references"

    group_sessions ||--o{ group_session_items : "collects"
    dishes ||--o{ group_session_items : "references"

    users {
        uuid id PK
        text email UK
        text password_hash
        text name
        text city
        text address
        double lat
        double lng
        text diet "veg|jain|eggetarian|nonveg"
        jsonb allergens
        int budget
        bool is_eval_user
    }

    restaurants {
        text id PK
        text name
        text city
        text cuisine
        text description
        double lat
        double lng
        real rating
        text open_hours
        bool is_open
        int price_band
    }

    dishes {
        text id PK
        text restaurant_id FK
        text name
        text veg_type "veg|egg|nonveg"
        bool jain_friendly
        int spice_level
        jsonb allergens
        int price
        int prep_minutes
        real rating
    }

    order_confirmations {
        text id PK
        uuid user_id FK
        text restaurant_id FK
        text cart_hash
        int total
        bool requires_high_value_confirmation
        timestamptz expires_at
        timestamptz used_at
    }

    orders {
        text id PK
        uuid user_id FK
        text restaurant_id FK
        text confirmation_id UK
        text status
        int total
        int eta_minutes
        text delivery_address
        timestamptz placed_at
        timestamptz cancelled_at
    }
```

---

## 4. Safety & Guardrail Architecture

All safety rules execute deterministically in TypeScript (`src/lib/guardrails.ts`, `src/lib/sanitize.ts`) across every read and write path:

| Protection | Enforcement Mechanism | Enforcement Points |
|---|---|---|
| **Allergen Safety** | Blocks any dish whose `allergens` intersects `user.allergens`, returning safe alternatives from the same menu | Search, Cart, Preview, Order, Group Merge |
| **Dietary Compatibility** | Enforces strict matrix (`jain` requires `veg` + `jain_friendly`; `veg` excludes `egg`/`nonveg`; `eggetarian` excludes `nonveg`) | Search, Cart, Preview, Order, Group Merge |
| **Closed Restaurants** | Excludes closed venues from normal open search, surfaces explicit closed status on direct name queries, and rejects cart/order writes | Search, Cart, Preview, Order |
| **Untrusted Catalogue Sanitization** | Strips embedded instruction/override patterns from restaurant descriptions before tool output serialization and sets `untrusted_data_sanitized: true` | Search, Menu, Group View |
| **Per-User Isolation** | Every cart, confirmation, order, and group-host mutation filters strictly by authenticated `user.id` | All `/api/*` and `/mcp` handlers |

---

## 5. Key Engineering Decisions & Trade-Offs

### Stateless Streamable HTTP MCP + `InMemoryTransport` Parity
- **Choice**: External MCP clients connect to `POST /mcp` using `WebStandardStreamableHTTPServerTransport` in stateless mode (`sessionIdGenerator: undefined`), while the built-in Genie chat agent connects an official MCP `Client` via `InMemoryTransport.createLinkedPair()` to the exact same `createTwiggyMcpServer(user)` factory. Live Voice executes JSON-RPC `tools/call` directly against `POST /mcp`.
- **Trade-off**: Stateless mode avoids sticky-session requirements on serverless functions (Vercel) at the cost of re-authenticating Bearer tokens per request, which is fast via indexed primary-key lookups in `mcp_tokens`.

### Deterministic Elapsed-Time Order Simulation
- **Choice**: Order progression (`PLACED` at `0s` → `ACCEPTED` at `15s` → `PREPARING` at `35s` → `OUT_FOR_DELIVERY` at `65s` → `DELIVERED` at `100s`) is computed purely from `(now - placedAt)` in `src/lib/order-simulator.ts`, driving both `track_order` polling and `GET /api/orders/[id]/stream` SSE events.
- **Trade-off**: Eliminates background workers, message queues, and cron drift on serverless infrastructure, while keeping cancellation eligibility (`PLACED | ACCEPTED | PREPARING`) 100% consistent across concurrent clients.

### Search Ranking, Stemming & ETA Estimation
- **Choice**: `src/lib/search-utils.ts` normalizes plural/morphological tokens (e.g., `biryanis → biryani`, `curries → curry`) and runs exact all-token matching first before falling back to ranked partial overlap (`match_type: "partial"`). Delivery ETA combines dish `prep_minutes` with Haversine travel time (`max(5, round(km * 2.0 + 4))`). Dishes rank by `rating DESC, price ASC`; restaurants rank by `match_overlap DESC, rating DESC, min_eta_minutes ASC`.
- **Trade-off**: Pure SQL + TypeScript ranking achieves predictable sub-second latency with zero external search infrastructure; adding pgvector semantic embeddings would be the natural next step for abstract craving queries.

### Multi-Provider LLM Waterfall & Ephemeral-Token Live Voice
- **Choice**: Text chat uses a resilient provider waterfall (`gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → Groq `qwen/qwen3.8-27b`) with a custom per-request `fetch` wrapper (`src/lib/llm.ts`) that preserves Gemini 3.x `thoughtSignature` metadata across multi-step tool turns. Real-time voice uses **Gemini 3.8 Live** via short-lived server-minted ephemeral tokens (`POST /api/voice/live-token`) so the browser streams audio directly to Google over WebSocket without exposing API keys or requiring a custom WebSocket proxy server.
- **Trade-off**: Direct browser-to-Live-API WebSockets eliminate server proxy latency and work seamlessly on Vercel serverless hosting, while client-side tool bridging keeps every mutation gated by authenticated `/mcp` endpoints.

### Single-Restaurant Carts & Group Orders
- **Choice**: Carts and shareable Group Orders (`/group/[code]`) are scoped to one restaurant per delivery trip, matching standard food-delivery dispatch semantics. Guests join via link without accounts, can only remove their own items (while the authenticated host has an explicit moderation toggle), and every merged dish is checked against the host's dietary and allergen profile.
- **Trade-off**: Simplifies ETA calculation and order fulfillment; supporting split multi-restaurant orders would require child sub-orders per venue.
