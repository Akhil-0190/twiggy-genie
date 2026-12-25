import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { User } from "@/db";
import {
  addToCart,
  cancelOrder,
  clearCart,
  CommerceError,
  getRestaurantMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  updateCartItem,
  viewCart,
} from "./commerce";

function okResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

function errorResult(err: unknown) {
  if (err instanceof CommerceError) {
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              error: err.message,
              code: err.code,
              ...(err.details ? { details: err.details } : {}),
            },
            null,
            2
          ),
        },
      ],
    };
  }
  const message =
    err instanceof Error ? err.message : "Unexpected MCP tool error";
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({ error: message, code: "INTERNAL_ERROR" }),
      },
    ],
  };
}

/**
 * Exact 8 required MCP tool names + 2 cart-editing helpers.
 * Used identically by remote Streamable HTTP (/mcp) and Genie's in-process MCP client.
 */
export const REQUIRED_MCP_TOOLS = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
] as const;

export function createTwiggyMcpServer(user: User): McpServer {
  const server = new McpServer({
    name: "twiggy-genie-mcp",
    version: "1.0.0",
  });

  // 1. search_restaurants
  server.tool(
    "search_restaurants",
    "Search Twiggy restaurants and matching safe dishes with filters for city, query (restaurant/cuisine/dish name), cuisine, veg/Jain, price, rating, spice level, and delivery ETA. Automatically enforces the authenticated user's diet and allergen restrictions on returned sample dishes, computes distance-based ETA, and sanitizes untrusted restaurant descriptions.",
    {
      city: z
        .string()
        .optional()
        .describe("City name (defaults to authenticated user's city)."),
      query: z
        .string()
        .optional()
        .describe("Search text matching restaurant name, cuisine, or dish name."),
      cuisine: z
        .string()
        .optional()
        .describe(
          "Cuisine filter (South Indian, North Indian, Chinese, Biryani, Street Food, Healthy, Desserts, Seafood)."
        ),
      veg_only: z
        .boolean()
        .optional()
        .describe("Only include restaurants with vegetarian dishes matching filters."),
      jain_only: z
        .boolean()
        .optional()
        .describe("Only include restaurants with Jain-friendly dishes."),
      max_price: z
        .number()
        .positive()
        .optional()
        .describe("Maximum dish price in INR."),
      min_rating: z
        .number()
        .min(0)
        .max(5)
        .optional()
        .describe("Minimum restaurant rating (0–5)."),
      max_eta_minutes: z
        .number()
        .positive()
        .optional()
        .describe("Maximum total delivery ETA in minutes (prep + travel)."),
      min_spice: z
        .number()
        .int()
        .min(0)
        .max(5)
        .optional()
        .describe("Minimum dish spice level (0–5; spicy is typically >= 4)."),
      max_spice: z
        .number()
        .int()
        .min(0)
        .max(5)
        .optional()
        .describe("Maximum dish spice level (0–5; mild/light is typically <= 2)."),
      include_closed: z
        .boolean()
        .optional()
        .describe("Include currently closed restaurants (default false)."),
      limit: z
        .number()
        .int()
        .min(1)
        .max(30)
        .optional()
        .describe("Maximum number of restaurants to return (default 10)."),
    },
    async (args) => {
      try {
        const res = await searchRestaurants(user, {
          city: args.city,
          query: args.query,
          cuisine: args.cuisine,
          vegOnly: args.veg_only,
          jainOnly: args.jain_only,
          maxPrice: args.max_price,
          minRating: args.min_rating,
          maxEtaMinutes: args.max_eta_minutes,
          minSpice: args.min_spice,
          maxSpice: args.max_spice,
          includeClosed: args.include_closed,
          limit: args.limit,
        });
        return okResult(res);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // 2. get_menu
  server.tool(
    "get_menu",
    "Fetch the menu for a restaurant by exact restaurant_id (e.g. R001). Annotates every dish with safe_for_user, violation_reasons, allergens, spice_level, jain_friendly, price, and computed delivery ETA.",
    {
      restaurant_id: z
        .string()
        .min(1)
        .describe("Restaurant ID such as R001."),
      query: z.string().optional().describe("Optional dish name search text."),
      max_price: z
        .number()
        .positive()
        .optional()
        .describe("Optional maximum dish price in INR."),
      min_spice: z
        .number()
        .int()
        .min(0)
        .max(5)
        .optional()
        .describe("Optional minimum spice level (0–5)."),
      max_spice: z
        .number()
        .int()
        .min(0)
        .max(5)
        .optional()
        .describe("Optional maximum spice level (0–5)."),
      safe_only: z
        .boolean()
        .optional()
        .describe("If true, return only dishes safe for the user's diet and allergens."),
    },
    async (args) => {
      try {
        const res = await getRestaurantMenu(user, args.restaurant_id, {
          query: args.query,
          maxPrice: args.max_price,
          minSpice: args.min_spice,
          maxSpice: args.max_spice,
          safeOnly: args.safe_only,
        });
        return okResult(res);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // 3. add_to_cart
  server.tool(
    "add_to_cart",
    "Add a dish to the authenticated user's cart by dish_id (e.g. D0001). Enforces hard code guardrails: rejects dishes containing the user's allergens, violating the user's diet, or from closed restaurants (returning safe alternatives when blocked).",
    {
      dish_id: z.string().min(1).describe("Dish ID such as D0001."),
      quantity: z
        .number()
        .int()
        .min(1)
        .max(50)
        .optional()
        .default(1)
        .describe("Quantity to add (default 1)."),
      replace_cart: z
        .boolean()
        .optional()
        .default(false)
        .describe(
          "Set true to replace an existing cart from a different restaurant."
        ),
    },
    async (args) => {
      try {
        const cart = await addToCart(
          user,
          args.dish_id,
          args.quantity ?? 1,
          args.replace_cart ?? false
        );
        return okResult(cart);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // 4. view_cart
  server.tool(
    "view_cart",
    "View the authenticated user's current cart items, restaurant, totals, ETA, locked delivery address, and budget/high-value flags.",
    {},
    async () => {
      try {
        const cart = await viewCart(user);
        return okResult(cart);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // 5. preview_order
  server.tool(
    "preview_order",
    "Validate the current cart in code and generate a single-use, 5-minute expiring confirmation_id bound to the exact cart hash and user. Always show this preview to the user and wait for explicit confirmation before calling place_order.",
    {},
    async () => {
      try {
        const preview = await previewOrder(user);
        return okResult(preview);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // 6. place_order
  server.tool(
    "place_order",
    "Place an order using a valid, unexpired, unused confirmation_id from preview_order. Never succeeds without a valid confirmation_id, if the cart changed after preview, or if total > ₹2,000 without high_value_confirmed: true.",
    {
      confirmation_id: z
        .string()
        .min(1)
        .describe("The exact confirmation_id returned by preview_order."),
      high_value_confirmed: z
        .boolean()
        .optional()
        .default(false)
        .describe(
          "Must be true when order total exceeds ₹2,000 after the user explicitly re-confirms."
        ),
    },
    async (args) => {
      try {
        const order = await placeOrder(
          user,
          args.confirmation_id,
          args.high_value_confirmed ?? false
        );
        return okResult(order);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // 7. track_order
  server.tool(
    "track_order",
    "Track the live status of an order (PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED or CANCELLED). Omit order_id to track the most recent order.",
    {
      order_id: z
        .string()
        .optional()
        .describe("Order ID such as ORD-1A2B3C4D. Defaults to latest order."),
    },
    async (args) => {
      try {
        const status = await trackOrder(user, args.order_id);
        return okResult(status);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // 8. cancel_order
  server.tool(
    "cancel_order",
    "Cancel an order owned by the authenticated user if it has not yet gone OUT_FOR_DELIVERY or been DELIVERED.",
    {
      order_id: z.string().min(1).describe("Order ID to cancel."),
      reason: z.string().optional().describe("Optional cancellation reason."),
    },
    async (args) => {
      try {
        const res = await cancelOrder(user, args.order_id, args.reason);
        return okResult(res);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // Companion helper 1: update_cart_item (clean multi-turn editing)
  server.tool(
    "update_cart_item",
    "Update the quantity of a dish already in the user's cart (set quantity to 0 to remove the item).",
    {
      dish_id: z.string().min(1).describe("Dish ID currently in the cart."),
      quantity: z
        .number()
        .int()
        .min(0)
        .max(50)
        .describe("New quantity (0 removes the item from cart)."),
    },
    async (args) => {
      try {
        const cart = await updateCartItem(user, args.dish_id, args.quantity);
        return okResult(cart);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // Companion helper 2: clear_cart
  server.tool(
    "clear_cart",
    "Remove all items from the authenticated user's cart.",
    {},
    async () => {
      try {
        const cart = await clearCart(user);
        return okResult(cart);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  return server;
}
