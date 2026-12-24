import type { OrderStatus } from "@/db/schema";

export const ORDER_LIFECYCLE: readonly OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;

/**
 * Deterministic elapsed-time thresholds (in seconds since placedAt).
 * Works reliably in serverless environments without in-memory timers.
 */
export const STATUS_THRESHOLDS_SEC: Record<Exclude<OrderStatus, "CANCELLED">, number> = {
  PLACED: 0,
  ACCEPTED: 15,
  PREPARING: 35,
  OUT_FOR_DELIVERY: 65,
  DELIVERED: 100,
};

export const STATUS_LABELS: Record<OrderStatus, string> = {
  PLACED: "Order Placed",
  ACCEPTED: "Accepted by Restaurant",
  PREPARING: "Preparing Your Food",
  OUT_FOR_DELIVERY: "Out for Delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

export function computeSimulatedStatus(
  currentStatus: OrderStatus,
  placedAt: Date,
  now: Date = new Date()
): OrderStatus {
  if (currentStatus === "CANCELLED" || currentStatus === "DELIVERED") {
    return currentStatus;
  }

  const elapsedSec = Math.max(0, (now.getTime() - placedAt.getTime()) / 1000);
  if (elapsedSec >= STATUS_THRESHOLDS_SEC.DELIVERED) return "DELIVERED";
  if (elapsedSec >= STATUS_THRESHOLDS_SEC.OUT_FOR_DELIVERY) return "OUT_FOR_DELIVERY";
  if (elapsedSec >= STATUS_THRESHOLDS_SEC.PREPARING) return "PREPARING";
  if (elapsedSec >= STATUS_THRESHOLDS_SEC.ACCEPTED) return "ACCEPTED";
  return "PLACED";
}

export function canCancelOrder(status: OrderStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED" || status === "PREPARING";
}

export interface OrderTimelineStep {
  status: Exclude<OrderStatus, "CANCELLED">;
  label: string;
  completed: boolean;
  current: boolean;
}

export function buildOrderTimeline(
  status: OrderStatus,
  etaMinutes: number,
  placedAt: Date,
  now: Date = new Date()
): {
  timeline: OrderTimelineStep[];
  etaRemainingMinutes: number;
  nextStatusInSeconds: number | null;
} {
  const activeIndex =
    status === "CANCELLED" ? -1 : ORDER_LIFECYCLE.indexOf(status);

  const timeline: OrderTimelineStep[] = ORDER_LIFECYCLE.map((step, idx) => ({
    status: step as Exclude<OrderStatus, "CANCELLED">,
    label: STATUS_LABELS[step],
    completed: activeIndex >= idx,
    current: activeIndex === idx,
  }));

  if (status === "DELIVERED" || status === "CANCELLED") {
    return { timeline, etaRemainingMinutes: 0, nextStatusInSeconds: null };
  }

  const elapsedSec = Math.max(0, (now.getTime() - placedAt.getTime()) / 1000);
  const progress = Math.min(1, elapsedSec / STATUS_THRESHOLDS_SEC.DELIVERED);
  const etaRemainingMinutes = Math.max(1, Math.round(etaMinutes * (1 - progress)));

  const nextStep = ORDER_LIFECYCLE[activeIndex + 1] as
    | Exclude<OrderStatus, "CANCELLED">
    | undefined;
  const nextStatusInSeconds = nextStep
    ? Math.max(1, Math.ceil(STATUS_THRESHOLDS_SEC[nextStep] - elapsedSec))
    : null;

  return { timeline, etaRemainingMinutes, nextStatusInSeconds };
}
