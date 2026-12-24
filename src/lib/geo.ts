const EARTH_RADIUS_KM = 6371;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Great-circle Haversine distance in kilometers between two coordinates.
 */
export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

/**
 * Computes delivery travel time from distance (~30 km/h scooter + 4 min pickup/handoff, min 5 min).
 */
export function computeTravelMinutes(distanceKm: number): number {
  return Math.max(5, Math.round(distanceKm * 2.0 + 4));
}

/**
 * Delivery ETA = dish prep time + distance-based travel time.
 */
export function computeEtaMinutes(prepMinutes: number, distanceKm: number): number {
  return prepMinutes + computeTravelMinutes(distanceKm);
}
