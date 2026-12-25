import type { DietType, OrderStatus } from "@/db/schema";

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  budget: number;
}

export interface CartItemView {
  dish_id: string;
  name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  prep_minutes: number;
  added_by_name?: string | null;
}

export interface CartView {
  empty: boolean;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    is_open: boolean;
    distance_km: number;
  } | null;
  items: CartItemView[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  user_budget: number;
  exceeds_user_budget: boolean;
  requires_high_value_confirmation: boolean;
}

export interface OrderTimelineStep {
  status: Exclude<OrderStatus, "CANCELLED">;
  label: string;
  completed: boolean;
  current: boolean;
}

export interface OrderView {
  order_id: string;
  status: OrderStatus;
  status_label: string;
  can_cancel: boolean;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
  };
  items: {
    dish_id: string;
    name: string;
    unit_price: number;
    quantity: number;
  }[];
  total: number;
  eta_minutes: number;
  eta_remaining_minutes?: number;
  delivery_address: string;
  placed_at: string;
  timeline?: OrderTimelineStep[];
}

export interface PreferenceSummary {
  total_past_orders: number;
  average_order_total: number;
  favorite_dishes: {
    dishId: string;
    dishName: string;
    restaurantId: string;
    restaurantName: string;
    count: number;
    price: number;
  }[];
}

export interface LiveStatusFeedItem {
  id: string;
  orderId: string;
  restaurantName: string;
  status: OrderStatus;
  statusLabel: string;
  etaRemainingMinutes: number;
  timestamp: string;
  afterMessageIndex: number;
}
