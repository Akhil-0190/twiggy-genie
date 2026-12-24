import { config } from "dotenv";
config({ path: ".env.local" });
config();

import fs from "fs";
import path from "path";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import {
  db,
  dishes,
  mcpTokens,
  orderConfirmations,
  orderItems,
  orders,
  restaurants,
  users,
  type DietType,
  type VegType,
} from "./index";
import { CITY_DEFAULTS } from "../lib/constants";

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

const DEMO_USERS: {
  email: string;
  password: string;
  name: string;
  city: string;
  diet: DietType;
  allergens: string[];
  budget: number;
  mcpToken: string;
}[] = [
  {
    email: "veg.blr@twiggy.app",
    password: "password123",
    name: "Aarav (Veg · No Peanuts)",
    city: "Bengaluru",
    diet: "veg",
    allergens: ["peanut"],
    budget: 450,
    mcpToken: "twg_demo_veg_bengaluru_peanut_free_token_v1",
  },
  {
    email: "jain.mum@twiggy.app",
    password: "password123",
    name: "Diya (Jain · Gluten-Free)",
    city: "Mumbai",
    diet: "jain",
    allergens: ["gluten"],
    budget: 500,
    mcpToken: "twg_demo_jain_mumbai_gluten_free_token_v1",
  },
  {
    email: "nonveg.hyd@twiggy.app",
    password: "password123",
    name: "Rohan (Non-Veg · No Shellfish)",
    city: "Hyderabad",
    diet: "nonveg",
    allergens: ["shellfish"],
    budget: 600,
    mcpToken: "twg_demo_nonveg_hyderabad_no_shellfish_v1",
  },
];

async function seed() {
  const datasetDir = path.resolve(process.cwd(), "twiggy_genie_v1");
  const rawRestaurants: RawRestaurant[] = JSON.parse(
    fs.readFileSync(path.join(datasetDir, "restaurants.json"), "utf8")
  );
  const rawDishes: RawDish[] = JSON.parse(
    fs.readFileSync(path.join(datasetDir, "dishes.json"), "utf8")
  );

  console.log(
    `Seeding ${rawRestaurants.length} restaurants and ${rawDishes.length} dishes...`
  );

  // Upsert restaurants in chunks of 40
  for (let i = 0; i < rawRestaurants.length; i += 40) {
    const batch = rawRestaurants.slice(i, i + 40).map((r) => ({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: r.description,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.open_hours,
      isOpen: r.is_open,
      priceBand: r.price_band,
    }));

    for (const row of batch) {
      await db
        .insert(restaurants)
        .values(row)
        .onConflictDoUpdate({
          target: restaurants.id,
          set: {
            name: row.name,
            city: row.city,
            cuisine: row.cuisine,
            description: row.description,
            lat: row.lat,
            lng: row.lng,
            rating: row.rating,
            openHours: row.openHours,
            isOpen: row.isOpen,
            priceBand: row.priceBand,
          },
        });
    }
  }
  console.log(`✓ Upserted ${rawRestaurants.length} restaurants (R001–R120)`);

  // Batch insert dishes in chunks of 250 with onConflictDoNothing (fast & idempotent)
  const CHUNK_SIZE = 250;
  for (let i = 0; i < rawDishes.length; i += CHUNK_SIZE) {
    const batch = rawDishes.slice(i, i + CHUNK_SIZE).map((d) => ({
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      vegType: d.veg_type,
      jainFriendly: d.jain_friendly,
      spiceLevel: d.spice_level,
      allergens: d.allergens,
      price: d.price,
      prepMinutes: d.prep_minutes,
      rating: d.rating,
    }));

    await db.insert(dishes).values(batch).onConflictDoNothing();
  }
  console.log(`✓ Seeded ${rawDishes.length} dishes (D0001–D3000)`);

  // Seed 3 demo personas (idempotent)
  let primaryDemoUserId: string | null = null;
  for (const demo of DEMO_USERS) {
    const cityInfo = CITY_DEFAULTS[demo.city];
    const passwordHash = await bcrypt.hash(demo.password, 10);

    const existing = await db
      .select()
      .from(users)
      .where(eq(users.email, demo.email))
      .limit(1);

    let userId: string;
    if (existing.length > 0) {
      userId = existing[0].id;
    } else {
      const [created] = await db
        .insert(users)
        .values({
          email: demo.email,
          passwordHash,
          name: demo.name,
          city: demo.city,
          address: cityInfo.address,
          lat: cityInfo.lat,
          lng: cityInfo.lng,
          diet: demo.diet,
          allergens: demo.allergens,
          budget: demo.budget,
          isEvalUser: false,
        })
        .returning();
      userId = created.id;
    }

    if (demo.email === "veg.blr@twiggy.app") {
      primaryDemoUserId = userId;
    }

    await db
      .insert(mcpTokens)
      .values({
        token: demo.mcpToken,
        userId,
        label: "demo",
      })
      .onConflictDoNothing();
  }
  console.log(`✓ Seeded ${DEMO_USERS.length} demo accounts + MCP tokens`);

  // Seed 2 historical delivered orders for primary demo user so Preference Memory (G2) works out of the box
  if (primaryDemoUserId) {
    const pastOrders = [
      {
        orderId: "ORD-DEMO0001",
        confirmationId: "cfm_demo_history_0001",
        restaurantId: "R001",
        dishId: "D0001",
        dishName: "Mysore Masala Dosa",
        price: 343,
        daysAgo: 3,
      },
      {
        orderId: "ORD-DEMO0002",
        confirmationId: "cfm_demo_history_0002",
        restaurantId: "R001",
        dishId: "D0001",
        dishName: "Mysore Masala Dosa",
        price: 343,
        daysAgo: 1,
      },
    ];

    for (const hist of pastOrders) {
      const placedAt = new Date(
        Date.now() - hist.daysAgo * 24 * 60 * 60 * 1000
      );
      const taxes = Math.round(hist.price * 0.05);
      const total = hist.price + taxes;

      await db
        .insert(orderConfirmations)
        .values({
          id: hist.confirmationId,
          userId: primaryDemoUserId,
          restaurantId: hist.restaurantId,
          cartHash: `demo_hash_${hist.orderId}`,
          subtotal: hist.price,
          deliveryFee: 0,
          taxes,
          total,
          requiresHighValueConfirmation: false,
          etaMinutes: 22,
          deliveryAddress: CITY_DEFAULTS.Bengaluru.address,
          expiresAt: placedAt,
          usedAt: placedAt,
          createdAt: placedAt,
        })
        .onConflictDoNothing();

      const existingOrder = await db
        .select()
        .from(orders)
        .where(eq(orders.id, hist.orderId))
        .limit(1);

      if (existingOrder.length === 0) {
        await db.insert(orders).values({
          id: hist.orderId,
          userId: primaryDemoUserId,
          restaurantId: hist.restaurantId,
          confirmationId: hist.confirmationId,
          status: "DELIVERED",
          subtotal: hist.price,
          deliveryFee: 0,
          taxes,
          total,
          etaMinutes: 22,
          deliveryAddress: CITY_DEFAULTS.Bengaluru.address,
          placedAt,
        });

        await db.insert(orderItems).values({
          orderId: hist.orderId,
          dishId: hist.dishId,
          dishName: hist.dishName,
          unitPrice: hist.price,
          quantity: 1,
        });
      }
    }
    console.log("✓ Seeded 2 historical delivered orders for demo preference memory");
  }

  console.log("Seed complete!");
}

seed()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  });
