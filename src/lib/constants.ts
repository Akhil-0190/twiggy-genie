import type { DietType } from "@/db/schema";

export const VALID_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Pune",
  "Chennai",
] as const;

export type ValidCity = (typeof VALID_CITIES)[number];

export const CITY_DEFAULTS: Record<
  string,
  { lat: number; lng: number; address: string }
> = {
  Bengaluru: {
    lat: 12.96801,
    lng: 77.5871,
    address: "100 Feet Road, Indiranagar, Bengaluru",
  },
  Mumbai: {
    lat: 19.05897,
    lng: 72.87822,
    address: "Linking Road, Bandra West, Mumbai",
  },
  Delhi: {
    lat: 28.62248,
    lng: 77.21457,
    address: "Connaught Place, New Delhi",
  },
  Hyderabad: {
    lat: 17.38923,
    lng: 78.48036,
    address: "Jubilee Hills Road No. 36, Hyderabad",
  },
  Pune: {
    lat: 18.51159,
    lng: 73.87447,
    address: "Lane 5, Koregaon Park, Pune",
  },
  Chennai: {
    lat: 13.06893,
    lng: 80.27467,
    address: "Khader Nawaz Khan Road, Nungambakkam, Chennai",
  },
};

export const VALID_DIETS: readonly DietType[] = [
  "veg",
  "jain",
  "eggetarian",
  "nonveg",
] as const;

export const VALID_ALLERGENS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;

export const HIGH_VALUE_ORDER_THRESHOLD = 2000;
export const CONFIRMATION_TTL_MS = 5 * 60 * 1000; // 5 minutes
// Tax-inclusive menu pricing + complimentary Twiggy Genie delivery so order totals
// match dataset dish prices cleanly (e.g. a ₹272 dish totals ₹272 under a ₹300 cap).
export const FREE_DELIVERY_THRESHOLD = 0;
export const DELIVERY_FEE_INR = 0;
export const GST_RATE = 0;

export function normalizeDiet(raw: unknown): DietType | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (cleaned === "veg" || cleaned === "vegetarian") return "veg";
  if (cleaned === "jain") return "jain";
  if (cleaned === "eggetarian" || cleaned === "egg") return "eggetarian";
  if (cleaned === "nonveg" || cleaned === "nonvegetarian") return "nonveg";
  return null;
}

export function getCityDefaults(city: string): {
  city: string;
  lat: number;
  lng: number;
  address: string;
} {
  const normalized =
    VALID_CITIES.find((c) => c.toLowerCase() === city.trim().toLowerCase()) ??
    "Bengaluru";
  return { city: normalized, ...CITY_DEFAULTS[normalized] };
}

export function normalizeAllergens(allergens: string[]): string[] {
  const seen = new Set<string>();
  const aliasMap: Record<string, string> = {
    peanuts: "peanut",
    nuts: "tree_nut",
    "tree nuts": "tree_nut",
    "tree-nut": "tree_nut",
    treenut: "tree_nut",
    eggs: "egg",
    milk: "dairy",
    lactose: "dairy",
    wheat: "gluten",
    prawn: "shellfish",
    prawns: "shellfish",
    shrimp: "shellfish",
    soya: "soy",
  };
  for (const raw of allergens) {
    const cleaned = raw.trim().toLowerCase();
    if (!cleaned) continue;
    seen.add(aliasMap[cleaned] ?? cleaned);
  }
  return Array.from(seen).sort();
}
